# Threading Model

> **Hand-maintained.** This file is derived by reading the source, not generated. GitHub renders
> the Mermaid diagram below. When the threading design or the synchronisation design changes,
> update this file in the same commit.

Motion Master runs **seven long-lived threads**. The main thread *is* the real-time thread. Every
other subsystem starts its own thread *before* `gameLoop.run()` blocks the main thread.

The HTTP API and the WebSocket run on **separate ports, separate event loops and separate
threads**: 61447 and 62281. So a slow HTTP handler can never stall the WebSocket.

Seven is the **named** count, not the number of threads in the process. Two pools and one set of
driver threads sit beside those seven, and all of them matter when you reason about concurrency:

- **32 HTTP worker threads** (`BS::light_thread_pool pool_{32}` in
  `apps/motion_master/http_server.h`). **Every route handler runs on one of these**, not on the
  HTTP event loop. See `mm::api::Router`. So "the HTTP thread" is a dispatcher, and two REST
  requests genuinely run at the same time.
- **One `std::jthread` for each procedure in flight**, owned by `ProcedureManager`.
- **One exchange `std::jthread` for each SPoE drive**, owned by `SpoeFieldbusDriver`, and only
  while that driver has process data configured. Each one sends a process-data request to its
  drive as soon as the previous one has its answer, so the real-time loop never waits on the
  network. See [The SPoE exchange threads](#the-spoe-exchange-threads).
- **One keepalive `std::jthread` for each connected SPoE drive**, owned by `SpoeFieldbusDriver`
  from a scan to the next scan or stop. Every 250 ms it checks how long the drive's connection is
  idle. At 2 s it sends a state read, because the firmware closes a connection that gets no
  request for 5 s. It takes no lock of the driver, only the connection's mutex for that request.

One **child process** also belongs in this picture. The auto-tuning executable
(`libs/auto_tuning/process.h`) is a separate program that serves an HTTP API on loopback. It runs
outside this process, so none of its threads appear here. Two facts about it matter to the
threading model:

- **`main()` starts it before the main thread becomes real-time.** A child inherits the
  scheduling policy of the thread that spawned it, and this child spin-waits across one worker
  thread per core. See [RT_SCHEDULING.md](RT_SCHEDULING.md#a-child-process-inherits-the-policy).
- **The route handler that calls it blocks on an HTTP request.** That call runs on an HTTP worker
  thread, and it holds no lock, so it stalls neither the real-time loop nor another request.

A second child process runs only for the length of one capture. `POST /api/captures` starts
`motion-master-capture` (`apps/motion_master/capture_runner.cc`) with `mm::core::spawnChild` and
waits for it to exit with `mm::core::waitChild`. Three facts about it matter:

- **An HTTP worker thread starts it.** That thread is not real-time, so the child does not
  inherit `SCHED_FIFO`.
- **The worker blocks for the whole capture**, up to 300 s, and holds no lock while it waits.
- **One capture runs at a time.** The atomic flag `captureRunning_` refuses a second request with
  409 while one runs.

A C++ route plug-in (`mm::api`, see [CLASS_DIAGRAM.md](CLASS_DIAGRAM.md)) is ordinary code that
holds a `DeviceManager&`. It may start its own off-real-time `std::jthread` for long work, exactly
as `MonitoringManager` does. Such a thread obeys the same two rules as every non-real-time thread.
Reach the bus only through `DeviceManager` and the driver's methods, which take the driver's
control-plane locks. Never touch the real-time path.

**A user `CyclicTask` adds no thread. It runs *inside* thread 1.** That is the whole point of the
Tier-3 extension surface (`libs/example/example_cyclic_task.cc`). The real-time loop calls a
task's `execute()` between the timer wake and the next deadline. So everything the task calls must
not block and must not allocate. `Device::value<T>()` and `Device::setValue<T>()` are that
surface. `GameLoop` enters the cycle before it calls any task, which is what makes it safe to
reach a `Device` from there. A task writes no guard and checks nothing. See
[LOCKING.md](LOCKING.md#the-cycle-gate).

For the full synchronisation inventory — every mutex, what each one guards, the lock order and the
lock-free protocols — see **[LOCKING.md](LOCKING.md)**.

## Overview

```mermaid
flowchart TB
    subgraph RT["Thread 1 — RT loop (main, SCHED_FIFO 80, 1 ms default)"]
        GL[GameLoop.run] --> PDT[ProcessDataCyclicTask.execute]
        PDT --> EPD[DeviceManager.exchangeProcessData]
        GL --> UT["user CyclicTask.execute<br/>(optional, Tier 3)"]
    end
    subgraph HSRV["Thread 2 — HTTP server loop (port 61447)"]
        HTTP[REST routes]
    end
    subgraph WSRV["Thread 3 — WebSocket server loop (port 62281)"]
        WS[monitoring batches + notifications]
    end
    subgraph SAMP["Thread 4 — Monitoring sampler"]
        MS[MonitoringManager.run]
    end
    subgraph REF["Thread 5 — Parameter refresher workers"]
        PR[ParameterRefresher.work]
    end
    subgraph NB["Thread 6 — Notification bus"]
        BH[NotificationBus.run]
    end
    subgraph SF["Thread 7 — State follower"]
        FS[DeviceManager.followObservedStates]
    end

    HTTP -.->|write a setpoint<br/>lock-free| CELLS[("DeviceParameter cells<br/>(atomic bits, one per object)")]
    HTTP -.->|retime the live loop<br/>atomic period_| GL
    UT -.->|value / setValue<br/>lock-free| CELLS
    EPD -->|read every output cell,<br/>compose the wire image| CELLS
    EPD -->|decode every mapped input<br/>into its cell| CELLS
    EPD -->|append one record<br/>per cycle, wait-free| RING[(ProcessDataRing<br/>recorder)]
    MS -->|read every cycle<br/>via read cursor| RING
    HTTP -.->|point read head-1| RING
    HTTP -->|SDO / FoE / state / registers| SM{{driver control-plane locks<br/>bus lock + drive lock}}
    PR -->|SDO poll| SM
    SM --> DRV[FieldbusDriver / SOEM]
    EPD -->|PDO LRW, no lock| DRV
    MS -->|publish batches<br/>via setPublish| WS
    PR -->|fills SDO-only cells| CELLS
    MS -.->|read SDO-only values| CELLS
    EPD -.->|count short-WKC cycles<br/>relaxed atomics| WKC[("shortWkcCycles<br/>lastWkc / expectedWkc")]
    BH -->|processImageInfo,<br/>processDataMutex_ shared| WKC
    FS -->|re-map or tear down,<br/>busOperationMutex_| SM
    HTTP -->|blocking HTTP request<br/>on a worker thread| AT[["auto-tuning child process<br/>(loopback, own program)"]]
    HTTP -->|spawn and wait<br/>on a worker thread| CAP[["motion-master-capture<br/>(one capture at a time)"]]
```

## The seven threads

| # | Thread | Created in | Purpose | Scheduling |
| --- | --- | --- | --- | --- |
| 1 | **RT game loop** | the main thread becomes it (`main.cc`, `gameLoop.run()`) | Runs each registered `CyclicTask::execute()` once per cycle | `SCHED_FIFO` priority 80, plus `mlockall`, plus an optional pin to one core. `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME)` at **1 ms by default** |
| 2 | **HTTP server** | `std::thread`, `http_server.cc` | uWebSockets HTTPS event loop on **port 61447**. **Dispatch only** — every route handler runs on the 32-thread worker pool | Normal |
| 3 | **WebSocket server** | `std::thread`, `ws_server.cc` | A separate uWebSockets WSS event loop on **port 62281**. Monitoring batches and notifications go out, subscriptions come in | Normal |
| 4 | **Monitoring sampler** | `std::thread`, `monitoring_manager.cc` | Ships every recorded cycle since each monitoring's read cursor to the `setPublish` callback | Normal. `cv_.wait_until(nearest deadline)` |
| 5 | **Parameter refresher** | 4 `std::jthread` workers, `parameter_refresher.cc` | Polls objects that are **not** in the PDO image over SDO, into their parameter cells. The workers read different drives at the same time | Normal. A 10 ms period floor. After each read, the drive is closed to the refresher for as long as the read took. A failing object backs off exponentially, to a 2000 ms ceiling |
| 6 | **Notification bus** | `std::jthread`, `notification_bus.cc` | Reads each source's version counter on that source's own interval, then renders and publishes the ones that moved. Today one source: bus health, every second | Normal. `wait_until(earliest due source)` with a `stop_token`, so `stop()` does not wait the interval out |
| 7 | **State follower** | `std::jthread`, `main.cc` | While the driver refuses state changes, as SPoE does in Monitor mode, calls `DeviceManager::followObservedStates()` so the process image follows the states another master sets. Otherwise it does nothing | Normal. Every 500 ms, with a `stop_token` |

**Thread 1 — the cycle.** `ProcessDataCyclicTask` calls `DeviceManager::exchangeProcessData()`,
which does four things in order. It composes the output image from every output object's cell. It
runs the EtherCAT PDO send and receive. It appends the cycle to the recorder ring. Then it decodes
every mapped input back into its cell. A Tier-3 task runs on this thread too.

The period is retimed live. The loop reloads the relaxed atomic `period_` at the top of each
iteration (`game_loop.cc`, `cyclic_timer_linux.cc`). The thread takes **no lock**. It uses a
`CycleGuard`, which is an atomic depth counter that the loop itself takes around the task list,
relaxed atomic loads and stores on the parameter cells, and a wait-free append to the ring.
`running_` and the diagnostic counters `executedCycles_` and `skippedCycles_` are relaxed atomics.
They are for logging, not for synchronisation.

**Threads 2 and 3 — the servers.** Both use `uWS::Loop::defer()`, an atomic job queue, for
cross-thread work. Both hold `std::atomic` `loop_` and `app_` pointers. **Procedure progress is
deliberately not on the WebSocket.** `ProcedureManager` holds no publish callback, so that surface
is HTTP-poll-only. The WebSocket is isolated from HTTP, so a blocking handler cannot stall the
stream.

**Thread 4 — lossless monitoring.** Each flush ships *every* recorded cycle since the
monitoring's read cursor, which is `[cursor, head)` of the recorder ring, as one batch. It then
advances the cursor. `interval` is the flush **cadence**, from 5 ms to 2000 ms. It is not a sample
rate. PDO values are decoded from the lock-free ring, so the sampler never touches the bus.
SDO-only parameters come from the refresher's cells.

**Thread 5 — the refresher.** It decouples slow mailbox access from high-frequency sampling. It is
also the Tier-3 door: `MonitoringManager::keepFresh` is what lets a cyclic task read an SDO-only
object with `value<T>()`. Each worker takes the drive's control-plane lock for each SDO, and it
releases the refresher's own lock for the duration of the read.

Four workers read different drives at the same time, and no two workers read one drive. So a slow
drive, or a drive that does not answer, delays only its own objects. After each read, the refresher
reads nothing more from that drive for as long as the read took. That limits the refresher to half
of the control-plane time of a drive, so the other callers always find free gaps. The pool stays
below the SOEM driver's `kFrameSlots`, because each read holds a frame slot until it ends.

**Thread 6 — the notification bus.** The real-time thread cannot call a WebSocket server: a publish
allocates, uWebSockets is only safely callable from its own loop, and both can block. But the
real-time thread is the only code that sees a fault when it happens. So it writes plain scalars and
bumps a version counter, and this thread notices and formats. One thread serves every such source.

Each source gives the bus a `revision` — a cheap counter read — and a `render`, called only when
that counter has moved. A counter rather than a flag is what makes it race-free:
there is no clear step to lose an update against, and several bumps between two polls coalesce into
one message carrying current state. A producer bumps with `release` after writing its scalars, and
a `render` reads the counter with `acquire` before them, so a message can never pair a fresh
counter with stale fields.

Today's one source is bus health. A cycle whose working counter comes back below the expected value
is a cycle some device did not answer. `shortWkcCycles` is both the count and the version counter,
because it only ever rises. `DeviceManager::shortWkcCycles()` is one atomic load, which is what
makes it cheap enough to poll; the render then calls `processImageInfo()` for the timestamps, which
takes `processDataMutex_` **shared** because the same call walks the retained image generations.

The render both warns and returns a payload. The warning is what reaches a support log from a
machine nobody was watching; the payload is what reaches a client that is. Whether a source does
one or both is a per-source decision, not a rule. The log line states two ages rather than two
absolute times, so it carries its own reference point:

```text
Process data: 3 cycle(s) answered with a short working counter since the bus came up;
the first was 41.2 s and the last 0.4 s before this line
```

A source sets its own `interval`, and that one number is both its latency floor and its ceiling on
messages: a counter read once a second cannot be reported more often than that. Bus health uses a
second — soon enough that someone watching a fault sees it while they are still looking at what
caused it, and slow enough that a bus faulting at 1 kHz does not report at the rate of the fault.
Nothing is lost to the gap — the count is cumulative and carries the time of the first and last
cycle in it, and the last-seen mark advances only when a message goes out. The bus sleeps until the
earliest source is due, the way the monitoring sampler does, so no source pays for another's
cadence.

The message goes to the single `"notifications"` topic. One topic rather than one per source,
because uWebSockets matches topic names exactly and has no wildcard, so a client could not ask for
all of them and a source added later would reach nobody. Clients tell events apart by `data.event`.

The source lives in the app, not in `DeviceManager`, because a log warning is a **policy**.
`DeviceManager` is meant to be embeddable without one, and it owns no background thread itself.

**Thread 7 — the state follower.** With SPoE in Monitor mode, a PLC owns the drive's state, and
Motion Master sends no state change. But a state change is where `transitionToState` publishes the
process image, so without this thread the image is never published and monitoring never sees the
TxPDO. `followObservedStates()` reads every state, re-maps when a device enters SAFEOP or OP, and
tears down when no device exchanges. A re-map reads the PDO mapping again, because the PLC can
change it in PREOP. The method is one pass with no thread of its own, for the same reason as
above, and the thread lives in `main.cc`. It checks the driver on every pass, because
`POST /api/init` can replace the driver.

### The SPoE exchange threads

SPoE carries process data over TCP, one request and one reply at a time, so a round trip cannot run
on thread 1. Each drive gets an exchange thread instead, and two lock-free structures connect it
to thread 1 (`libs/comm/spoe_process_data.h`):

- **Outputs:** `SpoeOutputSlot`, a triple buffer. Thread 1 writes the newest outputs, and the
  exchange thread sends the newest it finds. Neither waits, and neither sees a half-written frame.
- **Inputs:** `SpoeInputQueue`, a single-producer single-consumer queue. The drive buffers its input
  frames and returns them in batches. The exchange thread queues every frame, and thread 1 takes one
  frame each cycle. That paces the frames to the cycle, which is what lets monitoring see each one
  in order. Thread 1 drops the oldest frames beyond 30, so the inputs never lag by more than 30
  cycles.

The exchange thread shares its drive's `SpoeConnection` with the control plane. The connection's
own mutex makes their requests take turns, one request at a time, which is also all the drive
accepts. The exchange thread never takes the driver's bus lock or a sequence mutex.

The keepalive thread uses the connection the same way. While the exchange thread or the state
follower sends requests, the connection is never idle for 2 s, so the keepalive sends nothing. It
covers the time between a scan and the first SAFEOP, a re-map that failed, and a drive with no
mapped bytes.

## Control plane against the PDO path

The single most important rule is this: **the real-time loop never takes a lock.** It touches only
the process-image IOmap, the atomic parameter cells and the recorder ring. The full detail — the
order, the drain protocol, the invariants — is in [LOCKING.md](LOCKING.md). The shape is:

| Path | Thread | Synchronisation |
| --- | --- | --- |
| PDO exchange | 1 | None. SOEM's port layer is thread-safe internally, and PDO touches the IOmap, which is disjoint from the control plane. With SPoE, thread 1 hands outputs to and takes inputs from the drive's exchange thread through `SpoeOutputSlot` and `SpoeInputQueue`, without a lock |
| Value read and write | any | None. Every object's value lives in its own `DeviceParameter` cell, a `uint64_t` of raw wire bytes reached through `std::atomic_ref`. Writers store into different objects' cells without contention. The real-time loop is the sole composer of the wire image, which is what makes bit-packed objects that share a byte safe |
| Input decode | 1 | None. Each `ProcessImageEntry` carries the owning `DeviceParameter*`, resolved at publish time. So the decode is a walk over contiguous entries, with **no lookup on the real-time path** |
| Reach a `Device` from a cycle | 1 | `DeviceManager::CycleGuard`, taken by `GameLoop` around the whole task list. One atomic increment and one atomic load. It never blocks. A falsy guard means no image is published, and no task runs that cycle |
| Recorder ring | 1 writes. 2 and 4 read | Wait-free append. A reader re-checks a per-slot sequence number after it copies. A cursor lapped by more than a whole ring is detected and resynced |
| SDO, FoE, registers, AL state | 2 and 5 | The driver's control-plane locks, held for a single socket transaction. Over SOEM, work on one drive takes that drive's lock and the bus lock shared, so the mailbox work of different drives runs at the same time. A scan, a re-map and an AL transition take the bus lock exclusive. Never across a sleep, a blocking wait or a user callback |
| Bus health counts | 1 writes. 2 and 6 read | Relaxed atomics in `ProcessData`. The reader reaches them through `processImageInfo()`, which takes `processDataMutex_` **shared**, because it also walks the retained image generations |
| Auto-tuning request | an HTTP worker | None in this process. The call is a blocking HTTP request to the child, and it holds no lock while it waits |
| Frame capture | an HTTP worker | `captureRunning_`, an atomic flag that lets one capture run at a time. The worker waits for the child to exit and holds no lock |

**No long hold, and that is the design.** A procedure that commands and waits for seconds holds a
`DeviceHandle` for its whole duration, *including the sleeps between polls*. `runStoreParameters`,
`runRestoreDefaultParameters` and the `enable()` walk in `runCia402Command` are the examples. A
handle is a `shared_ptr` to the published `DeviceSet`, not a lock, so it keeps the device
constructed while nothing waits for it. A concurrent `scan` publishes a new set, and the procedure
finishes against the retired one. That retired set lives until its last handle releases it. The
procedure still takes the drive's lock for one SDO transaction at a time, so the real-time
loop is untouched. It does **not** hold `busOperationMutex_`, so an AL transition can interleave
with it.

One boundary separates control-plane mutation from real-time work. On one side are `init`,
`reset`, `configureProcessData` and a device's parameter-map swap. The boundary itself is an
atomically published process-image pointer plus an in-cycle depth counter.
`ProcessData::pauseCycle()` publishes `nullptr`, which stops a *new* cycle from starting, because
both `exchangeProcessData` and `CycleGuard` back out on a null image. It then waits out the cycle
already in flight. `resumeCycle()` republishes the image for a mutation that is not a teardown. A
re-map or a rescan publishes a freshly built image instead.

## Lifecycle

Startup and shutdown order (`apps/motion_master/main.cc`):

1. Construct the subsystems. `mm::net::HttpGlobal` comes first, because the HTTP client's
   process-wide state must be initialised once, before any other thread starts.
2. `autoTuning.start()` — spawns the child process and waits for it to serve. **This runs before
   the main thread becomes real-time.** A missing or disabled executable is not an error: only the
   auto-tuning endpoints then fail.
3. `httpServer.start()` — spawns thread 2 and listens on `127.0.0.1:61447`.
4. `wsServer.start()` — spawns thread 3 and listens on `127.0.0.1:62281`.
5. `monitoringManager.setPublish(...)` wires sampler batches to `wsServer.publish`. Then
   `monitoringManager.start()` spawns threads 4 and 5.
6. `notificationBus.setPublish(...)` wires messages to `wsServer.publish`, `addSource(...)`
   registers each feature, then `notificationBus.start()` spawns thread 6. Membership is fixed
   from here on.
7. The `stateFollower` `std::jthread` starts as thread 7.
8. Install the `SIGINT` and `SIGTERM` handlers. Each one flips the loop's stop flag, and both
   steps are async-signal-safe.
9. `gameLoop.run()` — the main thread becomes thread 1 and blocks until stop.
10. On a signal: `gameLoop.stop()` makes `run()` return after the current cycle.
11. `monitoringManager.stop()` — joins threads 4 and 5 *before* the server loops go away.
12. `notificationBus.stop()` — joins thread 6, for the same reason and before the same point.
13. `stateFollower` is stopped and joined, so no re-map runs while the rest shuts down.
14. `wsServer.stop()`, then `httpServer.stop()` — close the listen sockets and join threads 3
    and 2.
15. `autoTuning.stop()` — stops the child. It is stopped here rather than by its destructor, so
    the outcome is logged while the log is still written.
16. The destructors run. The SPoE driver's destructor stops its keepalive and exchange threads and clears each
    drive's PDO mode, so a clean shutdown does not trip a Control-mode drive's watchdog.

Every `CyclicTask` is registered with `gameLoop.addTask()` **before** step 9. Membership is fixed
for the lifetime of the loop.

## Synchronisation primitives

One line each. See [LOCKING.md](LOCKING.md) for what each one guards in detail, and for the lock
order.

| Primitive | Defined in | Role |
| --- | --- | --- |
| `ProcessDataRing` | `libs/node/process_data_ring.h` | Lossless per-cycle history of the raw IOmap. One real-time writer, many lock-free readers |
| `DeviceParameter::bits` | `libs/node/device_parameter.h` | *The* home of every scalar object's value. Lock-free through `std::atomic_ref` |
| `ProcessData::image` and `inCycle` | `libs/node/process_data.h` | The cycle gate: how a control-plane mutation waits out the real-time thread without a shared lock |
| `ControlPlaneLocks` | `libs/comm/control_plane_locks.h` | The SOEM driver's control-plane access: a bus lock, one lock per drive, and a cap on the frames in flight. One transaction at a time on each drive |
| `SpoeFieldbusDriver::bus_` and `Drive::sequenceMutex` | `libs/comm/spoe_fieldbus_driver.{h,cc}` | The SPoE driver's control-plane access: a bus lock that a scan holds exclusive and a request holds shared, and one mutex per drive for a sequence of packets |
| `DeviceManager::busOperationMutex_` | `libs/node/device_manager.h` | A token over an *activity*: one control-plane operation drives the bus at a time |
| `DeviceManager::currentSetMutex_` | `libs/node/device_manager.h` | The published `shared_ptr<DeviceSet>` itself, held for one pointer copy. Device lifetime is the refcount's job |
| `DeviceManager::processDataMutex_` | `libs/node/device_manager.h` | The recorder ring's storage and the retained image generations, against `allocate` and `clear` |
| `ProcessData::publishedMutex` | `libs/node/process_data.h` | The held copy of the published image that `currentImage()` hands to a reader off the real-time thread, held for one pointer copy |
| `Device::parametersMutex_` | `libs/node/device.h` | The per-device parameter map's structure, and its entries' non-atomic fields. Not the cell |
| `GameLoop::period_` | `apps/motion_master/game_loop.h` | The live cycle period. The one cross-thread write *into* the real-time loop |
| `MonitoringManager::mutex_` and `cv_` | `libs/node/monitoring_manager.h` | The monitoring registry and the sampling schedule |
| `ParameterRefresher::mutex_` and `cv_` | `libs/node/parameter_refresher.h` | The tracked-object set and the poll schedule |
| `std::atomic` loop pointers | `http_server.h`, `ws_server.h` | Cross-thread access to each uWS loop, for `defer()` |
| `SpoeOutputSlot` and `SpoeInputQueue` | `libs/comm/spoe_process_data.h` | SPoE process data between thread 1 and a drive's exchange thread. Lock-free, one writer and one reader each |
| `SpoeConnection`'s mutex | `libs/comm/spoe_connection.cc` | One request at a time on a drive's connection, shared by the control plane and the exchange thread |

See also the [class diagram](CLASS_DIAGRAM.md) for ownership, and
[RT_SCHEDULING.md](RT_SCHEDULING.md) for a primer on the primitives thread 1 relies on.
