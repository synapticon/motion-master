# Changelog

All notable changes to Motion Master are documented in this file.

Motion Master ships as a single lockstep version across every artifact — the
`motion-master` server binary, the web apps under `web/apps/*` (Console,
Example), and the `@synapticon/motion-master-client` TypeScript library — because
they all depend on one shared contract, the HTTP API (port 61447) and the
WebSocket protocol (port 62281). One version, one timeline, one changelog.

This changelog records notable *user-facing* changes only. Internal design notes
live in `NEXTGEN.md`, and CI/build plumbing, refactors, and formatting live in the
git history.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Note: `6.0.0` is a pre-release line (`-alpha.N`) with no compatibility guarantees —
the HTTP/WebSocket API may break between any two alphas.

## [Unreleased]

### Added

- The Python client has `initialize_parameters(position, read_values=False)` and the TypeScript client has `initializeParameters(slavePosition, { readValues })`, for `POST /api/devices/{slavePosition}/parameters/init`. The `initialize-parameters` examples use them.
- The Python client has `read_all_parameter_values(position)` and the TypeScript client has `readAllParameterValues(slavePosition)`, for `POST /api/devices/{slavePosition}/parameters/read`. The new `read-all-parameter-values` examples use them.
- Each item of `GET /api/parameter-cache` carries `fileName`, the name of the file in the cache directory. The Console downloads a file under that name.
- A process-data dump holds the working counter of every cycle and the one that was expected at that cycle, so a reader finds the cycles that the bus did not fully answer. The Data Recorder page of the Console shows how many there are, and `MmpdFile` of the TypeScript client has `shortWkcCycles()`. The `.mmpd` format is now version 3. The TypeScript client and the Console still read versions 1 and 2. A client of an earlier release refuses a version 3 file.
- `POST /api/devices/parameters/read` (`readDeviceParameterValues`) reads many parameters of one or more devices in one request, and answers with a value or an error for each. The clients have `read_parameter_values()` and `readParameterValues()`, with the example `read-parameter-values`.

### Changed

- `GET /api/network-adapters` takes `wiredOnly=true`, which lists only the wired hardware adapters that a bus can run on, without the loopback, Wi-Fi, bridges and tunnels. Each entry carries `wired`, the same decision. On macOS, Wi-Fi still counts as wired. The network adapter lists of the Console have a "Wired only" checkbox, which is on by default.
- `POST /api/init` with the SOEM driver and no `networkAdapter` answers 400, not 500. A config file with the SOEM driver and no network adapter is refused when the server starts, with a message that names `fieldbus.networkAdapter`.
- A route that needs the bus answers 409, not 500, when no driver is open: `GET` and `POST /api/scan`, `GET` and `POST /api/devices/state`, `POST /api/devices/state/transition`, `POST /api/devices/state/restart`, `GET /api/devices/diagnostics` and `GET /api/dc-sync`. The error says to call `POST /api/init` first.
- The TypeScript client has one type, `Device`, for the answers of `GET /api/devices` and `GET /api/devices/{slavePosition}`. Its fields `escType`, `mailboxWriteOnce`, `supportsEsc` and `supportsLocate` are required, because the server always sends them.
- The spec gives the body `{error}` to every 404 answer that is about a bus position. The 40 answers that mean only "no device at that position" share the response `NoDevice`.
- Every answer that finds no device at a bus position says "no device at bus position N", with the position. Before, the routes said "no device at that bus position" or "device N not found".
- A number in a request body is checked against its range before it is used. Before, a number above the range wrapped: position 65537 named device 1, and state 65537 named INIT. A position is a whole number up to 65535, an AL state is 1, 2, 3, 4 or 8, and a `timeout` is a whole number of milliseconds from 0 to 2147483647. This holds for `POST /api/devices/state`, `POST /api/devices/state/transition`, `POST /api/devices/state/restart` and the rows of `POST /api/process-data/outputs`. The `timeoutMs` of `PUT /api/devices/{slavePosition}/watchdog` is at most 2147483647.
- `POST /api/devices/state`, `POST /api/devices/state/transition` and `POST /api/devices/state/restart` take `timeoutMs` in place of `timeout`, so the field names its unit.
- The `positions` query accepts a hex position such as `0x2`, as a path parameter does.
- `POST /api/devices/state/restart` takes the body of the other two state routes, `{state, positions, timeoutMs}`. The field `target` is now `state`, and it is required: an empty body no longer restarts every device to OP. The route answers 409, not 500, when no scan found a device.
- `POST /api/devices/state` and `POST /api/devices/state/transition` answer 409, not 500, when no scan found a device.
- `GET /api/config` answers with `file`, the config file that the server read or null, and `config`, the configuration it started with. For each directory that the config file leaves empty, `config` gives the directory in use. The Console shows the file on the Connection page.
- `POST /api/devices/{slavePosition}/parameters/init` answers 409, not 500, for a device with CoE in INIT or BOOT, and reads nothing. The error names the state. Before, the failed read also stopped the automatic read of the object dictionary when the device entered PREOP.
- A boolean query parameter takes `true` or `false` and answers 400 for any other value: `readValues` of `POST /api/devices/{slavePosition}/parameters/init`, `wiredOnly` of `GET /api/network-adapters` and `live` of `GET /api/devices/{slavePosition}/config-file`. Before, `readValues` also took `1`, and any other value read as false without an error.
- The operation `readAllDeviceParameters` of `POST /api/devices/{slavePosition}/parameters/read` is now `readAllDeviceParameterValues`, because it reads the values and keeps the list. The path stays the same. The Console button "Read all values" is now "Read values".
- `POST /api/devices/{slavePosition}/parameters/read` answers 409 for a device with CoE in INIT or BOOT, and reads nothing. The error names the state. Before, it answered 200 with the held values, which looked as if they were read. It also answers 409, not 500, for a device with no parameter list, and the error says to call `POST /api/devices/{slavePosition}/parameters/init` first.
- `GET /api/devices/{slavePosition}/parameters/{index}/{subindex}` takes `source=auto` or `source=cache`, and answers 400 for any other value. Before, any value other than `cache` read as `auto`, so a misspelt `cache` read the bus. With `source=auto`, a write-only entry answers 400 and nothing is read. Before, the drive refused the read, the route answered 500, and a value that the master wrote turned from `synced` to `stale`. The Console disables the refresh button of a write-only entry. With `source=cache`, the answer carries no `fieldbus` metric in `Server-Timing`.
- The operations `readParameter` and `writeParameter` are now `readDeviceParameterValue` and `writeDeviceParameterValue`, like the other operations on the parameters of a device. A program that calls them by name through `client.api` in TypeScript or `call()` in Python must use the new names. The paths do not change. The helpers `read_value` and `write_value` of the Python client are now `read_parameter_value` and `write_parameter_value`, and `readValue` and `writeValue` of the TypeScript client are now `readParameterValue` and `writeParameterValue`. `wait_for_value` and `waitForValue` are now `wait_for_parameter_value` and `waitForParameterValue`. The examples `read-parameter`, `write-parameter` and `read-all-parameters` are now `read-parameter-value`, `write-parameter-value` and `initialize-parameters`.
- `PUT /api/devices/{slavePosition}/parameters/{index}/{subindex}` refuses more requests, and nothing is written for any of them. A device in INIT or BOOT answers 409. Before, the write answered 200 and held the value in the cache as `pending`, but nothing sent it later. A read-only entry answers 400. Before, the value went into the cache and the drive refused the download. A byte array with an element that is not a whole number from 0 to 255 answers 400, also in `POST /api/process-data/outputs`. Before, `[300]` wrote 44, and `["a"]` answered 500.
- `GET /api/devices/{slavePosition}/sdo/{index}/{subindex}` answers 409 for a device in INIT or BOOT, and reads nothing. Before, the upload was sent in every state: in INIT it waited for the mailbox timeout, and in BOOT it went to the bootloader. The operations `sdoUpload` and `sdoDownload` are now `readSdo` and `writeSdo`, like every other read and write of the bus. A program that calls them by name through `client.api` in TypeScript or `call()` in Python must use the new names. The paths and the helpers `read_sdo`, `write_sdo`, `readSdo` and `writeSdo` do not change.
- The items of the parameter cache are named files, as in the user cache. The operations `listParameterCacheEntries`, `getParameterCache` and `deleteParameterCache` are now `listParameterCacheFiles`, `getParameterCacheFile` and `deleteParameterCacheFile`, and the schema `ParameterCacheEntry` is now `ParameterCacheFile`. The helpers `list_parameter_cache_entries`, `read_parameter_cache_entry` and `remove_parameter_cache_entry` of the Python client are now `list_parameter_cache_files`, `read_parameter_cache_file` and `remove_parameter_cache_file`, and those of the TypeScript client are now `listParameterCacheFiles`, `readParameterCacheFile` and `removeParameterCacheFile`. The paths do not change. The Console counts "cache files".
- `GET /api/parameter-cache/{id}` says in its 404 why there is no file: the id has the wrong form, or no file has this id. Before, both said "no cache entry with that id".
- `DELETE /api/parameter-cache/{id}` says in its 404 why no file was deleted: the id has the wrong form, no file has this id, or the file system refused the delete. Before, every 404 said "no cache entry with that id".
- `PUT /api/devices/{slavePosition}/sdo/{index}/{subindex}` answers 409 for a device in INIT or BOOT, and writes nothing. Before, the download was sent in every state. The server also sends no SDO transfer of its own to a device in INIT or BOOT, such as a read of the PDO mapping. Before, such a transfer waited for the mailbox timeout in INIT, and went to the bootloader in BOOT.
- `GET /api/devices/{slavePosition}/pdo-mapping` reads the mapping of a device without CoE, such as an I/O terminal, from its SII, in every AL state. Before, it answered with an empty mapping. The new field `origin` says where the mapping was read: `objectDictionary` or `sii`. The PDO Mapping page of the Console shows a mapping from the SII and does not let you edit it.
- `GET /api/devices/{slavePosition}/pdo-mapping` answers 500, not 409, when a read of the mapping fails. It answers 409 only for a device with CoE in INIT or BOOT, and the error names the state.
- `PUT /api/devices/{slavePosition}/pdo-mapping` answers 409 only for a device that is not in PREOP. A write that fails, or a mapping read back that differs, answers 500. A mapping with more than 255 PDOs or entries, and a device without CoE, answer 400. Before, all of them answered 409.
- `PUT /api/devices/{slavePosition}/pdo-mapping` takes a `pdoIndex` from 0x1600 to 0x17FF in `outputs` and from 0x1A00 to 0x1BFF in `inputs`, and answers 400 for any other. Before, it wrote to whatever object the index named.
- `POST /api/devices/parameters/write` (`writeDeviceParameterValues`) replaces `POST /api/process-data/outputs` (`stageProcessDataOutputs`). It writes many parameters of one or more devices, not only mapped outputs. Each value follows the rules of `writeDeviceParameterValue`, and its result says whether it went out in the process data (`via: "pdo"`), over SDO (`via: "sdo"`) or not at all (`error`). A device in INIT or BOOT refuses the value. Before, the server kept it and sent it when the device reached SAFEOP or OP. The answer is an array, not `{results}`. The route answers 409 with no driver open, and 400 for an empty body. The clients have `write_parameter_values()` and `writeParameterValues()`, with the example `write-parameter-values`.

### Fixed

- The page at `/` of the server links to the documentation at `motion-master.synapticon.com`, and no longer links to `/api/registers`, which does not exist.
- `POST /api/devices/{slavePosition}/parameters/init?readValues=true` no longer reads write-only entries, such as 0x1024:00 OS command mode on SOMANET devices. Before, each such read failed, logged a warning, and turned a value that the master wrote from `synced` to `stale`. `POST /api/devices/{slavePosition}/parameters/read` already skipped them.
- The spec of `GET /api/devices/{slavePosition}/parameters` names every call that fills the parameter list. Before, it named only `POST /api/devices/{slavePosition}/parameters/init`. It also says that the route does not touch the bus.
- A failed SDO download of `PUT /api/devices/{slavePosition}/parameters/{index}/{subindex}` left the new value in the cache, marked `pending`. The cache now takes the value only when the download succeeds. A failed download keeps the value the drive last confirmed and marks it `stale`.
- A successful `PUT /api/devices/{slavePosition}/sdo/{index}/{subindex}` left the cached value of the object `synced`, although the drive may now hold another value. A `synced` value now turns `stale`. The cache does not take the written bytes. The spec no longer says that the byte count must match the object, because the server sends the bytes unchanged and checks nothing.
- A rescan could free the process image while a parameter read, the monitoring or `POST /api/process-data/outputs` still used it. A read off the real-time thread now holds the image until it is done, and a rescan does not wait for it (#302).
- `GET /api/parameter-cache` listed a copy of a cache file under another name, with the id of the original. `GET` and `DELETE /api/parameter-cache/{id}` could not reach the copy with that id. The list now leaves such a file out. It is also sorted by `id`. Before, its order could change between two calls.
- A parameter name from the drive that is not valid UTF-8 stopped the parameter cache file of that device from being written, so the device was never cached. The file now holds U+FFFD in place of each invalid byte.
- A read of the number of assigned PDOs (0x1C12:00 or 0x1C13:00) that failed counted as "no PDOs". `GET /api/devices/{slavePosition}/pdo-mapping` then answered 200 with an empty mapping, also for a device with CoE in INIT or BOOT. A step to SAFEOP published a process image without the objects of that direction. The failed read is now an error, and the step to SAFEOP maps the bus again, up to three times.
- The PDO mapping of a device without CoE included the PDOs of its SII that no Sync Manager carries. Such a PDO is not in the process data. The objects after such a PDO got a wrong offset, or the step to SAFEOP failed.
- `GET /api/devices/{slavePosition}/pdo-mapping` left out a PDO that the device assigns but does not have in its object dictionary, such as the alignment PDOs 0x1701 and 0x1B01 of a Circulo with a Safe Motion Module. So the mapping did not show the whole assignment. The answer now lists such a PDO with no entries. `GET /api/eni` exports it too.
- `PUT /api/devices/{slavePosition}/pdo-mapping` failed for every mapping with a PDO whose entries are fixed, such as the safety PDOs 0x1700 and 0x1B00 of a Circulo with a Safe Motion Module, and left the device with a part of the mapping. It now assigns such a PDO without writing its entries. A request with other entries for it answers 500.
- `PUT /api/devices/{slavePosition}/pdo-mapping` checked the entries that it read back, but not which PDO holds them. It now checks both. It also read the mapping a second time for the answer, and a failure of that read answered 500 after a good write. It now answers with the mapping that it checked.
- `GET /api/process-image` kept the expected and the last working counter after a reset and after a scan, so it could report 12 of 12 with no device exchanging. Both are now 0 then. After a new map, `lastWkc` is 0 and `healthy` is false until the first cycle of that map was answered. Before, they could describe a cycle of the map before it.
- The Process Image page of the Console gave the size of the listed objects as the size of the image, which is too small when a mapping contains padding, such as that of a Circulo with a Safe Motion Module. It now shows the size of the image and how many bits of it are padding.
- The period of the game loop is at most one second, 1000000 µs, in `PUT /api/game-loop` and in `gameLoop.periodUs` of the config file. The loop sees a stop or a new period only once per cycle, so a long one made the server slow to react. On Linux and macOS, a period above one second also made the loop run without waiting. That is fixed too. The route also answers 400 for a number that does not fit. Before, 4294967297 set a period of 1 µs.
- `PUT /api/game-loop` answers after the loop runs with the new period, so its counters describe only that period. Before, the answer could show the new period beside the counters of the old one. It answers 500 when a stalled loop does not apply the period within 2 s. `GET /api/game-loop` gives the period that the loop runs with.
- `POST /api/process-data/dump` could replace an earlier dump. Two dumps in the same second got one file name when no cycle was recorded between them, and the second overwrote the first. The number at the end of the name now counts the dumps since the server started. Before, it was the sequence of the last cycle.
- `POST /api/process-data/dump` answers 500, not 409, when it cannot write the file, for example because the disk is full. It answers 409 only when there is nothing to dump.
- A process-data dump of a full recorder could lack its oldest cycles, because the loop overwrote them while the dump was made. The field `startSequence` of the `.mmpd` file named a cycle that was not in the file, and a dump with `from` did not have its incomplete-start flag set. The file now names the first cycle that it holds, and the flag is set.
- With SPoE in Monitor mode, a write of an output of an exchanging device answers 409 and names the reason. Before, `writeDeviceParameterValue` answered with success, and the value reached no drive, because the PLC sends the outputs in that mode.
- `GET` and `PUT /api/devices/{slavePosition}/watchdog` could answer `running: true` for a disabled watchdog, because the drive's status register reads the same for an active and a disabled one. `running` is now true only while the watchdog is enabled.
- The Fieldbus Diagnostics page of the Console showed a red "Expired" for a watchdog that no output had started yet, for example in PREOP after power-on. It now shows "Not running". A failed read shows the error of the server, not "Not available on this transport".
- `PUT /api/devices/{slavePosition}/watchdog` answers 400, not 500, for a timeout that is too long for the device, and the error names the longest one. The spec and the Console now say what a disabled watchdog means, and when an enabled one takes effect.
- `GET` and `PUT /api/devices/{slavePosition}/watchdog` failed when one frame came back later than 2 ms. They now wait up to 100 ms for each register.

## [6.0.0-alpha.142] - 2026-12-12

### Changed

- **Every release has a container image on Docker Hub.** Each version is published as
  `synapticon/motion-master:<version>` for `linux/amd64` and `linux/arm64`, starting with this
  release. There is still no `latest` tag, so name the version to run it.

## [6.0.0-alpha.141] - 2026-12-11

### Added

- The server answers more than one web app. `server.corsOrigins` in the config file is a list of
  origins, and the default holds `https://motion-master.synapticon.com` and
  `https://oblac-drives.synapticon.com`. Add the origin of a web app of your own to the list. `["*"]`
  allows every origin. `tools/run.sh` takes a comma-separated `CORS_ORIGINS`. `tools/run-dev.sh` allows every origin, so the hosted web apps reach a development server, unless `CORS_ORIGINS` is set.

### Changed

- **Breaking:** `server.corsOrigin` is replaced by `server.corsOrigins`. A config file that still
  has `server.corsOrigin` is refused at startup, with a message that names the new key.
- **Breaking:** the variable `CORS_ORIGIN` of `tools/run.sh` is replaced by `CORS_ORIGINS`.
- The `OPTIONS` preflight answers 204, not 200.

### Security

- A web page from an origin that is not in `server.corsOrigins` can no longer command a drive. A
  browser sends a POST with a `text/plain` body or with no body without a preflight, so such a page
  could change an AL state or release a brake, although it could not read the answer. The server now
  refuses such a request with 403 before it runs, on the HTTP API and on the WebSocket. It also
  refuses a GET with no origin from another site, such as one from an image tag. A program such as
  curl, a Python script or a Node.js program sends no origin and is not affected.

## [6.0.0-alpha.140] - 2026-12-10

### Changed

- The glscope package on npm has keywords, an author, a link to the issues, and a description that
  matches its README.

## [6.0.0-alpha.139] - 2026-12-10

### Added

- The glscope demo has the fields "Chart width" and "Chart height" in the Rendering tab. They set
  the size of the chart in CSS pixels, and they show the new size after a drag of the handle at the
  bottom right corner. An empty field gives the chart its size from the page.
- The glscope demo has the waveform "slider". Its value comes from a slider between min and max in
  the Data tab, and live data steps to each new value. A move of the slider leaves the range of the
  scale as it is, so it shows how an auto range grows and shrinks.

### Changed

- glscope holds its cover images only while a trace is wide, and frees them when none is. A chart
  of plain lines saves 16 bytes per pixel of the canvas, about 10.7 MB for 2000 × 333 device pixels.
  `estimateMemory` takes the new required field `wideTraces` for this, so a caller must now pass
  it.
- glscope shows an outline inside the chart while it has the focus from the keyboard, such as from
  the Tab key, in the theme colour `axisText`. A click shows none.

### Fixed

- glscope leaves out a gap in a trace of width 1 in its shader, as it does for a wider trace. A
  segment with a `NaN` x or value is not drawn. Before, the gap depended on what the GPU did with a
  `NaN` point, which WebGL does not define.
- glscope breaks a reduced line at a gap in x that reaches into another pixel column. Before, the
  line joined the rows on the two sides, however wide the gap was. A `NaN` value no longer hides the
  other values of its pixel column: the reduction skips it, and a pixel column of `NaN` values only
  is a gap.
- The resize handle of the glscope demo works in Safari. The chart covered the handle, and Safari
  gave the press to the chart.

## [6.0.0-alpha.138] - 2026-12-10

### Added

- glscope takes the option `maxPixelRatio`, the largest pixel ratio that the chart draws at (#276).
  On a screen with a higher ratio, such as a phone, the chart draws fewer pixels, and the browser
  scales the canvas up. Lines, text and the mouse keep their size in CSS pixels. `setMaxPixelRatio`
  changes it at run time, and `dataInfo.pixelRatio` reports the ratio that the chart draws at. The
  demo has a "Max pixel ratio" field in the Rendering tab, and the benchmark has one to compare a
  run with and without the cap.

## [6.0.0-alpha.137] - 2026-12-10

### Added

- glscope reports the memory that it holds. `dataInfo.memory` gives the bytes on the CPU and on the
  GPU, and the part of the reduction in each. The columns of fixed data are the arrays that the page
  gave to `setData`, because glscope keeps them and does not copy them. The GPU bytes are the sizes
  that glscope asked for, because a browser does not report the memory of the GPU. The benchmark shows the CPU and the
  GPU memory of each case, and the demo shows them in its info line. `estimateMemory` computes the
  same numbers from the settings before the chart holds the data, and the memory estimate of the
  demo uses it. `dataInfo` also reports the size of the canvas in device pixels.

### Changed

- `setReduction(false)` in glscope frees the pyramids, the GPU copies, the textures of the min/max
  pass and the buffer of the reduced points. The next draw that reduces builds them again.

## [6.0.0-alpha.136] - 2026-12-09

### Changed

- Motion Master has a flat logo: the M of triangles in three turquoise tones on a slate tile, in
  place of the photo of stone tiles. It stays sharp at every size, down to the 16 px favicon. The
  Console, the Example app and the landing page show it, and the Console no longer requests a
  favicon that does not exist.

## [6.0.0-alpha.135] - 2026-12-09

### Added

- glscope shows its draw statistics (#267). With `showStats` on, a label in the top right corner of
  the plot shows the draws in the last second and the mean CPU and GPU time of a draw. The GPU time
  needs `EXT_disjoint_timer_query_webgl2`. `dataInfo` reports the number of draws and the CPU time
  of the last draw.
- glscope zooms an axis with Shift and a drag, for a mouse without a wheel. On a y axis, a drag up
  zooms that scale in and a drag down zooms it out. On the x axis, a drag to the right zooms in. The
  zoom keeps the value where the drag began in its place. A drag over the whole plot zooms 4 times
  by default, and the option `dragZoomFactor` changes it.
- glscope takes the option `fitMargin`: the room that Fit y and an auto range leave on each side of
  the data, as a share of its range. It is 0.05 by default, the margin that was fixed before.
- glscope has a logo, `logo.svg`: white bars on a red square, each bar the range from the minimum
  to the maximum of one pixel column, as glscope draws dense data. The README shows it, and the
  demo and the benchmark page show it in their header and use it as their icon. Both pages have
  the footer of motion-master.synapticon.com. `PageHeader` takes an optional `icon`.

### Changed

- A reset of glscope no longer ends a pause. During a pause, `resetX()`, `resetView()`, the reset
  keys and a double-click go back to the visible x at the pause, so a reset undoes a zoom into the
  paused rows. `resume()`, `toggleLive()` and the Space key end a pause.
- The glscope demo groups its controls in tabs under the chart and explains each one (#279). Each
  tab starts with the terms it uses. Each control has one sentence under it and a help button with
  more detail. The chart runs when the page opens. The Data tab sets how often live data goes to the
  chart. "Scale per drive" on the Data tab gives each drive its own scale per quantity, so a y zoom
  in the lane of one drive does not change the lanes of the other drives. A switch at the top
  selects the light or the dark theme, starts from the theme of the operating system, and keeps the
  choice for the next visit. The buttons under the chart show the key of their action, and the Keys
  tab changes it. The demo uses the units of a drive, such as increments for position and permille
  for torque.
- The glscope benchmark page is now `benchmark.html`, and it looks like the demo, with the same
  header, bar and theme switch (#279). Each column header explains its value. A frame median that
  does not fit 16.7 ms shows in red. During a run, the page shows the number of the case that runs
  and the number of cases. The Markdown copy holds the rows and the draws per case. A complete run
  gets a score from the slowest frame median with reduction on: Smooth fits 60 Hz, Usable fits
  30 Hz, and Slow fits neither.

### Fixed

- glscope keeps the text of its axes inside the chart at a larger font size. The width of a y axis,
  the height of the x axis, the room for a unit, the room per tick label and the height of a limit
  label were fixed for a font size of 11 px, so a theme with 18 px cut off the y labels and the
  units. They now grow with the `fontSize` of the theme.
- glscope shows a selection in every lane that it zooms. Every lane shares x, so a selection of x
  zooms every lane, but it showed only in the lane where the drag began. A selection of y zooms the
  scales of its lane, and a scale has one range in every lane that shows it, so the selection now
  also shows in the other lanes with one of those scales.

## [6.0.0-alpha.134] - 2026-12-07

### Added

- glscope takes rows and gives them back (#267). `appendRows` and `setDataRows` take rows of the x
  and the values, with `null` for a gap, and `copyRows` and `copyColumns` copy every row the chart
  holds or only the rows in the visible x. `xScale` and `xUnit` set how x reads, so x can be in any
  unit, and `xOrigin` makes the labels count from the first row.

### Changed

- The Console draws every chart with glscope (#267). One panel serves the Motion, Monitorings,
  Recorder and High Resolution Data pages. It has a toolbar to pause, resume and clear live data, to
  reset the view, to choose the window and to download CSV, the statistics of the cycle time, and a
  legend that shows the value of each trace and hides or shows it. The Motion page shows position,
  velocity and torque in one chart, position on the left axis and the other two on the right. The
  Monitorings page keeps the newest 120 000 rows, 2 minutes at 1 kHz, where the number of samples
  to keep was a setting. The Console no longer uses uPlot.

## [6.0.0-alpha.133] - 2026-12-07

### Added

- The npm package `glscope`, a time-series chart that draws with WebGL2, published at the version
  of this repository and MIT-licensed for use outside Motion Master (#266). It shows live data in a
  ring of a fixed number of rows, or fixed data of any length, in lanes with their own y axes. It
  has zoom and pan with the mouse and the keyboard, scales with a fixed or an automatic range, a
  hover readout, two measurement cursors, limit lines, a light and a dark theme, and numbers in a
  chosen language. A pause holds the view while new rows are collected. Lines can be wider than 1
  pixel, with round joins and smooth edges. Dense rows are drawn as the minimum and maximum of each
  pixel column. The GPU finds them in a pyramid of blocks of rows, so the cost of a frame does not
  grow with the number of visible rows. A wide line blends each pixel once, also where its segments
  overlap. On a laptop with Intel Arc graphics, 25 traces at 1 kHz in a 2-minute window draw in
  less than 8 ms per frame, at a line width of 1 or 3. The chart draws again after the browser
  restores a lost WebGL context, with no data lost. `glscope/react` holds `GlscopeReact`, the chart
  as a React component. The Console does not use the chart yet.
- The glscope demo, with a control for every option of the chart, and a benchmark page that times
  a draw by the number of traces, the visible span, the line width and the reduction, on the CPU and
  on the GPU.

## [6.0.0-alpha.132] - 2026-11-27

### Fixed

- **Over SPoE, the connection to a drive stays open while nothing else talks to it.** The firmware
  closes a connection that gets no request for 5 s, and only a scan connects again. That happened
  in Control mode in INIT, PREOP or BOOT before the first SAFEOP, so a firmware installation that
  started more than 5 s after a scan failed at its first file request. Motion Master now sends a
  state read to a drive whose connection is idle for 2 s (#256).

## [6.0.0-alpha.131] - 2026-11-24

### Fixed

- A Circulo with a Safe Motion Module reaches SAFEOP and OP again. Its PDO assignment lists the
  alignment PDOs 0x1701 and 0x1B01, which are not in its object dictionary, and every map of the bus
  failed since 6.0.0-alpha.97 (#257). Such a PDO is now mapped with no bits, and the server log says
  so. A drive that another master, such as TwinCAT, configured since its last power cycle keeps that
  master's padding size and refuses SAFEOP. Switch the drive off and on to clear it. The firmware
  issue is synapticon/somanet_software#5862.

## [6.0.0-alpha.130] - 2026-11-24

### Changed

- **Breaking:** the subcommand `discover-ethernet` is now `discover-ethernet-devices`, the same name
  as the HTTP route and the client helpers. The example programs are now
  `discover-ethernet-devices.py` and `discover-ethernet-devices.ts`.
- **Breaking:** "adapter" is now "network adapter" everywhere, because in EtherNet/IP an adapter is
  a device on the network. `GET /api/adapters` is `GET /api/network-adapters`, and the subcommand
  `list-adapters` is `list-network-adapters`. The config key `fieldbus.adapter`, the `adapter` field
  of `POST /api/init` and of the capture routes, and the `adapter` query parameter and result field
  of the Ethernet discovery are all `networkAdapter`. The CLI option `--adapter` is
  `--network-adapter`. The Python helpers take `network_adapter`, and the TypeScript helpers take
  `networkAdapter`. A config file with the old key `adapter` starts with no network adapter.
- `tools/adapter-report.sh` is now `tools/network-adapter-report.sh`.
- The shortest Ethernet discovery time is 1000 ms, up from 501 ms. An EtherNet/IP stack can raise
  an answer delay below 500 ms to 500 ms, so a shorter discovery could stop before the answer came.

## [6.0.0-alpha.129] - 2026-11-23

### Added

- Motion Master finds the drives on an Ethernet adapter and their IP addresses, so a user does not
  type them for SPoE. It sends a PROFINET DCP Identify All and an EtherNet/IP ListIdentity request,
  and listens for LLDP. It opens no connection to a drive. Three ways reach it:
  `GET /api/ethernet/discovery?adapter=<name>&durationMs=<ms>`, the command
  `motion-master discover-ethernet --adapter <name>`, and the Console Fieldbus page, which adds the
  selected addresses to the IP address list. A discovery takes 2 s by default. A discovery of 35 s
  also finds a drive that only sends LLDP. Both clients have `discoverEthernetDevices`. Linux,
  Windows and macOS (#254).

### Changed

- `--list-adapters` and `--update-cert` are now the subcommands `list-adapters` and `update-cert`, like
  every other command that does one job and exits. Run `motion-master list-adapters` and
  `motion-master update-cert`. The old flags are refused. `update-cert` still takes `--config`,
  `--cert-url` and `--key-url`.

## [6.0.0-alpha.128] - 2026-11-23

### Fixed

- On Linux x86-64, the binary of the deb and rpm packages starts again on a machine without OBLAC
  Drives. Started by a user other than root, it stopped with "error while loading shared libraries:
  libMU_3SL_interface.so.3". The binary has file capabilities, so the Linux loader ignored the
  directory of the binary. The binary now names `/opt/motion-master` as a second place to find the
  library. On a machine with OBLAC Drives, the binary now loads its own copy of the library instead
  of the copy of OBLAC Drives.

## [6.0.0-alpha.127] - 2026-11-16

### Added

- Both clients write one debug line per HTTP request: the method, the path, the status, the round
  trip, and the times `server` and `fieldbus` from `Server-Timing`, such as
  `GET /api/devices/1/sdo/4096/0 200 round-trip 3.557 ms, server 1.416 ms, fieldbus 1.356 ms`. Each
  client follows the convention of its platform. The TypeScript client turns it on with
  `DEBUG=motion-master-client:http`, the convention of the `debug` package of Node.js. The Python
  client writes it to the logger `motion_master_client.http`, which a script sets to DEBUG, and
  every Python example turns it on with `-v` or `--verbose`.
- Every operation of the API can go through the generated client `client.api`, which returns the
  response with its headers. The generator sends a file as `application/octet-stream` and an XML
  document as `application/xml`, where it sent every body as JSON, so a file arrived as `{}`. The
  rule is in templates in `web/packages/motion-master-client/templates/`, and swagger-typescript-api
  is pinned to 13.12.2. A binary body, the ESI of `parseEsi` included, is a `Blob` or a
  `Uint8Array`, where it was a `File` or a string. The
  helpers that sent a file with their own `fetch` use the generated calls, and the Console reads the
  times of the requests it times from the responses of the generated calls.

- Each variable of the process image that `POST /api/eni/parse` returns has `devicePosition`, the
  device whose window holds it, `object`, the index and subindex of its object from the PDOs of
  that device, and its name split at the first dot into `scope` and `signal`. The Console's ENI
  page reads them in place of its own copies.
- Both clients format a duration with `formatDuration(ms)` and `format_duration(ms)`, always with
  three decimals, such as `0.087 ms` or `2.745 s`, and a byte count with `formatBytes(bytes)` and
  `format_bytes(count)`, such as `87.0 KiB`. Both round half up, so they write the same digits. The
  Console uses them in place of five copies of a duration formatter and two of a byte formatter, one
  of which wrote KB. `formatTimes(roundTripMs, { serverMs, fieldbusMs })` and `format_times()`
  write the times of one request, such as `round-trip 3.557 ms, server 1.416 ms, fieldbus 1.356 ms`.
  The Console shows the times of every request it times with it, on every page, and the debug log of
  both clients writes them with it, so the two read alike.
- `MonitoringRecording.toCsv()` and `to_csv()` return the CSV text that `writeCsv()` and
  `write_csv()` write, such as for a download in a browser.
- The TypeScript client exports `DEFAULT_HOST`, `DEFAULT_HTTP_PORT` and `DEFAULT_WS_PORT`, from
  which it builds `API_BASE_URL` and `WS_URL`. The Console's Connection page uses them.

- Each parameter of a device, as `GET /api/devices/{slavePosition}/parameters` and the other
  parameter routes send it, has `readable`, `writable`, `rxPdoMappable` and `txPdoMappable` beside
  its raw `access` word (ETG.1000.6), and `pdoMappingObject`, which is true for a PDO mapping object
  of CiA 301, 0x1600 to 0x17FF or 0x1A00 to 0x1BFF. The Console reads them in place of its own
  copies of the bits and the ranges. For a raw word from elsewhere, such as a parameter cache file,
  both clients decode it with `objectAccess(access)` and `object_access(access)`, which also give
  the backup and settings bits and the text `RW`, `RO`, `WO` or `—`.
- `GET /api/bus-config` and the parsed SII name the bits and codes they send. The bus config has
  `protocolNames` and `coeDetailNames` beside `protocols` and `coeDetails`, and a `typeName` for
  each sync manager and FMMU. The SII has `mailboxProtocolNames`, `coeDetailNames`,
  `syncManagerTypeName` and `fmmuUsageNames`. The names follow ETG.2010 and the ESC datasheet. The
  Console reads them in place of two copies of its own tables, and names an FMMU whose type is 3
  `Inputs and outputs`, where it wrote `SM status`, and the sync manager types 5 and 6, dynamic
  outputs and inputs.
- Both clients read a procedure run with `stepValue(snapshot, id)`, the value one step produced,
  and `procedureFailure(snapshot)`, why a run failed or was cancelled, and convert the text of one
  parameter with `procedureParameterValue(parameter, text)`, by the type its descriptor declares.
  The Python twins are `step_value()`, `procedure_failure()` and `procedure_parameter_value()`. The
  Console, both `run-procedure` examples and the production scripts use them in place of their own
  copies. So the examples check the range of an integer and the length of a byte list, as the
  Console did, and the Console reads bytes separated by commas as well as by spaces. A list splits
  on commas and line breaks in both: the Console split it on line breaks only, and the examples on
  commas only.
- The CiA402 status, `GET /api/devices/{slavePosition}/cia402`, has `activeTarget`: the kind of the
  target that the active operation mode acts on, as `POST …/cia402/target` takes it, and the index
  and subindex of its object, such as `{"kind": "velocity", "index": 24831, "subindex": 0}`. It is
  null in a mode with no linear target. The server decides it, so a client keeps no table of the
  modes. The Console's motion row reads it in place of its own table, and the Console names the
  objects of the Tuning, Motion, Firmware and iC-MU pages with `Cia402`, `Somanet` and `Profile`.
- Both clients say whether a device in an AL state answers mailbox requests with
  `mailboxActive(alState)` and `mailbox_active(al_state)`: in PREOP, SAFEOP and OP, as the server
  decides. The Console uses it, `alStateName()` and `AlState` in place of its two label tables, two
  copies of the mailbox states and the bare numbers of the AL states. The Control page names an
  unknown state `UNKNOWN`, where it wrote `0x0`.
- The TypeScript client streams the batches of a monitoring with `streamMonitoring(topic)`, which a
  program reads with `for await`.
- The TypeScript client builds a client from `config.jsonc`, JSON with comments, with
  `MotionMasterClient.fromConfig()`, in Node.js. The file has the keys of `config.toml` of the Python
  client, in camelCase.
- The TypeScript client has an example program for every task that the Python client has one for,
  in `examples/`, with the same name, options and output. They run with `tsx`, read their options
  with commander, and print what they do with `--help`. `clients/PARITY.md` lists every pair, and
  CI fails when a client has an example that its twin lacks.
- Both clients read and write objects and files with `writeValue()`, `readSdo()`, `writeSdo()`,
  `listFiles()`, `readFile()`, `writeFile()` and `removeFile()`, and the Python twins
  `write_value()`, `read_sdo()` and so on. `readSii()` returns the parsed SII or the raw image, and
  `writeSii()` writes an image. `readFile()` returns bytes, text or JSON. `writeFile()` writes a
  string as UTF-8.
- Both clients decode a file on the server with `parseSii()`, `parseEsi()`, `parseIntegroVariant()`
  and `parseIcMuRestoreFile()`, and the Python twins `parse_sii()` and so on. Each sends the file as
  raw bytes. `parseEsi()` takes the modules to merge. The Console and the `parse-esi` examples use
  them in place of their own requests.
- Both clients read and write the user cache of the server with `listUserCacheFiles()`,
  `readUserCacheFile()`, `writeUserCacheFile()` and `removeUserCacheFile()`, and the Python twins
  `list_user_cache_files()` and so on. A path is relative to the root of the user cache, and each
  folder and the name are percent-encoded, so any name works. `readUserCacheFile()` returns bytes,
  text or JSON, as `readFile()` does, and `writeUserCacheFile()` writes a string as UTF-8.
  `encodeUserCachePath()` encodes a path for a call of `client.api`. The Console, the `firmware-installation` examples, the
  production scripts and the bench tests use them in place of their own requests.
- Both clients read the high resolution data recording of a device with `readHrdRecording()`, as
  JSON or, with `format: 'csv'`, as CSV text. They list, read and remove the entries of the
  parameter cache with `listParameterCacheEntries()`, `readParameterCacheEntry()` and
  `removeParameterCacheEntry()`, and return the log of the server with `serverLog()`. The Python
  twins are `read_hrd_recording()` and so on. The Console uses them in place of its own requests.
- Both clients run one function of the auto-tuning program of the server with `runAutoTuning()` and
  `run_auto_tuning()`. The Console's Auto-Tuning page sends its request through the client, and
  shows the answer of a refusal from `HttpError.response`. The Console sends no request with its
  own `fetch` any more.
- Both clients read the times that the server measured from a response: `serverTimeMs()` and
  `server_time_ms()` the metric `server`, and `fieldbusTimeMs()` and `fieldbus_time_ms()` the metric
  `fieldbus`, in milliseconds, or `null` and `None` when the response has none. The TypeScript
  twins also read them from a `PerformanceResourceTiming` entry of the browser.
- The TypeScript client exports `objectName()` and `objectAddressText()`, with the Python twins
  `object_name()` and `object_address_text()`, and formats bytes as hex with `formatHexBytes()`.
- Both clients name a parameter of a device with `deviceParameterText()`, such as `1:0x6041:00`, and
  `deviceParameterName()`, such as `1:STATUSWORD`, and the Python twins `device_parameter_text()` and
  `device_parameter_name()`. The columns of a `MonitoringRecording` take their names from
  `deviceParameterName()`.
- The examples of both clients share their command line, the run of a procedure and their files
  folder through `options`, `procedures` and `files` modules, the same in both languages.
- The TypeScript client has the device and AL state helpers of the Python client: `init`, `reset`,
  `scan`, `devices`, `parameters`, `hardwareDescription`, `waitForValue`, `ensureScanned`,
  `ensureState` and `restart`, and `StateError`. They log each step through the `debug` package,
  off by default: set `DEBUG=motion-master-client` to see it.
- The TypeScript client has the CiA402 helpers of the Python client: `setOperationMode`,
  `setTarget`, `enable`, `disable` and `quickStop`.
- The TypeScript client runs a procedure with `runProcedure`, `stepChanges` and `formatStep`, as
  the Python client does, and throws `ProcedureError` when the server refuses the start.
- The TypeScript client records a monitoring for a span with `monitoring(parameters, span)`, as the
  Python client does with a `with` block. The `MonitoringRecording` it returns has `column`,
  `values`, `first`, `printTable` and `writeCsv`, which write the same layout as in Python.
- The TypeScript client starts and stops a capture with `startCapture()` and `stopCapture()`, and
  throws `CaptureError` when the server refuses, as the Python client does.
- The TypeScript client yields the notifications of the server with `notifications()`, which a
  program reads with `for await`, as the Python client does.
- The Python client names the notifications topic `NOTIFICATION_TOPIC`, as the TypeScript client
  does.
- The TypeScript client turns an error a user can act on into one line with `errorLine(error)`, and
  `run(main)` ends a Node.js program with that line, as `error_line` and `run` of the Python client
  do. Its examples run through `run()`.
- The Python client's `error_line()` and `run()` also give one line for a `CaptureError` and a
  `ProcessDataDumpError`.

- The TypeScript client turns bytes into an integer of any length with
  `integerFromBytes(bytes, { byteOrder, signed })`, the twin of Python's `int.from_bytes`. It reads
  little-endian when no byte order is given, because EtherCAT is little-endian.

### Changed

- The Console downloads a monitoring as CSV in the layout of `MonitoringRecording.toCsv()`: the
  columns `time_s` and `timestamp_us`, then one column per parameter named by its device and its
  object, such as `1:STATUSWORD`; a field is quoted where it must be, and each line ends with `\r\n`.
  It wrote `t_us`, the microseconds from the first sample, and the object addresses.

- The TypeScript client parses an integer with `parseInteger(text, { min, max })`, as Python's
  `int(text, 0)` does: decimal, or `0x`, `0o` or `0b`, with an optional sign. It returns a number,
  or null for other text, for an integer beyond 2^53 - 1 and for one outside the range.
  `parseIntegerFlexible()` is now `parseBigInt()`, follows the same rule, and returns a `bigint`.
  It accepted no `+`, `0o` or `0b`, and it read a decimal with a leading zero, such as `010`, which
  it now refuses. The Console
  and the examples use the two in place of 7 parsers of their own. So the Console's number fields
  accept octal, binary and a `+` sign, refuse `010`, and refuse a fraction or an exponent, such as
  `1e3`, which the procedure parameters took.
- The Console writes a vendor ID, a product code and a revision with 8 hex digits on every page,
  such as `0x000022D2`. The Control and Parameter Cache pages wrote them without leading zeros. Its
  hex numbers, byte lists and object addresses come from `formatHex()`, `formatHexBytes()` and
  `objectAddressText()` of the client, in place of 14 local copies. The Monitorings and Recorder
  pages label a parameter `1:0x6041:00` with `deviceParameterText()`. They wrote `1·0x6041:00`.
- The server sends the times it measured in the standard `Server-Timing` header, in milliseconds:
  `Server-Timing: server;dur=7.100, fieldbus;dur=6.200`. Every response has `server`, the time from
  the complete request to the response. Every endpoint that runs a fieldbus operation adds
  `fieldbus`, the time of that operation: the wait for the control-plane lock and every mailbox or
  ESC transaction. That is also true of the CiA402 controls, the brake and encoder reads, the AL
  state routes, `init`, `scan`, `reset` and the ENI export, which sent no time before. The ENI and
  ESI parses and the user cache send only `server`. The server sent the time of a device operation
  in `X-Wire-Us`, in microseconds, which is gone. Every response also has `Timing-Allow-Origin`, so
  the developer tools of a browser show the times of each request, and a page of the allowed origin
  reads them with the Performance API.
- The ENI export exposes `X-Eni-Warnings` to the browser, so the Console's ENI page shows the
  number of export warnings. A browser could not read the header before.
- The Python client needs Python 3.12 or newer. It needed 3.11. Debian 12 and the Raspberry Pi OS
  based on it have 3.11 as their system Python, so there a newer Python goes beside it, for example
  with `uv python install 3.12`. The server packages for arm64 already need Debian 13. CI tests the
  client on 3.12 and on the newest Python.
- The TypeScript client's `readProcessDataMark()` is `processDataMark()`, and `fetchProcessDataDump()`
  is `processDataDump({ fromUs, toUs })`, the names of the Python client. The dump returns the bytes
  of the `.mmpd` file, which `parseMmpd()` decodes, or `null` when the server has no cycle to dump. It
  throws `ProcessDataDumpError` for any other refusal. The free function `fetchProcessDataDump()` is
  gone.
- The TypeScript client exports and reads an ENI with `exportEni()` and `parseEni(xml)` on the
  client, which replace the free functions `fetchEni(baseUrl)` and `parseEni(baseUrl, xml)`. The
  Python client has the same two as `export_eni()` and `parse_eni(xml)`.
- Every request of the TypeScript client, `client.api` included, throws an `HttpError` when the
  server refuses it, and a `ConnectionError` when it does not reach the server. A refused request
  threw the response object. Both errors carry the `request`, and `HttpError` also carries the
  `response`, its `status` and the server's `reason`, as `requests.ConnectionError` and
  `requests.HTTPError` of the Python client do. The `request` has no body. `apiErrorMessage()`
  returns the reason of an `HttpError` and the message of any other error. The Console pages use it
  in place of their own copies.
- `monitoring()` of both clients raises or throws a `MonitoringError` when the server refuses the
  monitoring, when no row arrives, when the rows of the last flush do not arrive, and when the
  WebSocket closes during the recording. It raised `RuntimeError` or `TimeoutError` in Python, and
  threw a plain `Error` or a `TimeoutError` in TypeScript. The wait for the last flush is two flush
  intervals plus 2000 ms. It was 2000 ms, so a recording with an interval above 1000 ms lost its last
  rows without an error. A clean close of the WebSocket during a recording is an error in Python
  too. `errorLine()` and `error_line()` give one line for a `MonitoringError`, for a timeout of
  `waitForValue()` or `wait_for_value()`, and for a WebSocket that closes.
- A stream of `streamMonitoring()` or `notifications()` in the TypeScript client takes a `signal`,
  which ends it also while it waits. `client.close()` ends it, and any other close of the WebSocket
  throws a `ConnectionError`. The stream reconnected without a word and lost the messages sent
  meanwhile. In the Python client, a close raises `ConnectionError`. A clean close ended the stream
  without an error.
- `monitoring()` of the TypeScript client takes a `signal`. `examples/monitoring.ts` aborts it on
  Ctrl-C, so that the program disables the drive and deletes the monitoring. Node.js ended at once
  on Ctrl-C and left the drive enabled and turning.
- `runProcedure()` of the TypeScript client starts no run when its `signal` is aborted already.
- The TypeScript client closes a WebSocket that only its listeners opened when the last listener
  leaves, so that a Node.js program ends. `client.ws.connect()` keeps the socket open until
  `client.close()`, as the Console needs.
- Both clients and their examples write hex in capitals, as `formatHex()` does: `alStatusCode
  0x001D` and `0x6041:00` in a message, and every address, revision and status code an example
  prints.
- In the Python client, a failed cancel of a procedure or a failed delete of a monitoring no longer
  replaces the error that ended the run or the recording. `export_eni()` decodes the document as
  UTF-8, because the server names no charset. A refused request with no body gives the status text
  as its reason.
- The examples print `-` for a value that a drive does not give, where the Python `cia402-state.py`
  crashed. The summary of `monitoring` skips values that are missing and works for a negative
  velocity. `run-procedure` and `device-locate` leave a `ProcedureError` to `run()`.
- The TypeScript client refuses a `baseUrl` that is not http or https, and a `wsUrl` that is not ws
  or wss, such as `localhost:61447`. Such a URL failed at the first request as "cannot connect to
  null". `fromConfig()` names a missing `host`, `httpPort` or `wsPort`.
- The Python client's `wait_for_value()` takes `timeout_ms` and `interval_ms`, in milliseconds. It
  took `timeout` and `interval` in seconds.
- The Python client's `run_procedure()` takes `poll_interval_ms`, in milliseconds. It took
  `poll_interval` in seconds.
- The Python client's `monitoring()` returns a `MonitoringRecording`, which was named
  `Monitoring`. A monitoring is the object on the server; the class holds the recording of one.
- The Python client's `format_step()` writes a value with no space after `,` and `:`, as the
  TypeScript client's `formatStep()` does.
- The Python client streams the batches of a monitoring with `stream_monitoring(topic)`, which was
  `monitor(topic)`. The example `monitor.py` is now `stream-monitoring.py`. The new name tells it
  apart from `monitoring()`, which creates a monitoring and records it for a span.

### Removed

- `decodeSdoBytes()` of the TypeScript client. The Console's Set button on the Parameters page was
  its only caller: it encoded the typed text to bytes and decoded them back, which checked the range
  before the server did. The Console now sends the typed number, string or bytes, and the server
  checks the value against the data type and refuses one the type cannot hold. Its 64-bit result
  lost the digits above 2^53.

- The TypeScript client's `ws.onProgress()`. The server never sends procedure progress over the
  WebSocket: a program polls a procedure with `runProcedure()`.

### Fixed

- The schema of a procedure request in `swagger.yml` lists the six chirp fields that
  `system-identification` and `plant-identification` take: `startFrequencyMilliHz`,
  `targetFrequencyMilliHz`, `targetAmplitudePermil`, `transitionTimeMs`, `signalType` and `start`.
  The generated `ProcedureRequest` has them, so the two TypeScript examples build their request
  without a cast.

- The Console pages that list the user cache kept two shapes under one shared query: the listing,
  and the response that holds it. A page that read the shape of the other found no files until its
  own request returned. Every page now keeps the listing.
- The file routes of a device, `GET`, `PUT` and `DELETE /api/devices/{slavePosition}/files/{filename}`,
  decode the file name. A name that a client percent-encoded reached the drive encoded, so
  `a b.txt` was written as `a%20b.txt`. Both clients encode the name in `readFile`, `writeFile` and
  `removeFile`, so a name reaches the drive as it is, whichever client sends it.

## [6.0.0-alpha.126] - 2026-11-15

### Changed

- The CiA402 status names the active operation mode `operationMode`, which was `modeOfOperation`.
  This changes the response of `GET /api/devices/{slavePosition}/cia402`, the responses of
  `POST .../cia402/mode`, `.../cia402/state` and `.../cia402/command`, and the `Cia402Status` type
  of the TypeScript client.

## [6.0.0-alpha.125] - 2026-11-14

### Added

- The Python client and the TypeScript client name the operation modes with `OperationMode`, for
  example `OperationMode.CYCLIC_SYNC_VELOCITY`. The names are the same in both clients.

### Changed

- The type of one entry of `GET /api/devices/{slavePosition}/operation-modes` is now
  `OperationModeInfo` in the API specification and in the TypeScript client. Before, it was
  `OperationMode`, the name that the operation modes now use.

## [6.0.0-alpha.124] - 2026-11-13

### Added

- **The Python client is on PyPI: `pip install motion-master-client`.** Each release publishes it at the same version as the server. A pre-release such as 6.0.0-alpha.124 has the PyPI form 6.0.0a124. The package holds `motion_master_client` and `motion_master_objects`, and not the example scripts, which stay in `clients/python/examples` (#227).

### Changed

- **The TypeScript client `@synapticon/motion-master-client` is GPL v3, like the rest of the repository.** It was MIT. The Python client is GPL v3 too.

- **`MotionMasterClient.from_config()` without a path reads `config.toml` in the current directory first**, and then `config.toml` next to the module, as before. It writes the copy of the spec, `swagger.yml`, beside the config file it read. A client built with the constructor writes no copy, unless it gets `spec_copy` (#227).

## [6.0.0-alpha.123] - 2026-11-12

### Added

- **A capture can record a span of work: `POST /api/captures/start`, then `POST /api/captures/stop`.** The stop answers the pcap file and its summary, as `POST /api/captures` does. The capture runs as a program of its own, so a reset, a scan or an AL state change in between is recorded, not interrupted. `motion-master-capture` ends on SIGTERM or SIGINT with a complete file. Linux and macOS servers only; on Windows the start answers 501. The Console's Capture section has Start and Stop, and the Python client has `start_capture()` and `stop_capture()`. With `pytest --packet-captures`, or the input `packet-captures` of the Bench Tests workflow, a bench test that asks for the `packet_capture` fixture saves its frames as `captures/<test>.pcap`, and the motion test asks for one (#219).

- **A process-data dump can hold one part of a run.** `GET /api/process-data/mark` returns the recorder clock of the server, in epoch microseconds. `GET` and `POST /api/process-data/dump` take `from` and `to` from it and dump only the cycles between them. Without them the dump is the whole recorder, as before. When the recorder no longer held every cycle right after `from`, because a re-map, a reset or a scan started a new recording or the ring overwrote them, the file says so in bit 0 of its `flags`, and `POST` answers `incompleteStart`. A `.mmpd` file is now format version 2: its prefix ends with the span the dump asked for, `spanFromNs` and `spanToNs`, 0 when none was asked for. The TypeScript parser reads versions 1 and 2, and gives the span as `header.spanFromNs` and `header.spanToNs`. The server logs the span of each dump. `POST` now also answers `rows`. The TypeScript client has `readProcessDataMark()`, and `fetchProcessDataDump()` takes `{ from, to, signal }` in place of a bare `signal`. The Python client has `process_data_mark()` and `process_data_dump()`. The `process_data_dump` fixture of the bench dumps the span of its test, so a dump no longer depends on the test resetting the server (#211).

- **The Python client's `Monitoring` prints its rows with `print_table()` and writes them to a CSV file with `write_csv(path)`.** `print_table()` shows one row every `every_ms`, with the statusword in hex and the CiA402 state beside it. The columns are the time from the first row, the row timestamp in epoch microseconds, and one column per object, named after the device position and the generated name of the object, such as `1:STATUSWORD`. The new example `monitoring.py` records a move in Cyclic Synchronous Velocity, prints it, and saves it with `write_csv()`.

### Changed

- **AL state changes have three routes under `/api/devices/state`.** `POST /api/devices/state` commands one legal AL transition, as before, and now answers 409 instead of 500 for one the AL state machine does not allow; its operationId is `changeState`. `POST /api/devices/state/transition` (operationId `transitionToState`) walks to the state from where each device is: a climb goes one state at a time, a drop is one step, and BOOT is entered and left only through INIT, with `timeout` for each step. `POST /api/devices/restart` moves to `POST /api/devices/state/restart`. A client that calls `transitionToState` now walks, and the Console's AL state buttons and per-device select walk too.

- **The AL states are written `PREOP` and `SAFEOP`, the way ETG.1000.6, TwinCAT and the IgH master write them.** Every log line, error message, API text and Console label that said `PRE-OP` or `SAFE-OP` now says `PREOP` or `SAFEOP`, and the Console writes all five states in capitals. `requestsState` and `waitsForState` of `POST /api/eni/parse` change with them. The Python client names its constants `PREOP` and `SAFEOP`, and its example scripts take `preop` and `safeop`. The C++ enumerators stay `PreOp` and `SafeOp` (#213).

- **The Python and TypeScript clients name every object of a SOMANET device, the AL states and the CiA402 states.** `Profile`, `Cia402` and `Somanet` hold an address for every object, such as `Cia402.STATUSWORD`, with the same names in both clients and the type of the value. `AlState` names the AL states with `UNKNOWN` for 0, and `Cia402.state()` decodes a statusword in both clients. In Python, `Cia402State` names the CiA402 states, and the flat constants such as `STATUSWORD` and `PREOP`, `STATE_NAMES` and `cia402_state()` are gone. In TypeScript, `client.readValue()` returns the type of the address. The C++ type `EtherCatState` is now `AlState`, because the SPoE driver reports the same states (#215).

- **Subindex 0 of a record takes the record's name in the generated object addresses, and every other subindex adds the entry's name.** `kPositionRangeLimitCount` is now `kPositionRangeLimit`, and in the clients `POSITION_RANGE_LIMIT_COUNT` is now `POSITION_RANGE_LIMIT`. Six safety entries that the firmware names after their record come out doubled, such as `kSTOInputSTOInput` and `STO_INPUT_STO_INPUT`. The C++ code names every object by its generated address, and the hand-written object enums are gone. The consumer heartbeat time, 0x1016:01, is read and written as INTEGER32, as the ESI declares (#214).

## [6.0.0-alpha.122] - 2026-11-10

### Fixed

- **`MotionMasterClient` of the TypeScript client sends requests when it gets no `customFetch`.** Every request failed with "this.customFetch is not a function", because the client replaced the default `fetch` with the missing option. (#196)
- **A drive whose firmware declares an object with another integer type is read.** A typed read of an integer object takes any integer type, and gives the value when it fits in the type the server expects. A value that does not fit is still refused, so an INTEGER8 of -1 is never read as 255. A float, a string or a byte array must still have the expected type. Jasper firmware on a C021 declares 56 objects with another type than the SOMANET dictionary, for example 0x2110:03 as INTEGER32 and 0x2003:05 as UNSIGNED16, and the tuning and integral-limit procedures failed with "holds a different type" (synapticon/jasper#712).
- **Offset detection runs on a drive without 0x2009:03.** `offset-detection` and `commutation-offset-measurement` refused to start when the drive has no offset measurement method object, as Jasper firmware on a C021 has none. The firmware then chooses the method. The procedures release the brake as for the rotating method, and report the method as `unknown`.
- **The iC-MU procedures take the ring from the resolution when :0C holds no ring size.** Jasper firmware on a C021 holds 0 or 1 in 0x2110:0C and 0x2112:0C. For a BiSS or internal encoder whose :0C is not 18, 19 or 20, and whose resolution is 2^18, 2^19 or 2^20, the encoder takes the exponent of the resolution as its singleturn bits. `ic-mu-encoder-configuration` and `ic-mu-calibration` report this as a warning in their validate step. The encoder object of a response carries `singleturnBitsFromResolution`.

### Added

- **The TypeScript client has a README on its npm page.** It shows the install at the version of the server, HTTP calls and their errors, monitoring, notifications, a server on another machine, and the use from a browser and from Node.js. A CommonJS project can load the package with `require()` from Node.js 22.12. The package declares Node.js 22 or later. (#196)
- **The C021 production script runs every step.** After the assigned name it moves the drive to OP, detects the commutation offset, identifies the plant model, tunes the velocity and the position controller, and sets the integral limits. Then it configures and calibrates both iC-MU encoders, encoder 2 first, because commutation uses it, and detects the commutation offset again. `common.py` has the two new steps, and `detect_offset` takes no method for a drive without 0x2009:03.

## [6.0.0-alpha.121] - 2026-10-31

### Changed

- **A firmware installation writes an extra file only when you name it. This breaks the API.** `firmware-installation` always writes the application firmware (`app_*.bin`), the communication firmware (`com_*.bin`) and the SII (`*.sii`) of a package. It writes another entry, such as the ESI or the stack image, only when the new request field `extraFiles` names it. Before, every entry not named in `skipFiles` was written, so a package that got a new file wrote it to the drive unasked: an install of a Jasper package wrote `SOMANET_CiA_402.xml` and `CHANGELOG.md` to the flash. `skipFiles` is gone. A name in `extraFiles` that the package does not hold, or that names a firmware binary or the SII, gets 400 before the device leaves its state. The new `GET /api/firmware-package-entries` lists the entries of a cached package and the kind of each one. On the Console's Firmware page, "Advanced" shows these entries, with a checkbox for each extra file, none selected. (#191)
- **A write of a string longer than its object logs a warning.** A parameter write and a `config-file-load` row both send the value to the drive as it is, because a test of a drive needs that. Before, `config-file-load` refused such a row. The warning names the object, the length of the value and what the object holds, so a support log shows why a drive keeps a cut value. (#180)

### Fixed

- **A firmware installation stores the ESI of a Jasper package.** The `cache` step of `firmware-installation` stores the ESI of a package in `esis/` of the user cache, so a device on that firmware gets its parameter metadata at the next scan. It found the ESI only as `SOMANET_CiA_402.xml.zip`. A Jasper package holds it as `SOMANET_CiA_402.xml`, not zipped, so the step stored nothing and logged nothing. The step now reads either name. (#192)
- **A firmware installation on a Jasper-based drive ends in its final state.** The Jasper bootloader restarts the drive on the step from BOOT to INIT, and the restart clears the drive's station address. The drive answers again in INIT, and a broadcast read, which needs no address, counted INIT as reached. The read-back at the address then found nothing, so `firmware-installation` failed with "could not reach INIT: the device reported UNKNOWN rather than INIT". With `finalState` BOOT, a later request for INIT left the drive without its address, and the step to PRE-OP programmed its mailbox from an empty read and took 2 s longer. A drive that can restart on its way out of BOOT now counts as being in a state only when it answers at its station address, and it gets the address back as soon as it is found without it. (#189)
- **A firmware installation on an Integro with `finalState` INIT leaves the drive answering.** An Integro that got a com binary reports INIT, and 0.7 s later its netX restarts and loses the station address. `firmware-installation` reported success before the restart, and the drive was off the bus for up to 16 s after it. The `final-state` step now waits for that restart and gives the drive its address back. A drive that keeps answering for 2 s after INIT does not restart, and the step goes on. (#189)
- **A file read from an Integro succeeds while the drive is still starting.** In the first seconds of PRE-OP after power-on, and on the first read after BOOT is entered from PRE-OP, an Integro answers a read with FoE BUSY. The read failed with "FoE error, wkc -3", or with 409 after 2 s, and a read that the master aborted after the BUSY could leave the drive in BOOT until a power cycle. The read now acknowledges the BUSY and waits for the file, and it asks again after FoE error 0x800B, which the drive sends when the file is still not ready after 2 s. It also asks again after 0x8004, which a Circulo sends when the last acknowledgement of the read before it never arrived. (#175)

## [6.0.0-alpha.120] - 2026-10-30

### Added

- **The Console has a Configuration page for each SOMANET device.** It shows the drive's `config.csv` as a table with the name of each object, beside the value in memory, so a change not stored yet stands out. It compares a configuration file with `config.csv`, or two files with each other: the values that differ, the rows only in one of them, and the value in memory beside each. It loads the rows you select with `config-file-load`, and downloads `config.csv`. The compare is the new `config-file-compare` procedure, and the table the new `GET /api/devices/{slavePosition}/config-file` route, so a script gets the same answers. (#31)
- **Store parameters is in the device bar,** on every device page, because a value changes from many places.
- **A production script commissions an Integro drive in one run.** `clients/python/examples/production/integro/commission.py` reads the hardware description, installs firmware, loads the configuration, sets the assigned name, detects the commutation offset, identifies the plant model, tunes the velocity and the position controller, and sets the integral limits, in that order. It asks before each step that needs a choice, stores the parameters to flash after each step that changes the drive, and writes a log and a Markdown record for the drive. The steps live in `production/common.py`. `production/c021/commission.py` reuses them for the C021, a Jasper-based board, and runs the steps up to the assigned name. `production/README.md` describes each step and which script runs it. (#169)
- **A configuration file loads into a SOMANET drive in one action.** The `config-file-load` procedure writes the file as the drive's `config.csv` and makes the drive load it through 0x1011:01. It checks every row against the object dictionary first, and lists the rows the drive will skip. It works while the drive exchanges process data, because it also puts each loaded value of an output-mapped object into the process image, so that the next cycle does not send the old value. Afterwards it reads every loaded object back and lists each value that differs from the file. The drive must be in Switch On Disabled or Fault.

### Fixed

- **A brake state names the brake object `brakeObject`.** The field was `present`, which read as "a brake is fitted". It says whether the object dictionary has 0x2004, and a drive with a brake that is not configured has the object too. (#181)
- **A parameter read of a device with no mailbox answers 409, not a cached value that looks live.** `GET /api/devices/{slavePosition}/parameters/{index}/{subindex}` in INIT or BOOT served the last value read with 200 and `syncState: synced`, so a client could not tell it from a live read; in BOOT that can be the version of a firmware that no longer runs. It now answers 409 and names the state. `source=cache` still serves the cached value. (#177)
- **A capture works after the server binary is replaced, and a request that fails inside the server gets an answer.** The capture route found the capture program through the server's own binary on each request, which fails once a rebuild or an upgrade replaces the binary under a running server. The path is now found at startup. That failure also left every later capture refused as running until a restart; the flag is now cleared on every way out. And an exception inside any route went unanswered and unlogged, so the client waited for a timeout; it is now a 500 with the message and an error line in the log. (#176)
- **A route that takes a list of devices answers 404 for an unknown position.** `GET` and `POST /api/devices/state`, `GET /api/devices/diagnostics`, `GET /api/dc-sync` and `POST /api/devices/restart` answered 500, which a client takes for a failure of the bus. They now answer 404 with the position, as the routes for one device do. (#178)
- **A VISIBLE_STRING value ends at its first NUL.** A SOMANET drive writes a shorter string and its NUL over a longer one and keeps the old bytes after the NUL, so `0x2E00:06` read back as `0` followed by the rest of an old text. A read now returns `0`.

## [6.0.0-alpha.119] - 2026-10-30

### Changed

- **A frame capture can run for up to 5 minutes.** `POST /api/captures` and the Capture card on the Console's Fieldbus Diagnostics page accept `seconds` up to 300, where the limit was 120. Run `motion-master-capture` by hand for a longer capture, up to an hour.

### Fixed

- **A frame capture works on an rpm or tarball install.** The rpm and the tarball's `setup.sh` gave `cap_net_raw` to `motion-master` only. The server starts `motion-master-capture` as a child process, and a child gets no capability from its parent, so `POST /api/captures` failed with "cannot open a raw socket" unless the server ran as root. Both now give the capture program `cap_net_raw`, as the deb did. On a tarball, run `./setup.sh` again.

## [6.0.0-alpha.118] - 2026-10-30

### Fixed

- **The web apps on motion-master.synapticon.com are current again.** The Console of 6.0.0-alpha.116 and 6.0.0-alpha.117 did not build, so the site kept serving the apps of 6.0.0-alpha.115. The apps of this version include the Tuning page, the Firmware page and the integral limits.

## [6.0.0-alpha.117] - 2026-10-29

### Added

- **Read the firmware descriptors a device accepts.** `GET /api/devices/{slavePosition}/firmware-descriptors` returns the device descriptor and, where the hardware description names an assembly, the assembly descriptor, without a package to compare. The Firmware page shows them from it, so they appear before any package is in the cache.
- **A Firmware page for each SOMANET device.** It shows the firmware version the device runs, its hardware description, its Integro variant where it has one, and the descriptors it accepts. It lists the packages in `firmwares/` of the user cache, each with the server's verdict for this device, and adds a package from disk to that list. Install runs `firmware-installation` with the chosen package, the final state and the files to skip, shows each step as it runs, and reads the firmware version again afterwards. A package built for other hardware gets a warning and still installs. (#167)
- **Set the integral limits of the controllers from the drive's own maxima.** `set-integral-limits` writes 0x2011:04 and 0x2012:08 as the maximum torque in mNm, 0x6072 / 1000 × 0x6076, and 0x2012:04 as the maximum motor speed on the driving shaft, 0x6080 × feed constant / gear ratio, with the cascaded position controller, where a feed of 0xFFFFFFFF turns the feed constant off as on the drive, or as the maximum torque with the simple PID controller. It needs firmware 5.1.0 or newer, refuses before anything is written when an input cannot be read, skips and names a limit object the drive does not have, and stores nothing to flash. The result gives each limit before and after. The Tuning page shows the three limits and sets them. (#19)

## [6.0.0-alpha.116] - 2026-10-29

### Added

- **Tune the position or the velocity controller from the plant model.** `controller-auto-tuning` reads `plant_model.csv`, computes the gains with the auto-tuning program, converts them to the drive's units and writes them: 0x2012:01-03 and 0x2012:05-07 for the position controller, 0x2011:01-03 for the velocity controller, with Kd 0. A full tuning reads the drive configuration, records the velocity noise of the motor at rest for 500 ms, and lets the program choose the damping ratio and the settling time or the bandwidth. Otherwise the request gives them. A Kd object the drive does not have is skipped and named, and a noise recording that fails or sees the motor move gives a noise of 0 and a warning. It runs in any CiA402 state, moves nothing and stores nothing to flash. The result gives each gain object's value before and after. A new Tuning page for each drive shows the plant model and the gains, runs the tuning, and shows the last run. (#20)
- **Turn the motor with open-loop field control.** `open-loop-field-control` turns the motor shaft by an angle in mechanical degrees with a rotating current field of a set length, and no position feedback, so it needs a configured motor but no encoder and no commutation offset. It writes the profile with OS command 2 before it enables the drive, releases a manual brake, waits for target reached, and on every way out engages a brake it released, returns the drive to Switched On, and puts the operation mode back. The drive takes whole electrical rad/s, so a slow move is rounded, and the validate step reports the velocity the drive runs. The device must be in OP. (#16)
- **The EEPROM tools of an iC-MU encoder.** Five procedures, each for one encoder: `ic-mu-key-registers` reads the 33 registers of the restore file from RAM with the EEPROM address of each; `ic-mu-eeprom-export` reads EEPROM 0x00-0x4C, the configuration of the iC-MU and of the iC-PVL; `ic-mu-i2c-register` reads or writes one byte of the EEPROM, the iC-PVL, or the iC-PVL status and command registers; `ic-mu-restore-file` writes the restore file of sensor port 1 or 2 from RAM and reads it back; `ic-mu-eeprom-erase` writes 0xFF to 0x00-0x4C, checks it, and deletes the restore file. The tools that use the I²C bridge refuse Operation Enabled and turn the BiSS status bits off and on again. The iC-MU Encoders page has an EEPROM section for each encoder with these actions, a CSV export, and an erase behind a confirmation. (#28)
- **The errors an iC-MU encoder latched, by name.** `ic-mu-encoder-status` reads the encoder status word of each encoder, 0x2111:04 or 0x2113:04, with an SDO upload, and lists each set bit with its chip, register, datasheet name, a description and what to do. The word is what the drive latched at the last BiSS error or at start-up, and 0 means nothing was latched since the drive started. The word keeps its value until the drive restarts, or until a change of the encoder configuration object, 0x2110 or 0x2112, restarts the encoder; the iC-MU encoder configuration does not clear it. The chips are not read, because a read of STATUS1 clears the iC-MU errors. `GET /api/ic-mu-encoder-status?encoderStatus=0x1000` decodes a word with no drive, for example one from a log. The iC-MU Encoders page has an input for the word, a Read button that fills it from the drive, and the decoded bits under it. (#27)

### Changed

- **A procedure's restore confirms the operation mode it puts back.** A drive that keeps another mode now fails the restore step with that mode and its error code, where the restore reported success before. A SOMANET drive found in mode 0 cannot be returned to it, and the restore step says which mode the drive stays in. (#16)
- **The iC-MU Encoders page shows two encoders side by side** on a window 1536 px wide or more, so they can be compared. A drive with one iC-MU encoder, and a narrower window, keep one column.
- **The iC-MU encoder configuration can keep the restore file.** `ic-mu-encoder-configuration` takes `writeRestoreFile`, true by default. With false, the configuration leaves `circulo_integrated_encoder_<sensor port>_config.bin` as it is. The iC-MU Encoders page has a "Write the restore file" checkbox beside Configure for sensor ports 1 and 2.

### Fixed

- **A drive without the brake object 0x2004 runs every procedure.** A drive with no brake, such as one running Jasper firmware, has no 0x2004, and every procedure that touched the brake failed on it. The brake is now reported as not there (`present: false` in `BrakeState`), and releasing, engaging or restoring it writes nothing and succeeds. (#160)
- **The real-time loop on Windows asks not to be throttled, and a slow loop is logged.** At start-up on Windows the server asks Windows not to lower its CPU frequency or move it to efficiency cores (HighQoS), and to always honour its timer resolution, and logs what Windows granted. A host that cannot create the high-resolution timer the loop waits on, Windows before 10 version 1803, is refused at start-up instead of running the loop without a wait. When the loop skips more than 10 % of its cycles for 3 seconds, the log says so with the rate it runs at, and says again when the rate is back. (#163)
- **The iC-MU encoder configuration writes the iC-PVL configuration in pages, and checks it.** The 13 bytes at EEPROM 0x40-0x4C went in one transfer, which crosses the 8-byte write page at 0x48 and would wrap on a 24C01 or 24C02 EEPROM. They now go in two page-aligned writes and are read back, and the configuration fails on a byte that differs. A failed iC-PVL transfer no longer leaves EPR_ERR set, which faulted the drive once the BiSS status bits were on again. (#157)
- **The iC-MU calibration checks what it gets.** Each iteration reports the master periods MU_3SL calculated and the fewest samples it saw in one master period. A nonius table value above 15 is refused instead of cut. The calibration keeps at most one sample per millisecond of its recording, and refuses firmware v5.4.0-rc.2 and v5.4.0-rc.3, which record at another rate. (#157)

## [6.0.0-alpha.115] - 2026-10-29

### Added

- **Read and configure the iC-MU encoder of a Circulo.** `ic-mu-encoder-status` reads each iC-MU encoder: the part, the ring, the path (singleturn, or multiturn through an iC-PVL), whether the encoder holds the configuration the drive expects, and the battery modes of the multiturn path. `ic-mu-encoder-configuration` writes the iC-MU, and the iC-PVL on the multiturn path, from the singleturn and multiturn bits of the drive, never from the product. It stores the EEPROM, synchronises the multiturn, and writes the restore file the drive uses when the encoder reports a corrupted EEPROM. An encoder on sensor port 3, 4 or 5 is accepted when its register 0x74 names an iC-MU part. (#23)
- **`POST /api/ic-mu-restore-file/parse`** decodes a `circulo_integrated_encoder_<sensor port>_config.bin`, and the Console's FoE page shows such a file decoded. (#23)
- **Calibrate an iC-MU encoder.** `ic-mu-calibration` calibrates the master and nonius tracks and the nonius table of one iC-MU encoder with the iC-Haus MU_3SL library, on Linux x86_64 and Windows x64 only. Before the motor moves, it checks the drive and plans the motion: a recording at constant velocity of 6 s, or 10 s for a slow ring, and a full ring turn from the lower limit when the position limits are narrow. When nothing fits, it refuses and says by how many degrees to widen the limits. Each iteration reports the residuals of both tracks and the phase error curve. The validation reports both nonius phase margins with a band. A full run stores the EEPROM, warns on a position jump after `ABS_RESET`, and writes the restore file. On every way out, a failure and a cancel included, it puts the encoder and the drive back. The request takes `encoderOrdinal` and the optional `ringPosition`, `measurementOnly`, `activateHealthMonitoring` and `ringVelocity`. (#25)
- **The Console has an iC-MU Encoders page.** It shows the status of each iC-MU encoder and the controllers that use it, runs the configuration, and has a Calibrate section with a plot of the nonius phase error against the permissible error. (#23, #25)

### Changed

- **An encoder is named by `encoderOrdinal` everywhere.** `GET /api/devices/{slavePosition}/encoders` and the requests of `encoder-register-communication`, `ic-mu-calibration-mode` and `ignore-biss-status-bits` take `encoderOrdinal` in place of `encoder`. (#23)

## [6.0.0-alpha.114] - 2026-10-26

### Added

- **Live parameters carry the range, default, description and options of the device's ESI.** Each entry of `GET /api/devices/{slavePosition}/parameters` that the ESI describes has `minValue`, `maxValue` and `defaultValue` where the device reports none, plus `description` (HTML), `options` (the named values of an enumeration) and `esiFile`, the file in `esis/` it came from. An entry without `esiFile` on a device whose other entries have one is one the ESI does not describe, and the server log names such entries. (#42)
- **A firmware installation stores the package's ESI.** When the installation caches the package, it also writes the ESI from inside it to `esis/`, named after the vendor the ESI declares and the package's version, so a device on that firmware gets its metadata at the next scan. A file of the same name is replaced. Nothing is stored while the ESI cache is disabled. (#42)
- **The Parameters page shows what the ESI says.** A row with a description opens it on a click, marked by a chevron as on Tools → ESI. An enumerated parameter has a select of its named values beside the input; picking one fills the input, and any other value can still be typed. A value outside the range gets a warning under the input, and Set still sends it. An entry the device's ESI does not describe is marked "Not in ESI". (#42)
- **Tools → ESI lists the ESI cache.** The files in `esis/` are listed beside the viewer; click one to parse and view it, as a picked file is. (#42)

## [6.0.0-alpha.113] - 2026-10-26

### Added

- **Live parameters carry a unit symbol.** Each entry of `GET /api/devices/{slavePosition}/parameters` with a unit has `unitSymbol` beside `unit`, for example `rpm` for 0x6080 Max motor speed. A SOMANET drive reports no units over CoE, so the unit comes from the device's ESI. Add the ESI to the user cache as `esis/esi-<vendor>-<version>.xml`, where `<version>` is the firmware version in 0x100A, for example `PUT /api/user-cache/esis/esi-000022d2-v5.6.11.xml`. The version must match exactly, build metadata included. The next scan or parameter init uses the file. A unit the device reports over CoE is kept. The new `esiCache` block of the config file turns this off. (#141)

## [6.0.0-alpha.112] - 2026-10-25

### Changed

- **The object dictionary cache is keyed on the firmware version.** A cache file is now named by vendor ID, product code and the device's firmware version in 0x100A, and it no longer uses the SII revision. After a firmware update, the next scan reads the new dictionary from the device. A Jasper drive with an older bootloader reports the revision of the bootloader, whatever application is installed, so the revision could not tell two firmwares apart. A device without 0x100A is not cached. `GET /api/parameter-cache` reports `firmwareVersion` in place of `revisionNumber`, and the Console's Storage page shows it. Files written by an older version are ignored. Delete them in the folder of the cache.
- **The Python reference client has one example script per action, named after it.** `clients/python/examples/` holds 42 scripts, from `scan.py` and `read-parameter.py` to `offset-detection.py` and `firmware-installation.py`, in place of the nine numbered scripts of a walkthrough. Each script runs on its own: it opens the fieldbus driver from `config.toml` when none is open, scans when no devices are known, and moves the device to the AL state it needs, so a second run gives the same result. `run-procedure.py` lists the procedures of a device and runs any of them by name. The client is one file, `motion_master_client.py`. (#142)

### Fixed

- **An OS command that sends bulk data no longer leaves a Circulo unable to serve files.** Motion Master read the drive's `fs-buffer` while the command ran, which is the order the OS command specification gives for command 21. When the command finished during that read, the firmware sent one more, empty packet after the last one (synapticon/somanet_software#5822). The next request got that packet as its answer, so `read-object-dictionary` failed on a Circulo, and the drive then refused every file read until a power cycle. Motion Master now reads `fs-buffer` after the drive reports that the command succeeded, and reads nothing after a failure. A write to `fs-buffer` still runs while the command runs. An output larger than the 2024 bytes of `fs-buffer` cannot be read this way: the command waits for the buffer to be emptied and runs into its timeout. Command 21 on a Circulo with a safety module is such a case. (#148)
- **A dictionary read of an Integro no longer records entries that do not exist.** Motion Master asks past the count each object reports, to find the slots a PDO mapping object reserves. The firmware of an Integro answers that with success and leftover data (synapticon/somanet_software#5821), so about half the reads of an Integro recorded phantom entries, and the cache kept them. A read now first asks for an object the device does not have. A device that refuses, such as a Circulo or a Node, is probed as before and gets every reserved slot. A device that answers with success, such as today's Integro, is not probed, so its dictionary lacks the reserved slots and `read-object-dictionary` fails on it. A firmware that refuses correctly is probed again, with no change in Motion Master.
- **Reading an object dictionary with gaps takes seconds again, and the result is cached.** A firmware can remove a subindex from a record and keep the record's size, as Jasper v10.0.4 does. The device then refuses that subindex with the abort "object does not exist" or "subindex does not exist", and an Integro answers with an empty description. Motion Master asked each such subindex 11 times, 50 ms apart, and then counted it as lost, so the dictionary was never cached and every scan read it again. Such a subindex is now asked once and left out of the dictionary, and the dictionary is cached. The log summary of the read counts these subindices as `absent`.

## [6.0.0-alpha.111] - 2026-10-23

### Added

- **`POST /api/devices/restart`** takes every device, or the `positions` given, to INIT and then up one AL state at a time to `target`, OP by default. A target of BOOT is INIT and then BOOT. The walk stops at the first step a device does not reach, and the response names that step beside the settled state of every device. The Console's Fieldbus Control page has a Restart button with a target select beside Refresh.
- **Plant identification, as one procedure.** `plant-identification` on a SOMANET drive enables it in cyclic synchronous torque mode with a zero target, excites it with the chirp, records its velocity and torque, has the auto-tuning program fit the plant model, and writes the model to `plant_model.csv` on the drive. The run refuses a recording the chirp did not excite or in which the motor did not move, warns when the motion was small, and refuses an unstable model. On every way out, a cancel included, it disarms the chirp, engages again a brake it released, returns the drive to Switched On and puts the operation mode back. The result carries the model, its inertia and friction, the chirp and the Bode data. A chirp that does not fit in the drive's recording with its 200 ms of padding is refused before anything moves.
- **`GET /api/devices/{slavePosition}/plant-model`** reads the stored model back. A drive that was never identified answers 404.

## [6.0.0-alpha.110] - 2026-10-22

No change to the server, the web apps or the client against 6.0.0-alpha.99. The repository gained `hil/foe_read_abort`, the reproduction of a Circulo firmware fault, which is not in the packages. The numbers 100 to 109 are skipped: the version library of the build refuses a prerelease number with a zero after its first digit, and 6.0.0-alpha.100 did not build.

## [6.0.0-alpha.99] - 2026-10-22

### Changed

- **A mailbox write to an Integro that gets no frame back is sent again, as the EtherCAT standard allows.** The netX of an Integro discards a repeated request, so a lost write costs it nothing any more, where the write-once rule left it a gap of one and up to six dropped requests. A Circulo keeps the write-once rule, because its EtherCAT stack locks its mailbox on a repeat. Motion Master tells the two apart by the ESC type in register 0x0000, read at the scan. `GET /api/devices` reports `escType` and `mailboxWriteOnce` for each device, so a support log says which rule a device is under. (#124)

### Fixed

- **A SOMANET drive no longer locks its mailbox when a mailbox write leaves the PC late.** When a write got no frame back within 100 ms, Motion Master took it for lost, sent the next request with mailbox counter 0 and the one after it with the counter of the lost write. A write held in the PC for longer than that still reached the drive, between those two requests, and a Circulo then saw one counter twice in a row and refused every later request until INIT. Motion Master now never uses the counter of such a write again, and sends no counter 0 to get it back. An Integro pays for that when a write is truly lost on the wire: it drops the requests after the gap, up to six, at the 700 ms mailbox timeout each. A write that is merely late costs it nothing. (#132)
- **The mailbox counter reset is sent once more when it gets no answer.** Motion Master sends one request with counter 0 each time a Synapticon or Sensodrive device goes from INIT to PRE-OP. On firmware older than v5.6.0 the drive keeps its counter across INIT, so a reset lost on the wire left about one chance in seven that the next request repeated that counter and locked the drive's mailbox. The drive accepts counter 0 twice in a row, so the second copy is safe. (#127)
- **An SDO read that got no answer is asked once more.** Over SOEM, a read whose request was lost on the wire, or whose reply never came back, failed after the 700 ms mailbox timeout and reported the failure. Motion Master now makes one more transfer before it reports it, so one lost frame no longer loses a value in `POST /api/devices/{slavePosition}/parameters/read` or a monitoring's SDO objects. A read the drive refused is not asked again, and a write is never asked again, because a write to `0x1023:01` starts an OS command and a second copy would start it again. The second attempt costs one more 700 ms when the drive does not answer it either. (#127)

## [6.0.0-alpha.98] - 2026-10-22

### Added

- **`motion-master-capture` records the EtherCAT frames of an adapter and says how late each one came back.** A one-shot program that ships beside the Motion Master binary in every package. `motion-master-capture --ifname <adapter> --seconds 30 --out frames.pcap` records every frame that leaves or enters the adapter with the kernel's timestamp, writes a pcap file that Wireshark opens, prints a summary, and exits. The summary matches each frame the master sent to the frame that came back for it and counts, per kind of frame, the returns later than 2 ms, 20 ms and 100 ms, which are the three waits the driver uses, the frames that never came back, and the latest return. The cyclic process-data frame and the control plane, every mailbox and register request, are counted apart. The time is the kernel's, taken at the boundary to the NIC driver, so it covers the NIC, the wire and the device, and not the PC's own queues between that boundary and Motion Master: late frames in the capture put the delay on the wire or in the device, and a clean capture beside "got no frame back" warnings in the server log puts it inside the PC. It runs with or without Motion Master on the same adapter, so a customer can run that one line and send two files. (#123)
- **`POST /api/captures` runs the capture program on the adapter the bus is on** and answers the summary. The pcap file lands under `captures/` in the user cache, where the user-cache routes list, download and delete it. `GET /api/captures/{name}` summarises any Ethernet pcap in `captures/`, also one from `tcpdump` on another PC. The Console's Fieldbus Diagnostics page has a Capture card with a Start button, the summary, a Download link, and a file picker that uploads a pcap and summarises it. The three loops in `tools/` take `CAPTURE=<seconds>` and record beside their rounds. (#123)

## [6.0.0-alpha.97] - 2026-10-22

### Fixed

- **The step to SAFE-OP maps all the process data a device assigns, also when a frame comes back late.** SOEM took a read of the PDO mapping that got no usable answer for a mapping of nothing, and mapped the device short with no error. On a fresh process Motion Master refused the step with "the driver reserved only 0 bytes". On a re-map it published an image with no outputs and reported no error, because its check compared against the byte count of the map before. Now a failed read inside the map fails the map, the check uses the bit counts of the current map, and the step tries the map up to three times before it refuses. (#119)

## [6.0.0-alpha.96] - 2026-10-21

### Added

- **A motion row in the device bar.** On every device page, a CiA 402 drive in CST, CSV or CSP gets a second row under the status row: the actual position, velocity and torque, and a control for the target of the active mode. In CST and CSV a throttle sends the target while it is dragged and sends 0 when it is let go, and an input with Set sends one exact value. In CSP a slider runs one revolution of the position encoder either side of the actual position, with a Recentre button, and an input with Go sends one exact position. Every write is a step the drive takes at once; smoothed motion is a later change. (#88)
- **`GET /api/devices/{slavePosition}/cia402` reports the three targets and the three actual values.** `targetPosition`, `targetVelocity`, `targetTorque`, `actualPosition`, `actualVelocity` and `actualTorque`, each `null` when the drive has no such object. The former `target` field, which held the target of the active mode, is gone. (#88)
- **`POST /api/devices/{slavePosition}/cia402/target/actual` sets a target to its actual value.** A drive enabled in CSP with a stale target position steps to it at once, and that step can pull the supply down. This route makes the two equal, for a named kind or for the active mode. Motion Master never does it on its own. The Here button in the device bar calls it. (#88)
- **`GET /api/devices/{slavePosition}/encoders` reports a SOMANET drive's encoders.** Both encoder records and the encoder each controller uses, which is how a client learns what one revolution is in position counts. (#88)

## [6.0.0-alpha.95] - 2026-10-21

### Added

- **A container image on Docker Hub.** Selected versions are published as `synapticon/motion-master:<version>` for `linux/amd64` and `linux/arm64` under one tag. Name the version to run it. There is no `latest` tag for this software, and not every release has an image. The arm64 image has no MU_3SL library, because iC-Haus builds it for x86_64 only, so the iC-MU calibration is not available in that image. (#111)

## [6.0.0-alpha.94] - 2026-10-21

### Fixed

- **A firmware installation on an Integro no longer fails at the BOOT exit when a frame comes back late.** On a PC without a real-time kernel, a frame often comes back later than the 2 ms the master waited for it. After the firmware was written, one late answer to the read that checks the device made a device that had just reached INIT look absent, and the installation ended with "the device reported UNKNOWN rather than INIT". A late sync manager write made the drive refuse PRE-OP with AL status 0x0016. The register reads and writes that a state change depends on now wait up to 100 ms for their own frame, the same wait a mailbox transfer gets. With 2 % of the frames 25 ms late, 24 installs in a row on an Integro passed. (#115)
- **The step from BOOT to INIT waits for the restart of an Integro.** An Integro that got a new communication binary restarts its EtherCAT processor 500 ms after it reports INIT, which clears its station address. The step to INIT now gets the same 30 s and the same address recovery as the step to PRE-OP. (#115)

## [6.0.0-alpha.93] - 2026-10-20

### Fixed

- **SDO and FoE requests to an Integro no longer fail after a mailbox write got no frame back.** 6.0.0-alpha.92 sent the next request with mailbox counter 0 and the one after it with counter 1. The EtherCAT stack of an Integro takes a request only when its counter is the one after the last counter it accepted, and drops every other request without an answer, so up to six requests in a row failed at the 700 ms mailbox timeout. Motion Master now reads the mailbox status after such a write, and waits for the drive's answer, before it decides anything. Only when neither shows that the drive has the write does the next request go out with counter 0, and the one after it reuses the counter of the uncertain write. Both SOMANET stacks accept that. On a PC without a real-time kernel, where 2 % of the frames came back 25 ms late, 20 rounds of a full parameter read and a file read on an Integro ran without one failed request. (#113)
- **A late frame no longer corrupts a scan or a transfer.** The EtherCAT library matched a returning frame to its request by an 8-bit index alone. A frame that came back after its index was reused was taken for the answer to the newer request. A scan under late frames read the wrong registers and lost the station address of a device. Every returned frame must now match the request it answers. (#113)
- **A file read over FoE no longer returns a short or wrong file as a success, and an SDO read no longer gets the reply to another object.** When the frame of a mailbox read came back late, the library asked the drive to repeat its last message. An Integro repeats the message before the last one. A file read then failed with "buffer too small", and the next read of the file returned its tail with status 200. A mailbox read now waits up to 100 ms for its own frame, reads again while the drive still holds the message, and never asks a SOMANET device for a repeat. (#113)
- **The server no longer crashes when a drive sends a mailbox error or an emergency during a transfer.** The EtherCAT library dropped its buffer after such a message and read the next one into a null pointer. The crash came under late frames, and it can come from an emergency that arrives before an SDO reply. (#113)

## [6.0.0-alpha.92] - 2026-10-19

### Changed

- **The OpenAPI spec gives every number a format.** A parameter value (`value`, `defaultValue`, `minValue` and `maxValue` of a parameter, and `value` in a parameter write) is now the schema `ParameterValue`. It lists an `int64` integer, a `uint64` integer for UNSIGNED64, a `double` number, a string and an array of bytes, and says which `dataType` uses which. Every other `number` field has `format: double`. A generator such as oapi-codegen produced `float32` for an unformatted `number`, which cannot hold every 32-bit integer. It now produces `int64`, `uint64` and `float64`. The JSON that the server sends does not change. (#103)

### Fixed

- **A SOMANET drive no longer stops answering with "the slave's receive mailbox is full".** When the reply to a mailbox write came back late, the EtherCAT library sent the write again. If the drive had received the first copy, it received the same request twice. SOMANET firmware ignores a repeated request without taking it out of the receive mailbox, so the drive refused every later SDO and FoE request until it went to INIT. The bootloader does the same in BOOT, for example during a firmware installation. Motion Master now writes each mailbox request to a Synapticon or Sensodrive device once. When no reply comes back for a write, it waits for the drive's answer and does not send the write again, and the next request uses mailbox counter 0, which the firmware never ignores. The server log shows a warning for each such write. Devices of other vendors keep the standard behaviour. (#100)
- **A parameter whose read failed is no longer reported as `synced`.** `syncState` has a new value, `stale`: the value came from an earlier read or write, and the latest read of the object failed. A failed read turns `synced` into `stale` and keeps the value. It leaves `unknown` and `pending` unchanged, and the next successful read sets `synced` again. This applies to `POST /api/devices/{slavePosition}/parameters/init?readValues=true`, which kept the values of the previous enumeration as `synced` when its reads failed, to `POST …/parameters/read`, to single reads, and to the background refresh. The calls still answer 200, because some objects refuse a read on every device, so check `syncState` to find the entries that were not read. The Console's parameter table shows a "Stale" badge. (#101)

## [6.0.0-alpha.91] - 2026-10-17

### Added

- **`GET /api/scan` tells whether the bus needs a new scan.** It answers `required`, `devicesOnWire`, `devicesScanned` and `unreachable`. A scan is required when a device no longer answers at the address the last scan gave it, or when the number of devices on the wire differs from the last scan. The count is what shows a device added to the chain without a reset, because every known device still answers then. Over SPoE `devicesOnWire` is `null`. The Console shows a "Scan needed" notice in the sidebar, with the counts and the positions, and links it to the Control page.
- **The Console's Learn section lists every topic.** Encoders and Commutation Offset appear beside Servo Motors, and each of the three carries a work-in-progress note. Encoder Calibration, Filters and Tuning have a page that says the text is coming soon.

### Changed

- **The SDO objects of a monitoring no longer keep a drive's mailbox busy.** After each SDO read of an object that is not PDO-mapped, Motion Master reads nothing more from that drive for as long as the read took. So other calls to the drive, such as an SDO read or `GET /api/devices/state`, no longer wait behind the monitoring. The SDO objects of a slow drive update less often: two objects on a SOMANET Integro update about every 20 ms instead of every 10 ms.
- **The SDO objects of different drives are read at the same time.** A slow drive, or a drive that does not answer, no longer delays the SDO objects of the other drives in a monitoring or in `keepFresh`.
- **Over EtherCAT, the mailbox work of different drives runs at the same time.** An SDO, a dictionary read, a file transfer or an ESC register access to one drive no longer waits for the same work on another drive. During a firmware write to one drive, the SDOs and the monitoring of the other drives continue. A scan, a re-map, a state change and SII access still wait for all of this work, and while one of them waits, the work on every drive waits too.
- **An unknown device or parameter answers 404 on every parameter endpoint.** `GET` and `PUT /api/devices/{slavePosition}/parameters/{index}/{subindex}`, and `POST /api/devices/{slavePosition}/parameters/init` and `…/parameters/read`, answered 500 for a device that is not on the bus. The two single-parameter endpoints also answered 500 for an index and subindex the device does not have. Both now answer 404, as the other device endpoints do. A failed transfer still answers 500.

### Fixed

- **A SOMANET drive in BOOT no longer stays stuck after a file read that took too long.** Its bootloader can take seconds to answer a read. Motion Master gave up after 700 ms, and from then on the drive answered every file read and write with mailbox error `0x0008` until a power cycle. A firmware installation on such a drive failed at the first file. Motion Master now waits 6 s for a file read, 10 s for the removal of a file, and 30 s for the removal of the ESI, because the drive answers a removal only after it has erased the file. A file read that gets no answer is tried up to 3 times. A file write waits up to 10 s for the drive to acknowledge each packet, because the bootloader erases flash before it acknowledges the first packet of a firmware binary, and the firmware installation tries a write up to 3 times instead of 5. When a file transfer fails without an answer from the drive, Motion Master aborts the transfer on the drive, so the next one works. This also frees a drive that is already stuck, without a power cycle.
- **An SDO or file failure over EtherCAT names the reason of the drive that failed.** The reason came from a list of errors that every drive shares. An entry that an earlier scan or transfer left there, for another drive, could be reported as the reason. Each failure now reports only the errors of its own drive.
- **Over SPoE, two file transfers to one drive no longer break each other.** The drive keeps one packet state for file reads, file writes and the parameter list. A file transfer, a dictionary read and a firmware activation on one drive now run one after the other, and a state change waits for them. SDOs still run in between.
- **Over SPoE, a state change sent during a scan no longer skips the drive.** It now waits for the scan to finish.
- **On a drive with a Safe Motion Module, 0x2001 Commutation angle offset is read and written over SDO in SAFE-OP and OP.** The safety PDO mapping of that drive names 0x2001 in entries that its ESI declares as padding. Motion Master stored bits of the safety frame into 0x2001 every cycle, so it read 0 in OP, and a write of 0x2001 went into the safety frame and never reached the drive. On a SOMANET device, Motion Master now treats a PDO mapping entry with index 0x2001 or 0x2007 as padding, and logs a warning that names the device.
- **A device that lost its station address is reported, and a state request no longer waits for it.** A reset, such as a power cycle, clears the station address the master gave a device. After that, `GET /api/devices/state` returned the last state Motion Master had read, as if it were live. `POST /api/devices/state` waited out the whole timeout for that device and then failed without a reason. Each device in both responses now carries `reachability`: `answering`, `addressLost` (run `POST /api/scan` to command it again) or `notAnswering` (check the cabling and the power, or run a scan if devices were removed from the chain). A device that does not answer reports its AL state as 0. A state request leaves it out at once and still commands the other devices. The Console shows "Address lost" or "Not answering" in place of the AL state badge.
- **A device below SAFE-OP keeps the last values it sent.** While another device on the bus exchanged process data, Motion Master stored the input region of a device in PRE-OP or INIT into its parameters every cycle. That device writes nothing into the frame, so its PDO-mapped inputs read as zero or as old bytes in `GET /api/devices/{slavePosition}/parameters`, in a failed entry of `POST /api/devices/{slavePosition}/parameters/read`, and in a cyclic task. A device that is below SAFE-OP, or in SAFE-OP or OP with the AL error bit set, is now left out of that step, so its parameters keep the last value it sent.
- **A refused file read or write names the reason the drive gave.** When a drive refused an FoE transfer, the error said only "FoE error, or no response", so a refusal and a drive that never answered looked the same. The error now names the FoE error code and its meaning, and the drive's own text when it says more, for example `(FoE error 0x8001: Not found, "Path not found")`. A drive that never answered gives `(no response)`. `GET /api/devices/{slavePosition}/files/{filename}` answers 404 for a file the drive does not hold, as `GET …/variant` already did, and 500 for any other failure.
- **A parameter write refuses a value that does not fit the data type, instead of changing it.** `PUT /api/devices/{slavePosition}/parameters/{index}/{subindex}` wrote 300 to an UNSIGNED8 as 44, -1 as 255, and 1.7 to an INTEGER32 as 1, and answered 200. It now answers 400 and writes nothing. Every value that fits the data type is still sent unchanged, even one outside the object's documented range, because the drive decides whether a value is valid. `POST /api/process-data/outputs` refuses such a value in that item's result. Procedures that write a parameter fail on such a value too.
- **A device in SAFE-OP now counts its outputs in the expected working counter.** A device in SAFE-OP still takes its outputs, so it answers the process-data datagram as in OP: 2 for the outputs and 1 for the inputs. Motion Master expected 1, for the inputs only. Because the expected value is a lower limit, a device in SAFE-OP that stopped delivering its inputs looked healthy, and one device in SAFE-OP could hide another that stopped answering. A device that does not count its outputs in SAFE-OP now shows a short working counter, and its inputs are then read over SDO.
- **The `trigger-error` procedure now describes the fault reaction of firmware v5.6 correctly.** Its caveat and its result said that `resettable-firmware-error` makes the drive react as the quick stop option code (`0x605A`) says. That is true only from firmware v5.7. On v5.6 the drive ramps down on the quick stop deceleration (`0x6085`), whatever `0x605A` says. Both texts now name the firmware line they describe.

## [6.0.0-alpha.90] - 2026-10-10

### Fixed

- **The Console's Update button now loads the new version every time.** It often did nothing when the new version was downloaded in an earlier visit or in another tab, and the old Console stayed on screen. The button now shows "Updating…" and reloads the page once the new version takes over. If you run 6.0.0-alpha.89 or older, reload the page once by hand, because the old button is part of the version you run.

## [6.0.0-alpha.89] - 2026-10-10

### Added

- **Motion Master connects to SOMANET drives over SPoE (SOMANET Protocol over Ethernet).** You give one IP address per drive, either on the Console's **Fieldbus → Control** page or as `ipAddresses` in the config file with `"driver": "spoe"`. Each drive is reached over TCP, on port 8080 by default, and no EtherCAT master is involved. The object dictionary, SDO reads and writes, process data, monitoring, the recorder, file transfer, firmware installation and the LED locate all work over SPoE. SII, ESC registers, distributed clocks, ESC diagnostics and ENI export need an EtherCAT Slave Controller, so they answer 409 over SPoE, and the Console says why. Drives with SPoE protocol 1.0 and 1.2 are supported.

- **SPoE has two modes.** In **Monitor** mode a PLC owns the drive's state, and Motion Master only parametrises and observes it. A state change from Motion Master is refused, and the process image follows the states the PLC sets. In **Control** mode Motion Master owns the state. The drive then faults when no SPoE message arrives within the watchdog time, 75 ms by default and at least 50 ms. Firmware with protocol 1.0 cannot set the watchdog and uses its own fixed time.

- **A drive that is already in SAFE-OP or OP exchanges process data as soon as it is scanned.** An SPoE drive starts in OP, so no state change brings it there. The scan reads the drive's object dictionary and publishes the process image, so its values reach monitoring and the Console at once.

- **SPoE in this release is for testing.** Most of it ran on hardware only in PRE-OP and in Monitor mode. Process data in Control mode, the watchdog, and monitoring beside a PLC are not yet tested on protocol 1.2. Known limits:
  - A drive serves one SPoE client at a time. While another tool is connected to a drive, Motion Master cannot reach it.
  - Firmware installation over SPoE is not reliable yet. One install stopped while it wrote the application firmware, and the drive then refused every connection until a power cycle. An install that changes the drive to EtherCAT firmware succeeds, but it reports a failure, because the drive never answers over SPoE again.
  - A drive accepts only the file names its firmware knows. Writing any other name fails with "file not found", and deleting such a name reports success while the file stays.

- **`GET /api/devices` reports `isSomanet` for each device.** It is true for a device that runs SOMANET firmware, which the server decides from the vendor ID.

### Fixed

- **A Sensodrive device is now treated as the SOMANET drive it is.** Sensodrive devices run SOMANET firmware under their own vendor ID, `0x063A`. They now get every SOMANET procedure, the SOMANET operation modes, file delete, the parameter cache by default, and the SOMANET files on the Console's FoE page.

## [6.0.0-alpha.88] - 2026-10-02

### Fixed

- **A SOMANET drive on firmware older than v5.6.0 no longer stops answering after a rescan or a restart of Motion Master.** That firmware ignores a mailbox request when its counter repeats the counter of the request before it, and it keeps that counter across INIT. About one reconnect in seven hit this, and only a power cycle recovered the drive. Motion Master now resets the counter each time a Synapticon or Sensodrive device goes from INIT to PRE-OP.

## [6.0.0-alpha.87] - 2026-09-23

### Added

- **The Console has a Learn section.** Its first page, **Servo Motors**, explains the machine a drive is attached to, for anyone who is comfortable with software and new to motors. It covers what servo means, how the motor is built, how a current in the windings makes the magnetic poles that turn the rotor, commutation, shaft angle against electrical angle, and how current becomes torque. Interactive figures show a cross-section whose field lines, stator poles and phase currents turn as you drag the field round, a three-phase field you can aim, and a torque-speed envelope. Terms such as rotor, stator and back-EMF open a short definition on hover or tap. The page ends with the SOMANET objects the concepts map onto, and it needs no connection to a drive. The Learn group in the sidebar starts collapsed, and any collapsed group now opens when you are on one of its pages.

## [6.0.0-alpha.86] - 2026-09-02

### Fixed

- **6.0.0-alpha.85 has no downloadable binaries; install this release instead.** Its Linux builds failed to link on both architectures, and that stopped the release from publishing a package for any platform — no archive, no deb, no rpm, no Windows zip, no macOS tarball. The TypeScript client was published before the failure, so `@synapticon/motion-master-client@6.0.0-alpha.85` does exist on npm. This release carries the same changes with the link repaired.

## [6.0.0-alpha.85] - 2026-09-02

### Added

- **Export the bus as an ENI file, and read one somebody else wrote.** An ENI (EtherCAT Network Information) is the vendor-neutral configuration a third-party master replays to bring a bus up — acontis EC-Master, TwinCAT, CODESYS. Where an ESI file describes one device family, an ENI describes one assembled network, so exporting one hands your bus to another master without describing it a second time by hand. `GET /api/eni` returns the document for the bus in front of you, and the new **Tools → ENI** page exports it, downloads it, and reads it back. It also loads a file from anywhere: point it at a configuration EC-Engineer or TwinCAT produced and it will tell you what that configuration does. Exporting needs the bus in SAFE-OP or OP, because the mapping it describes does not exist before then, and it reads each device's EEPROM and PDO assignment, so it takes a moment on a long bus. The generated configuration runs in free-run, which is how Motion Master runs a bus itself.

- **An ENI is a script, and the page reads it as one.** Every configuration step in an ENI is an EtherCAT datagram or a CoE download, so a plain listing shows you `FPWR to 2064, data 0018060064000100` and leaves the work to you. The page names the register each address selects and decodes the payload: *sync manager 2, start 0x1800, length 6, enabled*, or *request SAFE-OP*, or *wait for OP*. Around that it shows the master with its bus-wide clears, a card per device carrying identity, ports, process data, sync managers, mailbox, distributed clocks and where in the ring the device is plugged in, then the cyclic frame and the process image with each value's CoE object beside it. `POST /api/eni/parse` does the same for a document you send it, with no bus involved.

- **Motion Master runs on a Raspberry Pi 5 from a card image now.** Download it, write it to a microSD card, put your Wi-Fi network in one file on the card, and the board comes up as an EtherCAT master with a real-time kernel and Motion Master already running as a service. The wired port carries EtherCAT, which is why the board is reached over Wi-Fi. It holds a 1 ms cycle with no skipped cycles against a SOMANET Circulo in OP, with the real-time thread pinned to an isolated core. The Console reaches it over trusted HTTPS through the same hostname scheme as any other machine on the network, and `update-motion-master <version>` moves the board to another release without reflashing the card. The image and the guide are at [docs/RASPBERRY_PI.md](https://github.com/synapticon/motion-master/blob/main/docs/RASPBERRY_PI.md).

## [6.0.0-alpha.84] - 2026-08-26

### Fixed

- **6.0.0-alpha.83 has no downloadable binaries; install this release instead.** Its Windows build failed, and that stopped the release from publishing a package for any platform — no archive, no deb, no rpm, no Windows zip. The TypeScript client was published before the failure, so `@synapticon/motion-master-client@6.0.0-alpha.83` does exist on npm. This release carries the same changes with the build repaired.

## [6.0.0-alpha.83] - 2026-08-26

### Added

- **An OS command can move bulk data now.** Some commands carry more than the eight request bytes hold, and they move it through the drive's `fs-buffer`. That is not a file: the firmware matches the name exactly and connects the transfer to a block of memory shared with the command that is running. `POST /api/devices/{slavePosition}/procedures/os-command` takes `fsBuffer` — `none`, `read` or `write` — and `fsBufferData` for the bytes to send, base64-encoded. A read comes back on the step's `fsBuffer`. The transfer runs while the command runs, because the drive holds the command in progress until all the data has moved, so a command that produces more than 2024 bytes could not be read any other way. It needs firmware 5.2 or newer. When a transfer fails the drive is still asked for its verdict first: a command the firmware does not support produces nothing, so the transfer times out on silence while the drive is about to say "unsupported command", which is the more useful answer. This is what every safety-module command will be built on.
- **Reading a drive's whole object dictionary in one transfer.** `POST /api/devices/{slavePosition}/procedures/read-object-dictionary` runs OS command 21: the drive writes the value of every object it holds to its `fs-buffer`, and the step reports them all with their index and subindex. It is a test of the bulk transfer and a way to cross-check what SDO reads, not a replacement for the parameters page — CoE Complete Access already reads a whole object at a time. It does reach two values SDO cannot: `0x1024`, which is write-only, and `0x1023:01`. The drive sends raw values with nothing marking where one ends and the next begins, so they are split up by the widths read from the device's own object dictionary; when the two disagree the run fails and says where, rather than reporting values that have been shifted.
- **Deleting a file from a device is an endpoint now.** `DELETE /api/devices/{slavePosition}/files/{filename}` removes one file from a drive's flash. FoE has no delete operation, so SOMANET firmware acts on a pseudo-file instead: reading the name `fs-remove=<filename>` is what removes the file. Every client had to know that. Now none does, and a device that is not a SOMANET drive is refused rather than probed. A file that was not there answers 200, because the caller asked for the file to be gone and it is. The Console's FoE page uses the endpoint, and the firmware installation procedure removes the files a package replaces through the same one call. Deleting `config.csv` discards the stored parameter values, so the drive falls back to its defaults on the next power cycle.

### Fixed

- **A drive's object dictionary is no longer cached when the read lost an entry.** Reading a dictionary is hundreds of mailbox transfers, so the result is written to a file keyed on the drive's vendor, product and revision, and read back on every later scan. That file is never checked against the drive again. A read that lost one entry — a transfer the drive never answered, after the retries — therefore left one host believing a dictionary short of that entry for as long as the file existed, and no other host was missing it. A read like that is no longer written. The log says how many entries were lost, and the next scan reads the dictionary from the drive again. Every entry that was read is correct and is still used for the session. A file already on disk is not corrected by this: delete it on the Console's Storage page, or with `DELETE /api/parameter-cache/{id}`.
- **Reading a whole object dictionary works on an Integro now.** OS command 21 sends the values of the application object dictionary, back to back with nothing marking where one ends. An Integro also answers over CoE for `0x10F8`, the standard Timestamp Object, because the EtherCAT stack in its communication processor serves that one rather than the application. It has no place in the transfer, so counting its eight bytes shifted every value after it and the run failed on the total. That object is now left out of the split, so the step reports one value fewer than the device's dictionary holds entries. The check that catches a real disagreement is untouched: the widths still have to add up to exactly the bytes the drive sent, so an object left out in error fails the run rather than shifting it quietly. A drive that has no such object, a SOMANET Node among them, is unaffected.
- **Reading every parameter of an Integro takes seconds again, and no longer loses any.** A PDO mapping object reserves ten entries and states in its subindex 0 how many are mapped, so a drive with free slots holds storage it is not using. Whether the value of a free slot can be read is the drive's to say: a SOMANET Node answers in under a millisecond, and an Integro answers nothing at all, which costs a 700 ms mailbox timeout to find out. Reading all the parameters of an Integro asked for 53 of them and took 36 seconds. Motion Master now asks once and remembers the answer. The first read of such an entry is still attempted, so a drive that serves them keeps every value; a drive that does not is asked one more time and no further, and the sweep costs about 2.8 seconds, then 2.2 seconds. Nothing about this is tied to a product or a firmware version: it turns on a read that failed. An entry that was not read keeps its declaration and reports no value.
- **A late reply from a drive could corrupt the master's mailbox buffers.** Every mailbox transfer starts by clearing out whatever the drive left in its mailbox, which is how Motion Master recovers from a reply that arrives after its request has timed out. The three transfers that read an object dictionary returned that stale message's buffer to the pool twice. The pool then held one buffer twice over and handed it to two transfers at once, so a request being built and a reply being read shared the same bytes. Buffers were lost from the pool as well, and once it ran empty every mailbox transfer on the bus failed. Reading the dictionary of a drive on a lossy link is where this was reachable, which is the same condition that produces the late reply in the first place.
- **A drive's object dictionary was read short of its unused PDO mapping slots.** SOMANET firmware reports an object's size as the value of its subindex 0, which for a PDO mapping object is how many entries are *currently mapped* rather than how many it holds. So a mapping with free slots — an unmapped `0x1603`, an `0x1A02` using one of its ten — reported itself as that much smaller, and every free slot was missing from `GET /api/devices/{slavePosition}/parameters`. On a SOMANET Integro that was 62 entries. The enumeration now keeps asking for entries past the reported size until the drive refuses, so the free slots appear with their names, types and access flags like any other entry. It costs one extra request per record or array object, and a drive that refuses by not answering at all is detected on the first one and read the old way rather than made slow. Two drives can refuse in different ways. A SOMANET Node aborts the request, which is what the standard asks for. A SOMANET Integro answers it instead, with a description that names nothing: no data type, no bit length and no name. Both now end the search. Only the abort did before, so the Integro was asked for all 255 subindices of every record and array object, and its dictionary came back with about 19500 entries that describe nothing. A dictionary already written to a file is read from the drive again, because a file records what the enumeration of the day produced and this one changed.
- **The Integro internal encoder's register map now says what the encoder does.** `GET /api/meta/kuebler-registers` was a transcription of the vendor's draft table, and the draft is wrong in three ways. It calls four registers not implemented — `0x04` firmware version, `0x61` error control, `0x66` and `0x6A` error codes — that the encoder answers on. It leaves out four more: `0x56`, `0x58`, `0x5A` and `0x5C`, the CW and CCW start and end speeds. And it calls `0x04` a 64-bit register, which put it out of reach of one command and greyed it out in the Console, when four bytes there return a firmware version. All eight registers are now offered, and every register in the map fits one command. A register the draft does not document says so in its `definition`.

## [6.0.0-alpha.82] - 2026-08-21

### Added

- **Auto-tuning is installed for you.** The tuning calculations run in a separate executable, which Motion Master starts as a child process. Every install path now downloads it: `./setup.sh` for a tarball, `.\setup.ps1` for the Windows zip, the `postinst` and `%post` scriptlets for the deb and the rpm, and the image build for Docker. The file installs as `auto-tuning` next to the server binary. It is about 65 MB and it changes a few times a year, so it is downloaded once from a rolling release instead of shipped in every Motion Master release. It is also only needed while a drive is being commissioned, which is the other half of why it is optional: a system in operation never calls it. A machine that already has the file keeps it, so an upgrade does not download it again. If the download fails, each install path says so and continues, and Motion Master runs without auto-tuning. Only the Docker image requires the file: an image build that cannot reach the release fails.
- **Motion Master starts auto-tuning itself.** At startup it runs the auto-tuning executable as a child process on loopback, waits for it to answer, and logs one line naming the version and the port: `Auto-tuning 3.1.1 started on port 63528 (pid 12345)`. The child's own output goes to `auto-tuning.log`, beside Motion Master's log file and listed by `GET /api/user-cache`. The new `autoTuning` config block sets `enabled`, `binaryPath` and `port`; the defaults run `auto-tuning` from the directory Motion Master itself runs from, on port 63528. A machine without the executable logs a warning naming the path and carries on. Motion Master stops the child when it exits, and says how that went: an ordinary stop is one info line, a process that had to be killed is a warning, because that is the case where something could be left holding the port. A call that cannot reach the process also logs a warning once, so a child that dies mid-session shows up in the server log rather than only in one client's console.
- **Auto-tuning is on the API.** `POST /api/auto-tuning/run` forwards a `{ "run": ..., "data": ... }` request to the auto-tuning process and returns its reply unchanged, so every function it offers is reachable through one endpoint. Measurement data travels in the body: `identify_plant_model` takes the chirp CSV as `data.csv` and the bode data comes back inline, so no file is written anywhere. `GET /api/auto-tuning` reports whether the process is enabled, installed, started, and which version answered — enough for a client to say why a call would fail. `GET /api/auto-tuning/swagger.yml` serves that program's own API description. `swagger.yml` carries the request and result schemas, so `@synapticon/motion-master-client` is typed for every function; a call that rejects its inputs still answers 200 with an `error` property, which is that program's convention and is passed through as it is. `run: exit` is refused with 400, because it would stop the process for every other client.
- **Console: an Auto-Tuning page under Tools.** Calls every auto-tuning function from the browser, with a prepared example for each — both position-controller tuning rules and both notch cases included — over an editable request body, so a function the page does not list yet can still be called by editing `run`. The response is shown as it arrives, and a refusal is marked as a failure even though its status is 200. `identify_plant_model` takes its chirp measurements from a file picker, whose text is sent in the request body. When auto-tuning is not running the page says which of the reasons applies and what to do about it, rather than showing a form that fails.

## [6.0.0-alpha.81] - 2026-08-20

### Fixed

- **`@synapticon/motion-master-client` is on npm again.** The `6.0.0-alpha.80` server binaries shipped, but the client library of that version never reached the registry: the release workflow moved to npm trusted publishing and the publish step authenticated with a placeholder credential instead of the token it exchanges for. Install `6.0.0-alpha.81` or later; there is no `6.0.0-alpha.80` on npm.

## [6.0.0-alpha.80] - 2026-08-20

### Fixed

- **Reading a parameter over HTTP no longer races the real-time loop.** `GET /api/devices/{slavePosition}/parameters/...` and the process-image endpoints copy a parameter, and the copy read the scalar value with an ordinary load while the loop stored into it — undefined behaviour on every such request, reported by ThreadSanitizer the first time the new concurrency tests ran. The value now lives in a wrapper whose copy does an atomic load.
- **A stalled real-time loop no longer costs memory integrity.** Draining the cycle before freeing the recording, the retained process images or a device set waits up to 200 ms; on expiry the code used to proceed anyway and free what the loop was still reading. `POST /api/scan` and `POST /api/process-data` now fail with 500 and change nothing, `POST /api/reset` holds the memory back and reclaims it at the next successful drain, and a parameter re-enumeration keeps the old index alive. The wait also sleeps instead of spinning, which no longer steals CPU from the loop it is waiting for.
- **Reading a device's object dictionary while the bus exchanges no longer corrupts memory.** `POST /api/devices/{slavePosition}/parameters/init` and `POST .../parameters/read` replaced every parameter cell of that device, while the published process image still pointed at the old ones — so the next real-time cycle read and wrote freed memory. Cells are now retained: a re-enumeration reuses each cell whose data type and bit length are unchanged, and a changed declaration gets a new cell instead of overwriting the old one. A value written before the enumeration also survives it now, rather than being zeroed.

### Changed

- **`Device::value(index, subindex)` is now `Device::parameterValue(index, subindex)`.** It differed from the real-time `value<T>()` by one template argument, so whether a call took a lock was invisible at the call site. The real-time pair keeps the short name.
- **`DeviceManager::readDeviceParameter`, `readDevicePdoMapping` and `value` are gone.** Each only resolved a bus position and forwarded to the same method on `Device`, which `deviceAt(position)` now does in two lines. `readAllDeviceParameters`, `writeDeviceParameter` and `deviceParameterView` stay, because they inject the manager's own configuration or compose two steps so a re-enumeration cannot land between them.
- **`CyclicTask::execute` is now `noexcept`.** A task that throws terminates at the throw site, so the report names the line that threw rather than the loop that ran it. Add `noexcept` to your overrides; a task that can fail reports it through a value it publishes or a log line, never by throwing.
- **A retired device set is freed when its last holder releases it.** A `DeviceHandle` keeps its device alive for as long as you hold it, so a rescan neither waits for you nor invalidates you, and memory does not grow with rescans. A cyclic task still resolves its devices each cycle and caches nothing across cycles; `topologyGeneration()` is how it notices a rescan happened.
- **A cyclic task no longer takes a `DeviceManager::CycleGuard`.** `GameLoop` enters the cycle around the whole task list each cycle, so a task's `findDevice` and `findParameter` results are valid for its `execute()` by construction. Delete the guard and the falsy check from your tasks; nothing replaces them. One consequence to know: a task runs only while the bus is activated, so a task that wants to compute without a bus cannot run in the loop.
- **A device is now reached with `DeviceManager::deviceAt(position)`, which returns a `DeviceHandle`.** `withDevice` and `withDevices` are gone. The handle keeps its device alive by reference count instead of by lock, so a rescan no longer waits for whoever holds a device, and holding one no longer blocks a rescan. Use `deviceSet()` for work that spans several devices. A retired device stays readable and its next bus transfer fails cleanly, which is what a procedure interrupted by a rescan now sees.
- **A procedure body has one shape: `(const ProcedureContext&, ProgressReporter&, std::stop_token)`.** `ProcedureContext` carries the manager, the device and its position. Any body may now change AL state, so the second body shape that firmware installation needed is gone.
- **`DeviceManager::CycleLock` is now `DeviceManager::CycleGuard`.** The object never blocks and never waits, so "lock" described it wrongly. A cyclic task takes one at the top of `execute()` and does nothing when it is falsy, exactly as before. Rename the type at your call sites; nothing else changes.

## [6.0.0-alpha.79] - 2026-08-18

### Added

- **The register maps of a Circulo's internal encoder, as reference data.** `GET /api/meta/ic-haus-registers` and an **iC-Haus Registers** page in the console's Meta group, alongside the Kübler map that does the same job for an Integro. A Circulo's internal encoder is two iC-Haus chips: the **iC-MU** is the position encoder proper, a magnetic off-axis absolute chip speaking BiSS-C to the drive, and the **iC-PVL** is a battery-buffered Hall multiturn counter behind it, reached over I²C through the iC-MU rather than directly. Five register spaces are covered — the iC-MU's bank 0 and its banked static part, and the iC-PVL's EEPROM plus its two I²C windows — because **an address alone names nothing**: the same iC-PVL address `0x00` is a configuration register in one window and the status register in the other, so the response is a list of spaces rather than of registers, each saying which chip it belongs to and how it is reached. Every register names its **fields**, each with the datasheet's own one-line description, so `0x00` reads as `GC_M` — master gain range selection — beside `GF_M`, master gain, rather than as `GC_M(1:0) | GF_M(5:0)`. A field's `bits` is its own slice as the register map prints it, not its position in the byte. Rows keep a printed address range as one row, and the iC-MU's `0x80`-`0xAF` is flagged SPI-only and so out of the register communication service's reach. Transcribed from iC-MU Series Rev B1 and iC-PVL Rev F2, with descriptions from their CONFIGURATION PARAMETERS indexes and the iC-PVL's status tables; the prose behind each one-liner stays in those datasheets.

### Changed

- **Commutation offset detection is now commutation offset measurement, and runs the one OS command its name promises.** `POST /api/devices/{slavePosition}/procedures/commutation-offset-detection` becomes `.../commutation-offset-measurement`, and it no longer runs motor phase order detection first. Every other measurement procedure is one command; this was the only one that quietly ran two, and folding phase order detection in defeated the stationary measurement method — command 4 always turns the rotor and always needs the brake released, so an axis configured for a stationary measurement still moved and still dropped its load, only to have the brake engaged again for the measurement itself. Now the brake is released **only** for the rotating methods (`0x2009:03` = 0 or 1), which the drive refuses to run with it engaged, and the stationary method (2) leaves the brake exactly as it was found. Four steps instead of six: prepare, release-brake, measure, restore — with release-brake left idle when the method does not need it. **The pairing has not gone anywhere**: `.../offset-detection` still runs the whole commissioning sequence, motor phase order detection then the offset measurement included, in one prepared session. Run them separately and the order is yours to get right — the offset is only meaningful once the phase order is established, and the drive does not check that it was.

## [6.0.0-alpha.78] - 2026-08-17

### Fixed

- **Every log line is now flushed to the log file as it is written**, so a crash can no longer take the record of what led to it. Lines were buffered until roughly 4 KB had accumulated: a clean shutdown wrote that out, a segfault did not, and what was lost was precisely the trail into the fault the log exists to explain.
  - Flushing only warnings was tried first and rejected. It assumes a crash is preceded by a warning that carries the buffered lines out with it — and this project's crashes have been memory-corruption segfaults inside SOEM that log nothing at all before dying, so the policy would have dropped the very lines it was meant to keep.
  - The cost is about a millisecond across a full parameter read of a drive, which spends seconds on the wire; nothing on the real-time path logs at all. Note that flushed means handed to the operating system, so this survives a process crash but not a power cut.

## [6.0.0-alpha.77] - 2026-08-17

### Added

- **Motion Master now writes a log file.** Until now the log existed in two places that both die with the process — the console window and an in-memory ring served by `GET /api/log` — so after a crash, or a restart, or on any Windows machine started from a console window, there was simply nothing to attach to a bug report. A rotating file now keeps a copy: `logs/motion-master.log` under the user-cache root, 10 MB × 5 files by default, which puts it in `GET /api/user-cache` and so a download away on the Console's **Storage → User Cache** page.
  - **The file keeps its own verbosity, `debug` by default, while the console stays at `info`.** These are the two things you want at once and they used to be a single switch: a terminal you can read, and a log with enough detail to diagnose from. Both are under the new `logging` block.
  - A directory it cannot write is not fatal — the file is skipped with a warning and everything else runs as before.
  - **The active log file cannot be deleted while the server is running, and the Console no longer offers to.** Deleting a file the server holds open does not do what it looks like: Windows refuses outright, while Linux and macOS unlink it and let the server carry on writing to a file nobody can reach, reclaiming nothing. `DELETE /api/user-cache/...` now answers `409 Conflict` for it, `UserCacheFile` carries `deletable` so a client can tell, and the Storage page shows *In use* in place of the button. Rotated copies are closed and delete normally — that is how the space is reclaimed.
  - Startup now records which config file is in effect and where the log is being written, neither of which was recoverable from a log afterwards.
- **The Server → Log page has a Download button**, and says what it is giving you: the console-level buffer for the current run only. It points at the log file for the full `debug` history and for anything from a previous run.

### Changed

- **`logLevel` moved into the new `logging` block as `logging.level`.** Leaving it at the top level while the file settings sat in a block of their own would have split one concern across two places. Update `"logLevel": "info"` to `"logging": { "level": "info" }`.

## [6.0.0-alpha.76] - 2026-08-16

### Added

- **The Console shows cycles the bus did not fully answer.** The Process Image page gained a *Short cycles* figure beside the working counter, and a note naming when the first and last of them happened. The working-counter reading beside it describes the most recent cycle only, so a fault that has already cleared leaves it looking healthy — which is exactly the case this count exists for, and until now it was reachable only from the API and the server log.
- **A device whose parameters could not be read says so, on its own page.** The Parameters page told you nothing when the automatic object-dictionary read had failed: an empty list looked the same as a device nobody had asked yet, and since the read is attempted once per scan, waiting for it to fill in was waiting for something that would never happen. It now explains what happened and points at *Initialize*.

### Changed

- **The short-working-counter count now runs for the life of the bus, not of one process image.** It used to be cleared every time the process image was rebuilt — and a rebuild happens whenever any device is brought into or out of SAFE-OP/OP, which is exactly when someone is chasing a fault. So the record was erased at the moment it was most wanted, and what survived described a window nobody had chosen. `shortWkcCycles`, `firstShortWkcUs` and `lastShortWkcUs` on `GET /api/process-image` now count from `POST /api/init` and are cleared only by `POST /api/reset`; `generations` already says how many images that spans.
  - **The warning is now on a timer rather than tied to what you happen to do next.** It used to be emitted at each state change, re-map, reset and rescan, so a fault on an unattended bus went unmentioned until someone touched something — and the four places it had to be called from were four places to forget one, which is how the rescan case came to be missing. A single background check now reports it within ten seconds of it happening, once per fault, and stays silent on a healthy bus.

### Fixed

- **Taking a device out of OP is no longer reported as a bus fault.** The new short-working-counter count included the seconds of a transition the user had just asked for: a device stops answering the moment it is commanded down, while the master only recalculated what it expected once the transition had settled — so every cycle in between was counted, and warned about, on a bus behaving exactly as designed. Adding a device did the same, because the re-map deliberately drops the other devices to SAFE-OP first. The expectation now comes down before a drop is commanded and only goes back up once the devices are there, so a count means something actually went wrong.
- **A device whose parameters could not be read now says so.** The object-dictionary read is attempted once per scan, which was the right call for a bus that cannot answer it — but a device that had failed was indistinguishable from one that genuinely has no parameters, and nothing said the retry existed. `GET /api/devices` and `GET /api/devices/{slavePosition}` gained `parametersUnavailable`, and the failure is logged with the endpoint that retries it.
- **A failed CoE transfer no longer explains itself repeatedly to no one.** When a read failed with a refused mailbox, the master asked the slave why on every one of its retry attempts while keeping only the first answer — extra traffic on the one bus least able to take it. It now asks only while it still has no reason to report.
- **A failed SDO read or write no longer leaves error details behind for the next transfer to claim.** SOEM queues its reasons in a shared ring and one failure can queue more than one; the object-dictionary path drained it, but plain reads and writes popped a single entry. A leftover would surface later against an unrelated object on an unrelated slave. All of them drain now.

## [6.0.0-alpha.75] - 2026-08-13

### Changed

- **A refused mailbox write now says it was refused, and why.** A CoE transfer that fails with a working counter of 0 and nothing on the error queue was reported as a bare failure, because that is all SOEM says about it. It is in fact the most informative failure there is: the slave would not accept the request into its receive mailbox. The master now asks the slave — one register read, on the failure path only — and reports *"the slave's receive mailbox is full — it has not taken the previous message"*, which is the diagnosis rather than a symptom.
  - This is not a rare corner. On a 28-drive chain where every parameter read was failing, **every** failure was this one, and the log said nothing more than `failed`. SOEM establishes the same fact internally (it polls the sync manager while waiting) and then discards it.
- **A failed object-dictionary read is attempted once per scan, not once per state change.** The CoE mailbox is live from PRE-OP up, so a device whose enumeration failed used to pay for the attempt again on SAFE-OP and again on OP — three passes over a bus that had already said it could not answer, which on a large chain is minutes of bring-up. The explicit reads (`POST /api/devices/{slavePosition}/parameters/init`, `?readValues=true`) are unaffected and are the way to retry deliberately; they clear the mark on success.

### Added

- **Cycles the bus did not fully answer are counted, and the log says so.** When a working counter comes back below the expected value, not every slave processed the frame — and until now nothing recorded it anywhere. The RT loop now counts those cycles and keeps the time of the first and last, and the count is reported at the moments that end a stretch of exchanging: a state change, a re-map, a reset. A healthy bus stays silent, and a fault is announced once rather than repeated.
  - **A count rather than a flag, because a flag would be read too late.** `healthy` describes the most recent cycle only, so a fault that arrives and clears between two readings leaves no trace. Nothing in the process polls continuously — every background thread here sleeps until it has work — so the RT loop, the one thread that sees every cycle, is where the record has to be kept. It costs at most three relaxed stores on a path that has just waited out a frame round trip.
  - `GET /api/process-image` gained `shortWkcCycles` with `firstShortWkcUs` and `lastShortWkcUs`, so the same record is available live and not only at a boundary.
  - The log line gives the two moments as ages — "the first was 12.4 s and the last 0.3 s before this line" — so it carries its own reference point and needs no timezone to interpret.
- **The log says which network adapter the fieldbus is running on.** One line at every init, naming the interface, its hardware description and its MAC — because a support log that never names the adapter cannot answer the first question a fieldbus fault raises, and until now none of them did.
- **Adapters are listed by what they are, not by a GUID.** `GET /api/adapters` gained a `description` field carrying the hardware name — `Realtek USB GbE Family Controller` rather than `\Device\NPF_{3F2504E0-4F89-...}` — and the Console's adapter picker leads with it, keeping the device path underneath. `--list-adapters` prints it too. It is populated on Windows, where the interface name identifies nothing; on Linux and macOS it is empty, because there the interface name *is* the identification, so clients fall back to `name`.

## [6.0.0-alpha.74] - 2026-08-13

### Fixed

- **A CoE read no longer accepts an answer meant for a different subindex.** The master asks a drive for one subindex at a time and the replies arrive through a shared mailbox; it checked that a reply named the right *object* but not the right *subindex within* it. On a link that loses frames the replies shift by one, and a stale reply is accepted as the answer to the next question — a wrong value, with nothing reported. It now compares both, and a mismatch is reported as a failed read instead.
  - **What made this worth fixing is which values travel that path.** Among them is each PDO mapping's entry count, which decides how much process data the master exchanges every cycle. Read short, and the master exchanges a narrower window than the drive was configured for — permanently, with every state transition succeeding and nothing amiss in any log. A bus of 28 identical drives mapping 2212 process-data bytes where the same bus mapped 3152 through a different network adapter is consistent with exactly that.
  - Object-dictionary reads gained the same check, since they carry each object's data type and bit length — which is what process data is decoded with.
  - Complete Access reads are deliberately exempt: one exchange carries the whole object, so there is no sequence for a stale reply to land in the middle of.
  - This makes a failing network adapter report itself instead of quietly producing wrong numbers. It does not make one work — a master that loses frames still needs different hardware.

## [6.0.0-alpha.73] - 2026-08-13

### Fixed

- **The Windows build is back**, and with it the `-windows-x64.zip` that `6.0.0-alpha.71` and `6.0.0-alpha.72` never produced. A narrowing conversion in a test compiled cleanly on GCC and clang and tripped MSVC's `C4244`, which is an error under `/WX` — so the Windows leg failed and, because the release is assembled from every leg, no release was published for either version at all.

### Changed

- **A failed object-dictionary read now says which kind of failure it was.** The four causes had printed identically as `readOEsingle 0x1700:04 failed`, and they call for opposite responses: a slave that never answered, a slave that refused the entry, a mailbox send that failed, and a frame the master never got back. Each failure now reports the attempts made, the wall time they took, the working counter, and the decoded reason — `failed after 11 attempt(s) in 736 ms (wkc -5) (no response — mailbox timeout)`.
  - **The wall time is the part that settles it.** A refusal is immediate and a no-answer costs the full mailbox timeout per attempt, so the elapsed figure separates the two even when the working counter is the ambiguous `0`. On a link losing frames this is the difference between a dictionary gap in the firmware and a fault in the host's network path.
  - **Each device's enumeration ends with one summary line** — entries read, objects failed, retries consumed, and the failures split by kind — so a loss rate can be read off a log without counting hundreds of individual warnings. A clean run keeps it at debug level.
  - **A reason is no longer attributed to the wrong transfer.** SOEM queues the detail behind a fixed-size ring that drops its oldest entry on overflow and hands back the oldest on request; the dictionary read never emptied it, so a reason from one object could be reported minutes later against an unrelated object on a different slave. Every transfer now drains what it queued.
- **The object-dictionary read reports the state it actually reached.** The CoE mailbox is live from PRE-OP up, so a read that failed and left a device without parameters is retried on entry to SAFE-OP and OP as well — each of which had announced itself as PRE-OP, making the repeats look like strays.

## [6.0.0-alpha.71] - 2026-08-12

### Added

- **The drive's own internal latencies are measurable** with the `firmware-latency-measurement` procedure. Two stages inside the drive control service's cycle are timed — *setpoint* latency, from the start of the cycle until the setpoints are handed to the motion control service, and *feedback* latency, from the request for control feedback until the end of the cycle — which is what the alignment between that cycle and the motion control cycle is configured from. The drive keeps the maximum over every cycle **and the latency configured at the moment that maximum happened**; the pair is what says whether the configured figure covers the worst case actually observed. It changes nothing on the drive: no operation mode, no state, no brake, no motion.
  - **A maximum is only as informative as what the drive was doing while it collected.** The default `measure` action starts a measurement, waits (100–60000 ms), and reads it — which characterises the drive over that window and no more, so measuring an idle drive reports an idle drive. `start` and `read-maximum` are the same two halves as separate runs, for a window a single run cannot wait out: start the measurement, run the machine, read it afterwards.
  - **Reading clears the maximum**, so a figure cannot be read twice — each reading describes the window since the previous one. Nothing reports whether a measurement is running: both numbers come back zero when none has, which is indistinguishable from a genuine zero, and starting a second time silently discards what the first collected.
  - Stopping stops **both** latencies — the command has no per-latency stop — so a `measure` run deliberately leaves the drive measuring rather than ending a measurement of the other latency that something else may be collecting.
  - Values are reported in nanoseconds. The drive counts in 10 ns units and packs each into 24 bits, so a latency above 167.77 ms is truncated by the firmware rather than reported as an overflow.
- **`POST /api/devices/{slavePosition}/cia402/mode` accepts every mode object `0x6060` can hold**, not just the standard ones. The negative half of that range belongs to the vendor, so a SOMANET's diagnostics (`-2`) or open loop field (`-3`) had been unrequestable through the API even though `GET .../operation-modes` lists them and the Console offers them.
  - **And it now confirms the write instead of assuming it.** A drive is free to ignore a mode request, and this one does so routinely — SOMANET firmware refuses a change to a non-"dynamic" mode while in Operation Enabled, and refuses outright any mode its `opmode_update` does not list, deprecated system identification (`-4`) among them. Every one of those is a successful SDO write followed by nothing happening. The endpoint now waits for `0x6061` to reflect the request and answers *"the drive did not adopt operation mode -4; it is in -2, and its error code is 0x6320"* rather than a `200` carrying a mode you did not ask for.
  - The Console's status-bar mode select marks what the table already knew: `— not supported` for standard modes `0x6502` does not advertise, `— deprecated` for the vendor's deprecated ones.
- **`POST /api/devices/{slavePosition}/cia402/state` brings a drive to a CiA402 state**, walking whatever transitions that takes rather than asking you to sequence them. Multi-hop paths are ordinary — Switch On Disabled up to Operation Enabled, Quick Stop Active back down to Ready To Switch On — and starting from Fault begins with a reset. The Console's device status bar now carries a state select and a **Transition** button, beside a mode select that lists what the drive actually supports.
  - **A fault whose cause is still present is reported as such**, with the drive's `0x603F` error code, rather than as a timeout. The firmware refuses the transition out of Fault while the error is still reported, so re-asserting the reset for the whole timeout would say nothing — this issues one, then diagnoses.
  - **Asking for Operation Enabled from Quick Stop Active leaves that quick stop** (CiA402 transition 16), because naming a destination is an explicit instruction to go there. The `enable` command on `/cia402/command` deliberately still refuses, so a procedure preparing a drive cannot undo somebody's stop by accident.
  - The five states a master can command are accepted; Not Ready To Switch On, Fault Reaction Active and Fault are entered by the drive itself and are rejected as a bad request. The state machine is ETG.6010 §5.1 Figure 2, checked hop by hop against the drive firmware's own transition function.
- **The Integro internal encoder's registers can be read and written** with the `kuebler-register-communication` procedure, 1 to 4 bytes at a time, and **`GET /api/meta/kuebler-registers` is the map to drive a picker from** — the vendor's own draft table, with each register's width, access type, bit definitions, and whether the encoder actually implements it (seven are documented but not). It reports the bytes as they came off the wire, the assembled value, and the register's name when the address is documented.
  - **This command is little-endian, alone in its family** — the reply's first byte is the least significant, where every other OS command reply here puts the most significant first. A multi-byte register read with the wrong assumption comes back byte-reversed.
  - The map carries a `format` rather than a signedness flag, because signedness is not uniform and one register is not a single number: `0x3C` is *two* signed 16-bit values in 32 bits, seven registers are bit fields whose assembled value means nothing on its own, and `0x38` Velocity is signed while saying so only as "+/- FS". The 64-bit `0x04` cannot be transferred at all — the command's length byte caps at 4 — and the map says so per register.
  - The length must match the register's real width; the encoder refuses a mismatch rather than truncating. While it is writing flash it refuses every register except the POA and correction status/control pair (`0x24`, `0x25`, `0x50`, `0x52`), which is what keeps a correction-table operation observable.
  - In the Console: a **register picker** on the procedure fills the address and length from the map — the fields stay editable, since that is the only way to reach an undocumented address — and a new **Meta → Kübler Registers** page lists the whole table with each register's width, access, format, bit definitions, and whether the encoder implements it. Registers too wide for one command cannot be picked, and unimplemented ones are marked rather than hidden.
- **The velocity loop's feedback source is selectable** with the `velocity-source` procedure: the value the firmware differentiates from encoder position, or the one the encoder integrated itself. Only the Integro's internal encoder reports its own velocity, so it decides anything only for that encoder, in the slot it is configured in; the velocity feedback filter is applied either way.
  - **Which source is already active is not what the OS command specification says.** It calls the firmware-computed value the default, but an Integro build selects the encoder's own velocity at start-up — the firmware sets the flag with a comment saying so. On an Integro the informative direction is therefore *towards* the firmware value, not away from it.
  - It commands no motion, but it is not inert on a moving drive: the loop's feedback changes under it and the two sources do not agree exactly, so a closed loop can be disturbed by the switch. Nothing reports the choice back, and it holds until changed again or the drive is power-cycled.
- **A firmware error can be provoked on purpose** with the `trigger-error` procedure — a test instrument, not a commissioning step. It exists because the firmware has the command, and because the behaviour around a stopped control service cannot be tested without being able to stop one deliberately.
  - **The twelve error types do three different things, and their names do not say which.** Seven are named after exceptions this firmware never raises — the case bodies are empty, so the command is accepted and nothing happens. Four (`load-store`, `arithmetic`, `ecall`, `endless-loop`) stop the addressed service for good: the drive does not fault, it stops participating, and only a power cycle brings it back. One, `resettable-firmware-error`, reports a `DiagErr` and reacts per `0x605A`, which a fault reset clears. The picker labels every entry with which of the three it is.
  - For the four that stop a service, **the command never being answered is the intended outcome** and is reported as one after a short wait; a drive that answers means the error was not triggered.
- **The system identification chirp is configurable** with the `system-identification` procedure. The chirp is a torque sweep from a start to a target frequency over a chosen time — logarithmic, whose amplitude rises with the frequency from half the target, or linear at a constant amplitude. Pair it with High resolution data streaming: arm with `after-hrd-stream-start`, then run an HRD recording in its system identification format, and the recording captures the excitation and the machine's response together.
  - **The bounds are checked before anything is written, and that is the point.** The drive stores each setting without looking at it and validates the set only when armed — where a bad one raises an `IvldPara` fault *with a quick stop* rather than simply refusing to start. Frequencies must be 100–1,000,000 mHz with the start not above the target, and the transition time 1,000–20,000 ms; those are the firmware's own limits, the range within which its fixed-point arithmetic does not overflow. The amplitude is not checked by either side — it is a torque command in per-mille of rated torque.
  - Arming is opt-in: `start` defaults to `none`, so a run configures the drive and excites nothing. `immediately` starts on the next control cycle if the drive is enabled. The procedure disarms before configuring, because the drive starts on the *rising edge* of that parameter and a run armed twice without clearing would silently not start the second time.
- **A BiSS encoder's status bits can be ignored** with the `ignore-biss-status-bits` procedure — and un-ignored, which is the same command the other way. Every BiSS frame carries two bits by which the encoder reports on its own reading; the firmware checks them each cycle, putting a warning in the error report (`BisWnBit`) and **faulting the drive into active short circuit on an error** (`BisErBit`), and on an iC-MU reading the chip's status registers to find out why. Ignoring switches that check off for the chosen encoder — a tool for bringing up and diagnosing an encoder, not for running a machine, since the drive then keeps going on a sensor that is saying its position is unreliable.
  - **There is no restore**: the flag holds until another run ends it or the drive is power-cycled, and nothing on the drive reports it back, so the run's own record is the only account of it. Only the addressed encoder is affected.
  - The encoder must be configured and be a BiSS encoder. When it is not, nothing on the drive answers the command at all, and it fails after about 20 seconds reported as exactly that rather than as a bare timeout.
- **The drive's skipped cycles counter is readable** as the `skipped-cycles-counter` procedure. It reports how many cycles one of the drive's two control loops — `drive-control` (the fast current/torque loop) or `motion-control` (the position/velocity loop above it) — has failed to start on time since it began running. The firmware counts a cycle as skipped when it starts late enough to miss its slot and adds the whole backlog when several are missed at once, so this is missed *cycles*, not missed deadlines. The most harmless procedure of the set: no operation mode, no state, no brake, nothing restored — a pure read, safe on a drive that is enabled and moving.
  - **Read it twice.** The counter is cumulative since the loop started and nothing resets it, so a large but unchanging number is a startup transient while a small one that keeps climbing is a drive still missing cycles now. The two loops are counted separately, and a reading from one says nothing about the other.
  - Cycles skipped while a controller is enabled also raise a `CtrlCyEx` warning in the drive's error report; ones skipped while it is disabled raise nothing, so the counter can climb with no warning anywhere. And this is the *drive's* loop — Motion Master's own skipped cycles are on Server → Game Loop, and the two are independent.
- **Torque constant measurement is now a procedure** (`torque-constant-measurement`), alongside the other motor measurements on a device's Procedures page. It reports how much torque the motor produces per ampere of effective (RMS) current, in mNm/A_rms. The drive has no torque sensor, so it measures the same constant from the other side: it spins the motor up over about ten seconds, holds it at speed, and derives the constant from the voltage the motor generates. The drive is put into diagnostics mode, enabled and its brake released — which this command requires, unlike the winding measurements — and everything is restored afterwards however the run ends.
  - **Measure and store pole pairs, phase resistance and phase inductance first.** Finding the back-EMF means subtracting the winding impedance from the applied voltage, and the drive takes that impedance and the pole pair count from `0x2003:01`, `:03` and `:04` rather than from anything it measures here. Stale values there give a wrong constant with nothing to indicate it; badly wrong ones give a negative result, which is why this measurement is reported signed where its siblings are not.
  - For the same reason it is deliberately **not** part of the `offset-detection` sequence: that sequence reports its measurements without storing them, so a torque constant measured inside it would be measured against whatever the drive was configured with beforehand.
  - The value is reported, not stored. `0x2003:02` is where a torque constant belongs if you want to keep it — but that object holds µNm/A_rms while the command answers in mNm/A_rms, so multiply by 1000 before writing it.

- **Every device page in the Console now has a pinned status bar**, carrying the device's position and name, and — for a CiA402 drive — its state, operation mode, statusword and controlword, with **Quick stop** and **Reset fault** buttons on the right. It stays put as the page scrolls, which answers the two things a long page used to lose: which of a dozen devices you are actually working on once the sidebar has scrolled away, and what the drive is doing while you work a page that has nothing to do with motion. The two commands need the device in OP — a CiA402 state machine only advances while its words are exchanging as process data — so they are disabled with a reason when it is not. The Motion page's own status strip is now this bar, so it reads identically everywhere.

- **`GET /api/devices/{slavePosition}/operation-modes` lists every operation mode a device has**, standard and manufacturer-specific, with what the drive says about each. The standard modes carry the bit of "Supported drive modes" (`0x6502`) that advertises them, decoded into `supported`; the manufacturer modes — the negative half of `0x6060` — are listed for a device whose vendor the server knows, with `supported: null`, because `0x6502` reserves bits 16–31 for the vendor without defining them and a drive therefore has no way to advertise one that a master could read. Null means "the drive does not say", not "no". The raw field and any set manufacturer bits are reported too, undecoded: a SOMANET drive sets bits 16 and 17 and publishes no definition for either.
  - This is what makes a negative mode nameable. A drive in mode `-2` read as **Unknown (-2)** everywhere, because the only table in play was CiA402's; the Console's status bar now shows **Diagnostics (-2)**, and the Motion page's mode dropdown is the drive's own list rather than a hard-coded four — unsupported standard modes shown but not selectable, manufacturer modes in their own group.

### Changed

- **The SOMANET operation-mode table is corrected.** It listed five modes — `-101`, `-103`, `-108`, `-109`, `-110`, the "output" ones — that appear in neither the firmware's own `state_modes.h` nor the enum the ESI publishes on `0x6060`, and it was missing two that appear in both: `-5` Joint torque and `-6` Impedance. `-4` System identification is now marked deprecated, as the firmware marks it. The three standard modes CiA402 defines but this codebase could not name — `vl` (2), `ip` (7) and `cstca` (11) — are named too, so a drive that advertises one is not reported as being in a mode nothing knows.
- **A motor measurement that the drive refused or dropped now says what the drive is doing.** OS errors 251 ("command not allowed") and 252 ("command aborted") both name a *precondition* without naming which one, and the drive re-checks all of them — diagnostics mode, Operation Enabled, no limit switch, the brake — on every control cycle a command runs. So a drive that faults half way through a measurement reports exactly what a drive that was never enabled reports, and the fault appears nowhere. Those two codes now carry the drive's CiA402 state, and its own error report when it is faulted: `torque constant measurement was not performed: command aborted (OS error 252) — the drive is in Fault (drive error report: PuUv)`. Applies to every diagnostics-mode measurement — open phase, motor phase order, pole pair, phase resistance, phase inductance and torque constant. Nothing is added when the drive is still in Operation Enabled, since the state then rules nothing out.

- **A drive whose control service has stopped now says so**, instead of leaving you to work it out. Such a drive looks perfectly healthy on the bus — the EtherCAT state stays OP with no error and no status code, reads answer, and controlword writes land — while nothing steps its state machine. Two places now recognise it: bringing a drive to a CiA402 state reports, on timeout, that the statusword did not change at all while the controlword was accepted, so the control service may have stopped and only a power cycle recovers it; and an OS command whose write the drive refuses reports whether `0x1023:03` still reads "in progress", which means the command channel is occupied by a command that may never complete. Both name the alternative explanation rather than asserting the diagnosis — a drive refusing every transition from where it is (safe torque off, say) looks the same from outside.

### Fixed

- **The winding measurements now say which of them needs converting before it is stored.** Two of the three objects hold a finer unit than the command that measures them reports: `0x2003:03` phase resistance is µΩ against a command that answers in mΩ, and `0x2003:02` torque constant is µNm/A_rms against mNm/A_rms — both a factor of 1000. `0x2003:04` phase inductance is µH on both sides and needs nothing. Only the torque constant said so; the resistance caveat read "0x2003:03 is where a phase resistance belongs if you want to keep it" and would have had you store a value 1000× too small. The units are the firmware's own, from the variables it reads each object into.
- **A fault reset works more than once.** The reset is a *rising* edge of controlword bit 7, and the master left that bit high after any reset that did not end in a state-machine command — one abandoned, one that timed out, one whose fault did not clear. From then on there was no edge left to give: every further reset was a silent no-op, and the drive stayed in Fault while each attempt reported having done something. Bit 7 is now driven low first when it is found high, with a settle wait so the clear and the set do not collapse into a single process-data frame.
- **A fault reset is given time to take effect** before its fault is called unclearable. Bringing a drive to a CiA402 state issued the reset and then, one poll later, concluded from the drive still being in Fault that the cause must still be present — before the reset could possibly have reached the drive and a fresh statusword come back. It reported drives that had recovered as drives that had not, and left bit 7 high, which is what made the reset above unrepeatable. Both were found by deliberately faulting a drive with the new trigger-error procedure.

## [6.0.0-alpha.70] - 2026-08-12

### Added

- **The Console now tells you whether a firmware package fits the device before you install it.** Choose a package on a device's Procedures → Firmware installation page and it says, in one line, whether the package was built for that hardware — naming the descriptor the package carries and the ones the device accepts when it was not. It **warns rather than blocks**: a package can legitimately be renamed, the naming specification allows a descriptor nothing can decode, and the installation procedure still writes whatever it is given. The check reads the device's own `.hardware_description` (and, on an Integro, its `.variant`) over FoE and compares full firmware descriptors as whole strings, which is what makes it right for descriptors outside the numeric convention — and what catches the near-miss a comparison of decoded parts would wave through: the same hardware built for a different encryption key.
  - New endpoints behind it: `GET /api/devices/{slavePosition}/firmware-compatibility?filename=…` for the verdict, plus `GET /api/devices/{slavePosition}/hardware-description` and `GET /api/devices/{slavePosition}/variant` for the two files themselves. A mismatch is a `200` carrying `compatible: false`, not an error status — the client asked a question and got an answer.
  - Both descriptors are accepted, and the difference is reported. A device inside an assembly (an ACTILINK around a SOMANET Node) takes either the assembly's package or the generic one built for the device inside it; the specification says both are compatible and that the assembly's is the one to prefer, since it was customised for the assembled product.
- **A new Tools → Integro Variant page decodes a `.variant` file offline**, and lists every option an Integro can be licensed with. The catalogue is grouped by category, and once a file is loaded the same table marks what that file selected rather than repeating it elsewhere. A production device has one option selected per category, so the page also points out when a file selects more than one — that is how a development unit is set up to be tested in several configurations, and for the fieldbus protocol it is why EtherCAT is the one a firmware descriptor should carry. `POST /api/integro-variant/parse` and `GET /api/integro-variant/options` are the endpoints.
- **Tools → Utilities decodes a `.hardware_description` file**, showing what a SOMANET product says it is — its name, serial number, the components it is built from, the assembly it was packaged into — and the build descriptors that decide which firmware belongs on it. `POST /api/hardware-description/parse`.
- **A device's `.variant` file is now in the Files page's list of well-known files**, read-only: the drive verifies its signature, so a file written from there is one the drive would fall back to passive mode over.
- **Reading `.hardware_description` or `.variant` on the Files page now decodes it under the raw bytes**, so the two files that describe a device say something at a glance. The same decoded views are used by the Tools pages, and the parsing is the server's, so what you see is what a compatibility check reads.
- **`apiErrorMessage()` in `@synapticon/motion-master-client`** turns a thrown request failure into the message the server actually sent. Worth having because the shape is not guessable: the generated client throws its own response object with the parsed body inside it, and Motion Master's body is `{"error": "…"}`, so the message sits two levels down and reading one level yields the string `[object Object]`. That is the generated client's shape, so unwrapping it belongs in the package that owns it rather than in every caller that catches a request.

### Changed

- **`GET /api/firmware-package-name` now uses the naming specification's own terms**, which fixes a real collision rather than renaming for its own sake. `firmwareId` had been carrying the *whole* descriptor (`8500-04-2332`) while the specification uses that name for the hardware product alone (`8500`), and `firmwareVersion` had been the software version (`v5.6.10`) while the specification uses it for the hardware revision inside the descriptor (`04`). Reading a response therefore required knowing which of two vocabularies it was written in. The fields are now `fullFirmwareDescriptor`, `softwareName`, `softwareVersion` for the filename's parts, and `firmwareId`, `firmwareVersion`, `keyId`, `fieldbusProtocol` — plus `buildDescriptor` — for what the descriptor decodes to. The decoded fields are now strings rather than numbers, so `04` keeps its leading zero (as a number it printed back as `4`, and `8500-4` matches no package ever built) and a non-numeric key id such as `A` survives instead of becoming a failed number. The firmware installation procedure's package step reports `fullFirmwareDescriptor` and `softwareVersion` for the same reason.

### Fixed

- **Choosing a firmware package in the Console now always updates the package filename beside it.** It previously filled that field only when it was empty, so picking a second file left the first one's name in place — and the name is not cosmetic: it is what the package is cached as. A package could therefore be cached under the name of a different one, so a later re-install by filename alone would fetch the wrong bytes. It also made the new compatibility check report a verdict about the wrong hardware, which is how the bug was found. The picked file's own name is now always used; editing the field afterwards still works, and the check re-runs against whatever it then says.

## [6.0.0-alpha.69] - 2026-08-11

### Added

- **A cyclic task can read and write device values from inside the real-time loop.** This is the extension point for anyone building on the source rather than driving the HTTP API: add a `CyclicTask`, register it with the game loop, and run machine control on the same 1 ms cycle that exchanges process data. `Device::value<T>()` and `setValue<T>()` are the entire real-time surface — they never block, never allocate and never touch the wire — while `readParameter`/`writeParameter` remain the synchronous calls that do, so which name is safe inside a cycle follows from the naming convention rather than from a threading document. They return `std::optional<T>`, not the `std::expected` used everywhere else, for the plain reason that building an error string allocates. **A task cannot tell a PDO-mapped object from an SDO-polled one**, deliberately: whether a value rides the process image is a commissioning decision, and a control program that had to know would have to be rewritten every time the mapping changed. Every parameter now owns a lock-free cell holding its raw wire bytes, which the real-time loop fills from the process image each cycle, so a read is one atomic load rather than a walk through the published image. A read of a device that is not exchanging returns the **last known value** rather than nothing — silently substituting nothing for a real number is how a loop ends up acting on a fallback it never asked for — and a task that wants to decide differently has the value's freshness and `exchangesProcessData()` to consult.
  - **`libs/example/example_cyclic_task.cc` is the copy-me starter** — a thermal interlock that watches a drive temperature and takes the drive out of operation above a threshold — wired in `main.cc` behind three commented lines: construct it, add it to the game loop, and register the refresh its SDO-only object needs.
  - **Take a `DeviceManager::CycleGuard` at the top of `execute()` and do nothing when it is falsy.** A task resolves its own devices and parameters through `findDevice` and `Device::findParameter`, which are now public and take no lock — that is what makes them callable from the real-time thread — so the lock is what keeps a rescan or a re-map from destroying them mid-cycle. It never blocks and never allocates; falsy simply means the bus is not activated or is being reconfigured, which is a cycle with nothing to do rather than an error. A `Device*` or parameter pointer stays valid until the next scan or reset.
  - **An object that is not in the process image needs `MonitoringManager::keepFresh(position, index, subindex, period)`** to be polled into its cell in the background, so a temperature can be kept current without inventing a WebSocket topic to carry it.
  - **Writing an object that is not mapped as an output does not transmit.** `setValue<T>()` stores the cell, and for anything the cycle does not compose into the outgoing image nothing sends it — use `writeParameter` off the real-time thread for those.
- **Typed object addresses for the whole SOMANET dictionary**, so an index, a subindex and the type the object holds travel together instead of being retyped at every call site: `device.value(somanet::objects::kDriveTemperatureMeasuredTemperature)` in place of a raw index plus a hand-written `int32_t`. Three headers cover the communication area and the standard MDP objects, the CiA 402 profile, and the manufacturer-specific and FSoE ranges; all three are generated from the ESI that ships with the firmware, so the names, types and units are the vendor's own rather than transcribed by hand.

### Fixed

- **The server no longer risks a crash when it is shut down while a request is in flight.** The HTTP loop was closed only after the worker pool had drained, which is the right order but not sufficient on its own: the loop goes on accepting while it drains, so a request arriving in that window started a fresh worker, which then handed its response to a loop whose thread had already exited. The window is sub-millisecond and no crash was observed in the field. Dispatch now closes before the drain, and a request that arrives during shutdown is answered `503 Service Unavailable` rather than accepted and abandoned. A response written from a worker also now goes out as a single send instead of one per header — seven syscalls and seven TLS records where one would do — which is also the path on which a `Connection: close` response actually closes the connection it promised to.
- **An operating-system error message can no longer be reported against the wrong request.** Failures that quote the OS's own reason — a network interface that cannot be opened, a lock file that cannot be created — built that text with a function that returns a pointer into one buffer shared by the whole process. Two requests failing at the same moment could therefore overwrite each other's message, so one of them reported a reason belonging to the other. Because these messages are what a bus or startup failure is diagnosed from, a misattributed one sends the diagnosis in the wrong direction. The reason is now formatted into a message of its own, so concurrent failures cannot interfere.
- **The server no longer risks a crash when the process image is re-mapped while a monitoring is running** — for example taking a device SAFE-OP → PRE-OP → SAFE-OP, or resetting the bus, with a chart open. Re-mapping re-allocates the recorder's storage (records written under the old process-image layout cannot be decoded under a new one), and the thread serving monitorings was reading that storage without waiting for the re-allocation to finish. It could therefore be reading records from memory that had just been released. Nothing was wrong with the recording itself, and no crash was observed in the field; the reads now serialise against a re-map, and a monitoring whose records disappear mid-flush resyncs to the oldest recorded cycle as it already did when the ring simply lapped it.

## [6.0.0-alpha.68] - 2026-08-08

### Fixed

- **A monitoring's CSV export now carries the cycle time**, as a first `t_us` column holding microseconds elapsed since the first sample — matching the chart's x-axis. Without it the file was a list of values with no way to tell when any of them was captured, which is exactly what you need when the question is whether the live view kept up: the stream is lossless, so a view that froze and later caught up exports as an unbroken series, indistinguishable from one that never stalled. Gaps and repeated timestamps are the evidence, and they were being discarded on the way out.

## [6.0.0-alpha.67] - 2026-08-08

### Fixed

- **A device is no longer left unreachable after a firmware installation.** Leaving BOOT restarts the device so its bootloader can hand over to the newly written firmware, and the restart clears the station address every master command is addressed by. Recovering that was keyed on the device's last-known AL state — which, once it stops answering, is simply the state the master last asked it for, so it looked like a device already sitting where it was told to go and the recovery never ran. The install then failed with the device apparently in an unknown state, reachable only by a full bus rescan. The master now checks the address on the wire, so a device that restarted is re-addressed and reaches PRE-OP within a few seconds. Affects 6.0.0-alpha.66.
- **Live monitoring keeps streaming while another device is having firmware installed** — the point of installing firmware one device at a time is that the rest of the bus carries on, and monitoring is most of what "carries on" means. It did not: deciding whether a device is exchanging read its AL status through the driver's control-plane lock, which a file transfer holds for the whole multi-second write, and that check runs once per flush on the single thread serving *every* monitoring. So flashing one device silently stopped the live stream for **all** of them — a chart of an untouched drive froze for the length of the transfer and then jumped, which is precisely the whole-bus interruption single-device installation exists to avoid. No samples were ever lost (the recorder ring is lossless and each monitoring's cursor holds its place), but the stream is now live throughout rather than arriving as one catch-up burst. The AL status is published to a lock-free mirror as each transition and state read happens, so reading it never waits on the bus.
- **Query parameters are percent-decoded again**, so `GET /api/devices/state`, `/api/devices/diagnostics` and `/api/dc-sync` work when a client filters by position. Clients encode query values — the generated TypeScript client passes every one through `encodeURIComponent` — so `positions=1,2` arrives as `positions=1%2C2`. Moving the routes off the event loop replaced uWebSockets' own decoding query lookup with a raw split, which read that back as `1%2C2` and answered `400 'positions' must be a comma-separated list of numbers` to every such request. In the Console this showed up as being unable to change device states, since the state page's own poll was the request failing. Query reads now go through uWebSockets' `getDecodedQueryValue` — the same function the handlers used before — so any encoded value (a filename with a space, a `%`) is read correctly too. Introduced in 6.0.0-alpha.66; no earlier release is affected.

## [6.0.0-alpha.66] - 2026-08-08

### Added

- **Firmware installation**, as `POST /api/devices/{slavePosition}/procedures/firmware-installation`: installs a SOMANET firmware package, and takes the drive from OP back to OP on its own in about half a minute — **without re-initialising the master or rescanning the bus**, so every other device keeps running. The device is taken to BOOT, where the package's application and communication binaries are written over FoE and its SII image into the EEPROM, and is then returned to the state you choose. **It is the first procedure that changes AL state**, which is why it exists at all as a distinct shape — every other procedure holds the bus for its whole run and so cannot transition; this one borrows the device per step and transitions in between. Eight steps, and their failure policy is deliberately not uniform: an unreadable package fails before anything on the bus is touched, the SII and the firmware binaries are fatal, and the package's descriptive extras are **best effort** — a failure to write the ESI or the stack image is recorded and the firmware is installed anyway, because aborting a firmware update over a picture would be the worse outcome. Whatever happens, the device is not left in the bootloader by accident: a failure after entering BOOT still attempts the exit on the way out.
  - **The package is sent as base64 in `packageContent`, or named in `packageFilename` if it is already cached** — and the second is also how to avoid base64 entirely, since the firmware cache *is* `/api/user-cache/firmwares/`: `PUT` the raw bytes there, then start the procedure with only the filename. An installed package is cached under its own name when `cachePackage` is on and the name follows the SOMANET convention, so re-installing costs no upload.
  - **`skipFiles` decides what is not written**, defaulting to the ESI (`SOMANET_CiA_402.xml.zip`) and the stack image (`stack_image.svg.zip`) — descriptive extras nothing on the drive reads, each costing a slow transfer and drive flash. One mechanism covers everything: naming the SII or a firmware binary skips that too. An explicit list replaces the default wholesale, so `[]` means "write everything".
  - **`finalState` decides where the device is left, and PRE-OP (the default) is the confirmation the install worked** — the bootloader hands over to the newly written firmware on that transition, so reaching PRE-OP means the new firmware booted and answered. **No power cycle is needed for the firmware.** Choose BOOT when no application will be present, after erasing one or between two installs: a PRE-OP transition then has nothing to hand over to and the drive answers AL status `0x0014`, "No valid firmware". SAFE-OP and OP climb through PRE-OP and re-map the whole bus on the way. It is an **AL state number** — `1`, `2`, `3`, `4`, `8`, the same encoding `POST /api/devices/state` takes and `alState` reports — rather than a name of its own, so a client holds one vocabulary for a state instead of two. The state the device was in beforehand is **not** restored, because it described a device running the old firmware.
  - Two caveats worth reading before the first run: **if the package writes an SII, that part does need a power cycle** (the ESC reads its EEPROM at reset, unlike the firmware); and **cancelling does not undo anything** — it is noticed between files, so it can leave a device part-flashed, and a transfer already under way finishes regardless.
  - Nothing checks that a package matches the device. A package built for other hardware is written as readily as the right one.
- **A Utilities page under Tools**, and `GET /api/firmware-package-name` behind it: decodes a SOMANET firmware package filename into its five fields and, where the full firmware descriptor is the numeric kind, its product id, version, key id and fieldbus. Useful for checking what a downloaded package is for without opening it, and for confirming a name will be recognised — a package is only cached under a name that decodes. The page is deliberately a home for *several* small device-free helpers rather than one tool, so a one-input-one-answer utility has somewhere to live without earning a sidebar entry of its own. Decoding happens on the server, using the same function firmware installation uses, so what the page reports is what an install will do.
- **Three new procedure parameter types** — `string`, `stringArray` and `file` — so the Console renders a text field, an editable one-per-line list, and a file picker from the descriptor alone, with no per-procedure code. `file` carries a whole file base64-encoded in the request body, since JSON has no binary type.
- **Encoder register communication**, as `POST /api/devices/{slavePosition}/procedures/encoder-register-communication`: reads or writes one register of an encoder through the encoder's own register communication service, which today means a BiSS encoder — the internal encoder of a Circulo, say. **The first procedure that takes parameters of its own**: `registerAddress` (required), `encoder` (1 or 2, the slots configured in `0x2110` and `0x2112`), `write`, and `value`. A read and a write are one procedure because they are one firmware command, and the drive answers both by reporting what the register holds afterwards, so a write confirms itself. **It is also the first procedure that prepares nothing**: this command needs no diagnostics mode, no Operation Enabled and no brake, and it moves nothing — so there is no preparation to undo, its single step is the access itself, and it can be run on a drive that is exchanging process data without disturbing it. Only an active mailbox is needed, so PRE-OP is enough. Two things to know: **a write reconfigures the encoder and nothing checks what a value means** — the register map belongs to the encoder chip rather than to the drive's firmware, and a wrong value can leave an encoder unable to report position, so consult the chip's own documentation first; and the iC-MU soft reset (`0x07` into register `0x75`) restarts the chip, so that one access is acknowledged without a reading. A failed transaction names what can cause it — a BiSS timeout set too short, a clock frequency set too high, a register that does not exist — and a non-BiSS or unconfigured encoder is refused by the drive as "command not allowed".
- **HRD streaming**, as `POST /api/devices/{slavePosition}/procedures/hrd-streaming`: records one signal into the drive's high resolution data files through `data` (required: `encoder-raw` or `system-identification`) and `durationMs` (required). Encoder raw data is the position word an iC-MU encoder reports — the input a narrow-angle encoder calibration works from — and system identification data is the velocity and torque actual values. **One sample is written per millisecond**: the drive's control loop runs faster, up to once every 250 µs, but the recording is decimated to 1 kHz whatever the loop period is, so a recording's length is not the drive's resolution. Two steps, because the drive has two commands: **configure** arms the recording and deletes the previous one's files (seconds of work on its own), then **record** occupies the whole requested duration. Cancelling stops the recording and **discards whatever the drive had buffered but not yet written** — up to about 250 samples, since a normal finish flushes those buffers and an abort does not — so the files hold a short recording rather than none. **The duration limit depends on the data**: the recording has to fit five 8032-byte files, so it is 10000 ms for encoder raw but only 6000 ms for system identification. Two things the procedure cannot do for you: encoder raw data records zeros unless the encoder was put into raw mode first with **iC-MU calibration mode**, and system identification data records an unexcited drive unless a system identification run was started first.
- **An HRD page in the Console**, per device: pick which recording the drive holds, read it back, and plot it. Series are toggled individually and the encoder's `raw` column starts hidden — its 32-bit scale would flatten the two 14-bit tracks plotted beside it. The x axis is the sample number rather than a time, since the recording carries no timestamps and its cadence is the firmware's to decide. The page also reports what was read (samples, bytes, files, and any trailing padding), links to the procedure that makes a recording, and offers the CSV as a download.
- **Reading a recording back**, as `GET /api/devices/{slavePosition}/hrd?data=encoder-raw`: concatenates the drive's HRD files in order and decodes them into samples — `raw`, `masterCount` and `noniusCount` for encoder raw data, `velocityRpm` (converted out of the file's Q15 fixed point into real RPM, exactly — multiply by 32768 to recover the stored integer) and `torquePermil` for system identification. **JSON or CSV, per the `Accept` header** — `text/csv` returns the same numbers in the same column order, a header row then one row per sample, which for ten thousand rows is a file to open rather than JSON to read. Rows are positional with a `columns` array naming their fields once, the way a monitoring topic ships its parameter order once, because a full recording is up to ten thousand rows. Deliberately **not** the last step of the procedure: a recording is worth reading more than once, and a run's snapshot is re-sent whole on every poll and retained until a rescan, which is no place for ten thousand samples. `data` is required and must match what was recorded — nothing on the drive says which signal its files hold, so the wrong selection would reinterpret the same bytes and return plausible nonsense; the procedure's configure step reports the selection it used. The response also carries `trailingBytes`, the padding of the last fixed-size block, so a partial sample at the end is visible as padding rather than silently dropped.
- **Listing the files on a device**, as `GET /api/devices/{slavePosition}/files`: what the drive holds — firmware, the ESI, logs, configuration, any recording — with the size it reports for each. EtherCAT defines no directory service, so this is the SOMANET `fs-getlist` pseudo-file read over FoE and parsed by the server; a device that is not a SOMANET drive is refused rather than probed. The Console's FoE page now uses it instead of parsing the pseudo-file itself, and `parseSomanetFileList` is gone from `@synapticon/motion-master-client` — the listing format is firmware knowledge and now lives in one place.
- **iC-MU calibration mode**, as `POST /api/devices/{slavePosition}/procedures/ic-mu-calibration-mode`: sets how the BiSS service clocks an iC-MU encoder — the chip behind a Circulo's internal encoder — through `mode` (required: `configuration`, `raw` or `standard`) and `encoder` (1 or 2). `standard` is normal operation. `configuration` keeps the encoder clocked but uses only the register-communication bits, so position stops updating and the BiSS CRC error is not raised; that is what makes it possible to change the encoder's configuration registers with **Encoder register communication** without the drive faulting on the malformed frames a reconfiguration produces. `raw` clocks an encoder already configured for raw output and averages that data into `0x2704`. Calibrating an encoder means moving between these modes, so this is one step of a sequence rather than a switch to set once. **It is the first procedure with no restore**: an encoder put into configuration or raw mode stays there until another run puts it back to standard, and one left in configuration mode leaves the drive without a position update. Two firmware behaviours make the order matter: entering configuration mode saves the current position, and entering raw mode counts from that saved position because raw data is relative — so the motor must not move while in configuration mode if raw mode is to follow. Like encoder register communication it prepares nothing and moves nothing, needing only an active mailbox, and a non-Circulo or unconfigured encoder is refused by the drive as "command not allowed".
- **Procedure descriptors now describe their parameters.** Each entry of `GET /api/devices/{slavePosition}/procedures` carries a `parameters` array: name, title, description, type (`integer`, `boolean`, `enum`, `byteArray`), whether it is required, its default, and its bounds, length or choices. That is enough to build a form for any procedure without hard-coding one per name — a client renders whatever the server reports, so a new parameterized procedure needs no client change. The server still validates every request whatever a client sends; the description is what lets a mistake be caught before the request goes out.

- **Store parameters and restore default parameters are procedures**, at `POST /api/devices/{slavePosition}/procedures/store-parameters` and `.../procedures/restore-default-parameters`. They are the first procedures offered on **any** device with a CoE mailbox rather than only on a SOMANET drive: the non-volatile storage objects (`0x1010` and `0x1011`) are generic CANopen, so a third-party slave gets them too. Restore takes a `group` parameter — all, communication, application or manufacturer — and reports which group it restored. Both are command-and-wait walks that take seconds, which is what makes them procedures: the run happens on its own thread, the API stays responsive while the device writes to flash, and the result is retained to be read later. **Cancelling one stops the wait, not the command**: the signature has already been written by then, so the step says so rather than implying the store was undone.

### Changed

- **Store and restore moved off the Parameters page and out of the direct API.** `POST /api/devices/{slavePosition}/store-parameters` and `POST /api/devices/{slavePosition}/restore-default-parameters` are gone, along with the Console's "Non-volatile storage" card; both operations are now run from the device's Procedures page like every other multi-second operation. The old endpoints blocked an HTTP thread for the whole store and reported only at the end, so a browser that navigated away lost the outcome — a procedure keeps it. The `retries` and `interval` query parameters are not carried over: how long a device takes to write flash is a property of the device, not a caller's choice.
- **The Console's Procedures page renders every procedure's parameters generically**, from what the descriptor declares, instead of carrying a form written for the raw OS command. Integer fields accept decimal or `0x` hex — so a register address can be typed the way its documentation writes it — and each field shows its own description, its range, and whether it is required. Run stays disabled until a required field is filled and everything parses.
- **A failed file transfer now says whether retrying could help.** `readFile` and `writeFile` report a structured error carrying the FoE failure kind and whether it is transient, so firmware installation retries a packet desync or a bootloader that was not ready yet, and gives up at once on a missing file or an undersized buffer instead of waiting out five timeouts. The text of a failure is unchanged wherever it is only displayed.
- **Firmware transfers survive a bootloader that reports itself busy.** SOEM 2.0's File-over-EtherCAT write path mishandles the `FOE_BUSY` reply a bootloader sends while it erases or programs flash: the resend is built in a buffer that has already been handed off and then sent to the wrong address entirely, so the transfer stalls until it times out. A second defect in the same branch made a `BUSY` arriving before any data report the whole write as **successful without sending a byte** — the worst possible outcome for a flasher. Both are fixed in Motion Master's SOEM port. Seen on a drive whose application binary wrote fine while the communication binary that followed never completed.
- **A device restarted by a firmware handover now comes back on its own.** Leaving BOOT for PRE-OP makes a SOMANET bootloader hand over to the newly written application by restarting the device — and the restart clears everything the master had programmed into the slave, including its **station address**. Every read and write the master makes is addressed by that value, so the device silently vanished: state reads returned the last cached value, every write landed nowhere, and the transition timed out reporting a device apparently sitting in INIT with no error. The master now notices a slave that has stopped answering at its configured address, re-assigns it by wire position (which needs no configuration), and reprograms its mailbox sync managers. **One device recovers by itself, with no bus-wide re-initialisation and no rescan** — where the previous generation could only reach OP again by re-initialising the whole master.
- **One slow request no longer freezes the whole API.** Every HTTP handler now runs on a worker thread instead of the event loop, so a request waiting on the bus cannot stall the requests behind it. Before this, a firmware transfer holding the control-plane lock for twelve seconds made *every* endpoint unresponsive for its duration — including `/api/version`, which touches no hardware at all. It affected object-dictionary enumeration, certificate refresh and any slow SDO the same way.
- **A failed state transition reports the AL status code even when it is zero**, because zero is the answer rather than the absence of one: a slave that refuses a state says why, so no code means it never saw the request.
- **A failed file transfer no longer claims to know which failure it was.** SOEM returns the same value for "the slave sent an FoE error" and "the slave never answered", so the message now names both instead of asserting the first.
- **A stale mailbox no longer needs a power cycle to clear.** A file transfer that timed out — most often the first request after a device enters BOOT — used to leave the slave's mailbox out of step, after which every subsequent transfer failed, and the state survived a Motion Master restart. Every file operation now discards a stale reply first, which costs one register read and makes the condition self-healing for every caller rather than only the one that provoked it.

### Fixed

- **Procedure progress no longer freezes while a firmware installation is writing.** The Console's Procedures page reported the step that was running when the first binary started moving and then stopped updating for the rest of the install — the operation people most need to watch was the one that showed the least. The progress poll asked each procedure whether it applied to the device, one of those checks read the slave's mailbox-capability bits, and reading them took the driver's control-plane lock: the same lock the file transfer holds for its whole duration. So the poll queued behind the transfer it was reporting on, and a request that should take five milliseconds took eleven and a half seconds. Those capability bits are immutable EEPROM data, so they are now read once when the device is discovered and the poll touches no lock at all. This was a second, independent cause of the same symptom as the worker-thread change above, and it was the one that kept the page stale after that change landed.
- Procedures are listed in **name order** rather than in the order the server's catalogue happens to be written in, so a procedure keeps its place in the Console's sidebar instead of moving when an unrelated one is added.
- The Console keeps polling a running procedure **while its window is in the background**, so watching a server log in a terminal no longer leaves the page frozen mid-install.
- A single slow reply to the Console's health probe no longer pauses every query in the app. The probe drives React Query's online switch, which halts all polling when it flips, so it now takes two consecutive failures to declare the server unreachable and one success to come back — and the probe itself has a timeout, so a request that never settles can no longer kill the health loop permanently.

## [6.0.0-alpha.65] - 2026-08-04

Nothing changed in the server, the web apps or the client library. This release exists so that the Raspberry Pi appliance image can install a current build instead of one pinned several releases back — the work behind it is in the image build under `rt/` and its documentation, neither of which ships inside a release artifact.

## [6.0.0-alpha.64] - 2026-08-03

### Added

- **Procedures: one uniform way to run the operations a device can carry out.** `POST /api/devices/{slavePosition}/procedures/{procedureName}` starts a run and returns immediately, `GET` on the same path reports how it is going, and `DELETE` cancels it. Every procedure has that same shape regardless of how long it takes — one that finishes before your first read simply reports as succeeded — so a client drives all of them with one loop instead of a per-operation dialect. A run happens on its own thread, so the API stays responsive, monitoring keeps streaming and the drive keeps cycling while it works; only one procedure runs on a device at a time, and a second start is refused rather than queued.
- **Progress is read by polling, and polling cannot miss a result.** Each `GET` returns the whole run — every step with its status and whatever it measured — rather than a stream of events, so a step that starts and finishes between two polls is still reported as succeeded, with its value. There is no WebSocket involved. The result is kept after the run ends, so closing a page and coming back shows how the last run went, with the times it started and finished so a ten-minute-old measurement cannot be mistaken for a current one. A procedure that has never run reports the same shape, idle, so there is no empty state to handle separately.
- **`GET /api/devices/{slavePosition}/procedures` lists what a device can do**, each entry carrying what a client needs to present it — title, description, the caveats that apply, whether running it can move the shaft, whether the drive must be enabled first, and the steps it reports against — together with the state of its current or last run. One request renders a whole per-device view, and the list is per device: a procedure is offered only where it applies, so a third-party slave reports an empty list rather than controls that could only ever fail.
- **Open phase detection, the first purpose-built procedure**: `POST /api/devices/{slavePosition}/procedures/open-phase-detection` checks every motor terminal and FET leg for an open circuit and names the offending one — "open terminal B — terminal B of the drive is not connected" — rather than handing back a raw code. It takes no parameters and prepares the drive itself, in three visible steps: put the drive in diagnostics mode and walk it to Operation Enabled, run the check, then restore the operation mode exactly as it was found and return the drive to Switch On Disabled. The restore runs whether the run succeeds, fails or is cancelled, because a procedure that leaves a drive in diagnostics mode has left the machine worse than it found it. **The brake is left exactly as found**: this command does not require it released, so an engaged brake simply keeps the shaft still while the check runs — but a shaft that nothing holds can turn. A detected open phase is reported as a **failed** run: the check completed and found a fault, which is a result to act on. It appears on the Console's Procedures page automatically, with no Console change, because the page renders whatever the server's catalogue reports.
- **Pole pair detection**, as `POST /api/devices/{slavePosition}/procedures/pole-pair-detection`: counts the connected motor's pole pairs and reports the number. Run after open phase detection when commissioning an absolute-encoder axis, and before motor phase order detection and commutation offset measurement. It takes no parameters and prepares the drive itself in four visible steps — diagnostics mode and Operation Enabled, brake released, detect, then everything restored as found, on every path out including a cancellation. **This one does turn the rotor, and it does release the brake** — both because the command requires it, unlike the other measurements — so the shaft must be free, whatever it drives must be safe to move, and any load a brake was holding needs supporting first. Releasing a pin brake turns the motor by design. The count is reported, not stored. A drive that cannot raise the motor phase currents far enough reports the run as failed, which a limited DC-link voltage or a high motor phase impedance can both cause.
- **Motor phase order detection**, as `POST /api/devices/{slavePosition}/procedures/motor-phase-order-detection`: works out whether the motor's phases are wired normally or inverted — whether the sensor angle and the rotor angle move in the same direction — and reports `normal` or `inverted`. **Unlike the other detections, a successful run reconfigures the drive**: the firmware writes the detected order into `0x2003:05` itself, which is the point of running it. Commutation offset measurement requires that this has been done, so it is the step immediately before it, and it has to be repeated after every power-on on an axis with an incremental encoder. Four visible steps — diagnostics mode and Operation Enabled, brake released, detect, then the mode and the brake restored as found on every path out including a cancellation. The restore deliberately does **not** put the phase order back: the new value is the result, not a side effect. **This command turns the rotor and releases the brake**, both because it requires that, so the shaft must be free, whatever it drives must be safe to move, and any load a brake was holding needs supporting first.
- **Offset detection: the whole commissioning sequence as one procedure**, at `POST /api/devices/{slavePosition}/procedures/offset-detection`. It runs every measurement a motor needs, in the order they depend on each other, in **one prepared session**: open phase detection, phase resistance, phase inductance, pole pair detection, motor phase order detection, and commutation offset measurement. Each step reports its own result, so a run that stops half way still shows everything it established, and one snapshot carries the whole commissioning outcome instead of six separate runs to collect. Running it as one procedure is what makes the order impossible to get wrong — open phase detection before the measurements that assume connected phases, motor phase order before the offset that is meaningless without it. The drive is put into diagnostics mode and enabled once, and **the brake is released once and as late as the sequence allows** — the first three measurements do not need it, so the load stays held until pole pair detection needs it free; it is then put where the offset method requires and restored to what it was on the way out. A failing step stops the run rather than being skipped, since every step depends on the ones before it, and an open phase stops it immediately. The drive is also checked before each step, so one that faults or is quick-stopped part-way through stops the run naming what the drive is actually doing — and quoting the drive's own description of the fault — instead of reporting the "command not allowed" refusal every later command would have answered with, which names a precondition and would have pointed at the operation mode or the brake instead. **It turns the rotor** through several separate motions, so the shaft must be free and its load safe to move. The measured resistance, inductance and pole pair count are reported but not written to the drive; the phase order and the offset the firmware stores itself.
- **Commutation offset detection**, as `POST /api/devices/{slavePosition}/procedures/commutation-offset-detection`: detects the motor phase order and then measures the commutation angle offset, storing both in the drive (`0x2003:05`, and `0x2001` marked valid in `0x2009:01`). This is what commissions an axis, and the two commands are **one unit rather than two you sequence yourself** — an offset measured against an unknown phase order is wrong, and the drive does not check that the phase order was established. It is also exactly the sequence an axis with an incremental encoder repeats after every power-on; on a new absolute-encoder axis, run open phase detection and pole pair detection first. **How the offset is measured is configured on the drive, not chosen here**: the method in `0x2009:03` decides whether that step turns the rotor and which way the brake goes, so the procedure reads it first and reports the method with the result. A method that cannot be read or is outside 0-2 fails the run before the drive is touched at all, rather than guessing at the brake. **It turns the rotor whatever the method is set to** — the stationary method (2) does not, but phase order detection always does — and **the brake is released** for that step, which requires it unconditionally, so support any load first even under the stationary method; the brake is engaged again before a stationary measurement, which cannot hold the load itself. Method 1 additionally needs the gains in `0x2009:04-06` tuned. The drive is checked before each of the two commands, so one that faults between them stops the run — reporting what the drive is doing and its own description of the fault — rather than measuring an offset on a faulted drive and reporting it as good. The restore puts the brake and the operation mode back but deliberately not the phase order or the offset — those are the result, not side effects.
- **Phase resistance and phase inductance measurement**, as `POST /api/devices/{slavePosition}/procedures/phase-resistance-measurement` and `.../phase-inductance-measurement`. Each takes no parameters, prepares the drive itself — diagnostics mode, Operation Enabled — measures, and restores the drive exactly as it was found, whether the run succeeds, fails or is cancelled. The result is reported in the unit the drive reports it in, `milliohms` and `microhenries` respectively, rather than scaled to something rounder. Both are measured at the drive's own terminals, so each reading is the winding plus whatever is in series with it — cabling and connectors included. **The value is reported, not stored**: neither command changes anything in the drive's configuration, so putting the number somewhere is your decision. **Neither releases the brake** — these two commands do not require it released, so nothing that a brake was holding is let go, and a shaft steadied by an engaged brake is the better state to measure in; a shaft that nothing holds can still turn. A drive that cannot raise the motor phase currents far enough reports the run as failed rather than handing back a low reading. Both appear on the Console's Procedures page automatically, with no Console change.
- **Brake control on a SOMANET drive**: `GET /api/devices/{slavePosition}/brake` reports the brake — its state, release strategy, pull time and pull/hold voltages (object 0x2004) — and `POST .../brake/release` and `POST .../brake/engage` command it, each answering with the state read back. Release waits the drive's pull time plus an adjustable `settle`, because the firmware blocks motion, and motion-related OS commands, until that window closes; engage waits only the settle, since a brake is spring-engaged and engaging it is the removal of voltage. Three things the response tells you that are easy to get wrong otherwise: a brake whose release strategy is "manual output voltage" is not driven by the firmware at all, so the commands do nothing and `softwareControllable` says so rather than reporting a failure; releasing a **pin brake** turns the motor, since its release raises current progressively to lift the load off the pin, which `releaseMovesShaft` flags; and the release only truly happens while the drive is in OP ENABLED — elsewhere the write just energises the brake output. Note that nothing re-engages a released brake for you.
- **A Procedures page per device in the Console.** Pick a procedure from the list on the left and its detail opens on the right: what it does, the caveats that apply, whether it can move the shaft or needs the drive enabled, and a Run button. While it runs, the steps fill in with elapsed time beside the button; when it ends, the result stays. The selected procedure is in the URL, so a specific one can be linked to. The page is built entirely from what the server reports, so procedures appear as they are added without a Console release. Each detail also shows the three requests behind it and the unformatted response body — this console doubles as the reference for anyone building a purpose-built UI on the same endpoints.
- **The first procedure is `os-command`, the direct route to a SOMANET drive's whole OS command set** (CANopen 0x1023 / 0x1024). Supply the eight request bytes — byte 0 the command ID, bytes 1-7 its parameters — and it reports the drive's terminal status, its reply payload and any OS error code, named where the code is a general one. Any command the firmware implements can be run this way. Commands that later get a procedure of their own will name and validate their parameters and decode their result; going straight to a command stays a first-class way to work either way. The bytes are passed through unchecked, so an unintended command ID or parameter reaches the drive as written. Cancelling tells the drive to abort the command it is running rather than waiting it out, so a run stops when you ask.

## [6.0.0-alpha.63] - 2026-08-02

### Added

- **EtherCAT Slave Information (ESI) files can now be parsed offline**, via the new `POST /api/esi/parse` endpoint — the ESI counterpart of the existing SII tool, and usable with no hardware connected. Upload a vendor's ESI XML and get back every device it describes, each with its **complete flat object dictionary**: one row per index/subindex with its display name, data type, bit size, default, minimum, maximum, engineering unit, every access and mapping flag, its description, and its enum option labels. Most of that metadata exists nowhere else — a drive's CoE object dictionary can be enumerated over the bus, but the service returns no descriptions, no enum labels, no units and no bounds.
- The flat dictionary is **assembled the way the device actually presents it**: a SOMANET drive keeps its communication objects in the device description and every CiA402 object (0x6040, 0x6060, 0x607A, …) in a plugged-in module, so the entries are merged across both and each one records which dictionary it came from. Where a slot offers mutually exclusive module variants — the Circulo SMM's four FSoE options — all of them are merged and the overlaps reported, since which one is fitted cannot be known offline; pass `?modules=` to model one configuration exactly.
- A malformed or unusual ESI reports what it found rather than refusing the file: a value whose length disagrees with its declared type, an object referencing a type the dictionary never declares, or an overlap between two modules all come back as warnings alongside the entries that parsed fine.
- **A new ESI page under Tools in the Console.** Load a vendor's `.xml` and read each device's assembled object dictionary as a filterable table — address, name, type, width, access, category, PDO mappability, default, minimum, maximum, unit and which dictionary each entry came from. Click a row for its description, enum option labels and raw vendor properties. The **Modules** table lists what the file declares, which devices can take each one, and a tick-box to narrow the merge — leave them all clear and every module is merged, which is the right default when there is no bus to ask.
- **A user cache: files you upload to Motion Master now stay on the machine it runs on**, through the new `/api/user-cache` endpoints and a **User Cache** page under Storage in the Console. Upload a file to any path you like, list what is stored, download it back, and delete it; sub-directories are created and pruned implicitly, so `captures/2026-08/run-1.bin` just works. Uploading does not by itself make Motion Master do anything with a file — nothing is validated or acted on at upload time, and you choose the paths. Features that need a file on the server can then read it from there rather than each growing an upload page of its own; Motion Master's own object-dictionary caches (`parameters/`) and recorder dumps (`dumps/`) already live under the same root, so they are listed here too. The store lives in the platform's standard per-user cache directory (`~/.cache/motion-master` on Linux, `%LOCALAPPDATA%\motion-master` on Windows, `~/Library/Caches/motion-master` on macOS), overridable with the new `userCache.directory` setting, and the page shows the exact location. Motion Master's own parameter caches live under the same root, so they are listed here too.
- An object's description is carried **once, on subindex 0**, rather than repeated onto every one of its subindices — a RECORD member still has its own, an ARRAY element has none. That alone took a four-device file from 18 MB of JSON down to 3 MB, which is why every device's dictionary now arrives in a single request.

### Changed

- **The parameter-cache endpoints moved from `/api/parameter-caches` to `/api/parameter-cache`** (`listParameterCaches` is now `listParameterCacheEntries` in the TypeScript client), and the Console page is now titled **Parameter Cache**. The plural was the odd one out: the class, the config block and the page all name a single store. Plural collection paths stay plural where the resources really are separate entities — `/api/devices`, `/api/monitorings` — while a *store* you address a key into is singular, matching `/api/user-cache/{path}`.
- **Recorder dumps are now kept in the cache directory instead of the OS temp directory**, in a `dumps/` folder under the user-cache root — so `POST /api/process-data/dump` produces a file you can list, download and delete from the Console's **Storage → User Cache** page, rather than one you could only reach by logging into the machine running Motion Master. Temp was the wrong home for two reasons: the platform reaps it on a timer (`systemd-tmpfiles` clears `/tmp` after days), silently deleting dumps someone meant to keep, and nothing outside that machine could ever see them. Setting `userCache.directory` moves the dumps with it; setting `recorder.dumpDir` explicitly still puts them wherever you point it, outside the API's reach. Note that dumps are large and nothing deletes them for you — that is now a job the UI can actually do.
- **The Recorder page lists the dumps saved on the server and opens them straight into the chart.** Take a dump, then plot it with one click: the file is decoded from the server's copy, so it never has to be downloaded to your computer and re-opened, and it works from a browser with no filesystem access to the machine running Motion Master — the appliance case. The list shows size and time, newest first, and can delete a dump in place. The page's explainer also had the ring's depth wrong: it holds a fixed number of **cycles** (300,000 by default), not a fixed 300 seconds, so the window it covers moves with the loop period — about 5 minutes at a 1 ms cycle, but 20 minutes at the 4 ms Windows default.
- **The Console has a new Storage group**, holding Parameter Cache and User Cache. Both are files Motion Master keeps on the machine it runs on, in the same directory, and they were previously split between Data (otherwise live streams off the bus) and Tools (otherwise offline decoders). Data now holds only live bus data and Tools only the ESI/SII decoders.

## [6.0.0-alpha.62] - 2026-08-01

### Added

- **The real-time thread can now be pinned to a dedicated CPU core**, via the new `gameLoop.cpuAffinity` setting (Linux only; `-1`, unpinned, is the default and nothing changes for an ordinary install). Point it at a core the kernel booted with `isolcpus` and the cycle gets that core to itself. This is what makes core isolation worth doing: `isolcpus` removes a core from the scheduler entirely, so nothing runs there unless a thread asks for it by name — until now an isolated core simply sat idle. Only the real-time thread moves; the HTTP, WebSocket and monitoring threads stay on the remaining cores, which is the difference between this and pinning the whole process with `taskset` or systemd's `CPUAffinity=` (both of which crowd every thread onto the isolated core, and stop `nohz_full` from taking effect). `GET /api/game-loop` reports `cpuAffinity` and `cpuPinned` alongside the existing real-time flags, and the Console's **Game Loop** page shows them.
- `hil/jitter_bench` takes a matching `--cpu <n>`, so a latency measurement can be made under the same pinning the server will run with.
- **Ansible provisioning for real-time Linux hosts**, under `rt/`: a throwaway Debian 14 QEMU virtual machine to develop against, and roles that take a stock Debian install to a configured real-time host — PREEMPT_RT kernel, isolated cores, `rtprio`/`memlock` limits, interrupt affinity, and Motion Master itself as a systemd service. One playbook covers both an x86 industrial PC and a Raspberry Pi 5. See `rt/README.md`.

### Changed

- The Console now explains Chrome's **local network access** prompt, which appears on the first connection to a server on your network and must be allowed. It is unrelated to the certificate — since Chrome 142 a page served from a public address must ask before reaching a private one — and denying it makes requests fail silently, looking exactly like a server that is not running. The unreachable-endpoint message now names it as a possible cause.

## [6.0.0-alpha.61] - 2026-07-31

### Added

- **Motion Master can now be run on one machine and driven from the browser of another** — a Raspberry Pi or industrial PC wired to the drives, with the Console open on a laptop across the network. Set `server.bindAddress` to `0.0.0.0` in the config file (it defaults to `127.0.0.1`, so nothing changes for an ordinary desktop install), then enter that machine's IP address in the Console's **Connection** page. Because no certificate can be issued for a bare IP address, the page offers the equivalent hostname that the bundled certificate *does* cover, behind a **Use hostname** button — take it and the connection is ordinary trusted HTTPS with nothing to install, at the cost of one hosts-file line on the client (which the page spells out, with a button to copy it, and which `add-host.sh` / `add-host.ps1` in the repository will write for you); or keep the plain IP address and grant the browser a certificate exception instead. See `docs/LAN_DEPLOYMENT.md`. **Motion Master has no authentication — anything that can reach these ports can command motion — so only bind off loopback on a network you trust.**
- The **Connection** page now lists the names the served certificate is valid for, and `GET /api/cert` reports them as `dnsNames`. This is what a browser actually checks the host against, so it answers directly whether the address you are connecting to is covered.
- Running on a remote machine involves two manual steps, both documented in `docs/LAN_DEPLOYMENT.md`: one hosts-file line per client machine, and keeping `cert.pem`/`key.pem` current on the server — automatic wherever it has internet access, a periodic copy where it does not. There is no alternative to that copy for an air-gapped machine: no certificate authority, public or private, can issue a certificate valid for more than about two years.

### Changed

- The bundled TLS certificate now covers `*.ip.motion-master.synapticon.com` in addition to `local.motion-master.synapticon.com`, and the monthly renewal issues both names as one certificate. Existing localhost installs are unaffected — same file, same name, same automatic refresh.

## [6.0.0-alpha.60] - 2026-07-28

### Added

- Every release now ships **Linux aarch64 (arm64)** packages alongside the existing x86-64 ones: `motion-master-<version>-linux-arm64.tar.gz`, `-arm64.deb`, and `-aarch64.rpm`. They are built on Debian 13 (trixie) and need glibc 2.38 or newer — the same requirement as the x86-64 binaries — so they install and run on Debian 13 and Raspberry Pi OS trixie. Debian 12 (bookworm, glibc 2.36) still needs a source build.

## [6.0.0-alpha.58] - 2026-07-21

### Fixed

- Live process-data monitoring no longer fails when a mailbox-less slave (e.g. Beckhoff EL2008) is on the bus. Its PDO objects lacked a data type (there is no CoE object dictionary to supply one), which made the Process Data page's monitoring request fail with `400 Bad Request` and silently blank the live values for **every** device on that page. Such a slave's objects now take their data type from the SII EEPROM, so monitoring resolves them and streams values for the whole bus again.

### Added

- Parameters that were read from a slave's SII EEPROM rather than its CoE object dictionary (the case for mailbox-less couplers / I/O terminals) are now flagged with an `origin` of `sii`, shown as an **SII** badge on the Parameters page. These objects have no live SDO access — their value comes only from the process image.

## [6.0.0-alpha.57] - 2026-07-21

### Added

- Simple EtherCAT slaves that have no CoE mailbox now work — EtherCAT couplers (e.g. Beckhoff EK1100) and I/O terminals (e.g. Beckhoff EL2008). When a device has no object dictionary to query over CoE, its PDO mapping is read from the SII/EEPROM instead, so a mailbox-less digital-output terminal's channels now appear on the Process Image and Process Data pages and can be driven by writing their RxPDO outputs. A coupler with no process data of its own contributes nothing, as expected.

## [6.0.0-alpha.56] - 2026-07-21

### Added

- Failed device transactions now show their wire time too: a Read/Write SDO or FoE read/write that fails displays the server-measured device wire time next to the browser round-trip, exactly as a successful one does. So a slow failure — e.g. a CoE read that waits out a ~700 ms mailbox timeout — is now visible as `SDO 700 ms · round-trip …` rather than an error with no timing.
- The Console now shows the device-wire-time-vs-browser-round-trip readout on every page that performs a fieldbus operation, not just SDO/FoE: ESC Registers (read/write), SII/EEPROM read, Diagnostics, DC Sync, the process-data Watchdog (write), PDO Mapping (read/write), and the Object Dictionary enumerate / read-all-values actions on the Parameters page. Each reads the `X-Wire-Us` response header and displays e.g. `Diagnostics 1.8 ms · round-trip 12 ms`, with tooltips explaining the split.

### Changed

- The `X-Wire-Us` server-measured timing header is now sent by **every** endpoint that performs a fieldbus operation, not just SDO/FoE — reading the object dictionary (`parameters/init`, `parameters/read`, single `parameters/:index/:subindex` read/write), ESC registers, the SII/EEPROM, ESC diagnostics, DC-sync status, the process-data watchdog, the PDO mapping (read/write), and the CiA402 snapshot. It is emitted on both the success and the failure response. Its meaning is broadened accordingly: for a single-transaction endpoint it is the pure wire round-trip; for a multi-transaction one (e.g. object-dictionary enumeration, which is hundreds of reads over several seconds) it is the total on-device time of the operation.

### Fixed

- A CoE SDO read or write that the device never answers (a mailbox-receive timeout) now reports `… failed (no response — mailbox timeout)` instead of a bare `… failed`. This distinguishes "the device didn't respond at all" from "the device refused the request" (which still shows the specific SDO abort code, e.g. `SDO abort 0x08000000: General error`) — so, for example, reading an undefined object subindex no longer looks like an unexplained failure.

## [6.0.0-alpha.55] - 2026-07-20

### Fixed

- The Console no longer crashes to a blank screen when a previously saved connection endpoint has an invalid port (e.g. a mistyped `622811`). The monitoring WebSocket now fails to open gracefully instead of throwing, and the Connection page rejects an out-of-range port (must be 1–65535) before it can be applied — so a bad value can neither be entered nor brick the app on the next load. To recover an already-broken tab, click **Load defaults** on the Connection page (now reachable again) or clear the site's storage.

## [6.0.0-alpha.54] - 2026-07-20

### Added

- Console FoE page: reading or writing a file now shows how long the transfer took — the server-measured FoE wire time next to the browser round-trip (e.g. `FoE 5.4 ms · round-trip 37 ms`), each with a tooltip — matching the Read/Write SDO readout on the Parameters page.

### Changed

- The server-measured device wire time is now reported through a common `X-Wire-Us` response header (microseconds) on the CoE SDO **and** FoE read/write endpoints, so it works uniformly whether the response body is JSON or a raw file. The previous `wireUs` body field on the SDO read/write responses has been removed (use the header instead).

### Fixed

- Console Parameters page: clicking **Read SDO** or **Write SDO** is now instant, and its round-trip figure is accurate. The click previously re-rendered the entire parameter list, which blocked the browser and inflated the reported round-trip (~60 ms) far above the true wire time (~10 ms); the SDO tools are now isolated so a click re-renders only them.

## [6.0.0-alpha.53] - 2026-07-19

### Added

- Console Parameters page: the **Read SDO** and **Write SDO** tools now show how long each operation took — the server-measured SDO wire transaction next to the browser round-trip (e.g. `SDO 5.0 ms · round-trip 45 ms`), each with a tooltip explaining what it means. This makes clear that the SDO itself is fast and the larger figure is cross-origin/transport overhead, not device time. Backed by a new `wireUs` field on the CoE SDO read/write API responses.

### Changed

- Repeated writes from the web apps are faster: the CORS preflight (`OPTIONS /api/*`) now sends `Access-Control-Max-Age`, so the browser caches it and skips the extra preflight round-trip before each mutating request.

### Fixed

- Console Game Loop page: the cycle-period input is no longer cramped and now matches the height of its Apply button.

## [6.0.0-alpha.52] - 2026-07-19

### Fixed

- Console Connection page: editing the Host or Port fields no longer loses focus after a single character or throws a "Failed to construct 'WebSocket'" error from half-typed values. The endpoint is now edited locally and applied all at once with an **Apply** button (or Enter), so the API client and monitoring WebSocket are rebuilt only when you commit a change — not on every keystroke.

## [6.0.0-alpha.51] - 2026-07-19

### Added

- New per-drive **Motion** page in the Console for any device that implements the CiA402 drive profile. From it you can step the device-control state machine (Enable walks every transition up to Operation Enabled, clearing a fault first if needed; Disable, Quick stop, Reset fault), select the operation mode (0x6060), command the cyclic setpoint for the active mode (target position, velocity, or torque), and watch target vs. actual stream live on a chart. The page appears in the sidebar only for CiA402 drives currently in the operational (OP) state, since a motion command has no effect otherwise. Backed by new HTTP endpoints under `/api/devices/{slavePosition}/cia402` (status, mode, command, target), and a new `isCia402` flag on the device listing so clients can gate the CiA402-only UI.

## [6.0.0-alpha.50] - 2026-07-18

### Changed

- Hardened the EtherCAT master's working-counter checks on per-slave register operations: process-image mapping now applies the exact success criterion for single-slave register access and logs a diagnostic when a device's FMMU reset does not take effect, instead of discarding that result silently.

## [6.0.0-alpha.49] - 2026-07-17

### Added

- Motion Master now auto-loads a `motion-master.jsonc` placed next to the executable — no `--config` needed (an explicit `--config` still overrides it). The Windows release ships such a file preset to a 4 ms real-time cycle period, which stock Windows timers can sustain reliably; Linux and macOS keep the 1 ms default and ship only the annotated `motion-master.example.jsonc`.

## [6.0.0-alpha.48] - 2026-07-17

### Changed

- Motion Master now refuses to start a second instance on the same machine, exiting with a clear error instead of silently running two masters that would fight over the EtherCAT NIC and share the API/WebSocket ports. A port already held by any other process now fails fast at startup rather than being silently shared.

## [6.0.0-alpha.47] - 2026-07-17

### Added

- `GET /api/swagger.yml` serves the OpenAPI spec directly from the running server, and a spec-driven Python reference client (with runnable examples) ships alongside it.
- Console: FoE read results can now be viewed as JSON.

### Fixed

- Disabled TLS 1.3 session tickets to stop intermittent WebSocket-upgrade hangs.

## [6.0.0-alpha.46] - 2026-07-16

### Changed

- `GET /api/adapters` now returns each network adapter as `{ macLinux, macWindows, name }` instead of `{ mac, name }`, exposing both platform MAC-address forms.
- Unified the logo and wordmark across the landing page and the console sidebar.
- The process-data write callout now uses the warning colour to flag its effect.

### Fixed

- SII page: FMMU defaults now decode correctly — one entry per FMMU, each labelled with its role (Outputs, Inputs, SyncM status) — instead of showing garbled 16-bit values and the wrong count. The General category's Physical Port and Physical Memory Address now show the correct values.
- Network-adapter matching now rejects MAC addresses that mix `:` and `-` separators.

## [6.0.0-alpha.45] - 2026-07-16

### Added

- Meta catalogues for SDO abort codes and mailbox error codes; abort/mailbox codes are decoded into human-readable error text.
- CSV export and per-action tooltips on the Monitorings page.
- FoE read/write transfer time is shown after a transfer.
- ETG.1020 `WSTRING` (0x0268) object data type in the object-data-type catalogue.

### Fixed

- Corrected and completed the ESC / FoE / AL status meta catalogues.

### Changed

- Consistent page/callout spacing and content top padding; help cursor on Game Loop metric labels.

## [6.0.0-alpha.44] - 2026-07-15

### Changed

- Uniform collapsible sidebar groups.

## [6.0.0-alpha.43] - 2026-07-15

### Changed

- Sidebar branding polish — wordmark matched to the landing page, wider sidebar, teal dictionary/mailbox glyphs, high-visibility orange slave-position badge, gradient logo header.

## [6.0.0-alpha.42] - 2026-07-15

### Changed

- The hosted web apps now deploy only on release tags while the docs site keeps deploying continuously, so the hosted app always matches a released binary.

### Fixed

- Fixed asset paths so the apps load correctly when served under `/apps/<name>/`.

## [6.0.0-alpha.41] - 2026-07-15

### Fixed

- Fixed the macOS and Windows builds.

### Changed

- Softened the sidebar logo status halo.

## [6.0.0-alpha.40] - 2026-07-15

### Added

- Extended the AL status code table beyond ETG.1000.6 V1.0.4.

### Changed

- Sidebar branding — logo, centered header, connection-status halo; routes grouped under their sidebar section and pages named after their routes.
- Corrected object data type names and added missing types per ETG.1020 v1.6.0.

### Fixed

- The Control page now lives at `/control` instead of `/fieldbus`.

## [6.0.0-alpha.39] - 2026-07-14

### Fixed

- Non-shifting game-loop skip status; the skip tile only shows against a live rate.

## [6.0.0-alpha.38] - 2026-07-14

### Added

- Runtime cycle-period control (`PUT /api/game-loop`) — retime the live real-time loop without a restart.

### Changed

- The process-data recorder is now period-independent — it stores a fixed number of cycles regardless of the loop period.

## [6.0.0-alpha.37] - 2026-07-14

### Fixed

- Corrected the cyclic-timer deadline on macOS.

## [6.0.0-alpha.36] - 2026-07-14

### Added

- `GET /api/game-loop` real-time health endpoint (executed/skipped cycles, task-time stats) and a Game Loop page in the Console with a teaching panel.
- Skip-to-grid overrun policy for the real-time loop — a stalled cycle fast-forwards to the next grid point instead of replaying stale frames.
- Accept the ESI `#x` hex prefix wherever a hex-or-decimal value is entered.

### Changed

- Sidebar bus/data links are gated behind a scanned bus; API-dependent links are hidden and queries pause while the API is offline; the Connection page shows a purposeful offline state.

### Fixed

- Grant the capability needed to pin real-time memory when installed from a package.
- More robust certificate date parsing and TLS chain handling.
- Correct process-data handling on TI PRU-ICSS ESCs.

### Removed

- The reserved `"pdos"` monitoring topic — create the monitoring you need; there is no built-in whole-image stream.

## [6.0.0-alpha.35] - 2026-07-08

### Added

- The TLS certificate now refreshes at startup when it is expiring soon (not only after it lapses), so fresh and containerized installs self-heal to a real certificate on first run.

### Fixed

- The Console no longer caches API responses in its service worker.

## [6.0.0-alpha.34] - 2026-07-07

### Added

- Faster bulk parameter reads via CoE Complete Access (one transfer per multi-subindex object); advertised CoE/FoE/EoE/SoE mailbox capabilities surfaced and shown on the Configuration and SII pages with device identity.

### Fixed

- Fixed process data on TI PRU-ICSS ESCs and corrected the SII parse.

## [6.0.0-alpha.33] - 2026-07-06

### Changed

- Hints are always shown inline (the hints preference was removed).

## [6.0.0-alpha.32] - 2026-07-06

### Added

- Read and write a device's PDO mapping over CoE (`GET`/`PUT /api/devices/:slavePosition/pdo-mapping`), with a PDO mapping editor page.
- C++ route-plugin extension point — extend the HTTP API without modifying the core server.
- A shared UI package and an Example starter app; self-hosted fonts; the Console is served at `/apps/console`, with a real 404 and deep-link fallback for the apps.

### Fixed

- An empty bus is treated as a successful scan, not an error.
- Certificate date-parse failures are surfaced instead of yielding a 1970 date.
- UI aligned to the design-system palette; the not-yet-implemented SPoE/IgH driver options are disabled.

## [6.0.0-alpha.31] - 2026-06-16

### Added

- The server and web-app version are shown on the Connection page.

### Fixed

- Object-dictionary entry names are no longer truncated.
- Tolerate TwinCAT alignment-padding PDOs when reading the PDO assignment.

## [6.0.0-alpha.30] - 2026-06-16

### Added

- Hex/dec toggle on parameter value inputs; an FoE tag for devices in BOOT.

## [6.0.0-alpha.29] - 2026-06-15

### Changed

- Connection state is derived from the server rather than browser session storage.

## [6.0.0-alpha.28] - 2026-06-15

### Added

- Process Data page with batch output staging; a "Read All Values" action; the sidebar polls device AL state and derives the mailbox icon from it.

## [6.0.0-alpha.27] - 2026-06-15

### Added

- PDO-aware per-parameter read/write — reads prefer the live process image for PDO-mapped objects.

## [6.0.0-alpha.26] - 2026-06-15

### Fixed

- No longer crashes when serializing a non-UTF-8 string parameter value.

## [6.0.0-alpha.25] - 2026-06-15

### Fixed

- The parameter list refreshes after the automatic object-dictionary read.

## [6.0.0-alpha.24] - 2026-06-15

### Added

- macOS setup guide; per-platform setup docs.

## [6.0.0-alpha.23] - 2026-06-15

### Added

- Release archives now include the annotated example config.
- The generated HTTP API client is committed to the repo and kept in sync with the API by a CI drift-check.

## [6.0.0-alpha.22] - 2026-06-15

### Added

- On-demand `.mmpd` recorder dump streamed over HTTP (`GET /api/process-data/dump`) with a Recorder-page viewer and a client-side parser.
- SII (EEPROM) read *and write*, with a device SII page and a hex viewer; a Parameter Caches management page; a host System panel (OS/hardware/disk/Docker) on the Connection page.
- On-disk parameter-definition cache that skips re-enumeration on a warm cache; the object dictionary is read automatically when a device reaches PRE-OP.
- Explainer panels across the Fieldbus pages (Control, Configuration, Process Image, Diagnostics, DC Sync); inline parameter editing; a searchable parameter picker; a per-device AL-state transition dropdown on Control.
- A slave stuck in INIT is kicked with INIT+ACK before a state request.

### Fixed

- Reset the master mailbox counter on a BOOT/PRE-OP re-init; resync a monitoring stranded past a re-mapped recorder head.
- AL transition failures are reported instead of showing a false success.

## [6.0.0-alpha.21] - 2026-06-09

### Added

- Lossless process-data recorder — every real-time cycle is captured.
- Settings are now configured via a JSONC config file (`--config`), including the loop period; the started configuration is shown on the Connection page.
- Cycle-time stats above each monitoring plot; auto-generated names for new monitorings.

### Changed

- Monitoring flush interval widened to 5–2000 ms (default 16 ms); the object dictionary is read on demand when creating a monitoring.

### Fixed

- Monitoring plots use relative elapsed time; a chart resets on resume so the pause gap doesn't skew it; hover readout in microseconds.

## [6.0.0-alpha.20] - 2026-06-08

### Fixed

- Illegal EtherCAT AL state transitions are rejected before the re-map, and per-slave FMMU state is reset on a re-map — together fixing a segfault when re-mapping after a BOOT excursion.

## [6.0.0-alpha.19] - 2026-06-06

### Added

- TLS certificate self-heal — a missing or expired certificate is fetched automatically before the server binds; a certificate viewer and a manual refresh button in the Console.
- CiA402 / SOMANET drive profile support.

### Changed

- The HTTP API and WebSocket now run on separate ports (defaults 61447 / 62281).
- The output process-data path is lock-free with no per-cycle allocation.

## [6.0.0-alpha.18] - 2026-06-04

First tracked release. Motion Master v6 is a clean-sheet rewrite; this alpha
consolidates the initial platform. (Releases were not individually tagged before
this point — see the git history for the pre-alpha.18 commits.)

### Added

- **Real-time loop:** a `SCHED_FIFO` / `mlockall` cyclic real-time loop with a jitter benchmark.
- **EtherCAT (SOEM):** device and network scanning, network-adapter enumeration, AL state control, ESC register read/write and register map, SDO upload/download, object-dictionary enumeration (name/unit/default/min/max), FoE file read/write, and code catalogues for AL status, ESC registers, and FoE errors.
- **Process data:** PDO process-data exchange with reactive mapping, bus diagnostics (error counters / link / watchdog), DC sync, and a configurable watchdog timeout.
- **Parameters:** typed parameter get/set with online/offline cache sync, per-device online status, and module-ident reconcile on PRE-OP.
- **Monitoring:** off-real-time sampling streamed over the WebSocket by topic, with live charts, play/pause, and retention in the Console.
- **API & app:** an HTTP + WebSocket server with a documented OpenAPI spec, an in-memory log endpoint, and an API-driven fieldbus lifecycle (init / scan / reset).
- **Console:** a React PWA with the Synapticon design system — landing page, dashboard, Connection/Fieldbus/Devices, Parameters, Registers, Log, Requests, FoE file management, Monitorings, and an in-app OpenAPI docs page.
- **Distribution:** TLS certificate automation and release workflow; `.deb`/`.rpm` packages; Windows and macOS (Apple Silicon) builds; a Docker image; an `--open` flag to launch the browser; JSONC config format.

### Fixed

- Clean shutdown (Ctrl+C exits even with a client connected); object-dictionary names no longer corrupted; slaves with terminal AL status codes are dropped during a transition; refresh no longer re-scans and resets slaves to INIT.

[Unreleased]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.142...HEAD
[6.0.0-alpha.142]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.141...v6.0.0-alpha.142
[6.0.0-alpha.141]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.140...v6.0.0-alpha.141
[6.0.0-alpha.140]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.139...v6.0.0-alpha.140
[6.0.0-alpha.139]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.138...v6.0.0-alpha.139
[6.0.0-alpha.138]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.137...v6.0.0-alpha.138
[6.0.0-alpha.137]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.136...v6.0.0-alpha.137
[6.0.0-alpha.136]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.135...v6.0.0-alpha.136
[6.0.0-alpha.135]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.134...v6.0.0-alpha.135
[6.0.0-alpha.134]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.133...v6.0.0-alpha.134
[6.0.0-alpha.133]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.132...v6.0.0-alpha.133
[6.0.0-alpha.132]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.131...v6.0.0-alpha.132
[6.0.0-alpha.131]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.130...v6.0.0-alpha.131
[6.0.0-alpha.130]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.129...v6.0.0-alpha.130
[6.0.0-alpha.129]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.128...v6.0.0-alpha.129
[6.0.0-alpha.128]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.127...v6.0.0-alpha.128
[6.0.0-alpha.127]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.126...v6.0.0-alpha.127
[6.0.0-alpha.126]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.125...v6.0.0-alpha.126
[6.0.0-alpha.125]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.124...v6.0.0-alpha.125
[6.0.0-alpha.124]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.123...v6.0.0-alpha.124
[6.0.0-alpha.123]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.122...v6.0.0-alpha.123
[6.0.0-alpha.122]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.121...v6.0.0-alpha.122
[6.0.0-alpha.121]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.120...v6.0.0-alpha.121
[6.0.0-alpha.120]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.119...v6.0.0-alpha.120
[6.0.0-alpha.119]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.118...v6.0.0-alpha.119
[6.0.0-alpha.118]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.117...v6.0.0-alpha.118
[6.0.0-alpha.117]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.116...v6.0.0-alpha.117
[6.0.0-alpha.116]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.115...v6.0.0-alpha.116
[6.0.0-alpha.115]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.114...v6.0.0-alpha.115
[6.0.0-alpha.114]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.113...v6.0.0-alpha.114
[6.0.0-alpha.113]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.112...v6.0.0-alpha.113
[6.0.0-alpha.112]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.111...v6.0.0-alpha.112
[6.0.0-alpha.111]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.110...v6.0.0-alpha.111
[6.0.0-alpha.110]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.99...v6.0.0-alpha.110
[6.0.0-alpha.99]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.98...v6.0.0-alpha.99
[6.0.0-alpha.98]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.97...v6.0.0-alpha.98
[6.0.0-alpha.97]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.96...v6.0.0-alpha.97
[6.0.0-alpha.96]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.95...v6.0.0-alpha.96
[6.0.0-alpha.95]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.94...v6.0.0-alpha.95
[6.0.0-alpha.94]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.93...v6.0.0-alpha.94
[6.0.0-alpha.93]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.92...v6.0.0-alpha.93
[6.0.0-alpha.92]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.91...v6.0.0-alpha.92
[6.0.0-alpha.91]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.90...v6.0.0-alpha.91
[6.0.0-alpha.90]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.89...v6.0.0-alpha.90
[6.0.0-alpha.89]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.88...v6.0.0-alpha.89
[6.0.0-alpha.88]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.87...v6.0.0-alpha.88
[6.0.0-alpha.87]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.86...v6.0.0-alpha.87
[6.0.0-alpha.86]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.85...v6.0.0-alpha.86
[6.0.0-alpha.85]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.84...v6.0.0-alpha.85
[6.0.0-alpha.84]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.83...v6.0.0-alpha.84
[6.0.0-alpha.83]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.82...v6.0.0-alpha.83
[6.0.0-alpha.82]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.81...v6.0.0-alpha.82
[6.0.0-alpha.81]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.80...v6.0.0-alpha.81
[6.0.0-alpha.80]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.79...v6.0.0-alpha.80
[6.0.0-alpha.79]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.78...v6.0.0-alpha.79
[6.0.0-alpha.78]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.77...v6.0.0-alpha.78
[6.0.0-alpha.77]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.76...v6.0.0-alpha.77
[6.0.0-alpha.76]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.75...v6.0.0-alpha.76
[6.0.0-alpha.75]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.74...v6.0.0-alpha.75
[6.0.0-alpha.74]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.73...v6.0.0-alpha.74
[6.0.0-alpha.73]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.71...v6.0.0-alpha.73
[6.0.0-alpha.71]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.70...v6.0.0-alpha.71
[6.0.0-alpha.70]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.69...v6.0.0-alpha.70
[6.0.0-alpha.69]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.68...v6.0.0-alpha.69
[6.0.0-alpha.68]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.67...v6.0.0-alpha.68
[6.0.0-alpha.67]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.66...v6.0.0-alpha.67
[6.0.0-alpha.66]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.65...v6.0.0-alpha.66
[6.0.0-alpha.65]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.64...v6.0.0-alpha.65
[6.0.0-alpha.64]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.63...v6.0.0-alpha.64
[6.0.0-alpha.63]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.62...v6.0.0-alpha.63
[6.0.0-alpha.62]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.61...v6.0.0-alpha.62
[6.0.0-alpha.61]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.60...v6.0.0-alpha.61
[6.0.0-alpha.60]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.59...v6.0.0-alpha.60
[6.0.0-alpha.58]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.57...v6.0.0-alpha.58
[6.0.0-alpha.57]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.56...v6.0.0-alpha.57
[6.0.0-alpha.56]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.55...v6.0.0-alpha.56
[6.0.0-alpha.55]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.54...v6.0.0-alpha.55
[6.0.0-alpha.54]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.53...v6.0.0-alpha.54
[6.0.0-alpha.53]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.52...v6.0.0-alpha.53
[6.0.0-alpha.52]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.51...v6.0.0-alpha.52
[6.0.0-alpha.51]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.50...v6.0.0-alpha.51
[6.0.0-alpha.50]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.49...v6.0.0-alpha.50
[6.0.0-alpha.49]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.48...v6.0.0-alpha.49
[6.0.0-alpha.48]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.47...v6.0.0-alpha.48
[6.0.0-alpha.47]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.46...v6.0.0-alpha.47
[6.0.0-alpha.46]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.45...v6.0.0-alpha.46
[6.0.0-alpha.45]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.44...v6.0.0-alpha.45
[6.0.0-alpha.44]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.43...v6.0.0-alpha.44
[6.0.0-alpha.43]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.42...v6.0.0-alpha.43
[6.0.0-alpha.42]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.41...v6.0.0-alpha.42
[6.0.0-alpha.41]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.40...v6.0.0-alpha.41
[6.0.0-alpha.40]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.39...v6.0.0-alpha.40
[6.0.0-alpha.39]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.38...v6.0.0-alpha.39
[6.0.0-alpha.38]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.37...v6.0.0-alpha.38
[6.0.0-alpha.37]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.36...v6.0.0-alpha.37
[6.0.0-alpha.36]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.35...v6.0.0-alpha.36
[6.0.0-alpha.35]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.34...v6.0.0-alpha.35
[6.0.0-alpha.34]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.33...v6.0.0-alpha.34
[6.0.0-alpha.33]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.32...v6.0.0-alpha.33
[6.0.0-alpha.32]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.31...v6.0.0-alpha.32
[6.0.0-alpha.31]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.30...v6.0.0-alpha.31
[6.0.0-alpha.30]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.29...v6.0.0-alpha.30
[6.0.0-alpha.29]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.28...v6.0.0-alpha.29
[6.0.0-alpha.28]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.27...v6.0.0-alpha.28
[6.0.0-alpha.27]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.26...v6.0.0-alpha.27
[6.0.0-alpha.26]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.25...v6.0.0-alpha.26
[6.0.0-alpha.25]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.24...v6.0.0-alpha.25
[6.0.0-alpha.24]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.23...v6.0.0-alpha.24
[6.0.0-alpha.23]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.22...v6.0.0-alpha.23
[6.0.0-alpha.22]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.21...v6.0.0-alpha.22
[6.0.0-alpha.21]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.20...v6.0.0-alpha.21
[6.0.0-alpha.20]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.19...v6.0.0-alpha.20
[6.0.0-alpha.19]: https://github.com/synapticon/motion-master/compare/v6.0.0-alpha.18...v6.0.0-alpha.19
[6.0.0-alpha.18]: https://github.com/synapticon/motion-master/releases/tag/v6.0.0-alpha.18
