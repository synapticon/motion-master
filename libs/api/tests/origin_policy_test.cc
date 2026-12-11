#include "api/origin_policy.h"

#include <gtest/gtest.h>

#include <string>
#include <vector>

namespace mm::api {
namespace {

std::vector<std::string> defaultOrigins() {
  return {"https://motion-master.synapticon.com", "https://oblac-drives.synapticon.com"};
}

std::vector<std::string> anyOrigin() { return {"*"}; }

TEST(CheckOrigin, AllowsEachListedOriginAndSendsItBack) {
  for (const auto& origin : defaultOrigins()) {
    const auto check = checkOrigin(defaultOrigins(), origin, "cross-site");
    EXPECT_TRUE(check.allowed) << origin;
    EXPECT_EQ(check.allowOrigin, origin);
    EXPECT_TRUE(check.reason.empty());
  }
}

TEST(CheckOrigin, RefusesAnOriginThatIsNotListed) {
  const auto check = checkOrigin(defaultOrigins(), "https://evil.example", "cross-site");
  EXPECT_FALSE(check.allowed);
  EXPECT_TRUE(check.allowOrigin.empty());
  EXPECT_NE(check.reason.find("https://evil.example"), std::string::npos);
  EXPECT_NE(check.reason.find("server.corsOrigins"), std::string::npos);
}

// A browser writes the origin exactly, so a near miss is another origin: a subdomain, another port,
// another scheme, a trailing slash.
TEST(CheckOrigin, ComparesTheOriginExactly) {
  for (const auto* origin :
       {"https://x.motion-master.synapticon.com", "https://motion-master.synapticon.com:8443",
        "http://motion-master.synapticon.com", "https://motion-master.synapticon.com/",
        "https://MOTION-MASTER.synapticon.com"}) {
    EXPECT_FALSE(checkOrigin(defaultOrigins(), origin, "cross-site").allowed) << origin;
  }
}

// A page opened from file:// and a sandboxed frame send `null`.
TEST(CheckOrigin, RefusesTheNullOrigin) {
  EXPECT_FALSE(checkOrigin(defaultOrigins(), "null", "cross-site").allowed);
  EXPECT_FALSE(checkOrigin(defaultOrigins(), "null", "").allowed);
}

// curl, Python and Node.js send neither header; an address typed into the browser sends `none`;
// a page of the server itself sends `same-origin`.
TEST(CheckOrigin, AllowsARequestWithNoOriginFromAProgramOrTheUser) {
  for (const auto* site : {"", "none", "same-origin"}) {
    const auto check = checkOrigin(defaultOrigins(), "", site);
    EXPECT_TRUE(check.allowed) << site;
    EXPECT_TRUE(check.allowOrigin.empty()) << site;
  }
}

// An <img> or a link on another page sends no Origin with its GET.
TEST(CheckOrigin, RefusesARequestWithNoOriginFromAnotherSite) {
  for (const auto* site : {"cross-site", "same-site"}) {
    const auto check = checkOrigin(defaultOrigins(), "", site);
    EXPECT_FALSE(check.allowed) << site;
    EXPECT_NE(check.reason.find(site), std::string::npos);
  }
}

TEST(CheckOrigin, AnyOriginAllowsEveryRequestAndSendsItsOriginBack) {
  EXPECT_EQ(checkOrigin(anyOrigin(), "https://evil.example", "cross-site").allowOrigin,
            "https://evil.example");
  EXPECT_TRUE(checkOrigin(anyOrigin(), "null", "cross-site").allowed);
  EXPECT_TRUE(checkOrigin(anyOrigin(), "", "cross-site").allowed);
  EXPECT_TRUE(checkOrigin(anyOrigin(), "", "cross-site").allowOrigin.empty());
}

TEST(ValidateCorsOrigins, AcceptsOriginsAsABrowserWritesThem) {
  EXPECT_TRUE(validateCorsOrigins(defaultOrigins()).has_value());
  EXPECT_TRUE(validateCorsOrigins(anyOrigin()).has_value());
  const std::vector<std::string> dev{"http://localhost:5173", "https://192-168-1-50.example:61447",
                                     "http://127.0.0.1:3000"};
  EXPECT_TRUE(validateCorsOrigins(dev).has_value());
}

TEST(ValidateCorsOrigins, RefusesAnEmptyList) {
  const auto result = validateCorsOrigins(std::vector<std::string>{});
  ASSERT_FALSE(result.has_value());
  EXPECT_NE(result.error().find("at least one"), std::string::npos);
}

TEST(ValidateCorsOrigins, RefusesAnyOriginBesideOthers) {
  const std::vector<std::string> list{"*", "https://motion-master.synapticon.com"};
  const auto result = validateCorsOrigins(list);
  ASSERT_FALSE(result.has_value());
  EXPECT_NE(result.error().find("only entry"), std::string::npos);
}

// Each of these would never match a request, so the server would refuse the page with no hint.
TEST(ValidateCorsOrigins, RefusesAnEntryThatCanNeverMatch) {
  for (const auto* entry :
       {"motion-master.synapticon.com", "ftp://motion-master.synapticon.com", "https://",
        "https://motion-master.synapticon.com/", "https://motion-master.synapticon.com/console",
        "https://Motion-Master.synapticon.com", "https://motion-master.synapticon.com:443",
        "http://localhost:80", "http://localhost:", "http://localhost:0", "http://localhost:65536",
        "http://localhost:51x", "", "null"}) {
    const auto result = validateCorsOrigins(std::vector<std::string>{entry});
    ASSERT_FALSE(result.has_value()) << entry;
    EXPECT_NE(result.error().find("server.corsOrigins"), std::string::npos) << entry;
  }
}

TEST(OriginPolicy, ChecksWithItsOwnList) {
  const OriginPolicy policy(defaultOrigins(), "HTTP");
  EXPECT_TRUE(policy.check("https://oblac-drives.synapticon.com", "cross-site").allowed);
  EXPECT_FALSE(policy.check("https://evil.example", "cross-site").allowed);
  EXPECT_EQ(policy.allowed().size(), defaultOrigins().size());
}

// The log stops at a bound; the decision does not.
TEST(OriginPolicy, KeepsRefusingAfterTheLogGoesQuiet) {
  const OriginPolicy policy(defaultOrigins(), "HTTP");
  for (std::size_t i = 0; i < OriginPolicy::kMaxReportedOrigins * 2; ++i) {
    EXPECT_FALSE(policy.check("https://evil" + std::to_string(i) + ".example", "").allowed);
  }
  EXPECT_TRUE(policy.check("https://motion-master.synapticon.com", "").allowed);
}

}  // namespace
}  // namespace mm::api
