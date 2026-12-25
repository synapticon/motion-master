#include "node/process_image.h"

#include <gtest/gtest.h>

#include <array>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <expected>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <memory>
#include <nlohmann/json.hpp>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <thread>
#include <utility>
#include <variant>
#include <vector>

#include "comm/fieldbus_driver.h"
#include "comm/vendor_ids.h"
#include "fake_bus.h"
#include "node/device.h"
#include "node/device_manager.h"
#include "node/process_data.h"

namespace {

using mm::node::testing::FakeBus;
using mm::node::testing::kI32;
using mm::node::testing::kU16;
using mm::node::testing::kU8;
using mm::node::testing::makeCia402Bus;
using mm::node::testing::pdoEntry;
using mm::node::testing::programMapping;
using mm::node::testing::u16le;
using mm::node::testing::u32le;
using mm::node::testing::u8le;

using mm::comm::AlState;
using mm::comm::FieldbusDriver;
using mm::comm::OdEntry;
using mm::comm::PdoLayout;
using mm::comm::SlaveInfo;
using mm::comm::SlaveIo;
using mm::node::buildProcessImage;
using mm::node::Device;
using mm::node::DeviceManager;
using mm::node::DeviceParameterValue;
using mm::node::extractBits;
using mm::node::insertBits;
using mm::node::ProcessDataRing;

/// Fieldbus fake: serves canned SDO reads (so readFlatPdoMapping works), returns a programmed
/// process-data layout, and on exchange records the outputs it received and copies a canned
/// input image back. Position-agnostic SDO map — every slave reports the same mapping.

TEST(BuildProcessImage, RebasesEntriesOntoEachSlaveWindow) {
  FakeBus bus;
  bus.state = static_cast<uint16_t>(AlState::PreOp);  // the mapping is read over the mailbox
  programMapping(bus);

  // Two devices, each 6 bytes per direction; device 2's window follows device 1's.
  Device d1(1, bus);
  Device d2(2, bus);
  ASSERT_TRUE(d1.readFlatPdoMapping().has_value());
  ASSERT_TRUE(d2.readFlatPdoMapping().has_value());
  std::vector<Device> devices;
  devices.push_back(std::move(d1));
  devices.push_back(std::move(d2));

  PdoLayout layout;
  layout.outputBytes = 12;
  layout.inputBytes = 12;
  layout.expectedWkc = 6;
  layout.slaves = {SlaveIo{.slavePosition = 1,
                           .outputOffset = 0,
                           .outputBytes = 6,
                           .inputOffset = 0,
                           .inputBytes = 6},
                   SlaveIo{.slavePosition = 2,
                           .outputOffset = 6,
                           .outputBytes = 6,
                           .inputOffset = 6,
                           .inputBytes = 6}};

  auto image = buildProcessImage(layout, devices);
  ASSERT_TRUE(image.has_value());
  EXPECT_EQ(image->outputBytes, 12u);
  EXPECT_EQ(image->inputBytes, 12u);
  EXPECT_EQ(image->expectedWkc, 6);

  ASSERT_EQ(image->outputs.size(), 4u);
  // Device 1 outputs at the start of the output image.
  EXPECT_EQ(image->outputs[0].index, 0x6040);
  EXPECT_EQ(image->outputs[0].bitOffset, 0u);
  EXPECT_EQ(image->outputs[1].index, 0x607A);
  EXPECT_EQ(image->outputs[1].bitOffset, 16u);
  // Device 2 outputs rebased past device 1's 6-byte window (48 bits).
  EXPECT_EQ(image->outputs[2].slavePosition, 2);
  EXPECT_EQ(image->outputs[2].index, 0x6040);
  EXPECT_EQ(image->outputs[2].bitOffset, 48u);
  EXPECT_EQ(image->outputs[3].index, 0x607A);
  EXPECT_EQ(image->outputs[3].bitOffset, 64u);

  ASSERT_EQ(image->inputs.size(), 4u);
  EXPECT_EQ(image->inputs[2].slavePosition, 2);
  EXPECT_EQ(image->inputs[2].index, 0x6041);
  EXPECT_EQ(image->inputs[2].bitOffset, 48u);
}

// Programs one 8-byte mapping per direction that names 0x2001 and 0x2007 between real objects, as
// a SOMANET dictionary does in place of 0x0000 padding.
void programSomanetPaddingMapping(FakeBus& bus) {
  bus.program(0x1C12, 0x00, u8le(1));
  bus.program(0x1C12, 0x01, u16le(0x1600));
  bus.program(0x1600, 0x00, u8le(4));
  bus.program(0x1600, 0x01, pdoEntry(0x6040, 0x00, 16));  // controlword @0
  bus.program(0x1600, 0x02, pdoEntry(0x2001, 0x00, 8));   // padding @16
  bus.program(0x1600, 0x03, pdoEntry(0x2007, 0x00, 8));   // padding @24
  bus.program(0x1600, 0x04, pdoEntry(0x607A, 0x00, 32));  // target position @32
  bus.program(0x1C13, 0x00, u8le(1));
  bus.program(0x1C13, 0x01, u16le(0x1A00));
  bus.program(0x1A00, 0x00, u8le(3));
  bus.program(0x1A00, 0x01, pdoEntry(0x6041, 0x00, 16));  // statusword @0
  bus.program(0x1A00, 0x02, pdoEntry(0x2001, 0x00, 16));  // padding @16
  bus.program(0x1A00, 0x03, pdoEntry(0x6064, 0x00, 32));  // actual position @32
}

std::expected<mm::node::ProcessImage, std::string> buildOneDeviceImage(FakeBus& bus,
                                                                       uint32_t windowBytes) {
  Device d(1, bus);
  if (auto r = d.readFlatPdoMapping(); !r) {
    return std::unexpected(r.error());
  }
  std::vector<Device> devices;
  devices.push_back(std::move(d));
  PdoLayout layout;
  layout.outputBytes = windowBytes;
  layout.inputBytes = windowBytes;
  layout.slaves = {SlaveIo{.slavePosition = 1,
                           .outputOffset = 0,
                           .outputBytes = windowBytes,
                           .inputOffset = 0,
                           .inputBytes = windowBytes}};
  return buildProcessImage(layout, devices);
}

TEST(BuildProcessImage, TreatsSomanetPaddingIndicesAsPadding) {
  FakeBus bus;
  bus.state = static_cast<uint16_t>(AlState::PreOp);  // the mapping is read over the mailbox
  bus.vendorId = mm::comm::kSynapticonVendorId;
  programSomanetPaddingMapping(bus);

  auto image = buildOneDeviceImage(bus, 8);
  ASSERT_TRUE(image.has_value());

  // The padding entries bind nothing, and every other entry keeps its offset.
  ASSERT_EQ(image->outputs.size(), 2u);
  EXPECT_EQ(image->outputs[0].index, 0x6040);
  EXPECT_EQ(image->outputs[1].index, 0x607A);
  EXPECT_EQ(image->outputs[1].bitOffset, 32u);
  ASSERT_EQ(image->inputs.size(), 2u);
  EXPECT_EQ(image->inputs[0].index, 0x6041);
  EXPECT_EQ(image->inputs[1].index, 0x6064);
  EXPECT_EQ(image->inputs[1].bitOffset, 32u);

  // Not found means not mapped, so a read or a write of the object goes over SDO.
  EXPECT_FALSE(image->find(1, 0x2001, 0x00).has_value());
  EXPECT_FALSE(image->find(1, 0x2007, 0x00).has_value());
}

TEST(BuildProcessImage, KeepsTheSameIndicesOnADeviceOfAnotherVendor) {
  FakeBus bus;
  bus.state = static_cast<uint16_t>(AlState::PreOp);  // the mapping is read over the mailbox
  bus.vendorId = 0x00000002;
  programSomanetPaddingMapping(bus);

  auto image = buildOneDeviceImage(bus, 8);
  ASSERT_TRUE(image.has_value());

  ASSERT_EQ(image->outputs.size(), 4u);
  EXPECT_EQ(image->outputs[1].index, 0x2001);
  EXPECT_EQ(image->outputs[1].bitOffset, 16u);
  EXPECT_EQ(image->outputs[2].index, 0x2007);
  EXPECT_EQ(image->outputs[2].bitOffset, 24u);
  ASSERT_EQ(image->inputs.size(), 3u);
  EXPECT_EQ(image->inputs[1].index, 0x2001);
  EXPECT_TRUE(image->find(1, 0x2001, 0x00).has_value());
}

TEST(BuildProcessImage, KeepsAnOrdinarySomanetMapping) {
  FakeBus bus;
  bus.state = static_cast<uint16_t>(AlState::PreOp);  // the mapping is read over the mailbox
  bus.vendorId = mm::comm::kSynapticonVendorId;
  programMapping(bus);

  auto image = buildOneDeviceImage(bus, 6);
  ASSERT_TRUE(image.has_value());

  ASSERT_EQ(image->outputs.size(), 2u);
  EXPECT_EQ(image->outputs[0].index, 0x6040);
  EXPECT_EQ(image->outputs[1].index, 0x607A);
  EXPECT_EQ(image->outputs[1].bitOffset, 16u);
  ASSERT_EQ(image->inputs.size(), 2u);
  EXPECT_EQ(image->inputs[1].index, 0x6064);
}

TEST(BuildProcessImage, RejectsMappingWiderThanItsWindow) {
  FakeBus bus;
  bus.state = static_cast<uint16_t>(AlState::PreOp);  // the mapping is read over the mailbox
  programMapping(bus);                                // 48 output bits
  Device d(1, bus);
  ASSERT_TRUE(d.readFlatPdoMapping().has_value());
  std::vector<Device> devices;
  devices.push_back(std::move(d));

  PdoLayout layout;
  layout.outputBytes = 4;  // only 32 bits — too small for the 48-bit mapping
  layout.inputBytes = 6;
  layout.slaves = {SlaveIo{
      .slavePosition = 1, .outputOffset = 0, .outputBytes = 4, .inputOffset = 0, .inputBytes = 6}};

  auto image = buildProcessImage(layout, devices);
  EXPECT_FALSE(image.has_value());
}

TEST(BuildProcessImage, RejectsImageLargerThanCapacity) {
  // A driver layout whose combined image exceeds the IOmap capacity must be rejected at the shared
  // chokepoint — not left to produce out-of-bounds spans in exchangeProcessData. The cap is on the
  // combined image ([all outputs | all inputs] share one IOmap), not each direction. The size
  // guard runs before any per-device work, so an empty device set is enough to exercise it.
  std::vector<Device> devices;
  PdoLayout layout;

  layout.outputBytes = mm::comm::kMaxProcessImageBytes + 1;
  layout.inputBytes = 0;
  EXPECT_FALSE(buildProcessImage(layout, devices).has_value());

  layout.outputBytes = 0;
  layout.inputBytes = mm::comm::kMaxProcessImageBytes + 1;
  EXPECT_FALSE(buildProcessImage(layout, devices).has_value());

  // Directions that each fit but together exceed capacity are rejected — the cap is on the sum.
  layout.outputBytes = mm::comm::kMaxProcessImageBytes;
  layout.inputBytes = mm::comm::kMaxProcessImageBytes;
  EXPECT_FALSE(buildProcessImage(layout, devices).has_value());

  // A combined image exactly at capacity is accepted (no devices/mappings here, so an empty image).
  layout.outputBytes = mm::comm::kMaxProcessImageBytes / 2;
  layout.inputBytes = mm::comm::kMaxProcessImageBytes / 2;
  EXPECT_TRUE(buildProcessImage(layout, devices).has_value());
}

TEST(DeviceManagerProcessData, ConfigurePublishesAndExchangePublishesInputs) {
  auto bus = std::make_unique<FakeBus>();
  programMapping(*bus);
  bus->slaves = 1;
  bus->layout.outputBytes = 6;
  bus->layout.inputBytes = 6;
  bus->layout.expectedWkc = 3;
  bus->layout.slaves = {SlaveIo{
      .slavePosition = 1, .outputOffset = 0, .outputBytes = 6, .inputOffset = 0, .inputBytes = 6}};
  // Statusword 0x0237, actual position 0x11223344 — little-endian in the input image.
  bus->cannedInputs = {0x37, 0x02, 0x44, 0x33, 0x22, 0x11};

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  EXPECT_FALSE(dm.processDataConfigured());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  EXPECT_TRUE(dm.processDataConfigured());

  // Before any exchange nothing is recorded.
  EXPECT_EQ(dm.recorderHead(), 0u);

  dm.exchangeProcessData();

  // One cycle recorded; its raw input image is the newest record.
  ASSERT_EQ(dm.recorderHead(), 1u);
  ProcessDataRing::Record rec;
  ASSERT_TRUE(dm.readRecord(0, rec));
  ASSERT_EQ(rec.inputs.size(), 6u);
  EXPECT_EQ(rec.inputs[0], 0x37);
  EXPECT_EQ(rec.inputs[1], 0x02);
  EXPECT_EQ(rec.inputs[2], 0x44);
  EXPECT_EQ(rec.inputs[5], 0x11);

  // After reset, exchange is gated off again.
  dm.reset();
  EXPECT_FALSE(dm.processDataConfigured());
  dm.exchangeProcessData();  // no-op, must not crash
}

// A DeviceManager on one fake device whose image is mapped, with a recorder of @p capacity cycles.
std::unique_ptr<DeviceManager> mappedManager(uint32_t capacity, const std::string& dumpDir = {}) {
  auto bus = std::make_unique<FakeBus>();
  programMapping(*bus);
  bus->slaves = 1;
  bus->layout.outputBytes = 6;
  bus->layout.inputBytes = 6;
  bus->layout.expectedWkc = 3;
  bus->layout.slaves = {SlaveIo{
      .slavePosition = 1, .outputOffset = 0, .outputBytes = 6, .inputOffset = 0, .inputBytes = 6}};
  auto dm = std::make_unique<DeviceManager>();
  mm::node::DeviceManagerConfig config;
  config.recorderCapacity = capacity;
  config.recorderDumpDir = dumpDir;
  EXPECT_TRUE(dm->init(std::move(bus), config).has_value());
  EXPECT_TRUE(dm->scan().has_value());
  EXPECT_TRUE(dm->configureProcessData().has_value());
  return dm;
}

// The fixed prefix fields of a `.mmpd` dump that say which span it holds.
struct DumpPrefix {
  uint16_t flags = 0;
  uint64_t startSequence = 0;
  uint64_t rowCount = 0;
  uint64_t spanFromNs = 0;
  uint64_t spanToNs = 0;
};

DumpPrefix readPrefix(const std::string& dump) {
  DumpPrefix p;
  std::memcpy(&p.flags, dump.data() + 6, sizeof(p.flags));
  std::memcpy(&p.startSequence, dump.data() + 8, sizeof(p.startSequence));
  std::memcpy(&p.rowCount, dump.data() + 16, sizeof(p.rowCount));
  std::memcpy(&p.spanFromNs, dump.data() + 36, sizeof(p.spanFromNs));
  std::memcpy(&p.spanToNs, dump.data() + 44, sizeof(p.spanToNs));
  return p;
}

// A mark on the recorder clock that lies strictly between the cycles before it and after it.
uint64_t markBetweenCycles() {
  std::this_thread::sleep_for(std::chrono::milliseconds{1});
  const uint64_t mark = mm::node::recorderClockNs();
  std::this_thread::sleep_for(std::chrono::milliseconds{1});
  return mark;
}

TEST(DeviceManagerProcessData, ADumpFromAMarkHoldsOnlyTheCyclesAfterIt) {
  auto dm = mappedManager(64);
  for (int i = 0; i < 3; ++i) {
    dm->exchangeProcessData();
  }
  const uint64_t mark = markBetweenCycles();
  for (int i = 0; i < 4; ++i) {
    dm->exchangeProcessData();
  }

  auto dump = dm->dumpProcessDataBuffer({.fromNs = mark, .toNs = std::nullopt});
  ASSERT_TRUE(dump.has_value()) << dump.error().message;
  const DumpPrefix prefix = readPrefix(*dump);
  EXPECT_EQ(prefix.startSequence, 3u);
  EXPECT_EQ(prefix.rowCount, 4u);
  EXPECT_EQ(prefix.flags, 0u);
  EXPECT_EQ(prefix.spanFromNs, mark);  // the file says which span it was asked for
  EXPECT_EQ(prefix.spanToNs, 0u);

  // With no range, the dump is the whole ring.
  auto whole = dm->dumpProcessDataBuffer();
  ASSERT_TRUE(whole.has_value()) << whole.error().message;
  EXPECT_EQ(readPrefix(*whole).rowCount, 7u);
}

TEST(DeviceManagerProcessData, ADumpUpToAMarkHoldsOnlyTheCyclesBeforeIt) {
  auto dm = mappedManager(64);
  dm->exchangeProcessData();
  const uint64_t from = markBetweenCycles();
  dm->exchangeProcessData();
  dm->exchangeProcessData();
  const uint64_t to = markBetweenCycles();
  dm->exchangeProcessData();

  auto dump = dm->dumpProcessDataBuffer({.fromNs = from, .toNs = to});
  ASSERT_TRUE(dump.has_value()) << dump.error().message;
  EXPECT_EQ(readPrefix(*dump).startSequence, 1u);
  EXPECT_EQ(readPrefix(*dump).rowCount, 2u);
}

TEST(DeviceManagerProcessData, ADumpOfASpanTheRingOverwroteSaysItStartsLate) {
  auto dm = mappedManager(4);
  dm->exchangeProcessData();
  const uint64_t mark = markBetweenCycles();
  for (int i = 0; i < 10; ++i) {
    dm->exchangeProcessData();
  }

  auto dump = dm->dumpProcessDataBuffer({.fromNs = mark, .toNs = std::nullopt});
  ASSERT_TRUE(dump.has_value()) << dump.error().message;
  const DumpPrefix prefix = readPrefix(*dump);
  EXPECT_EQ(prefix.rowCount, 4u);
  EXPECT_EQ(prefix.flags, mm::node::kDumpFlagIncompleteStart);
}

TEST(DeviceManagerProcessData, ADumpOfASpanARemapDiscardedSaysItStartsLate) {
  auto dm = mappedManager(64);
  const uint64_t mark = markBetweenCycles();
  dm->exchangeProcessData();
  ASSERT_TRUE(dm->configureProcessData().has_value());  // a re-map allocates a new ring
  dm->exchangeProcessData();

  auto dump = dm->dumpProcessDataBuffer({.fromNs = mark, .toNs = std::nullopt});
  ASSERT_TRUE(dump.has_value()) << dump.error().message;
  EXPECT_EQ(readPrefix(*dump).rowCount, 1u);
  EXPECT_EQ(readPrefix(*dump).flags, mm::node::kDumpFlagIncompleteStart);
}

TEST(DeviceManagerProcessData, ADumpOfASpanWithNoCycleIsRefused) {
  auto dm = mappedManager(64);
  dm->exchangeProcessData();
  const uint64_t mark = markBetweenCycles();
  auto dump = dm->dumpProcessDataBuffer({.fromNs = mark, .toNs = std::nullopt});
  ASSERT_FALSE(dump.has_value());
  EXPECT_EQ(dump.error().message, "the recorder holds no cycle in the span");
  EXPECT_EQ(dump.error().kind, mm::node::ProcessDataDumpError::Kind::kNothingToDump);
}

TEST(DeviceManagerProcessData, ADumpFileThatCannotBeWrittenIsAWriteFailure) {
  namespace fs = std::filesystem;
  // A regular file where the dump directory should be.
  const fs::path blocker = fs::path(::testing::TempDir()) / "mm_dump_blocker";
  std::ofstream(blocker) << "x";
  auto dm = mappedManager(64, (blocker / "dumps").string());
  dm->exchangeProcessData();
  auto file = dm->dumpProcessData();
  fs::remove(blocker);
  ASSERT_FALSE(file.has_value());
  EXPECT_EQ(file.error().kind, mm::node::ProcessDataDumpError::Kind::kWriteFailed);
}

TEST(DeviceManagerProcessData, ADumpFileNeverReplacesAnEarlierOne) {
  namespace fs = std::filesystem;
  const fs::path dir = fs::path(::testing::TempDir()) / "mm_dump_names";
  fs::remove_all(dir);
  auto dm = mappedManager(64, dir.string());
  dm->exchangeProcessData();

  // They are written in the same second, and nothing is recorded between them.
  std::set<std::string> paths;
  for (int i = 0; i < 5; ++i) {
    auto file = dm->dumpProcessData();
    ASSERT_TRUE(file.has_value()) << file.error().message;
    paths.insert(file->path);
  }
  EXPECT_EQ(paths.size(), 5u);
  for (const std::string& path : paths) {
    EXPECT_TRUE(fs::exists(path)) << path;
  }
  fs::remove_all(dir);
}

// --- bit copy helpers --------------------------------------------------------

TEST(DeviceManagerFollowState, PublishesTheImageWhenAnotherMasterReachesOp) {
  // SPoE in Monitor mode: a PLC moves the drive, and nothing calls transitionToState.
  auto bus = mm::node::testing::makeCia402Bus();
  bus->refusal = "a PLC owns the state";
  bus->state = static_cast<uint16_t>(AlState::PreOp);
  FakeBus* raw = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  ASSERT_TRUE(dm.followObservedStates().has_value());
  EXPECT_FALSE(dm.processDataConfigured());
  EXPECT_EQ(raw->configureCalls, 0);

  raw->state = static_cast<uint16_t>(AlState::Op);
  ASSERT_TRUE(dm.followObservedStates().has_value());
  EXPECT_TRUE(dm.processDataConfigured());
  EXPECT_EQ(raw->configureCalls, 1);
  EXPECT_EQ(dm.expectedWorkingCounter(), 3);
  // The dictionary is read before the image is built, so each entry has a cell to decode into.
  EXPECT_TRUE(dm.deviceAt(1)->hasParameters());
  raw->cannedInputs = {0x37, 0x02, 0x44, 0x33, 0x22, 0x11};
  dm.exchangeProcessData();
  EXPECT_EQ(dm.deviceAt(1)->value<uint16_t>(0x6041, 0x00), std::optional<uint16_t>(0x0237));

  // Nothing changed, so nothing is re-mapped.
  ASSERT_TRUE(dm.followObservedStates().has_value());
  EXPECT_EQ(raw->configureCalls, 1);
}

TEST(DeviceManagerScan, MapsADeviceTheScanFindsInOp) {
  // An SPoE drive starts in OP, so no transitionToState publishes its image.
  auto bus = mm::node::testing::makeCia402Bus();
  FakeBus* raw = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  EXPECT_TRUE(dm.processDataConfigured());
  EXPECT_EQ(raw->configureCalls, 1);
  EXPECT_EQ(dm.expectedWorkingCounter(), 3);
  // The dictionary is read before the image is built, so each entry has a cell to decode into.
  EXPECT_TRUE(dm.deviceAt(1)->hasParameters());
  raw->cannedInputs = {0x37, 0x02, 0x44, 0x33, 0x22, 0x11};
  dm.exchangeProcessData();
  EXPECT_EQ(dm.deviceAt(1)->value<uint16_t>(0x6041, 0x00), std::optional<uint16_t>(0x0237));
}

TEST(DeviceManagerScan, LeavesADeviceBelowSafeOpUnmapped) {
  // A SOEM scan leaves every slave below SAFEOP. The scan then reads nothing more.
  auto bus = mm::node::testing::makeCia402Bus();
  bus->state = static_cast<uint16_t>(AlState::PreOp);
  FakeBus* raw = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  EXPECT_FALSE(dm.processDataConfigured());
  EXPECT_EQ(raw->configureCalls, 0);
  EXPECT_FALSE(dm.deviceAt(1)->hasParameters());
}

TEST(DeviceManagerFollowState, DoesNotReMapWhatTheScanMapped) {
  // SPoE in Monitor mode with the drive in OP: the scan maps it, and the follower agrees.
  auto bus = mm::node::testing::makeCia402Bus();
  bus->refusal = "a PLC owns the state";
  FakeBus* raw = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_EQ(raw->configureCalls, 1);

  ASSERT_TRUE(dm.followObservedStates().has_value());
  EXPECT_TRUE(dm.processDataConfigured());
  EXPECT_EQ(raw->configureCalls, 1);
}

TEST(DeviceManagerFollowState, TearsDownWhenNoDeviceExchangesAndReMapsOnReturn) {
  // The PLC can change the PDO mapping in PREOP, so a return to OP reads it again.
  auto bus = mm::node::testing::makeCia402Bus();
  bus->refusal = "a PLC owns the state";
  FakeBus* raw = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.followObservedStates().has_value());
  ASSERT_TRUE(dm.processDataConfigured());

  raw->state = static_cast<uint16_t>(AlState::PreOp);
  ASSERT_TRUE(dm.followObservedStates().has_value());
  EXPECT_FALSE(dm.processDataConfigured());

  raw->state = static_cast<uint16_t>(AlState::Op);
  ASSERT_TRUE(dm.followObservedStates().has_value());
  EXPECT_TRUE(dm.processDataConfigured());
  EXPECT_EQ(raw->configureCalls, 2);
}

TEST(DeviceManagerTransport, ReportsAMissingEscAndTheDroppedFrames) {
  // What SPoE reports: no ESC, and input frames dropped from its queue.
  auto bus = mm::node::testing::makeCia402Bus();
  bus->esc = false;
  bus->droppedFrames = 7;
  DeviceManager dm;
  EXPECT_TRUE(dm.supportsEsc()) << "with no driver there is nothing to refuse";
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  EXPECT_FALSE(dm.supportsEsc());
  EXPECT_EQ(dm.processImageInfo().droppedInputFrames, 7U);
  const auto device = dm.deviceAt(1);
  ASSERT_TRUE(device);
  EXPECT_FALSE(nlohmann::json(*device)["supportsEsc"].get<bool>());
}

TEST(DeviceManagerTransport, ReportsTheEscTypeAndTheMailboxWriteRule) {
  // A netX, which the driver writes to the way upstream SOEM does.
  auto bus = mm::node::testing::makeCia402Bus();
  bus->escType = 0x85;
  bus->mailboxWriteOnce = false;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  const auto device = dm.deviceAt(1);
  ASSERT_TRUE(device);
  const nlohmann::json j(*device);
  EXPECT_EQ(j["escType"].get<int>(), 0x85);
  EXPECT_FALSE(j["mailboxWriteOnce"].get<bool>());
}

TEST(DeviceManagerTransport, ReportsAnUnreadEscTypeAsNullAndTheSafeRule) {
  auto bus = mm::node::testing::makeCia402Bus();
  bus->escType = std::nullopt;
  bus->mailboxWriteOnce = true;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  const auto device = dm.deviceAt(1);
  ASSERT_TRUE(device);
  const nlohmann::json j(*device);
  EXPECT_TRUE(j["escType"].is_null());
  EXPECT_TRUE(j["mailboxWriteOnce"].get<bool>());
}

TEST(ProcessImageBits, ByteAlignedRoundTrip) {
  std::vector<uint8_t> image(6, 0);
  const std::vector<uint8_t> value = {0x44, 0x33, 0x22, 0x11};  // 32-bit @ bit offset 16
  insertBits(image, 16, 32, value);
  EXPECT_EQ(image, (std::vector<uint8_t>{0x00, 0x00, 0x44, 0x33, 0x22, 0x11}));
  EXPECT_EQ(extractBits(image, 16, 32), value);
}

TEST(ProcessImageBits, SubByteRoundTrip) {
  std::vector<uint8_t> image(2, 0);
  // Place the 3-bit value 0b101 at bit offset 5 (straddles the byte boundary).
  insertBits(image, 5, 3, std::vector<uint8_t>{0b101});
  EXPECT_EQ(extractBits(image, 5, 3), (std::vector<uint8_t>{0b101}));
  // A neighbouring field is untouched: 4 bits 0b1111 at offset 0.
  insertBits(image, 0, 4, std::vector<uint8_t>{0b1111});
  EXPECT_EQ(extractBits(image, 0, 4), (std::vector<uint8_t>{0b1111}));
  EXPECT_EQ(extractBits(image, 5, 3), (std::vector<uint8_t>{0b101}));
}

// The span overload is the primitive the vector one is written over, so the two must agree
// everywhere — byte-aligned, sub-byte, and straddling a byte boundary.
TEST(ProcessImageBits, SpanOverloadMatchesVectorOverload) {
  const std::vector<uint8_t> image = {0x9A, 0x78, 0x56, 0x34, 0x12, 0xF5};
  const std::vector<std::pair<uint32_t, uint16_t>> extents = {{0, 8}, {8, 16},  {16, 32}, {5, 3},
                                                              {7, 2}, {12, 12}, {0, 1}};
  for (const auto& [bitOffset, bitLength] : extents) {
    std::vector<uint8_t> out((bitLength + 7u) / 8u, 0xAA);
    extractBits(image, bitOffset, bitLength, out);
    EXPECT_EQ(out, extractBits(image, bitOffset, bitLength))
        << "offset " << bitOffset << " length " << bitLength;
  }
}

// The RT decode loop reuses one 8-byte stack scratch for every object, so the bytes beyond the
// value must be zeroed rather than left holding whatever the previous object wrote there.
TEST(ProcessImageBits, WiderBufferIsZeroedInFull) {
  const std::vector<uint8_t> image = {0x00, 0x00, 0x44, 0x33, 0x22, 0x11};
  std::array<uint8_t, 8> out{};
  out.fill(0xAA);
  extractBits(image, 16, 32, out);
  EXPECT_EQ(out, (std::array<uint8_t, 8>{0x44, 0x33, 0x22, 0x11, 0, 0, 0, 0}));
}

// A sub-byte value must clear the scratch too — it ORs its bits in, so a dirty buffer would
// otherwise read back as the union of this value and the last one.
TEST(ProcessImageBits, WiderBufferIsZeroedForSubByteValues) {
  std::vector<uint8_t> image(2, 0);
  insertBits(image, 5, 3, std::vector<uint8_t>{0b101});
  std::array<uint8_t, 8> out{};
  out.fill(0xFF);
  extractBits(image, 5, 3, out);
  EXPECT_EQ(out, (std::array<uint8_t, 8>{0b101, 0, 0, 0, 0, 0, 0, 0}));
}

// An out buffer too small for the value is filled as far as it goes, never overrun.
TEST(ProcessImageBits, NarrowerBufferIsClampedNotOverrun) {
  const std::vector<uint8_t> image = {0x00, 0x00, 0x44, 0x33, 0x22, 0x11};
  std::array<uint8_t, 4> guarded{};
  guarded.fill(0xAA);
  extractBits(image, 16, 32, std::span<uint8_t>(guarded.data(), 2));
  EXPECT_EQ(guarded, (std::array<uint8_t, 4>{0x44, 0x33, 0xAA, 0xAA}));

  // Same clamp on the bit-by-bit path.
  std::vector<uint8_t> bits(2, 0);
  insertBits(bits, 0, 12, std::vector<uint8_t>{0xCD, 0x0A});
  std::array<uint8_t, 4> narrow{};
  narrow.fill(0xAA);
  extractBits(bits, 0, 12, std::span<uint8_t>(narrow.data(), 1));
  EXPECT_EQ(narrow, (std::array<uint8_t, 4>{0xCD, 0xAA, 0xAA, 0xAA}));
}

// A source too short to supply the bits leaves the remainder zero rather than reading past it.
TEST(ProcessImageBits, ShortSourceLeavesRemainderZero) {
  const std::vector<uint8_t> image = {0x44, 0x33};
  std::array<uint8_t, 4> out{};
  out.fill(0xAA);
  extractBits(image, 0, 32, out);
  EXPECT_EQ(out, (std::array<uint8_t, 4>{0x44, 0x33, 0x00, 0x00}));
  EXPECT_EQ(extractBits(image, 0, 32), (std::vector<uint8_t>{0x44, 0x33, 0x00, 0x00}));
}

// Builds a single-axis bus with the CiA402 mapping, object dictionary, and layout wired up.

// Builds a bus with two 4-bit outputs packed into a single output byte: 0x2001 in the low nibble
// (bits 0..3), 0x2002 in the high nibble (bits 4..7). No inputs. Used to prove that two sub-byte
// objects sharing a byte, each written into its own lock-free slot, are composed by the single RT
// thread without clobbering each other.
std::unique_ptr<FakeBus> makeSubByteBus() {
  auto bus = std::make_unique<FakeBus>();
  bus->program(0x1C12, 0x00, u8le(1));
  bus->program(0x1C12, 0x01, u16le(0x1600));
  bus->program(0x1600, 0x00, u8le(2));
  bus->program(0x1600, 0x01, pdoEntry(0x2001, 0x00, 4));  // low nibble @0
  bus->program(0x1600, 0x02, pdoEntry(0x2002, 0x00, 4));  // high nibble @4
  bus->program(0x1C13, 0x00, u8le(0));                    // no inputs
  bus->programOd(0x2001, 0x00, kU8);
  bus->programOd(0x2002, 0x00, kU8);
  bus->slaves = 1;
  bus->layout.outputBytes = 1;
  bus->layout.inputBytes = 0;
  bus->layout.expectedWkc = 2;
  bus->layout.slaves = {SlaveIo{
      .slavePosition = 1, .outputOffset = 0, .outputBytes = 1, .inputOffset = 0, .inputBytes = 0}};
  bus->state = static_cast<uint16_t>(AlState::Op);
  return bus;
}

TEST(DeviceManagerProcessData, WriteStagesOutputAndReadPullsInput) {
  auto bus = makeCia402Bus();
  // Statusword 0x0237, actual position 0x11223344 — little-endian in the input image.
  bus->cannedInputs = {0x37, 0x02, 0x44, 0x33, 0x22, 0x11};
  bus->wkc = 3;  // OP device (outputs + inputs) fully contributing — a healthy bus
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  // Writing a PDO output object stages it (no SDO download recorded).
  ASSERT_TRUE(dm.writeDeviceParameterValue(1, 0x6040, 0x00, DeviceParameterValue{uint16_t{0x000F}})
                  .has_value());
  dm.exchangeProcessData();
  ASSERT_GE(busPtr->lastOutputs.size(), 2u);
  EXPECT_EQ(busPtr->lastOutputs[0], 0x0F);  // controlword low byte
  EXPECT_EQ(busPtr->lastOutputs[1], 0x00);

  // Reading a PDO input object pulls the live value from the input snapshot.
  auto status = dm.deviceAt(1)->readParameter(0x6041, 0x00);
  ASSERT_TRUE(status.has_value());
  EXPECT_EQ(std::get<uint16_t>(*status), 0x0237);
  // The cached parameter now reflects the live value too.
  EXPECT_EQ(std::get<uint16_t>(*dm.deviceAt(1)->parameterValue(0x6041, 0x00)), 0x0237);
}

// --- CycleGuard ---------------------------------------------------------------

// A cyclic task must do nothing before the bus is activated: no image is published, so there is
// nothing to exchange and — more to the point — no promise that the device set is stable.
TEST(CycleGuard, IsFalsyBeforeAnImageIsPublished) {
  DeviceManager dm;
  {
    const DeviceManager::CycleGuard cycle(dm);  // no driver at all
    EXPECT_FALSE(static_cast<bool>(cycle));
  }
  auto bus = makeCia402Bus();
  // Below SAFEOP, so the scan publishes no image.
  bus->state = static_cast<uint16_t>(AlState::PreOp);
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  const DeviceManager::CycleGuard cycle(dm);  // scanned, but not yet mapped
  EXPECT_FALSE(static_cast<bool>(cycle));
}

// ── A stalled cycle must cost integrity nothing ─────────────────────────────────────────────────
//
// pauseCycle waits 200 ms for the RT thread to leave its cycle. It used to proceed regardless,
// freeing the ring, the retained images and the devices a cyclic task was still reading — memory
// corruption by design, triggered exactly when a machine is already in trouble. Now the drain
// reports failure and no caller frees anything: scan refuses outright, reset holds the objects
// back.
//
// A held CycleGuard stands in for a stalled loop: it is precisely the state the drain waits out.

TEST(StalledCycle, ScanRefusesRatherThanFreeWhatTheCycleIsReading) {
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  const DeviceManager::CycleGuard cycle(dm);
  ASSERT_TRUE(static_cast<bool>(cycle)) << "the guard must hold the cycle open for this test";

  const auto scanned = dm.scan();
  ASSERT_FALSE(scanned.has_value()) << "scan must refuse while the cycle is held";
  EXPECT_NE(scanned.error().find("did not leave its cycle"), std::string::npos) << scanned.error();

  // Refused means nothing changed: the device the guard resolved is still there and still resolves.
  Device* device = dm.findDevice(1);
  ASSERT_NE(device, nullptr);
  EXPECT_EQ(device->slavePosition(), 1);
}

TEST(StalledCycle, ReMapRefusesRatherThanReallocateTheRing) {
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  const DeviceManager::CycleGuard cycle(dm);
  ASSERT_TRUE(static_cast<bool>(cycle));

  const auto remapped = dm.configureProcessData();
  ASSERT_FALSE(remapped.has_value()) << "a re-map must refuse while the cycle is held";
  EXPECT_NE(remapped.error().find("did not leave its cycle"), std::string::npos)
      << remapped.error();
}

// reset() is the operation an operator reaches for because something is already wrong, so it never
// refuses. It keeps the memory instead: the held device stays readable, and a later successful
// drain reclaims the backlog.
TEST(StalledCycle, ResetHoldsMemoryBackInsteadOfRefusing) {
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  Device* held = nullptr;
  {
    const DeviceManager::CycleGuard cycle(dm);
    ASSERT_TRUE(static_cast<bool>(cycle));
    held = dm.findDevice(1);
    ASSERT_NE(held, nullptr);
    dm.reset();  // must not block, must not refuse, must not free the device above
    EXPECT_EQ(held->slavePosition(), 1) << "a retired device stays readable after a stalled reset";
    EXPECT_FALSE(dm.initialised());
  }
  // The next drain succeeds (the guard is gone), which is where the backlog is reclaimed. Nothing
  // to assert beyond it running clean under the sanitizers; the log line names the count.
  ASSERT_TRUE(dm.init(makeCia402Bus()).has_value());
}

TEST(CycleGuard, IsTruthyOnceTheBusIsActivatedAndDevicesResolve) {
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  const DeviceManager::CycleGuard cycle(dm);
  ASSERT_TRUE(static_cast<bool>(cycle));
  // What the lock is for: resolving a device, and a parameter on it, without taking a lock.
  Device* device = dm.findDevice(1);
  ASSERT_NE(device, nullptr);
  EXPECT_NE(device->findParameter(0x6041, 0x00), nullptr);
  EXPECT_EQ(device->findParameter(0x9999, 0x00), nullptr);
  EXPECT_EQ(dm.findDevice(2), nullptr);  // absent device — a task simply does nothing
}

// What a cyclic task actually writes: resolve, read, act — no lock, no bus, and the same call
// whether the object rides the process image or is polled over SDO in the background.
TEST(CycleGuard, DeviceValueReadsScalarsWithoutALock) {
  auto bus = makeCia402Bus();
  bus->cannedInputs = {0x37, 0x02, 0x44, 0x33, 0x22, 0x11};  // statusword, actual position
  bus->wkc = 3;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  // Seed the cell the way a control-plane read does — off the live image, which needs one recorded
  // cycle. The RT decode that fills every cell each cycle arrives in a later step.
  dm.exchangeProcessData();
  ASSERT_TRUE(dm.deviceAt(1)->readParameter(0x6041, 0x00).has_value());

  const DeviceManager::CycleGuard cycle(dm);
  ASSERT_TRUE(static_cast<bool>(cycle));
  const Device* drive = dm.findDevice(1);
  ASSERT_NE(drive, nullptr);

  EXPECT_EQ(drive->value<uint16_t>(0x6041, 0x00), std::optional<uint16_t>{0x0237});
  EXPECT_EQ(drive->value<int32_t>(0x6041, 0x00), std::nullopt);   // wrong type reads as nothing
  EXPECT_EQ(drive->value<uint16_t>(0x9999, 0x00), std::nullopt);  // unknown object, no throw
  // Never read: zero rather than nullopt, so a loop always has a number to act on.
  EXPECT_EQ(drive->value<int32_t>(0x607A, 0x00), std::optional<int32_t>{0});
}

// The point of the whole value path: after an exchange, a cyclic task reads live process data with
// no bus access and no prior control-plane read — the RT decode filled the cells.
TEST(CycleGuard, ExchangeDecodesInputsIntoCells) {
  auto bus = makeCia402Bus();
  bus->cannedInputs = {0x37, 0x02, 0x44, 0x33, 0x22, 0x11};  // statusword, actual position
  bus->wkc = 3;
  FakeBus* busPtr = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  const Device* drive = dm.findDevice(1);
  ASSERT_NE(drive, nullptr);
  // Before the first exchange nothing is read, so the cells hold the type zero.
  EXPECT_EQ(drive->value<uint16_t>(0x6041, 0x00), std::optional<uint16_t>{0});

  dm.exchangeProcessData();
  EXPECT_EQ(drive->value<uint16_t>(0x6041, 0x00), std::optional<uint16_t>{0x0237});
  EXPECT_EQ(drive->value<int32_t>(0x6064, 0x00), std::optional<int32_t>{0x11223344});

  // Live, not latched: the next cycle's bytes replace them.
  busPtr->cannedInputs = {0x27, 0x06, 0x01, 0x00, 0x00, 0x00};
  dm.exchangeProcessData();
  EXPECT_EQ(drive->value<uint16_t>(0x6041, 0x00), std::optional<uint16_t>{0x0627});
  EXPECT_EQ(drive->value<int32_t>(0x6064, 0x00), std::optional<int32_t>{1});
}

// The write half: a setpoint stored from inside a cycle reaches the wire on the next exchange, with
// no staging step in between — the cell the task wrote is what the composer sends.
TEST(CycleGuard, SetValueFromACycleReachesTheWire) {
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  FakeBus* busPtr = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  {
    const DeviceManager::CycleGuard cycle(dm);
    ASSERT_TRUE(static_cast<bool>(cycle));
    Device* drive = dm.findDevice(1);
    ASSERT_NE(drive, nullptr);
    EXPECT_TRUE(drive->setValue<uint16_t>(0x6040, 0x00, 0x000F));  // controlword
    EXPECT_TRUE(drive->setValue<int32_t>(0x607A, 0x00, -2));       // target position
    EXPECT_FALSE(drive->setValue<int32_t>(0x6040, 0x00, 1));       // wrong type: refused
    EXPECT_FALSE(drive->setValue<uint16_t>(0x9999, 0x00, 1));      // unknown object: refused
    // A write reads back as itself, rather than as the last frame's value.
    EXPECT_EQ(drive->value<uint16_t>(0x6040, 0x00), std::optional<uint16_t>{0x000F});
  }

  dm.exchangeProcessData();
  ASSERT_EQ(busPtr->lastOutputs.size(), 6u);
  // controlword @ bit 0 (16 bits), target position @ bit 16 (32 bits), little-endian.
  EXPECT_EQ(busPtr->lastOutputs, (std::vector<uint8_t>{0x0F, 0x00, 0xFE, 0xFF, 0xFF, 0xFF}));
}

// A short working counter means the driver left the previous cycle's bytes in the IOmap. The decode
// stores them anyway: "last known value" is what a control loop can act on, and diverting to a
// blocking SDO upload is not available on this thread. Health is reported separately.
TEST(CycleGuard, DecodeIsNotGatedOnTheWorkingCounter) {
  auto bus = makeCia402Bus();
  bus->cannedInputs = {0x37, 0x02, 0x44, 0x33, 0x22, 0x11};
  bus->wkc = 3;
  FakeBus* busPtr = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  dm.exchangeProcessData();

  const Device* drive = dm.findDevice(1);
  ASSERT_NE(drive, nullptr);
  ASSERT_EQ(drive->value<uint16_t>(0x6041, 0x00), std::optional<uint16_t>{0x0237});

  busPtr->wkc = 0;  // nothing answered this cycle
  dm.exchangeProcessData();
  EXPECT_FALSE(dm.processDataHealthy());
  // The value is still readable, and it is the last one that arrived.
  EXPECT_EQ(drive->value<uint16_t>(0x6041, 0x00), std::optional<uint16_t>{0x0237});
}

// An ObjectAddress carries the type with the address, so a call site cannot disagree with the
// object it names — which is the whole reason for generating dictionaries of them.
TEST(CycleGuard, ObjectAddressOverloadsCarryTheType) {
  auto bus = makeCia402Bus();
  bus->cannedInputs = {0x37, 0x02, 0x44, 0x33, 0x22, 0x11};
  bus->wkc = 3;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  dm.exchangeProcessData();

  constexpr mm::node::ObjectAddress<uint16_t> kStatusword{0x6041, 0x00};
  constexpr mm::node::ObjectAddress<int32_t> kTargetPosition{0x607A, 0x00};

  const DeviceManager::CycleGuard cycle(dm);
  ASSERT_TRUE(static_cast<bool>(cycle));
  Device* drive = dm.findDevice(1);
  ASSERT_NE(drive, nullptr);

  // Identical to value<uint16_t>(0x6041, 0), with the type supplied by the address.
  EXPECT_EQ(drive->value(kStatusword), std::optional<uint16_t>{0x0237});
  EXPECT_TRUE(drive->setValue(kTargetPosition, 12345));
  EXPECT_EQ(drive->value(kTargetPosition), std::optional<int32_t>{12345});

  // The blocking pair addresses the same objects and reaches the same values.
  auto blocking = drive->readValue(kStatusword);
  ASSERT_TRUE(blocking.has_value());
  EXPECT_EQ(*blocking, 0x0237);
}

// Re-enumerating replaces the parameter map, destroying every entry a task may be looking up. The
// swap therefore pauses the RT cycle the same way a re-map does — and puts the image back, so the
// loop resumes rather than stopping for good.
TEST(CycleGuard, ReEnumeratingKeepsTheImagePublished) {
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  ASSERT_TRUE(static_cast<bool>(DeviceManager::CycleGuard(dm)));

  // The Console listing a device's parameters while the loop runs.
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());

  EXPECT_TRUE(static_cast<bool>(DeviceManager::CycleGuard(dm)));
  const Device* drive = dm.findDevice(1);
  ASSERT_NE(drive, nullptr);
  EXPECT_NE(drive->findParameter(0x6041, 0x00), nullptr);
  // And the loop is still exchanging — the pause covered the swap, not the enumeration.
  dm.exchangeProcessData();
  EXPECT_GT(dm.recorderHead(), 0u);
}

// reset() tears the image down, so the next cycle's lock fails and the task stops touching devices
// before they are destroyed. This is the ordering scan()/reset() rely on.
TEST(CycleGuard, GoesFalsyAgainWhenTheImageIsTornDown) {
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  ASSERT_TRUE(static_cast<bool>(DeviceManager::CycleGuard(dm)));

  dm.reset();
  const DeviceManager::CycleGuard cycle(dm);
  EXPECT_FALSE(static_cast<bool>(cycle));
  EXPECT_EQ(dm.findDevice(1), nullptr);
}

TEST(DeviceManagerProcessData, AWriteSaysWhichPartOfTheRequestFailed) {
  // The HTTP layer answers each kind with its own status, so the kind must name the cause.
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  ASSERT_TRUE(
      dm.writeDeviceParameterValue(1, 0x6040, 0x00, DeviceParameterValue{uint16_t{0x000F}}));

  using Kind = mm::node::ParameterError::Kind;
  auto unknownDevice = dm.writeDeviceParameterValue(99, 0x6040, 0x00, DeviceParameterValue{1});
  ASSERT_FALSE(unknownDevice.has_value());
  EXPECT_EQ(unknownDevice.error().kind, Kind::kUnknownDevice);
  auto unknownParameter = dm.writeDeviceParameterValue(1, 0x1234, 0x00, DeviceParameterValue{1});
  ASSERT_FALSE(unknownParameter.has_value());
  EXPECT_EQ(unknownParameter.error().kind, Kind::kUnknownParameter);

  // 0x6040 is an UNSIGNED16, so 70000 does not fit. Nothing reaches the cell or the wire.
  auto invalid =
      dm.writeDeviceParameterValue(1, 0x6040, 0x00, DeviceParameterValue{uint64_t{70000}});
  ASSERT_FALSE(invalid.has_value());
  EXPECT_EQ(invalid.error().kind, Kind::kInvalidValue);
  dm.exchangeProcessData();
  ASSERT_GE(busPtr->lastOutputs.size(), 2u);
  EXPECT_EQ(busPtr->lastOutputs[0], 0x0F);
  EXPECT_EQ(busPtr->lastOutputs[1], 0x00);

  auto viewDevice = dm.readDeviceParameterValue(99, 0x6040, 0x00, /*refreshFromBus=*/false);
  ASSERT_FALSE(viewDevice.has_value());
  EXPECT_EQ(viewDevice.error().kind, Kind::kUnknownDevice);
  for (const bool refresh : {false, true}) {
    auto viewParameter = dm.readDeviceParameterValue(1, 0x1234, 0x00, refresh);
    ASSERT_FALSE(viewParameter.has_value());
    EXPECT_EQ(viewParameter.error().kind, Kind::kUnknownParameter);
  }
}

TEST(DeviceManagerProcessData, IndependentOutputSlotsComposeIntoOneImage) {
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  // Two distinct output objects, each written into its own lock-free cell — no shared buffer, no
  // lock. The RT loop is the sole composer that assembles them into the packed wire image.
  //
  // The write answers with the parameter as it now stands, so a caller needs no second read to see
  // the coerced value — which is what lets the HTTP layer echo it without dropping the lock.
  auto written =
      dm.writeDeviceParameterValue(1, 0x6040, 0x00, DeviceParameterValue{uint16_t{0xABCD}});
  ASSERT_TRUE(written) << written.error();
  EXPECT_EQ(written->index, 0x6040);
  EXPECT_EQ(written->subindex, 0x00);
  EXPECT_EQ(std::get<uint16_t>(written->currentValue()), 0xABCD);
  ASSERT_TRUE(
      dm.writeDeviceParameterValue(1, 0x607A, 0x00, DeviceParameterValue{int32_t{0x11223344}})
          .has_value());
  dm.exchangeProcessData();

  ASSERT_EQ(busPtr->lastOutputs.size(), 6u);
  EXPECT_EQ(busPtr->lastOutputs[0], 0xCD);  // controlword (0x6040) little-endian @ byte 0
  EXPECT_EQ(busPtr->lastOutputs[1], 0xAB);
  EXPECT_EQ(busPtr->lastOutputs[2], 0x44);  // target position (0x607A) little-endian @ byte 2
  EXPECT_EQ(busPtr->lastOutputs[3], 0x33);
  EXPECT_EQ(busPtr->lastOutputs[4], 0x22);
  EXPECT_EQ(busPtr->lastOutputs[5], 0x11);
}

TEST(DeviceManagerProcessData, AListOfWritesGoesIntoTheProcessDataOfAnExchangingDevice) {
  using Via = mm::node::DeviceParameterValueWriteResult::Via;
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  FakeBus* busPtr = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  const std::vector<mm::node::DeviceParameterValueWrite> writes = {
      {.slavePosition = 1, .index = 0x607A, .subindex = 0, .value = int64_t{-2}},
      {.slavePosition = 1, .index = 0x6040, .subindex = 0, .value = uint64_t{0x000F}}};
  const auto results = dm.writeDeviceParameterValues(writes);
  ASSERT_EQ(results.size(), 2u);
  for (const auto& result : results) {
    ASSERT_TRUE(result.outcome.has_value()) << result.outcome.error();
    EXPECT_EQ(*result.outcome, Via::kPdo);
  }
  dm.exchangeProcessData();
  EXPECT_EQ(busPtr->lastOutputs, (std::vector<uint8_t>{0x0F, 0x00, 0xFE, 0xFF, 0xFF, 0xFF}));
}

TEST(DeviceManagerProcessData, AListOfReadsReturnsAValueOrAnErrorForEach) {
  using Kind = mm::node::ParameterError::Kind;
  auto bus = makeCia402Bus();
  // Statusword 0x0237, actual position -2.
  bus->cannedInputs = {0x37, 0x02, 0xFE, 0xFF, 0xFF, 0xFF};
  bus->wkc = 3;
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  dm.exchangeProcessData();

  const std::vector<mm::node::DeviceParameterValueRead> reads = {
      {.slavePosition = 1, .index = 0x6064, .subindex = 0},
      {.slavePosition = 99, .index = 0x6041, .subindex = 0},
      {.slavePosition = 1, .index = 0x5FFF, .subindex = 0},
      {.slavePosition = 1, .index = 0x6041, .subindex = 0}};
  const auto results = dm.readDeviceParameterValues(reads);
  ASSERT_EQ(results.size(), reads.size());
  EXPECT_EQ(results[1].outcome.error().kind, Kind::kUnknownDevice);
  EXPECT_EQ(results[2].outcome.error().kind, Kind::kUnknownParameter);

  const nlohmann::json json = results;
  EXPECT_EQ(json[0]["value"], -2);
  EXPECT_TRUE(json[0]["error"].is_null());
  EXPECT_EQ(json[1]["slavePosition"], 99);
  EXPECT_TRUE(json[1]["value"].is_null());
  EXPECT_TRUE(json[1]["error"].is_string());
  EXPECT_EQ(json[3]["value"], 0x0237);
}

// SPoE in Monitor mode exchanges process data and drops the outputs.
TEST(DeviceManagerProcessData, AWriteOfAnOutputThatTheDriverDoesNotSendIsRefused) {
  using Kind = mm::node::ParameterError::Kind;
  auto bus = makeCia402Bus();
  bus->wkc = 3;
  FakeBus* busPtr = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  ASSERT_TRUE(
      dm.writeDeviceParameterValue(1, 0x6040, 0, DeviceParameterValue{uint16_t{6}}).has_value());
  busPtr->refusedOutputs = "the PLC sends the outputs";

  const auto single =
      dm.writeDeviceParameterValue(1, 0x6040, 0, DeviceParameterValue{uint16_t{15}});
  ASSERT_FALSE(single.has_value());
  EXPECT_EQ(single.error().kind, Kind::kOutputRefused);
  EXPECT_NE(single.error().message.find("the PLC sends the outputs"), std::string::npos);

  const std::vector<mm::node::DeviceParameterValueWrite> writes = {
      {.slavePosition = 1, .index = 0x6040, .subindex = 0, .value = uint64_t{15}}};
  const auto results = dm.writeDeviceParameterValues(writes);
  ASSERT_FALSE(results[0].outcome.has_value());
  EXPECT_EQ(results[0].outcome.error().kind, Kind::kOutputRefused);
  EXPECT_EQ(dm.readDeviceParameterValue(1, 0x6040, 0, false)->scalar<uint16_t>(), 6);
}

TEST(DeviceManagerProcessData, SubByteOutputsSharingAByteComposeWithoutClobber) {
  auto bus = makeSubByteBus();
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  // Two objects share byte 0; each is written independently into its own slot.
  ASSERT_TRUE(dm.writeDeviceParameterValue(1, 0x2001, 0x00, DeviceParameterValue{uint8_t{0x0A}})
                  .has_value());
  ASSERT_TRUE(dm.writeDeviceParameterValue(1, 0x2002, 0x00, DeviceParameterValue{uint8_t{0x05}})
                  .has_value());
  dm.exchangeProcessData();

  // The single RT composer packed both nibbles into byte 0: (0x05 << 4) | 0x0A = 0x5A. Neither
  // write clobbered the other — exactly the race the old shared-buffer RMW needed the mutex for.
  ASSERT_EQ(busPtr->lastOutputs.size(), 1u);
  EXPECT_EQ(busPtr->lastOutputs[0], 0x5A);
}

TEST(DeviceManagerProcessData, OutputReadBackServesStagedSlotNotSdoAndIgnoresHealth) {
  auto bus = makeCia402Bus();
  bus->program(0x6040, 0x00, u16le(0x1111));  // distinct authoritative SDO value for the output
  bus->wkc = 1;                               // below expected 3 → unhealthy bus
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  dm.exchangeProcessData();
  ASSERT_FALSE(dm.processDataHealthy());

  // Stage a controlword distinct from the SDO value.
  ASSERT_TRUE(dm.writeDeviceParameterValue(1, 0x6040, 0x00, DeviceParameterValue{uint16_t{0x000F}})
                  .has_value());

  // An output read returns the cell (0x000F) — our own setpoint, always valid and lock-free
  // — never the SDO value (0x1111). Unlike an input, it is NOT gated on bus health: a momentarily
  // short working counter must not push an RT caller onto a blocking SDO upload for its own output.
  auto v = dm.deviceAt(1)->readParameter(0x6040, 0x00);
  ASSERT_TRUE(v.has_value());
  EXPECT_EQ(std::get<uint16_t>(*v), 0x000F);
}

TEST(DeviceManagerProcessData, OutputsInitialisedBeforeOpAreSentOnFirstCycle) {
  auto bus = makeCia402Bus();
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());

  // Set the target position BEFORE configuring process data (i.e. before OP). The image is
  // not yet published, so this lands in the parameter's cell without going out on the wire.
  ASSERT_TRUE(
      dm.writeDeviceParameterValue(1, 0x607A, 0x00, DeviceParameterValue{int32_t{0x00405060}})
          .has_value());

  // The cell is what the composer reads, so the setpoint written before OP goes out on the very
  // first cycle with nothing to seed.
  ASSERT_TRUE(dm.configureProcessData().has_value());
  dm.exchangeProcessData();

  // Target position occupies bytes 2..5 of the output image (after the 16-bit controlword).
  ASSERT_EQ(busPtr->lastOutputs.size(), 6u);
  EXPECT_EQ(busPtr->lastOutputs[2], 0x60);
  EXPECT_EQ(busPtr->lastOutputs[3], 0x50);
  EXPECT_EQ(busPtr->lastOutputs[4], 0x40);
  EXPECT_EQ(busPtr->lastOutputs[5], 0x00);
}

TEST(DeviceManagerProcessData, MappingConfiguredAndTornDownReactingToState) {
  const auto kTimeout = std::chrono::milliseconds(10);
  auto bus = makeCia402Bus();
  bus->cannedInputs = {0x01, 0x02, 0x03, 0x04, 0x05, 0x06};
  // Below SAFEOP, as a SOEM scan leaves every slave, so the scan publishes no image.
  bus->state = static_cast<uint16_t>(AlState::PreOp);
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  // The fake reports one state and does not follow a transition. From OP every step below passes
  // the transition check.
  busPtr->state = static_cast<uint16_t>(AlState::Op);

  EXPECT_FALSE(dm.processDataConfigured());

  // Entering SAFEOP auto-configures and publishes the mapping.
  ASSERT_TRUE(dm.transitionToState({}, AlState::SafeOp, kTimeout).has_value());
  EXPECT_TRUE(dm.processDataConfigured());
  dm.exchangeProcessData();
  ProcessDataRing::Record rec;
  ASSERT_TRUE(dm.readRecord(dm.recorderHead() - 1, rec));
  EXPECT_EQ(rec.inputs.size(), 6u);

  // SAFEOP -> OP keeps the existing mapping (no re-map).
  ASSERT_TRUE(dm.transitionToState({}, AlState::Op, kTimeout).has_value());
  EXPECT_TRUE(dm.processDataConfigured());

  // Leaving the exchanging states (e.g. down to PREOP for a firmware download) tears it down.
  ASSERT_TRUE(dm.transitionToState({}, AlState::PreOp, kTimeout).has_value());
  EXPECT_FALSE(dm.processDataConfigured());

  // Returning to SAFEOP re-maps the bus, and exchange works again — mapping continues to
  // function across a down/up cycle.
  busPtr->lastOutputs.clear();
  ASSERT_TRUE(dm.transitionToState({}, AlState::SafeOp, kTimeout).has_value());
  EXPECT_TRUE(dm.processDataConfigured());
  dm.exchangeProcessData();
  EXPECT_EQ(busPtr->lastOutputs.size(), 6u);
}

TEST(DeviceManagerProcessData, SubsetDownKeepsOthersExchangingAndRejoinRemaps) {
  // A subset of the bus can be taken down (firmware download / manual PDO re-map) while the rest
  // keep exchanging; bringing it back re-maps the whole bus, since its PDO layout can differ.
  const auto kTimeout = std::chrono::milliseconds(10);
  auto bus = std::make_unique<FakeBus>();
  programMapping(*bus);  // position-agnostic mapping for both devices
  bus->slaves = 2;
  bus->layout.outputBytes = 12;
  bus->layout.inputBytes = 12;
  bus->layout.expectedWkc = 6;
  bus->layout.slaves = {SlaveIo{.slavePosition = 1,
                                .outputOffset = 0,
                                .outputBytes = 6,
                                .inputOffset = 0,
                                .inputBytes = 6},
                        SlaveIo{.slavePosition = 2,
                                .outputOffset = 6,
                                .outputBytes = 6,
                                .inputOffset = 6,
                                .inputBytes = 6}};
  bus->slaveStates[1] = static_cast<uint16_t>(AlState::Op);
  bus->slaveStates[2] = static_cast<uint16_t>(AlState::Op);
  bus->wkc = 6;
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  // The scan finds both devices in OP and maps them.
  ASSERT_TRUE(dm.scan().has_value());
  EXPECT_TRUE(dm.processDataConfigured());
  EXPECT_EQ(dm.processImageInfo().generations, 1u);

  // Take device 2 down to PREOP. Device 1 stays in OP, so the whole-bus image is kept — no
  // teardown, no re-map — and the staying device keeps exchanging. (Before the fix this nulled
  // the single whole-bus image and silently stopped exchange for device 1 too.)
  ASSERT_TRUE(dm.transitionToState({2}, AlState::PreOp, kTimeout).has_value());
  EXPECT_TRUE(dm.processDataConfigured());
  EXPECT_EQ(dm.processImageInfo().generations, 1u);

  // Model device 2 now sitting in PREOP, then climb it back to SAFEOP (PREOP -> OP would be an
  // illegal AL jump): rejoining from a non-exchange state re-maps the whole bus (a new image
  // generation), since its PDO layout can differ.
  busPtr->slaveStates[2] = static_cast<uint16_t>(AlState::PreOp);
  ASSERT_TRUE(dm.transitionToState({2}, AlState::SafeOp, kTimeout).has_value());
  EXPECT_TRUE(dm.processDataConfigured());
  EXPECT_EQ(dm.processImageInfo().generations, 2u);
}

// An SII image of a digital output terminal: a zeroed 128-byte header, then the RxPDO category (51)
// with three single-entry PDOs, then the end marker. The one in the middle has Sync Manager 0xFF,
// so the terminal supports it and does not exchange it.
std::vector<uint8_t> terminalSii() {
  std::vector<uint8_t> sii(128, 0);
  sii.insert(sii.end(), {51, 0, 24, 0});  // category type, size in words
  const auto pdo = [&sii](uint8_t number, uint8_t syncManager, uint8_t bits) {
    sii.insert(sii.end(), {number, 0x16, 1, syncManager, 0, 0, 0, 0});
    // Index 0x70<number>0, subindex 1, no name, UNSIGNED8.
    sii.insert(sii.end(), {static_cast<uint8_t>(number << 4), 0x70, 1, 0, 0x05, bits, 0, 0});
  };
  pdo(0, 0, 8);
  pdo(1, 0xFF, 8);
  pdo(2, 0, 8);
  sii.insert(sii.end(), {0xFF, 0xFF});
  return sii;
}

TEST(DeviceManagerProcessData, DeviceWithoutCoeFollowsItsAlState) {
  // A drive in SAFEOP and a terminal without CoE, whose PDO mapping comes from the SII. The SII is
  // readable in every AL state, so the terminal keeps its mapping where a drive would lose it.
  const auto kTimeout = std::chrono::milliseconds(10);
  auto bus = makeCia402Bus();
  bus->slaves = 2;
  bus->slaveProtocols[2] = 0;
  bus->siiImage = terminalSii();
  bus->layout.outputBytes = 8;
  bus->layout.slaves.push_back(SlaveIo{
      .slavePosition = 2, .outputOffset = 6, .outputBytes = 2, .inputOffset = 6, .inputBytes = 0});
  bus->slaveStates[1] = static_cast<uint16_t>(AlState::SafeOp);
  bus->slaveStates[2] = static_cast<uint16_t>(AlState::PreOp);
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(2, false).has_value());
  const auto step = [&](uint16_t position, AlState target) {
    busPtr->whileTransitioning = [busPtr, position, target] {
      busPtr->slaveStates[position] = static_cast<uint16_t>(target);
    };
    const auto result = dm.changeState({position}, target, kTimeout);
    ASSERT_TRUE(result.has_value()) << result.error().message;
  };
  // The terminal's two objects are in the image, right behind each other.
  const auto expectTerminalMapped = [&dm] {
    const auto image = dm.processImageInfo();
    ASSERT_TRUE(image.configured);
    ASSERT_EQ(image.outputs.size(), 4u);
    EXPECT_EQ(image.outputs[2].index, 0x7000);
    EXPECT_EQ(image.outputs[2].bitOffset, 48u);
    EXPECT_EQ(image.outputs[3].index, 0x7020);
    EXPECT_EQ(image.outputs[3].bitOffset, 56u);
  };

  // PREOP to SAFEOP maps the bus with the terminal, and SAFEOP to OP keeps that map.
  step(2, AlState::SafeOp);
  expectTerminalMapped();
  EXPECT_EQ(dm.processImageInfo().expectedWkc, 5);
  const std::size_t generations = dm.processImageInfo().generations;
  step(2, AlState::Op);
  EXPECT_EQ(dm.processImageInfo().generations, generations);
  ASSERT_TRUE(dm.writeDeviceParameterValue(2, 0x7020, 0x01, DeviceParameterValue{uint8_t{0xA5}})
                  .has_value());
  dm.exchangeProcessData();
  ASSERT_EQ(busPtr->lastOutputs.size(), 8u);
  EXPECT_EQ(busPtr->lastOutputs[6], 0x00);
  EXPECT_EQ(busPtr->lastOutputs[7], 0xA5);

  // A drop to INIT keeps the image, because the drive still exchanges. Only the terminal's share of
  // the working counter goes.
  step(2, AlState::Init);
  expectTerminalMapped();
  EXPECT_EQ(dm.processImageInfo().generations, generations);
  EXPECT_EQ(dm.processImageInfo().expectedWkc, 3);

  // The drive leaves and comes back while the terminal is in INIT. The map runs again, reads the
  // SII of the terminal in INIT, and does not count the terminal.
  step(1, AlState::PreOp);
  EXPECT_FALSE(dm.processDataConfigured());
  step(1, AlState::SafeOp);
  expectTerminalMapped();
  EXPECT_EQ(dm.processImageInfo().expectedWkc, 3);

  // The terminal comes back too.
  step(2, AlState::PreOp);
  step(2, AlState::SafeOp);
  expectTerminalMapped();
  EXPECT_EQ(dm.processImageInfo().expectedWkc, 5);
}

// Builds two OP devices exchanging a whole-bus image, each contributing 3 to the working counter.
std::unique_ptr<FakeBus> makeTwoAxisOpBus() {
  auto bus = std::make_unique<FakeBus>();
  programMapping(*bus);
  bus->slaves = 2;
  bus->layout.outputBytes = 12;
  bus->layout.inputBytes = 12;
  bus->layout.expectedWkc = 6;
  bus->layout.slaves = {SlaveIo{.slavePosition = 1,
                                .outputOffset = 0,
                                .outputBytes = 6,
                                .inputOffset = 0,
                                .inputBytes = 6},
                        SlaveIo{.slavePosition = 2,
                                .outputOffset = 6,
                                .outputBytes = 6,
                                .inputOffset = 6,
                                .inputBytes = 6}};
  bus->slaveStates[1] = static_cast<uint16_t>(AlState::Op);
  bus->slaveStates[2] = static_cast<uint16_t>(AlState::Op);
  bus->wkc = 6;
  return bus;
}

// Builds the two-axis bus with an enumerated dictionary, so each input entry has a cell to decode
// into. Device 1's inputs occupy bytes 0-5 of the image and device 2's bytes 6-11.
std::unique_ptr<FakeBus> makeTwoAxisOpBusWithCells() {
  auto bus = makeTwoAxisOpBus();
  bus->programOd(0x6040, 0x00, kU16);  // controlword
  bus->programOd(0x607A, 0x00, kI32);  // target position
  bus->programOd(0x6041, 0x00, kU16);  // statusword
  bus->programOd(0x6064, 0x00, kI32);  // actual position
  return bus;
}

// The image is one whole-bus layout, so a device below SAFEOP keeps its region in it. It writes
// nothing into the frame, so whatever its region holds was not sent by it, and its cells keep the
// last value it did send.
TEST(CycleGuard, DecodeSkipsADeviceThatDoesNotExchange) {
  auto bus = makeTwoAxisOpBusWithCells();
  bus->cannedInputs = {0x37, 0x02, 0x01, 0x00, 0x00, 0x00,   // device 1: statusword, position
                       0x37, 0x02, 0x44, 0x33, 0x22, 0x11};  // device 2: statusword, position
  FakeBus* busPtr = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(2, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  dm.exchangeProcessData();

  const Device* drive1 = dm.findDevice(1);
  const Device* drive2 = dm.findDevice(2);
  ASSERT_NE(drive1, nullptr);
  ASSERT_NE(drive2, nullptr);
  ASSERT_EQ(drive2->value<int32_t>(0x6064, 0x00), std::optional<int32_t>{0x11223344});

  // Device 2 drops to PREOP while device 1 stays in OP, so the image stays published and the
  // frame still carries bytes in device 2's region.
  busPtr->slaveStates[2] = static_cast<uint16_t>(AlState::PreOp);
  busPtr->cannedInputs = {0x27, 0x06, 0x02, 0x00, 0x00, 0x00,   // device 1
                          0x00, 0x00, 0x00, 0x00, 0x00, 0x00};  // device 2: not sent by it
  dm.exchangeProcessData();

  EXPECT_EQ(drive1->value<uint16_t>(0x6041, 0x00), std::optional<uint16_t>{0x0627});
  EXPECT_EQ(drive1->value<int32_t>(0x6064, 0x00), std::optional<int32_t>{2});
  EXPECT_EQ(drive2->value<uint16_t>(0x6041, 0x00), std::optional<uint16_t>{0x0237});
  EXPECT_EQ(drive2->value<int32_t>(0x6064, 0x00), std::optional<int32_t>{0x11223344});
}

// The decode and Device::exchangesProcessData() share one rule, so a device in SAFEOP with the
// error flag set is skipped as well.
TEST(CycleGuard, DecodeSkipsADeviceInSafeOpWithAnError) {
  auto bus = makeTwoAxisOpBusWithCells();
  bus->cannedInputs = {0x37, 0x02, 0x01, 0x00, 0x00, 0x00,   // device 1
                       0x37, 0x02, 0x44, 0x33, 0x22, 0x11};  // device 2
  FakeBus* busPtr = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(2, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  dm.exchangeProcessData();

  const Device* drive2 = dm.findDevice(2);
  ASSERT_NE(drive2, nullptr);

  busPtr->slaveStates[2] = static_cast<uint16_t>(AlState::SafeOp) | 0x0010u;
  busPtr->cannedInputs = {0x37, 0x02, 0x01, 0x00, 0x00, 0x00,   // device 1
                          0x00, 0x00, 0x00, 0x00, 0x00, 0x00};  // device 2
  dm.exchangeProcessData();

  EXPECT_FALSE(drive2->exchangesProcessData());
  EXPECT_EQ(drive2->value<int32_t>(0x6064, 0x00), std::optional<int32_t>{0x11223344});
}

TEST(DeviceManagerProcessData, DroppingOneDeviceIsNotCountedAsABusFault) {
  // A drop that leaves another device exchanging keeps the image published, so the RT loop runs
  // for the whole multi-second transition — during which the dropping device already stopped
  // answering. The expectation must come down before the drop is commanded, or every one of those
  // cycles is counted against the bus and reported as a fault the user caused deliberately.
  const auto kTimeout = std::chrono::milliseconds(10);
  auto bus = makeTwoAxisOpBus();
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  dm.exchangeProcessData();
  ASSERT_EQ(dm.processImageInfo().expectedWkc, 6);
  ASSERT_EQ(dm.processImageInfo().shortWkcCycles, 0u);

  // Device 2 leaves as soon as it is commanded, so the bus answers 3 for the rest of the
  // transition — exactly what the RT loop sees while the driver drives the AL state.
  busPtr->whileTransitioning = [&] {
    busPtr->slaveStates[2] = static_cast<uint16_t>(AlState::PreOp);
    busPtr->wkc = 3;
    dm.exchangeProcessData();
    dm.exchangeProcessData();
  };
  ASSERT_TRUE(dm.transitionToState({2}, AlState::PreOp, kTimeout).has_value());
  busPtr->whileTransitioning = nullptr;

  EXPECT_TRUE(dm.processDataConfigured());
  EXPECT_EQ(dm.processImageInfo().expectedWkc, 3);
  EXPECT_EQ(dm.processImageInfo().shortWkcCycles, 0u);
  EXPECT_TRUE(dm.processImageInfo().healthy);
}

TEST(DeviceManagerProcessData, ADeviceGoingFromOpToSafeOpKeepsItsShare) {
  // One call can carry both: {1, 2} -> SAFEOP with device 1 in OP and device 2 in PREOP. A device
  // in SAFEOP still takes its outputs, so device 1 keeps answering 3 for the whole transition.
  // Device 2 answers nothing until it arrives, so the expectation takes the lower of where it is
  // and where it is going.
  const auto kTimeout = std::chrono::milliseconds(10);
  auto bus = makeTwoAxisOpBus();
  bus->slaveStates[2] = static_cast<uint16_t>(AlState::PreOp);
  bus->wkc = 3;  // only device 1 is exchanging
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  dm.exchangeProcessData();
  ASSERT_EQ(dm.processImageInfo().shortWkcCycles, 0u);

  // Device 1 reaches SAFEOP at once and device 2 is not there yet, so the bus answers 3 for most
  // of the transition. Device 2 arrives at the end.
  busPtr->whileTransitioning = [&] {
    busPtr->slaveStates[1] = static_cast<uint16_t>(AlState::SafeOp);
    busPtr->wkc = 3;
    dm.exchangeProcessData();
    dm.exchangeProcessData();
    busPtr->slaveStates[2] = static_cast<uint16_t>(AlState::SafeOp);
    busPtr->wkc = 6;
  };
  ASSERT_TRUE(dm.transitionToState({1, 2}, AlState::SafeOp, kTimeout).has_value());
  busPtr->whileTransitioning = nullptr;
  EXPECT_EQ(dm.processImageInfo().shortWkcCycles, 0u);

  // With both in SAFEOP, each counts its outputs and its inputs, as in OP.
  EXPECT_EQ(dm.processImageInfo().expectedWkc, 6);
}

TEST(DeviceManagerProcessData, FailedObjectDictionaryReadIsAttemptedOncePerScan) {
  // The CoE mailbox is live from PREOP up, so the automatic read is reached on entry to PREOP,
  // SAFEOP and OP alike. A bus that cannot answer the enumeration will not answer it three
  // times, and on a large chain each pass costs minutes — so a failure latches, and the explicit
  // read is the deliberate way back.
  const auto kTimeout = std::chrono::milliseconds(10);
  auto bus = makeCia402Bus();
  bus->slaveStates[1] = static_cast<uint16_t>(AlState::Init);
  bus->odError = "the slave did not answer";
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  busPtr->slaveStates[1] = static_cast<uint16_t>(AlState::PreOp);
  ASSERT_TRUE(dm.transitionToState({1}, AlState::PreOp, kTimeout).has_value());
  EXPECT_EQ(busPtr->odReadCalls, 1);

  // Climbing further must not pay for the same failure again.
  ASSERT_TRUE(dm.transitionToState({1}, AlState::SafeOp, kTimeout).has_value());
  busPtr->slaveStates[1] = static_cast<uint16_t>(AlState::SafeOp);
  ASSERT_TRUE(dm.transitionToState({1}, AlState::Op, kTimeout).has_value());
  EXPECT_EQ(busPtr->odReadCalls, 1);

  // The device says so, which is the only way a client can tell it apart from one that genuinely
  // has no parameters — and offer the retry.
  const Device* device = dm.findDevice(1);
  ASSERT_NE(device, nullptr);
  EXPECT_TRUE(device->parametersUnavailable());
  EXPECT_TRUE(nlohmann::json(*device).at("parametersUnavailable").get<bool>());

  // An explicit read is the way back, and a successful one clears the flag.
  busPtr->odError.clear();
  ASSERT_TRUE(dm.initializeDeviceParameters(1, /*readValues=*/false).has_value());
  EXPECT_EQ(busPtr->odReadCalls, 2);
  EXPECT_FALSE(device->parametersUnavailable());
}

TEST(DeviceManagerProcessData, CountsCyclesTheBusDidNotFullyAnswer) {
  // The other half of the same rule: with no transition in play, a working counter below the
  // expectation is a real fault and must be recorded — including after it clears, which is
  // the whole reason the count exists beside the point-in-time `healthy` flag.
  auto bus = makeTwoAxisOpBus();
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  // The scan finds both devices in OP and maps them.
  ASSERT_TRUE(dm.scan().has_value());
  dm.exchangeProcessData();
  ASSERT_EQ(dm.processImageInfo().shortWkcCycles, 0u);

  busPtr->wkc = 4;  // a device stopped processing the frame — nobody asked it to
  dm.exchangeProcessData();
  dm.exchangeProcessData();
  EXPECT_EQ(dm.processImageInfo().shortWkcCycles, 2u);
  EXPECT_FALSE(dm.processImageInfo().healthy);

  busPtr->wkc = 6;  // and it cleared
  dm.exchangeProcessData();
  EXPECT_TRUE(dm.processImageInfo().healthy);
  EXPECT_EQ(dm.processImageInfo().shortWkcCycles, 2u);
  EXPECT_GT(dm.processImageInfo().firstShortWkcUs, 0u);
  EXPECT_GE(dm.processImageInfo().lastShortWkcUs, dm.processImageInfo().firstShortWkcUs);

  // A re-map does not erase it. Re-mapping happens whenever a device is brought into or out of
  // SAFEOP/OP, which is exactly when someone is chasing a fault — clearing per image generation
  // erased the record at the moment it was most wanted.
  ASSERT_TRUE(dm.configureProcessData().has_value());
  ASSERT_EQ(dm.processImageInfo().generations, 2u);
  EXPECT_EQ(dm.processImageInfo().shortWkcCycles, 2u);
  EXPECT_GT(dm.processImageInfo().firstShortWkcUs, 0u);

  // reset() ends the session the record describes, and is the only thing that clears it.
  dm.reset();
  EXPECT_EQ(dm.processImageInfo().shortWkcCycles, 0u);
  EXPECT_EQ(dm.processImageInfo().firstShortWkcUs, 0u);
  EXPECT_EQ(dm.processImageInfo().lastShortWkcUs, 0u);
}

TEST(DeviceManagerProcessData, AWorkingCounterDoesNotOutliveItsImage) {
  auto bus = makeTwoAxisOpBus();
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  dm.exchangeProcessData();
  ASSERT_EQ(dm.processImageInfo().lastWkc, 6);
  ASSERT_TRUE(dm.processImageInfo().healthy);

  // The new image is not healthy until a cycle of its own was answered.
  ASSERT_TRUE(dm.configureProcessData().has_value());
  EXPECT_EQ(dm.processImageInfo().lastWkc, 0);
  EXPECT_FALSE(dm.processImageInfo().healthy);
  dm.exchangeProcessData();
  EXPECT_TRUE(dm.processImageInfo().healthy);

  // A scan that finds the devices in PREOP maps nothing.
  busPtr->slaveStates[1] = busPtr->slaveStates[2] = static_cast<uint16_t>(AlState::PreOp);
  ASSERT_TRUE(dm.scan().has_value());
  EXPECT_FALSE(dm.processImageInfo().configured);
  EXPECT_EQ(dm.processImageInfo().expectedWkc, 0);
  EXPECT_EQ(dm.processImageInfo().lastWkc, 0);

  busPtr->slaveStates[1] = busPtr->slaveStates[2] = static_cast<uint16_t>(AlState::Op);
  ASSERT_TRUE(dm.scan().has_value());
  dm.exchangeProcessData();
  ASSERT_EQ(dm.processImageInfo().expectedWkc, 6);
  dm.reset();
  EXPECT_EQ(dm.processImageInfo().expectedWkc, 0);
  EXPECT_EQ(dm.processImageInfo().lastWkc, 0);
}

TEST(DeviceManagerProcessData, CommandsOnlyLegalAlStateTransitions) {
  // Motion Master walks the EtherCAT AL state machine and never commands a transition it does not
  // allow. The critical case is BOOT -> SAFEOP/OP: entering an exchange state re-maps by reading
  // PDO mappings over the CoE mailbox, which a device in BOOT cannot serve — that read segfaults
  // inside SOEM. So a device in BOOT is sent to INIT first. This bus never changes state, so each
  // walk stops after its first step, and that step is what each case checks.
  const auto kNow = std::chrono::milliseconds(0);
  auto bus = makeCia402Bus();
  FakeBus* busPtr = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());

  const auto firstStep = [&](AlState from, AlState to) {
    busPtr->state = static_cast<uint16_t>(from);
    busPtr->commandedStates.clear();
    EXPECT_TRUE(dm.transitionToState({}, to, kNow).has_value());
    return busPtr->commandedStates;
  };
  using Steps = std::vector<AlState>;

  // BOOT leaves only through INIT.
  EXPECT_EQ(firstStep(AlState::Boot, AlState::Op), Steps{AlState::Init});
  EXPECT_EQ(firstStep(AlState::Boot, AlState::PreOp), Steps{AlState::Init});

  // A climb goes one state at a time.
  EXPECT_EQ(firstStep(AlState::Init, AlState::Op), Steps{AlState::PreOp});
  EXPECT_EQ(firstStep(AlState::PreOp, AlState::Op), Steps{AlState::SafeOp});

  // BOOT is entered only from INIT.
  EXPECT_EQ(firstStep(AlState::PreOp, AlState::Boot), Steps{AlState::Init});

  // A drop may skip states: OP -> INIT is one step.
  EXPECT_EQ(firstStep(AlState::Op, AlState::Init), Steps{AlState::Init});
}

TEST(DeviceManagerProcessData, MixedStatesRoutePerDeviceBetweenPdoAndSdo) {
  // Two devices share one whole-bus mapping, but device 1 stays in PREOP while device 2 is
  // in OP. Device 2's params come from the process image; device 1's must come over SDO, not
  // from its stale (never-filled) region of the snapshot.
  auto bus = std::make_unique<FakeBus>();
  programMapping(*bus);                // position-agnostic PDO assignment for both
  bus->programOd(0x6040, 0x00, kU16);  // controlword
  bus->programOd(0x607A, 0x00, kI32);  // target position
  bus->programOd(0x6041, 0x00, kU16);  // statusword
  bus->programOd(0x6064, 0x00, kI32);  // actual position
  bus->slaves = 2;
  bus->layout.outputBytes = 12;
  bus->layout.inputBytes = 12;
  bus->layout.expectedWkc = 6;
  bus->layout.slaves = {SlaveIo{.slavePosition = 1,
                                .outputOffset = 0,
                                .outputBytes = 6,
                                .inputOffset = 0,
                                .inputBytes = 6},
                        SlaveIo{.slavePosition = 2,
                                .outputOffset = 6,
                                .outputBytes = 6,
                                .inputOffset = 6,
                                .inputBytes = 6}};
  // Snapshot: device 1's statusword region (bytes 0..1) holds stale data; device 2's
  // statusword (bytes 6..7) holds the live value 0x1234.
  bus->cannedInputs = {0x99, 0x99, 0, 0, 0, 0, 0x34, 0x12, 0, 0, 0, 0};
  bus->program(0x6041, 0x00, u16le(0xABCD));  // distinct SDO value for device 1's statusword
  bus->slaveStates[1] = static_cast<uint16_t>(AlState::PreOp);
  bus->slaveStates[2] = static_cast<uint16_t>(AlState::Op);
  bus->wkc = 3;  // only device 2 (OP) contributes, so 3 == expected: a healthy bus

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(2, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());  // whole-bus image, both devices
  dm.exchangeProcessData();

  // Device 2 (OP) reads its statusword from the process image.
  auto s2 = dm.deviceAt(2)->readParameter(0x6041, 0x00);
  ASSERT_TRUE(s2.has_value());
  EXPECT_EQ(std::get<uint16_t>(*s2), 0x1234);

  // Device 1 (PREOP) reads over SDO — the live mailbox value, not its stale 0x9999 region.
  auto s1 = dm.deviceAt(1)->readParameter(0x6041, 0x00);
  ASSERT_TRUE(s1.has_value());
  EXPECT_EQ(std::get<uint16_t>(*s1), 0xABCD);

  // Only device 2 (OP, outputs + inputs) contributes to the expected WKC; device 1 (PREOP)
  // contributes nothing, so the partially-operational bus expects 3, not 6.
  EXPECT_EQ(dm.expectedWorkingCounter(), 3);
}

TEST(DeviceManagerProcessData, WorkingCounterHealthReflectsParticipation) {
  auto bus = makeCia402Bus();  // one device in OP, with outputs and inputs
  FakeBus* busPtr = bus.get();
  bus->wkc = 3;  // OP device with outputs (2) + inputs (1)

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  EXPECT_EQ(dm.expectedWorkingCounter(), 3);

  dm.exchangeProcessData();
  EXPECT_EQ(dm.lastWorkingCounter(), 3);
  EXPECT_TRUE(dm.processDataHealthy());

  // A device dropping out shows up as a working counter below the expectation.
  busPtr->wkc = 1;
  dm.exchangeProcessData();
  EXPECT_EQ(dm.lastWorkingCounter(), 1);
  EXPECT_FALSE(dm.processDataHealthy());
}

TEST(DeviceManagerProcessData, UnhealthyWorkingCounterReadsFallBackToSdo) {
  // Regression: on a lost or partial frame the driver leaves the prior cycle's bytes in the
  // IOmap, so the input snapshot is stale. A read must not serve that stale value as live — it
  // falls back to the authoritative SDO upload, which reflects the device's real state.
  auto bus = makeCia402Bus();                    // single device in OP, expected WKC 3
  bus->cannedInputs = {0x37, 0x02, 0, 0, 0, 0};  // statusword 0x0237 sits in the input image
  bus->program(0x6041, 0x00, u16le(0xABCD));     // distinct authoritative SDO value
  bus->wkc = 1;                                  // below expected 3 → a slave dropped out
  FakeBus* busPtr = bus.get();

  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());
  dm.exchangeProcessData();
  ASSERT_FALSE(dm.processDataHealthy());

  // Unhealthy bus: the read ignores the stale 0x0237 snapshot and uses the SDO value.
  auto stale = dm.deviceAt(1)->readParameter(0x6041, 0x00);
  ASSERT_TRUE(stale.has_value());
  EXPECT_EQ(std::get<uint16_t>(*stale), 0xABCD);

  // Once the working counter recovers, the read serves the live snapshot value again.
  busPtr->wkc = 3;
  dm.exchangeProcessData();
  ASSERT_TRUE(dm.processDataHealthy());
  auto live = dm.deviceAt(1)->readParameter(0x6041, 0x00);
  ASSERT_TRUE(live.has_value());
  EXPECT_EQ(std::get<uint16_t>(*live), 0x0237);
}

// --- Step 5a: off-thread sampling read surface ------------------------------

TEST(DeviceManagerSampling, PdoSampleSpecResolvesInputAndOutputObjects) {
  auto bus = makeCia402Bus();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());
  ASSERT_TRUE(dm.configureProcessData().has_value());

  // Actual position (TxPDO input): 32 bits at offset 16 in the input image, INTEGER32.
  auto in = dm.pdoSampleSpec(1, 0x6064, 0x00);
  ASSERT_TRUE(in.has_value());
  EXPECT_FALSE(in->isOutput);
  EXPECT_EQ(in->bitOffset, 16u);
  EXPECT_EQ(in->bitLength, 32u);
  EXPECT_EQ(in->dataType, kI32);

  // Controlword (RxPDO output): 16 bits at offset 0 in the output image, UNSIGNED16.
  auto out = dm.pdoSampleSpec(1, 0x6040, 0x00);
  ASSERT_TRUE(out.has_value());
  EXPECT_TRUE(out->isOutput);
  EXPECT_EQ(out->bitOffset, 0u);
  EXPECT_EQ(out->bitLength, 16u);
  EXPECT_EQ(out->dataType, kU16);
}

TEST(DeviceManagerSampling, PdoSampleSpecRejectsUnmappedAndUnconfigured) {
  auto bus = makeCia402Bus();
  // Below SAFEOP, so the scan publishes no image.
  bus->state = static_cast<uint16_t>(AlState::PreOp);
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());

  // No image published yet → nullopt.
  EXPECT_FALSE(dm.pdoSampleSpec(1, 0x6064, 0x00).has_value());

  ASSERT_TRUE(dm.configureProcessData().has_value());
  // An object that is not PDO-mapped → nullopt.
  EXPECT_FALSE(dm.pdoSampleSpec(1, 0x6065, 0x00).has_value());
  // Unknown device → nullopt.
  EXPECT_FALSE(dm.pdoSampleSpec(99, 0x6064, 0x00).has_value());
}

TEST(DeviceManagerSampling, ProcessImageGenerationBumpsOnEachMap) {
  auto bus = makeCia402Bus();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());

  const uint64_t before = dm.processImageGeneration();
  ASSERT_TRUE(dm.configureProcessData().has_value());
  const uint64_t afterFirst = dm.processImageGeneration();
  EXPECT_GT(afterFirst, before);
  ASSERT_TRUE(dm.configureProcessData().has_value());  // re-map
  EXPECT_GT(dm.processImageGeneration(), afterFirst);
}

TEST(DeviceManagerSampling, ValueReturnsCachedValueWithoutBus) {
  auto bus = makeCia402Bus();
  FakeBus* busPtr = bus.get();
  DeviceManager dm;
  ASSERT_TRUE(dm.init(std::move(bus)).has_value());
  ASSERT_TRUE(dm.scan().has_value());
  ASSERT_TRUE(dm.initializeDeviceParameters(1, false).has_value());

  // Seed the cache with a write of the device without a mailbox, which only reaches the cache, then
  // read it back through value().
  busPtr->state = static_cast<uint16_t>(AlState::Init);
  const auto device = dm.deviceAt(1);
  ASSERT_TRUE(static_cast<bool>(device));
  ASSERT_TRUE(device->writeParameter(0x6041, 0x00, DeviceParameterValue{uint16_t{0xBEEF}}));
  auto v = device->parameterValue(0x6041, 0x00);
  ASSERT_TRUE(v.has_value());
  EXPECT_EQ(std::get<uint16_t>(*v), 0xBEEF);

  EXPECT_FALSE(device->parameterValue(0x1234, 0x00).has_value());  // unknown parameter
  EXPECT_FALSE(static_cast<bool>(dm.deviceAt(99)));                // unknown device
}

}  // namespace

TEST(ProcessDataCurrentImage, AHeldImageOutlivesItsRemoval) {
  mm::node::ProcessData pd;
  EXPECT_EQ(pd.currentImage(), nullptr);

  mm::node::ProcessImage image;
  image.inputBytes = 6;
  auto published = std::make_shared<const mm::node::ProcessImage>(std::move(image));
  pd.generations.push_back(published);
  pd.setPublished(published);
  pd.image.store(published.get());
  published.reset();

  const auto held = pd.currentImage();
  ASSERT_NE(held, nullptr);

  // What a scan does: the image is unpublished and every reference of ProcessData is dropped.
  pd.image.store(nullptr);
  pd.setPublished(nullptr);
  pd.generations.clear();

  EXPECT_EQ(held.use_count(), 1);
  EXPECT_EQ(held->inputBytes, 6u);
  EXPECT_EQ(pd.currentImage(), nullptr);
}

TEST(ProcessDataCurrentImage, APausedCycleHasNoImage) {
  mm::node::ProcessData pd;
  auto published = std::make_shared<const mm::node::ProcessImage>();
  pd.generations.push_back(published);
  pd.setPublished(published);
  pd.image.store(published.get());
  ASSERT_NE(pd.currentImage(), nullptr);

  // pauseCycle stores null in the raw pointer only, and a reader then falls back to SDO.
  const auto pause = pd.pauseCycle();
  EXPECT_EQ(pd.currentImage(), nullptr);
  pd.resumeCycle(pause.previous);
  EXPECT_EQ(pd.currentImage(), published);
}
