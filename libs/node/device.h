#pragma once

#include <chrono>
#include <cstdint>
#include <cstring>
#include <deque>
#include <expected>
#include <format>
#include <map>
#include <memory>
#include <mutex>
#include <nlohmann/json_fwd.hpp>
#include <optional>
#include <span>
#include <string>
#include <type_traits>
#include <unordered_map>
#include <utility>
#include <variant>
#include <vector>

#include "comm/fieldbus_driver.h"
#include "node/device_parameter.h"
#include "node/mailbox_error.h"
#include "node/pdo_mapping.h"

namespace mm::node {

/// @brief The live process-data runtime (image + recorder ring + staging). Forward-declared here
///        and held by pointer so device.h stays free of its heavy buffers; the definition
///        (node/process_data.h) is pulled in only by device.cc, which calls readPdo / writePdo.
struct ProcessData;

/// @brief On-disk cache of CoE parameter definitions, keyed by device identity. Forward-declared
///        and held by pointer; the definition (node/parameter_cache.h) is pulled in only by
///        device.cc, which consults it from @c initializeParameters. Owned by @c DeviceManager.
class ParameterCache;

/// @brief Finds a device's ESI by vendor and firmware version. Forward-declared and held by pointer
///        like @c ParameterCache. Owned by @c DeviceManager.
class EsiCache;

/// @brief Runtime discovery state of CoE Complete Access support. CA is optional in CoE and the
///        EEPROM capability hint is unreliable (SOMANET advertises @c completeAccess=false while
///        CA in fact works), so support is probed: the first grouped read attempts CA and the
///        outcome is remembered — the runtime probe, not the hint, is authoritative.
enum class CompleteAccessSupport : uint8_t { kUnknown, kSupported, kUnsupported };

/// @brief Whether a device serves the subindices an array or a record declares but does not hold.
///
/// **The two answers are both legitimate, and they cost the master very different amounts.** An
/// array or a record states in its subindex 0 how many entries are in use, and the enumeration
/// deliberately lists the rest so a free PDO mapping slot appears like any other entry. Reading one
/// of their *values* is a different request. CiA 301 says it is refused. Some devices answer
/// anyway, and reading a SOMANET Node's free slots costs under a millisecond each.
///
/// A device that refuses by silence rather than by abort is the expensive case, because each read
/// then costs a full 700 ms mailbox timeout. A SOMANET Integro on firmware v5.6.10 refuses this
/// way. So this is discovered once and remembered: the first such read that fails marks the device,
/// and later objects stop at their count instead of paying the timeout again. A device that answers
/// is never marked and keeps every value.
///
/// Learned rather than assumed, because assuming the refusal throws away values a well-behaved
/// device would have given. @c kUnknown is the state in which every declared subindex is attempted.
///
/// **One timeout per device, not per entry.** On a SOMANET Integro with v5.6.10 the first sweep
/// spends 700 ms on 0x1600:08 and every later object stops at its count without a transfer, so 53
/// timeouts become one: 36 s becomes 2.8 s, and 2.2 s once the state is set.
///
/// Nothing here names a product or a firmware version. The state keys on a read that failed, so a
/// device that answers is never affected, and a device that aborts properly gets the same skipping
/// at a fraction of the cost. The firmware team changed the Integro to serve these values. That
/// does not make this state obsolete: drives on older firmware stay in the field, and without it
/// each of their sweeps costs 36 s again.
enum class DeclaredSubindexReads : uint8_t { kUnknown, kServed, kRefused };

/// @brief Decoded values of one object's readable sub-entries, as returned by @c
///        Device::readObject.
struct ObjectValues {
  uint16_t index = 0;                              ///< CoE object index the values belong to.
  std::map<uint8_t, DeviceParameterValue> values;  ///< Decoded value per readable subindex.

  /// @brief Returns the value of @p subindex as @p T — type-exact, like
  ///        @c DeviceParameter::getValue.
  /// @return The value, or an error string if the subindex is absent or holds a different type.
  template <typename T>
  std::expected<T, std::string> get(uint8_t subindex) const {
    auto it = values.find(subindex);
    if (it == values.end()) {
      return std::unexpected(
          std::format("object 0x{:04X} has no readable subindex {:02X}", index, subindex));
    }
    if (const auto* p = std::get_if<T>(&it->second)) {
      return *p;
    }
    return std::unexpected(
        std::format("parameter 0x{:04X}:{:02X} holds a different type", index, subindex));
  }
};

/// @brief Represents a single node on the fieldbus.
///
/// Holds the node's bus position, immutable identity read from EEPROM,
/// and a reference to the fieldbus driver for SDO and state operations.
///
/// **The surface, grouped — every member is documented at its declaration below.** This map exists
/// because that documentation is long: it records the traps, which is what makes it worth reading,
/// and it makes the file hard to scan. Start here, then read the one you need.
///
/// - *identity, no bus access:* @c slavePosition, @c name, @c vendorId, @c productCode,
///   @c revisionNumber, @c serialNumber, @c supportsCoe, @c mailboxActive
/// - *the parameter index:* @c initializeParameters, @c hasParameters, @c findParameter,
///   @c parameter, @c parametersOrdered, @c parameterValue
/// - *one parameter over the bus:* @c readParameter, @c writeParameter, @c readObjectComplete,
///   @c readAllParameterValues
/// - *inside a cycle, no lock:* @c value<T>, @c setValue<T>, @c exchangesProcessData
/// - *process data:* @c readFlatPdoMapping, @c flatPdoMapping, @c readPdoMapping, @c
/// writePdoMapping
/// - *files and EEPROM:* @c readFile, @c writeFile, @c readSii, @c writeSii
/// - *ESC registers:* @c readRegister, @c writeRegister
///
/// Two rules the whole class rests on, and both are stated again where they apply:
/// @c parametersMutex_ is never held across bus input or output, and @c value<T> / @c setValue<T>
/// take no lock at all because a cyclic task calls them.
class Device {
 public:
  /// @brief Constructs a device, reading identity from the driver at @p slavePosition.
  /// @param slavePosition  1-based position on the fieldbus (0 is reserved for the master).
  /// @param driver         Fieldbus driver; lifetime must exceed that of this object.
  /// @param processData    Live process-data runtime, or @c nullptr for SDO-only operation. When
  ///                       supplied (by @c DeviceManager), @c readParameter / @c writeParameter
  ///                       prefer the live PDO image while the device is exchanging and fall back
  ///                       to SDO otherwise. Lifetime must exceed that of this object.
  /// @param parameterCache On-disk cache of object-dictionary definitions, or @c nullptr to always
  ///                       enumerate live. When supplied (by @c DeviceManager),
  ///                       @c initializeParameters loads definitions from it on a hit and populates
  ///                       it on a miss. Lifetime must exceed that of this object.
  /// @param esiCache       The ESI cache, or @c nullptr to use CoE metadata only. When supplied,
  ///                       @c initializeParameters adds the metadata of the device's ESI. Lifetime
  ///                       must exceed that of this object.
  Device(uint16_t slavePosition, mm::comm::FieldbusDriver& driver,
         ProcessData* processData = nullptr, const ParameterCache* parameterCache = nullptr,
         const EsiCache* esiCache = nullptr);

  /// @brief Returns the 1-based position of this node on the fieldbus.
  uint16_t slavePosition() const;

  /// @brief Human-readable node name from SII EEPROM.
  ///
  /// For SOMANET drives this is the group name "SOMANET" (not product-specific) — use
  /// @c productName() for a name that distinguishes products.
  const std::string& name() const;

  /// @brief Canonical product name, independent of the SII EEPROM contents.
  ///
  /// For a recognised SOMANET product (vendor @c kSynapticonVendorId and a known product code)
  /// this is the product-specific name — "SOMANET Node", "SOMANET Circulo", etc. — where @c name()
  /// only reports the generic "SOMANET" group name. Falls back to @c name() for any other vendor or
  /// an unrecognised product code.
  std::string productName() const;

  /// @brief Vendor ID from EEPROM.
  uint32_t vendorId() const;

  /// @brief Product code from EEPROM.
  uint32_t productCode() const;

  /// @brief Revision number from EEPROM.
  uint32_t revisionNumber() const;

  /// @brief Serial number from EEPROM.
  uint32_t serialNumber() const;

  /// @brief Whether this device implements the CiA402 drive profile.
  ///
  /// True when both the controlword (0x6040) and statusword (0x6041) are present in the
  /// enumerated parameter map — the same offline-safe discriminator @c createCia402Drive uses
  /// (no bus I/O; requires an earlier @c initializeParameters). Surfaced on the device JSON so
  /// clients can gate CiA402-only UI without duplicating the object indices.
  bool isCia402() const;

  /// @brief Whether the device's CoE/SDO mailbox is currently active (AL state PREOP,
  ///        SAFEOP, or OP).
  ///
  /// Mailbox communication is available in PREOP and above per the EtherCAT state machine,
  /// independent of the AL error indicator — a device in SAFEOP+error still answers mailbox
  /// requests. INIT has no mailbox and BOOT's is FoE-only, so both report @c false. Derived
  /// live from the fieldbus driver's cached AL status (@c FieldbusDriver::slaveState) — no
  /// copy is stored here. When @c false, @c readParameter / @c writeParameter operate on the
  /// cached value only and never touch the bus. Reflects the last state the driver read; call
  /// @c DeviceManager::deviceStates to refresh from the hardware.
  bool mailboxActive() const;

  /// @brief Whether the slave advertises a CoE mailbox — a fixed capability, not a live check.
  ///
  /// Derived from the driver's cached EEPROM capability bits (@c FieldbusDriver::mailboxProtocols),
  /// independent of AL state — unlike @c mailboxActive(), which asks whether the mailbox is
  /// reachable @e now. @c false means CoE is impossible on this slave (an EtherCAT coupler / simple
  /// I/O terminal), so its PDO mapping is read from the SII EEPROM rather than the @c 0x1C12 /
  /// @c 0x1C13 CoE objects. No bus I/O.
  bool supportsCoe() const;

  /// @brief Whether the device has an EtherCAT Slave Controller: SII, ESC registers, DC and the
  ///        ESC diagnostics. Copied from @c FieldbusDriver::supportsEsc at construction. No bus
  ///        I/O.
  bool supportsEsc() const;

  /// @brief Whether @c locate can blink this device's LEDs. Copied from
  ///        @c FieldbusDriver::supportsLocate at construction. No bus I/O.
  bool supportsLocate() const;

  /// @brief The low byte of ESC register 0x0000, the slave controller family, or empty when the
  ///        driver could not read it. Copied from @c SlaveInfo at construction. No bus I/O.
  std::optional<uint8_t> escType() const;

  /// @brief Whether the driver writes each mailbox request to this device once. Copied from
  ///        @c SlaveInfo at construction. No bus I/O.
  bool mailboxWriteOnce() const;

  /// @brief Starts or stops blinking this device's LEDs. Delegates to @c FieldbusDriver::locate.
  std::expected<void, std::string> locate(bool on) const;

  /// @brief Makes this device apply the firmware files written to it in BOOT. Delegates to
  ///        @c FieldbusDriver::activateFirmware.
  std::expected<mm::comm::FieldbusDriver::FirmwareActivation, std::string> activateFirmware(
      std::chrono::steady_clock::duration timeout) const;

  /// @brief Whether the device is in a process-data-exchanging state (SAFEOP or OP, error
  ///        bit clear).
  ///
  /// Derived live from the driver's cached AL status. When @c false (INIT / PREOP / BOOT)
  /// the device does not participate in the LRW cycle, so its region of the process image is
  /// stale — PDO-mapped parameter access must use SDO, not the shared buffers. Lets a
  /// partially-operational bus route each device correctly.
  bool exchangesProcessData() const;

  /// @brief Whether the device exchanges process data and the object is in its outputs.
  ///
  /// Then the RT loop sends the object's cell every cycle, so a value that reaches the device by
  /// another path is overwritten on the next cycle unless the cell holds it too. Not for the RT
  /// thread, because it takes a lock to hold the published image.
  bool isOutputMapped(uint16_t index, uint8_t subindex) const;

  /// @brief The AL state of the device, from the driver's cached AL status.
  mm::comm::AlState alState() const;

  /// @brief Reads an object dictionary entry from the device (CoE SDO upload).
  ///
  /// Raw SDO read with no cache or PDO awareness — for the typed, PDO-aware path use
  /// @c readParameter instead. A device without a mailbox, in INIT or BOOT, is refused before
  /// anything is sent.
  ///
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @return The bytes transferred, or why not: @c MailboxErrorKind::kNoMailbox, or
  ///         @c MailboxErrorKind::kFailed with the driver's message.
  std::expected<std::vector<uint8_t>, MailboxError> readSdo(uint16_t index, uint8_t subindex) const;

  /// @brief Writes an object dictionary entry to the device (CoE SDO download).
  ///
  /// Raw SDO write with no cache or PDO awareness — for the typed, PDO-aware path use
  /// @c writeParameter instead. A device without a mailbox, in INIT or BOOT, is refused before
  /// anything is sent. The bytes are sent unchanged. After a successful download a @c Synced cached
  /// value of the object becomes @c Stale, because the device may now hold something else.
  ///
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @param data      Bytes to write.
  /// @return Nothing, or why not: @c MailboxErrorKind::kNoMailbox, or
  ///         @c MailboxErrorKind::kFailed with the driver's message.
  std::expected<void, MailboxError> writeSdo(uint16_t index, uint8_t subindex,
                                             std::span<const uint8_t> data);

  /// @brief Reads a file from this device via File over EtherCAT (FoE).
  ///
  /// @param filename  FoE filename as recognised by the slave firmware.
  /// @param timeout   How long to wait for the device's answer. See @c FieldbusDriver::readFile.
  /// @return File bytes on success, or a @c mm::comm::FoeError — the one structured error on this
  ///         class, because FoE callers branch on the failure (retry a transient one, treat a
  ///         missing file as nothing to do). It keeps a string face, so a caller that only forwards
  ///         the reason uses @c .error().message and is otherwise unaffected.
  std::expected<std::vector<uint8_t>, mm::comm::FoeError> readFile(
      const std::string& filename,
      std::chrono::milliseconds timeout = mm::comm::kFoeReadTimeout) const;

  /// @brief Writes a file to this device via File over EtherCAT (FoE).
  ///
  /// @param filename  FoE filename as recognised by the slave firmware.
  /// @param data      File bytes to write.
  /// @return Void on success, or a @c mm::comm::FoeError (see @c readFile).
  std::expected<void, mm::comm::FoeError> writeFile(const std::string& filename,
                                                    std::span<const uint8_t> data) const;

  /// @brief Reads bytes from an ESC register on this device.
  ///
  /// Delegates to the fieldbus driver's @c readRegister using this device's slave position.
  ///
  /// @param address  ESC register address (e.g. @c 0x0130 for DL Status).
  /// @param data     Output buffer; its size determines how many bytes are read.
  /// @return Void on success, or an error string on failure.
  std::expected<void, std::string> readRegister(uint16_t address, std::span<uint8_t> data) const;

  /// @brief Writes bytes to an ESC register on this device.
  ///
  /// Delegates to the fieldbus driver's @c writeRegister using this device's slave position.
  ///
  /// @param address  ESC register address.
  /// @param data     Bytes to write.
  /// @return Void on success, or an error string on failure.
  std::expected<void, std::string> writeRegister(uint16_t address,
                                                 std::span<const uint8_t> data) const;

  /// @brief Reads this device's raw Slave Information Interface (SII / EEPROM) image.
  ///
  /// Delegates to the fieldbus driver's @c readSii using this device's slave position. Decode the
  /// returned bytes with @c mm::comm::parseSii. EEPROM access is most reliable while the device is
  /// in INIT or PREOP.
  ///
  /// @return The raw SII image on success, or an error string on failure.
  std::expected<std::vector<uint8_t>, std::string> readSii() const;

  /// @brief Writes a raw SII (EEPROM) image to this device.
  ///
  /// Delegates to the fieldbus driver's @c writeSii using this device's slave position.
  /// Destructive: a malformed image can leave the device unidentifiable until re-flashed. The
  /// device adopts the new contents only after a power cycle. Most reliable while the device is in
  /// INIT or PREOP.
  ///
  /// @param data  Raw SII image to write (even length).
  /// @return Void on success, or an error string on failure.
  std::expected<void, std::string> writeSii(std::span<const uint8_t> data) const;

  /// @brief Enumerates the device's CoE object dictionary and populates @c parameters().
  ///
  /// Requires the device to be in PREOP, SAFEOP, or OP (mailbox communication
  /// active). One @c DeviceParameter is created per @c (index, subindex) pair returned
  /// by the SDO Info service, with @c value pre-initialised to a type-appropriate zero.
  /// When @p readValues is @c true each entry is additionally read and the decoded value stored on
  /// the parameter; entries that fail to read keep their default value and the call still succeeds
  /// (per-entry errors are logged).
  ///
  /// When @p useCompleteAccess is @c true, multi-subindex objects (ARRAY/RECORD) are read with a
  /// single CoE Complete Access upload instead of one upload per subindex — far fewer mailbox
  /// round-trips. Support is probed once: if the slave rejects the first CA read, the whole pass
  /// falls back to per-subindex reads. It has no effect unless @p readValues is @c true.
  ///
  /// Calling this method again replaces the existing parameter map.
  ///
  /// @param readValues        When @c true, follow up each entry with an SDO upload.
  /// @param useCompleteAccess  When @c true, use CoE Complete Access for multi-subindex objects.
  /// @return Void on success. @c kNoMailbox when the device supports CoE and is in INIT or BOOT,
  ///         and then nothing is sent. @c kFailed when the enumeration itself fails: the slave
  ///         does not support SDO Info, or all retries timed out.
  std::expected<void, MailboxError> initializeParameters(bool readValues = false,
                                                         bool useCompleteAccess = true);

  /// @brief Reads the device's PDO mapping from its assignment and mapping objects.
  ///
  /// Walks the PDO assignment objects (@c 0x1C12 for outputs/RxPDO, @c 0x1C13 for
  /// inputs/TxPDO) and the mapping objects they reference (@c 0x16xx / @c 0x1Axx) via SDO
  /// upload, producing one @c PdoMappingEntry per mapped object with its bit offset and
  /// width within the slave's process-data window.
  ///
  /// A direction whose assignment object does not exist or assigns nothing yields an empty list
  /// for that direction (the device simply has no PDOs in it) and is not an error. A device with
  /// CoE in INIT or BOOT has no mailbox and exchanges nothing, so its mapping becomes empty, also
  /// with no error. Calling this again replaces the existing mapping.
  ///
  /// @return Void on success, or an error string if an assignment object or a mapping object it
  ///         references cannot be read (a mapping the caller must not exchange). The mapping of the
  ///         call before is then kept.
  std::expected<void, std::string> readFlatPdoMapping();

  /// @brief Returns the device's PDO mapping. Empty until @c readFlatPdoMapping() succeeds.
  const FlatPdoMapping& flatPdoMapping() const;

  /// @brief Reads the device's PDO mapping grouped by mapping object (@c 0x16xx / @c 0x1Axx).
  ///
  /// The grouped counterpart of @c readFlatPdoMapping: instead of one flat list per direction, each
  /// mapping object keeps its @c pdoIndex and its own entries (with derived @c bitOffset), so the
  /// result round-trips into @c writePdoMapping. Reads fresh; does not touch the cached
  /// @c flatPdoMapping().
  ///
  /// A device with CoE is read over SDO and must be in PREOP, SAFEOP, or OP (mailbox active). A
  /// device without CoE has a fixed mapping, which is read from its SII EEPROM in any AL state. The
  /// result's @c origin says which of the two it was.
  ///
  /// @return The grouped mapping, or why not: @c MailboxErrorKind::kNoMailbox for a device with CoE
  ///         in INIT or BOOT, or @c MailboxErrorKind::kFailed if an object or the SII cannot be
  ///         read.
  std::expected<PdoMapping, MailboxError> readPdoMapping();

  /// @brief Writes a new PDO mapping to the device via SDO, then reads it back to verify.
  ///
  /// Reconfigures both directions' sync-manager PDO assignment (@c 0x1C12 outputs / @c 0x1C13
  /// inputs) and the mapping objects (@c 0x16xx / @c 0x1Axx) they reference, following the CoE
  /// ordering rule (ETG.1000.6 §5.6.7.4.9): a sync manager's PDO assignment is cleared to zero
  /// (which makes its mapping objects writable), each mapping object's entry count is cleared, its
  /// entries are written as packed @c uint32 words (@c index<<16 | subindex<<8 | bitLength), the
  /// entry count is restored, and finally the assignment lists the mapping objects and its own
  /// count is written. A mapping object present in the previous configuration but absent from
  /// @p mapping is simply left unassigned — its contents are irrelevant once it is off the sync
  /// manager, so it needs no explicit clear.
  ///
  /// **Requires the device to be in PREOP.** The mapping and assignment objects are writable only
  /// in PREOP — INIT/BOOT have no CoE mailbox, and in SAFEOP/OP the sync managers are active and
  /// the slave aborts the write. The caller takes the device to PREOP through INIT, calls this,
  /// then transitions it back to SAFEOP/OP, at which point @c DeviceManager re-reads the mapping
  /// and rebuilds the whole-bus process image. A step down from SAFEOP or OP is not enough on an
  /// Integro whose firmware has synapticon/somanet_software#5823, which then aborts with
  /// 0x08000000.
  ///
  /// After writing, the mapping is read back (which also refreshes @c flatPdoMapping()) and
  /// compared against @p mapping, PDO by PDO and entry by entry; a mismatch, or a transient SDO
  /// failure mid-sequence, is retried up to a small fixed number of whole-mapping attempts before
  /// failing, because a single dropped mailbox frame would otherwise leave the object dictionary
  /// half-configured. The apply is idempotent, so a retry is safe. When every attempt fails,
  /// nothing restores the mapping that the device had before.
  ///
  /// @param mapping  The desired output (RxPDO) and input (TxPDO) mapping objects, in assignment
  ///                 order. An empty direction clears that sync manager's assignment.
  /// @return The mapping read back, which matches @p mapping and carries the @c bitOffset of each
  ///         entry, or why not (see @c PdoMappingError): the device has no CoE, there are too many
  ///         PDOs or entries, an index is not a PDO of its direction, the device is not in PREOP,
  ///         or an SDO write or the check of the read back fails after all retries.
  std::expected<PdoMapping, PdoMappingError> writePdoMapping(const PdoMapping& mapping);

  /// @brief Sets the parameter's value from its raw on-the-wire bytes (the bytes-domain setter).
  ///
  /// The bytes-in counterpart of @c value: decodes @p bytes with the parameter's declared data
  /// type, stores the result (marking it @c SyncState::Synced), and returns the decoded value — all
  /// under @c parametersMutex_ so the data-type lookup, decode, and store are one atomic step. @p
  /// bytes are the LSB-aligned little-endian encoding of the object's value; the source is
  /// irrelevant (a slice of the process image, an SDO upload, a test fixture).
  ///
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @param bytes     Raw LSB-aligned little-endian value bytes.
  /// @return The decoded value, or an error string if the parameter is unknown or decoding fails.
  std::expected<DeviceParameterValue, std::string> setValueFromBytes(
      uint16_t index, uint8_t subindex, std::span<const uint8_t> bytes);

  /// @brief Whether the object dictionary is enumerated (thread-safe; no bus access).
  ///
  /// The map itself is deliberately not exposed: handing out a reference to it would let a caller
  /// traverse it while @c initializeParameters replaces it wholesale under @c parametersMutex_.
  /// Callers that want the contents use @c parametersOrdered (a snapshot) or @c parameter (one
  /// entry), both of which copy under the lock.
  bool hasParameters() const;

  /// @brief Whether any @c initializeParameters call on this device failed since it was scanned
  ///        (thread-safe; no bus access).
  ///
  /// Set so the automatic read on reaching a mailbox-active state is attempted once rather than
  /// repeated on every later AL transition. A bus that cannot answer the enumeration does not
  /// answer it three times either, and paying for the discovery once is the difference between a
  /// slow bring-up and a very slow one. An explicit read through the API is unaffected — it calls
  /// @c initializeParameters directly and clears this on success.
  ///
  /// Served on the device's JSON so a client can offer that retry, since a device latched here
  /// otherwise presents as one with no parameters and no way to tell why.
  bool parametersUnavailable() const;

  /// @brief Returns all parameters sorted ascending by @c (index, subindex).
  ///
  /// Copies the map into a vector and sorts on the packed key. O(N log N) — call
  /// when you need stable iteration order (e.g. JSON serialisation, UI listings)
  /// rather than O(1) lookup.
  std::vector<DeviceParameter> parametersOrdered() const;

  /// @brief Looks up one parameter by @c (index, subindex) and returns a copy of it. O(1).
  ///
  /// A copy, taken under @c parametersMutex_, rather than a pointer into the map: @c
  /// initializeParameters replaces the whole map, so any pointer handed out here would be
  /// invalidated by a re-enumeration on another thread — and the readers that want an entry (the
  /// process-image and dump headers, a profile view's capability probe) run on their own worker
  /// threads. Copying an entry is a handful of scalars plus two short strings, and these are point
  /// lookups rather than sweeps; @c parametersOrdered covers the whole-map case in one lock.
  ///
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @return A copy of the parameter, or @c nullopt if the parameter is unknown.
  std::optional<DeviceParameter> parameter(uint16_t index, uint8_t subindex) const;

  /// @brief @c parameter() addressed by an @c ObjectAddress.
  template <typename T>
  std::optional<DeviceParameter> parameter(ObjectAddress<T> address) const {
    return parameter(address.index, address.subindex);
  }

  /// @brief Returns a copy of a parameter's last known value. No bus access.
  ///
  /// **The control-plane read, and the name says which one it is.** It serves every data type,
  /// including strings and byte arrays, and it takes @c parametersMutex_ — so the monitoring
  /// sampler may call it while the refresher and the control plane write. It returns what the last
  /// read or refresh stored; it never touches the bus itself.
  ///
  /// The real-time counterpart is @c value<T>(), which takes no lock and serves scalars only. The
  /// two deliberately do **not** share a name: they differed by one template argument until
  /// 2026-08-19, which made "did this call lock?" invisible at the call site.
  ///
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @return The cached value, or @c nullopt if the parameter is unknown.
  std::optional<DeviceParameterValue> parameterValue(uint16_t index, uint8_t subindex) const;

  /// @brief Returns a parameter's declared ETG.1020 data-type code, thread-safely (cache lock).
  ///
  /// The data type is immutable once @c initializeParameters populates the entry, but the
  /// map itself can be rebuilt off the caller's thread, so reading it under the lock is the safe
  /// way for an off-thread consumer (e.g. capturing a PDO decode spec) to obtain it.
  ///
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @return The data-type code, or @c nullopt if the parameter is unknown.
  std::optional<uint16_t> dataType(uint16_t index, uint8_t subindex) const;

  /// @brief Reads a parameter value, keeping the cached store in sync.
  ///
  /// Routing, in order:
  /// - When the device is exchanging (SAFEOP/OP) and process-image access was injected, the
  ///   live PDO value is taken from the process image (if the object is PDO-mapped and the bus is
  ///   healthy), decoded, stored (marking it @c SyncState::Synced) and returned — no bus I/O.
  /// - Otherwise, when @c mailboxActive(), uploads via SDO, decodes, stores and returns it.
  /// - Otherwise (no mailbox) returns the cached value without touching the bus.
  ///
  /// A failed upload or decode keeps the cached value and marks a @c Synced parameter
  /// @c SyncState::Stale, so the parameter list does not report the old value as fresh.
  ///
  /// The parameter must already exist in the map (populated by @c initializeParameters).
  ///
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @return The (possibly freshly read) value, or an error string if the parameter is
  ///         unknown or, when online, the SDO upload / decode fails.
  std::expected<DeviceParameterValue, std::string> readParameter(uint16_t index, uint8_t subindex);

  /// @brief Refreshes the cached value of every readable parameter, keeping the list intact.
  ///
  /// Re-reads each entry already in the map (it does not re-enumerate the object dictionary —
  /// use @c initializeParameters for that). PDO-mapped objects are read from the live process
  /// image when exchanging; everything else is read over the mailbox — as one CoE Complete Access
  /// upload per multi-subindex ARRAY/RECORD when @p useCompleteAccess is @c true (probed once, with
  /// per-object fallback), or one SDO upload per subindex otherwise. The objects are snapshotted
  /// under the lock first, then read with the lock released between objects (each transfer holds it
  /// for one round-trip), so a concurrent cached read of this device never waits for the whole —
  /// potentially multi-second — sweep.
  ///
  /// Write-only objects are skipped (an SDO upload of one would abort). Best-effort, like
  /// @c initializeParameters(readValues=true): an entry that fails to read keeps its cached value
  /// and is logged, and the call still succeeds so one bad object never blocks the rest.
  ///
  /// @param useCompleteAccess  When @c true, use CoE Complete Access for multi-subindex objects
  ///                           read over the mailbox.
  /// @return Void on success, also when the device has no parameters and nothing is read.
  ///         @c kNoMailbox when the device supports CoE and is in INIT or BOOT, and then nothing
  ///         is read.
  std::expected<void, MailboxError> readAllParameterValues(bool useCompleteAccess = true);

  /// @brief Reads every readable sub-entry of one object and returns the decoded values.
  ///
  /// The grouped analogue of @c readParameter, for the multi-subindex ARRAY/RECORD objects a
  /// profile view reads as one unit (software position limit, gear ratio, restore parameters,
  /// ...). When the object is Complete-Access-decodable, it is fetched with a single CoE Complete
  /// Access upload instead of one mailbox round-trip per subindex — support is probed on the
  /// first grouped read and remembered for the device's lifetime (the EEPROM capability hint is
  /// not consulted; see @c CompleteAccessSupport). Any CA fallthrough — unsupported slave,
  /// ineligible layout, single-subindex object, @p useCompleteAccess off — reads
  /// subindex-by-subindex via @c readParameter. Like @c readAllParameterValues, a CA upload is
  /// skipped while any sub-entry is served by the live process image, so the per-subindex path can
  /// read it from the image instead of the mailbox.
  ///
  /// Unlike the best-effort bulk sweep, this is all-or-nothing: the first sub-entry that cannot
  /// be read fails the whole call.
  ///
  /// @param index              CoE object index.
  /// @param useCompleteAccess  When @c true, attempt Complete Access for eligible objects.
  /// @return The decoded values per readable subindex, or an error string if the object is
  ///         unknown (or has no readable sub-entries) or a read fails.
  std::expected<ObjectValues, std::string> readObject(uint16_t index,
                                                      bool useCompleteAccess = true);

  /// @brief Writes a parameter value, always updating the cache first.
  ///
  /// @p value is converted to the parameter's declared data type. Then, in order:
  /// - exchanging (SAFEOP/OP) with process-image access injected and the object output-mapped:
  ///   the value is stored in the cell, which the RT loop sends on the next cycle, marked
  ///   @c SyncState::Synced, and the call returns. No SDO download.
  /// - no mailbox: the value is stored in the cell and marked @c SyncState::Pending, and the call
  ///   succeeds. Nothing sends it later.
  /// - otherwise: the value is downloaded by SDO, and stored in the cell only when the download
  ///   succeeds, marked @c SyncState::Synced. On a failed download the cell keeps its value, is
  ///   marked as @c DeviceParameter::markStale says, and the error is returned.
  ///
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @param value     Value to set; coerced to the parameter's type.
  /// @return Void on success (including the offline cache-only case), or an error string
  ///         if the parameter is unknown, @p value cannot be coerced, or an online
  ///         download fails.
  std::expected<void, std::string> writeParameter(uint16_t index, uint8_t subindex,
                                                  const DeviceParameterValue& newValue);

  /// @brief Typed convenience wrapper for @c writeParameter.
  ///
  /// Lets callers pass a bare value without constructing a @c DeviceParameterValue —
  /// e.g. @c device.writeValue(0x2030, 1, 123). @p newValue is coerced into the
  /// parameter's declared type, so the literal's own type need not match the object's
  /// width. Online / offline behaviour is exactly that of @c writeParameter.
  ///
  /// @tparam T        Any type a @c DeviceParameterValue can hold (integers, floats,
  ///                  @c std::string, @c std::vector<uint8_t>).
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @param newValue  Value to write; coerced to the parameter's type.
  /// @return Void on success (including the offline cache-only case), or an error string.
  template <typename T>
  std::expected<void, std::string> writeValue(uint16_t index, uint8_t subindex, T newValue) {
    return writeParameter(index, subindex, DeviceParameterValue{newValue});
  }

  /// @brief Typed convenience wrapper for @c readParameter.
  ///
  /// Refreshes the value from the device when online (otherwise serves the cache) and
  /// returns it as @p T — e.g. @c device.readValue<int32_t>(0x6064, 0). An integer @p T takes
  /// any integer object whose value fits in it, as @c valueAs says; every other type is exact. Use
  /// @c parameter(index, subindex)->numeric() when you only need a number.
  ///
  /// @tparam T        The expected variant alternative, or an integer type.
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @return The value as @p T, or an error string if the parameter is unknown, the read
  ///         fails, or the stored value cannot be returned as a @p T.
  template <typename T>
  std::expected<T, std::string> readValue(uint16_t index, uint8_t subindex) {
    auto v = readParameter(index, subindex);
    if (!v) {
      return std::unexpected(v.error());
    }
    if (auto value = valueAs<T>(*v)) {
      return *value;
    }
    return std::unexpected(
        std::format("parameter 0x{:04X}:{:02X} holds a different type", index, subindex));
  }

  /// @brief @c readValue<T>() addressed by an @c ObjectAddress. Blocking; off the RT thread only.
  ///
  /// Unlike @c value(), this serves every type an object can have — including the strings and byte
  /// arrays a cycle cannot read — because it goes through the variant rather than the scalar cell.
  template <typename T>
  std::expected<T, std::string> readValue(ObjectAddress<T> address) {
    return readValue<T>(address.index, address.subindex);
  }

  /// @brief @c writeValue<T>() addressed by an @c ObjectAddress. Blocking; off the RT thread only.
  template <typename T>
  std::expected<void, std::string> writeValue(ObjectAddress<T> address, T newValue) {
    return writeValue<T>(address.index, address.subindex, std::move(newValue));
  }

  /// @brief Read-once typed accessor for objects the caller knows are immutable.
  ///
  /// Serves the cached value as soon as it is @c SyncState::Synced (populated by a prior read, a
  /// write, or @c initializeParameters' value pass) and only touches the bus on the first access
  /// of a never-read object, delegating that one read to @c readValue. Use this — not
  /// @c readValue — for object-dictionary entries that do not change while the @c Device exists
  /// (device type 0x1000, identity, manufacturer name/version, ...): @c readValue re-issues an SDO
  /// on every call when online, which is wasted work for a constant object. There is no reliable
  /// object-dictionary flag for "constant" (0x1000 and the error register 0x1001 share the same
  /// read-only, non-mappable access bits), so the caller asserts immutability by choosing this.
  ///
  /// @warning Only *this* accessor caches. For objects that change (statusword, actual values,
  ///          error/status objects) call @c readValue, which re-reads live on every call — using
  ///          @c readCachedValue would keep returning the first reading. This is a per-call method
  ///          choice, not a state on the object: @c readValue stays live even after a prior
  ///          @c readCachedValue marked the entry @c Synced.
  ///
  /// @tparam T        The expected variant alternative.
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @return The value as @p T, or an error string if the parameter is unknown, the (first) read
  ///         fails, or the stored value is not a @p T.
  template <typename T>
  std::expected<T, std::string> readCachedValue(uint16_t index, uint8_t subindex) {
    {
      std::lock_guard<std::mutex> lock(*parametersMutex_);
      if (const DeviceParameter* p = findParameter(index, subindex);
          p && p->syncState == SyncState::Synced) {
        return p->getValue<T>();
      }
    }
    return readValue<T>(index, subindex);  // never read: fetch once — readValue marks it Synced.
  }

  /// @brief @c readCachedValue<T>() addressed by an @c ObjectAddress, which gives the type.
  template <typename T>
  std::expected<T, std::string> readCachedValue(ObjectAddress<T> address) {
    return readCachedValue<T>(address.index, address.subindex);
  }

  /// @brief Parameter lookup by @c (index, subindex). O(1); @c nullptr if absent. Takes no lock.
  ///
  /// The pointer form, for a caller that works with an entry rather than a copy of it — a cyclic
  /// task resolves its signals this way each cycle. @c parameter is the copying counterpart for a
  /// one-off read.
  ///
  /// **Lifetime.** The returned pointer is invalidated by @c initializeParameters, which replaces
  /// the whole map, and by @c DeviceManager::scan / @c reset, which destroy the @c Device. Never
  /// carry one across cycles or across a release of @c parametersMutex_: re-resolve where you use
  /// it. A cyclic task does its lookups inside the cycle @c GameLoop entered, which is what
  /// keeps the device (and therefore its map) alive for the body of the cycle.
  ///
  /// **Locking.** A control-plane caller must hold @c parametersMutex_ for the lookup *and* for any
  /// access to @c value / @c syncState, which the refresher and the control plane both write.
  DeviceParameter* findParameter(uint16_t index, uint8_t subindex);

  /// @brief Const overload of @c findParameter. Same contract.
  const DeviceParameter* findParameter(uint16_t index, uint8_t subindex) const;

  /// @brief @c findParameter() addressed by an @c ObjectAddress. Same contract.
  template <typename T>
  DeviceParameter* findParameter(ObjectAddress<T> address) {
    return findParameter(address.index, address.subindex);
  }

  /// @brief Const overload of the addressed @c findParameter. Same contract.
  template <typename T>
  const DeviceParameter* findParameter(ObjectAddress<T> address) const {
    return findParameter(address.index, address.subindex);
  }

  /// @brief Reads a scalar parameter's current value as @p T. Lock-free, non-allocating.
  ///
  /// **The cyclic-task read.** One hash lookup and one relaxed atomic load — no lock, no
  /// allocation, no bus access, and nothing in the call that distinguishes a PDO-mapped object from
  /// one polled over SDO in the background. Whether a value is in the process image is a
  /// commissioning decision, and it must not change how the control program is written.
  ///
  /// @c nullopt means the parameter is unknown to this device, is not a scalar (a string or byte
  /// array), or does not hold a @p T — never "the value happens to be zero", and never "the device
  /// is offline". A parameter whose device stopped exchanging keeps reporting its last known
  /// value: swapping a real number for nothing is how a control loop ends up acting on a fallback
  /// it never asked for. Use @c exchangesProcessData() and @c parameter()'s @c syncState to decide
  /// otherwise.
  ///
  /// Distinct from the untyped @c value(index, subindex), which takes @c parametersMutex_ and
  /// returns a variant: that one serves every type and is for the control plane, this one serves
  /// scalars without a lock and is for a cycle.
  ///
  /// @warning Call it from a cyclic task's @c execute, or from a control-plane caller holding
  ///          @c parametersMutex_. The lookup walks a map that @c initializeParameters replaces,
  ///          and the @c Device belongs to a set that @c scan / @c reset retire; the cycle @c
  ///          GameLoop entered is what holds both still for the body of a cycle.
  ///
  /// @tparam T        The arithmetic type the parameter's data type maps to.
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @return The value, or @c nullopt (see above).
  template <typename T>
  std::optional<T> value(uint16_t index, uint8_t subindex) const {
    const DeviceParameter* p = findParameter(index, subindex);
    if (p == nullptr) {
      return std::nullopt;
    }
    return p->scalar<T>();
  }

  /// @brief Sets a scalar parameter's value as @p T. Lock-free, non-allocating.
  ///
  /// **The cyclic-task write, and the mirror of @c value<T>().** It stores into the parameter's
  /// cell and returns; it never touches the wire itself. For an object in the output image that is
  /// all that is needed — the RT loop composes the wire image from these cells, so the value goes
  /// out on the next cycle — and the next @c value<T>() of the same object returns what was set,
  /// not the last frame's reading.
  ///
  /// @warning **An object that is not output-mapped is stored and never transmitted.** Deciding
  ///          otherwise would mean scanning the process image on every call, which is what this
  ///          accessor exists to avoid. Use @c writeParameter off the RT thread to reach such an
  ///          object over SDO.
  ///
  /// @c false means the parameter is unknown to this device, is not a scalar, or does not hold a
  /// @p T. Nothing is coerced: unlike @c writeParameter, which accepts any number and casts it into
  /// the declared width, @p T must already be the parameter's type — an RT path has no room for the
  /// variant machinery that coercion needs.
  ///
  /// @warning Call it from a cyclic task's @c execute, for the reason @c value<T>() gives.
  ///
  /// @tparam T        The arithmetic type the parameter's data type maps to.
  /// @param index     CoE object index.
  /// @param subindex  CoE object subindex.
  /// @param newValue  Value to store.
  /// @return @c true if the cell was written.
  template <typename T>
  bool setValue(uint16_t index, uint8_t subindex, T newValue) {
    static_assert(std::is_arithmetic_v<T>, "the cell holds arithmetic types only");
    static_assert(sizeof(T) <= sizeof(uint64_t), "the cell holds at most eight bytes");
    const DeviceParameter* p = findParameter(index, subindex);
    if (p == nullptr || !std::holds_alternative<T>(defaultValueForDataType(p->dataType))) {
      return false;
    }
    uint64_t bits = 0;
    std::memcpy(&bits, &newValue, sizeof(T));
    p->storeBits(bits);
    return true;
  }

  /// @brief @c value<T>() addressed by an @c ObjectAddress. Lock-free, non-allocating.
  ///
  /// The form generated dictionaries are written for: the type comes from the address, so it cannot
  /// disagree with the object it names.
  template <typename T>
  std::optional<T> value(ObjectAddress<T> address) const {
    return value<T>(address.index, address.subindex);
  }

  /// @brief @c setValue<T>() addressed by an @c ObjectAddress. Lock-free, non-allocating.
  template <typename T>
  bool setValue(ObjectAddress<T> address, T newValue) {
    return setValue<T>(address.index, address.subindex, newValue);
  }

 private:
  /// @brief Publishes a freshly built parameter map, pausing the RT cycle across the swap.
  ///
  /// Every entry of @p built either **reuses the cell that already holds that object's value** —
  /// when the object is known and its data type and bit length are unchanged — or gets a new cell
  /// appended to the arena. No cell is ever destroyed, so a @c DeviceParameter* obtained before
  /// this call stays valid after it, and a value written before the dictionary was enumerated
  /// survives the enumeration.
  ///
  /// A reused cell adopts @p built's value only when the enumeration actually read one
  /// (@c syncState other than @c Unknown). A definitions-only pass therefore leaves the live value
  /// alone instead of zeroing it.
  ///
  /// The map itself is still replaced, and a cyclic task resolves parameters by lookup, so the swap
  /// happens with the RT cycle paused.
  ///
  /// The one place the map is published, so the pause cannot be taken on one path and forgotten on
  /// another. See the definition for why the swap needs it and the enumeration does not.
  void publishParameters(std::unordered_map<uint32_t, DeviceParameter>&& built);

  /// @brief Fills in live values on @p defs (the value-read pass of @c initializeParameters).
  ///
  /// Reads each object over CoE and stores the decoded value on its entries. When
  /// @p useCompleteAccess is @c true, multi-subindex ARRAY/RECORD objects are read with a single
  /// Complete Access upload (support probed once, per-object fallback); everything else — and any
  /// object that is not CA-decodable or whose CA read fails — is read one subindex at a time. Runs
  /// off the lock and mutates @p defs in place; the caller publishes the built map under
  /// @c parametersMutex_. A per-entry failure is logged and marks the entry @c SyncState::Stale,
  /// which @c publishParameters turns into @c Stale on a cell that has a value and @c Unknown on a
  /// new one.
  void readUnpublishedValues(std::vector<DeviceParameter>& defs, bool useCompleteAccess);

  /// @brief Marks a parameter after a failed read or write (see
  /// @c DeviceParameter::markStale).
  ///
  /// Takes @c parametersMutex_. Does nothing when the object is gone or its data type is no longer
  /// @p declaredType, because the map was replaced during the transfer.
  void markTransferFailed(uint16_t index, uint8_t subindex, uint16_t declaredType);

  /// @brief Reports what a read of a subindex above its object's stated count did, and returns
  ///        whether the rest of that object is still worth asking for.
  ///
  /// The learning step behind @c DeclaredSubindexReads. @p ok is whether the read produced a value.
  /// A success marks the device as serving these and keeps every later one; a failure marks it as
  /// refusing, and every later object stops at its count rather than paying the timeout again.
  ///
  /// @param ok Whether the read succeeded.
  /// @return @c true while above-count reads are still worth issuing on this device.
  bool recordDeclaredSubindexRead(bool ok);

  /// @brief Whether a subindex above its object's stated count is worth reading on this device.
  ///
  /// @c true unless this device has already refused one. See @c DeclaredSubindexReads.
  bool declaredSubindexReadsWorthTrying() const;

  /// @brief Reads one multi-subindex object into the parameter map with a single Complete Access
  ///        upload, taking @c parametersMutex_ itself and releasing it across the transfer.
  ///
  /// Shared by @c readAllParameterValues (bulk refresh) and @c readObject (grouped point read),
  /// which previously held the lock across the upload each in their own copy of this logic. Three
  /// phases: decide under the lock (CA enabled, entries present and eligible, no subindex better
  /// served by the live process image), upload with the lock released, then re-find the entries and
  /// decode under the lock again. The re-find is what makes releasing safe — a concurrent
  /// @c initializeParameters replaces the whole map, so a @c DeviceParameter* must never be carried
  /// across the bus call.
  ///
  /// @param index             CoE object index.
  /// @param subindices        The object's readable subindices, ascending and contiguous from 0.
  /// @param useCompleteAccess Whether CA is permitted at all (the config knob).
  /// @return @c true if the object was filled; @c false means the caller falls back to per-subindex
  ///         reads (CA unsupported/ineligible, PDO-served, the upload failed, or the object
  ///         dictionary was re-enumerated mid-transfer).
  bool readObjectComplete(uint16_t index, std::span<const uint8_t> subindices,
                          bool useCompleteAccess);

  /// @brief Reads one PDO direction grouped by mapping object: the assignment object and each
  ///        mapping object it references, with every entry's @c bitOffset derived from the running
  ///        offset across the direction. The shared reader behind @c readPdoMapping and (flattened)
  ///        @c readFlatPdoMapping.
  ///
  /// @param assignmentIndex  @c 0x1C12 (outputs/RxPDO) or @c 0x1C13 (inputs/TxPDO).
  /// @return The mapping objects in assignment order (empty if the direction assigns nothing), or
  ///         the error of the read that failed.
  std::expected<std::vector<PdoMappingObject>, MailboxError> readPdoAssignment(
      uint16_t assignmentIndex);

  /// @brief Builds the PDO mapping from the slave's SII EEPROM — the source for slaves with no CoE
  ///        mailbox (couplers / simple I/O terminals), whose mapping is fixed in EEPROM.
  ///
  /// Reads the raw SII (@c readSii), decodes it (@c mm::comm::parseSii), and converts the default
  /// PDO categories: RxPDOs (category 51, master→slave) → outputs, TxPDOs (category 50,
  /// slave→master) → inputs. The direction split is by category, never by Sync-Manager index — a
  /// mailbox-less slave's process-data SM is SM0, so an SM2/SM3 assumption would misclassify it.
  /// Each entry's @c bitOffset is derived from the running per-direction offset, exactly as
  /// @c readPdoAssignment does for the CoE path. Used by @c readPdoMapping when @c supportsCoe() is
  /// @c false.
  std::expected<PdoMapping, std::string> readSiiPdoMapping();

  /// @brief Builds parameter definitions from the slave's SII EEPROM — the object-dictionary
  ///        fallback for slaves with no CoE mailbox (couplers / simple I/O terminals).
  ///
  /// A mailbox-less slave cannot be enumerated over SDO-Info, so its only objects are the
  /// process-data entries in its SII PDO categories. One @c DeviceParameter per SII PDO entry:
  /// index/subindex/data type/bit length from the entry, name resolved from the SII STRINGS table,
  /// object code VAR, and access marked read-write for RxPDO outputs / read-only for TxPDO inputs.
  /// Each carries @c ParameterOrigin::Sii. Padding entries (index 0) are skipped. No values are
  /// read (there is no SDO to read them from — the value lives only in the process image). Used by
  /// @c initializeParameters when @c supportsCoe() is @c false.
  std::expected<std::vector<DeviceParameter>, std::string> buildSiiParameterDefinitions();

  uint16_t slavePosition_;
  mm::comm::FieldbusDriver& driver_;
  // Live process-data runtime, or nullptr for SDO-only operation. Injected by DeviceManager so
  // read/writeParameter can prefer PDO over SDO while exchanging. Non-owning; the owner
  // (DeviceManager) outlives every Device it created. A raw pointer keeps Device
  // move-constructible.
  ProcessData* processData_ = nullptr;
  // On-disk parameter-definition cache, or nullptr to always enumerate live. Non-owning; owned by
  // DeviceManager, which outlives every Device. Consulted only by initializeParameters.
  const ParameterCache* parameterCache_ = nullptr;
  // The ESI cache, or nullptr. Non-owning, like parameterCache_. Consulted only by
  // initializeParameters.
  const EsiCache* esiCache_ = nullptr;
  std::string name_;
  uint32_t vendorId_;
  uint32_t productCode_;
  uint32_t revisionNumber_;
  uint32_t serialNumber_;
  // EEPROM mailbox-protocol bits, copied at construction. Immutable like the identity fields above,
  // and cached for the same reason the constructor explains: reading it from the driver on demand
  // would take the control-plane mutex and so block behind whatever bus operation holds it.
  uint16_t mailboxProtocols_ = 0;
  // Transport capabilities, copied at construction for the reason given above.
  bool supportsEsc_ = true;
  bool supportsLocate_ = false;
  std::optional<uint8_t> escType_;
  bool mailboxWriteOnce_ = false;
  // Guards parameters_ (and caSupport_) against the off-RT monitoring threads (the refresher
  // refreshes cached values, the sampler reads them) racing the control-plane thread.
  //
  // **Never held across bus I/O.** Every method that reads or writes the bus — readParameter,
  // writeParameter, readObjectComplete, readAllParameterValues, initializeParameters — takes it,
  // decides what to transfer, releases it for the transfer, and re-takes it to commit. That is not
  // a micro-optimisation: a mailbox transfer queues behind the driver's control-plane mutex, which
  // an FoE file transfer holds for its whole multi-second duration, so a lock held across "one
  // mailbox round-trip" is in fact held for as long as any unrelated bus traffic takes. With a
  // background parameter refresh and a user on the FoE page — the ordinary configuration, not a
  // rare one — that stalled every cached read of the device.
  //
  // The rule this imposes on callers: a DeviceParameter* must never be carried across the release,
  // because initializeParameters replaces the whole map. Re-find after the transfer, and treat a
  // miss (or a changed dataType) as "re-enumerated mid-transfer" rather than assuming it cannot
  // happen.
  //
  // Held by unique_ptr because std::mutex is neither movable nor copyable, and Device is moved
  // into DeviceManager's std::vector<Device> (which relocates on growth). The indirection keeps
  // Device move-constructible (the pointer moves); a Device is never copied, only moved.
  std::unique_ptr<std::mutex> parametersMutex_;

  /// @brief The object-dictionary enumeration itself; @c initializeParameters wraps it to record
  ///        whether it succeeded.
  std::expected<void, std::string> readParameterDefinitions(bool readValues,
                                                            bool useCompleteAccess);

  /// Whether any initializeParameters call failed for this device. Guarded by parametersMutex_,
  /// which is also what guards the map the flag describes: the automatic read runs under
  /// DeviceManager's busOperationMutex_ and an explicit one holds no lock at all, so an AL
  /// transition and POST .../parameters/init can reach this at the same time.
  bool parametersUnavailable_ = false;
  // The cells themselves, and they are never destroyed while this Device lives. A re-enumeration
  // rebuilds the *map* above, reuses every cell whose declaration is unchanged, and appends a cell
  // for anything new; it never erases one. So a DeviceParameter* held by a published process image
  // stays valid across a re-enumeration — which is the point, because buildProcessImage resolves
  // that pointer once and the RT decode dereferences it every cycle without re-checking anything.
  // A cyclic task's own lookups are valid for the body of one cycle, not across cycles: the Device
  // dies with its DeviceSet once the last holder releases it.
  //
  // A deque because the standard says an insertion at either end invalidates iterators but leaves
  // *references* to existing elements valid ([deque.modifiers]) — and pointers into it are exactly
  // what everything above holds. It allocates in blocks, so a cell costs no allocation of its own.
  //
  // std::vector is not an option and reserve() does not rescue it: the count is unknown until the
  // dictionary is read, a later enumeration can add objects a firmware update introduced, and the
  // one growth past capacity would dangle every pointer at once, silently and far from the cause.
  // std::list and vector<unique_ptr<DeviceParameter>> are address-stable too, at one allocation per
  // cell and an extra indirection, for nothing gained: nothing indexes this container, and no code
  // on the RT path iterates it (the decode walks the image's entries instead).
  //
  // Behind a unique_ptr so that moving a Device — DeviceManager builds its vector<Device> by
  // emplacing — never moves the deque object itself, and the question of whether a moved deque
  // preserves element addresses never has to be asked.
  std::unique_ptr<std::deque<DeviceParameter>> cells_;
  // (index, subindex) -> the cell that holds that object's value. Replaced wholesale by
  // publishParameters; the cells it points at outlive every replacement.
  std::unordered_map<uint32_t, DeviceParameter*> parameters_;
  // Maps kept alive because the RT cycle did not drain before they were replaced. A cyclic task may
  // still be walking one, and freeing it then is a use-after-free. They are only ever added
  // to, which is bounded by how many times a drain fails — an emergency that is logged each time.
  std::vector<std::unordered_map<uint32_t, DeviceParameter*>> retiredMaps_;
  FlatPdoMapping flatPdoMapping_;
  // Discovered Complete Access support (the probe outcome), shared by every grouped read for the
  // device's lifetime. Read and written only under parametersMutex_.
  CompleteAccessSupport caSupport_ = CompleteAccessSupport::kUnknown;
  // Whether this device serves a subindex above its object's stated count -- see
  // DeclaredSubindexReads. Learned by the read sweeps and kept for the device's lifetime. Read and
  // written only under parametersMutex_.
  DeclaredSubindexReads declaredSubindexReads_ = DeclaredSubindexReads::kUnknown;
};

/// @brief Serialises a Device to JSON.
///
/// Produces an object with keys `slavePosition`, `name`, `productName`, `vendorId`,
/// `productCode`, `revisionNumber`, `serialNumber`, and `isCia402`.  Participates in
/// nlohmann ADL so that `nlohmann::json(device)` and `std::vector<Device>`
/// conversions work automatically.
///
/// @param j  Output JSON value.
/// @param d  Device to serialise.
void to_json(nlohmann::json& j, const Device& d);

/// @brief Reconciles a device's Configured Module Ident List with its Detected list.
///
/// Walks the EtherCAT Modular Device Profile objects (ETG.5001): for every populated
/// slot in the Detected Module Ident List (@c 0xF050) it writes the detected ident into
/// the matching subindex of the Configured Module Ident List (@c 0xF030). A drive whose
/// configured and detected lists disagree reports a module mismatch and refuses to leave
/// PREOP; copying detected into configured clears it.
///
/// The device must be in PREOP or higher (SDO mailbox active) — @c 0xF030 is writable
/// in PREOP. Vendor-neutral: keyed only on the standard MDP objects, never on vendor ID.
/// Best-effort and idempotent: a device that does not implement @c 0xF050 (i.e. is not
/// modular) is treated as success with zero slots written, and slots whose configured
/// entry already matches the detected one are left untouched.
///
/// @param device  Target device; must have mailbox communication active (PREOP+).
/// @return The number of configured-list subindices written, or an error string naming
///         the slot(s) whose write to @c 0xF030 failed.
std::expected<int, std::string> reconcileDetectedModules(Device& device);

}  // namespace mm::node
