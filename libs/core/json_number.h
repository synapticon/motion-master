#pragma once

#include <chrono>
#include <cstdint>
#include <expected>
#include <nlohmann/json_fwd.hpp>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace mm::core {

/// @brief A whole number from 0 to @p max, or @c std::nullopt.
///
/// nlohmann casts a number to a narrower type without a range check, so 65537 read as
/// @c uint16_t is 1. Read every number of a request body through this function first. A signed
/// value counts when it is not negative, because a body built in C++ from an @c int literal is
/// signed.
std::optional<uint64_t> wholeNumberUpTo(const nlohmann::json& value, uint64_t max);

/// @brief The optional array @p field of @p body as bus positions.
///
/// An absent or null field gives an empty list, which the device manager reads as every device.
/// Each entry must be a whole number from 0 to 65535.
std::expected<std::vector<uint16_t>, std::string> readPositions(const nlohmann::json& body,
                                                                std::string_view field);

/// @brief The optional millisecond field @p field of @p body.
///
/// An absent or null field gives @p fallback. A value must be a whole number from @p min to
/// @p max.
std::expected<std::chrono::milliseconds, std::string> readMillis(const nlohmann::json& body,
                                                                 std::string_view field,
                                                                 std::chrono::milliseconds fallback,
                                                                 std::chrono::milliseconds min,
                                                                 std::chrono::milliseconds max);

}  // namespace mm::core
