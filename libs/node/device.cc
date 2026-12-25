#include "node/device.h"

#include <spdlog/spdlog.h>

#include <algorithm>
#include <format>
#include <map>
#include <mutex>
#include <nlohmann/json.hpp>
#include <span>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include "comm/sii.h"
#include "core/util.h"
#include "node/cia402.h"
#include "node/cia402_drive_objects.h"
#include "node/device_parameter.h"
#include "node/esi_cache.h"
#include "node/firmware_version.h"
#include "node/parameter_cache.h"
#include "node/process_data.h"
#include "node/process_image.h"
#include "node/profile_device_objects.h"
#include "node/synapticon.h"

namespace mm::node {

Device::Device(uint16_t slavePosition, mm::comm::FieldbusDriver& driver, ProcessData* processData,
               const ParameterCache* parameterCache, const EsiCache* esiCache)
    : slavePosition_(slavePosition),
      driver_(driver),
      processData_(processData),
      parameterCache_(parameterCache),
      esiCache_(esiCache),
      parametersMutex_(std::make_unique<std::mutex>()),
      cells_(std::make_unique<std::deque<DeviceParameter>>()) {
  auto info = driver_.slaveInfo(slavePosition);
  name_ = std::move(info.name);
  vendorId_ = info.vendorId;
  productCode_ = info.productCode;
  revisionNumber_ = info.revisionNumber;
  serialNumber_ = info.serialNumber;
  escType_ = info.escType;
  mailboxWriteOnce_ = info.mailboxWriteOnce;
  // Snapshotted here with the rest of the immutable SII identity, and for a sharper reason than
  // symmetry: FieldbusDriver::mailboxProtocols takes the driver's control-plane mutex even though
  // the value it returns is a cached EEPROM field, so asking for it mid-operation blocks for as
  // long as whatever holds that mutex — a multi-second FoE transfer, an object-dictionary
  // enumeration. That is a real cost rather than a theoretical one: supportsCoe() is a
  // procedure-applicability predicate, so the progress poll of a running firmware installation used
  // to serialise behind the very transfer it was reporting on, and the UI sat frozen on whichever
  // step was running when the first binary started moving. Reading it once at construction — under
  // the scan that created this device, when nothing else can hold the bus — makes the accessor
  // honour its documented "no bus I/O" contract for the whole lifetime of the device.
  mailboxProtocols_ = driver_.mailboxProtocols(slavePosition);
  supportsEsc_ = driver_.supportsEsc();
  supportsLocate_ = driver_.supportsLocate();
}

uint16_t Device::slavePosition() const { return slavePosition_; }
const std::string& Device::name() const { return name_; }
std::string Device::productName() const {
  if (vendorId_ == kSynapticonVendorId) {
    if (const std::string_view resolved = somanetProductName(productCode_); !resolved.empty()) {
      return std::string(resolved);
    }
  }
  return name_;
}
uint32_t Device::vendorId() const { return vendorId_; }
uint32_t Device::productCode() const { return productCode_; }
uint32_t Device::revisionNumber() const { return revisionNumber_; }
uint32_t Device::serialNumber() const { return serialNumber_; }
std::optional<uint8_t> Device::escType() const { return escType_; }
bool Device::mailboxWriteOnce() const { return mailboxWriteOnce_; }

bool Device::isCia402() const {
  // Same offline-safe discriminator as createCia402Drive: a CiA402 drive exposes both the
  // controlword and statusword in its object dictionary. Presence in the enumerated parameter
  // map is enough — no bus I/O. Both lookups under one lock: this is reached from to_json on an
  // HTTP worker while another worker may be re-enumerating the dictionary.
  std::lock_guard<std::mutex> lock(*parametersMutex_);
  return findParameter(cia402::objects::kControlword) != nullptr &&
         findParameter(cia402::objects::kStatusword) != nullptr;
}

bool Device::mailboxActive() const {
  using mm::comm::AlState;
  const uint16_t status = driver_.slaveState(slavePosition_);
  const AlState state = mm::comm::alState(status);
  // Mailbox (CoE/SDO) communication is available in PREOP and above, per the EtherCAT state
  // machine — independent of the AL error indicator: a device in SAFEOP+error still answers
  // mailbox requests; the error is surfaced separately via the AL status. INIT has no mailbox,
  // and BOOT's mailbox is FoE-only, so neither counts here.
  return state == AlState::PreOp || state == AlState::SafeOp || state == AlState::Op;
}

bool Device::supportsCoe() const {
  return (mailboxProtocols_ & mm::comm::MailboxConfig::kProtocolCoe) != 0;
}

bool Device::supportsEsc() const { return supportsEsc_; }

bool Device::supportsLocate() const { return supportsLocate_; }

std::expected<void, std::string> Device::locate(bool on) const {
  return driver_.locate(slavePosition_, on);
}

std::expected<mm::comm::FieldbusDriver::FirmwareActivation, std::string> Device::activateFirmware(
    std::chrono::steady_clock::duration timeout) const {
  return driver_.activateFirmware(slavePosition_, timeout);
}

bool Device::exchangesProcessData() const {
  return mm::comm::exchangesProcessData(driver_.slaveState(slavePosition_));
}

bool Device::isOutputMapped(uint16_t index, uint8_t subindex) const {
  return processData_ && exchangesProcessData() &&
         processData_->isOutputMapped(slavePosition_, index, subindex);
}

mm::comm::AlState Device::alState() const {
  return mm::comm::alState(driver_.slaveState(slavePosition_));
}

std::expected<std::vector<uint8_t>, MailboxError> Device::readSdo(uint16_t index,
                                                                  uint8_t subindex) const {
  // Without a mailbox the device answers no upload. In INIT the request waits for the mailbox
  // timeout, and in BOOT it goes to the bootloader, so it is refused before the bus.
  if (!mailboxActive()) {
    return std::unexpected(MailboxError{
        MailboxErrorKind::kNoMailbox,
        std::format("device {} is in {} and has no mailbox, so 0x{:04X}:{:02X} cannot be read; "
                    "bring it to PREOP first",
                    slavePosition_, mm::comm::toString(alState()), index, subindex)});
  }
  auto bytes = driver_.readSdo(slavePosition_, index, subindex);
  if (!bytes) {
    return std::unexpected(MailboxError{MailboxErrorKind::kFailed, std::move(bytes.error())});
  }
  return std::move(*bytes);
}

std::expected<void, MailboxError> Device::writeSdo(uint16_t index, uint8_t subindex,
                                                   std::span<const uint8_t> data) {
  if (!mailboxActive()) {
    return std::unexpected(MailboxError{
        MailboxErrorKind::kNoMailbox,
        std::format("device {} is in {} and has no mailbox, so 0x{:04X}:{:02X} cannot be written; "
                    "bring it to PREOP first",
                    slavePosition_, mm::comm::toString(alState()), index, subindex)});
  }
  if (auto written = driver_.writeSdo(slavePosition_, index, subindex, data); !written) {
    return std::unexpected(MailboxError{MailboxErrorKind::kFailed, std::move(written.error())});
  }
  // The object changed on the device and its cell did not take the bytes, so a synced value no
  // longer matches. writeParameter sets the cell to the confirmed value after this call.
  {
    const std::lock_guard<std::mutex> lock(*parametersMutex_);
    if (DeviceParameter* p = findParameter(index, subindex)) {
      p->markStale();
    }
  }
  return {};
}

std::expected<std::vector<uint8_t>, mm::comm::FoeError> Device::readFile(
    const std::string& filename, std::chrono::milliseconds timeout) const {
  return driver_.readFile(slavePosition_, filename, timeout);
}

std::expected<void, mm::comm::FoeError> Device::writeFile(const std::string& filename,
                                                          std::span<const uint8_t> data) const {
  return driver_.writeFile(slavePosition_, filename, data);
}

std::expected<void, std::string> Device::readRegister(uint16_t address,
                                                      std::span<uint8_t> data) const {
  return driver_.readRegister(slavePosition_, address, data);
}

std::expected<void, std::string> Device::writeRegister(uint16_t address,
                                                       std::span<const uint8_t> data) const {
  return driver_.writeRegister(slavePosition_, address, data);
}

std::expected<std::vector<uint8_t>, std::string> Device::readSii() const {
  return driver_.readSii(slavePosition_);
}

std::expected<void, std::string> Device::writeSii(std::span<const uint8_t> data) const {
  return driver_.writeSii(slavePosition_, data);
}

std::expected<void, MailboxError> Device::initializeParameters(bool readValues,
                                                               bool useCompleteAccess) {
  // Refused before the record below, so that a refusal does not count as a failed read. A failed
  // read stops the automatic read on the way up to PREOP.
  if (supportsCoe() && !mailboxActive()) {
    return std::unexpected(MailboxError{
        MailboxErrorKind::kNoMailbox,
        std::format("device {} is in {} and has no mailbox, so its object dictionary cannot be "
                    "read; bring it to PREOP first",
                    slavePosition_, mm::comm::toString(alState()))});
  }
  // One place to record the outcome, so every early return inside the enumeration is covered.
  // Taken after the enumeration rather than around it: readParameterDefinitions takes
  // parametersMutex_ itself, and it is not recursive.
  auto result = readParameterDefinitions(readValues, useCompleteAccess);
  {
    std::lock_guard<std::mutex> lock(*parametersMutex_);
    parametersUnavailable_ = !result.has_value();
  }
  if (!result) {
    return std::unexpected(MailboxError{MailboxErrorKind::kFailed, std::move(result.error())});
  }
  return {};
}

std::expected<void, std::string> Device::readParameterDefinitions(bool readValues,
                                                                  bool useCompleteAccess) {
  // A slave with no CoE mailbox has no object dictionary to enumerate over SDO-Info. Its only
  // objects are the process-data entries described in its SII EEPROM — build the definitions from
  // there so PDO monitoring can resolve each object's data type (and the Parameters page can list
  // them). There is nothing to read over SDO, so the value pass and the OD cache are both skipped
  // regardless of `readValues` / `useCompleteAccess` — the live value lives only in the process
  // image.
  if (!supportsCoe()) {
    auto defs = buildSiiParameterDefinitions();
    if (!defs) {
      return std::unexpected(defs.error());
    }
    std::unordered_map<uint32_t, DeviceParameter> built;
    built.reserve(defs->size());
    for (auto& p : *defs) {
      built.emplace(p.key(), std::move(p));
    }
    publishParameters(std::move(built));
    return {};
  }

  // 1. Obtain the parameter *definitions*: a cache hit (no bus I/O), or a live SDO-Info
  //    enumeration. The cache holds the static schema only — never live values — so on a hit each
  //    definition's value is the type default and is filled in by the value-read pass below.
  //
  //    Both caches are keyed on the firmware version, so 0x100A is read before the dictionary is
  //    known. A device that does not answer leaves the version empty, which both caches take as a
  //    miss: such a device is read from the device on every scan and gets no ESI. When neither
  //    cache applies, the upload is not made.
  const bool useParameterCache = parameterCache_ && parameterCache_->enabledForVendor(vendorId_);
  const bool useEsiCache = esiCache_ && esiCache_->enabled();
  std::optional<std::vector<DeviceParameter>> definitions;
  std::string firmwareVersion;
  if (useParameterCache || useEsiCache) {
    constexpr auto kVersion = profile::objects::kManufacturerSoftwareVersion;
    if (auto version = readSdo(kVersion.index, kVersion.subindex); version) {
      firmwareVersion = trimFirmwareVersion(*version);
    } else {
      spdlog::debug("Device {}: no firmware version in 0x100A, so no cache applies: {}",
                    slavePosition_, version.error().message);
    }
  }
  if (useParameterCache) {
    definitions = parameterCache_->load(vendorId_, productCode_, firmwareVersion);
  }
  if (!definitions) {
    auto read = driver_.readObjectDictionary(slavePosition_);
    if (!read) {
      return std::unexpected(read.error());
    }
    std::vector<DeviceParameter> built;
    built.reserve(read->entries.size());
    for (const auto& e : read->entries) {
      DeviceParameter p{
          .index = e.index,
          .subindex = e.subindex,
          .name = e.name,
          .objectCode = e.objectCode,
          .dataType = e.dataType,
          .bitLength = e.bitLength,
          .access = e.access,
          .unit = e.unit,
          .unitSymbol = {},
          .defaultValue = std::nullopt,
          .minValue = std::nullopt,
          .maxValue = std::nullopt,
          .description = {},
          .options = {},
          .esiFile = {},
      };

      auto decodeRawBytes = [&](const std::optional<std::vector<uint8_t>>& raw)
          -> std::optional<DeviceParameterValue> {
        if (!raw) {
          return std::nullopt;
        }
        auto decoded = decodeSdoBytes(e.dataType, *raw);
        if (!decoded) {
          spdlog::warn("Device {}: decode 0x{:04X}:{:02X} bound failed: {}", slavePosition_,
                       e.index, e.subindex, decoded.error());
          return std::nullopt;
        }
        return std::move(*decoded);
      };
      p.defaultValue = decodeRawBytes(e.defaultValue);
      p.minValue = decodeRawBytes(e.minValue);
      p.maxValue = decodeRawBytes(e.maxValue);

      built.push_back(std::move(p));
    }
    // Persist the freshly enumerated definitions before reading values, so the (possibly slow)
    // value pass below is never on the cache-population critical path.
    //
    // An enumeration that lost an entry is not persisted. The cache file is keyed on vendor,
    // product and firmware version alone and is never checked against the device again, so a
    // dictionary short of one entry would be what this host believes for as long as the file exists
    // — and only this host, which is a fault nobody else can reproduce and nothing corrects.
    // Reading the dictionary from the device again on the next scan costs seconds; the alternative
    // costs a support case. The definitions in hand are still used for this session: every entry
    // that was read is correct.
    if (parameterCache_) {
      if (read->missingEntries == 0) {
        parameterCache_->store(vendorId_, productCode_, firmwareVersion, built);
      } else {
        spdlog::warn(
            "Device {}: the object dictionary read is short {} entry(ies), so it is not cached; "
            "the next scan reads it from the device again",
            slavePosition_, read->missingEntries);
      }
    }
    definitions = std::move(built);
  }

  // The ESI is joined after the store, so the cache file holds what CoE said and a new ESI takes
  // effect without deleting it.
  const auto esi =
      useEsiCache ? esiCache_->find(vendorId_, productCode_, firmwareVersion) : nullptr;
  const std::string esiFile = EsiCache::fileName(vendorId_, firmwareVersion);
  definitions = joinEsi(std::move(*definitions), esi.get(), esiFile);
  if (esi) {
    // An entry the ESI does not describe means the ESI and the firmware disagree. The parameters
    // show it by their empty esiFile; the log names a few, so a support log carries it too.
    std::vector<std::string> undescribed;
    for (const auto& p : *definitions) {
      if (p.esiFile.empty()) {
        undescribed.push_back(std::format("0x{:04X}:{:02X}", p.index, p.subindex));
      }
    }
    if (!undescribed.empty()) {
      constexpr std::size_t kNamed = 5;
      std::string named;
      for (std::size_t i = 0; i < std::min(kNamed, undescribed.size()); ++i) {
        named += (i == 0 ? "" : ", ") + undescribed[i];
      }
      spdlog::warn("Device {}: the ESI {} does not describe {} entry(ies), among them {}",
                   slavePosition_, esiFile, undescribed.size(), named);
    }
  }

  // 2. Fill in live values (if requested). The per-entry uploads are slow and must not hold the
  //    cache lock (that would stall a concurrent sampler cached-read for the whole enumeration), so
  //    mutate the local `definitions` and swap the built map in under the lock in one move at the
  //    end. Every value starts at its type default / Unknown; a successful read overwrites it.
  auto& defs = *definitions;
  for (auto& p : defs) {
    p.storeBits(0);
    p.rawValue.clear();
    p.syncState = SyncState::Unknown;
  }
  if (readValues) {
    readUnpublishedValues(defs, useCompleteAccess);
  }

  std::unordered_map<uint32_t, DeviceParameter> built;
  built.reserve(defs.size());
  for (auto& p : defs) {
    built.emplace(p.key(), std::move(p));
  }
  publishParameters(std::move(built));
  return {};
}

void Device::publishParameters(std::unordered_map<uint32_t, DeviceParameter>&& built) {
  // The map is replaced; the cells are not. Every object either keeps the cell it already had — so
  // a published process image's DeviceParameter*, and any pointer a cyclic task cached, stay valid
  // and keep addressing the same value — or gets a fresh cell appended to the arena. Nothing here
  // destroys a cell, which is what makes re-enumerating a device while the bus exchanges safe.
  //
  // The swap of the map itself still needs the RT cycle paused, because a cyclic task resolves its
  // parameters by lookup. Only the swap is inside the pause, never the multi-second enumeration
  // that produced `built`, so the cost is a skipped cycle or two rather than a stalled bus.
  //
  // parametersMutex_ covers the other adversary — the refresher and the sampler, which are ordinary
  // threads and do take it.
  // A failed drain means the RT thread is still walking the map this is about to replace, so the
  // old map is kept alive instead of freed. Publishing the new one is still right: the enumeration
  // cost seconds of bus traffic and the cells it names are all live either way.
  ProcessData::PauseResult paused;
  if (processData_ != nullptr) {
    paused = processData_->pauseCycle();
  }
  {
    const std::lock_guard<std::mutex> lock(*parametersMutex_);
    std::unordered_map<uint32_t, DeviceParameter*> next;
    next.reserve(built.size());
    for (auto& [key, definition] : built) {
      auto existing = parameters_.find(key);
      const bool reusable = existing != parameters_.end() &&
                            existing->second->dataType == definition.dataType &&
                            existing->second->bitLength == definition.bitLength;
      if (reusable) {
        DeviceParameter* cell = existing->second;
        // The annotation can differ (a cache hit carries no unit or limits, a live
        // enumeration does), so adopt it. The value is adopted only when this enumeration read
        // one: a definitions-only pass must not zero a setpoint written before it ran.
        cell->name = std::move(definition.name);
        cell->objectCode = definition.objectCode;
        cell->access = definition.access;
        cell->unit = definition.unit;
        cell->unitSymbol = std::move(definition.unitSymbol);
        cell->defaultValue = std::move(definition.defaultValue);
        cell->minValue = std::move(definition.minValue);
        cell->maxValue = std::move(definition.maxValue);
        cell->description = std::move(definition.description);
        cell->options = std::move(definition.options);
        cell->esiFile = std::move(definition.esiFile);
        // A read that failed in this enumeration keeps the cell's value and marks it.
        if (definition.syncState == SyncState::Stale) {
          cell->markStale();
        } else if (definition.syncState != SyncState::Unknown) {
          cell->storeBits(definition.loadBits());
          cell->rawValue = std::move(definition.rawValue);
          cell->syncState = definition.syncState;
        }
        next.emplace(key, cell);
        continue;
      }
      // A new cell has no earlier value, so a failed read leaves it Unknown with the default value.
      if (definition.syncState == SyncState::Stale) {
        definition.syncState = SyncState::Unknown;
      }
      // A new object, or one whose declared type changed under a firmware update. A changed type
      // must not be written into the old cell: the RT decode reads dataType and bitLength without a
      // lock, so a fresh cell is the only safe home for a new definition. The old cell stays alive
      // and simply stops being addressed by this map.
      cells_->push_back(std::move(definition));
      next.emplace(key, &cells_->back());
    }
    if (!paused.drained) {
      retiredMaps_.push_back(std::move(parameters_));
    }
    parameters_ = std::move(next);
  }
  if (processData_ != nullptr) {
    processData_->resumeCycle(paused.previous);
  }
}

namespace {

// CoE object codes (ETG.1000-6 §5). Only ARRAY and RECORD have multiple subindices worth reading
// as one Complete Access transfer; a VAR is a single value and gains nothing.
constexpr uint16_t kOtypeArray = 0x0008;
constexpr uint16_t kOtypeRecord = 0x0009;

// Whether a run of an object's subindex entries (in subindex order) can be read as one Complete
// Access transfer: a multi-subindex ARRAY/RECORD, contiguous from subindex 0, with every entry
// byte-aligned. Contiguity + byte-alignment let the blob be sliced by walking bit offsets, never
// guessing at sub-byte packing or a gap left by a missing subindex.
bool completeAccessEligible(std::span<DeviceParameter* const> subs) {
  if (subs.size() < 2) {
    return false;
  }
  const uint16_t objectCode = subs.front()->objectCode;
  if (objectCode != kOtypeArray && objectCode != kOtypeRecord) {
    return false;
  }
  for (size_t k = 0; k < subs.size(); ++k) {
    const DeviceParameter* p = subs[k];
    if (p->subindex != static_cast<uint8_t>(k) || p->bitLength == 0 || (p->bitLength % 8u) != 0) {
      return false;
    }
  }
  return true;
}

// What one attempt at decoding a Complete Access blob did.
enum class CompleteAccessDecode {
  kFilled,       // every entry got a value
  kShortBlob,    // the slave sent fewer bytes than the entries need — see below
  kUndecodable,  // an entry's slice does not fit its declared type
};

// Decodes a Complete Access blob into @p subs (subindex order), assigning each entry's value and
// marking it synced. The blob layout (ETG): subindex 0 as a 16-bit value (1 data byte + 1 alignment
// pad), then subindices 1..N concatenated at their native bit lengths. Callers guarantee the run is
// eligible (see @c completeAccessEligible). Anything but @c kFilled leaves partially-applied values
// for the per-subindex fallback to overwrite.
//
// @c kShortBlob is ordinary rather than a fault, which is why it is told apart from
// @c kUndecodable. SOMANET firmware builds a Complete Access upload from the *runtime value of
// subindex 0* — an unmapped 0x1603 sends two bytes while its dictionary declares eleven entries —
// so a mapping object with unused slots lands here every time the values are read.
CompleteAccessDecode decodeCompleteAccess(std::span<DeviceParameter* const> subs,
                                          const std::vector<uint8_t>& blob) {
  const uint32_t totalBits = static_cast<uint32_t>(blob.size()) * 8u;
  uint32_t cursor = 0;
  for (size_t k = 0; k < subs.size(); ++k) {
    DeviceParameter* p = subs[k];
    if (cursor + p->bitLength > totalBits) {
      return CompleteAccessDecode::kShortBlob;
    }
    const std::vector<uint8_t> slice =
        extractBits(std::span<const uint8_t>(blob.data(), blob.size()), cursor, p->bitLength);
    if (!decodeSdoBytes(p->dataType, slice)) {
      return CompleteAccessDecode::kUndecodable;  // the layout assumption was wrong
    }
    p->setRawValue(slice);
    p->syncState = SyncState::Synced;
    // Subindex 0 occupies a padded 16-bit slot; every later entry follows at its native width.
    cursor += (k == 0) ? 16u : p->bitLength;
  }
  return CompleteAccessDecode::kFilled;
}

// Tracks Complete Access support across grouped reads: probe once, then per-object fallback. CA
// is optional in CoE, so the first eligible object is a probe — if the slave rejects it, CA is
// disabled for every later read sharing the same state. After a CA read succeeds, a later
// per-object failure falls back for that object only (support can vary per object). The state is
// external so it can be a per-pass local (initializeParameters' value pass) or the per-device
// Device::caSupport_ that persists the outcome across point reads.
class CompleteAccessProbe {
 public:
  CompleteAccessProbe(bool useCompleteAccess, CompleteAccessSupport& state)
      : useCompleteAccess_(useCompleteAccess), state_(state) {}
  // Whether to attempt CA for the next object (false once a probe proved it unsupported).
  bool enabled() const {
    return useCompleteAccess_ && state_ != CompleteAccessSupport::kUnsupported;
  }
  void recordSuccess() { state_ = CompleteAccessSupport::kSupported; }
  // Records a failed CA read. Returns true when this failure disabled CA state-wide (the probe),
  // false when it is a per-object failure after CA already worked — the caller logs
  // accordingly.
  bool recordFailure() {
    if (state_ == CompleteAccessSupport::kUnknown) {
      state_ = CompleteAccessSupport::kUnsupported;
      return true;
    }
    return false;
  }

 private:
  bool useCompleteAccess_;
  CompleteAccessSupport& state_;
};

// Reads one object via a single Complete Access upload and decodes it into @p subs (subindex
// order), updating the probe. Returns true if the object was filled; false means the caller should
// fall back to per-subindex reads. Logging is keyed off the probe so an unsupported slave logs once
// rather than per object. @p subs must be eligible (see @c completeAccessEligible).
bool readCompleteInto(mm::comm::FieldbusDriver& driver, uint16_t slavePosition,
                      std::span<DeviceParameter* const> subs, CompleteAccessProbe& ca) {
  const uint16_t index = subs.front()->index;
  auto blob = driver.readSdoComplete(slavePosition, index);
  if (!blob) {
    if (ca.recordFailure()) {
      spdlog::debug("Device {}: complete access unsupported ({}); using per-subindex reads",
                    slavePosition, blob.error());
    } else {
      spdlog::debug("Device {}: complete-access read of 0x{:04X} failed ({}); per-subindex",
                    slavePosition, index, blob.error());
    }
    return false;
  }
  ca.recordSuccess();
  switch (decodeCompleteAccess(subs, *blob)) {
    case CompleteAccessDecode::kFilled:
      return true;
    case CompleteAccessDecode::kShortBlob:
      spdlog::debug(
          "Device {}: complete access of 0x{:04X} returned {} bytes for {} entries, so the slave "
          "sent only the entries it counts as in use; per-subindex reads",
          slavePosition, index, blob->size(), subs.size());
      return false;
    case CompleteAccessDecode::kUndecodable:
      break;
  }
  spdlog::warn("Device {}: complete-access layout for 0x{:04X} inconsistent; per-subindex reads",
               slavePosition, index);
  return false;
}

// The highest subindex of an object worth reading, from the value just read for its subindex 0.
//
// **An array or a record declares more storage than it currently holds, and the part above the
// count cannot be uploaded.** Subindex 0 carries how many entries are in use, and CiA 301 makes
// anything above that inaccessible. The enumeration lists those entries anyway, on purpose: it asks
// past the reported count so a free PDO mapping slot appears with its name, type and access flags
// like any other entry. Their *values* are a different matter, and asking for one is a request the
// device is right to refuse.
//
// **Refusing is not what makes this expensive. Refusing by silence is.** A SOMANET Integro on
// firmware v5.6.10 answers a read above the count with nothing at all. Each such read costs a full
// 700 ms mailbox timeout rather than an abort in a few milliseconds. On that Integro it is 53
// entries across ten mapping objects, which turns a sub-second sweep into a thirty-six-second one.
// The firmware team changed the Integro to serve these values in about 1 ms. Drives on older
// firmware still refuse by silence.
//
// **The limit only applies once the device has refused one of these reads.** A SOMANET Node serves
// all 58 of them, in under a millisecond each, through this same per-subindex path -- so applying
// the limit unconditionally throws away values a well-behaved device was giving. That is what
// @c DeclaredSubindexReads is for, and it is why the refusal is learned rather than assumed.
//
// @c nullopt means no limit is known, and every declared subindex is attempted. That is the answer
// for a VAR, for a count that is not a @c uint8_t, and for a subindex 0 that could not be read --
// the behaviour with nothing learned, rather than a guess.
std::optional<uint8_t> subindicesInUse(uint16_t objectCode, const DeviceParameterValue& value) {
  if (objectCode != kOtypeArray && objectCode != kOtypeRecord) {
    return std::nullopt;
  }
  if (const auto* count = std::get_if<uint8_t>(&value)) {
    return *count;
  }
  return std::nullopt;
}

}  // namespace

bool Device::declaredSubindexReadsWorthTrying() const {
  const std::lock_guard<std::mutex> lock(*parametersMutex_);
  return declaredSubindexReads_ != DeclaredSubindexReads::kRefused;
}

bool Device::recordDeclaredSubindexRead(bool ok) {
  const std::lock_guard<std::mutex> lock(*parametersMutex_);
  declaredSubindexReads_ = ok ? DeclaredSubindexReads::kServed : DeclaredSubindexReads::kRefused;
  return ok;
}

void Device::readUnpublishedValues(std::vector<DeviceParameter>& defs, bool useCompleteAccess) {
  // Reads one subindex the classic way: an individual SDO upload, decoded in place. Used for VARs,
  // for objects whose layout is not Complete-Access-decodable, and as the fallback when a CA read
  // or decode fails.
  auto readOne = [&](DeviceParameter& p) {
    // Stale in this pass-local vector means "the read failed". publishParameters turns it into the
    // right state for the published cell.
    auto bytes = readSdo(p.index, p.subindex);
    if (!bytes) {
      spdlog::warn("Device {}: SDO upload 0x{:04X}:{:02X} failed: {}", slavePosition_, p.index,
                   p.subindex, bytes.error().message);
      p.syncState = SyncState::Stale;
      return;
    }
    if (auto decoded = decodeSdoBytes(p.dataType, *bytes); !decoded) {
      spdlog::warn("Device {}: decode 0x{:04X}:{:02X} failed: {}", slavePosition_, p.index,
                   p.subindex, decoded.error());
      p.syncState = SyncState::Stale;
      return;
    }
    p.setRawValue(*bytes);
    p.syncState = SyncState::Synced;
  };

  // Complete Access support is discovered by a probe: the first eligible object is read with CA;
  // if the slave rejects it (SDO abort), CA is disabled for the rest of this pass and everything
  // falls back to per-subindex reads. Once a CA read succeeds we keep using it, but a
  // per-object failure only falls back for that object (support can vary per object). The state
  // is a pass-local, not caSupport_: this runs off parametersMutex_ (on a local defs vector,
  // before the map is published), so it must not touch the lock-guarded member.
  CompleteAccessSupport passState = CompleteAccessSupport::kUnknown;
  CompleteAccessProbe ca(useCompleteAccess, passState);

  // Pass-local for the same reason `passState` is: this runs off parametersMutex_ on a local defs
  // vector, before the map is published, so it must not touch declaredSubindexReads_.
  DeclaredSubindexReads declaredReads = DeclaredSubindexReads::kUnknown;

  for (size_t start = 0; start < defs.size();) {
    // Group the contiguous run of entries sharing this object index.
    size_t end = start + 1;
    while (end < defs.size() && defs[end].index == defs[start].index) {
      ++end;
    }
    // Write-only entries are left out, as readAllParameterValues leaves them out. An upload of one
    // aborts, and the failure would mark the published cell stale although the master wrote its
    // value. A gap that one leaves in a record makes the object ineligible for Complete Access.
    std::vector<DeviceParameter*> subs;
    subs.reserve(end - start);
    for (size_t k = start; k < end; ++k) {
      if (defs[k].isReadable()) {
        subs.push_back(&defs[k]);
      }
    }

    if (!(ca.enabled() && completeAccessEligible(subs) &&
          readCompleteInto(driver_, slavePosition_, subs, ca))) {
      // Stops at the object's stated count once this device has refused one such read -- see
      // subindicesInUse and DeclaredSubindexReads. The subindices are in order, so leaving the loop
      // leaves the object.
      std::optional<uint8_t> lastInUse;
      for (DeviceParameter* p : subs) {
        const bool aboveCount = lastInUse && p->subindex > *lastInUse;
        if (aboveCount && declaredReads == DeclaredSubindexReads::kRefused) {
          break;
        }
        readOne(*p);
        const bool ok = p->syncState == SyncState::Synced;
        if (aboveCount) {
          declaredReads = ok ? DeclaredSubindexReads::kServed : DeclaredSubindexReads::kRefused;
        }
        if (p->subindex == 0 && ok) {
          lastInUse = subindicesInUse(p->objectCode, p->currentValue());
        }
      }
    }
    start = end;
  }
}

bool Device::hasParameters() const {
  std::lock_guard<std::mutex> lock(*parametersMutex_);
  return !parameters_.empty();
}

bool Device::parametersUnavailable() const {
  std::lock_guard<std::mutex> lock(*parametersMutex_);
  return parametersUnavailable_;
}

namespace {

// EtherCAT SDO abort code for "object does not exist in the object dictionary" (ETG.1000.6
// Table 39). The FieldbusDriver surfaces SDO failures only as text (no structured abort code
// crosses the interface boundary yet — see the "error strings throughout for now" note in
// CLAUDE.md), so we match the formatted code the driver appends to its message; the format is
// fixed at "0x{:08X}" in SoemFieldbusDriver::readSdo.
constexpr uint32_t kSdoAbortObjectDoesNotExist = 0x06020000u;
constexpr uint32_t kSdoAbortReadOnlyObject = 0x06010002u;

bool isSdoAbort(const std::string& error, uint32_t code) {
  return error.find(std::format("0x{:08X}", code)) != std::string::npos;
}

// Says which read of the PDO mapping failed. A device without a mailbox keeps its own message,
// because it names the AL state and the way out, and no read was sent.
MailboxError pdoReadError(const MailboxError& error, std::string_view what) {
  if (error.kind == MailboxErrorKind::kNoMailbox) {
    return error;
  }
  return MailboxError{error.kind, std::format("{} read failed: {}", what, error.message)};
}

}  // namespace

std::expected<std::vector<PdoMappingObject>, MailboxError> Device::readPdoAssignment(
    uint16_t assignmentIndex) {
  std::vector<PdoMappingObject> objects;
  uint32_t totalBits = 0;

  // Subindex 0 of the assignment object is the count of assigned PDO mapping objects. A device with
  // no PDOs in this direction may not have the object at all, and says so with an abort. Any other
  // failure says nothing about the mapping, so it is an error: an empty mapping in its place would
  // publish a process image without the objects that the drive exchanges.
  auto countBytes = readSdo(assignmentIndex, 0);
  if (!countBytes) {
    if (isSdoAbort(countBytes.error().message, kSdoAbortObjectDoesNotExist)) {
      return objects;
    }
    return std::unexpected(pdoReadError(
        countBytes.error(), std::format("0x{:04X}:00 (PDO assignment count)", assignmentIndex)));
  }
  const uint8_t pdoCount = core::fromBytes<uint8_t>(*countBytes);

  // The loop counter is wider than pdoCount's uint8_t on purpose: a device reporting 255 here
  // would make a `uint8_t i <= 255` guard permanently true (i wraps 255->0), spinning forever.
  // The subindex argument is narrowed back to uint8_t at the call.
  for (unsigned i = 1; i <= pdoCount; ++i) {
    auto pdoIndexBytes = readSdo(assignmentIndex, static_cast<uint8_t>(i));
    if (!pdoIndexBytes) {
      return std::unexpected(
          pdoReadError(pdoIndexBytes.error(),
                       std::format("0x{:04X}:{:02X} (PDO assignment)", assignmentIndex, i)));
    }
    const uint16_t mappingIndex = core::fromBytes<uint16_t>(*pdoIndexBytes);
    if (mappingIndex == 0) {
      continue;  // unused assignment slot
    }

    // Subindex 0 of the mapping object is the count of mapped entries.
    auto entryCountBytes = readSdo(mappingIndex, 0);
    if (!entryCountBytes) {
      // A Circulo with a Safe Motion Module lists its alignment PDOs 0x1701 and 0x1B01 in 0x1C12
      // and 0x1C13, and has neither object in its dictionary, so the read aborts with 0x06020000
      // (#257, synapticon/somanet_software#5862). The PDO has no bits until a master writes a
      // padding size, and Motion Master writes none. The SOEM port maps it with no bits by the
      // same rule, so a PDO with no entries here keeps this view and the driver's layout equal,
      // wherever the PDO sits in the assignment. The PDO itself stays in the mapping, because a
      // client that writes the mapping back must not take it out of the assignment. The firmware
      // accepts the write of its entry count.
      //
      // A padding size that another master wrote since the last power cycle is not 0. This view
      // and the driver's map then still agree with each other, and both are shorter than what
      // the drive uses.
      if (isSdoAbort(entryCountBytes.error().message, kSdoAbortObjectDoesNotExist)) {
        spdlog::debug(
            "Device {}: PDO assignment 0x{:04X}:{:02X} references mapping object 0x{:04X}, which "
            "the device does not implement (SDO abort 0x{:08X}), so the PDO has no entries",
            slavePosition_, assignmentIndex, i, mappingIndex, kSdoAbortObjectDoesNotExist);
        objects.push_back(PdoMappingObject{.pdoIndex = mappingIndex, .entries = {}});
        continue;
      }
      return std::unexpected(pdoReadError(entryCountBytes.error(),
                                          std::format("0x{:04X}:00 (PDO mapping)", mappingIndex)));
    }
    const uint8_t entryCount = core::fromBytes<uint8_t>(*entryCountBytes);

    // Wider counter for the same reason as the outer loop: entryCount == 255 must still terminate.
    PdoMappingObject obj;
    obj.pdoIndex = mappingIndex;
    for (unsigned e = 1; e <= entryCount; ++e) {
      auto entryBytes = readSdo(mappingIndex, static_cast<uint8_t>(e));
      if (!entryBytes) {
        return std::unexpected(
            pdoReadError(entryBytes.error(),
                         std::format("0x{:04X}:{:02X} (PDO mapping entry)", mappingIndex, e)));
      }
      PdoMappingEntry entry = unpackMappingEntry(core::fromBytes<uint32_t>(*entryBytes));
      entry.bitOffset = totalBits;  // derived from the running offset, not the packed word
      totalBits += entry.bitLength;
      obj.entries.push_back(entry);
    }
    objects.push_back(std::move(obj));
  }
  return objects;
}

std::expected<PdoMapping, MailboxError> Device::readPdoMapping() {
  // A slave with no CoE mailbox (an EtherCAT coupler / simple I/O terminal) cannot answer the
  // 0x1C12/0x1C13 SDO reads, and its PDO layout is fixed in the SII EEPROM. Gated on the fixed
  // capability, not on "CoE came back empty", so a real CoE drive with a deliberately-cleared
  // mapping is never silently overwritten from its SII defaults.
  if (!supportsCoe()) {
    auto mapping = readSiiPdoMapping();
    if (!mapping) {
      return std::unexpected(MailboxError{MailboxErrorKind::kFailed, std::move(mapping.error())});
    }
    return std::move(*mapping);
  }

  PdoMapping mapping;
  auto outputs = readPdoAssignment(profile::objects::kSM2Assignment.index);
  if (!outputs) {
    return std::unexpected(outputs.error());
  }
  auto inputs = readPdoAssignment(profile::objects::kSM3Assignment.index);
  if (!inputs) {
    return std::unexpected(inputs.error());
  }
  mapping.outputs = std::move(*outputs);
  mapping.inputs = std::move(*inputs);
  return mapping;
}

std::expected<PdoMapping, std::string> Device::readSiiPdoMapping() {
  auto raw = readSii();
  if (!raw) {
    return std::unexpected(std::format("SII read failed: {}", raw.error()));
  }
  auto sii = mm::comm::parseSii(*raw);
  if (!sii) {
    return std::unexpected(std::format("SII parse failed: {}", sii.error()));
  }
  // Convert one direction's default PDOs, deriving each entry's bitOffset from the running offset,
  // as readPdoAssignment does. A simple slave packs all its PDOs (e.g. an EL2008's eight 1-bit
  // 0x160x objects) into one SII category record, and parseSii already unpacks them. An entryIndex
  // of 0 is an alignment gap, as in a CoE mapping word, and is kept so later offsets stay aligned.
  const auto convert = [](const std::vector<mm::comm::SiiCategoryPdoElement>& pdos) {
    std::vector<PdoMappingObject> objects;
    uint32_t totalBits = 0;
    for (const auto& pdo : pdos) {
      if (pdo.pdoIndex == 0) {
        continue;  // trailing zero padding within the category payload — not a real PDO
      }
      // The driver reserves no room for a PDO that no Sync Manager carries. Its entries would move
      // the offset of every entry after it, or make the mapping wider than the window.
      if (!mm::comm::isAssignedToSyncManager(pdo)) {
        continue;
      }
      PdoMappingObject object{.pdoIndex = pdo.pdoIndex, .entries = {}};
      object.entries.reserve(pdo.entries.size());
      for (const auto& e : pdo.entries) {
        object.entries.push_back(PdoMappingEntry{
            .index = e.entryIndex,
            .subindex = e.subindex,
            .bitLength = e.bitLen,
            .bitOffset = totalBits,
        });
        totalBits += e.bitLen;
      }
      objects.push_back(std::move(object));
    }
    return objects;
  };
  return PdoMapping{
      .outputs = convert(sii->category.rxPdos),  // RxPDO (master→slave) = outputs
      .inputs = convert(sii->category.txPdos),   // TxPDO (slave→master) = inputs
      .origin = ParameterOrigin::Sii,
  };
}

std::expected<std::vector<DeviceParameter>, std::string> Device::buildSiiParameterDefinitions() {
  auto raw = readSii();
  if (!raw) {
    return std::unexpected(std::format("SII read failed: {}", raw.error()));
  }
  auto sii = mm::comm::parseSii(*raw);
  if (!sii) {
    return std::unexpected(std::format("SII parse failed: {}", sii.error()));
  }
  const auto& strings = sii->category.strings;
  std::vector<DeviceParameter> defs;
  // One definition per SII PDO entry. RxPDO (category 51) objects are outputs (read + write);
  // TxPDO (category 50) objects are inputs (read-only). Access is the ETG.1000.6 ObjAccess bitfield
  // (bits 0-2 read per AL state, 3-5 write): 0x3F = read+write all states, 0x07 = read-only.
  const auto append = [&](const std::vector<mm::comm::SiiCategoryPdoElement>& pdos,
                          uint16_t access) {
    for (const auto& pdo : pdos) {
      for (const auto& e : pdo.entries) {
        if (e.entryIndex == 0) {
          continue;  // alignment gap — binds to no object
        }
        std::string name;
        if (e.entryNameIdx > 0 && e.entryNameIdx <= strings.size()) {
          name = strings[e.entryNameIdx - 1];  // STRINGS index is 1-based (ETG.2010)
        }
        defs.push_back(DeviceParameter{
            .index = e.entryIndex,
            .subindex = e.subindex,
            .name = std::move(name),
            .objectCode = 0x0007,  // OTYPE_VAR — a single value (ETG.1000.6 §5)
            .dataType = e.dataType,
            .bitLength = e.bitLen,
            .access = access,
            .origin = ParameterOrigin::Sii,
            .unit = std::nullopt,
            .unitSymbol = {},
            .defaultValue = std::nullopt,
            .minValue = std::nullopt,
            .maxValue = std::nullopt,
            .description = {},
            .options = {},
            .esiFile = {},
        });
      }
    }
  };
  append(sii->category.rxPdos, 0x3F);  // outputs (RxPDO): read + write
  append(sii->category.txPdos, 0x07);  // inputs (TxPDO): read-only
  return defs;
}

namespace {

// The flat view is the grouped mapping with object boundaries dropped: entries keep their (already
// derived) bitOffset, and each direction's total is the sum of its entry widths.
FlatPdoMapping flatten(const PdoMapping& mapping) {
  FlatPdoMapping flat;
  for (const auto& obj : mapping.outputs) {
    for (const auto& e : obj.entries) {
      flat.outputs.push_back(e);
      flat.outputBits += e.bitLength;
    }
  }
  for (const auto& obj : mapping.inputs) {
    for (const auto& e : obj.entries) {
      flat.inputs.push_back(e);
      flat.inputBits += e.bitLength;
    }
  }
  return flat;
}

}  // namespace

std::expected<void, std::string> Device::readFlatPdoMapping() {
  // A re-map covers the whole bus, and a device in INIT or BOOT must not stop it for the others.
  // Such a device has no mailbox to read the mapping from and exchanges nothing, so it contributes
  // no entries. The step that brings it back to SAFEOP maps the bus again. The SII needs no
  // mailbox, so a device without CoE is read in every state.
  if (supportsCoe() && !mailboxActive()) {
    flatPdoMapping_ = {};
    return {};
  }

  auto grouped = readPdoMapping();
  if (!grouped) {
    return std::unexpected(std::move(grouped.error().message));
  }
  flatPdoMapping_ = flatten(*grouped);
  spdlog::debug(
      "Device {}: PDO mapping from the {} - {} output entries ({} bits), {} input entries ({} "
      "bits)",
      slavePosition_, grouped->origin == ParameterOrigin::Sii ? "SII" : "object dictionary",
      flatPdoMapping_.outputs.size(), flatPdoMapping_.outputBits, flatPdoMapping_.inputs.size(),
      flatPdoMapping_.inputBits);
  return {};
}

const FlatPdoMapping& Device::flatPdoMapping() const { return flatPdoMapping_; }

namespace {

// Confirms one direction's read-back mapping matches the request exactly: the same PDOs in the same
// order, each with the same entries (index/subindex/bitLength) in the same order. @p dir names the
// direction for the error message.
std::expected<void, std::string> matchesRequest(const std::vector<PdoMappingObject>& readBack,
                                                const std::vector<PdoMappingObject>& requested,
                                                std::string_view dir) {
  if (readBack.size() != requested.size()) {
    return std::unexpected(std::format("{} mapping: requested {} PDO(s), but the device reports {}",
                                       dir, requested.size(), readBack.size()));
  }
  for (size_t o = 0; o < requested.size(); ++o) {
    const PdoMappingObject& want = requested[o];
    const PdoMappingObject& got = readBack[o];
    if (got.pdoIndex != want.pdoIndex) {
      return std::unexpected(
          std::format("{} PDO {}: requested 0x{:04X}, but the device reports 0x{:04X}", dir, o + 1,
                      want.pdoIndex, got.pdoIndex));
    }
    if (got.entries.size() != want.entries.size()) {
      return std::unexpected(
          std::format("{} PDO 0x{:04X}: requested {} entries, but the device reports {}", dir,
                      want.pdoIndex, want.entries.size(), got.entries.size()));
    }
    for (size_t e = 0; e < want.entries.size(); ++e) {
      const PdoMappingEntry& w = want.entries[e];
      const PdoMappingEntry& g = got.entries[e];
      if (packMappingEntry(g) != packMappingEntry(w)) {
        return std::unexpected(std::format(
            "{} PDO 0x{:04X} entry {}: requested 0x{:04X}:{:02X}/{} bit(s), but the device reports "
            "0x{:04X}:{:02X}/{} bit(s)",
            dir, want.pdoIndex, e + 1, w.index, w.subindex, w.bitLength, g.index, g.subindex,
            g.bitLength));
      }
    }
  }
  return {};
}

// Writes one direction's PDO mapping: clears the sync manager's assignment, rewrites the referenced
// mapping objects, then re-assigns them (see Device::writePdoMapping). @p assignmentIndex is
// 0x1C12 (outputs/RxPDO) or 0x1C13 (inputs/TxPDO). A free function taking the device rather than a
// member, as it is a pure implementation detail of writePdoMapping and needs only the public
// writeSdo.
std::expected<void, std::string> writePdoDirection(Device& device, uint16_t assignmentIndex,
                                                   const std::vector<PdoMappingObject>& objects) {
  // 1. Clear the sync manager's PDO assignment count. With nothing assigned, the mapping objects it
  //    referenced become writable — a slave rejects a write to a mapping object while it is
  //    assigned to a sync manager. This also deassigns any object from the previous configuration
  //    that is absent from `objects`, so those need no separate clear.
  if (auto w = device.writeSdo(assignmentIndex, 0, core::toBytes<uint8_t>(0)); !w) {
    return std::unexpected(std::format("0x{:04X}:00 (PDO assignment clear) write failed: {}",
                                       assignmentIndex, w.error().message));
  }

  // 2. Rewrite each mapping object: clear its entry count, write the packed entries to subindices
  //    1..N, then restore the entry count (the CoE order — count must be zero before entries are
  //    written).
  for (const PdoMappingObject& obj : objects) {
    if (auto w = device.writeSdo(obj.pdoIndex, 0, core::toBytes<uint8_t>(0)); !w) {
      // ETG.1000.6 allows a PDO whose entries are fixed, such as the safety PDOs 0x1700 and 0x1B00
      // of a Circulo with a Safe Motion Module. It can still be assigned, and the comparison of the
      // read back with the request finds a request that wants other entries in it.
      if (isSdoAbort(w.error().message, kSdoAbortReadOnlyObject)) {
        continue;
      }
      return std::unexpected(std::format("0x{:04X}:00 (PDO mapping clear) write failed: {}",
                                         obj.pdoIndex, w.error().message));
    }
    for (size_t e = 0; e < obj.entries.size(); ++e) {
      const uint32_t packed = packMappingEntry(obj.entries[e]);
      if (auto w =
              device.writeSdo(obj.pdoIndex, static_cast<uint8_t>(e + 1), core::toBytes(packed));
          !w) {
        return std::unexpected(std::format("0x{:04X}:{:02X} (PDO mapping entry) write failed: {}",
                                           obj.pdoIndex, e + 1, w.error().message));
      }
    }
    if (auto w = device.writeSdo(obj.pdoIndex, 0,
                                 core::toBytes<uint8_t>(static_cast<uint8_t>(obj.entries.size())));
        !w) {
      return std::unexpected(std::format("0x{:04X}:00 (PDO mapping count) write failed: {}",
                                         obj.pdoIndex, w.error().message));
    }
  }

  // 3. Assign the mapping objects to the sync manager (subindices 1..N in order), then write the
  //    assignment count last — enabling the sync manager with the new PDO set.
  for (size_t i = 0; i < objects.size(); ++i) {
    if (auto w = device.writeSdo(assignmentIndex, static_cast<uint8_t>(i + 1),
                                 core::toBytes(objects[i].pdoIndex));
        !w) {
      return std::unexpected(std::format("0x{:04X}:{:02X} (PDO assignment) write failed: {}",
                                         assignmentIndex, i + 1, w.error().message));
    }
  }
  if (auto w = device.writeSdo(assignmentIndex, 0,
                               core::toBytes<uint8_t>(static_cast<uint8_t>(objects.size())));
      !w) {
    return std::unexpected(std::format("0x{:04X}:00 (PDO assignment count) write failed: {}",
                                       assignmentIndex, w.error().message));
  }
  return {};
}

}  // namespace

std::expected<PdoMapping, PdoMappingError> Device::writePdoMapping(const PdoMapping& mapping) {
  // What no AL state changes comes before the AL state, so that the answer to such a request is the
  // same in every state.
  if (!supportsCoe()) {
    return std::unexpected(PdoMappingError{
        PdoMappingError::Kind::kFixedMapping,
        std::format("device {} has no CoE, so its PDO mapping is fixed in the SII and cannot be "
                    "written",
                    slavePosition_)});
  }

  // The assignment count, each object's entry count, and every object/entry position are
  // single-byte SDO subindices, so at most 255 objects per sync manager and 255 entries per object.
  // (bitLength is already a uint8_t, so it cannot overflow the packed 7..0 field.)
  //
  // The write clears subindex 0 of every PDO index it gets, so an index outside the range that
  // ETG.1000.6 reserves for the PDO mapping objects of the direction would write to another object
  // of the device.
  auto validate = [](const std::vector<PdoMappingObject>& objs, std::string_view dir,
                     uint16_t first, uint16_t last) -> std::expected<void, std::string> {
    if (objs.size() > 255) {
      return std::unexpected(
          std::format("too many {} PDO objects ({}, max 255)", dir, objs.size()));
    }
    const auto overfull = std::ranges::find_if(
        objs, [](const PdoMappingObject& o) { return o.entries.size() > 255; });
    if (overfull != objs.end()) {
      return std::unexpected(std::format("0x{:04X}: too many entries ({}, max 255)",
                                         overfull->pdoIndex, overfull->entries.size()));
    }
    const auto outside = std::ranges::find_if(
        objs, [&](const PdoMappingObject& o) { return o.pdoIndex < first || o.pdoIndex > last; });
    if (outside != objs.end()) {
      return std::unexpected(std::format("0x{:04X} is not an {} PDO (0x{:04X} to 0x{:04X})",
                                         outside->pdoIndex, dir, first, last));
    }
    return {};
  };
  if (auto r = validate(mapping.outputs, "output", 0x1600, 0x17FF); !r) {
    return std::unexpected(
        PdoMappingError{PdoMappingError::Kind::kInvalidMapping, std::move(r.error())});
  }
  if (auto r = validate(mapping.inputs, "input", 0x1A00, 0x1BFF); !r) {
    return std::unexpected(
        PdoMappingError{PdoMappingError::Kind::kInvalidMapping, std::move(r.error())});
  }

  if (const auto state = alState(); state != mm::comm::AlState::PreOp) {
    return std::unexpected(PdoMappingError{
        PdoMappingError::Kind::kNotPreOp,
        std::format("device {}: PDO mapping can only be written in PREOP (device is in {})",
                    slavePosition_, mm::comm::toString(state))});
  }

  // Apply both directions, read the mapping back, and confirm it matches — retrying the whole
  // sequence on any transient SDO failure or mismatch. A single dropped mailbox frame mid-burst
  // would otherwise silently leave a half-written mapping that the later re-map would treat as
  // authoritative; the apply is idempotent, so re-running is safe.
  constexpr int kMaxAttempts = 3;
  std::string lastError;
  for (int attempt = 1; attempt <= kMaxAttempts; ++attempt) {
    auto applied = [&]() -> std::expected<PdoMapping, std::string> {
      if (auto r =
              writePdoDirection(*this, profile::objects::kSM2Assignment.index, mapping.outputs);
          !r) {
        return std::unexpected(std::move(r.error()));
      }
      if (auto r = writePdoDirection(*this, profile::objects::kSM3Assignment.index, mapping.inputs);
          !r) {
        return std::unexpected(std::move(r.error()));
      }
      auto readBack = readPdoMapping();
      if (!readBack) {
        return std::unexpected("read-back failed: " + readBack.error().message);
      }
      // The device holds this mapping now, whether or not it is the requested one.
      flatPdoMapping_ = flatten(*readBack);
      if (auto r = matchesRequest(readBack->outputs, mapping.outputs, "output"); !r) {
        return std::unexpected(std::move(r.error()));
      }
      if (auto r = matchesRequest(readBack->inputs, mapping.inputs, "input"); !r) {
        return std::unexpected(std::move(r.error()));
      }
      return std::move(*readBack);
    }();
    if (applied) {
      spdlog::info("Device {}: PDO mapping written ({} output object(s), {} input object(s))",
                   slavePosition_, mapping.outputs.size(), mapping.inputs.size());
      return std::move(*applied);
    }
    lastError = std::move(applied).error();
    spdlog::warn("Device {}: PDO mapping attempt {}/{} failed: {}", slavePosition_, attempt,
                 kMaxAttempts, lastError);
  }
  return std::unexpected(
      PdoMappingError{PdoMappingError::Kind::kFailed,
                      std::format("device {}: PDO mapping failed after {} attempts: {}",
                                  slavePosition_, kMaxAttempts, lastError)});
}

std::expected<DeviceParameterValue, std::string> Device::setValueFromBytes(
    uint16_t index, uint8_t subindex, std::span<const uint8_t> bytes) {
  std::lock_guard<std::mutex> lock(*parametersMutex_);
  DeviceParameter* p = findParameter(index, subindex);
  if (!p) {
    return std::unexpected(std::format("device {}: parameter 0x{:04X}:{:02X} not found",
                                       slavePosition_, index, subindex));
  }
  auto decoded = decodeSdoBytes(p->dataType, bytes);
  if (!decoded) {
    return std::unexpected(decoded.error());
  }
  if (auto set = p->setValue(*decoded); !set) {
    return std::unexpected(set.error());
  }
  p->syncState = SyncState::Synced;
  return p->currentValue();
}

std::vector<DeviceParameter> Device::parametersOrdered() const {
  std::lock_guard<std::mutex> lock(*parametersMutex_);
  std::vector<DeviceParameter> ordered;
  ordered.reserve(parameters_.size());
  for (const auto& [key, p] : parameters_) {
    ordered.push_back(*p);
  }
  std::sort(ordered.begin(), ordered.end(),
            [](const DeviceParameter& a, const DeviceParameter& b) { return a.key() < b.key(); });
  return ordered;
}

std::optional<DeviceParameterValue> Device::parameterValue(uint16_t index, uint8_t subindex) const {
  std::lock_guard<std::mutex> lock(*parametersMutex_);
  const DeviceParameter* p = findParameter(index, subindex);
  if (!p) {
    return std::nullopt;
  }
  return p->currentValue();
}

std::optional<DeviceParameter> Device::parameter(uint16_t index, uint8_t subindex) const {
  std::lock_guard<std::mutex> lock(*parametersMutex_);
  const DeviceParameter* p = findParameter(index, subindex);
  if (!p) {
    return std::nullopt;
  }
  return *p;
}

std::optional<uint16_t> Device::dataType(uint16_t index, uint8_t subindex) const {
  std::lock_guard<std::mutex> lock(*parametersMutex_);
  const DeviceParameter* p = findParameter(index, subindex);
  if (!p) {
    return std::nullopt;
  }
  return p->dataType;
}

DeviceParameter* Device::findParameter(uint16_t index, uint8_t subindex) {
  auto it = parameters_.find(makeParameterKey(index, subindex));
  return it != parameters_.end() ? it->second : nullptr;
}

const DeviceParameter* Device::findParameter(uint16_t index, uint8_t subindex) const {
  auto it = parameters_.find(makeParameterKey(index, subindex));
  return it != parameters_.end() ? it->second : nullptr;
}

void Device::markTransferFailed(uint16_t index, uint8_t subindex, uint16_t declaredType) {
  // Re-found under the lock for the same reason readParameter's phase 3 re-finds: the map may
  // have been replaced during the read. A changed type means a different object, so it is left
  // alone.
  const std::lock_guard<std::mutex> lock(*parametersMutex_);
  if (DeviceParameter* p = findParameter(index, subindex); p && p->dataType == declaredType) {
    p->markStale();
  }
}

std::expected<DeviceParameterValue, std::string> Device::readParameter(uint16_t index,
                                                                       uint8_t subindex) {
  // Phase 1 — under the lock: resolve, serve locally if we can, else capture the decode type. Both
  // local paths (the live PDO image and the offline cache) touch no bus, so they finish here.
  uint16_t declaredType = 0;
  {
    const std::lock_guard<std::mutex> lock(*parametersMutex_);
    DeviceParameter* p = findParameter(index, subindex);
    if (!p) {
      return std::unexpected(std::format("device {}: parameter 0x{:04X}:{:02X} not found",
                                         slavePosition_, index, subindex));
    }
    // Prefer the live PDO image while exchanging: readPdo returns the staged/snapshot bytes when
    // the object is PDO-mapped and the bus is healthy, and nullopt otherwise (not mapped /
    // unhealthy / no image) — in which case we fall through to the authoritative SDO upload below.
    // Decode inline rather than via setValueFromBytes, which would re-take parametersMutex_ that we
    // already hold.
    if (processData_ && exchangesProcessData()) {
      if (auto bytes = processData_->readPdo(slavePosition_, index, subindex)) {
        auto decoded = decodeSdoBytes(p->dataType, *bytes);
        if (!decoded) {
          p->markStale();
          return std::unexpected(decoded.error());
        }
        p->setRawValue(*bytes);
        p->syncState = SyncState::Synced;
        return std::move(*decoded);
      }
    }
    if (!mailboxActive()) {
      return p->currentValue();  // no mailbox: serve the cached value, never touch the bus
    }
    declaredType = p->dataType;
  }

  // Phase 2 — lock released: the mailbox round-trip and the decode. The upload queues behind the
  // driver's control-plane lock, which an FoE transfer holds for its whole multi-second duration;
  // holding parametersMutex_ across that would block every cached read of this device for as long,
  // which is what a background parameter refresh plus a user reading a file actually produces.
  auto bytes = readSdo(index, subindex);
  if (!bytes) {
    markTransferFailed(index, subindex, declaredType);
    return std::unexpected(bytes.error().message);
  }
  auto decoded = decodeSdoBytes(declaredType, *bytes);
  if (!decoded) {
    markTransferFailed(index, subindex, declaredType);
    return std::unexpected(decoded.error());
  }

  // Phase 3 — under the lock: re-find and commit. Never reuse phase 1's pointer — a concurrent
  // initializeParameters replaces the whole map, destroying every entry. A miss, or an entry whose
  // declared type changed, means the dictionary was re-enumerated while we were on the wire:
  // the bytes were decoded under a type this object no longer declares, so report it rather than
  // cache a value that may be misdecoded. The caller retries and gets the current object.
  const std::lock_guard<std::mutex> lock(*parametersMutex_);
  DeviceParameter* p = findParameter(index, subindex);
  if (!p || p->dataType != declaredType) {
    return std::unexpected(std::format(
        "device {}: parameter 0x{:04X}:{:02X} was re-enumerated during the read — retry",
        slavePosition_, index, subindex));
  }
  p->setRawValue(*bytes);
  p->syncState = SyncState::Synced;
  return std::move(*decoded);
}

std::expected<void, MailboxError> Device::readAllParameterValues(bool useCompleteAccess) {
  // Without a mailbox, readParameter serves each held value as a success, so the sweep would end
  // with values that look read.
  if (supportsCoe() && !mailboxActive()) {
    return std::unexpected(MailboxError{
        MailboxErrorKind::kNoMailbox,
        std::format("device {} is in {} and has no mailbox, so its parameter values cannot be "
                    "read; bring it to PREOP first",
                    slavePosition_, mm::comm::toString(alState()))});
  }
  // Snapshot the readable subindices grouped by object index under the lock, then read with it
  // released — and the per-object reads below release it across their transfers too, so this sweep
  // never holds parametersMutex_ across any bus I/O at all. Write-only objects are skipped: an SDO
  // upload of one would abort and only add a spurious failure log.
  // The object code travels with the subindices because @c subindicesInUse needs it, and reading it
  // later would mean taking the lock again per object.
  struct ReadableObject {
    uint16_t objectCode = 0;
    std::vector<uint8_t> subindices;
  };
  std::map<uint16_t, ReadableObject> objects;
  {
    std::lock_guard<std::mutex> lock(*parametersMutex_);
    for (const auto& [key, p] : parameters_) {
      if (p->isReadable()) {
        auto& object = objects[p->index];
        object.objectCode = p->objectCode;
        object.subindices.push_back(p->subindex);
      }
    }
  }
  for (auto& [index, object] : objects) {
    std::ranges::sort(
        object.subindices);  // completeAccessEligible needs subindex order, contiguous from 0
  }

  // Best-effort, like initializeParameters(readValues=true): a per-entry failure keeps that entry's
  // cached value and is logged, and the sweep still succeeds so one bad object never blocks the
  // rest. Multi-subindex objects try Complete Access first; single-subindex objects and any CA
  // fallthrough go through the PDO-aware per-subindex readParameter.
  for (const auto& [index, object] : objects) {
    if (object.subindices.size() >= 2 &&
        readObjectComplete(index, object.subindices, useCompleteAccess)) {
      continue;
    }
    // Stops at the object's stated count once this device has refused one such read -- see
    // subindicesInUse and DeclaredSubindexReads. The subindices are sorted, so leaving the loop
    // leaves the object.
    std::optional<uint8_t> lastInUse;
    for (uint8_t si : object.subindices) {
      const bool aboveCount = lastInUse && si > *lastInUse;
      if (aboveCount && !declaredSubindexReadsWorthTrying()) {
        break;
      }
      auto r = readParameter(index, si);
      if (aboveCount) {
        recordDeclaredSubindexRead(r.has_value());
      }
      if (!r) {
        spdlog::warn("Device {}: read 0x{:04X}:{:02X} failed: {}", slavePosition_, index, si,
                     r.error());
        continue;
      }
      if (si == 0) {
        lastInUse = subindicesInUse(object.objectCode, *r);
      }
    }
  }
  return {};
}

bool Device::readObjectComplete(uint16_t index, std::span<const uint8_t> subindices,
                                bool useCompleteAccess) {
  // Phase 1 — under the lock: is a Complete Access upload the right thing for this object at all?
  {
    const std::lock_guard<std::mutex> lock(*parametersMutex_);
    CompleteAccessProbe ca(useCompleteAccess, caSupport_);
    // mailboxActive() is part of the decision, not just an optimisation: without it a device below
    // PREOP would fail the upload and recordFailure() would latch caSupport_ to kUnsupported for
    // the device's whole lifetime, on evidence that says nothing about whether it supports CA.
    if (!ca.enabled() || !mailboxActive()) {
      return false;
    }
    std::vector<DeviceParameter*> subs;
    subs.reserve(subindices.size());
    for (uint8_t si : subindices) {
      DeviceParameter* p = findParameter(index, si);
      if (!p) {
        return false;  // not in the map — fall back to the per-subindex path
      }
      subs.push_back(p);
    }
    if (!completeAccessEligible(subs)) {
      return false;
    }
    // Prefer the live process image while exchanging: if any subindex is PDO-served, let the
    // per-subindex path (readParameter) read it from the image rather than issuing an SDO here.
    if (processData_ && exchangesProcessData()) {
      const bool anyImageServed = std::ranges::any_of(subs, [&](const DeviceParameter* p) {
        return processData_->readPdo(slavePosition_, index, p->subindex).has_value();
      });
      if (anyImageServed) {
        return false;
      }
    }
  }

  // Phase 2 — lock released: the mailbox round-trip. This is the whole point of the split. The
  // upload queues behind the driver's control-plane lock, which an FoE transfer holds for its
  // entire multi-second duration, so holding parametersMutex_ here would block every cached read of
  // this device for that long — the background parameter refresher and a user on the FoE page are
  // the ordinary case, not a rare one.
  auto blob = driver_.readSdoComplete(slavePosition_, index);

  // Phase 3 — under the lock: record the probe outcome, then re-find the entries and decode.
  const std::lock_guard<std::mutex> lock(*parametersMutex_);
  CompleteAccessProbe ca(useCompleteAccess, caSupport_);
  if (!blob) {
    if (ca.recordFailure()) {
      spdlog::debug("Device {}: complete access unsupported ({}); using per-subindex reads",
                    slavePosition_, blob.error());
    } else {
      spdlog::debug("Device {}: complete-access read of 0x{:04X} failed ({}); per-subindex",
                    slavePosition_, index, blob.error());
    }
    return false;
  }
  ca.recordSuccess();
  // Re-find rather than reuse phase 1's pointers: initializeParameters replaces the whole map, so
  // a pointer taken before the transfer may name a destroyed entry. A miss (or an object that is no
  // longer CA-eligible) means the dictionary was re-enumerated mid-transfer — drop this blob and
  // let the caller re-read per subindex rather than decode into the wrong layout.
  std::vector<DeviceParameter*> subs;
  subs.reserve(subindices.size());
  for (uint8_t si : subindices) {
    DeviceParameter* p = findParameter(index, si);
    if (!p) {
      return false;
    }
    subs.push_back(p);
  }
  if (!completeAccessEligible(subs)) {
    return false;
  }
  switch (decodeCompleteAccess(subs, *blob)) {
    case CompleteAccessDecode::kFilled:
      return true;
    case CompleteAccessDecode::kShortBlob:
      spdlog::debug(
          "Device {}: complete access of 0x{:04X} returned {} bytes for {} entries, so the slave "
          "sent only the entries it counts as in use; per-subindex reads",
          slavePosition_, index, blob->size(), subs.size());
      return false;
    case CompleteAccessDecode::kUndecodable:
      break;
  }
  spdlog::warn("Device {}: complete-access layout for 0x{:04X} inconsistent; per-subindex reads",
               slavePosition_, index);
  return false;
}

std::expected<ObjectValues, std::string> Device::readObject(uint16_t index,
                                                            bool useCompleteAccess) {
  // Snapshot the object's readable subindices under the lock (write-only entries are excluded —
  // an SDO upload of one would abort).
  std::vector<uint8_t> subindices;
  {
    std::lock_guard<std::mutex> lock(*parametersMutex_);
    for (const auto& [key, p] : parameters_) {
      if (p->index == index && p->isReadable()) {
        subindices.push_back(p->subindex);
      }
    }
  }
  if (subindices.empty()) {
    return std::unexpected(
        std::format("device {}: object 0x{:04X} not found (or has no readable sub-entries)",
                    slavePosition_, index));
  }
  std::ranges::sort(subindices);  // completeAccessEligible needs subindex order

  // One Complete Access upload when possible (shared with readAllParameterValues' bulk path, which
  // applies the identical preconditions), then collect the decoded values out of the map. The
  // collect is a second short lock rather than part of the upload: readObjectComplete releases
  // parametersMutex_ across the transfer, so there are no entry pointers to reuse afterwards.
  if (subindices.size() >= 2 && readObjectComplete(index, subindices, useCompleteAccess)) {
    ObjectValues object{index, {}};
    const std::lock_guard<std::mutex> lock(*parametersMutex_);
    for (uint8_t si : subindices) {
      const DeviceParameter* p = findParameter(index, si);
      if (!p) {
        break;  // re-enumerated between the decode and here — fall through to per-subindex reads
      }
      object.values.emplace(si, p->currentValue());
    }
    if (object.values.size() == subindices.size()) {
      return object;
    }
  }

  // Per-subindex fallback through the PDO-aware readParameter. All-or-nothing: the grouped
  // callers (profile-view struct getters) need every sub-entry, so the first failure fails the
  // call.
  ObjectValues object{index, {}};
  for (uint8_t si : subindices) {
    auto subValue = readParameter(index, si);
    if (!subValue) {
      return std::unexpected(subValue.error());
    }
    object.values.emplace(si, std::move(*subValue));
  }
  return object;
}

std::expected<void, std::string> Device::writeParameter(uint16_t index, uint8_t subindex,
                                                        const DeviceParameterValue& newValue) {
  // Phase 1, under the lock: convert the value, and settle every path that needs no bus. Only the
  // SDO download leaves this block, so a PDO stage or a cache-only write costs one lock.
  std::vector<uint8_t> bytes;
  uint16_t declaredType = 0;
  {
    const std::lock_guard<std::mutex> lock(*parametersMutex_);
    DeviceParameter* p = findParameter(index, subindex);
    if (!p) {
      return std::unexpected(std::format("device {}: parameter 0x{:04X}:{:02X} not found",
                                         slavePosition_, index, subindex));
    }
    auto encoded = p->encode(newValue);
    if (!encoded) {
      return std::unexpected(std::move(encoded.error()));
    }
    bytes = std::move(*encoded);
    declaredType = p->dataType;
    // A string or a blob longer than the object goes out as it is, because testing a drive needs
    // that. The warning is what a support log shows when the drive keeps a cut value.
    if (!isScalarDataType(p->dataType) && p->bitLength > 0 && bytes.size() * 8 > p->bitLength) {
      spdlog::warn(
          "Device {}: the value written to 0x{:04X}:{:02X} has {} bytes and the object holds {}",
          slavePosition_, index, subindex, bytes.size(), p->bitLength / 8);
    }
    // While exchanging, an output-mapped object needs no SDO download: the cell is what the RT
    // composer sends on the next cycle, so storing it is the write. isOutputMapped answers false
    // when no image is published. No health gate here, unlike the read path: our own setpoint is
    // always safe to send.
    if (processData_ && exchangesProcessData() &&
        processData_->isOutputMapped(slavePosition_, index, subindex)) {
      p->setRawValue(bytes);
      p->syncState = SyncState::Synced;
      return {};
    }
    if (!mailboxActive()) {
      p->setRawValue(bytes);
      p->syncState = SyncState::Pending;
      return {};
    }
  }

  // Phase 2, lock released: the mailbox round trip, for the same reason as readParameter's. The
  // cell keeps the value the device last confirmed until the device takes the new one. A cell that
  // took the value first would keep it after a failed download, and putting the old value back
  // could undo a concurrent write that succeeded.
  auto written = writeSdo(index, subindex, bytes);
  if (!written) {
    markTransferFailed(index, subindex, declaredType);
    return std::unexpected(written.error().message);
  }

  // Phase 3, under the lock: re-find and store. A miss or a changed data type means the dictionary
  // was re-enumerated during the download, so the bytes belong to no cell. The download still
  // happened, and its outcome is what is reported.
  const std::lock_guard<std::mutex> lock(*parametersMutex_);
  if (DeviceParameter* p = findParameter(index, subindex); p && p->dataType == declaredType) {
    p->setRawValue(bytes);
    p->syncState = SyncState::Synced;
  }
  return {};
}

void to_json(nlohmann::json& j, const Device& d) {
  j = nlohmann::json{
      {"slavePosition", d.slavePosition()},
      {"name", d.name()},
      {"productName", d.productName()},
      {"vendorId", d.vendorId()},
      {"productCode", d.productCode()},
      {"revisionNumber", d.revisionNumber()},
      {"serialNumber", d.serialNumber()},
      {"isCia402", d.isCia402()},
      {"isSomanet", isSomanetDevice(d.vendorId())},
      {"supportsEsc", d.supportsEsc()},
      {"supportsLocate", d.supportsLocate()},
      {"escType", d.escType() ? nlohmann::json(*d.escType()) : nlohmann::json(nullptr)},
      {"mailboxWriteOnce", d.mailboxWriteOnce()},
      {"parametersUnavailable", d.parametersUnavailable()},
  };
}

namespace {

// CoE Modular Device Profile object indices (ETG.5001).
constexpr uint16_t kDetectedModuleIdentList = 0xF050;    // detected (actual) modules
constexpr uint16_t kConfiguredModuleIdentList = 0xF030;  // configured (expected) modules

// Decodes the subindex-0 "number of entries" of an MDP array. Slaves encode this
// count as either UNSIGNED8 (1 byte) or UNSIGNED16 (2 bytes, little-endian).
uint16_t decodeEntryCount(std::span<const uint8_t> bytes) {
  if (bytes.size() >= 2) {
    return static_cast<uint16_t>(bytes[0] | (bytes[1] << 8));
  }
  if (bytes.size() == 1) {
    return bytes[0];
  }
  return 0;
}

}  // namespace

std::expected<int, std::string> reconcileDetectedModules(Device& device) {
  // 0xF050:00 — number of detected module slots. A slave that has no detected-module
  // list is simply not modular; treat that as "nothing to reconcile" rather than an error.
  auto count = device.readSdo(kDetectedModuleIdentList, 0x00);
  if (!count) {
    spdlog::debug("Device {}: no detected-module list (0xF050); not a modular device",
                  device.slavePosition());
    return 0;
  }
  const uint16_t slots = decodeEntryCount(*count);

  int written = 0;
  std::string failures;
  // CoE subindices are 8-bit, so there are at most 255 module slots. Capping the (wider) counter
  // at 255 both terminates — a `uint16_t sub <= 0xFFFF` guard would wrap and spin forever on a
  // device reporting 65535 — and avoids truncating the subindex argument for sub > 255.
  const unsigned slotCount = std::min<unsigned>(slots, 0xFFu);
  for (unsigned sub = 1; sub <= slotCount; ++sub) {
    auto detected = device.readSdo(kDetectedModuleIdentList, static_cast<uint8_t>(sub));
    if (!detected || detected->size() != sizeof(uint32_t)) {
      continue;
    }
    // An all-zero ident means the slot is empty — nothing detected to configure.
    bool slotEmpty =
        std::all_of(detected->begin(), detected->end(), [](uint8_t b) { return b == 0; });
    if (slotEmpty) {
      continue;
    }
    // Skip the write when the configured list already matches — keeps this idempotent.
    auto configured = device.readSdo(kConfiguredModuleIdentList, static_cast<uint8_t>(sub));
    if (configured && *configured == *detected) {
      continue;
    }
    if (auto w = device.writeSdo(kConfiguredModuleIdentList, static_cast<uint8_t>(sub), *detected);
        !w) {
      if (!failures.empty()) {
        failures += "; ";
      }
      failures += std::format("slot {}: {}", sub, w.error().message);
      continue;
    }
    const uint32_t ident = (*detected)[0] | ((*detected)[1] << 8) | ((*detected)[2] << 16) |
                           (static_cast<uint32_t>((*detected)[3]) << 24);
    spdlog::info("Device {}: module slot {} configured to detected ident {:#010x}",
                 device.slavePosition(), sub, ident);
    ++written;
  }

  if (!failures.empty()) {
    return std::unexpected(failures);
  }
  return written;
}

}  // namespace mm::node
