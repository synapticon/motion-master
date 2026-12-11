#include "api/origin_policy.h"

#include <spdlog/spdlog.h>

#include <algorithm>
#include <charconv>
#include <cstdint>
#include <format>
#include <string>
#include <string_view>
#include <utility>

namespace mm::api {

namespace {

bool isHostCharacter(char c) {
  return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '.' || c == '-';
}

// Why one entry of the list can never match a request, or nothing when it can.
std::string originEntryProblem(std::string_view entry) {
  std::string_view rest;
  std::string_view defaultPort;
  if (entry.starts_with("https://")) {
    rest = entry.substr(8);
    defaultPort = "443";
  } else if (entry.starts_with("http://")) {
    rest = entry.substr(7);
    defaultPort = "80";
  } else {
    return "must start with http:// or https://";
  }
  const std::size_t colon = rest.find(':');
  const std::string_view host = rest.substr(0, colon);
  if (host.empty()) {
    return "has no host";
  }
  if (!std::ranges::all_of(host, isHostCharacter)) {
    return "must be a host in lower case with no path, as a browser writes it";
  }
  if (colon == std::string_view::npos) {
    return {};
  }
  const std::string_view port = rest.substr(colon + 1);
  uint32_t number = 0;
  const auto [end, ec] = std::from_chars(port.data(), port.data() + port.size(), number);
  if (port.empty() || ec != std::errc() || end != port.data() + port.size() || number == 0 ||
      number > 65535) {
    return "must end with a port of 1 to 65535 and no path";
  }
  if (port == defaultPort) {
    return std::format("must leave out the default port {}, as a browser does", defaultPort);
  }
  return {};
}

}  // namespace

OriginCheck checkOrigin(std::span<const std::string> allowed, std::string_view origin,
                        std::string_view secFetchSite) {
  if (allowed.size() == 1 && allowed.front() == kAnyOrigin) {
    return {.allowed = true, .allowOrigin = std::string(origin), .reason = {}};
  }
  if (!origin.empty()) {
    if (std::ranges::find(allowed, origin) != allowed.end()) {
      return {.allowed = true, .allowOrigin = std::string(origin), .reason = {}};
    }
    return {.allowed = false,
            .allowOrigin = {},
            .reason = std::format("origin {} is not in server.corsOrigins", origin)};
  }
  if (secFetchSite.empty() || secFetchSite == "same-origin" || secFetchSite == "none") {
    return {.allowed = true, .allowOrigin = {}, .reason = {}};
  }
  return {
      .allowed = false,
      .allowOrigin = {},
      .reason = std::format("a request with no origin from a {} page is refused", secFetchSite)};
}

std::expected<void, std::string> validateCorsOrigins(std::span<const std::string> origins) {
  if (origins.empty()) {
    return std::unexpected("server.corsOrigins must list at least one origin, or \"*\"");
  }
  const bool any = std::ranges::find(origins, kAnyOrigin) != origins.end();
  if (any && origins.size() > 1) {
    return std::unexpected(
        "server.corsOrigins: \"*\" allows every origin and must be the only entry");
  }
  if (any) {
    return {};
  }
  for (const auto& entry : origins) {
    if (auto problem = originEntryProblem(entry); !problem.empty()) {
      return std::unexpected(std::format("server.corsOrigins: \"{}\" {}", entry, problem));
    }
  }
  return {};
}

OriginPolicy::OriginPolicy(std::vector<std::string> allowed, std::string serverName)
    : allowed_(std::move(allowed)), serverName_(std::move(serverName)) {}

OriginCheck OriginPolicy::check(std::string_view origin, std::string_view secFetchSite) const {
  OriginCheck result = checkOrigin(allowed_, origin, secFetchSite);
  if (result.allowed) {
    return result;
  }
  // Keyed by the origin, or by the value of Sec-Fetch-Site when there is none, so one page that
  // sends many requests logs once.
  std::string key =
      origin.empty() ? std::format("Sec-Fetch-Site: {}", secFetchSite) : std::string(origin);
  std::size_t count = 0;
  {
    const std::scoped_lock lock(reportedMutex_);
    if (reported_.size() > kMaxReportedOrigins || !reported_.insert(std::move(key)).second) {
      return result;
    }
    count = reported_.size();
  }
  if (count > kMaxReportedOrigins) {
    spdlog::warn("{} server refused requests from {} origins; it logs no further ones.",
                 serverName_, kMaxReportedOrigins);
  } else if (origin.empty()) {
    spdlog::warn("{} server refused a request: {}.", serverName_, result.reason);
  } else {
    spdlog::warn(
        "{} server refused a request: {}. To allow it, add the origin of the web app to "
        "server.corsOrigins in the configuration file.",
        serverName_, result.reason);
  }
  return result;
}

}  // namespace mm::api
