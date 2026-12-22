#pragma once

#include <ostream>
#include <string>

namespace mm::node {

/// @brief Why a mailbox operation of a @c Device failed.
enum class MailboxErrorKind {
  kNoMailbox,  ///< The device is in INIT or BOOT, so nothing was sent.
  kFailed,     ///< The transfer was sent and failed, or its answer could not be used.
};

/// @brief The error of the mailbox operations of a @c Device.
///
/// A caller that answers a request tells "no mailbox" from a failed transfer by @c kind, never by
/// the message. A caller that only forwards the error uses @c message.
struct MailboxError {
  MailboxErrorKind kind = MailboxErrorKind::kFailed;
  std::string message;
};

/// @brief Streams the message, so `ASSERT_TRUE(r) << r.error()` works.
inline std::ostream& operator<<(std::ostream& os, const MailboxError& e) { return os << e.message; }

}  // namespace mm::node
