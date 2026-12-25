#pragma once

#include <atomic>
#include <cstdint>
#include <optional>
#include <span>
#include <vector>

namespace mm::node {

/// @brief The clock of the recorder: epoch nanoseconds of the system clock.
///
/// Every record carries a timestamp from it, and a client takes the mark of a dump span from it,
/// through @c GET /api/process-data/mark. One function, so the two cannot use different clocks.
uint64_t recorderClockNs();

/// @brief A lock-free circular recorder of the raw process image, one record per RT cycle.
///
/// The RT loop appends one record every cycle via @c write() and never blocks: a record is the
/// whole raw input and output IOmap for that cycle plus its timestamp and working counter. The
/// ring overwrites its oldest record on wrap, so it holds the most recent @c capacity() cycles —
/// a flight-data recorder, not a drain queue. Any number of non-RT readers consume it through
/// independent read cursors (a read index, not a tail): a reader never frees a slot and never
/// gates the producer, so the RT loop overwrites unconditionally and may lap a slow reader. That
/// is allowed and detected, not a bug — a lapped reader sees @c readRecord return @c false and
/// resyncs from @c oldestValidSeq().
///
/// It is the single RT-written source for both the live monitoring stream (each monitoring holds
/// a cursor and ships every record in @c [cursor, head)) and point reads of the freshest value
/// (read @c head()-1) — one write per cycle, and one record holds both directions from the
/// *same* cycle.
///
/// Sequencing: each record carries an absolute cycle sequence number; @c slot = seq % capacity.
/// @c head() is the producer's monotonic next-seq (it never wraps). The per-slot sequence word is
/// stored after the payload with release ordering — its publication is what makes a record
/// readable — and a reader re-checks it after copying to detect a write that raced the copy (a
/// per-slot sequence re-check). The RT @c write() is wait-free: a few @c memcpy plus two release
/// stores.
///
/// Single writer (the RT loop), many concurrent readers. Not copyable or movable.
///
/// @warning That guarantee covers @c write() only, and is scoped to it deliberately: @c allocate
///          and @c clear are a *third* kind of writer — they release the storage, so they cannot
///          be made safe by any reader-side sequence check and are **not** covered by the
///          lock-free protocol. The owner must exclude readers around them (@c DeviceManager does
///          it with @c processDataMutex_: the control-plane callers hold it exclusively, every ring
///          reader takes it shared). A reader that skips that lock is a use-after-free waiting for
///          a re-map, not a torn read.
class ProcessDataRing {
 public:
  /// @brief One recorded cycle, copied out by a reader. @c inputs / @c outputs are the raw IOmap
  ///        bytes for that cycle (sized to the live image at record time).
  struct Record {
    uint64_t seq = 0;  ///< Absolute cycle sequence number.
    // Wall-clock epoch nanoseconds at exchange (system clock). u64 holds it until ~year 2554.
    // INTERNAL precision only: epoch-ns today (~1.7e18) far exceeds the 2^53 exact-integer limit
    // of a JavaScript double. The live monitoring row reduces it to epoch MICROSECONDS (ns / 1000)
    // before JSON — epoch-µs stays exact in JS until ~year 2255 and, unlike milliseconds, gives
    // every cycle a distinct timestamp even at sub-millisecond cycle periods (periodUs < 1000).
    // The full ns precision is retained here for the binary dump.
    uint64_t timestampNs = 0;
    int32_t wkc = 0;          ///< Working counter for the cycle.
    int32_t expectedWkc = 0;  ///< Working counter expected at that cycle.
    std::vector<uint8_t> inputs;
    std::vector<uint8_t> outputs;
  };

  ProcessDataRing() = default;
  ~ProcessDataRing();

  ProcessDataRing(const ProcessDataRing&) = delete;
  ProcessDataRing& operator=(const ProcessDataRing&) = delete;

  /// @brief (Re)allocates the ring for an image of @p inputCap / @p outputCap bytes per direction
  ///        and @p capacity cycles, discarding any prior recording (sequence restarts at 0).
  ///
  /// Called from @c DeviceManager::configureProcessData once the process-image sizes are known —
  /// a layout-changing re-map re-allocates, because records under the old layout are undecodable
  /// under a new one. The storage is best-effort @c mlock'd on POSIX so the RT @c write() never
  /// page-faults (process-wide @c mlockall already covers it when RT scheduling is in effect;
  /// this is belt-and-suspenders and silently does nothing if locking is not permitted).
  ///
  /// @warning Frees the previous storage: the caller must exclude every reader (see the class
  ///          warning), and the RT producer must be drained.
  void allocate(uint32_t inputCap, uint32_t outputCap, size_t capacityCycles);

  /// @brief Releases the storage and resets to the unallocated state. Idempotent.
  ///
  /// @warning Same exclusion requirement as @c allocate — it frees what readers are reading.
  void clear();

  /// @brief Whether @c allocate ran with a non-zero capacity.
  bool allocated() const { return capacity_ != 0; }

  /// @brief Records one cycle. RT, wait-free, single-writer. No-op until @c allocate.
  ///
  /// @p inputs / @p outputs are clamped to the per-direction capacities the ring was allocated
  /// with (they match the live image exactly in normal use).
  void write(uint64_t timestampNs, int wkc, int expectedWkc, std::span<const uint8_t> inputs,
             std::span<const uint8_t> outputs);

  /// @brief The producer's next sequence number; @c head()-1 is the newest recorded cycle, and
  ///        @c head()==0 means nothing is recorded yet.
  uint64_t head() const { return head_.load(std::memory_order_acquire); }

  /// @brief Number of cycles the ring can hold.
  size_t capacity() const { return capacity_; }

  /// @brief The oldest sequence number still in the ring: @c max(0, head - capacity). A cursor
  ///        below this was lapped (its data overwritten) and must resync to this value.
  uint64_t oldestValidSeq() const;

  /// @brief Copies the record for @p seq into @p out. Lock-free; retries are the caller's job.
  ///
  /// @return @c true if @p seq is present and was copied without a concurrent overwrite; @c false
  ///         if @p seq is not in the ring (never written, already overwritten) or the copy raced
  ///         the producer (a torn read — the caller may retry or skip the cycle).
  bool readRecord(uint64_t seq, Record& out) const;

  /// @brief The timestamp of the record for @p seq, without copying the record. Lock-free, on the
  ///        same terms as @c readRecord.
  ///
  /// @return The epoch nanoseconds of the cycle, or @c std::nullopt when @p seq is not in the ring
  ///         or the read raced the producer.
  std::optional<uint64_t> timestampOf(uint64_t seq) const;

  /// @brief The timestamp of the newest cycle that @c allocate or @c clear discarded, over the
  ///        whole life of the ring, or 0 when none was discarded.
  ///
  /// A cycle recorded after a given time is gone from the ring when this is later than that time.
  /// A dump of a span uses it to say that the span starts later than asked.
  uint64_t discardedUntilNs() const { return discardedUntilNs_; }

 private:
  // Per-record payload layout in buffer_ (accessed by memcpy, so no alignment constraints):
  //   [0] timestampNs (u64)  [8] wkc (i32)  [12] expectedWkc (i32)
  //   [16] inputBytes (u32)  [20] outputBytes (u32)
  //   [24] input region (inputCap_ bytes)   [24+inputCap_] output region (outputCap_ bytes)
  static constexpr size_t kHeaderBytes = 24;

  std::vector<uint8_t> buffer_;  // capacity_ * stride_ bytes of payload records
  std::vector<std::atomic<uint64_t>>
      seqWords_;  // one publication word per slot; kInvalidSeq = empty
  size_t stride_ = 0;
  size_t capacity_ = 0;
  uint32_t inputCap_ = 0;
  uint32_t outputCap_ = 0;
  std::atomic<uint64_t> head_{0};  // next sequence number to write (monotonic, never wraps)
  bool locked_ = false;            // whether the storage was successfully mlock'd
  // Written by clear, under the same exclusion as clear, so a plain member.
  uint64_t discardedUntilNs_ = 0;
};

}  // namespace mm::node
