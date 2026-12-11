#pragma once

#include <cstddef>
#include <expected>
#include <mutex>
#include <span>
#include <string>
#include <string_view>
#include <unordered_set>
#include <vector>

namespace mm::api {

/// @file
/// @brief The check that keeps a web page from another origin away from the API.
///
/// CORS alone does not do it. A browser hides the response from a page on another origin, but it
/// still sends a request that needs no preflight: a POST with a `text/plain` body or with no body,
/// and a GET from an `<img>` or a link. The handler of such a request runs. So the servers decide
/// from the request headers whether a request may run at all, before any handler sees it.
///
/// A browser sends `Origin` with every request that is not a plain GET or HEAD, and with every
/// `fetch()` that crosses origins. For a plain GET it sends `Sec-Fetch-Site`, which says whether
/// the request comes from another site. A program such as curl, Python `requests`, Python
/// `websockets` or the `fetch()` and `WebSocket` of Node.js sends neither, so it is never refused.

/// @brief The entry of `server.corsOrigins` that allows every origin.
inline constexpr std::string_view kAnyOrigin = "*";

/// @brief What @c checkOrigin decided about one request.
struct OriginCheck {
  bool allowed = false;
  /// The value of `Access-Control-Allow-Origin` for the response. Empty when the response carries
  /// none: the request had no `Origin`, or it was refused.
  std::string allowOrigin;
  /// Why the request was refused, in words for the log and the 403. Empty when it was allowed.
  std::string reason;
};

/// @brief Decides whether a request may run, from its `Origin` and `Sec-Fetch-Site` headers.
///
/// - With @p allowed holding only `"*"`, every request may run, and one with an `Origin` gets that
///   origin back.
/// - A request with an `Origin` may run when the origin is in @p allowed, compared exactly. A
///   browser writes an origin in lower case and leaves out a default port, and
///   @c validateCorsOrigins holds the list to the same form. `null`, which a page opened from
///   `file://` or a sandboxed frame sends, is never in the list.
/// - A request with no `Origin` may run when `Sec-Fetch-Site` is absent, `same-origin` or `none`:
///   a program, a page of the server itself, or an address the user typed. `same-site` and
///   `cross-site` mean a tag or a link on another page, which is refused.
///
/// Pure. An empty @p origin or @p secFetchSite means the header was absent.
OriginCheck checkOrigin(std::span<const std::string> allowed, std::string_view origin,
                        std::string_view secFetchSite);

/// @brief Checks the entries of `server.corsOrigins`.
///
/// Each entry is either `"*"`, which must then be the only entry, or an origin as a browser writes
/// it: `http` or `https`, `://`, a host of lower-case letters, digits, dots and hyphens, and an
/// optional port of 1 to 65535 that is not the default port of the scheme. No path, no trailing
/// slash. An entry in any other form would never match a request, and the server would refuse every
/// page with no hint of why. An empty list would refuse every web page, which is never what a
/// configuration file means.
std::expected<void, std::string> validateCorsOrigins(std::span<const std::string> origins);

/// @brief The allowed origins of one server, and the log of the requests it refused.
///
/// Thread-safe. @c check may be called from any thread; the HTTP server calls it from its loop
/// thread and the WebSocket server from its own.
class OriginPolicy {
 public:
  /// @param allowed     The entries of `server.corsOrigins`, already checked with
  ///                    @c validateCorsOrigins.
  /// @param serverName  The server the log names, such as `HTTP` or `WebSocket`.
  OriginPolicy(std::vector<std::string> allowed, std::string serverName);

  OriginPolicy(const OriginPolicy&) = delete;
  OriginPolicy& operator=(const OriginPolicy&) = delete;

  /// @brief @c checkOrigin with this server's list. Logs a warning for the first refusal of each
  ///        origin.
  ///
  /// A user who builds a web app on a domain of their own sees only "CORS error" in the browser,
  /// with no reason. The warning names the origin and `server.corsOrigins`, so the fix is in the
  /// log. Each origin is logged once, and at most @c kMaxReportedOrigins of them, because a page
  /// could send a new origin with every request and fill the log.
  OriginCheck check(std::string_view origin, std::string_view secFetchSite) const;

  /// @brief The entries of `server.corsOrigins`.
  std::span<const std::string> allowed() const { return allowed_; }

  /// @brief How many refused origins are logged before the log goes quiet.
  static constexpr std::size_t kMaxReportedOrigins = 32;

 private:
  std::vector<std::string> allowed_;
  std::string serverName_;
  mutable std::mutex reportedMutex_;
  mutable std::unordered_set<std::string> reported_;
};

}  // namespace mm::api
