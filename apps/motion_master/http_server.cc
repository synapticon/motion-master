#include "http_server.h"

#include <spdlog/spdlog.h>

#include <algorithm>
#include <charconv>
#include <chrono>
#include <cstdint>
#include <ctime>
#include <expected>
#include <format>
#include <iterator>
#include <limits>
#include <map>
#include <nlohmann/json.hpp>
#include <optional>
#include <ranges>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "capture/pcap.h"
#include "capture/summary.h"
#include "cert_info.h"
#include "comm/al_status_codes.h"
#include "comm/base.h"
#include "comm/esc_registers.h"
#include "comm/ethernet_discovery.h"
#include "comm/fieldbus_driver.h"
#include "comm/foe_error_codes.h"
#include "comm/mailbox_error_codes.h"
#include "comm/object_data_types.h"
#include "comm/sdo_abort_codes.h"
#include "comm/sii.h"
#include "core/json_number.h"
#include "core/system_info.h"
#include "core/user_cache.h"
#include "etg/eni.h"
#include "etg/esi_request.h"
#include "monitoring_api.h"
#include "node/cia402_control.h"
#include "node/cia402_drive.h"
#include "node/device_manager.h"
#include "node/device_parameter.h"
#include "node/eni_collector.h"
#include "node/eni_request.h"
#include "node/firmware_package.h"
#include "node/ic_haus_registers.h"
#include "node/ic_mu_encoder.h"
#include "node/kuebler_registers.h"
#include "node/monitoring_manager.h"
#include "node/operation_modes.h"
#include "node/pdo_mapping.h"
#include "node/procedure_manager.h"
#include "node/procedure_registry.h"
#include "node/somanet_control.h"
#include "node/somanet_procedures.h"
#include "swagger_spec.h"

namespace {

// The status line to answer with when a reply from the auto-tuning process is passed through. uWS
// writes this string verbatim, so it needs the reason phrase too, and a numeric code alone will not
// do. Only the statuses that program documents are listed; anything else is forwarded with its code
// and no claim about what it means, which is more honest than mapping it to a status we invented.
std::string statusLine(int code) {
  static const std::map<int, std::string_view> kReasons{
      {200, "OK"},
      {400, "Bad Request"},
      {404, "Not Found"},
      {405, "Method Not Allowed"},
      {500, "Internal Server Error"},
  };
  const auto reason = kReasons.find(code);
  return reason == kReasons.end() ? std::to_string(code)
                                  : std::to_string(code) + " " + std::string{reason->second};
}

// Answers 409 on a route that needs an EtherCAT Slave Controller when the transport has none, as
// SPoE does. The route then says why, rather than passing on a driver error as a 500.
// A route that needs the bus refuses before it runs when no driver is open. That is the caller's
// order of calls, not a fault of the server, so it is a 409 like the other refusals here.
std::optional<mm::api::Response> driverUnavailable(const mm::node::DeviceManager& deviceManager) {
  if (deviceManager.initialised()) {
    return std::nullopt;
  }
  return mm::api::error("409 Conflict", "no driver is open — call POST /api/init first");
}

std::optional<mm::api::Response> escUnavailable(const mm::node::DeviceManager& deviceManager) {
  if (deviceManager.supportsEsc()) {
    return std::nullopt;
  }
  return mm::api::error("409 Conflict",
                        "the fieldbus transport has no EtherCAT Slave Controller, so SII, ESC "
                        "registers, distributed clocks and the ESC diagnostics do not exist over "
                        "it (SPoE)");
}

// The 404 of every route that finds no device at a bus position, so that each one names it.
mm::api::Response noDevice(uint16_t position) {
  return mm::api::notFound(std::format("no device at bus position {}", position));
}

// Runs @p fn against the device at @p position with the device set held stable for the whole call,
// answering 404 when no device holds that position.
//
// Resolves a bus position to a device, or answers 404. Every handler runs on its own worker thread
// (see mm::api::Router, which dispatches to a pool), so two requests genuinely run at once — and
// one of them may be POST /api/scan or POST /api/reset. The DeviceHandle is what makes that
// harmless: it keeps the device alive for as long as the handler holds it, and a rescan publishes a
// new device set rather than waiting for this request or invalidating its device.
//
// @p fn shapes its own Response — timed or not, JSON or bytes — because these endpoints do not
// agree on one (content negotiation, FoE's octet-stream, the 409-on-state-precondition cases). Only
// the not-found answer is common.
template <typename Fn>
mm::api::Response withDeviceOr404(mm::node::DeviceManager& deviceManager, uint16_t position,
                                  Fn&& fn) {
  const auto device = deviceManager.deviceAt(position);
  if (!device) {
    return noDevice(position);
  }
  return fn(*device);
}

// Parses the optional comma-separated "positions" query into 1-based slave positions. An absent
// or empty parameter yields an empty vector (which the device manager reads as "all devices"). On
// a malformed token it writes a 400 (with the CORS header) to @p res and returns nullopt — the
// caller must return immediately without writing a further response.
// Reads a `{"data": [byte, ...]}` body into bytes, for the endpoints that write raw bytes to a
// device. Non-throwing (allow_exceptions = false) per the no-exceptions mandate; the shape it
// replaces caught a nlohmann exception and forwarded its text, which named the JSON fault rather
// than the expected shape.
std::expected<std::vector<uint8_t>, std::string> parseByteArrayBody(const std::string& text) {
  const auto body = nlohmann::json::parse(text, nullptr, false);
  if (body.is_discarded() || !body.contains("data") || !body["data"].is_array()) {
    return std::unexpected(R"(body must be {"data": [<byte>, ...]})");
  }
  std::vector<uint8_t> data;
  data.reserve(body["data"].size());
  for (const auto& entry : body["data"]) {
    if (!entry.is_number_unsigned() || entry.get<uint64_t>() > 0xFF) {
      return std::unexpected("every entry of 'data' must be a byte value (0-255)");
    }
    data.push_back(static_cast<uint8_t>(entry.get<uint64_t>()));
  }
  return data;
}

// The optional `?positions=1,2` filter shared by the bus-wide read routes. Returns the failure
// rather than writing it, because a handler that runs off the loop has no response object to write
// to — it hands a Response back instead.
std::expected<std::vector<uint16_t>, std::string> parsePositions(const mm::api::Request& req) {
  std::vector<uint16_t> positions;
  const auto raw = req.query("positions");
  if (!raw || raw->empty()) {
    return positions;  // No filter: every discovered device.
  }
  // Every token must be a whole number with nothing around it, so "1,,2", ",1", "1, 2" and a
  // trailing "1,2," are all rejected — an empty token is not a position, and a client emitting one
  // has a bug worth reporting rather than absorbing.
  for (const auto part : std::views::split(std::string_view(*raw), ',')) {
    const auto position = mm::api::Request::parseNumber<uint16_t>(std::string_view(part));
    if (!position) {
      return std::unexpected("'positions' must be a comma-separated list of numbers, e.g. 1,2");
    }
    positions.push_back(*position);
  }
  return positions;
}

// The optional `?from=&to=` span of a process-data dump, in epoch microseconds of the server clock,
// both ends included. The device manager takes nanoseconds, so `to` covers its whole microsecond.
std::expected<mm::node::DumpRange, std::string> parseDumpRange(const mm::api::Request& req) {
  constexpr uint64_t kMaxUs = std::numeric_limits<uint64_t>::max() / 1000 - 1;
  auto readNs =
      [&req](std::string_view key) -> std::expected<std::optional<uint64_t>, std::string> {
    if (!req.query(key)) {
      return std::nullopt;
    }
    const auto us = req.queryAs<uint64_t>(key);
    if (!us || *us > kMaxUs) {
      return std::unexpected(std::format("'{}' must be a time in epoch microseconds", key));
    }
    return *us * 1000;
  };
  auto from = readNs("from");
  if (!from) {
    return std::unexpected(from.error());
  }
  auto to = readNs("to");
  if (!to) {
    return std::unexpected(to.error());
  }
  mm::node::DumpRange range{.fromNs = *from, .toNs = *to};
  if (range.toNs) {
    *range.toNs += 999;
  }
  if (range.fromNs && range.toNs && *range.fromNs > *range.toNs) {
    return std::unexpected("'from' must not be later than 'to'");
  }
  return range;
}

// The answer to a process-data dump that was not made. Only a dump with nothing in it is a matter
// of the state of the bus.
mm::api::Response dumpError(const mm::node::ProcessDataDumpError& error) {
  const bool nothing = error.kind == mm::node::ProcessDataDumpError::Kind::kNothingToDump;
  return mm::api::error(nothing ? "409 Conflict" : "500 Internal Server Error", error.message);
}

// A 404 for the first listed position that names no device, as the routes for one device answer.
// No position means every device, so there is nothing to check.
std::optional<mm::api::Response> unknownPosition(mm::node::DeviceManager& deviceManager,
                                                 const std::vector<uint16_t>& positions) {
  const auto unknown = std::ranges::find_if(positions, [&deviceManager](uint16_t position) {
    return !deviceManager.hasDevice(position);
  });
  if (unknown == positions.end()) {
    return std::nullopt;
  }
  return noDevice(*unknown);
}

// The longest wait a request may ask for. The limit keeps the value in a signed 32-bit number of
// milliseconds, which every client can send.
constexpr std::chrono::milliseconds kMaxTimeout{std::numeric_limits<int32_t>::max()};
// How long a state change waits for the devices when the request does not say.
constexpr std::chrono::milliseconds kDefaultStateTimeout{5000};

// An AL state that a client may command. The AL Control register of ETG.1000.6 knows these five,
// and bit 4 of a larger value would acknowledge an error rather than name a state.
std::optional<mm::comm::AlState> parseAlState(const nlohmann::json& value) {
  using S = mm::comm::AlState;
  const auto number = mm::core::wholeNumberUpTo(value, std::numeric_limits<uint16_t>::max());
  if (!number) {
    return std::nullopt;
  }
  for (const S state : {S::Init, S::PreOp, S::Boot, S::SafeOp, S::Op}) {
    if (*number == static_cast<uint64_t>(state)) {
      return state;
    }
  }
  return std::nullopt;
}

// The body that the three state routes share: POST /api/devices/state, .../transition and
// .../restart.
struct StateRequest {
  mm::comm::AlState state;
  std::vector<uint16_t> positions;
  std::chrono::milliseconds timeout{kDefaultStateTimeout};
};

// Parses a StateRequest, or answers 400 for a malformed body, 404 for an unknown position, and 409
// when no scan found a device or the driver refuses every state change.
std::expected<StateRequest, mm::api::Response> parseStateRequest(
    const mm::api::Request& req, mm::node::DeviceManager& deviceManager) {
  const auto body = nlohmann::json::parse(req.body(), nullptr, false);
  if (body.is_discarded() || !body.is_object() || !body.contains("state")) {
    return std::unexpected(mm::api::badRequest(R"(body must be {"state": <AL state>, ...})"));
  }
  const auto state = parseAlState(body["state"]);
  if (!state) {
    return std::unexpected(mm::api::badRequest(
        "invalid state: use 1 (INIT), 2 (PREOP), 3 (BOOT), 4 (SAFEOP), or 8 (OP)"));
  }
  auto positions = mm::core::readPositions(body, "positions");
  if (!positions) {
    return std::unexpected(mm::api::badRequest(positions.error()));
  }
  auto timeout = mm::core::readMillis(body, "timeoutMs", kDefaultStateTimeout,
                                      std::chrono::milliseconds(0), kMaxTimeout);
  if (!timeout) {
    return std::unexpected(mm::api::badRequest(timeout.error()));
  }
  StateRequest request{.state = *state, .positions = std::move(*positions), .timeout = *timeout};
  if (deviceManager.deviceSet()->devices.empty()) {
    return std::unexpected(
        mm::api::error("409 Conflict", "no devices — call POST /api/scan first"));
  }
  if (auto unknown = unknownPosition(deviceManager, request.positions); unknown) {
    return std::unexpected(std::move(*unknown));
  }
  // A driver that refuses every state change is a conflict with how the bus is configured, not a
  // failure of the request.
  if (auto refusal = deviceManager.stateChangeRefusal(); refusal) {
    return std::unexpected(mm::api::error("409 Conflict", *refusal));
  }
  return request;
}

// Each device's settled state, with whether it reached the target, and "ok" only when every device
// did, so a client never reads success while a device is stuck short of the target.
nlohmann::json stateChangeResult(const std::vector<mm::node::DeviceStateInfo>& states,
                                 mm::comm::AlState target) {
  bool allReached = true;
  nlohmann::json devices = nlohmann::json::array();
  for (const auto& info : states) {
    const bool reached = !info.error && info.alState == static_cast<uint16_t>(target);
    allReached = allReached && reached;
    nlohmann::json entry = info;
    entry["reached"] = reached;
    devices.push_back(std::move(entry));
  }
  return nlohmann::json{{"ok", allReached}, {"devices", devices}};
}

// setCorsOrigin remains for the two framework-level responses that are not Router routes: the
// OPTIONS preflight and the HTML index. Every actual API route returns a mm::api::Response, and
// the Router writes the CORS header itself.
using mm::api::setCorsOrigin;

// Maps a failed procedure operation to its status line. This translation is the whole reason
// ProcedureError is structured rather than a string: each kind tells a client to do something
// different — wait and retry, fix the address, fix the body — and doing it in one place is what
// keeps the four procedure handlers from each inventing their own mapping.
constexpr std::string_view procedureErrorStatus(mm::node::ProcedureError::Kind kind) {
  switch (kind) {
    case mm::node::ProcedureError::Kind::kBusy:
      return "409 Conflict";
    case mm::node::ProcedureError::Kind::kUnknownDevice:
    case mm::node::ProcedureError::Kind::kUnknownProcedure:
      return "404 Not Found";
    case mm::node::ProcedureError::Kind::kInvalidRequest:
      return "400 Bad Request";
  }
  return "500 Internal Server Error";
}

// Maps a failed read or write of one parameter to its status line, in one place for both routes.
constexpr std::string_view parameterErrorStatus(const mm::node::ParameterError& error) {
  switch (error.kind) {
    case mm::node::ParameterError::Kind::kUnknownDevice:
    case mm::node::ParameterError::Kind::kUnknownParameter:
      return "404 Not Found";
    case mm::node::ParameterError::Kind::kInvalidValue:
    case mm::node::ParameterError::Kind::kNotReadable:
    case mm::node::ParameterError::Kind::kNotWritable:
      return "400 Bad Request";
    case mm::node::ParameterError::Kind::kTransferFailed:
      return "500 Internal Server Error";
    case mm::node::ParameterError::Kind::kNoMailbox:
    case mm::node::ParameterError::Kind::kOutputRefused:
    case mm::node::ParameterError::Kind::kNoParameters:
      return "409 Conflict";
  }
  return "500 Internal Server Error";
}

// Maps a failed mailbox operation to its status line: the device has no mailbox in its AL state, or
// the transfer failed.
constexpr std::string_view mailboxErrorStatus(const mm::node::MailboxError& error) {
  return error.kind == mm::node::MailboxErrorKind::kNoMailbox ? "409 Conflict"
                                                              : "500 Internal Server Error";
}

// Maps a failed write of a PDO mapping to its status line.
constexpr std::string_view pdoMappingErrorStatus(const mm::node::PdoMappingError& error) {
  switch (error.kind) {
    case mm::node::PdoMappingError::Kind::kUnknownDevice:
      return "404 Not Found";
    case mm::node::PdoMappingError::Kind::kFixedMapping:
    case mm::node::PdoMappingError::Kind::kInvalidMapping:
      return "400 Bad Request";
    case mm::node::PdoMappingError::Kind::kNotPreOp:
      return "409 Conflict";
    case mm::node::PdoMappingError::Kind::kFailed:
      return "500 Internal Server Error";
  }
  return "500 Internal Server Error";
}

// Release or engage a device's brake, which differ only in which operation runs — everything around
// it (position, the optional settle, the timed call, the state read back) is identical, so the two
// routes share this rather than duplicating it. A template because the uWS response/request types
// are the loop's, deduced at the route.
// Parses the "value" field of a smart parameter-write body into a DeviceParameterValue. The exact
// numeric width does not matter here — DeviceManager::writeDeviceParameterValue converts the value
// to the parameter's declared data type, and refuses one the type cannot hold — so a JSON integer
// becomes int64/uint64, a real becomes double, a string stays a string, and an array of whole
// numbers from 0 to 255 becomes a byte vector.
std::expected<mm::node::DeviceParameterValue, std::string> parseParameterValue(
    const nlohmann::json& v) {
  if (v.is_number_unsigned()) {
    return mm::node::DeviceParameterValue{v.get<uint64_t>()};
  }
  if (v.is_number_integer()) {
    return mm::node::DeviceParameterValue{v.get<int64_t>()};
  }
  if (v.is_number_float()) {
    return mm::node::DeviceParameterValue{v.get<double>()};
  }
  if (v.is_boolean()) {
    return mm::node::DeviceParameterValue{static_cast<uint64_t>(v.get<bool>())};
  }
  if (v.is_string()) {
    return mm::node::DeviceParameterValue{v.get<std::string>()};
  }
  if (v.is_array()) {
    // Each element is checked, because a bare conversion writes 300 as 44 and 1.5 as 1.
    std::vector<uint8_t> bytes;
    bytes.reserve(v.size());
    for (std::size_t i = 0; i < v.size(); ++i) {
      const auto byte = mm::core::wholeNumberUpTo(v[i], 255);
      if (!byte) {
        return std::unexpected(std::format(
            "value[{}] is {}; each byte must be a whole number from 0 to 255", i, v[i].dump()));
      }
      bytes.push_back(static_cast<uint8_t>(*byte));
    }
    return mm::node::DeviceParameterValue{std::move(bytes)};
  }
  return std::unexpected<std::string>("unsupported value type; expected number, string, or array");
}

// Parses the first three elements of a row of a parameter list, [slavePosition, index, subindex].
// The caller has checked the length of the row.
std::expected<mm::node::DeviceParameterValueRead, std::string> parseParameterAddress(
    const nlohmann::json& row) {
  const auto position = mm::core::wholeNumberUpTo(row[0], std::numeric_limits<uint16_t>::max());
  const auto index = mm::core::wholeNumberUpTo(row[1], std::numeric_limits<uint16_t>::max());
  const auto subindex = mm::core::wholeNumberUpTo(row[2], std::numeric_limits<uint8_t>::max());
  if (!position || !index || !subindex) {
    return std::unexpected<std::string>(
        "slavePosition and index must be whole numbers from 0 to 65535, and subindex from 0 to "
        "255");
  }
  return mm::node::DeviceParameterValueRead{.slavePosition = static_cast<uint16_t>(*position),
                                            .index = static_cast<uint16_t>(*index),
                                            .subindex = static_cast<uint8_t>(*subindex)};
}

// Parses a POST /api/devices/parameters/read body, an array of [slavePosition, index, subindex]
// rows. Returns the first shape problem as an error.
std::expected<std::vector<mm::node::DeviceParameterValueRead>, std::string> parseParameterReads(
    const nlohmann::json& body) {
  if (!body.is_array()) {
    return std::unexpected<std::string>(
        "expected an array of [slavePosition, index, subindex] entries");
  }
  std::vector<mm::node::DeviceParameterValueRead> reads;
  reads.reserve(body.size());
  for (const auto& row : body) {
    if (!row.is_array() || row.size() != 3) {
      return std::unexpected<std::string>("each entry must be [slavePosition, index, subindex]");
    }
    auto read = parseParameterAddress(row);
    if (!read) {
      return std::unexpected(read.error());
    }
    reads.push_back(*read);
  }
  return reads;
}

// Parses a POST /api/devices/parameters/write body, an array of [slavePosition, index, subindex,
// value] rows. The value is anything parseParameterValue accepts, and the node layer converts it to
// the declared type of the object. Returns the first shape problem as an error.
std::expected<std::vector<mm::node::DeviceParameterValueWrite>, std::string> parseParameterWrites(
    const nlohmann::json& body) {
  if (!body.is_array()) {
    return std::unexpected<std::string>(
        "expected an array of [slavePosition, index, subindex, value] entries");
  }
  std::vector<mm::node::DeviceParameterValueWrite> writes;
  writes.reserve(body.size());
  for (const auto& row : body) {
    if (!row.is_array() || row.size() != 4) {
      return std::unexpected<std::string>(
          "each entry must be [slavePosition, index, subindex, value]");
    }
    const auto address = parseParameterAddress(row);
    if (!address) {
      return std::unexpected(address.error());
    }
    auto value = parseParameterValue(row[3]);
    if (!value) {
      return std::unexpected(value.error());
    }
    writes.push_back(mm::node::DeviceParameterValueWrite{.slavePosition = address->slavePosition,
                                                         .index = address->index,
                                                         .subindex = address->subindex,
                                                         .value = std::move(*value)});
  }
  return writes;
}

// Parses one direction ("outputs"/"inputs") of a PDO-mapping body into mapping objects. Each object
// is {"pdoIndex": N, "entries": [{"index": N, "subindex": N, "bitLength": N}, ...]}. Numbers are
// decimal unsigned and range-checked to their CoE field widths (pdoIndex/index 16-bit, subindex and
// bitLength 8-bit). Returns the first shape/range problem as an error.
std::expected<std::vector<mm::node::PdoMappingObject>, std::string> parsePdoMappingObjects(
    const nlohmann::json& arr, const std::string& dir) {
  if (!arr.is_array()) {
    return std::unexpected<std::string>("\"" + dir + "\" must be an array of mapping objects");
  }
  std::vector<mm::node::PdoMappingObject> objects;
  objects.reserve(arr.size());
  for (const auto& o : arr) {
    if (!o.is_object() || !o.contains("pdoIndex") || !o.contains("entries")) {
      return std::unexpected<std::string>("each " + dir +
                                          " object must have \"pdoIndex\" and \"entries\"");
    }
    const auto& idx = o.at("pdoIndex");
    const auto& entries = o.at("entries");
    if (!idx.is_number_unsigned() || idx.get<uint64_t>() > 0xFFFF) {
      return std::unexpected<std::string>(dir + " pdoIndex must be a 16-bit unsigned integer");
    }
    if (!entries.is_array()) {
      return std::unexpected<std::string>(dir + " entries must be an array");
    }
    mm::node::PdoMappingObject obj;
    obj.pdoIndex = idx.get<uint16_t>();
    obj.entries.reserve(entries.size());
    for (const auto& e : entries) {
      if (!e.is_object() || !e.contains("index") || !e.contains("subindex") ||
          !e.contains("bitLength")) {
        return std::unexpected<std::string>(
            "each " + dir + " entry must have \"index\", \"subindex\", and \"bitLength\"");
      }
      const auto& ei = e.at("index");
      const auto& es = e.at("subindex");
      const auto& eb = e.at("bitLength");
      if (!ei.is_number_unsigned() || ei.get<uint64_t>() > 0xFFFF || !es.is_number_unsigned() ||
          es.get<uint64_t>() > 0xFF || !eb.is_number_unsigned() || eb.get<uint64_t>() > 0xFF) {
        return std::unexpected<std::string>(
            dir + " entry fields out of range (index 0-65535, subindex 0-255, bitLength 0-255)");
      }
      obj.entries.push_back({.index = ei.get<uint16_t>(),
                             .subindex = es.get<uint8_t>(),
                             .bitLength = eb.get<uint8_t>()});
    }
    objects.push_back(std::move(obj));
  }
  return objects;
}

// Parses a PUT /api/devices/:slavePosition/pdo-mapping body into a PdoMapping. The body is
// {"outputs": [...], "inputs": [...]}; both directions must be present (an empty array clears that
// sync manager's assignment, so an omitted key would be an accidental wipe and is rejected). Deeper
// validation (PREOP, per-object counts, read-back) is the node layer's job.
std::expected<mm::node::PdoMapping, std::string> parseDevicePdoMapping(const nlohmann::json& body) {
  if (!body.is_object() || !body.contains("outputs") || !body.contains("inputs")) {
    return std::unexpected<std::string>(
        "expected an object with \"outputs\" and \"inputs\" arrays");
  }
  auto outputs = parsePdoMappingObjects(body.at("outputs"), "outputs");
  if (!outputs) {
    return std::unexpected(outputs.error());
  }
  auto inputs = parsePdoMappingObjects(body.at("inputs"), "inputs");
  if (!inputs) {
    return std::unexpected(inputs.error());
  }
  mm::node::PdoMapping mapping;
  mapping.outputs = std::move(*outputs);
  mapping.inputs = std::move(*inputs);
  return mapping;
}

// Serialises a process-data watchdog configuration. timeoutMs is the human unit the UI edits;
// timeoutNs and the raw divider/ticks expose the exact programmed value (the timeout is rounded
// to the device's watchdog tick base).
nlohmann::json watchdogJson(uint16_t slavePosition, const mm::comm::ProcessDataWatchdogConfig& wd) {
  return {{"slavePosition", slavePosition},
          {"enabled", wd.enabled},
          {"running", wd.running},
          {"timeoutNs", wd.timeout.count()},
          {"timeoutMs", static_cast<double>(wd.timeout.count()) / 1e6},
          {"divider", wd.divider},
          {"ticks", wd.ticks}};
}

// Formats a system_clock time_point as an ISO 8601 UTC timestamp (e.g. "2026-08-01T00:00:00Z").
std::string toIso8601Utc(std::chrono::system_clock::time_point tp) {
  const std::time_t t = std::chrono::system_clock::to_time_t(tp);
  std::tm tm{};
#ifdef _WIN32
  gmtime_s(&tm, &t);
#else
  gmtime_r(&t, &tm);
#endif
  char buf[32];
  std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &tm);
  return buf;
}

// Builds the GET /api/cert body from a parsed certificate and the path it was read from.
// daysRemaining is whole days until notAfter (negative once expired); expiresSoon trips inside
// the kCertExpiringSoonDays window so the PWA can prompt the user to download a fresh release.
nlohmann::json certInfoJson(const mm::CertInfo& info, const std::string& path) {
  const auto now = std::chrono::system_clock::now();
  const auto daysRemaining =
      std::chrono::duration_cast<std::chrono::hours>(info.notAfter - now).count() / 24;
  const bool expired = now >= info.notAfter;
  auto chain = nlohmann::json::array();
  std::transform(info.chain.begin(), info.chain.end(), std::back_inserter(chain),
                 [](const auto& link) {
                   return nlohmann::json{{"subject", link.subject},
                                         {"issuer", link.issuer},
                                         {"organization", link.organization},
                                         {"issuerOrganization", link.issuerOrganization}};
                 });
  return {{"path", path},
          {"subject", info.subject},
          {"issuer", info.issuer},
          {"dnsNames", info.dnsNames},
          {"notBefore", toIso8601Utc(info.notBefore)},
          {"notAfter", toIso8601Utc(info.notAfter)},
          {"daysRemaining", daysRemaining},
          {"expired", expired},
          {"expiresSoon", expired || daysRemaining < mm::kCertExpiringSoonDays},
          {"chain", chain}};
}

/// The path component of a `/api/user-cache/...` URL, relative to the cache root.
///
/// uWS hands the raw, still percent-encoded URL, so a file called `v5.6.6 (rev 2).xml` arrives as
/// `v5.6.6%20(rev%202).xml` — decoded so the name on disk is the name the user chose. Decoding
/// cannot introduce a traversal that @c UserCache::resolve would miss: resolve() validates the
/// *decoded* path, so a `%2e%2e` spelling of `..` is rejected exactly like the literal one.
std::string userCacheRelPath(std::string_view url) {
  constexpr std::string_view kPrefix = "/api/user-cache/";
  return mm::api::percentDecode(url.starts_with(kPrefix) ? url.substr(kPrefix.size()) : url);
}

}  // namespace

HttpServer::HttpServer(Config config, mm::node::DeviceManager& deviceManager,
                       mm::node::MonitoringManager& monitoringManager,
                       mm::node::ProcedureRegistry& procedureRegistry,
                       mm::core::UserCache& userCache)
    : config_(std::move(config)),
      origins_(config_.corsOrigins, "HTTP"),
      deviceManager_(deviceManager),
      monitoringManager_(monitoringManager),
      procedureRegistry_(procedureRegistry),
      userCache_(userCache) {}

HttpServer::~HttpServer() {
  stop();
  // stop() returns early when running_ was already false (listen failed), leaving thread_ joinable.
  if (thread_.joinable()) {
    thread_.join();
  }
}

void HttpServer::addRoutes(mm::api::RegisterRoutesFn module) {
  if (running_.load()) {
    spdlog::warn("HttpServer::addRoutes called after start(); the module will not be registered");
    return;
  }
  routeModules_.push_back(std::move(module));
}

bool HttpServer::start() {
  bool expected = false;
  if (!running_.compare_exchange_strong(expected, true)) {
    return true;  // already running
  }
  thread_ = std::thread([this]() { run(); });
  // Block until the listen callback fires on the loop thread, so start() reports the bind outcome
  // synchronously to the composition root (which treats a failure as fatal).
  return listenResult_.get_future().get();
}

void HttpServer::stop() {
  bool expected = true;
  if (!running_.compare_exchange_strong(expected, false)) {
    return;
  }

  auto* loop = loop_.load();
  if (loop) {
    // Close dispatch before draining, and do it *on the loop thread*. Draining first and closing
    // afterwards looks equivalent and is not: the loop goes on accepting while the pool drains, so
    // a request arriving in that window would start a fresh worker after wait() had already
    // returned — and that worker would defer its response onto a loop whose thread had since
    // exited, which is a use-after-free rather than a late reply. Because the Router dispatches on
    // this same thread, a store made here totally orders against every dispatch: once it runs,
    // nothing more can enter the pool, and what is already there is exactly what the drain covers.
    //
    // Blocking on the round trip is safe for the same reason the Router exists: no handler runs on
    // the loop thread any more, so the only thing between us and this callback is other deferred
    // writes. Bounded even so, since a caller racing stop() against a failed listen could otherwise
    // wait on a loop that is already gone.
    std::promise<void> dispatchClosed;
    loop->defer([this, &dispatchClosed]() {
      stopping_.store(true, std::memory_order_relaxed);
      dispatchClosed.set_value();
    });
    if (dispatchClosed.get_future().wait_for(std::chrono::seconds(5)) !=
        std::future_status::ready) {
      spdlog::warn("HTTP server loop did not acknowledge shutdown; closing anyway");
    }
  }

  // Before the loop: a worker finishing its device work defers the response onto the loop, so the
  // loop must still be there to receive it. purge() drops what did not start (those responses die
  // with the connections the loop is about to close anyway, and waiting out a queue of mailbox
  // timeouts would make shutdown crawl); wait() then blocks until nothing is still running, which
  // is the guarantee that matters — no worker is left holding a response or about to defer onto a
  // loop that is gone.
  pool_.purge();
  pool_.wait();

  if (loop) {
    // App::close() closes the listen socket *and* every regular socket (incl. idle HTTP keep-alive
    // connections); each lands on the loop's closed_head queue and is freed on the next loop_post,
    // dropping num_polls so us_loop_run() exits. Manually closing only the listen socket would
    // leave keep-alive connections alive, blocking the loop until each hits its idle timeout —
    // hanging shutdown for minutes after a client talked to the API.
    loop->defer([this]() {
      if (auto* app = app_.load()) {
        app->close();
      }
    });
  }

  if (thread_.joinable()) {
    thread_.join();
  }
}

void HttpServer::run() {
  loop_.store(uWS::Loop::get());

  uWS::SSLApp app{uWS::SocketContextOptions{
      .key_file_name = config_.keyFile.c_str(),
      .cert_file_name = config_.certFile.c_str(),
  }};
  app_.store(&app);

  // Every route goes through the Router, which runs its handler on the worker pool rather than on
  // this loop, so a device operation that takes seconds cannot stall every other request. Only the
  // CORS preflight below is registered on `app` directly.
  mm::api::Router router(app, loop_.load(), pool_, stopping_, origins_);

  // The Console polls this continuously for the sidebar's AL-state badge, and it takes the driver's
  // control-plane lock — so on the loop thread it stalled every request behind it for the length of
  // a firmware transfer.
  router.get("/api/devices/state", [this](const mm::api::Request& req) -> mm::api::Response {
    if (auto refused = driverUnavailable(deviceManager_); refused) {
      return *refused;
    }
    auto positions = parsePositions(req);
    if (!positions) {
      return mm::api::badRequest(positions.error());
    }
    if (auto unknown = unknownPosition(deviceManager_, *positions); unknown) {
      return *unknown;
    }
    return mm::api::timed([this, &positions] { return deviceManager_.deviceStates(*positions); });
  });

  // The poll a client watches a running procedure through. It takes the bus lock (shared) to decide
  // applicability, so a procedure holding that lock exclusively for a state transition would
  // otherwise freeze the very page reporting its progress.
  router.get("/api/devices/:slavePosition/procedures",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               auto listings = procedureRegistry_.list(*position);
               if (!listings) {
                 return mm::api::error(std::string(procedureErrorStatus(listings.error().kind)),
                                       listings.error().message);
               }
               return mm::api::json(nlohmann::json(*listings));
             });

  // ── Server, certificate and reference tables ────────────────────────────────────────────────
  // Static or near-static, but registered through the Router like everything else: one shape per
  // route means no per-endpoint judgement about whether it is "cheap enough" to run on the loop,
  // and no way for one to quietly acquire a blocking call later.
  router.get("/api/swagger.yml", [](const mm::api::Request&) {
    // Embedded at build time (swagger_spec.h). A client fetches it to resolve the API of the
    // running server. The registered type is application/yaml (RFC 9512), but Chrome downloads a
    // file of that type even with Content-Disposition: inline. A person who opens this address
    // wants to read the spec, and Chrome shows text/yaml in the tab. No client reads the type.
    auto response = mm::api::bytes("text/yaml; charset=utf-8", std::string(mm::kSwaggerYml));
    response.headers.emplace_back("Content-Disposition", "inline");
    return response;
  });

  router.get("/api/network-adapters", [](const mm::api::Request& req) {
    const auto wiredOnly = req.queryFlag("wiredOnly");
    if (!wiredOnly) {
      return mm::api::badRequest(wiredOnly.error());
    }
    auto networkAdapters = mm::comm::enumerateNetworkAdapters();
    if (*wiredOnly) {
      std::erase_if(networkAdapters, [](const mm::comm::NetworkAdapter& a) { return !a.wired; });
    }
    return mm::api::json(nlohmann::json(networkAdapters));
  });

  // Waits for the whole discovery time, up to a minute, on a pool thread. It opens no connection to
  // a device and takes no lock of the fieldbus, so it runs beside a SPoE or SOEM driver on the same
  // network adapter.
  router.get("/api/ethernet/discovery", [](const mm::api::Request& req) {
    const auto networkAdapter = req.query("networkAdapter");
    if (!networkAdapter || networkAdapter->empty()) {
      return mm::api::badRequest("'networkAdapter' is required");
    }
    auto duration = mm::comm::kDefaultDiscoveryDuration;
    if (req.query("durationMs")) {
      const auto durationMs = req.queryAs<uint32_t>("durationMs");
      if (!durationMs) {
        return mm::api::badRequest("'durationMs' must be a number of milliseconds");
      }
      duration = std::chrono::milliseconds(*durationMs);
    }
    if (auto why = mm::comm::checkDiscoveryDuration(duration)) {
      return mm::api::badRequest(*why);
    }
    if (auto resolved = mm::comm::resolveNetworkAdapter(*networkAdapter); !resolved) {
      return mm::api::notFound(resolved.error());
    }
    return mm::api::respond(mm::comm::discoverEthernetDevices(*networkAdapter, duration));
  });

  router.get("/api/version", [this](const mm::api::Request&) {
    return mm::api::json(nlohmann::json{{"version", config_.version}});
  });

  router.get("/api/config",
             [this](const mm::api::Request&) { return mm::api::json(config_.startedConfig); });

  router.get("/api/system-info", [](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(mm::core::collectSystemInfo()));
  });

  router.get("/api/cert", [this](const mm::api::Request&) {
    auto info = mm::readCertInfo(config_.certFile);
    if (!info) {
      return mm::api::error("500 Internal Server Error", info.error());
    }
    return mm::api::json(certInfoJson(*info, config_.certFile));
  });

  // A ~1 s network fetch. It used to block every other request for its duration; off the loop it
  // is simply a slow endpoint, which is what it always should be.
  router.post("/api/cert/refresh", [this](const mm::api::Request&) {
    if (!config_.refreshCert) {
      return mm::api::error("501 Not Implemented", "certificate refresh is not configured");
    }
    if (auto r = config_.refreshCert(); !r) {
      return mm::api::error("500 Internal Server Error", r.error());
    }
    // The fresh cert is on disk, but uSockets bound the old one at listen — restart to apply.
    auto info = mm::readCertInfo(config_.certFile);
    nlohmann::json body = info ? certInfoJson(*info, config_.certFile) : nlohmann::json::object();
    body["restartRequired"] = true;
    return mm::api::json(body);
  });

  // Auto-tuning runs in a separate process, and these three routes are the whole surface: one
  // forwards a call, one says whether there is anything to forward to, and one serves that
  // process's own API description.
  //
  // The forwarding route passes the reply through untouched, status and body. That is not laziness:
  // the auto-tuning program answers a rejected input with 200 and an `error` property, keeping 4xx
  // and 5xx for a malformed request, an unknown function name and a routine that threw. Rewriting
  // any of that here would either lose the distinction or invent one.
  router.get("/api/auto-tuning", [this](const mm::api::Request&) {
    if (!config_.autoTuningStatus) {
      return mm::api::json(mm::auto_tuning::Status{});
    }
    return mm::api::json(config_.autoTuningStatus());
  });

  router.post("/api/auto-tuning/run", [this](const mm::api::Request& req) {
    if (!config_.runAutoTuning) {
      return mm::api::error("503 Service Unavailable",
                            "auto-tuning is not running — see GET /api/auto-tuning");
    }
    // The one function that is not forwarded. "exit" stops the process, and Motion Master starts it
    // once at startup and never again — so one client could end auto-tuning for every other one,
    // and the only cure would be a restart of the server. A body that does not parse is forwarded
    // as it is: the auto-tuning program rejects it with a message about its own request format,
    // which is more use than one invented here.
    const auto request = nlohmann::json::parse(req.body(), nullptr, false);
    if (request.is_object() && request.value("run", std::string{}) == "exit") {
      return mm::api::badRequest(
          "auto-tuning cannot be shut down through this endpoint — every other client depends on "
          "it, and Motion Master starts it only at startup");
    }
    auto reply = config_.runAutoTuning(req.body());
    if (!reply) {
      // The process is on loopback, so a request that gets no answer means it died. That is a
      // failure of this server's own dependency, which is what 502 says.
      return mm::api::error("502 Bad Gateway", reply.error());
    }
    mm::api::Response response;
    response.status = statusLine(reply->status);
    response.contentType = "application/json";
    response.body = std::move(reply->body);
    return response;
  });

  router.get("/api/auto-tuning/swagger.yml", [this](const mm::api::Request&) {
    if (!config_.autoTuningSpec) {
      return mm::api::error("503 Service Unavailable",
                            "auto-tuning is not running — see GET /api/auto-tuning");
    }
    auto reply = config_.autoTuningSpec();
    if (!reply) {
      return mm::api::error("502 Bad Gateway", reply.error());
    }
    mm::api::Response response;
    response.status = statusLine(reply->status);
    response.contentType = "application/yaml";
    response.body = std::move(reply->body);
    return response;
  });

  router.get("/api/log", [this](const mm::api::Request&) {
    auto lines = config_.getLog ? config_.getLog() : std::vector<std::string>{};
    std::string body;
    for (const auto& line : lines) {
      body += line;
      body += '\n';
    }
    return mm::api::bytes("text/plain; charset=utf-8", std::move(body));
  });

  router.get("/api/meta/esc-registers", [](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(mm::comm::kEscRegisters));
  });
  router.get("/api/meta/al-status-codes", [](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(mm::comm::kAlStatusCodes));
  });
  router.get("/api/meta/foe-error-codes", [](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(mm::comm::kFoeErrorCodes));
  });
  router.get("/api/meta/sdo-abort-codes", [](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(mm::comm::kSdoAbortCodes));
  });
  router.get("/api/meta/ic-haus-registers", [](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(mm::node::somanet::icHausRegisterSpaces()));
  });
  router.get("/api/meta/kuebler-registers", [](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(mm::node::somanet::kKueblerRegisters));
  });
  router.get("/api/meta/mailbox-error-codes", [](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(mm::comm::kMailboxErrorCodes));
  });

  // ── Bus-level reads and the game loop ───────────────────────────────────────────────────────
  router.get("/api/devices/diagnostics", [this](const mm::api::Request& req) -> mm::api::Response {
    if (auto refused = driverUnavailable(deviceManager_); refused) {
      return *refused;
    }
    if (auto refused = escUnavailable(deviceManager_); refused) {
      return *refused;
    }
    auto positions = parsePositions(req);
    if (!positions) {
      return mm::api::badRequest(positions.error());
    }
    if (auto unknown = unknownPosition(deviceManager_, *positions); unknown) {
      return *unknown;
    }
    return mm::api::timed(
        [this, &positions] { return deviceManager_.deviceDiagnostics(*positions); });
  });

  router.get("/api/dc-sync", [this](const mm::api::Request& req) -> mm::api::Response {
    if (auto refused = driverUnavailable(deviceManager_); refused) {
      return *refused;
    }
    if (auto refused = escUnavailable(deviceManager_); refused) {
      return *refused;
    }
    auto positions = parsePositions(req);
    if (!positions) {
      return mm::api::badRequest(positions.error());
    }
    if (auto unknown = unknownPosition(deviceManager_, *positions); unknown) {
      return *unknown;
    }
    return mm::api::timed([this, &positions] { return deviceManager_.dcSync(*positions); });
  });

  // ── Captures ─────────────────────────────────────────────────────────────────────────────────
  // A capture is the capture program run once, by the server, on the network adapter the bus is on.
  // file lands in the user cache under captures/, so the user-cache routes list, download and
  // delete it, and the summary is computed here from the file, which is also how a pcap that a
  // user put into captures/ by hand gets its summary.
  // The capture body: an optional JSON object with a `networkAdapter` and a number of `seconds`,
  // where the network adapter defaults to the network adapter of the bus.
  struct CaptureRequest {
    std::string networkAdapter;
    int seconds = 0;
  };
  const auto readCaptureRequest =
      [this](const mm::api::Request& req, int defaultSeconds, int maxSeconds,
             std::string_view why) -> std::expected<CaptureRequest, mm::api::Response> {
    nlohmann::json body = nlohmann::json::object();
    if (!req.body().empty()) {
      body = nlohmann::json::parse(req.body(), nullptr, false);
      if (body.is_discarded() || !body.is_object()) {
        return std::unexpected(mm::api::badRequest("body must be a JSON object"));
      }
    }
    CaptureRequest request{body.value("networkAdapter", std::string{}),
                           body.value("seconds", defaultSeconds)};
    if (request.seconds < 1 || request.seconds > maxSeconds) {
      return std::unexpected(mm::api::badRequest(
          std::format("seconds must be between 1 and {}; {}", maxSeconds, why)));
    }
    if (request.networkAdapter.empty()) {
      request.networkAdapter = deviceManager_.networkAdapter();
    }
    if (request.networkAdapter.empty()) {
      return std::unexpected(mm::api::error(
          "409 Conflict",
          "no network adapter to capture on: bring a bus up with POST /api/init, "
          "or name one in the body as `networkAdapter`. SPoE sends no EtherCAT frames, "
          "so there is nothing to capture over it"));
    }
    return request;
  };
  const auto captureError = [](const mm::CaptureError& e) -> mm::api::Response {
    switch (e.kind) {
      case mm::CaptureError::Kind::kBusy:
      case mm::CaptureError::Kind::kNotRunning:
        return mm::api::error("409 Conflict", e.message);
      case mm::CaptureError::Kind::kNotSupported:
        return mm::api::error("501 Not Implemented", e.message);
      case mm::CaptureError::Kind::kFailed:
        break;
    }
    return mm::api::error("500 Internal Server Error", e.message);
  };
  // The path of a capture file relative to the user cache, and its summary.
  const auto captureResult =
      [this](
          const std::filesystem::path& file) -> std::expected<nlohmann::json, mm::api::Response> {
    auto records = mm::capture::readPcap(file);
    if (!records) {
      return std::unexpected(mm::api::error("500 Internal Server Error", records.error()));
    }
    std::error_code ec;
    const auto rel = std::filesystem::relative(file, userCache_.root(), ec);
    return nlohmann::json{{"path", ec ? file.generic_string() : rel.generic_string()},
                          {"summary", mm::capture::summarise(*records)}};
  };

  router.post("/api/captures",
              [this, readCaptureRequest, captureError,
               captureResult](const mm::api::Request& req) -> mm::api::Response {
                if (!config_.runCapture) {
                  return mm::api::statusOnly("501 Not Implemented");
                }
                auto request = readCaptureRequest(
                    req, 30, 300,
                    "a capture of a fixed length is a measurement a person starts, not a recorder");
                if (!request) {
                  return request.error();
                }
                auto file = config_.runCapture(request->networkAdapter, request->seconds);
                if (!file) {
                  return captureError(file.error());
                }
                auto body = captureResult(*file);
                if (!body) {
                  return body.error();
                }
                (*body)["networkAdapter"] = request->networkAdapter;
                (*body)["seconds"] = request->seconds;
                return mm::api::json(*body);
              });

  // A capture with no fixed length: started before a span of work and stopped after it, so a
  // client records exactly that span. The capture program runs on its own, so a reset, a scan or
  // an AL state change in between does not end it.
  router.post(
      "/api/captures/start",
      [this, readCaptureRequest, captureError](const mm::api::Request& req) -> mm::api::Response {
        if (!config_.startCapture) {
          return mm::api::statusOnly("501 Not Implemented");
        }
        auto request = readCaptureRequest(req, 600, 3600,
                                          "the limit ends a capture that a client never stops");
        if (!request) {
          return request.error();
        }
        auto file = config_.startCapture(request->networkAdapter, request->seconds);
        if (!file) {
          return captureError(file.error());
        }
        std::error_code ec;
        const auto rel = std::filesystem::relative(*file, userCache_.root(), ec);
        return mm::api::json(
            nlohmann::json{{"path", ec ? file->generic_string() : rel.generic_string()},
                           {"networkAdapter", request->networkAdapter},
                           {"seconds", request->seconds}});
      });

  router.post("/api/captures/stop",
              [this, captureError, captureResult](const mm::api::Request&) -> mm::api::Response {
                if (!config_.stopCapture) {
                  return mm::api::statusOnly("501 Not Implemented");
                }
                auto file = config_.stopCapture();
                if (!file) {
                  return captureError(file.error());
                }
                auto body = captureResult(*file);
                if (!body) {
                  return body.error();
                }
                return mm::api::json(*body);
              });

  router.get("/api/captures/*", [this](const mm::api::Request& req) -> mm::api::Response {
    constexpr std::string_view kPrefix = "/api/captures/";
    const std::string_view url = req.url();
    const std::string name =
        mm::api::percentDecode(url.starts_with(kPrefix) ? url.substr(kPrefix.size()) : url);
    const std::string relPath = "captures/" + name;
    auto data = userCache_.read(relPath);
    if (!data) {
      return mm::api::error("404 Not Found", data.error());
    }
    auto records = mm::capture::parsePcap(*data);
    if (!records) {
      return mm::api::badRequest(relPath + " is " + records.error());
    }
    return mm::api::json(
        nlohmann::json{{"path", relPath}, {"summary", mm::capture::summarise(*records)}});
  });

  router.get("/api/devices", [this](const mm::api::Request&) {
    // The handle keeps the devices alive while they are converted; a scan publishes a new set.
    const auto set = deviceManager_.deviceSet();
    return mm::api::json(nlohmann::json(set->devices));
  });

  router.get("/api/process-image", [this](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(deviceManager_.processImageInfo()));
  });

  router.get("/api/bus-config", [this](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(deviceManager_.busConfig()));
  });

  router.get("/api/game-loop", [this](const mm::api::Request&) -> mm::api::Response {
    if (!config_.getGameLoopHealth) {
      return mm::api::error("501 Not Implemented", "game-loop health is not configured");
    }
    return mm::api::json(nlohmann::json(config_.getGameLoopHealth()));
  });

  router.put("/api/game-loop", [this](const mm::api::Request& req) -> mm::api::Response {
    if (!config_.setGameLoopPeriod) {
      return mm::api::error("501 Not Implemented", "game-loop control is not configured");
    }
    // parse(..., allow_exceptions = false) rather than a try/catch: the no-exceptions mandate, and
    // a discarded value says everything a caught exception would.
    const auto body = nlohmann::json::parse(req.body(), nullptr, false);
    if (body.is_discarded() || !body.contains("periodUs")) {
      return mm::api::badRequest("body must be {\"periodUs\": <microseconds>}");
    }
    // A value that is no uint32_t reads as 0, which the check below refuses. A period that is too
    // short for the host passes, because it shows in skippedCycles.
    const auto periodUs = static_cast<uint32_t>(
        mm::core::wholeNumberUpTo(body["periodUs"], std::numeric_limits<uint32_t>::max())
            .value_or(0));
    if (auto valid = validateGameLoopPeriod(periodUs); !valid) {
      return mm::api::badRequest(valid.error());
    }
    if (auto applied = config_.setGameLoopPeriod(periodUs); !applied) {
      return mm::api::error("500 Internal Server Error", applied.error());
    }
    return mm::api::json(nlohmann::json(config_.getGameLoopHealth()));
  });

  router.get("/api/devices/:slavePosition",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               return withDeviceOr404(deviceManager_, *position, [](mm::node::Device& device) {
                 return mm::api::json(nlohmann::json(device));
               });
             });

  // ── Offline tools: no device, no bus ────────────────────────────────────────────────────────
  // Off the loop for a different reason from the device endpoints: these are CPU-bound rather than
  // I/O-bound, and an ESI parse of a megabyte-scale file is seconds of work that used to run on the
  // loop thread. The Tools pages use them to inspect files with no hardware present.
  router.post("/api/sii/parse", [](const mm::api::Request& req) -> mm::api::Response {
    std::span<const uint8_t> bytes{reinterpret_cast<const uint8_t*>(req.body().data()),
                                   req.body().size()};
    auto parsed = mm::comm::parseSii(bytes);
    if (!parsed) {
      return mm::api::badRequest(parsed.error());
    }
    return mm::api::json(nlohmann::json(*parsed));
  });

  // Decodes a SOMANET firmware package filename into its five fields (Hardware description
  // specification 3.4.2) and, where the descriptor is numeric, its product id, version, key and
  // fieldbus. A GET with a query rather than a POST with a body: unlike its two siblings there is
  // no file to upload, only a short string. The same decoder firmware installation uses to decide
  // whether a package can be cached, so what this reports is what that will do.
  router.get("/api/firmware-package-name", [](const mm::api::Request& req) -> mm::api::Response {
    const auto filename = req.query("filename");
    if (!filename || filename->empty()) {
      return mm::api::badRequest("a 'filename' query parameter is required");
    }
    auto name = mm::node::parseFirmwarePackageName(*filename);
    if (!name) {
      // The grammar it missed, not a bare rejection: this is a tool whose whole job is to say what
      // a name means, so "why not" is the useful half of a negative answer.
      return mm::api::badRequest(name.error());
    }
    return mm::api::json(nlohmann::json(*name));
  });

  // The entries of a cached firmware package, each with the place an install sends it. A client
  // reads it to offer the extra files of a package before an install. A GET with a query, like
  // /api/firmware-package-name, because the input is a filename. The package lives in the user
  // cache, which has its own routes to upload, download and delete it.
  router.get("/api/firmware-package-entries", [](const mm::api::Request& req) -> mm::api::Response {
    const auto filename = req.query("filename");
    if (!filename || filename->empty()) {
      return mm::api::badRequest("a 'filename' query parameter is required");
    }
    auto entries = mm::node::listCachedFirmwarePackageEntries(*filename);
    if (!entries) {
      return mm::api::badRequest(entries.error());
    }
    if (!*entries) {
      return mm::api::notFound(std::format("'{}' is not in the firmware cache", *filename));
    }
    return mm::api::json(nlohmann::json{{"entries", **entries}});
  });

  // Decodes a .hardware_description supplied in the body — the same parse a device read uses, so a
  // file saved from one device can be inspected with no hardware present at all.
  router.post("/api/hardware-description/parse",
              [](const mm::api::Request& req) -> mm::api::Response {
                auto description = mm::node::parseHardwareDescription(req.body());
                if (!description) {
                  return mm::api::badRequest(description.error());
                }
                return mm::api::json(nlohmann::json(*description));
              });

  // Decodes an iC-MU encoder status word, the value of 0x2111:04 or 0x2113:04. A query, like
  // /api/firmware-package-name, because the input is one number.
  router.get("/api/ic-mu-encoder-status", [](const mm::api::Request& req) -> mm::api::Response {
    const auto text = req.query("encoderStatus");
    if (!text || text->empty()) {
      return mm::api::badRequest("an 'encoderStatus' query parameter is required");
    }
    auto value = mm::node::somanet::parseIcMuEncoderStatus(*text);
    if (!value) {
      return mm::api::badRequest(value.error());
    }
    return mm::api::json(
        nlohmann::json{{"encoderStatus", *value},
                       {"encoderStatusBits", mm::node::somanet::decodeIcMuEncoderStatus(*value)}});
  });

  // Decodes an iC-MU restore file supplied in the body, the circulo_integrated_encoder_<port>
  // _config.bin a configuration writes. Binary, like /api/integro-variant/parse.
  router.post("/api/ic-mu-restore-file/parse",
              [](const mm::api::Request& req) -> mm::api::Response {
                std::span<const uint8_t> bytes{reinterpret_cast<const uint8_t*>(req.body().data()),
                                               req.body().size()};
                auto entries = mm::node::somanet::parseIcMuRestoreFile(bytes);
                if (!entries) {
                  return mm::api::badRequest(entries.error());
                }
                return mm::api::json(nlohmann::json{{"entries", *entries}});
              });

  // Decodes a .variant supplied in the body. Binary rather than text, hence a POST with bytes like
  // /api/sii/parse rather than a query like /api/firmware-package-name.
  router.post("/api/integro-variant/parse", [](const mm::api::Request& req) -> mm::api::Response {
    std::span<const uint8_t> bytes{reinterpret_cast<const uint8_t*>(req.body().data()),
                                   req.body().size()};
    auto variant = mm::node::parseIntegroVariant(bytes);
    if (!variant) {
      return mm::api::badRequest(variant.error());
    }
    return mm::api::json(nlohmann::json(*variant));
  });

  // The whole option catalogue, so a client can explain a decoded file — or simply show what an
  // Integro can be licensed with — without carrying a second copy of a table that belongs to the
  // firmware. Static data: no device, no bus, no request body.
  router.get("/api/integro-variant/options", [](const mm::api::Request&) -> mm::api::Response {
    return mm::api::json(nlohmann::json(mm::node::integroVariantOptions()));
  });

  // The response carries every device with its own assembled entry table. That is affordable
  // because object-level annotation is stored once, on subindex 0, rather than repeated onto every
  // subindex. The optional modules= query narrows the merge where a slot offers a choice.
  // Reads an ENI somebody else's configuration tool wrote and renders it for a human: each
  // datagram gets the name of the register its address selects, and a register block gets its
  // fields. Offline, like the SII and ESI parsers beside it — no bus is touched and none is needed.
  router.post("/api/eni/parse", [](const mm::api::Request& req) -> mm::api::Response {
    return mm::api::respond(mm::node::buildEniResponse(req.body()), "400 Bad Request");
  });

  router.post("/api/esi/parse", [](const mm::api::Request& req) -> mm::api::Response {
    mm::etg::EsiParseRequest request;
    if (const auto modules = req.query("modules"); modules && !modules->empty()) {
      auto idents = mm::etg::parseIdentList(*modules);
      if (!idents) {
        return mm::api::badRequest(std::format("modules: {}", idents.error()));
      }
      request.moduleIdents = std::move(*idents);
    }
    return mm::api::respond(mm::etg::buildEsiResponse(req.body(), request), "400 Bad Request");
  });

  // ── Raw device access: ESC registers, EEPROM, watchdog ──────────────────────────────────────
  // Every one of these is a wire transaction behind the control-plane lock, so every one of them
  // could stall the whole API for as long as the bus was busy.
  router.get("/api/devices/:slavePosition/registers/:address",
             [this](const mm::api::Request& req) -> mm::api::Response {
               if (auto refused = escUnavailable(deviceManager_); refused) {
                 return *refused;
               }
               auto position = req.parameterAs<uint16_t>("slavePosition");
               auto address = req.parameterAs<uint16_t>("address");
               auto length = req.queryAs<uint16_t>("length");
               if (!position || !address) {
                 return mm::api::badRequest("slavePosition and address must be numbers");
               }
               if (!length || *length == 0) {
                 return mm::api::badRequest("'length' must be a non-zero byte count");
               }
               return withDeviceOr404(deviceManager_, *position, [&](mm::node::Device& device) {
                 std::vector<uint8_t> buffer(*length);
                 return mm::api::timed([&]() -> std::expected<nlohmann::json, std::string> {
                   if (auto r = device.readRegister(*address, buffer); !r) {
                     return std::unexpected(r.error());
                   }
                   return nlohmann::json{{"data", buffer}};
                 });
               });
             });

  router.post("/api/devices/:slavePosition/registers/:address",
              [this](const mm::api::Request& req) -> mm::api::Response {
                if (auto refused = escUnavailable(deviceManager_); refused) {
                  return *refused;
                }
                auto position = req.parameterAs<uint16_t>("slavePosition");
                auto address = req.parameterAs<uint16_t>("address");
                if (!position || !address) {
                  return mm::api::badRequest("slavePosition and address must be numbers");
                }
                auto data = parseByteArrayBody(req.body());
                if (!data) {
                  return mm::api::badRequest(data.error());
                }
                return withDeviceOr404(deviceManager_, *position, [&](mm::node::Device& device) {
                  return mm::api::timed([&]() -> std::expected<nlohmann::json, std::string> {
                    if (auto r = device.writeRegister(*address, *data); !r) {
                      return std::unexpected(r.error());
                    }
                    return nlohmann::json{{"ok", true}};
                  });
                });
              });

  // Content negotiation: the raw EEPROM image only when the client asks via
  // `Accept: application/octet-stream`, otherwise the parsed structure, which is the default. Only
  // the EEPROM read touches the fieldbus (parseSii is local CPU), so the read is what is timed, and
  // the metric `fieldbus` rides every outcome.
  router.get(
      "/api/devices/:slavePosition/sii", [this](const mm::api::Request& req) -> mm::api::Response {
        if (auto refused = escUnavailable(deviceManager_); refused) {
          return *refused;
        }
        auto position = req.parameterAs<uint16_t>("slavePosition");
        if (!position) {
          return mm::api::badRequest("slavePosition must be a number");
        }
        return withDeviceOr404(deviceManager_, *position, [&](mm::node::Device& device) {
          const auto t0 = std::chrono::steady_clock::now();
          auto raw = device.readSii();
          const auto fieldbusTime = std::chrono::duration_cast<std::chrono::microseconds>(
              std::chrono::steady_clock::now() - t0);
          if (!raw) {
            return mm::api::withFieldbusTime(
                mm::api::error("500 Internal Server Error", raw.error()), fieldbusTime);
          }
          if (req.accepts("application/octet-stream")) {
            return mm::api::withFieldbusTime(
                mm::api::bytes("application/octet-stream", std::string(raw->begin(), raw->end())),
                fieldbusTime);
          }
          auto parsed = mm::comm::parseSii(*raw);
          if (!parsed) {
            return mm::api::withFieldbusTime(
                mm::api::error("500 Internal Server Error", parsed.error()), fieldbusTime);
          }
          return mm::api::withFieldbusTime(mm::api::json(nlohmann::json(*parsed)), fieldbusTime);
        });
      });

  router.put(
      "/api/devices/:slavePosition/sii", [this](const mm::api::Request& req) -> mm::api::Response {
        if (auto refused = escUnavailable(deviceManager_); refused) {
          return *refused;
        }
        auto position = req.parameterAs<uint16_t>("slavePosition");
        if (!position) {
          return mm::api::badRequest("slavePosition must be a number");
        }
        std::span<const uint8_t> data{reinterpret_cast<const uint8_t*>(req.body().data()),
                                      req.body().size()};
        // Rejected before the EEPROM is touched: a malformed image can leave the device
        // unidentifiable, and the damage only shows after a power cycle.
        if (auto parsed = mm::comm::parseSii(data); !parsed) {
          return mm::api::badRequest(std::string("not a valid SII image: ") + parsed.error());
        }
        return withDeviceOr404(deviceManager_, *position, [&](mm::node::Device& device) {
          return mm::api::timed([&]() -> std::expected<nlohmann::json, std::string> {
            if (auto r = device.writeSii(data); !r) {
              return std::unexpected(r.error());
            }
            return nlohmann::json{{"ok", true}};
          });
        });
      });

  router.get("/api/devices/:slavePosition/watchdog",
             [this](const mm::api::Request& req) -> mm::api::Response {
               if (auto refused = escUnavailable(deviceManager_); refused) {
                 return *refused;
               }
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timed([&]() -> std::expected<nlohmann::json, std::string> {
                 auto r = deviceManager_.processDataWatchdog(*position);
                 if (!r) {
                   return std::unexpected(r.error());
                 }
                 return watchdogJson(*position, *r);
               });
             });

  router.put(
      "/api/devices/:slavePosition/watchdog",
      [this](const mm::api::Request& req) -> mm::api::Response {
        if (auto refused = escUnavailable(deviceManager_); refused) {
          return *refused;
        }
        auto position = req.parameterAs<uint16_t>("slavePosition");
        if (!position) {
          return mm::api::badRequest("slavePosition must be a number");
        }
        const auto body = nlohmann::json::parse(req.body(), nullptr, false);
        if (body.is_discarded() || !body.contains("timeoutMs") || !body["timeoutMs"].is_number()) {
          return mm::api::badRequest(R"(body must be {"timeoutMs": <milliseconds>})");
        }
        const double timeoutMs = body["timeoutMs"].get<double>();
        // Fractions of a millisecond are allowed, because the device rounds to its tick base.
        if (timeoutMs < 0 || timeoutMs > static_cast<double>(kMaxTimeout.count())) {
          return mm::api::badRequest("timeoutMs must be from 0 to 2147483647");
        }
        if (!deviceManager_.hasDevice(*position)) {
          return noDevice(*position);
        }
        const auto timeout = std::chrono::nanoseconds(std::llround(timeoutMs * 1e6));
        using mm::comm::ProcessDataWatchdogError;
        return mm::api::timed(
            [&]() -> std::expected<nlohmann::json, ProcessDataWatchdogError> {
              auto r = deviceManager_.setProcessDataWatchdog(*position, timeout);
              if (!r) {
                return std::unexpected(r.error());
              }
              return watchdogJson(*position, *r);
            },
            [](const ProcessDataWatchdogError& error) {
              return error.kind == ProcessDataWatchdogError::Kind::kInvalidTimeout
                         ? "400 Bad Request"
                         : "500 Internal Server Error";
            });
      });

  // Both brake verbs are the same operation with a different flag, as the pre-Router
  // handleBrakeCommand was. `settle` is exposed because brake release is open-loop — the firmware
  // reports no confirmation — so that margin is the only thing between "commanded" and "assume it
  // let go", and the right value is a property of the machine.
  auto brakeCommand = [this](const mm::api::Request& req, bool release) -> mm::api::Response {
    auto position = req.parameterAs<uint16_t>("slavePosition");
    if (!position) {
      return mm::api::badRequest("slavePosition must be a number");
    }
    auto settle = std::chrono::milliseconds(50);
    if (req.query("settle")) {
      auto settleMs = req.queryAs<uint32_t>("settle");
      if (!settleMs) {
        return mm::api::badRequest("'settle' must be a number of milliseconds");
      }
      settle = std::chrono::milliseconds(*settleMs);
    }
    if (!deviceManager_.hasDevice(*position)) {
      return noDevice(*position);
    }
    // Most of the round trip is the deliberate wait, which is what the fieldbus time reports.
    return mm::api::timed(
        [&] {
          return release ? mm::node::releaseBrake(deviceManager_, *position, settle)
                         : mm::node::engageBrake(deviceManager_, *position, settle);
        },
        "409 Conflict");
  };

  // ── PDO mapping, CiA402 control and the brake ───────────────────────────────────────────────
  router.get("/api/devices/:slavePosition/pdo-mapping",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               return withDeviceOr404(deviceManager_, *position, [](mm::node::Device& device) {
                 return mm::api::timed([&device] { return device.readPdoMapping(); },
                                       mailboxErrorStatus);
               });
             });

  router.put("/api/devices/:slavePosition/pdo-mapping",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               const auto body = nlohmann::json::parse(req.body(), nullptr, false);
               if (body.is_discarded()) {
                 return mm::api::badRequest("body must be JSON");
               }
               auto mapping = parseDevicePdoMapping(body);
               if (!mapping) {
                 return mm::api::badRequest(mapping.error());
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timed(
                   [&] { return deviceManager_.writeDevicePdoMapping(*position, *mapping); },
                   pdoMappingErrorStatus);
             });

  router.get("/api/devices/:slavePosition/cia402",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               // A non-CiA402 device (or one whose OD is not yet enumerated) is a 409; the node
               // layer's message says which, and the device's isCia402 flag lets a client not ask.
               return mm::api::timed(
                   [&] { return mm::node::cia402Status(deviceManager_, *position); },
                   "409 Conflict");
             });

  router.get("/api/devices/:slavePosition/operation-modes",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timed(
                   [&] { return mm::node::operationModes(deviceManager_, *position); },
                   "409 Conflict");
             });

  router.post("/api/devices/:slavePosition/cia402/mode",
              [this](const mm::api::Request& req) -> mm::api::Response {
                auto position = req.parameterAs<uint16_t>("slavePosition");
                if (!position) {
                  return mm::api::badRequest("slavePosition must be a number");
                }
                const auto body = nlohmann::json::parse(req.body(), nullptr, false);
                if (body.is_discarded() || !body.contains("mode") || !body["mode"].is_number()) {
                  return mm::api::badRequest(R"(body must be {"mode": <CiA402 mode number>})");
                }
                // Bounded by what 0x6060 can hold and nothing more. The negative half of that range
                // is the vendor's, so filtering to the standard modes here would make a SOMANET's
                // diagnostics (-2) or system identification (-4) unrequestable — modes the device
                // has and GET /api/devices/{n}/operation-modes lists. Which values a given drive
                // accepts is the drive's answer, visible in the operationMode of the response.
                const auto raw = body["mode"].get<int64_t>();
                if (!body["mode"].is_number_integer() || raw < INT8_MIN || raw > INT8_MAX) {
                  return mm::api::badRequest(std::format(
                      "'mode' must be a whole number in the INTEGER8 range ({} to {}), which is "
                      "what object 0x6060 holds",
                      INT8_MIN, INT8_MAX));
                }
                if (!deviceManager_.hasDevice(*position)) {
                  return noDevice(*position);
                }
                return mm::api::timed(
                    [&] {
                      return mm::node::setCia402OperationMode(deviceManager_, *position,
                                                              static_cast<int8_t>(raw));
                    },
                    "409 Conflict");
              });

  router.post(
      "/api/devices/:slavePosition/cia402/command",
      [this](const mm::api::Request& req) -> mm::api::Response {
        auto position = req.parameterAs<uint16_t>("slavePosition");
        if (!position) {
          return mm::api::badRequest("slavePosition must be a number");
        }
        const auto body = nlohmann::json::parse(req.body(), nullptr, false);
        if (body.is_discarded() || !body.contains("command") || !body["command"].is_string()) {
          return mm::api::badRequest(R"(body must be {"command": "<name>"})");
        }
        auto command = mm::node::parseCia402Command(body["command"].get<std::string>());
        if (!command) {
          return mm::api::badRequest(
              "invalid command: use enable, disable, quickStop, or faultReset");
        }
        if (!deviceManager_.hasDevice(*position)) {
          return noDevice(*position);
        }
        return mm::api::timed(
            [&] { return mm::node::runCia402Command(deviceManager_, *position, *command); },
            "409 Conflict");
      });

  router.post(
      "/api/devices/:slavePosition/cia402/state",
      [this](const mm::api::Request& req) -> mm::api::Response {
        auto position = req.parameterAs<uint16_t>("slavePosition");
        if (!position) {
          return mm::api::badRequest("slavePosition must be a number");
        }
        const auto body = nlohmann::json::parse(req.body(), nullptr, false);
        if (body.is_discarded() || !body.contains("state") || !body["state"].is_string()) {
          return mm::api::badRequest(R"(body must be {"state": "<name>"})");
        }
        auto target = mm::node::cia402::parseState(body["state"].get<std::string>());
        if (!target) {
          return mm::api::badRequest(
              "unknown CiA402 state: use SwitchOnDisabled, ReadyToSwitchOn, SwitchedOn, "
              "OperationEnabled or QuickStopActive");
        }
        // Rejected here rather than by the walk, because it is a bad request rather than a
        // failed operation: no command enters these states, so no drive could ever answer
        // for one.
        if (!mm::node::cia402::isCommandableState(*target)) {
          return mm::api::badRequest(
              std::format("{} is not a state a master can ask for: the drive enters it on its own",
                          mm::node::cia402::toString(*target)));
        }
        if (!deviceManager_.hasDevice(*position)) {
          return noDevice(*position);
        }
        return mm::api::timed(
            [&] { return mm::node::transitionToCia402State(deviceManager_, *position, *target); },
            "409 Conflict");
      });

  router.post(
      "/api/devices/:slavePosition/cia402/target",
      [this](const mm::api::Request& req) -> mm::api::Response {
        auto position = req.parameterAs<uint16_t>("slavePosition");
        if (!position) {
          return mm::api::badRequest("slavePosition must be a number");
        }
        const auto body = nlohmann::json::parse(req.body(), nullptr, false);
        if (body.is_discarded() || !body.contains("target") || !body["target"].is_string() ||
            !body.contains("value") || !body["value"].is_number_integer()) {
          return mm::api::badRequest(R"(body must be {"target": "<name>", "value": <integer>})");
        }
        auto kind = mm::node::parseCia402TargetKind(body["target"].get<std::string>());
        if (!kind) {
          return mm::api::badRequest("invalid target: use position, velocity, or torque");
        }
        // Signed: target position/velocity are INT32 and target torque INT16, all of which
        // take negative setpoints (reverse motion / regenerative torque).
        const auto value = body["value"].get<int32_t>();
        if (!deviceManager_.hasDevice(*position)) {
          return noDevice(*position);
        }
        return mm::api::timedResponse([&]() -> mm::api::Response {
          auto r = mm::node::setCia402Target(deviceManager_, *position, *kind, value);
          if (!r) {
            return mm::api::error("409 Conflict", r.error());
          }
          return mm::api::statusOnly("204 No Content");
        });
      });

  router.post(
      "/api/devices/:slavePosition/cia402/target/actual",
      [this](const mm::api::Request& req) -> mm::api::Response {
        auto position = req.parameterAs<uint16_t>("slavePosition");
        if (!position) {
          return mm::api::badRequest("slavePosition must be a number");
        }
        std::optional<mm::node::Cia402TargetKind> kind;
        if (const auto token = req.query("kind"); token && !token->empty()) {
          kind = mm::node::parseCia402TargetKind(*token);
          if (!kind) {
            return mm::api::badRequest("invalid kind: use position, velocity, or torque");
          }
        }
        if (!deviceManager_.hasDevice(*position)) {
          return noDevice(*position);
        }
        return mm::api::timed(
            [&] { return mm::node::setCia402TargetToActual(deviceManager_, *position, kind); },
            "409 Conflict");
      });

  // GET reports the brake, POST release/engage command it. Two verbs rather than one
  // PUT {released}: they are not symmetric operations — a release waits out the drive's pull time
  // because the firmware blocks motion until it expires, an engage waits only a short settle — and
  // both answer with the state read back, which is also how a caller learns nothing happened (a
  // brake on release strategy 0 is not the firmware's to drive).
  router.get("/api/devices/:slavePosition/brake",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timed(
                   [&] { return mm::node::brakeState(deviceManager_, *position); }, "409 Conflict");
             });

  // Which encoder each controller uses, and what each is. A position in 0x6064 is in counts of
  // the position encoder, so this is how a client learns what one revolution is.
  router.get("/api/devices/:slavePosition/encoders",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timed([&] { return mm::node::encoders(deviceManager_, *position); },
                                     "409 Conflict");
             });

  router.post("/api/devices/:slavePosition/brake/release",
              [brakeCommand](const mm::api::Request& req) { return brakeCommand(req, true); });
  router.post("/api/devices/:slavePosition/brake/engage",
              [brakeCommand](const mm::api::Request& req) { return brakeCommand(req, false); });

  // ── High resolution data and procedures ─────────────────────────────────────────────────────
  // Reads back what the `hrd-streaming` procedure recorded. Separate from the procedure, not its
  // final step: a recording is worth reading more than once, and a run's snapshot — re-sent whole
  // on every poll and retained until a rescan — is no place for ten thousand samples. `data` says
  // how to decode the files and is required, because nothing on the drive records which signal was
  // streamed into them.
  router.get(
      "/api/devices/:slavePosition/hrd", [this](const mm::api::Request& req) -> mm::api::Response {
        auto position = req.parameterAs<uint16_t>("slavePosition");
        if (!position) {
          return mm::api::badRequest("slavePosition must be a number");
        }
        auto data = mm::node::somanet::parseHrdData(req.query("data").value_or(""));
        if (!data) {
          return mm::api::badRequest(std::format(
              "'data' must be one of {} or {}",
              mm::node::somanet::toString(mm::node::somanet::HrdData::kEncoderRawData),
              mm::node::somanet::toString(mm::node::somanet::HrdData::kSystemIdentificationData)));
        }
        if (!deviceManager_.hasDevice(*position)) {
          return noDevice(*position);
        }
        // CSV for the spreadsheet-and-script half of the audience: a full recording is ten
        // thousand rows, which is a file to open rather than JSON to read. Same read and the
        // same decode, one rendering or the other — as on the SII endpoint above.
        if (!req.accepts("text/csv")) {
          return mm::api::timed(
              [&] { return mm::node::readHrdRecording(deviceManager_, *position, *data); },
              "409 Conflict");
        }
        const auto t0 = std::chrono::steady_clock::now();
        auto recording = mm::node::readHrdRecording(deviceManager_, *position, *data);
        const auto fieldbusTime = std::chrono::duration_cast<std::chrono::microseconds>(
            std::chrono::steady_clock::now() - t0);
        if (!recording) {
          return mm::api::withFieldbusTime(mm::api::error("409 Conflict", recording.error()),
                                           fieldbusTime);
        }
        return mm::api::withFieldbusTime(mm::api::bytes("text/csv", mm::node::toCsv(*recording)),
                                         fieldbusTime);
      });

  // One resource per (device, procedure), addressed by name, with three verbs — POST starts a run,
  // GET returns the snapshot, DELETE cancels. These four handlers serve *every* procedure: the
  // registry resolves the name, decides whether the device has it, validates the request and
  // supplies the body, so adding a procedure is a row in that table and touches nothing here.
  //
  // Progress is polled, never pushed — each snapshot is accumulating state in which finished steps
  // keep their status and value, so a client cannot miss a result between polls.
  router.post("/api/devices/:slavePosition/procedures/:name",
              [this](const mm::api::Request& req) -> mm::api::Response {
                auto position = req.parameterAs<uint16_t>("slavePosition");
                if (!position) {
                  return mm::api::badRequest("slavePosition must be a number");
                }
                // A procedure taking no parameters is started with no body at all: an absent body
                // becomes an empty object, so every validator reads its fields the same way
                // instead of each having to accept "nothing" as well.
                nlohmann::json body = nlohmann::json::object();
                if (!req.body().empty()) {
                  body = nlohmann::json::parse(req.body(), nullptr, false);
                  if (body.is_discarded()) {
                    return mm::api::badRequest("invalid JSON body");
                  }
                }
                auto snapshot = procedureRegistry_.start(*position, req.parameter("name"), body);
                if (!snapshot) {
                  return mm::api::error(std::string(procedureErrorStatus(snapshot.error().kind)),
                                        snapshot.error().message);
                }
                // 202: the run is under way, not finished. Poll the GET for its outcome.
                auto response = mm::api::json(nlohmann::json(*snapshot));
                response.status = "202 Accepted";
                return response;
              });

  router.get("/api/devices/:slavePosition/procedures/:name",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               // Never having run is not an absence: this reports the all-idle snapshot built from
               // the procedure's step template, so a client renders one shape and polls one loop.
               auto snapshot = procedureRegistry_.snapshot(*position, req.parameter("name"));
               if (!snapshot) {
                 return mm::api::error(std::string(procedureErrorStatus(snapshot.error().kind)),
                                       snapshot.error().message);
               }
               return mm::api::json(nlohmann::json(*snapshot));
             });

  router.del("/api/devices/:slavePosition/procedures/:name",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               // Cancels the run, not the record: the snapshot stays, reporting how far it got.
               auto cancelled = procedureRegistry_.cancel(*position, req.parameter("name"));
               if (!cancelled) {
                 return mm::api::error(std::string(procedureErrorStatus(cancelled.error().kind)),
                                       cancelled.error().message);
               }
               return mm::api::statusOnly("202 Accepted");
             });

  // ── SDO access and File over EtherCAT ───────────────────────────────────────────────────────
  // Both are single mailbox transactions whose fieldbus time is worth separating from the
  // browser-side round trip, which is much larger — hence the metric `fieldbus` on every outcome. A
  // failed SDO is the clearest case: it can spend the full 700 ms mailbox timeout getting no
  // answer.
  router.get("/api/devices/:slavePosition/sdo/:index/:subindex",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               auto index = req.parameterAs<uint16_t>("index");
               auto subindex = req.parameterAs<uint8_t>("subindex");
               if (!position || !index || !subindex) {
                 return mm::api::badRequest("slavePosition, index and subindex must be numbers");
               }
               return mm::api::timed(
                   [&]() -> std::expected<nlohmann::json, mm::node::ParameterError> {
                     auto bytes = deviceManager_.readDeviceSdo(*position, *index, *subindex);
                     if (!bytes) {
                       return std::unexpected(std::move(bytes.error()));
                     }
                     return nlohmann::json{{"data", *bytes}};
                   },
                   parameterErrorStatus);
             });

  router.put(
      "/api/devices/:slavePosition/sdo/:index/:subindex",
      [this](const mm::api::Request& req) -> mm::api::Response {
        auto position = req.parameterAs<uint16_t>("slavePosition");
        auto index = req.parameterAs<uint16_t>("index");
        auto subindex = req.parameterAs<uint8_t>("subindex");
        if (!position || !index || !subindex) {
          return mm::api::badRequest("slavePosition, index and subindex must be numbers");
        }
        auto data = parseByteArrayBody(req.body());
        if (!data) {
          return mm::api::badRequest(data.error());
        }
        return mm::api::timed(
            [&]() -> std::expected<nlohmann::json, mm::node::ParameterError> {
              if (auto r = deviceManager_.writeDeviceSdo(*position, *index, *subindex, *data); !r) {
                return std::unexpected(std::move(r.error()));
              }
              return nlohmann::json{{"ok", true}};
            },
            parameterErrorStatus);
      });

  // EtherCAT defines no directory service, so this is the SOMANET `fs-getlist` pseudo-file read
  // over FoE and parsed by the server; a device that is not a SOMANET drive is refused rather than
  // probed.
  router.get("/api/devices/:slavePosition/files",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timed(
                   [&]() -> std::expected<nlohmann::json, std::string> {
                     auto files = mm::node::readFileList(deviceManager_, *position);
                     if (!files) {
                       return std::unexpected(files.error());
                     }
                     return nlohmann::json(*files);
                   },
                   "409 Conflict");
             });

  router.get("/api/devices/:slavePosition/files/:filename",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               // A client percent-encodes the name in the path, and a path segment arrives
               // encoded, so a name with a space or a slash names the file it means only once
               // decoded. The two routes below decode it the same way.
               const std::string filename = mm::api::percentDecode(req.parameter("filename"));
               return withDeviceOr404(deviceManager_, *position, [&](mm::node::Device& device) {
                 const auto t0 = std::chrono::steady_clock::now();
                 auto contents = device.readFile(filename);
                 const auto fieldbusTime = std::chrono::duration_cast<std::chrono::microseconds>(
                     std::chrono::steady_clock::now() - t0);
                 if (!contents) {
                   // A file the drive does not hold is a missing resource, as a missing .variant
                   // is. Every other failure is the transfer's.
                   const bool notFound =
                       contents.error().kind == mm::comm::FoeErrorKind::FileNotFound;
                   return mm::api::withFieldbusTime(
                       mm::api::error(notFound ? "404 Not Found" : "500 Internal Server Error",
                                      contents.error().message),
                       fieldbusTime);
                 }
                 return mm::api::withFieldbusTime(
                     mm::api::bytes("application/octet-stream",
                                    std::string(contents->begin(), contents->end())),
                     fieldbusTime);
               });
             });

  router.put("/api/devices/:slavePosition/files/:filename",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               std::span<const uint8_t> data{reinterpret_cast<const uint8_t*>(req.body().data()),
                                             req.body().size()};
               const std::string filename = mm::api::percentDecode(req.parameter("filename"));
               return withDeviceOr404(deviceManager_, *position, [&](mm::node::Device& device) {
                 return mm::api::timed([&]() -> std::expected<nlohmann::json, std::string> {
                   if (auto r = device.writeFile(filename, data); !r) {
                     return std::unexpected(r.error().message);
                   }
                   return nlohmann::json{{"ok", true}};
                 });
               });
             });

  // Removal is a vendor operation dressed as a filesystem one: the drive has no delete, only a
  // pseudo-file that acts on the name it carries. The endpoint exists so no client has to know
  // that. A file that was not there answers 200, because the caller asked for it to be gone.
  router.del("/api/devices/:slavePosition/files/:filename",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               const std::string filename = mm::api::percentDecode(req.parameter("filename"));
               return mm::api::timed([&]() -> std::expected<nlohmann::json, std::string> {
                 if (auto removed = mm::node::removeFile(deviceManager_, *position, filename);
                     !removed) {
                   return std::unexpected(removed.error());
                 }
                 return nlohmann::json{{"ok", true}};
               });
             });

  // ── What a device is, and which firmware fits it ─────────────────────────────────────────────
  // Two FoE reads behind the control-plane lock, so both are off the loop like every other device
  // endpoint. The hardware description is readable in BOOT as well as PREOP and above, which is
  // what makes the compatibility check usable on a drive a failed install left stranded there.
  router.get("/api/devices/:slavePosition/hardware-description",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timed(
                   [&]() -> std::expected<nlohmann::json, std::string> {
                     auto description =
                         mm::node::readHardwareDescription(deviceManager_, *position);
                     if (!description) {
                       return std::unexpected(description.error());
                     }
                     return nlohmann::json(*description);
                   },
                   "409 Conflict");
             });

  // A 404 for a drive that carries no plant_model.csv: never identified is a state, and the message
  // names the procedure that produces the file.
  router.get("/api/devices/:slavePosition/plant-model",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timedResponse([&]() -> mm::api::Response {
                 auto model = mm::node::readPlantModel(deviceManager_, *position);
                 if (!model) {
                   return mm::api::error("409 Conflict", model.error());
                 }
                 if (!model->has_value()) {
                   return mm::api::notFound(
                       "this device carries no plant_model.csv; run the plant-identification "
                       "procedure to identify one");
                 }
                 return mm::api::json(nlohmann::json(**model));
               });
             });

  // A 404 for a device that carries no .variant, because that is what the resource is: absent. Only
  // Integro drives have one, so this answering 404 is the ordinary case rather than a problem.
  router.get("/api/devices/:slavePosition/variant",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timedResponse([&]() -> mm::api::Response {
                 auto variant = mm::node::readIntegroVariant(deviceManager_, *position);
                 if (!variant) {
                   return mm::api::error("409 Conflict", variant.error());
                 }
                 if (!variant->has_value()) {
                   return mm::api::notFound("this device carries no .variant file");
                 }
                 return mm::api::json(nlohmann::json(**variant));
               });
             });

  // The descriptors a package must carry to fit this device, without a package to compare.
  router.get("/api/devices/:slavePosition/config-file",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               const auto live = req.queryFlag("live");
               if (!live) {
                 return mm::api::badRequest(live.error());
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timed(
                   [&]() -> std::expected<nlohmann::json, std::string> {
                     auto view = mm::node::readConfigFile(deviceManager_, *position, *live);
                     if (!view) {
                       return std::unexpected(view.error());
                     }
                     return nlohmann::json(*view);
                   },
                   "409 Conflict");
             });

  router.get("/api/devices/:slavePosition/firmware-descriptors",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timed(
                   [&]() -> std::expected<nlohmann::json, std::string> {
                     auto descriptors =
                         mm::node::readFirmwareDescriptors(deviceManager_, *position);
                     if (!descriptors) {
                       return std::unexpected(descriptors.error());
                     }
                     return nlohmann::json(*descriptors);
                   },
                   "409 Conflict");
             });

  // Whether a package belongs on this device. A mismatch is a 200 carrying `compatible: false` and
  // both descriptors, not an error status: the client asked a question and got an answer. A 4xx
  // here means the question could not be asked — the filename is not a package name, or the
  // device's hardware description could not be read.
  //
  // Nothing acts on the answer. The firmware installation procedure writes whatever it is given, on
  // purpose, so this exists to tell a user before they start.
  router.get("/api/devices/:slavePosition/firmware-compatibility",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               const auto filename = req.query("filename");
               if (!filename || filename->empty()) {
                 return mm::api::badRequest("a 'filename' query parameter is required");
               }
               if (!deviceManager_.hasDevice(*position)) {
                 return noDevice(*position);
               }
               return mm::api::timed(
                   [&]() -> std::expected<nlohmann::json, std::string> {
                     auto verdict =
                         mm::node::checkFirmwarePackage(deviceManager_, *position, *filename);
                     if (!verdict) {
                       return std::unexpected(verdict.error());
                     }
                     return nlohmann::json(*verdict);
                   },
                   "409 Conflict");
             });

  // ── CoE parameters ──────────────────────────────────────────────────────────────────────────
  // Enumerating an object dictionary is hundreds of mailbox round-trips and takes seconds, which
  // made this the second-worst offender after a firmware transfer.
  router.post("/api/devices/:slavePosition/parameters/init",
              [this](const mm::api::Request& req) -> mm::api::Response {
                auto position = req.parameterAs<uint16_t>("slavePosition");
                if (!position) {
                  return mm::api::badRequest("slavePosition must be a number");
                }
                if (!deviceManager_.hasDevice(*position)) {
                  return noDevice(*position);
                }
                const auto readValues = req.queryFlag("readValues");
                if (!readValues) {
                  return mm::api::badRequest(readValues.error());
                }
                const bool withValues = *readValues;
                return mm::api::timed(
                    [&]() -> std::expected<nlohmann::json, mm::node::ParameterError> {
                      if (auto r = deviceManager_.initializeDeviceParameters(*position, withValues);
                          !r) {
                        return std::unexpected(std::move(r.error()));
                      }
                      // Resolved again rather than reused: the read above may have re-enumerated.
                      const auto device = deviceManager_.deviceAt(*position);
                      if (!device) {
                        return std::unexpected(
                            mm::node::ParameterError{mm::node::ParameterError::Kind::kUnknownDevice,
                                                     mm::node::deviceNotFound(*position).error()});
                      }
                      return nlohmann::json(device->parametersOrdered());
                    },
                    parameterErrorStatus);
              });

  router.post("/api/devices/:slavePosition/parameters/read",
              [this](const mm::api::Request& req) -> mm::api::Response {
                auto position = req.parameterAs<uint16_t>("slavePosition");
                if (!position) {
                  return mm::api::badRequest("slavePosition must be a number");
                }
                if (!deviceManager_.hasDevice(*position)) {
                  return noDevice(*position);
                }
                return mm::api::timed(
                    [&]() -> std::expected<nlohmann::json, mm::node::ParameterError> {
                      if (auto r = deviceManager_.readAllDeviceParameterValues(*position); !r) {
                        return std::unexpected(std::move(r.error()));
                      }
                      // The read above returns no list. After a rescan during the read, this is
                      // the device of the new set, and the answer shows its list.
                      const auto device = deviceManager_.deviceAt(*position);
                      if (!device) {
                        return std::unexpected(
                            mm::node::ParameterError{mm::node::ParameterError::Kind::kUnknownDevice,
                                                     mm::node::deviceNotFound(*position).error()});
                      }
                      return nlohmann::json(device->parametersOrdered());
                    },
                    parameterErrorStatus);
              });

  router.get("/api/devices/:slavePosition/parameters",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               if (!position) {
                 return mm::api::badRequest("slavePosition must be a number");
               }
               return withDeviceOr404(deviceManager_, *position, [](mm::node::Device& device) {
                 return mm::api::json(nlohmann::json(device.parametersOrdered()));
               });
             });

  router.get("/api/devices/:slavePosition/parameters/:index/:subindex",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               auto index = req.parameterAs<uint16_t>("index");
               auto subindex = req.parameterAs<uint8_t>("subindex");
               if (!position || !index || !subindex) {
                 return mm::api::badRequest("slavePosition, index and subindex must be numbers");
               }
               // Any other value is refused, because a misspelt "cache" read as "auto" would read
               // the bus without a word. An absent or empty source is "auto".
               const std::string source = req.query("source").value_or("auto");
               if (source != "auto" && source != "cache") {
                 return mm::api::badRequest("'source' must be auto or cache");
               }
               // The cache path touches no bus, so it carries no fieldbus time.
               if (source == "cache") {
                 const auto cached =
                     deviceManager_.readDeviceParameterValue(*position, *index, *subindex, false);
                 if (!cached) {
                   return mm::api::error(std::string(parameterErrorStatus(cached.error())),
                                         cached.error().message);
                 }
                 return mm::api::json(nlohmann::json(*cached));
               }
               return mm::api::timed(
                   [&] {
                     return deviceManager_.readDeviceParameterValue(*position, *index, *subindex,
                                                                    true);
                   },
                   parameterErrorStatus);
             });

  router.put("/api/devices/:slavePosition/parameters/:index/:subindex",
             [this](const mm::api::Request& req) -> mm::api::Response {
               auto position = req.parameterAs<uint16_t>("slavePosition");
               auto index = req.parameterAs<uint16_t>("index");
               auto subindex = req.parameterAs<uint8_t>("subindex");
               if (!position || !index || !subindex) {
                 return mm::api::badRequest("slavePosition, index and subindex must be numbers");
               }
               const auto body = nlohmann::json::parse(req.body(), nullptr, false);
               if (body.is_discarded() || !body.contains("value")) {
                 return mm::api::badRequest(R"(body must be {"value": <value>})");
               }
               auto value = parseParameterValue(body["value"]);
               if (!value) {
                 return mm::api::badRequest(value.error());
               }
               // Smart write: PDO-staged when the object is output-mapped and exchanging, else SDO,
               // else held in the cache (offline). Conversion to the declared type happens in
               // DeviceParameter::encode, which refuses a value the type cannot hold. The write
               // returns the updated parameter, so the client gets the converted value and the
               // resulting syncState in the same round trip; that echo is memory-only, so timing
               // the whole lambda still reports the fieldbus time of the write.
               return mm::api::timed(
                   [&] {
                     return deviceManager_.writeDeviceParameterValue(*position, *index, *subindex,
                                                                     *value);
                   },
                   parameterErrorStatus);
             });

  // Many reads in one request. Each entry has its own outcome, so the answer is 200 also when some
  // of them failed, and a client reads the error of each.
  router.post(
      "/api/devices/parameters/read", [this](const mm::api::Request& req) -> mm::api::Response {
        if (auto refused = driverUnavailable(deviceManager_); refused) {
          return *refused;
        }
        const auto reads = parseParameterReads(nlohmann::json::parse(req.body(), nullptr, false));
        if (!reads) {
          return mm::api::badRequest(reads.error());
        }
        return mm::api::timedResponse([&]() -> mm::api::Response {
          return mm::api::json(nlohmann::json(deviceManager_.readDeviceParameterValues(*reads)));
        });
      });

  // Many writes in one request. Each entry has its own outcome, so the answer is 200 also when some
  // of them failed, and a client reads the error of each.
  router.post(
      "/api/devices/parameters/write", [this](const mm::api::Request& req) -> mm::api::Response {
        if (auto refused = driverUnavailable(deviceManager_); refused) {
          return *refused;
        }
        const auto writes = parseParameterWrites(nlohmann::json::parse(req.body(), nullptr, false));
        if (!writes) {
          return mm::api::badRequest(writes.error());
        }
        return mm::api::timedResponse([&]() -> mm::api::Response {
          return mm::api::json(nlohmann::json(deviceManager_.writeDeviceParameterValues(*writes)));
        });
      });

  router.get("/api/meta/object-data-types", [](const mm::api::Request&) {
    return mm::api::json(nlohmann::json(mm::comm::kObjectDataTypes));
  });

  // ── Fieldbus lifecycle ──────────────────────────────────────────────────────────────────────
  // scan() walks the bus and can enumerate object dictionaries, so it is seconds of work; init()
  // opens the raw socket. Both take the bus lock exclusively, which is what used to make every
  // other request wait behind them.
  router.post("/api/init", [this](const mm::api::Request& req) -> mm::api::Response {
    if (!config_.initDeviceManager) {
      return mm::api::statusOnly("501 Not Implemented");
    }
    // init() is one-shot — a re-init (a browser refresh replaying the stored session) is a 409 so
    // the client can tell "already connected" apart from a genuine init failure.
    if (deviceManager_.initialised()) {
      return mm::api::error("409 Conflict", "already initialised — call reset() first");
    }
    nlohmann::json body = nlohmann::json::object();
    if (!req.body().empty()) {
      body = nlohmann::json::parse(req.body(), nullptr, false);
      if (body.is_discarded() || !body.is_object()) {
        return mm::api::badRequest("body must be a JSON object");
      }
    }
    // The body is the "fieldbus" block of the config file, and the config file's rules check it.
    if (!body.contains("driver")) {
      body["driver"] = "soem";
    }
    FieldbusConfig fieldbus;
    try {
      fieldbus = body.get<FieldbusConfig>();
    } catch (const nlohmann::json::exception& e) {
      return mm::api::badRequest(e.what());
    }
    if (fieldbus.driver.empty()) {
      return mm::api::badRequest("driver must not be empty");
    }
    if (auto valid = validateFieldbusConfig(fieldbus); !valid) {
      return mm::api::badRequest(valid.error());
    }
    return mm::api::timedResponse([&]() -> mm::api::Response {
      if (auto r = config_.initDeviceManager(fieldbus); !r) {
        return mm::api::error("500 Internal Server Error", r.error());
      }
      return mm::api::json(nlohmann::json{{"ok", true}});
    });
  });

  // Reads the bus, under the driver's control-plane lock, so it runs off the loop like the state
  // poll the Console sends beside it.
  router.get("/api/scan", [this](const mm::api::Request&) -> mm::api::Response {
    if (auto refused = driverUnavailable(deviceManager_); refused) {
      return *refused;
    }
    return mm::api::timed([this] { return deviceManager_.scanStatus(); });
  });

  router.post("/api/scan", [this](const mm::api::Request&) -> mm::api::Response {
    if (auto refused = driverUnavailable(deviceManager_); refused) {
      return *refused;
    }
    return mm::api::timedResponse([&]() -> mm::api::Response {
      auto slaves = deviceManager_.scan();
      if (!slaves) {
        return mm::api::error("500 Internal Server Error", slaves.error());
      }
      return mm::api::json(nlohmann::json{{"slaves", *slaves}});
    });
  });

  router.post("/api/reset", [this](const mm::api::Request&) {
    return mm::api::timedResponse([&]() -> mm::api::Response {
      deviceManager_.reset();
      return mm::api::json(nlohmann::json{{"ok", true}});
    });
  });

  // ── Process data and AL state ───────────────────────────────────────────────────────────────
  // The time a client marks the start or the end of a dump span with: the clock the recorder
  // stamps every cycle with, read on the server, because the client can run on another computer.
  router.get("/api/process-data/mark", [](const mm::api::Request&) -> mm::api::Response {
    return mm::api::json(nlohmann::json{{"timestampUs", mm::node::recorderClockNs() / 1000}});
  });

  router.post("/api/process-data/dump", [this](const mm::api::Request& req) -> mm::api::Response {
    auto range = parseDumpRange(req);
    if (!range) {
      return mm::api::badRequest(range.error());
    }
    auto file = deviceManager_.dumpProcessData(*range);
    if (!file) {
      return dumpError(file.error());
    }
    return mm::api::json(nlohmann::json(*file));
  });

  // Streams the recorder span as a raw `.mmpd` — the binary the client SDK parses. (The POST
  // variant writes the same bytes to a file and returns the path, for terminal users.) A dump is
  // tens of megabytes; the hand-written tryEnd/onWritable loop this used to carry is gone, because
  // the Router writes every response backpressure-aware.
  router.get("/api/process-data/dump", [this](const mm::api::Request& req) -> mm::api::Response {
    auto range = parseDumpRange(req);
    if (!range) {
      return mm::api::badRequest(range.error());
    }
    auto buffer = deviceManager_.dumpProcessDataBuffer(*range);
    if (!buffer) {
      return dumpError(buffer.error());
    }
    auto response = mm::api::bytes("application/octet-stream", std::move(*buffer));
    response.headers.emplace_back("Content-Disposition",
                                  R"(attachment; filename="motion-master-recorder.mmpd")");
    return response;
  });

  // Exports the bus as an ENI, the vendor-neutral configuration a third-party master replays to
  // bring the same bus up. The document describes the bus as this master has configured it, so it
  // needs the bus configured: a 409 says to reach SAFEOP or OP first. Reading it drives the bus —
  // one EEPROM read and a burst of SDO uploads per device — which is why it is an explicit export
  // rather than something served alongside the other bus views.
  router.get("/api/eni", [this](const mm::api::Request&) -> mm::api::Response {
    if (auto refused = escUnavailable(deviceManager_); refused) {
      return *refused;
    }
    if (!config_.eniOptions) {
      return mm::api::error("501 Not Implemented", "this build serves no ENI options");
    }
    // Only the read of the bus is timed. Writing the document is CPU.
    const auto t0 = std::chrono::steady_clock::now();
    auto collected = mm::node::collectEni(deviceManager_, config_.eniOptions());
    const auto fieldbusTime = std::chrono::duration_cast<std::chrono::microseconds>(
        std::chrono::steady_clock::now() - t0);
    if (!collected) {
      return mm::api::withFieldbusTime(mm::api::error("409 Conflict", collected.error()),
                                       fieldbusTime);
    }
    auto eni = mm::etg::writeEni(collected->network);
    if (!eni) {
      return mm::api::error("500 Internal Server Error", eni.error());
    }
    // A warning means one optional element is missing, not that the document is unusable, so it
    // travels in the log and as a count. The messages are not put in the header, because a header
    // cannot carry what a device might have written into its own name.
    for (const std::string& warning : collected->warnings) {
      spdlog::warn("ENI export: {}", warning);
    }
    auto response = mm::api::bytes("application/xml", std::move(*eni));
    response.headers.emplace_back("X-Eni-Warnings", std::to_string(collected->warnings.size()));
    response.headers.emplace_back("Access-Control-Expose-Headers", "X-Eni-Warnings");
    response.headers.emplace_back("Content-Disposition",
                                  R"(attachment; filename="motion-master-eni.xml")");
    return mm::api::withFieldbusTime(std::move(response), fieldbusTime);
  });

  // One legal AL transition. An illegal one is the caller's mistake, so it is a 409, and nothing
  // was commanded.
  router.post("/api/devices/state", [this](const mm::api::Request& req) -> mm::api::Response {
    if (auto refused = driverUnavailable(deviceManager_); refused) {
      return *refused;
    }
    auto request = parseStateRequest(req, deviceManager_);
    if (!request) {
      return request.error();
    }
    return mm::api::timedResponse([&]() -> mm::api::Response {
      auto states =
          deviceManager_.changeState(request->positions, request->state, request->timeout);
      if (!states) {
        const bool illegal =
            states.error().kind == mm::node::StateChangeError::Kind::kIllegalTransition;
        return mm::api::error(illegal ? "409 Conflict" : "500 Internal Server Error",
                              states.error().message);
      }
      return mm::api::json(stateChangeResult(*states, request->state));
    });
  });

  // The walk from the state each device is in, one legal AL transition at a time.
  router.post("/api/devices/state/transition",
              [this](const mm::api::Request& req) -> mm::api::Response {
                if (auto refused = driverUnavailable(deviceManager_); refused) {
                  return *refused;
                }
                auto request = parseStateRequest(req, deviceManager_);
                if (!request) {
                  return request.error();
                }
                return mm::api::timedResponse([&]() -> mm::api::Response {
                  auto states = deviceManager_.transitionToState(request->positions, request->state,
                                                                 request->timeout);
                  if (!states) {
                    return mm::api::error("500 Internal Server Error", states.error());
                  }
                  return mm::api::json(stateChangeResult(*states, request->state));
                });
              });

  // The walk through INIT to the requested state. The body is the one of the other two routes.
  router.post(
      "/api/devices/state/restart", [this](const mm::api::Request& req) -> mm::api::Response {
        if (auto refused = driverUnavailable(deviceManager_); refused) {
          return *refused;
        }
        auto request = parseStateRequest(req, deviceManager_);
        if (!request) {
          return request.error();
        }
        return mm::api::timedResponse([&]() -> mm::api::Response {
          auto outcome =
              deviceManager_.restartToState(request->positions, request->state, request->timeout);
          if (!outcome) {
            return mm::api::error("500 Internal Server Error", outcome.error());
          }
          // "reached" is about the step the restart stopped at, and "ok" is true only when
          // that step is the requested state and every device reached it.
          auto result = stateChangeResult(outcome->states, outcome->step);
          result["ok"] = result["ok"].get<bool>() && outcome->step == request->state;
          result["step"] = static_cast<uint16_t>(outcome->step);
          return mm::api::json(result);
        });
      });

  // ── Monitorings and the two file stores ─────────────────────────────────────────────────────
  router.post("/api/monitorings", [this](const mm::api::Request& req) -> mm::api::Response {
    nlohmann::json body = nlohmann::json::object();
    if (!req.body().empty()) {
      body = nlohmann::json::parse(req.body(), nullptr, false);
      if (body.is_discarded()) {
        return mm::api::badRequest("body must be a JSON object");
      }
    }
    auto config = mm::parseMonitoringRequest(body);
    if (!config) {
      return mm::api::badRequest(config.error());
    }
    // Existence is the one conflict (409); every other rejection is a bad request.
    if (monitoringManager_.get(config->topic)) {
      return mm::api::error("409 Conflict", "monitoring '" + config->topic + "' already exists");
    }
    auto created = monitoringManager_.create(*config);
    if (!created) {
      return mm::api::badRequest(created.error());
    }
    auto response = mm::api::json(*monitoringManager_.get(config->topic));
    response.status = "201 Created";
    return response;
  });

  router.get("/api/monitorings",
             [this](const mm::api::Request&) { return mm::api::json(monitoringManager_.list()); });

  router.get("/api/monitorings/:topic", [this](const mm::api::Request& req) -> mm::api::Response {
    auto resource = monitoringManager_.get(std::string(req.parameter("topic")));
    if (!resource) {
      return mm::api::notFound("no monitoring with that topic");
    }
    return mm::api::json(*resource);
  });

  router.del("/api/monitorings/:topic", [this](const mm::api::Request& req) -> mm::api::Response {
    if (!monitoringManager_.remove(std::string(req.parameter("topic")))) {
      return mm::api::notFound("no monitoring with that topic");
    }
    return mm::api::statusOnly("204 No Content");
  });

  router.get("/api/parameter-cache", [this](const mm::api::Request&) {
    return mm::api::json(deviceManager_.parameterCache().list());
  });

  router.get("/api/parameter-cache/:id", [this](const mm::api::Request& req) -> mm::api::Response {
    auto raw = deviceManager_.parameterCache().readRaw(req.parameter("id"));
    if (!raw) {
      return mm::api::notFound(raw.error());
    }
    // The file is JSON; served verbatim so a client can save it as-is.
    return mm::api::bytes("application/json", std::string(raw->begin(), raw->end()));
  });

  router.del("/api/parameter-cache/:id", [this](const mm::api::Request& req) -> mm::api::Response {
    if (auto removed = deviceManager_.parameterCache().remove(req.parameter("id")); !removed) {
      return mm::api::notFound(removed.error());
    }
    return mm::api::statusOnly("204 No Content");
  });

  // The user cache: a plain file store under Motion Master's per-user cache directory, with the
  // path after `/api/user-cache/` taken verbatim (percent-decoded) as the path under the root.
  // Sub-directories are implied by the path — a PUT makes whatever parents it needs and a DELETE
  // prunes whatever it empties. Every path goes through UserCache::resolve, which is what confines
  // this unauthenticated endpoint to the cache directory.
  //
  // Each route reports its server-side cost through the same Server-Timing header the fieldbus
  // endpoints use. There is no device here — the figure is the filesystem operation — but the split
  // it enables is just as useful: a 40 MB dump taking 2 s to download is a transfer cost, not a
  // slow server, and the two figures side by side say so.
  router.get("/api/user-cache", [this](const mm::api::Request&) {
    // The root is reported so the page can tell the user where the files actually live — it differs
    // per platform and is overridable in the config.
    return mm::api::respond(userCache_.list().transform([this](const auto& files) {
      return nlohmann::json{{"root", userCache_.root().string()}, {"files", files}};
    }));
  });

  router.get("/api/user-cache/*", [this](const mm::api::Request& req) -> mm::api::Response {
    const std::string relPath = userCacheRelPath(req.url());
    auto data = userCache_.read(relPath);
    if (!data) {
      return mm::api::error("404 Not Found", data.error());
    }
    // The headers that make a user-cache download inert in a browser.
    //
    // The cache serves bytes the user themselves uploaded, from the API's own origin — so a
    // rendered response is stored XSS against the origin that controls the drives, and one CORS
    // does not help with (a script *on* this origin is same-origin by definition). An earlier
    // draft guessed a content type from the extension so an ESI would display inline; that is
    // exactly the hole, since a browser executes script in an `application/xml` document (an XSLT
    // processing instruction, or inline XHTML). These close it, and cost the real consumers
    // nothing — the Console and the SDK both read the bytes, never render them:
    //
    //  - `application/octet-stream` unconditionally: no extension is trusted to name a type.
    //  - `Content-Disposition: attachment`: download, never render. Deliberately with **no**
    //    filename — the path is user-controlled, and a quote or newline in a header value is
    //    response splitting. The client names the saved file itself.
    //  - `X-Content-Type-Options: nosniff`: stops a browser second-guessing the type above.
    //  - a Content-Security-Policy permitting nothing, as the last line of defence.
    auto response =
        mm::api::bytes("application/octet-stream", std::string(data->begin(), data->end()));
    response.headers.emplace_back("Content-Disposition", "attachment");
    response.headers.emplace_back("X-Content-Type-Options", "nosniff");
    response.headers.emplace_back("Content-Security-Policy", "default-src 'none'; sandbox");
    return response;
  });

  router.put("/api/user-cache/*", [this](const mm::api::Request& req) {
    const std::string relPath = userCacheRelPath(req.url());
    std::span<const uint8_t> data{reinterpret_cast<const uint8_t*>(req.body().data()),
                                  req.body().size()};
    return mm::api::respond(userCache_.write(relPath, data).transform([&] {
      return nlohmann::json{{"path", relPath}, {"size", req.body().size()}};
    }),
                            "400 Bad Request");
  });

  router.del("/api/user-cache/*", [this](const mm::api::Request& req) -> mm::api::Response {
    const auto relPath = userCacheRelPath(req.url());
    // Asked before removing rather than read out of the failure: a retained path (the running
    // server's own log file) is a conflict with the server's state, not a malformed request — the
    // same path is a perfectly good GET. 409 says "not now" where 400 would say "never".
    if (userCache_.isRetained(relPath)) {
      return mm::api::error("409 Conflict",
                            relPath +
                                " is in use by Motion Master and cannot be deleted while it "
                                "is running");
    }
    auto removed = userCache_.remove(relPath);
    if (!removed) {
      return mm::api::error("400 Bad Request", removed.error());
    }
    return mm::api::statusOnly(*removed ? "204 No Content" : "404 Not Found");
  });

  // A landing page for a person who opens the address of the server in a browser. It is not part
  // of the API, so swagger.yml does not list it. It goes through the Router so that it takes the
  // origin check like every other route.
  router.get("/", [](const mm::api::Request&) {
    return mm::api::bytes(
        "text/html; charset=utf-8",
        "<!DOCTYPE html><html><head><title>Motion Master API</title></head>"
        "<body><h1>Motion Master API</h1>"
        "<p>This is the Motion Master local API server. "
        "For the documentation and the web interface, visit "
        "<a href=\"https://motion-master.synapticon.com/\">motion-master.synapticon.com</a>. "
        "The <a href=\"/api/swagger.yml\">API specification</a> "
        "and the <a href=\"/api/log\">log</a> of this server are available too.</p>"
        "</body></html>");
  });

  // Let registered plug-in modules add their own routes (e.g. /api/example/...) on top of the
  // built-in ones. A path that no route matches gets the 404 of uWebSockets, an HTML page with no
  // CORS headers.
  mm::api::RouteContext routeContext{deviceManager_, monitoringManager_, origins_.allowed()};
  for (const auto& module : routeModules_) {
    module(router, routeContext);
  }

  // The preflight takes the same decision as the request it asks about. A refused one gets 403 with
  // no CORS headers, and the browser then never sends the request. The status goes first, because
  // uWS writes 200 when a header comes before writeStatus.
  app.options("/api/*",
              [this](auto* res, auto* req) {
                const auto origin =
                    origins_.check(req->getHeader("origin"), req->getHeader("sec-fetch-site"));
                if (!origin.allowed) {
                  setCorsOrigin(res->writeStatus("403 Forbidden"), origin.allowOrigin)->end();
                  return;
                }
                setCorsOrigin(res->writeStatus("204 No Content"), origin.allowOrigin)
                    ->writeHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
                    ->writeHeader("Access-Control-Allow-Headers", "Content-Type")
                    // Let the browser cache this preflight so mutating requests (PUT/POST/DELETE
                    // with a JSON body) don't pay an extra OPTIONS round-trip on every call. The
                    // CORS policy here is static for the process lifetime, so a long max-age is
                    // safe; 600 s is the effective ceiling browsers honour (Chromium caps at 600,
                    // Firefox at 86400) — the min of the two keeps behaviour consistent. The cache
                    // is per origin, which Vary: Origin states.
                    ->writeHeader("Access-Control-Max-Age", "600")
                    ->endWithoutBody();
              })
      .listen(config_.bindAddress, config_.port, LIBUS_LISTEN_EXCLUSIVE_PORT,
              [this](auto* token) {
                if (token) {
                  spdlog::info("HTTP server listening on {}:{}", config_.bindAddress, config_.port);
                  listenResult_.set_value(true);
                } else {
                  spdlog::error("HTTP server failed to listen on {}:{} (already in use?)",
                                config_.bindAddress, config_.port);
                  running_ = false;
                  listenResult_.set_value(false);
                }
              })
      .run();

  app_.store(nullptr);
  spdlog::debug("HTTP server event loop stopped");
}
