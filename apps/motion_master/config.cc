#include "config.h"

#include <algorithm>
#include <array>
#include <string>
#include <thread>

#include "api/origin_policy.h"

std::expected<Config, std::string> parseConfig(const nlohmann::json& doc) {
  if (!doc.is_object()) {
    return std::unexpected("top-level config must be a JSON object");
  }

  // An unknown key is ignored, so a file written for a server that took one origin would lose its
  // origin with no word, and every web page would be refused.
  if (const auto server = doc.find("server");
      server != doc.end() && server->is_object() && server->contains("corsOrigin")) {
    return std::unexpected(
        "server.corsOrigin is replaced by server.corsOrigins, a list of origins: write "
        "\"corsOrigins\": [\"https://motion-master.synapticon.com\"]");
  }

  Config config;
  try {
    config = doc.get<Config>();
  } catch (const nlohmann::json::exception& e) {
    // nlohmann reports field type mismatches via exceptions; convert to our error channel.
    return std::unexpected(e.what());
  }

  // uWebSockets reads an empty host as "every interface", so an omitted-but-present bindAddress
  // would silently expose an unauthenticated server to the network. Refuse it: "0.0.0.0" is how you
  // ask for that, explicitly.
  if (config.server.bindAddress.empty()) {
    return std::unexpected(
        "server.bindAddress must not be empty (use \"0.0.0.0\" to bind all "
        "interfaces)");
  }

  if (auto origins = mm::api::validateCorsOrigins(config.server.corsOrigins); !origins) {
    return std::unexpected(origins.error());
  }

  static constexpr std::array kLevels{"trace", "debug",    "info", "warning",
                                      "error", "critical", "off"};
  if (std::find(kLevels.begin(), kLevels.end(), config.logging.level) == kLevels.end()) {
    return std::unexpected(
        "logging.level must be one of: trace, debug, info, warning, error, critical, off");
  }
  if (std::find(kLevels.begin(), kLevels.end(), config.logging.file.level) == kLevels.end()) {
    return std::unexpected(
        "logging.file.level must be one of: trace, debug, info, warning, error, critical, off");
  }
  // Both must be positive or the rotation is meaningless: a zero size would rotate on every line,
  // and zero files leaves nowhere to rotate to.
  if (config.logging.file.maxSizeMb == 0) {
    return std::unexpected("logging.file.maxSizeMb must be greater than 0");
  }
  if (config.logging.file.maxFiles == 0) {
    return std::unexpected("logging.file.maxFiles must be greater than 0");
  }

  if (auto fieldbus = validateFieldbusConfig(config.fieldbus); !fieldbus) {
    return std::unexpected(fieldbus.error());
  }

  if (auto period = validateGameLoopPeriod(config.gameLoop.periodUs); !period) {
    return std::unexpected("gameLoop." + period.error());
  }

  // Naming a core that does not exist would otherwise fail silently at startup (sched_setaffinity
  // returns EINVAL and the thread simply stays unpinned), which is exactly the kind of typo that
  // costs an afternoon on a board you cannot see. hardware_concurrency() counts online CPUs, so
  // isolated cores are included; 0 means "unknown", in which case there is nothing to check
  // against.
  if (const unsigned int cpus = std::thread::hardware_concurrency();
      cpus > 0 && config.gameLoop.cpuAffinity >= static_cast<int>(cpus)) {
    return std::unexpected("gameLoop.cpuAffinity must be less than the CPU count (" +
                           std::to_string(cpus) + "); use -1 to leave the thread unpinned");
  }

  if (config.recorder.capacity == 0) {
    return std::unexpected("recorder.capacity must be greater than 0");
  }

  // 0 is a valid port to bind, and the auto-tuning program reads it as "take any free port" — it
  // then prints the port it got and Motion Master, which does not read its output, would have no
  // way to reach it.
  if (config.autoTuning.port == 0) {
    return std::unexpected("autoTuning.port must be greater than 0");
  }

  return config;
}

std::expected<void, std::string> validateGameLoopPeriod(uint32_t periodUs) {
  if (periodUs == 0 || periodUs > GameLoopConfig::kMaxPeriodUs) {
    return std::unexpected("periodUs must be a whole number from 1 to " +
                           std::to_string(GameLoopConfig::kMaxPeriodUs));
  }
  return {};
}

std::expected<void, std::string> validateFieldbusConfig(const FieldbusConfig& fieldbus) {
  if (fieldbus.driver.empty()) {
    return {};
  }
  static constexpr std::array kDrivers{"soem", "spoe"};
  if (std::find(kDrivers.begin(), kDrivers.end(), fieldbus.driver) == kDrivers.end()) {
    return std::unexpected("fieldbus.driver must be one of: soem, spoe");
  }
  // SOEM has no auto-detect, so a driver without a network adapter cannot open.
  if (fieldbus.driver == "soem") {
    if (fieldbus.networkAdapter.empty()) {
      return std::unexpected("fieldbus.networkAdapter must name a network adapter for soem");
    }
    return {};
  }
  if (fieldbus.ipAddresses.empty()) {
    return std::unexpected("fieldbus.ipAddresses must list at least one drive for spoe");
  }
  const auto isEmpty = [](const std::string& address) { return address.empty(); };
  if (std::ranges::any_of(fieldbus.ipAddresses, isEmpty)) {
    return std::unexpected("fieldbus.ipAddresses must not contain an empty address");
  }
  static constexpr std::array kModes{"monitor", "control"};
  if (std::find(kModes.begin(), kModes.end(), fieldbus.spoe.mode) == kModes.end()) {
    return std::unexpected("fieldbus.spoe.mode must be one of: monitor, control");
  }
  // SPOE_WATCHDOG_TIMEOUT_MIN_MS in the firmware. A smaller value would be raised to it silently.
  if (fieldbus.spoe.watchdogMs < 50) {
    return std::unexpected("fieldbus.spoe.watchdogMs must be at least 50");
  }
  if (fieldbus.spoe.port == 0) {
    return std::unexpected("fieldbus.spoe.port must be greater than 0");
  }
  return {};
}

Config withResolvedDirectories(Config config, const std::filesystem::path& userCacheRoot) {
  const auto resolve = [&userCacheRoot](std::string& directory, const char* subdirectory) {
    if (directory.empty()) {
      directory = (userCacheRoot / subdirectory).string();
    }
  };
  config.userCache.directory = userCacheRoot.string();
  resolve(config.logging.file.directory, "logs");
  resolve(config.parameterCache.directory, "parameters");
  resolve(config.esiCache.directory, "esis");
  resolve(config.recorder.dumpDir, "dumps");
  return config;
}
