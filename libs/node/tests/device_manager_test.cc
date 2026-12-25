#include "node/device_manager.h"

#include <gtest/gtest.h>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <expected>
#include <map>
#include <memory>
#include <mutex>
#include <nlohmann/json.hpp>
#include <span>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "comm/fieldbus_driver.h"
#include "node/synapticon.h"

namespace {

using mm::comm::AlState;
using mm::comm::FieldbusDriver;
using mm::comm::OdEntry;
using mm::comm::OdRead;
using mm::comm::SlaveDiagnostics;
using mm::comm::SlaveInfo;
using mm::node::DeviceManager;
using mm::node::DeviceParameterValue;

// Reads one device's mailboxActive() through a handle, which is how off-RT code reaches a device.
bool mailboxActive(DeviceManager& dm, uint16_t slavePosition) {
  const auto device = dm.deviceAt(slavePosition);
  return device ? device->mailboxActive() : false;
}

/// Minimal FieldbusDriver test double. init() returns a configurable result;
/// scan() reports a configurable slave count. Every other method is a trivial
/// stub — the lifecycle tests below never reach them.
class FakeDriver : public FieldbusDriver {
 public:
  explicit FakeDriver(bool initSucceeds, int slaves = 1)
      : initSucceeds_(initSucceeds), slaves_(slaves) {}

  /// AL Status reported by readStates() for every queried slave (bits 3:0 = state).
  uint16_t reportState = 0;

  /// The object dictionary that readObjectDictionary() reports for every slave.
  std::vector<mm::comm::OdEntry> od;

  /// How many times readObjectDictionary() ran.
  int odReads = 0;

  /// How many times readSdo() ran.
  int sdoReads = 0;
  int sdoWrites = 0;

  /// AL state of each slave, by position. A slave listed here reports it in place of reportState,
  /// and transitionToState() moves it to the commanded state, unless refuses names that state.
  std::map<uint16_t, uint16_t> states;

  /// The state a slave does not reach: transitionToState() leaves it where it is.
  std::map<uint16_t, uint16_t> refuses;

  /// Every transitionToState() call, as the commanded positions and the target state.
  std::vector<std::pair<std::vector<uint16_t>, AlState>> commanded;

  /// Slaves that readStates() reports as not answering, with the reason. Every other slave answers.
  std::map<uint16_t, mm::comm::Reachability> unreachable;

  /// Returned by readDevicesOnWire(). Nothing means the transport cannot count, as over SPoE.
  std::optional<int> devicesOnWire;

  /// Name returned by slaveInfo() for every position (drives Device::name()).
  std::string deviceName;

  /// Vendor/product returned by slaveInfo() (drive Device::vendorId()/productCode()/productName()).
  uint32_t vendorId = 0;
  uint32_t productCode = 0;

  /// Returned verbatim by busConfig() — empty unless a test populates it.
  std::vector<mm::comm::SlaveConfig> busConfigData;

  /// Returned verbatim by readDiagnostics() — empty unless a test populates it.
  std::vector<mm::comm::SlaveDiagnostics> diagnosticsData;

  /// Returned verbatim by readDcSync() — empty unless a test populates it.
  std::vector<mm::comm::DcSyncDiagnostics> dcSyncData;

  /// Returned by processDataWatchdog(); also the echo base for setProcessDataWatchdog().
  mm::comm::ProcessDataWatchdogConfig watchdogConfig{.enabled = true,
                                                     .running = true,
                                                     .timeout = std::chrono::milliseconds(100),
                                                     .divider = 2498,
                                                     .ticks = 1000};

  /// Records the last setProcessDataWatchdog() call so tests can assert the forwarded arguments.
  uint16_t lastWatchdogPosition = 0;
  std::chrono::nanoseconds lastWatchdogTimeout{0};

  std::expected<void, std::string> init() override {
    if (!initSucceeds_) {
      return std::unexpected("fake init failure");
    }
    return {};
  }

  std::expected<int, std::string> scan() override { return slaves_; }

  SlaveInfo slaveInfo(uint16_t) const override {
    return {.name = deviceName,
            .vendorId = vendorId,
            .productCode = productCode,
            .revisionNumber = 0,
            .serialNumber = 0,
            .escType = std::nullopt,
            .mailboxWriteOnce = false};
  }
  std::expected<void, std::string> configureProcessData() override { return {}; }
  mm::comm::PdoLayout processDataLayout() override { return {}; }
  std::vector<mm::comm::SlaveConfig> busConfig() const override { return busConfigData; }
  int exchangeProcessData(std::span<const uint8_t>, std::span<uint8_t>) override { return 0; }
  void stop() override {}

  std::expected<std::vector<SlaveStateRaw>, std::string> readStates(
      const std::vector<uint16_t>& positions) override {
    // Mimic ecx_readstate: a read refreshes the cached state that slaveState() returns.
    cachedState_ = reportState;
    std::vector<SlaveStateRaw> result;
    for (const uint16_t position : positions) {
      const auto it = unreachable.find(position);
      const auto state = this->states.find(position);
      const uint16_t alStatus = state == this->states.end() ? reportState : state->second;
      result.push_back(it == unreachable.end()
                           ? SlaveStateRaw{.alStatus = alStatus, .alStatusCode = 0}
                           : SlaveStateRaw{.reachability = it->second});
    }
    return result;
  }

  std::optional<int> readDevicesOnWire() override { return devicesOnWire; }

  uint16_t slaveState(uint16_t position) const override {
    const auto state = states.find(position);
    return state == states.end() ? cachedState_ : state->second;
  }
  // Emulated SOMANET drives all speak CoE, so their PDO mapping is read over the mailbox
  // (not from SII) — the CoE-mapping reads these tests program are what drive readFlatPdoMapping.
  uint16_t mailboxProtocols(uint16_t) const override {
    return mm::comm::MailboxConfig::kProtocolCoe;
  }

  std::expected<std::vector<SlaveDiagnostics>, std::string> readDiagnostics(
      const std::vector<uint16_t>&) override {
    return diagnosticsData;
  }

  std::expected<std::vector<mm::comm::DcSyncDiagnostics>, std::string> readDcSync(
      const std::vector<uint16_t>&) override {
    return dcSyncData;
  }

  std::expected<std::vector<uint8_t>, std::string> readSdo(uint16_t, uint16_t, uint8_t) override {
    ++sdoReads;
    return std::vector<uint8_t>{};
  }

  std::expected<void, std::string> writeSdo(uint16_t, uint16_t, uint8_t,
                                            std::span<const uint8_t>) override {
    ++sdoWrites;
    return {};
  }

  std::expected<OdRead, std::string> readObjectDictionary(uint16_t) override {
    ++odReads;
    return OdRead{.entries = od, .missingEntries = 0};
  }

  std::expected<std::vector<uint8_t>, mm::comm::FoeError> readFile(
      uint16_t, const std::string&, std::chrono::milliseconds) override {
    return std::vector<uint8_t>{};
  }

  std::expected<void, mm::comm::FoeError> writeFile(uint16_t, const std::string&,
                                                    std::span<const uint8_t>) override {
    return {};
  }

  std::expected<void, std::string> readRegister(uint16_t, uint16_t, std::span<uint8_t>) override {
    return {};
  }

  std::expected<void, std::string> writeRegister(uint16_t, uint16_t,
                                                 std::span<const uint8_t>) override {
    return {};
  }

  std::expected<mm::comm::ProcessDataWatchdogConfig, std::string> processDataWatchdog(
      uint16_t) override {
    return watchdogConfig;
  }

  std::expected<mm::comm::ProcessDataWatchdogConfig, mm::comm::ProcessDataWatchdogError>
  setProcessDataWatchdog(uint16_t slavePosition, std::chrono::nanoseconds timeout) override {
    lastWatchdogPosition = slavePosition;
    lastWatchdogTimeout = timeout;
    // Echo the request as the "programmed" config, mimicking a driver that achieved it exactly.
    watchdogConfig.timeout = timeout;
    watchdogConfig.enabled = timeout != std::chrono::nanoseconds::zero();
    return watchdogConfig;
  }

  void transitionToState(const std::vector<uint16_t>& positions, std::optional<AlState>,
                         AlState target, std::chrono::steady_clock::duration,
                         std::chrono::steady_clock::duration, std::function<void()>,
                         std::function<bool()>) override {
    ++transitions;
    commanded.emplace_back(positions, target);
    for (const uint16_t position : positions) {
      const auto refused = refuses.find(position);
      const bool refusesTarget =
          refused != refuses.end() && refused->second == static_cast<uint16_t>(target);
      if (states.contains(position) && !refusesTarget) {
        states[position] = static_cast<uint16_t>(target);
      }
    }
  }

  std::optional<std::string> stateChangeRefusal() const override { return refusal; }

  /// Returned by stateChangeRefusal() — nullopt unless a test sets it.
  std::optional<std::string> refusal;
  /// Counts transitionToState() calls.
  int transitions = 0;

 private:
  bool initSucceeds_;
  int slaves_;
  uint16_t cachedState_ = 0;  // refreshed by readStates(); returned by slaveState()
};

TEST(DeviceManagerInit, SuccessfulInitMarksInitialised) {
  DeviceManager dm;
  EXPECT_FALSE(dm.initialised());

  auto result = dm.init(std::make_unique<FakeDriver>(true));
  EXPECT_TRUE(result.has_value());
  EXPECT_TRUE(dm.initialised());
}

TEST(DeviceManagerInit, FailedInitLeavesUninitialised) {
  DeviceManager dm;

  auto result = dm.init(std::make_unique<FakeDriver>(false));
  ASSERT_FALSE(result.has_value());
  // The half-dead driver must be dropped — otherwise initialised() lies and the
  // next control-plane call dereferences a context that never opened.
  EXPECT_FALSE(dm.initialised());
}

TEST(DeviceManagerInit, ScanAfterFailedInitReturnsErrorNotCrash) {
  DeviceManager dm;
  (void)dm.init(std::make_unique<FakeDriver>(false));

  // Regression: previously scan() ran on a retained driver whose context was
  // null and segfaulted. It must now fail cleanly.
  auto scan = dm.scan();
  EXPECT_FALSE(scan.has_value());
}

TEST(DeviceManagerInit, InitCanBeRetriedAfterFailureWithoutReset) {
  DeviceManager dm;
  (void)dm.init(std::make_unique<FakeDriver>(false));
  ASSERT_FALSE(dm.initialised());

  auto retry = dm.init(std::make_unique<FakeDriver>(true));
  EXPECT_TRUE(retry.has_value());
  EXPECT_TRUE(dm.initialised());
}

TEST(DeviceManagerInit, SecondInitWhileInitialisedIsRejected) {
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::make_unique<FakeDriver>(true)).has_value());

  // One-shot contract: re-init must be rejected (caller must reset() first) so a
  // live driver is never replaced out from under the Devices referencing it.
  auto again = dm.init(std::make_unique<FakeDriver>(true));
  EXPECT_FALSE(again.has_value());
  EXPECT_TRUE(dm.initialised());

  dm.reset();
  EXPECT_FALSE(dm.initialised());
  EXPECT_TRUE(dm.init(std::make_unique<FakeDriver>(true)).has_value());
}

TEST(DeviceManagerMailbox, PreOpStateMarksMailboxActive) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  FakeDriver* raw = driver.get();  // dm keeps ownership; raw stays valid

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  // The scan reads the device states, so the mailbox is known to be live at once.
  ASSERT_TRUE(dm.hasDevice(1));
  EXPECT_TRUE(mailboxActive(dm, 1));

  // Dropping back to INIT must flip the mailbox inactive again.
  raw->reportState = static_cast<uint16_t>(AlState::Init);
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  EXPECT_FALSE(mailboxActive(dm, 1));
}

TEST(DeviceManagerState, ADriverThatRefusesStateChangesIsNeverCommanded) {
  // SPoE in Monitor mode refuses every state change, because a PLC owns the state. The reason must
  // reach the caller as the error, and the driver must not be asked to transition at all.
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  driver->refusal = "the PLC owns the state";
  FakeDriver* raw = driver.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  EXPECT_EQ(dm.stateChangeRefusal(), std::optional<std::string>("the PLC owns the state"));

  const auto result = dm.transitionToState({}, AlState::SafeOp, std::chrono::seconds(1));
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error(), "the PLC owns the state");
  EXPECT_EQ(raw->transitions, 0);
}

TEST(DeviceManagerState, ReportsADeviceThatDoesNotAnswer) {
  auto driver = std::make_unique<FakeDriver>(true, 2);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  driver->unreachable[2] = mm::comm::Reachability::AddressLost;

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  const auto states = dm.deviceStates({});
  ASSERT_TRUE(states.has_value());
  ASSERT_EQ(states->size(), 2U);
  EXPECT_EQ((*states)[0].reachability, mm::comm::Reachability::Answering);
  EXPECT_EQ((*states)[0].alState, static_cast<uint16_t>(AlState::PreOp));
  EXPECT_EQ((*states)[1].reachability, mm::comm::Reachability::AddressLost);
  EXPECT_EQ((*states)[1].alState, 0);

  const nlohmann::json json = (*states)[1];
  EXPECT_EQ(json["reachability"], "addressLost");
}

TEST(DeviceManagerState, ADeviceThatDoesNotAnswerDoesNotFailTheOthers) {
  // A device that does not answer has no state to validate. Validating its zeroed state anyway
  // would refuse the whole request as an illegal transition.
  auto driver = std::make_unique<FakeDriver>(true, 2);
  driver->reportState = static_cast<uint16_t>(AlState::Init);
  driver->unreachable[2] = mm::comm::Reachability::NotAnswering;
  FakeDriver* raw = driver.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  const auto result = dm.transitionToState({}, AlState::PreOp, std::chrono::seconds(1));
  ASSERT_TRUE(result.has_value()) << result.error();
  EXPECT_EQ(raw->transitions, 1);
  ASSERT_EQ(result->size(), 2U);
  EXPECT_EQ((*result)[0].reachability, mm::comm::Reachability::Answering);
  EXPECT_EQ((*result)[1].reachability, mm::comm::Reachability::NotAnswering);
}

// A bus of @p initial.size() devices, scanned, each in the AL state given for it.
std::pair<std::unique_ptr<DeviceManager>, FakeDriver*> busInStates(
    const std::vector<AlState>& initial) {
  auto driver = std::make_unique<FakeDriver>(true, static_cast<int>(initial.size()));
  for (std::size_t i = 0; i < initial.size(); ++i) {
    driver->states[static_cast<uint16_t>(i + 1)] = static_cast<uint16_t>(initial[i]);
  }
  FakeDriver* raw = driver.get();
  auto dm = std::make_unique<DeviceManager>();
  EXPECT_TRUE(dm->init(std::move(driver)).has_value());
  EXPECT_TRUE(dm->scan().has_value());
  raw->commanded.clear();
  return {std::move(dm), raw};
}

using Commanded = std::vector<std::pair<std::vector<uint16_t>, AlState>>;

TEST(DeviceManagerStateWalk, ClimbsOneStateAtATime) {
  auto [dm, driver] = busInStates({AlState::Init, AlState::Init});

  const auto result = dm->transitionToState({}, AlState::Op, std::chrono::seconds(1));

  ASSERT_TRUE(result.has_value()) << result.error();
  EXPECT_EQ(
      driver->commanded,
      (Commanded{{{1, 2}, AlState::PreOp}, {{1, 2}, AlState::SafeOp}, {{1, 2}, AlState::Op}}));
  for (const auto& info : *result) {
    EXPECT_EQ(info.alState, static_cast<uint16_t>(AlState::Op));
  }
}

TEST(DeviceManagerStateWalk, LeavesBootThroughInit) {
  auto [dm, driver] = busInStates({AlState::Boot});

  const auto result = dm->transitionToState({}, AlState::PreOp, std::chrono::seconds(1));

  ASSERT_TRUE(result.has_value()) << result.error();
  EXPECT_EQ(driver->commanded, (Commanded{{{1}, AlState::Init}, {{1}, AlState::PreOp}}));
}

TEST(DeviceManagerStateWalk, EntersBootThroughInit) {
  auto [dm, driver] = busInStates({AlState::PreOp});

  const auto result = dm->transitionToState({}, AlState::Boot, std::chrono::seconds(1));

  ASSERT_TRUE(result.has_value()) << result.error();
  EXPECT_EQ(driver->commanded, (Commanded{{{1}, AlState::Init}, {{1}, AlState::Boot}}));
}

TEST(DeviceManagerStateWalk, DropsInOneStep) {
  auto [dm, driver] = busInStates({AlState::SafeOp});

  const auto result = dm->transitionToState({}, AlState::Init, std::chrono::seconds(1));

  ASSERT_TRUE(result.has_value()) << result.error();
  EXPECT_EQ(driver->commanded, (Commanded{{{1}, AlState::Init}}));
}

TEST(DeviceManagerStateWalk, CommandsADeviceAlreadyThereOnce) {
  // As a single transition always did, so that an error the device holds is acknowledged.
  auto [dm, driver] = busInStates({AlState::PreOp});

  const auto result = dm->transitionToState({}, AlState::PreOp, std::chrono::seconds(1));

  ASSERT_TRUE(result.has_value()) << result.error();
  EXPECT_EQ(driver->commanded, (Commanded{{{1}, AlState::PreOp}}));
}

TEST(DeviceManagerStateWalk, DevicesInDifferentStatesTakeTheLowestStepFirst) {
  // Device 1 needs a mailbox before device 2's step to SAFEOP maps the bus.
  auto [dm, driver] = busInStates({AlState::Init, AlState::PreOp});

  const auto result = dm->transitionToState({}, AlState::SafeOp, std::chrono::seconds(1));

  ASSERT_TRUE(result.has_value()) << result.error();
  EXPECT_EQ(driver->commanded,
            (Commanded{{{1}, AlState::PreOp}, {{2}, AlState::SafeOp}, {{1}, AlState::SafeOp}}));
}

TEST(DeviceManagerStateWalk, StopsAtTheFirstStepADeviceDoesNotReach) {
  auto [dm, driver] = busInStates({AlState::Init});
  driver->refuses[1] = static_cast<uint16_t>(AlState::SafeOp);

  const auto result = dm->transitionToState({}, AlState::Op, std::chrono::seconds(1));

  ASSERT_TRUE(result.has_value()) << result.error();
  EXPECT_EQ(driver->commanded, (Commanded{{{1}, AlState::PreOp}, {{1}, AlState::SafeOp}}));
  ASSERT_EQ(result->size(), 1U);
  EXPECT_EQ((*result)[0].alState, static_cast<uint16_t>(AlState::PreOp));
}

TEST(DeviceManagerChangeState, CommandsOneLegalTransition) {
  auto [dm, driver] = busInStates({AlState::Init});

  const auto result = dm->changeState({}, AlState::PreOp, std::chrono::seconds(1));

  ASSERT_TRUE(result.has_value()) << result.error().message;
  EXPECT_EQ(driver->commanded, (Commanded{{{1}, AlState::PreOp}}));
}

TEST(DeviceManagerChangeState, RefusesAnIllegalTransitionAndCommandsNothing) {
  // One device that cannot take the step refuses the whole request, so no device moves.
  auto [dm, driver] = busInStates({AlState::PreOp, AlState::Init});

  const auto result = dm->changeState({}, AlState::SafeOp, std::chrono::seconds(1));

  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error().kind, mm::node::StateChangeError::Kind::kIllegalTransition);
  EXPECT_TRUE(driver->commanded.empty());
}

TEST(DeviceManagerChangeState, NeverTakesADeviceInBootToAnExchangeState) {
  auto [dm, driver] = busInStates({AlState::Boot});

  for (const auto target : {AlState::PreOp, AlState::SafeOp, AlState::Op}) {
    const auto result = dm->changeState({}, target, std::chrono::seconds(1));
    ASSERT_FALSE(result.has_value());
    EXPECT_EQ(result.error().kind, mm::node::StateChangeError::Kind::kIllegalTransition);
  }
  EXPECT_TRUE(driver->commanded.empty());
}

// Scans a bus of @p slaves devices, all in PREOP, with as many on the wire.
std::pair<std::unique_ptr<DeviceManager>, FakeDriver*> scannedBus(int slaves) {
  auto driver = std::make_unique<FakeDriver>(true, slaves);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  driver->devicesOnWire = slaves;
  FakeDriver* raw = driver.get();
  auto dm = std::make_unique<DeviceManager>();
  EXPECT_TRUE(dm->init(std::move(driver)).has_value());
  EXPECT_TRUE(dm->scan().has_value());
  return {std::move(dm), raw};
}

TEST(DeviceManagerScanStatus, NotRequiredWhileTheBusMatchesTheScan) {
  auto [dm, driver] = scannedBus(2);
  const auto status = dm->scanStatus();
  ASSERT_TRUE(status.has_value()) << status.error();
  EXPECT_FALSE(status->required);
  EXPECT_EQ(status->devicesOnWire, std::optional<int>(2));
  EXPECT_EQ(status->devicesScanned, 2);
  EXPECT_TRUE(status->unreachable.empty());
}

TEST(DeviceManagerScanStatus, RequiredWhenADeviceIsAddedWithoutAReset) {
  // Every known device keeps its address and answers, so only the count shows the change.
  auto [dm, driver] = scannedBus(2);
  driver->devicesOnWire = 3;
  const auto status = dm->scanStatus();
  ASSERT_TRUE(status.has_value()) << status.error();
  EXPECT_TRUE(status->required);
  EXPECT_TRUE(status->unreachable.empty());
}

TEST(DeviceManagerScanStatus, RequiredWhenADeviceDoesNotAnswer) {
  auto [dm, driver] = scannedBus(3);
  driver->unreachable[2] = mm::comm::Reachability::AddressLost;
  driver->unreachable[3] = mm::comm::Reachability::NotAnswering;
  const auto status = dm->scanStatus();
  ASSERT_TRUE(status.has_value()) << status.error();
  EXPECT_TRUE(status->required);
  EXPECT_EQ(status->unreachable, (std::vector<uint16_t>{2, 3}));

  const nlohmann::json json = *status;
  EXPECT_EQ(json["unreachable"], nlohmann::json::array({2, 3}));
  EXPECT_EQ(json["devicesOnWire"], 3);
}

TEST(DeviceManagerScanStatus, WithoutACountOnlyTheDevicesDecide) {
  auto [dm, driver] = scannedBus(2);
  driver->devicesOnWire = std::nullopt;
  auto status = dm->scanStatus();
  ASSERT_TRUE(status.has_value()) << status.error();
  EXPECT_FALSE(status->required);
  const nlohmann::json json = *status;
  EXPECT_TRUE(json["devicesOnWire"].is_null());

  driver->unreachable[1] = mm::comm::Reachability::NotAnswering;
  status = dm->scanStatus();
  ASSERT_TRUE(status.has_value()) << status.error();
  EXPECT_TRUE(status->required);
}

TEST(DeviceManagerScanStatus, RequiredBeforeTheFirstScan) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->devicesOnWire = 1;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  const auto status = dm.scanStatus();
  ASSERT_TRUE(status.has_value()) << status.error();
  EXPECT_TRUE(status->required);
  EXPECT_EQ(status->devicesScanned, 0);
}

TEST(DeviceManagerScanStatus, FailsWithoutADriver) {
  DeviceManager dm;
  EXPECT_FALSE(dm.scanStatus().has_value());
}

TEST(DeviceManagerState, NoRefusalWithoutADriver) {
  const DeviceManager dm;
  EXPECT_FALSE(dm.stateChangeRefusal().has_value());
}

TEST(DeviceManagerMailbox, ErrorIndicatorDoesNotDisableMailbox) {
  // A device in SAFEOP with the AL error bit set still answers mailbox requests, so the
  // mailbox must report active — the error is surfaced separately via the AL status.
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState =
      static_cast<uint16_t>(AlState::SafeOp) | 0x0010u;  // bit 4 = AL error indicator

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());

  ASSERT_TRUE(dm.hasDevice(1));
  EXPECT_TRUE(mailboxActive(dm, 1));
}

TEST(DeviceManagerDelegates, UnknownDeviceErrors) {
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::make_unique<FakeDriver>(true, 1)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  // Position 99 does not exist — the find-and-delegate path must report it, not crash.
  EXPECT_FALSE(static_cast<bool>(dm.deviceAt(99)));
  EXPECT_FALSE(dm.writeDeviceParameterValue(99, 0x6064, 0x00, DeviceParameterValue{uint32_t{1}})
                   .has_value());
  EXPECT_FALSE(dm.readDeviceParameterValue(99, 0x6064, 0x00, /*refreshFromBus=*/true).has_value());
  EXPECT_FALSE(dm.readDeviceParameterValue(99, 0x6064, 0x00, /*refreshFromBus=*/false).has_value());
}

TEST(DeviceManagerDelegates, AFreshReadWithoutAMailboxIsRefused) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  mm::comm::OdEntry entry;
  entry.index = 0x2001;
  entry.objectCode = 7;
  entry.dataType = 0x0007;
  entry.bitLength = 32;
  entry.access = 0x0007;
  entry.name = "Commutation angle offset";
  driver->od = {entry};
  auto* raw = driver.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  // In PREOP the fresh read goes to the bus. The fake answers an SDO read with no bytes, so it
  // fails as a transfer, which is not the refusal below.
  const auto preOp = dm.readDeviceParameterValue(1, 0x2001, 0, /*refreshFromBus=*/true);
  ASSERT_FALSE(preOp.has_value());
  EXPECT_EQ(preOp.error().kind, mm::node::ParameterError::Kind::kTransferFailed);

  // The device drops to INIT, where it has no mailbox. The cached value is the last one read, so a
  // fresh read is refused rather than served as if it were live.
  raw->reportState = static_cast<uint16_t>(AlState::Init);
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  const auto fresh = dm.readDeviceParameterValue(1, 0x2001, 0, /*refreshFromBus=*/true);
  ASSERT_FALSE(fresh.has_value());
  EXPECT_EQ(fresh.error().kind, mm::node::ParameterError::Kind::kNoMailbox);
  EXPECT_NE(fresh.error().message.find("source=cache"), std::string::npos);
  EXPECT_TRUE(dm.readDeviceParameterValue(1, 0x2001, 0, /*refreshFromBus=*/false).has_value());
}

TEST(DeviceManagerDelegates, ParametersAreNotInitialisedWithoutAMailbox) {
  for (const AlState state : {AlState::Init, AlState::Boot}) {
    auto driver = std::make_unique<FakeDriver>(true, 1);
    driver->reportState = static_cast<uint16_t>(state);
    auto* raw = driver.get();
    DeviceManager dm;
    ASSERT_TRUE(dm.init(std::move(driver)).has_value());
    ASSERT_TRUE(dm.scan().has_value());
    ASSERT_TRUE(dm.deviceStates({}).has_value());

    // Refused before any bus traffic, and without marking the device, so the automatic read on the
    // way up to PREOP still runs.
    const auto refused = dm.initializeDeviceParameters(1, false);
    ASSERT_FALSE(refused.has_value());
    EXPECT_EQ(refused.error().kind, mm::node::ParameterError::Kind::kNoMailbox);
    EXPECT_NE(refused.error().message.find(mm::comm::toString(state)), std::string::npos);
    EXPECT_EQ(raw->odReads, 0);
    EXPECT_FALSE(dm.deviceAt(1)->parametersUnavailable());

    raw->reportState = static_cast<uint16_t>(AlState::PreOp);
    ASSERT_TRUE(dm.deviceStates({}).has_value());
    EXPECT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
    EXPECT_EQ(raw->odReads, 1);
  }

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::make_unique<FakeDriver>(true, 1)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  const auto unknown = dm.initializeDeviceParameters(99, false);
  ASSERT_FALSE(unknown.has_value());
  EXPECT_EQ(unknown.error().kind, mm::node::ParameterError::Kind::kUnknownDevice);
}

TEST(DeviceManagerDelegates, ParameterValuesAreNotReadWithoutAMailbox) {
  for (const AlState state : {AlState::Init, AlState::Boot}) {
    auto driver = std::make_unique<FakeDriver>(true, 1);
    driver->reportState = static_cast<uint16_t>(AlState::PreOp);
    mm::comm::OdEntry entry;
    entry.index = 0x2001;
    entry.objectCode = 7;
    entry.dataType = 0x0007;
    entry.bitLength = 32;
    entry.access = 0x0007;
    entry.name = "Commutation angle offset";
    driver->od = {entry};
    auto* raw = driver.get();
    DeviceManager dm;
    ASSERT_TRUE(dm.init(std::move(driver)).has_value());
    ASSERT_TRUE(dm.scan().has_value());
    ASSERT_TRUE(dm.deviceStates({}).has_value());
    ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());

    raw->reportState = static_cast<uint16_t>(state);
    ASSERT_TRUE(dm.deviceStates({}).has_value());
    const int readsBefore = raw->sdoReads;
    const auto refused = dm.readAllDeviceParameterValues(1);
    ASSERT_FALSE(refused.has_value());
    EXPECT_EQ(refused.error().kind, mm::node::ParameterError::Kind::kNoMailbox);
    EXPECT_NE(refused.error().message.find(mm::comm::toString(state)), std::string::npos);
    EXPECT_EQ(raw->sdoReads, readsBefore);

    raw->reportState = static_cast<uint16_t>(AlState::PreOp);
    ASSERT_TRUE(dm.deviceStates({}).has_value());
    EXPECT_TRUE(dm.readAllDeviceParameterValues(1).has_value());
    EXPECT_GT(raw->sdoReads, readsBefore);
  }

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::make_unique<FakeDriver>(true, 1)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  const auto unknown = dm.readAllDeviceParameterValues(99);
  ASSERT_FALSE(unknown.has_value());
  EXPECT_EQ(unknown.error().kind, mm::node::ParameterError::Kind::kUnknownDevice);
}

TEST(DeviceManagerDelegates, ParameterValuesAreNotReadWithoutAList) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  auto* raw = driver.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  ASSERT_FALSE(dm.deviceAt(1)->hasParameters());

  const auto refused = dm.readAllDeviceParameterValues(1);
  ASSERT_FALSE(refused.has_value());
  EXPECT_EQ(refused.error().kind, mm::node::ParameterError::Kind::kNoParameters);
  EXPECT_NE(refused.error().message.find("parameters/init"), std::string::npos);
  EXPECT_EQ(raw->sdoReads, 0);
}

TEST(DeviceManagerDelegates, AWriteWithoutAMailboxIsRefused) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  mm::comm::OdEntry entry;
  entry.index = 0x2001;
  entry.objectCode = 7;
  entry.dataType = 0x0007;
  entry.bitLength = 32;
  entry.access = 0x003F;
  entry.name = "Commutation angle offset";
  driver->od = {entry};
  auto* raw = driver.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  const auto before = dm.readDeviceParameterValue(1, 0x2001, 0, /*refreshFromBus=*/false);
  ASSERT_TRUE(before.has_value());

  for (const AlState state : {AlState::Init, AlState::Boot}) {
    raw->reportState = static_cast<uint16_t>(state);
    ASSERT_TRUE(dm.deviceStates({}).has_value());
    const auto refused =
        dm.writeDeviceParameterValue(1, 0x2001, 0, DeviceParameterValue{uint32_t{7}});
    ASSERT_FALSE(refused.has_value());
    EXPECT_EQ(refused.error().kind, mm::node::ParameterError::Kind::kNoMailbox);
    EXPECT_NE(refused.error().message.find("PREOP"), std::string::npos);

    // Nothing reached the cache.
    const auto after = dm.readDeviceParameterValue(1, 0x2001, 0, /*refreshFromBus=*/false);
    ASSERT_TRUE(after.has_value());
    EXPECT_EQ(after->currentValue(), before->currentValue());
    EXPECT_EQ(after->syncState, before->syncState);
  }
  // A value the type cannot hold is still a bad request, also without a mailbox.
  const auto invalid = dm.writeDeviceParameterValue(1, 0x2001, 0, DeviceParameterValue{-1.5});
  ASSERT_FALSE(invalid.has_value());
  EXPECT_EQ(invalid.error().kind, mm::node::ParameterError::Kind::kInvalidValue);
}

TEST(DeviceManagerDelegates, AReadOnlyParameterIsNotWritten) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  mm::comm::OdEntry entry;
  entry.index = 0x1000;
  entry.objectCode = 7;
  entry.dataType = 0x0007;
  entry.bitLength = 32;
  entry.access = 0x0007;  // read-only: no write bits
  entry.name = "Device type";
  driver->od = {entry};
  auto* raw = driver.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  const auto before = dm.readDeviceParameterValue(1, 0x1000, 0, /*refreshFromBus=*/false);
  ASSERT_TRUE(before.has_value());

  // Refused in PREOP, and in INIT too, before the missing mailbox: it is never writable.
  for (const AlState state : {AlState::PreOp, AlState::Init}) {
    raw->reportState = static_cast<uint16_t>(state);
    ASSERT_TRUE(dm.deviceStates({}).has_value());
    const auto refused =
        dm.writeDeviceParameterValue(1, 0x1000, 0, DeviceParameterValue{uint32_t{7}});
    ASSERT_FALSE(refused.has_value());
    EXPECT_EQ(refused.error().kind, mm::node::ParameterError::Kind::kNotWritable);
    EXPECT_NE(refused.error().message.find("read-only"), std::string::npos);
  }
  const auto after = dm.readDeviceParameterValue(1, 0x1000, 0, /*refreshFromBus=*/false);
  ASSERT_TRUE(after.has_value());
  EXPECT_EQ(after->currentValue(), before->currentValue());
  EXPECT_EQ(after->syncState, before->syncState);
}

TEST(DeviceManagerDelegates, AnSdoReadWithoutAMailboxIsRefused) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  auto* raw = driver.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());

  // In PREOP the upload goes to the bus, with no parameter list.
  (void)dm.readDeviceSdo(1, 0x1000, 0);
  EXPECT_EQ(raw->sdoReads, 1);

  for (const AlState state : {AlState::Init, AlState::Boot}) {
    raw->reportState = static_cast<uint16_t>(state);
    ASSERT_TRUE(dm.deviceStates({}).has_value());
    const auto refused = dm.readDeviceSdo(1, 0x1000, 0);
    ASSERT_FALSE(refused.has_value());
    EXPECT_EQ(refused.error().kind, mm::node::ParameterError::Kind::kNoMailbox);
    EXPECT_NE(refused.error().message.find("PREOP"), std::string::npos);
  }
  EXPECT_EQ(raw->sdoReads, 1);

  const auto unknown = dm.readDeviceSdo(99, 0x1000, 0);
  ASSERT_FALSE(unknown.has_value());
  EXPECT_EQ(unknown.error().kind, mm::node::ParameterError::Kind::kUnknownDevice);
}

TEST(DeviceManagerDelegates, AnSdoWriteWithoutAMailboxIsRefused) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  auto* raw = driver.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  const std::vector<uint8_t> bytes{0x01, 0x00};

  // In PREOP the download goes to the bus, with no parameter list.
  EXPECT_TRUE(dm.writeDeviceSdo(1, 0x6060, 0, bytes).has_value());
  EXPECT_EQ(raw->sdoWrites, 1);

  for (const AlState state : {AlState::Init, AlState::Boot}) {
    raw->reportState = static_cast<uint16_t>(state);
    ASSERT_TRUE(dm.deviceStates({}).has_value());
    const auto refused = dm.writeDeviceSdo(1, 0x6060, 0, bytes);
    ASSERT_FALSE(refused.has_value());
    EXPECT_EQ(refused.error().kind, mm::node::ParameterError::Kind::kNoMailbox);
    EXPECT_NE(refused.error().message.find("PREOP"), std::string::npos);
  }
  EXPECT_EQ(raw->sdoWrites, 1);

  const auto unknown = dm.writeDeviceSdo(99, 0x6060, 0, bytes);
  ASSERT_FALSE(unknown.has_value());
  EXPECT_EQ(unknown.error().kind, mm::node::ParameterError::Kind::kUnknownDevice);
}

TEST(DeviceManagerDelegates, AWriteOnlyParameterIsNotReadFromTheBus) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(AlState::PreOp);
  mm::comm::OdEntry entry;
  entry.index = 0x1024;
  entry.objectCode = 7;
  entry.dataType = 0x0005;
  entry.bitLength = 8;
  entry.access = 0x0038;  // write-only: no read bits
  entry.name = "OS command mode";
  driver->od = {entry};
  auto* raw = driver.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  const int readsBefore = raw->sdoReads;

  const auto refused = dm.readDeviceParameterValue(1, 0x1024, 0, /*refreshFromBus=*/true);
  ASSERT_FALSE(refused.has_value());
  EXPECT_EQ(refused.error().kind, mm::node::ParameterError::Kind::kNotReadable);
  EXPECT_NE(refused.error().message.find("source=cache"), std::string::npos);
  EXPECT_EQ(raw->sdoReads, readsBefore);
  EXPECT_TRUE(dm.readDeviceParameterValue(1, 0x1024, 0, /*refreshFromBus=*/false).has_value());
}

// A scanned device with one writable object, the controlword, in the AL state @p state.
std::unique_ptr<FakeDriver> controlwordDriver(mm::comm::AlState state) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(state);
  mm::comm::OdEntry entry;
  entry.index = 0x6040;
  entry.objectCode = 7;
  entry.dataType = 0x0006;
  entry.bitLength = 16;
  entry.access = 0x003F;
  entry.name = "Controlword";
  driver->od = {entry};
  return driver;
}

TEST(DeviceManagerReadParameters, InInitTheReadIsRefusedAndNothingIsSent) {
  auto driver = controlwordDriver(mm::comm::AlState::PreOp);
  FakeDriver* raw = driver.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  raw->reportState = static_cast<uint16_t>(mm::comm::AlState::Init);
  ASSERT_TRUE(dm.deviceStates({}).has_value());

  const int before = raw->sdoReads;
  const std::vector<mm::node::DeviceParameterValueRead> reads = {
      {.slavePosition = 1, .index = 0x6040, .subindex = 0}};
  const auto results = dm.readDeviceParameterValues(reads);
  ASSERT_FALSE(results[0].outcome.has_value());
  EXPECT_EQ(results[0].outcome.error().kind, mm::node::ParameterError::Kind::kNoMailbox);
  // The list has no source=cache, so the refusal does not send the caller there.
  EXPECT_EQ(results[0].outcome.error().message.find("source=cache"), std::string::npos);
  EXPECT_EQ(raw->sdoReads, before);
}

TEST(DeviceManagerWriteParameters, AFailedValueDoesNotStopTheOnesAfterIt) {
  using Kind = mm::node::ParameterError::Kind;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(controlwordDriver(mm::comm::AlState::PreOp)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());

  const std::vector<mm::node::DeviceParameterValueWrite> writes = {
      {.slavePosition = 99, .index = 0x6040, .subindex = 0, .value = uint64_t{15}},
      {.slavePosition = 1, .index = 0x5FFF, .subindex = 0, .value = uint64_t{15}},
      {.slavePosition = 1, .index = 0x6040, .subindex = 0, .value = uint64_t{70000}},
      {.slavePosition = 1, .index = 0x6040, .subindex = 0, .value = uint64_t{6}}};
  const auto results = dm.writeDeviceParameterValues(writes);
  ASSERT_EQ(results.size(), writes.size());
  EXPECT_EQ(results[0].slavePosition, 99);
  EXPECT_EQ(results[0].outcome.error().kind, Kind::kUnknownDevice);
  EXPECT_EQ(results[1].outcome.error().kind, Kind::kUnknownParameter);
  EXPECT_EQ(results[2].outcome.error().kind, Kind::kInvalidValue);
  ASSERT_TRUE(results[3].outcome.has_value()) << results[3].outcome.error();
  EXPECT_EQ(*results[3].outcome, mm::node::DeviceParameterValueWriteResult::Via::kSdo);

  const nlohmann::json json = results;
  EXPECT_TRUE(json[0]["via"].is_null());
  EXPECT_TRUE(json[0]["error"].is_string());
  EXPECT_EQ(json[3]["via"], "sdo");
  EXPECT_TRUE(json[3]["error"].is_null());
}

TEST(DeviceManagerWriteParameters, InInitTheValueIsRefusedAndNotKept) {
  auto driver = controlwordDriver(mm::comm::AlState::PreOp);
  FakeDriver* raw = driver.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  raw->reportState = static_cast<uint16_t>(mm::comm::AlState::Init);
  ASSERT_TRUE(dm.deviceStates({}).has_value());

  const std::vector<mm::node::DeviceParameterValueWrite> writes = {
      {.slavePosition = 1, .index = 0x6040, .subindex = 0, .value = uint64_t{15}}};
  const auto results = dm.writeDeviceParameterValues(writes);
  ASSERT_FALSE(results[0].outcome.has_value());
  EXPECT_EQ(results[0].outcome.error().kind, mm::node::ParameterError::Kind::kNoMailbox);
  // The cell is what a later cycle would send, so the refused value must not be in it.
  const auto parameter = dm.readDeviceParameterValue(1, 0x6040, 0, /*refreshFromBus=*/false);
  ASSERT_TRUE(parameter.has_value()) << parameter.error();
  EXPECT_NE(parameter->scalar<uint16_t>(), 15);
}

TEST(DeviceManagerWatchdog, GetReturnsDriverConfig) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->watchdogConfig = {.enabled = true,
                            .running = true,
                            .timeout = std::chrono::milliseconds(200),
                            .divider = 2498,
                            .ticks = 2000};
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  auto wd = dm.processDataWatchdog(1);
  ASSERT_TRUE(wd.has_value());
  EXPECT_TRUE(wd->enabled);
  EXPECT_EQ(wd->timeout, std::chrono::milliseconds(200));
  EXPECT_EQ(wd->ticks, 2000);
}

TEST(DeviceManagerWatchdog, SetForwardsPositionAndTimeout) {
  auto driver = std::make_unique<FakeDriver>(true, 2);
  FakeDriver* raw = driver.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  auto result = dm.setProcessDataWatchdog(2, std::chrono::milliseconds(250));
  ASSERT_TRUE(result.has_value());
  EXPECT_EQ(raw->lastWatchdogPosition, 2);
  EXPECT_EQ(raw->lastWatchdogTimeout, std::chrono::milliseconds(250));
  EXPECT_TRUE(result->enabled);
  EXPECT_EQ(result->timeout, std::chrono::milliseconds(250));

  // A zero timeout disables the watchdog.
  auto disabled = dm.setProcessDataWatchdog(2, std::chrono::nanoseconds::zero());
  ASSERT_TRUE(disabled.has_value());
  EXPECT_FALSE(disabled->enabled);
}

TEST(DeviceManagerWatchdog, UnknownDeviceAndNoDriverError) {
  DeviceManager dm;
  // Before init there is no driver — both accessors must report it, not crash.
  EXPECT_FALSE(dm.processDataWatchdog(1).has_value());
  EXPECT_FALSE(dm.setProcessDataWatchdog(1, std::chrono::milliseconds(100)).has_value());

  ASSERT_TRUE(dm.init(std::make_unique<FakeDriver>(true, 1)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  // Position 99 does not exist.
  EXPECT_FALSE(dm.processDataWatchdog(99).has_value());
  EXPECT_FALSE(dm.setProcessDataWatchdog(99, std::chrono::milliseconds(100)).has_value());
}

TEST(DeviceManagerMailbox, InitStateKeepsMailboxInactive) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->reportState = static_cast<uint16_t>(AlState::Init);

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.deviceStates({}).has_value());

  ASSERT_TRUE(dm.hasDevice(1));
  EXPECT_FALSE(mailboxActive(dm, 1));
}

TEST(DeviceManagerBusConfig, EnrichesDriverConfigWithDeviceName) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->deviceName = "Axis A";
  mm::comm::SlaveConfig cfg{};
  cfg.slavePosition = 1;
  cfg.configuredAddress = 0x1001;
  cfg.outputBits = 96;
  cfg.inputBits = 128;
  cfg.syncManagers.push_back(mm::comm::SyncManagerConfig{
      .index = 2, .physicalStart = 0x1100, .length = 12, .flags = 0x10024, .type = 3});
  cfg.fmmus.push_back(mm::comm::FmmuConfig{.index = 0,
                                           .logicalStart = 0,
                                           .length = 12,
                                           .logicalStartBit = 0,
                                           .logicalEndBit = 7,
                                           .physicalStart = 0x1100,
                                           .physicalStartBit = 0,
                                           .type = 1,
                                           .active = 1});
  driver->busConfigData = {cfg};

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  // busConfig() passes the driver's per-slave config through and attaches the device name.
  auto config = dm.busConfig();
  ASSERT_EQ(config.size(), 1u);
  EXPECT_EQ(config[0].deviceName, "Axis A");
  // Foreign/zero vendor: productName falls back to the SII name.
  EXPECT_EQ(config[0].productName, "Axis A");
  EXPECT_EQ(config[0].config.slavePosition, 1);
  ASSERT_EQ(config[0].config.syncManagers.size(), 1u);
  EXPECT_EQ(config[0].config.syncManagers[0].type, 3);
  ASSERT_EQ(config[0].config.fmmus.size(), 1u);
  EXPECT_EQ(config[0].config.fmmus[0].type, 1);

  // to_json exposes the resolved name and the nested SM/FMMU arrays.
  nlohmann::json j = config[0];
  EXPECT_EQ(j.at("deviceName"), "Axis A");
  EXPECT_EQ(j.at("productName"), "Axis A");
  ASSERT_EQ(j.at("syncManagers").size(), 1u);
  EXPECT_EQ(j.at("syncManagers")[0].at("type"), 3);
  EXPECT_EQ(j.at("fmmus")[0].at("active"), true);
}

TEST(DeviceManagerBusConfig, ResolvesSomanetProductName) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->deviceName = "SOMANET";  // the generic SII name every SOMANET drive reports
  driver->vendorId = mm::node::kSynapticonVendorId;
  driver->productCode = 0x00000301;  // SOMANET Circulo
  mm::comm::SlaveConfig cfg{};
  cfg.slavePosition = 1;
  driver->busConfigData = {cfg};

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  auto config = dm.busConfig();
  ASSERT_EQ(config.size(), 1u);
  EXPECT_EQ(config[0].deviceName, "SOMANET");
  EXPECT_EQ(config[0].productName, "SOMANET Circulo");
}

TEST(DeviceManagerBusConfig, EmptyWithoutDriver) {
  DeviceManager dm;
  EXPECT_TRUE(dm.busConfig().empty());
}

TEST(DeviceManagerDiagnostics, EnrichesDriverDiagnosticsWithDeviceName) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->deviceName = "Axis A";
  mm::comm::SlaveDiagnostics diag{};
  diag.slavePosition = 1;
  diag.ports[0] = mm::comm::PortDiagnostics{.linkUp = true,
                                            .loopClosed = false,
                                            .communication = true,
                                            .invalidFrame = 3,
                                            .rxError = 1,
                                            .forwardedError = 0,
                                            .lostLink = 2};
  diag.processingUnitError = 7;
  diag.pdiWatchdog = 5;
  driver->diagnosticsData = {diag};

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  // deviceDiagnostics() passes the driver's per-slave counters through and attaches the name.
  auto result = dm.deviceDiagnostics({});
  ASSERT_TRUE(result.has_value());
  ASSERT_EQ(result->size(), 1u);
  EXPECT_EQ((*result)[0].deviceName, "Axis A");
  EXPECT_EQ((*result)[0].diagnostics.slavePosition, 1);
  EXPECT_EQ((*result)[0].diagnostics.ports[0].invalidFrame, 3);
  EXPECT_EQ((*result)[0].diagnostics.processingUnitError, 7);

  // to_json exposes the resolved name, the per-port array, and the scalar counters.
  nlohmann::json j = (*result)[0];
  EXPECT_EQ(j.at("deviceName"), "Axis A");
  ASSERT_EQ(j.at("ports").size(), 4u);
  EXPECT_EQ(j.at("ports")[0].at("linkUp"), true);
  EXPECT_EQ(j.at("ports")[0].at("lostLink"), 2);
  EXPECT_EQ(j.at("processingUnitError"), 7);
  EXPECT_EQ(j.at("pdiWatchdog"), 5);
}

TEST(DeviceManagerDiagnostics, ErrorsWithoutDriver) {
  DeviceManager dm;
  EXPECT_FALSE(dm.deviceDiagnostics({}).has_value());
}

TEST(DeviceManagerDcSync, EnrichesDriverDcSyncWithDeviceName) {
  auto driver = std::make_unique<FakeDriver>(true, 1);
  driver->deviceName = "Axis A";
  driver->dcSyncData = {mm::comm::DcSyncDiagnostics{.slavePosition = 1,
                                                    .dcCapable = true,
                                                    .referenceClock = true,
                                                    .propagationDelay = 300,
                                                    .systemTimeDifference = -42}};

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(driver)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  // dcSync() passes the driver's per-slave DC status through and attaches the resolved name.
  auto result = dm.dcSync({});
  ASSERT_TRUE(result.has_value());
  ASSERT_EQ(result->size(), 1u);
  EXPECT_EQ((*result)[0].deviceName, "Axis A");
  EXPECT_EQ((*result)[0].dcSync.slavePosition, 1);
  EXPECT_TRUE((*result)[0].dcSync.referenceClock);
  EXPECT_EQ((*result)[0].dcSync.systemTimeDifference, -42);

  // to_json exposes the resolved name alongside the decoded DC fields.
  nlohmann::json j = (*result)[0];
  EXPECT_EQ(j.at("deviceName"), "Axis A");
  EXPECT_EQ(j.at("dcCapable"), true);
  EXPECT_EQ(j.at("referenceClock"), true);
  EXPECT_EQ(j.at("propagationDelay"), 300);
  EXPECT_EQ(j.at("systemTimeDifference"), -42);
}

TEST(DeviceManagerDcSync, ErrorsWithoutDriver) {
  DeviceManager dm;
  EXPECT_FALSE(dm.dcSync({}).has_value());
}

TEST(DeviceManagerPositions, BulkMethodsRejectUnknownPosition) {
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::make_unique<FakeDriver>(true, 1)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  // Only position 1 was discovered. A caller-supplied position outside the device set must be
  // rejected up front (mirroring the single-device 404) — never forwarded to the driver, where
  // it would index a fixed-size slave array out of bounds. Regression for the unvalidated
  // positions path through deviceStates / deviceDiagnostics / dcSync / transitionToState.
  EXPECT_FALSE(dm.deviceStates({99}).has_value());
  EXPECT_FALSE(dm.deviceDiagnostics({99}).has_value());
  EXPECT_FALSE(dm.dcSync({99}).has_value());
  EXPECT_FALSE(
      dm.transitionToState({99}, AlState::PreOp, std::chrono::milliseconds(0)).has_value());

  // A mix of valid and invalid is still rejected — the whole request fails on the unknown one.
  EXPECT_FALSE(dm.deviceStates({1, 99}).has_value());

  // The empty list (all devices) and the known position still succeed.
  EXPECT_TRUE(dm.deviceStates({}).has_value());
  EXPECT_TRUE(dm.deviceStates({1}).has_value());
}

// --- device() and deviceSet()
// ---------------------------------------------------------------------

TEST(DeviceManagerDevice, ResolvesTheAddressedDevice) {
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::make_unique<FakeDriver>(true, 3)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  const auto device = dm.deviceAt(2);
  ASSERT_TRUE(static_cast<bool>(device));
  EXPECT_EQ(device->slavePosition(), 2);
}

TEST(DeviceManagerDevice, IsFalsyForAnUnknownPosition) {
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::make_unique<FakeDriver>(true)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  EXPECT_FALSE(static_cast<bool>(dm.deviceAt(99)));
  EXPECT_EQ(dm.deviceAt(99).get(), nullptr);
}

TEST(DeviceManagerDevice, ReportsOneWordingForAnUnknownPosition) {
  const std::expected<void, std::string> result = mm::node::deviceNotFound(99);
  ASSERT_FALSE(result.has_value());
  EXPECT_EQ(result.error(), "no device at bus position 99");
}

TEST(DeviceManagerDeviceSet, IsEmptyRatherThanNullBeforeInit) {
  const DeviceManager dm;
  const auto set = dm.deviceSet();
  ASSERT_NE(set, nullptr);
  EXPECT_TRUE(set->devices.empty());
  EXPECT_EQ(set->driver, nullptr);
}

// The point of the DeviceSet: a handle keeps its device alive across a rescan, and the rescan does
// not wait for the holder. Both halves matter — the old design guaranteed the first by blocking the
// second, which is what made a long procedure and a rescan mutually exclusive.
TEST(DeviceManagerDeviceSet, ARescanNeitherWaitsForAHolderNorInvalidatesIt) {
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::make_unique<FakeDriver>(true, 2)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  const auto held = dm.deviceAt(1);
  ASSERT_TRUE(static_cast<bool>(held));
  const uint16_t position = held->slavePosition();
  const uint64_t generation = dm.topologyGeneration();

  // No thread and no timing: if the rescan waited for the handle, this call would never return.
  ASSERT_TRUE(dm.scan().has_value());
  EXPECT_GT(dm.topologyGeneration(), generation);

  // The retired device is still there to be read. It is no longer the device at that position.
  EXPECT_EQ(held->slavePosition(), position);
  EXPECT_NE(held.get(), dm.deviceAt(1).get());
}

TEST(DeviceManagerDeviceSet, AResetLeavesAHeldDeviceReadable) {
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::make_unique<FakeDriver>(true)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  const auto held = dm.deviceAt(1);
  ASSERT_TRUE(static_cast<bool>(held));
  dm.reset();

  EXPECT_EQ(held->slavePosition(), 1);
  EXPECT_FALSE(dm.initialised());
  EXPECT_FALSE(static_cast<bool>(dm.deviceAt(1)));
}

}  // namespace
