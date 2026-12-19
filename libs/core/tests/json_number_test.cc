#include "core/json_number.h"

#include <gtest/gtest.h>

#include <chrono>
#include <nlohmann/json.hpp>
#include <vector>

namespace {

using mm::core::readMillis;
using mm::core::readPositions;
using mm::core::wholeNumberUpTo;
using std::chrono::milliseconds;

nlohmann::json parse(const char* text) { return nlohmann::json::parse(text); }

TEST(WholeNumberUpTo, AcceptsAWholeNumberInRange) {
  EXPECT_EQ(wholeNumberUpTo(parse("0"), 10), 0u);
  EXPECT_EQ(wholeNumberUpTo(parse("10"), 10), 10u);
}

TEST(WholeNumberUpTo, RefusesANumberAboveTheRangeRatherThanWrappingIt) {
  EXPECT_EQ(wholeNumberUpTo(parse("65537"), 65535), std::nullopt);
}

TEST(WholeNumberUpTo, RefusesANegativeAFractionAndText) {
  EXPECT_EQ(wholeNumberUpTo(parse("-1"), 10), std::nullopt);
  EXPECT_EQ(wholeNumberUpTo(parse("1.5"), 10), std::nullopt);
  EXPECT_EQ(wholeNumberUpTo(parse("\"1\""), 10), std::nullopt);
}

TEST(WholeNumberUpTo, AcceptsASignedValueThatIsNotNegative) {
  EXPECT_EQ(wholeNumberUpTo(nlohmann::json(int64_t{5}), 10), 5u);
}

TEST(ReadPositions, GivesAnEmptyListWhenTheFieldIsAbsentOrNull) {
  EXPECT_EQ(readPositions(parse("{}"), "positions"), std::vector<uint16_t>{});
  EXPECT_EQ(readPositions(parse(R"({"positions": null})"), "positions"), std::vector<uint16_t>{});
}

TEST(ReadPositions, ReadsEveryEntry) {
  EXPECT_EQ(readPositions(parse(R"({"positions": [1, 65535]})"), "positions"),
            (std::vector<uint16_t>{1, 65535}));
}

TEST(ReadPositions, RefusesAnEntryThatIsNotAPosition) {
  EXPECT_FALSE(readPositions(parse(R"({"positions": [65536]})"), "positions"));
  EXPECT_FALSE(readPositions(parse(R"({"positions": ["a"]})"), "positions"));
  EXPECT_FALSE(readPositions(parse(R"({"positions": 1})"), "positions"));
}

TEST(ReadMillis, GivesTheFallbackWhenTheFieldIsAbsentOrNull) {
  const milliseconds fallback{5000};
  EXPECT_EQ(readMillis(parse("{}"), "timeoutMs", fallback, milliseconds{0}, milliseconds{10000}),
            fallback);
  EXPECT_EQ(readMillis(parse(R"({"timeoutMs": null})"), "timeoutMs", fallback, milliseconds{0},
                       milliseconds{10000}),
            fallback);
}

TEST(ReadMillis, AcceptsTheLimitsAndRefusesWhatIsOutside) {
  const auto read = [](const char* text) {
    return readMillis(parse(text), "timeoutMs", milliseconds{5000}, milliseconds{10},
                      milliseconds{100});
  };
  EXPECT_EQ(read(R"({"timeoutMs": 10})"), milliseconds{10});
  EXPECT_EQ(read(R"({"timeoutMs": 100})"), milliseconds{100});
  EXPECT_FALSE(read(R"({"timeoutMs": 9})"));
  EXPECT_FALSE(read(R"({"timeoutMs": 101})"));
  EXPECT_FALSE(read(R"({"timeoutMs": -1})"));
  EXPECT_FALSE(read(R"({"timeoutMs": 18446744073709551615})"));
}

}  // namespace
