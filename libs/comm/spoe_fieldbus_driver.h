#pragma once

// The fieldbus driver for SPoE: one TCP connection to the netX of each drive.
//
// Where the SPoE specification and the firmware disagree, this driver follows the firmware. The
// differences are listed in issue #36.
//
// A position is the place of an address in the configured list, and it never changes. A drive that
// does not answer keeps its position with no state known, so the positions after it stay where
// they are.
//
// There is no ESC, so SII, ESC registers, DC and the ESC diagnostics answer "not supported".
//
// The firmware closes a connection that has no request for 5 s (`AppSockIf_AcyclicHandler`, 5000
// ticks at 1 kHz). A keepalive thread for each connected drive
// sends a state read when the connection is idle for `keepaliveAfter`. The exchange thread and the
// control plane keep the connection busy most of the time, so the keepalive covers the gaps: the
// time between a scan and the first SAFEOP, a failed re-map, and a drive with no mapped bytes.

#include <chrono>
#include <cstdint>
#include <expected>
#include <functional>
#include <memory>
#include <optional>
#include <span>
#include <stop_token>
#include <string>
#include <vector>

#include "comm/control_plane_locks.h"
#include "comm/fieldbus_driver.h"
#include "comm/spoe_frame.h"

namespace mm::comm::spoe {

/// `ETHERNET_PDO_MODE_*` in the firmware.
enum class PdoMode : uint8_t {
  kNone = 0x00,
  kMonitor = 0x01,
  kControl = 0x02,
};

/// Who owns the drive's state. In Monitor mode a PLC or another master owns it, and Motion Master
/// only parametrises and observes. In Control mode Motion Master owns it.
enum class SpoeMode : uint8_t {
  kMonitor,
  kControl,
};

struct SpoeFieldbusDriverConfig {
  /// One IPv4 or IPv6 address per drive. The list order is the position order.
  std::vector<std::string> hosts;
  uint16_t port = 8080;
  SpoeMode mode = SpoeMode::kMonitor;
  /// The Control-mode watchdog. The firmware raises a smaller value to 50 ms.
  uint32_t watchdogMs = 75;
  /// The time a drive has to answer one request. The specification suggests 1 s.
  std::chrono::milliseconds requestTimeout{1000};
  std::chrono::milliseconds connectTimeout{1000};
  /// The time a drive has to answer one file packet. The firmware holds its reply while the SoC
  /// is busy, and before it answers the first packet of `com_firmware.bin` it erases 512 KB of
  /// flash in 64 KB sectors.
  std::chrono::milliseconds fileTimeout{30000};
  /// The shortest time between the starts of two process-data exchanges with one drive. The
  /// exchanges otherwise run back to back, which keeps the drive's input buffer small.
  std::chrono::microseconds exchangePeriod{1000};
  /// The idle time after which the driver sends a state read to keep a connection open. The
  /// firmware closes a connection that has no request for 5 s.
  std::chrono::milliseconds keepaliveAfter{2000};
};

/// The most input frames one drive's queue holds for the RT thread. Older frames are dropped, so
/// the inputs never lag the drive by more than this many RT cycles.
constexpr std::size_t kInputQueueLimit = 30;

/// The SPoE protocol versions this driver speaks. Version 1.0 reports no PDO mode in its server
/// information and has no `WATCHDOG_TIMEOUT` message, so its Control-mode watchdog is fixed in the
/// firmware.
constexpr uint16_t kProtocolVersion100 = 0x0100;
constexpr uint16_t kProtocolVersion102 = 0x0102;

/// The size of one parameter-list entry, the firmware's `struct _sdoinfo_entry_description` as it
/// lies in memory. The layout follows the natural alignment of its members, which is not confirmed
/// on hardware.
constexpr std::size_t kParameterEntrySize = 68;

/// One entry of the parameter list.
struct ParameterEntry {
  OdEntry entry;
  /// The subindex count, which the firmware reports on subindex 0 only.
  uint32_t subindexCount = 0;
};

/// Decodes whole parameter-list entries and ignores a short tail. An entry whose index is zero is
/// skipped, because the firmware clears a description before it fills it, and sends it whether
/// the entry exists or not.
std::vector<ParameterEntry> decodeParameterEntries(std::span<const uint8_t> bytes);

/// Names an SPoE SDO status, which is one of the firmware's `SDO_REQUEST_ERROR_*` codes.
std::string sdoStatusName(uint16_t status);

class SpoeFieldbusDriver : public FieldbusDriver {
 public:
  explicit SpoeFieldbusDriver(SpoeFieldbusDriverConfig config);
  ~SpoeFieldbusDriver() override;

  SpoeFieldbusDriver(const SpoeFieldbusDriver&) = delete;
  SpoeFieldbusDriver& operator=(const SpoeFieldbusDriver&) = delete;

  std::expected<void, std::string> init() override;
  std::expected<int, std::string> scan() override;
  SlaveInfo slaveInfo(uint16_t position) const override;
  uint16_t slaveState(uint16_t position) const override;
  uint16_t mailboxProtocols(uint16_t position) const override;

  std::expected<void, std::string> configureProcessData() override;
  PdoLayout processDataLayout() override;
  int exchangeProcessData(std::span<const uint8_t> outputs, std::span<uint8_t> inputs) override;
  void stop() override;

  std::expected<std::vector<SlaveStateRaw>, std::string> readStates(
      const std::vector<uint16_t>& positions) override;

  std::expected<std::vector<uint8_t>, std::string> readSdo(uint16_t slavePosition, uint16_t index,
                                                           uint8_t subindex) override;
  std::expected<void, std::string> writeSdo(uint16_t slavePosition, uint16_t index,
                                            uint8_t subindex,
                                            std::span<const uint8_t> data) override;
  std::expected<OdRead, std::string> readObjectDictionary(uint16_t slavePosition) override;

  std::expected<std::vector<uint8_t>, FoeError> readFile(
      uint16_t slavePosition, const std::string& filename,
      std::chrono::milliseconds timeout) override;
  std::expected<void, FoeError> writeFile(uint16_t slavePosition, const std::string& filename,
                                          std::span<const uint8_t> data) override;

  std::expected<void, std::string> readRegister(uint16_t slavePosition, uint16_t address,
                                                std::span<uint8_t> data) override;
  std::expected<void, std::string> writeRegister(uint16_t slavePosition, uint16_t address,
                                                 std::span<const uint8_t> data) override;

  void transitionToState(const std::vector<uint16_t>& positions,
                         std::optional<AlState> requiredState, AlState targetState,
                         std::chrono::steady_clock::duration timeout,
                         std::chrono::steady_clock::duration resendInterval,
                         std::function<void()> tick, std::function<bool()> shouldAbort) override;

  std::optional<std::string> stateChangeRefusal() const override;
  std::optional<std::string> outputRefusal() const override;

  bool supportsEsc() const override { return false; }
  uint64_t droppedInputFrames() const override;
  bool supportsLocate() const override { return true; }
  std::expected<void, std::string> locate(uint16_t slavePosition, bool on) override;
  std::expected<FirmwareActivation, std::string> activateFirmware(
      uint16_t slavePosition, std::chrono::steady_clock::duration timeout) override;

 private:
  struct Drive;

  Drive* driveAt(uint16_t position) const;
  void closeAll();
  void releaseDrives();
  void stopExchanges();
  void runExchange(Drive& drive, const std::stop_token& stopToken);
  void stopKeepalives();
  void runKeepalive(Drive& drive, const std::stop_token& stopToken);
  std::expected<uint32_t, std::string> assignedBits(Drive& drive, uint16_t assignIndex);
  // request, readSdoFrom and connectAndIdentify take no lock. The caller holds bus_, shared or
  // exclusive. filePacket takes bus_ shared itself, for one packet.
  std::expected<Frame, std::string> request(Drive& drive, MessageType type,
                                            std::span<const uint8_t> data, uint16_t status = 0);
  std::expected<std::vector<uint8_t>, std::string> readSdoFrom(Drive& drive, uint16_t index,
                                                               uint8_t subindex);
  void connectAndIdentify(Drive& drive);
  std::expected<Frame, FoeError> filePacket(Drive& drive, MessageType type, uint8_t packetState,
                                            std::span<const uint8_t> data,
                                            std::chrono::milliseconds timeout);
  std::expected<std::vector<uint8_t>, FoeError> readFileFrom(Drive& drive,
                                                             const std::string& filename,
                                                             std::chrono::milliseconds timeout);

  SpoeFieldbusDriverConfig config_;
  // Held exclusive by scan, configureProcessData and stop, which rebuild the connections, the drive
  // information and the layout. Every other request holds it shared for that one request, so a scan
  // waits for the requests in flight and never for a whole transfer. A transfer that a scan
  // interrupts fails on its next packet. The order is a drive's sequenceMutex, then this lock, then
  // the connection's mutex. mutable so the const accessors can lock.
  mutable BusLock bus_;
  // Sized once in the constructor and never resized, so a position indexes it without a lock.
  std::vector<std::unique_ptr<Drive>> drives_;
  // Written by configureProcessData while no exchange runs, read by processDataLayout.
  PdoLayout layout_;
};

}  // namespace mm::comm::spoe
