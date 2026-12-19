#include "core/json_number.h"

#include <format>
#include <limits>
#include <nlohmann/json.hpp>
#include <string>
#include <vector>

namespace mm::core {

std::optional<uint64_t> wholeNumberUpTo(const nlohmann::json& value, uint64_t max) {
  if (!value.is_number_integer()) {
    return std::nullopt;
  }
  uint64_t number = 0;
  if (value.is_number_unsigned()) {
    number = value.get<uint64_t>();
  } else {
    const auto signedNumber = value.get<int64_t>();
    if (signedNumber < 0) {
      return std::nullopt;
    }
    number = static_cast<uint64_t>(signedNumber);
  }
  if (number > max) {
    return std::nullopt;
  }
  return number;
}

std::expected<std::vector<uint16_t>, std::string> readPositions(const nlohmann::json& body,
                                                                std::string_view field) {
  std::vector<uint16_t> positions;
  const auto it = body.find(field);
  if (it == body.end() || it->is_null()) {
    return positions;
  }
  if (!it->is_array()) {
    return std::unexpected(std::format("'{}' must be an array of bus positions", field));
  }
  for (const auto& entry : *it) {
    const auto position = wholeNumberUpTo(entry, std::numeric_limits<uint16_t>::max());
    if (!position) {
      return std::unexpected(
          std::format("each entry of '{}' must be a whole number from 0 to 65535", field));
    }
    positions.push_back(static_cast<uint16_t>(*position));
  }
  return positions;
}

std::expected<std::chrono::milliseconds, std::string> readMillis(const nlohmann::json& body,
                                                                 std::string_view field,
                                                                 std::chrono::milliseconds fallback,
                                                                 std::chrono::milliseconds min,
                                                                 std::chrono::milliseconds max) {
  const auto it = body.find(field);
  if (it == body.end() || it->is_null()) {
    return fallback;
  }
  const auto value = wholeNumberUpTo(*it, static_cast<uint64_t>(max.count()));
  if (!value || *value < static_cast<uint64_t>(min.count())) {
    return std::unexpected(std::format("'{}' must be a whole number of milliseconds from {} to {}",
                                       field, min.count(), max.count()));
  }
  return std::chrono::milliseconds(*value);
}

}  // namespace mm::core
