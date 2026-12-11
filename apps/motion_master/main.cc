#include <spdlog/spdlog.h>

#ifdef MM_HAVE_MU_3SL
#include <MU_3SL_interface.h>
#endif

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <filesystem>
#include <memory>
#include <mutex>
#include <nlohmann/json.hpp>
#include <stop_token>
#include <string>
#include <thread>
#include <utility>

#include "auto_tuning/process.h"
#include "auto_tuning_setup.h"
#include "bus_health_source.h"
#include "capture_runner.h"
#include "cert_updater.h"
#include "comm/base.h"
#include "comm/soem_fieldbus_driver.h"
#include "comm/spoe_fieldbus_driver.h"
#include "controller_tuning_call.h"
#include "core/cyclic_timer.h"
#include "core/platform.h"
#include "core/user_cache.h"
#include "core/version.h"
#include "cycle_rate_source.h"
#include "example/example_cyclic_task.h"
#include "example/example_routes.h"
#include "game_loop.h"
#include "http_server.h"
#include "logging.h"
#include "net/http_client.h"
#include "node/device_manager.h"
#include "node/monitoring_manager.h"
#include "node/notification_bus.h"
#include "node/procedure_manager.h"
#include "node/procedure_registry.h"
#include "node/process_data_cyclic_task.h"
#include "options.h"
#include "plant_model_fit.h"
#include "ws_server.h"

/// @brief Signal-handler target for SIGINT/SIGTERM; set before run(), cleared after.
/// @details Atomic rather than a plain pointer because the handler reads it concurrently with the
///          main thread's writes. A signal handler may only access lock-free atomic objects, and
///          @c std::atomic<GameLoop*> is always lock-free, so the load below is well-defined.
static std::atomic<GameLoop*> gGameLoop{nullptr};

/// @brief Motion Master entry point: parse options, start subsystems, run the RT loop.
/// @details Initialises the HTTP/WebSocket server and game loop, installs SIGINT/SIGTERM
///          handlers, then blocks on GameLoop::run() — the main thread IS the RT thread.
///          Returns only after stop() is signalled and all subsystems are torn down.
/// @param argc Argument count from the OS.
/// @param argv Argument vector from the OS.
/// @return 0 on clean shutdown.
// Nothing here throws deliberately — the codebase returns std::expected rather than throwing —
// but the standard library still can: a std::string or nlohmann::json allocation raises bad_alloc.
// Letting that terminate the process at startup is the honest outcome; a catch-all here could only
// print and exit non-zero anyway.
// NOLINTNEXTLINE(bugprone-exception-escape)
int main(int argc, char** argv) {
  const auto logSinks = mm::installLogSinks();

  auto opts = parseOptions(argc, argv);

  // Where everything Motion Master keeps on this machine's disk lives. Resolved here, before the
  // log file that is the first thing to go under it, so the user-cache store, the recorder's dumps
  // and the log cannot drift apart: pointing `userCache.directory` somewhere else moves all three,
  // and each stays listable through /api/user-cache. An explicit per-feature path still wins.
  const std::filesystem::path userCacheRoot =
      opts.config.userCache.directory.empty()
          ? mm::core::userCacheDir()
          : std::filesystem::path{opts.config.userCache.directory};

  const std::filesystem::path logFile =
      mm::applyLoggingConfig(logSinks, opts.config.logging, userCacheRoot);

  spdlog::info("Motion Master v{}", mm::core::kVersion);
#ifdef MM_HAVE_MU_3SL
  // MU_3SL computes the iC-MU calibration, so a support log must say which build of it was loaded.
  spdlog::info("MU_3SL v{}", MU_GetVersionString());
#endif
  // Named once the file sink is up, so a support log says which config was in effect and where the
  // log itself is — neither of which is recoverable from the log's contents afterwards.
  spdlog::info("Config: {}", opts.configPath.empty() ? "built-in defaults" : opts.configPath);
  if (!logFile.empty()) {
    spdlog::info("Logging to {} at level {}", logFile.string(), opts.config.logging.file.level);
  }

  // Refuse to start a second instance: exactly one Motion Master per machine may own the EtherCAT
  // NIC, the RT loop, and the HTTP/WebSocket ports. Held for the whole of main() (the OS releases
  // it on any exit, so there is no stale lock to clear). This is the primary guard — the exclusive
  // port bind below is a backstop for the case where some *other* process holds a port.
  auto instanceLock = mm::core::acquireSingleInstanceLock();
  if (!instanceLock) {
    spdlog::error("{}", instanceLock.error());
    return 1;
  }

  // The HTTP client's process-wide state must be initialised exactly once, before any other thread
  // starts, which is why it is constructed here at the composition root and nowhere else.
  // http_client.h explains what breaks otherwise. RAII, so it is torn down on every return path.
  const mm::net::HttpGlobal httpGlobal;

  mm::node::DeviceManager deviceManager;
  // The parameter cache is a process-level setting (its directory comes from the config file, like
  // the ports), independent of whether/when a driver is initialised — so apply it at startup, not
  // from init(). This keeps the cache directory correct for the management API and every device's
  // parameter load from the get-go.
  // Its directory is derived from the shared root for the same reason the recorder's dump
  // directory is: moving `userCache.directory` has to move everything Motion Master writes, or the
  // /api/user-cache listing stops being the whole picture. An explicit `parameterCache.directory`
  // still wins.
  deviceManager.configureParameterCache(
      {.cacheAllVendors = opts.config.parameterCache.cacheAllVendors,
       .directory = opts.config.parameterCache.directory.empty()
                        ? (userCacheRoot / "parameters").string()
                        : opts.config.parameterCache.directory,
       .enabled = opts.config.parameterCache.enabled});
  deviceManager.configureEsiCache({.enabled = opts.config.esiCache.enabled,
                                   .directory = opts.config.esiCache.directory.empty()
                                                    ? (userCacheRoot / "esis").string()
                                                    : opts.config.esiCache.directory});

  // Runtime tuning for DeviceManager::init, derived once from the config and shared by both the
  // eager startup init below and the POST /api/init callback.
  const mm::node::DeviceManagerConfig deviceManagerConfig{
      .readObjectDictionaryOnPreop = opts.config.parameters.readObjectDictionaryOnPreop,
      .useCompleteAccess = opts.config.parameters.useCompleteAccess,
      .recorderDumpDir = opts.config.recorder.dumpDir.empty() ? (userCacheRoot / "dumps").string()
                                                              : opts.config.recorder.dumpDir,
      .recorderCapacity = opts.config.recorder.capacity};

  // The MAC of the network adapter the bus runs on, which an ENI export writes as the source
  // address of the cyclic frames. Recorded here rather than read back later because only network
  // adapter resolution knows it, and POST /api/init can move the bus to another network adapter.
  // Shared so the HTTP thread reads whatever the last successful init wrote.
  //
  // Packed into the low six bytes of a uint64_t, first byte first. A std::atomic over the six-byte
  // array is not lock-free on any platform, so the compiler emits libatomic calls for it and the
  // link fails wherever that library is not already being pulled in. Sixty-four bits are lock-free
  // everywhere, and a MAC has room to spare in them.
  static_assert(std::atomic<uint64_t>::is_always_lock_free,
                "a non-lock-free atomic needs libatomic, which is not linked on every target");
  auto busNetworkAdapterMac = std::make_shared<std::atomic<uint64_t>>(0);
  const auto packMac = [](const std::array<uint8_t, 6>& mac) {
    uint64_t packed = 0;
    for (size_t i = 0; i < mac.size(); ++i) {
      packed |= static_cast<uint64_t>(mac[i]) << (8 * i);
    }
    return packed;
  };

  // Resolve the network adapter, construct the concrete driver, and hand it to DeviceManager::init.
  // Used both for the optional eager init below and as the POST /api/init callback, so the two
  // paths share one set of driver-creation and network-adapter-resolution rules. main.cc is the
  // only place that names concrete driver types (the composition root).
  auto initDeviceManager = [&deviceManager, deviceManagerConfig, busNetworkAdapterMac, packMac,
                            mailboxStatusFmmu = opts.config.fieldbus.mailboxStatusFmmu](
                               const FieldbusConfig& fieldbus) -> std::expected<void, std::string> {
    if (fieldbus.driver == "spoe") {
      spdlog::info("Fieldbus: SPoE, {} mode, {} address(es) on port {}", fieldbus.spoe.mode,
                   fieldbus.ipAddresses.size(), fieldbus.spoe.port);
      return deviceManager.init(
          std::make_unique<mm::comm::spoe::SpoeFieldbusDriver>(
              mm::comm::spoe::SpoeFieldbusDriverConfig{
                  .hosts = fieldbus.ipAddresses,
                  .port = fieldbus.spoe.port,
                  .mode = fieldbus.spoe.mode == "control" ? mm::comm::spoe::SpoeMode::kControl
                                                          : mm::comm::spoe::SpoeMode::kMonitor,
                  .watchdogMs = fieldbus.spoe.watchdogMs,
                  .requestTimeout = std::chrono::milliseconds{1000},
                  .connectTimeout = std::chrono::milliseconds{1000}}),
          deviceManagerConfig);
    }
    const std::string& networkAdapter = fieldbus.networkAdapter;
    std::string ifname;
    if (!networkAdapter.empty()) {
      auto resolved = mm::comm::resolveNetworkAdapter(networkAdapter);
      if (!resolved) {
        // Log the failures this lambda originates (network adapter resolution, unsupported driver)
        // so they are recorded once on both the startup and POST /api/init paths.
        // DeviceManager::init logs its own driver-init failures, so those are not re-logged here.
        spdlog::error("Network adapter resolution failed: {}", resolved.error());
        return std::unexpected(resolved.error());
      }
      ifname = resolved->name;
      if (const auto mac = mm::comm::parseMac(resolved->macLinux); mac) {
        busNetworkAdapterMac->store(packMac(*mac), std::memory_order_relaxed);
      }
      // Recorded on every init, because a support log that never names the network adapter cannot
      // answer the first question any fieldbus fault raises — and on Windows the interface name is
      // an NPF GUID path, so the description and the MAC (whose OUI names the vendor) are what
      // identify the hardware. The description is empty where the interface name already does that.
      if (resolved->description.empty()) {
        spdlog::info("Fieldbus network adapter: {} [{}]", resolved->name, resolved->macLinux);
      } else {
        spdlog::info("Fieldbus network adapter: {} — {} [{}]", resolved->name,
                     resolved->description, resolved->macLinux);
      }
    }
    return deviceManager.init(std::make_unique<mm::comm::soem::SoemFieldbusDriver>(
                                  mm::comm::soem::SoemFieldbusDriverConfig{
                                      .ifname = ifname, .mailboxStatusFmmu = mailboxStatusFmmu}),
                              deviceManagerConfig);
  };

  // Optional eager init from the config file; otherwise the bus is initialised later via
  // POST /api/init. A failed init is fatal — a configured driver that cannot start is a hard error.
  // A failed scan is not: an empty/unscannable bus (no devices powered) is a valid state, so just
  // start up and let the user power devices on and rescan via POST /api/scan. Both log their own
  // outcome.
  if (!opts.config.fieldbus.driver.empty()) {
    if (!initDeviceManager(opts.config.fieldbus)) {
      return 1;
    }
    [[maybe_unused]] const auto scanResult = deviceManager.scan();
  }

  // The install-dir cert/key — both the default served location and the target the self-heal and
  // update-cert paths fetch into (it is writable by the same privileges that installed the
  // binary).
  const auto defaultCertPath = mm::core::exeDir() / "cert.pem";
  const auto defaultKeyPath = mm::core::exeDir() / "key.pem";

  // Resolve the TLS cert/key paths: explicit config wins, else discover (bundled → acme.sh), else
  // fall through to the install-dir default so the self-heal below has a target to fetch into. A
  // miss is not fatal here — unlike before, the self-heal can populate it.
  const auto resolvedCert = mm::resolveCertPaths(opts.config.tls.certPath, opts.config.tls.keyPath,
                                                 defaultCertPath, defaultKeyPath);
  opts.config.tls.certPath = resolvedCert.certPath;
  opts.config.tls.keyPath = resolvedCert.keyPath;
  if (!resolvedCert.source.empty()) {
    spdlog::info("TLS: {}", resolvedCert.source);
  }

  // update-cert: fetch a fresh cert/key into the resolved path, then exit without serving. The
  // explicit path for terminal/headless use.
  if (opts.updateCert) {
    spdlog::info("Fetching TLS certificate from {}", opts.certUrl);
    if (auto r = mm::fetchAndSwapCert(opts.config.tls.certPath, opts.config.tls.keyPath,
                                      opts.certUrl, opts.keyUrl);
        !r) {
      spdlog::error("Certificate update failed: {}", r.error());
      return 1;
    }
    spdlog::info("Installed fresh TLS certificate at {}", opts.config.tls.certPath);
    return 0;
  }

  // Assess the served cert and self-heal it (fetch if missing/expired/expiring soon) unless
  // tls.autoUpdate is false. healCertIfNeeded logs the outcome; it errors only when TLS cannot be
  // served at all.
  if (!mm::healCertIfNeeded(opts.config.tls.certPath, opts.config.tls.keyPath,
                            opts.config.tls.autoUpdate, opts.certUrl, opts.keyUrl)) {
    return 1;
  }

  // The RT loop needs an OS timer that can wait a fraction of a millisecond. Refused here, before
  // anything starts, rather than when the loop is entered.
  if (auto timer = mm::core::checkCyclicTimer(); !timer) {
    spdlog::critical("Cannot run the RT loop on this host: {}", timer.error());
    return 1;
  }

  // The tuning calculations run in a separate executable, started here as a child process. Started
  // before the servers, and long before GameLoop::run() raises this thread to SCHED_FIFO, because a
  // child inherits the scheduling policy of the thread that spawned it and this one runs a
  // spin-waiting numerical worker per core.
  mm::auto_tuning::Process autoTuning{mm::buildAutoTuningOptions(opts.config.autoTuning, logFile)};
  auto [autoTuningStatus, autoTuningClient] =
      mm::startAutoTuning(autoTuning, opts.config.autoTuning.enabled);
  // Whether the last call reached the process. Only for logging: it turns a stream of failures
  // into one line, and a call that succeeds again arms it for the next outage.
  std::atomic<bool> autoTuningAnswers{true};

  // Owns the monitoring registry plus its background SDO-refresher and sampler threads. The HTTP
  // server reaches it for the /api/monitorings routes; sampled batches publish over the WebSocket
  // server, which runs on its own port/loop so a slow HTTP handler can never stall the stream.
  mm::node::MonitoringManager monitoringManager{deviceManager};

  // Runs off-RT procedures and retains their results for polling.
  mm::node::ProcedureManager procedureManager{deviceManager};

  // Every procedure a client can start, and what a body needs from outside the node library. The
  // plant model fit is the auto-tuning program, reached through the client started above, or a
  // refusal that names the missing program when none runs.
  mm::node::ProcedureRegistry procedureRegistry{
      deviceManager, procedureManager,
      mm::node::ProcedureRegistryConfig{
          .fitPlantModel = mm::makePlantModelFit(autoTuningClient),
          .tuneController = mm::makeControllerTuning(autoTuningClient)}};

  // The user-writable file store behind /api/user-cache, rooted at the shared cache directory
  // resolved above. Like the parameter cache, its location is a process-level setting fixed at
  // startup, not something init() can change. Everything Motion Master writes lands under this
  // root — the parameter cache's `parameters/` and the recorder's `dumps/` included — so the API
  // lists those too.
  mm::core::UserCache userCache{userCacheRoot};
  // The log file is the one thing under this root that the server itself holds open, so deleting it
  // through the API cannot do what it appears to. Say so here — the store is told a path, never
  // asked to recognise one — and both the listing and DELETE then refuse it. Rotated siblings are
  // closed and stay deletable, which is how a user reclaims the space. Skipped when the log was
  // configured outside the root, where the API cannot reach it anyway.
  if (!logFile.empty()) {
    const auto relative = logFile.lexically_relative(userCacheRoot);
    if (!relative.empty() && *relative.begin() != "..") {
      userCache.retain(relative.generic_string());
    }
  }

  // Exchange process data every cycle. No-op until devices are mapped and brought into SAFEOP/OP
  // via the API, at which point DeviceManager publishes the image and the loop begins driving PDO
  // automatically. Declared before gameLoop so it is destroyed after it — a registered task must
  // outlive every call to GameLoop::run().
  mm::node::ProcessDataCyclicTask processDataCyclicTask{deviceManager};

  // Tier 3 — your own code inside the RT loop. Uncomment the three marked lines (here, and the
  // addTask + keepFresh below) to run libs/example/example_cyclic_task.cc, then copy that file to
  // start your own. It is a naive thermal interlock: it puts a drive into CSV, enables it, runs it
  // at a fixed velocity, and quick-stops it if the temperature goes over the limit.
  //
  // WARNING: this spins a motor. Enabling the drive is the task's job, not something it waits for.
  // Check Config::slavePosition and the temperature object against your bus first — the defaults
  // are placeholders, and the object index in particular has to come from your device's dictionary.
  // mm::example::ExampleCyclicTask exampleCyclicTask{deviceManager, {}};

  // The RT game loop is constructed here — before the servers — so HttpServer's GET /api/game-loop
  // callback can borrow it via a lambda. Its constructor is side-effect-free; RT setup and the
  // cycle loop happen in run() at the very end. Declared before httpServer so it outlives the HTTP
  // thread that may invoke the callback.
  GameLoop gameLoop{deviceManager, std::chrono::microseconds{opts.config.gameLoop.periodUs},
                    opts.config.gameLoop.cpuAffinity};
  gameLoop.addTask(&processDataCyclicTask);
  // Tier 3, line 2 of 3 — register the example task. Membership is fixed: every task is added
  // before run(), and the loop never gains or loses one afterwards.
  // gameLoop.addTask(&exampleCyclicTask);

  // Resolved now, while /proc/self/exe still names a file. A rebuild or an upgrade replaces the
  // binary under a running server, and the link then names a deleted file that canonical refuses.
  const std::filesystem::path captureBinary = mm::core::exeDir() / mm::captureBinaryName();
  // Declared before the server, so it outlives it and stops a started capture at shutdown.
  mm::CaptureRunner captureRunner{captureBinary, userCache.root() / "captures"};
  HttpServer httpServer{
      HttpServer::Config{
          .bindAddress = opts.config.server.bindAddress,
          .port = opts.config.server.httpPort,
          .certFile = opts.config.tls.certPath,
          .keyFile = opts.config.tls.keyPath,
          .version = std::string{mm::core::kVersion},
          .startedConfig = nlohmann::json(opts.config).dump(),
          .initDeviceManager = initDeviceManager,
          .getLog = [ringSink = logSinks.ring]() { return ringSink->entries(); },
          .refreshCert = [certFile = opts.config.tls.certPath, keyFile = opts.config.tls.keyPath,
                          certUrl = opts.certUrl,
                          keyUrl = opts.keyUrl]() -> std::expected<void, std::string> {
            return mm::fetchAndSwapCert(certFile, keyFile, certUrl, keyUrl);
          },
          .getGameLoopHealth = [&gameLoop] { return gameLoop.health(); },
          .setGameLoopPeriod = [&gameLoop](uint32_t periodUs) -> std::expected<void, std::string> {
            // Same rule as config validation (config.cc): a zero period is meaningless. No upper
            // clamp — a too-aggressive period fails visibly via skippedCycles, not silently.
            if (periodUs == 0) {
              return std::unexpected("periodUs must be greater than 0");
            }
            // Retime the RT loop. The change is transient — it does not rewrite the config file.
            // The recorder ring is period-independent (sized in cycles), so nothing else to touch.
            gameLoop.setPeriod(std::chrono::microseconds{periodUs});
            return {};
          },
          // Unset when nothing is running, which is what makes the routes answer 503 rather than
          // ask a client to interpret a status snapshot before every call.
          .runAutoTuning =
              autoTuningClient
                  ? HttpServer::AutoTuningRunFn{[&autoTuningClient,
                                                 &autoTuningAnswers](const std::string& body) {
                      auto reply = autoTuningClient->run(body);
                      // Nothing polls the process, so a call is where its death first shows. Say so
                      // in the server log rather than leaving it in one client's console — but only
                      // on the first failure, because a page that retries would otherwise fill the
                      // log with the same line. A call that succeeds arms it again for the next
                      // outage.
                      if (!reply && autoTuningAnswers.exchange(false)) {
                        spdlog::warn("Auto-tuning stopped answering: {}", reply.error());
                      } else if (reply) {
                        autoTuningAnswers.store(true);
                      }
                      return reply;
                    }}
                  : HttpServer::AutoTuningRunFn{},
          .autoTuningStatus = [&autoTuningStatus] { return autoTuningStatus; },
          .autoTuningSpec = autoTuningClient ? HttpServer::AutoTuningSpecFn{[&autoTuningClient] {
            return autoTuningClient->spec();
          }}
                                             : HttpServer::AutoTuningSpecFn{},
          .eniOptions =
              [&gameLoop, busNetworkAdapterMac, name = std::string{"Motion Master"}] {
                const uint64_t packed = busNetworkAdapterMac->load(std::memory_order_relaxed);
                mm::node::EniCollectorOptions options;
                options.masterName = name;
                options.sourceMac.resize(6);
                for (size_t i = 0; i < options.sourceMac.size(); ++i) {
                  options.sourceMac[i] = static_cast<uint8_t>((packed >> (8 * i)) & 0xFFu);
                }
                options.cycleTimeUs = static_cast<uint32_t>(gameLoop.health().periodUs);
                return options;
              },
          .runCapture = [&captureRunner](
                            const std::string& networkAdapter,
                            int seconds) { return captureRunner.run(networkAdapter, seconds); },
          .startCapture =
              [&captureRunner](const std::string& networkAdapter, int maxSeconds) {
                return captureRunner.start(networkAdapter, maxSeconds);
              },
          .stopCapture = [&captureRunner]() { return captureRunner.stop(); },
          .corsOrigins = opts.config.server.corsOrigins,
      },
      deviceManager, monitoringManager, procedureRegistry, userCache};
  // Wire the example C++ route plug-in (/api/example/...) before start(): the composition root is
  // the only place that knows the concrete plug-in. Copy libs/example to add your own.
  httpServer.addRoutes(mm::example::registerRoutes);
  if (!httpServer.start()) {
    spdlog::error("HTTP server could not bind {}:{} — is another process using it?",
                  opts.config.server.bindAddress, opts.config.server.httpPort);
    return 1;
  }

  WebSocketServer wsServer{WebSocketServer::Config{
      .bindAddress = opts.config.server.bindAddress,
      .port = opts.config.server.wsPort,
      .certFile = opts.config.tls.certPath,
      .keyFile = opts.config.tls.keyPath,
      .corsOrigins = opts.config.server.corsOrigins,
  }};
  if (!wsServer.start()) {
    spdlog::error("WebSocket server could not bind {}:{} — is another process using it?",
                  opts.config.server.bindAddress, opts.config.server.wsPort);
    return 1;
  }

  // Bound off loopback, this server is reachable from the network — so say the two things the
  // listen lines above do not. The machine's own addresses are deliberately NOT enumerated and
  // printed: a host with several interfaces (wired, wireless, a container bridge) would yield
  // several plausible-looking URLs of which only one works, and inside a bridge-networked container
  // it would confidently print an address nobody can reach. The client already derives the exact
  // hostname and hosts-file line from the address the user enters, which is where that belongs.
  if (opts.config.server.bindAddress != "127.0.0.1" &&
      opts.config.server.bindAddress != "localhost") {
    spdlog::warn(
        "Bound off loopback — reachable from the network, and the API has NO authentication. Use "
        "only on a trusted network.");
    spdlog::info(
        "Browsers reach this server as https://<dashed-ip>.ip.motion-master.synapticon.com:{} "
        "(192-168-1-50.ip.… for 192.168.1.50) and need a matching hosts-file entry — see "
        "docs/LAN_DEPLOYMENT.md",
        opts.config.server.httpPort);
  }

  // Publish each sampled batch to the WebSocket topic named after its monitoring, then start the
  // sampler + refresher threads. (Not added to the RT GameLoop — sampling runs off the RT thread.)
  monitoringManager.setPublish([&wsServer](std::string topic, std::string json) {
    wsServer.publish(std::move(topic), std::move(json));
  });
  monitoringManager.start();
  // Tier 3, line 3 of 3 — keep the example task's temperature object polled. 0x2031:01 (SOMANET
  // "Drive temperature") is not in the process image, so nothing refills it cyclically; without
  // this the task never gets a reading and its interlock holds the drive stopped. Off the RT
  // thread, as it must be — an ordinary call on an ordinary thread. Must name the same object as
  // ExampleCyclicTask::Config.
  // monitoringManager.keepFresh(
  //     1, mm::node::somanet::objects::kDriveTemperatureMeasuredTemperature,
  //     std::chrono::milliseconds{200});

  // Says what the RT loop saw and cannot say itself. One thread serves every such source; a
  // feature contributes a version counter to watch and a message to build. Declared after
  // deviceManager so it is destroyed first, and started after wsServer so the seam is live.
  mm::node::NotificationBus notificationBus;
  notificationBus.setPublish([&wsServer](std::string topic, std::string json) {
    wsServer.publish(std::move(topic), std::move(json));
  });
  notificationBus.addSource(mm::busHealthSource(deviceManager));
  notificationBus.addSource(mm::cycleRateSource(gameLoop));
  notificationBus.start();

  // A driver that refuses state changes leaves them to another master, as SPoE does in Monitor
  // mode beside a PLC. Then nothing calls transitionToState, which is where the process image is
  // otherwise published, so this thread follows the states that master sets. It does nothing while
  // the driver accepts state changes, and it checks again on every pass because POST /api/init can
  // replace the driver. Declared after deviceManager, so it is destroyed first.
  std::jthread stateFollower([&deviceManager](const std::stop_token& stop) {
    std::mutex mutex;
    std::condition_variable_any wake;
    std::string lastError;
    while (!stop.stop_requested()) {
      if (deviceManager.stateChangeRefusal()) {
        const auto followed = deviceManager.followObservedStates();
        // The same failure repeats every pass while its cause lasts, so it is logged once.
        const std::string error = followed ? std::string{} : followed.error();
        if (!error.empty() && error != lastError) {
          spdlog::warn("Following the device states failed: {}", error);
        }
        lastError = error;
      }
      std::unique_lock lock(mutex);
      wake.wait_for(lock, stop, std::chrono::milliseconds(500), [] { return false; });
    }
  });

  if (opts.openBrowser) {
    mm::core::openInBrowser("https://motion-master.synapticon.com/apps/console/");
  }

  gGameLoop.store(&gameLoop, std::memory_order_relaxed);

  // SIGINT/SIGTERM: flip the loop's stop flag so run() returns after the current cycle. Everything
  // touched here is async-signal-safe — a lock-free atomic load of the pointer and stop()'s
  // lock-free atomic store.
  //
  // Both request an orderly shutdown and are catchable (unlike SIGKILL/9, which the kernel enforces
  // with no chance to clean up), so we handle both and route them to the same graceful teardown:
  //   SIGINT  (2)  — interactive interrupt, raised by Ctrl+C in the controlling terminal (delivered
  //                  to the foreground process group). This is the dev-terminal stop path.
  //   SIGTERM (15) — the default `kill <pid>` signal and what service managers (systemd) and
  //                  `docker stop` send to ask a process to exit. This is the production stop path.
  std::signal(SIGINT, [](int) {
    if (auto* loop = gGameLoop.load(std::memory_order_relaxed)) {
      loop->stop();
    }
  });
  std::signal(SIGTERM, [](int) {
    if (auto* loop = gGameLoop.load(std::memory_order_relaxed)) {
      loop->stop();
    }
  });

  gameLoop.run();  // main thread IS the RT loop — blocks until stop()

  gGameLoop.store(nullptr, std::memory_order_relaxed);
  monitoringManager.stop();  // stop sampling/publishing before the server loops go away
  notificationBus.stop();
  stateFollower.request_stop();
  stateFollower.join();
  wsServer.stop();
  httpServer.stop();

  mm::stopAutoTuning(autoTuning);

  spdlog::info("Shutting down");
  return 0;
}
