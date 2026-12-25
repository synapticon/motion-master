# Motion Master reference Python client

This is a reference Python client for the Motion Master HTTP API and the WebSocket.
At startup it reads the OpenAPI spec from the server and calls each operation by its
`operationId`. See [Why it reads the spec](#why-it-reads-the-spec).

There are two ways to get it:

- **Install it with pip** to use it in your own program. See [Install with pip](#install-with-pip).
- **Clone this repository** to run the example scripts, or to change the client. See
  [Setup](#setup).

The example scripts are a starting point for your own programs. We recommend an AI coding
assistant, such as Claude Code. Open it in `clients/python` of a clone and tell it what your
program must do. It reads the client, the scripts and `swagger.yml`, and writes the program.

The recording below shows a first run from a clone. The steps are in [Setup](#setup) and
[Run](#run).

![A first run of the Python client](https://raw.githubusercontent.com/synapticon/motion-master/main/clients/python/demo.gif)

## Install with pip

Python 3.12 or newer is necessary. Debian 12 and the Raspberry Pi OS based on it have Python 3.11
as their system Python. There, install a newer Python beside it, for example with
`uv python install 3.12`.

```bash
pip install motion-master-client
```

The package has the same version as the server, and is published with each release. A version of
the client works with the server of the same version. Every version is a pre-release until 6.0.0.
pip installs a pre-release when no final release exists, so `pip install` needs no `--pre`.

The package holds the two modules, `motion_master_client` and `motion_master_objects`. It does not
hold the example scripts. Write `config.toml` in the directory that your program runs from. Take
the content from [`config.example.toml`](https://github.com/synapticon/motion-master/blob/main/clients/python/config.example.toml), and set `networkAdapter` as [Setup](#setup) says. Then:

```python
from motion_master_client import AlState, MotionMasterClient, run


def main():
    client = MotionMasterClient.from_config()
    client.ensure_state(AlState.PREOP)
    for device in client.devices():
        print(device["slavePosition"], device["productName"])


run(main)
```

`from_config()` reads `config.toml` in the current directory. It writes the spec of the server to
`swagger.yml` beside that file. To keep the config in another place, give its path:
`MotionMasterClient.from_config("/path/to/config.toml")`.

## Setup

Python 3.12 or newer is necessary. [Install with pip](#install-with-pip) says what to do on Debian
12.

```bash
git clone https://github.com/synapticon/motion-master.git
cd motion-master/clients/python
source setup.sh
cp config.example.toml config.toml
```

`setup.sh` creates a virtual environment in `.venv`, activates it, upgrades pip in it, and
installs `requirements.txt` into it. A virtual environment is a directory that holds the
dependencies of this client apart from your system Python. Source the script, so that the
activation stays in your shell. Git ignores `.venv`. To remove the environment, delete `.venv`.

To do the same by hand, for example on Windows:

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
python -m pip install --upgrade pip
pip install -r requirements.txt
```

Then edit `config.toml`. Set `networkAdapter` in the `[fieldbus]` table to the network adapter
that the drives are connected to. Give an interface name, such as `eth0`, or a MAC address.
`python examples/server-info.py` lists the network adapters of the host when the server runs.

## Run

1. Download a build from the [releases](https://github.com/synapticon/motion-master/releases).
2. Start the binary. It listens on `127.0.0.1` by default.
3. Run a script, for example `python examples/scan.py`.

## Scripts

Any script can run first, because it brings the server to the state it needs. A script that
needs a bus opens the fieldbus driver from `config.toml` when no driver is open. It scans when no
devices are known. A script that addresses one device takes `--slave`, the position of the device
on the bus. The default is 1. Each script prints what it does and its options with `--help`.

Three modules in `examples/` hold what the scripts share, and are no scripts of their own:
`options.py` (the command line), `procedures.py` (`run_to_end`, which runs a procedure to its end
and cancels it on Ctrl-C) and `files.py` (the `files/` folder that the scripts save into). The
TypeScript client has the same three, with the same functions.

```bash
python examples/scan.py
python examples/transition-state.py --state op
python examples/read-sdo.py --index 0x6064 --subindex 0
python examples/read-file.py --filename .hardware_description
python examples/initialize-parameters.py --slave 2
python examples/stream-monitoring.py --count 10
python examples/reset.py
```

**The running server is shared.** A Console session that is connected to the same server sees
every change that a script makes. A script that opens the driver, scans, resets or moves a
device to another AL state changes what the Console shows.

The AL state (Application Layer state, the EtherCAT state machine of a device) column gives
the lowest state the script needs. A script moves the device up to that state when the device is
lower. A device that is already higher stays where it is. The states, from low to high, are INIT,
PREOP, SAFEOP and OP. BOOT is separate: a device enters and leaves BOOT only through INIT.

Three values in that column are not states:

- "Scanned" means that the script needs the devices known. It opens the driver and scans when
  needed, but it moves no device.
- "Driver open" means that the script opens the driver when none is open, and scans nothing.
- "No bus" means that the script opens no driver and leaves the server as it is.

### Server and bus

| Script | What it does | AL state |
| --- | --- | --- |
| `server-info.py` | Prints the server version, the host, the network adapters and the health of the game loop. | No bus |
| `set-game-loop-period.py` | Changes the cycle period of the real-time game loop until the server stops. | No bus |
| `notifications.py` | Prints the notifications that the server sends over the WebSocket. | No bus |
| `scan.py` | Scans the bus and lists the devices it finds. A scan leaves every device in INIT. | Scanned |
| `transition-state.py` | Moves the devices to the AL state you give with `--state`, through every state between. | The state you give |
| `restart-devices.py` | Restarts devices through INIT up to an AL state. An enabled drive is disabled. | Scanned |
| `reset.py` | Closes the fieldbus driver and clears the device list. | No bus |
| `diagnostics.py` | Prints the ESC (EtherCAT Slave Controller) error counters and the distributed clock sync of the devices. | Scanned |
| `capture.py` | Records the EtherCAT frames on the network adapter of the bus for some seconds, and prints how late the frames came back. | Driver open |

### Parameters

| Script | What it does | AL state |
| --- | --- | --- |
| `read-parameter-value.py` | Reads one parameter with its name, data type and decoded value. `--cache` reads no bus. | PREOP |
| `read-parameter-values.py` | Reads many parameters of one or more devices in one request, and prints the value of each. | PREOP |
| `read-all-parameter-values.py` | Reads the value of every parameter of the device, and prints the entries that were not read. | PREOP |
| `write-parameter-value.py` | Writes one parameter. It converts the value to the data type, and prints the value before and after. | PREOP |
| `write-parameter-values.py` | Writes many parameters of one or more devices in one request, and prints the result of each. | PREOP |
| `initialize-parameters.py` | Reads the whole object dictionary of the device with the value of every entry. | PREOP |
| `read-sdo.py` | Reads one object with an SDO upload (Service Data Object, a mailbox read of one object dictionary entry), and prints its raw bytes. | PREOP |
| `write-sdo.py` | Writes raw bytes to one object with an SDO download. | PREOP |
| `store-parameters.py` | Stores the current parameter values in the flash of the device. | PREOP |
| `restore-default-parameters.py` | Restores the default values of a parameter group. **Values not stored are gone.** | PREOP |

### Files and firmware

| Script | What it does | AL state |
| --- | --- | --- |
| `list-files.py` | Lists the files stored on the device with their sizes. | PREOP |
| `read-file.py` | Reads a file from the device over FoE (File access over EtherCAT), and saves it in `files/`. | PREOP |
| `write-file.py` | Writes a local file to the device over FoE. A file of the same name is replaced. | PREOP |
| `delete-file.py` | Deletes a file from the flash of a SOMANET device. | PREOP |
| `read-hardware-description.py` | Prints what a SOMANET device says it is: the device, the assembly and their components. | PREOP |
| `check-firmware-compatibility.py` | Says whether a firmware package belongs on the device, from the package filename alone. It installs nothing. | PREOP |
| `firmware-installation.py` | Uploads a firmware package to the server and installs it on the device. The device is not controlled while it is off OP. | Scanned |

### ESC registers and SII

| Script | What it does | AL state |
| --- | --- | --- |
| `read-register.py` | Reads bytes from an ESC register. | Scanned |
| `write-register.py` | Writes bytes to an ESC register. | Scanned |
| `read-sii.py` | Prints the SII (Slave Information Interface, the configuration in the EEPROM of the device), or saves the raw image with `--output`. | Scanned |
| `write-sii.py` | Writes a raw SII image to the EEPROM. **A wrong image can leave the device unidentifiable.** The device adopts it after a power cycle. | Scanned |

### Process data

| Script | What it does | AL state |
| --- | --- | --- |
| `read-pdo-mapping.py` | Prints the PDO (Process Data Object) mapping of the device, with the bit offset and the name of each entry. | PREOP |
| `write-pdo-mapping.py` | Writes the PDO mapping from a JSON file. It moves the device to PREOP for the write, and back to SAFEOP or OP. | PREOP for the write |
| `stream-monitoring.py` | Creates a monitoring and prints its batches of process data from the WebSocket. | OP |
| `monitoring.py` | Records a move in Cyclic Synchronous Velocity with `client.monitoring()`: 250 for 2 s, then 0. Prints the target, the actual velocity and the CiA402 state, and saves every cycle as a CSV file in `files/`. **The motor turns.** | OP |
| `dump-process-data.py` | Saves the recorder of the server, every recorded cycle of process data, as a `.mmpd` file in `files/`. | SAFEOP |

### Drive

| Script | What it does | AL state |
| --- | --- | --- |
| `cia402-state.py` | Prints the CiA402 state of the drive with its actual and target values. | PREOP |
| `set-target.py` | Sets the position, velocity or torque target. **An enabled drive moves to it at once.** | PREOP |
| `release-brake.py` | Releases the brake of a SOMANET drive. It releases only while the drive is in Operation Enabled, and stays released. | PREOP |
| `engage-brake.py` | Engages the brake of a SOMANET drive. | PREOP |
| `device-locate.py` | Blinks the LEDs of the device. Only SPoE offers it. | PREOP |

### Procedures

| Script | What it does | AL state |
| --- | --- | --- |
| `run-procedure.py` | Lists the procedures of a device. With a name, it runs that procedure with parameters given as `name=value`, and prints each step with its result. `--describe` prints the description, caveats and parameters instead. | PREOP, or `--state` |
| `offset-detection.py` | Runs the offset detection procedure on a SOMANET drive, and prints each step with its result. **It turns the motor and releases the brake.** Ctrl-C cancels the run. | OP |
| `system-identification.py` | Configures the system identification chirp, and arms it with `--start`. **Once armed, it turns the motor.** | PREOP |
| `plant-identification.py` | Identifies the plant model with a chirp, and writes `plant_model.csv`. **It turns the motor in both directions.** | OP |

### ESI and ENI

| Script | What it does | AL state |
| --- | --- | --- |
| `parse-esi.py` | Parses an ESI (EtherCAT Slave Information) file and lists the devices it describes. | No bus |
| `export-eni.py` | Saves the bus as an ENI (EtherCAT Network Information) file in `files/`, for another master to replay. | SAFEOP |

### Production

A production script runs many steps in order on one drive, asks before the steps that need a
decision, and writes a log and a record of the drive. Its steps are in
[`examples/production/README.md`](https://github.com/synapticon/motion-master/blob/main/clients/python/examples/production/README.md).

| Script | What it does | AL state |
| --- | --- | --- |
| `production/integro/commission.py` | Commissions an Integro drive. | PREOP |
| `production/c021/commission.py` | Commissions a C021 drive up to its assigned name. | PREOP |

## Calls by operationId

Every request goes through one method, `MotionMasterClient.call(operationId, ...)`. It takes
the path parameters as `path`, a JSON body as `body`, and the query string as `query`:

```python
client.call("init", body={"driver": "soem", "networkAdapter": "eth0"})
client.call("readSdo", path={"slavePosition": 1, "index": 0x6041, "subindex": 0})
```

## Helpers

The client has helpers for the steps that most scripts begin with. They have the same names and the
same behaviour as the helpers of the TypeScript client, in `snake_case`. A required argument is
positional. An optional one is a keyword argument, with the same name as in TypeScript, in
`snake_case`.
`clients/PARITY.md` lists both sets.

```python
client = MotionMasterClient.from_config()     # reads config.toml
client.init()                                 # opens the driver, or accepts the one that is open
client.ensure_state(AlState.PREOP, positions=[1])  # scans when needed, then moves device 1 up
```

- `init(fieldbus=None)` opens the fieldbus driver, unless one is open already. Without `fieldbus`,
  it sends the settings of the client.
- `reset()` closes the fieldbus driver and forgets every device. The devices stay in their AL state.
- `scan()` scans the bus every time and returns the number of devices it found.
- `devices()` returns the scanned devices, in bus order.
- `parameters(position)` returns every parameter of a device, with its value and metadata.
- `hardware_description(position)` returns the parsed `.hardware_description` of a device.
- `read_parameter_value(position, obj)` reads one object and returns the value that the server
  decoded. `write_parameter_value(position, obj, value)` writes one, converted by the server to its
  data type, and returns the value read back.
- `read_parameter_values(objects)` reads many objects, of one or more devices, in one request.
  `objects` is a list of `(position, obj)`. It returns one result for each and does not raise for a
  read that failed, so check `error` of every result.
- `write_parameter_values(values)` writes many objects, of one or more devices, in one request.
  `values` is a list of `(position, obj, value)`. It returns one result for each and does not raise
  for a value that failed, so check `error` of every result.
- `read_sdo(position, index, subindex)` returns the raw bytes of one object, read with an SDO
  upload, and `write_sdo(position, index, subindex, data)` writes raw bytes with an SDO download.
  `int.from_bytes(data, "little")` turns bytes into an integer.
- `list_files(position)` returns the files on a device, each as `{"name": ..., "byteCount": ...}`.
  `read_file(position, name, format="bytes")` reads one over FoE as `"bytes"`, `"text"` or
  `"json"`. `write_file(position, name, content)` writes bytes, or a str as UTF-8.
  `remove_file(position, name)` removes a file.
- `read_sii(position, format="json")` returns the parsed SII of a device, or its raw EEPROM image
  with `format="bytes"`. `write_sii(position, image)` writes a raw image.
- `list_user_cache_files()` returns the files in the user cache of the server, a folder that keeps
  files across restarts: its `root`, and each file with its `path` relative to the root, its `size`
  and its `modifiedMs`. `read_user_cache_file(path, format="bytes")`,
  `write_user_cache_file(path, content)` and `remove_user_cache_file(path)` read, write and remove
  one file, as `read_file`, `write_file` and `remove_file` do on a device. The path has `/` between
  its folders.
- `read_hrd_recording(position, data, format="json")` reads the high resolution data recording that
  the `hrd-streaming` procedure left on a drive, decoded as `data` says (`"encoder-raw"` or
  `"system-identification"`). It returns the recording, or CSV text with `format="csv"`.
- `list_parameter_cache_files()`, `read_parameter_cache_file(id, format="json")` and
  `remove_parameter_cache_file(id)` manage the parameter cache, the object dictionaries that a scan
  reads from the cache instead of from a device. `server_log()` returns the log of the server as
  text.
- `run_auto_tuning(request)` runs one function of the auto-tuning program of the server, such as
  `{"run": "auto_tune_velocity_controller", "data": ...}`, and returns its result. The program
  answers an input that it refuses with an `"error"` key in the result.
- `parse_sii(image)`, `parse_integro_variant(data)` and `parse_ic_mu_restore_file(data)` decode a
  file on the server, with no device involved. `parse_esi(xml, modules=None)` reads an ESI document
  and returns every device it describes.
- `server_time_ms(response)` returns the time that the server spent on the request, in
  milliseconds, from the metric `server` of the `Server-Timing` header.
  `fieldbus_time_ms(response)` returns the time of the fieldbus operation of the request, from the
  metric `fieldbus`. They return `None` when the response has no such time.
- `object_name(index, subindex)` returns the generated name of an object, such as `STATUSWORD`, and
  `object_address_text(index, subindex)` its address, such as `0x6041:00`.
  `device_parameter_text(position, index, subindex)` and
  `device_parameter_name(position, index, subindex)` add the position of the device, such as
  `1:0x6041:00` and `1:STATUSWORD`. `object_access(access)` decodes the access word of an object
  into `readable`, `writable`, `rxPdoMappable`, `txPdoMappable`, `backup`, `settings` and `text`,
  such as `RW`.
- `format_duration(ms)` formats a duration with three decimals, such as `0.087 ms` or `2.745 s`,
  and `format_bytes(count)` a byte count, such as `87.0 KiB`. `format_times(round_trip_ms, server_ms, fieldbus_ms)` writes
  the times of one request, such as `round-trip 3.557 ms, server 1.416 ms, fieldbus 1.356 ms`. They
  write the same digits as the TypeScript client and the Console.
- `wait_for_parameter_value(position, obj, predicate, timeout_ms=1000, interval_ms=50)` reads one object until
  the predicate is true. It raises `TimeoutError` with the last value when the time runs out.
- `ensure_scanned()` scans when the last scan is missing or wrong, and moves no device.
- `ensure_state(state, positions=None, exact=False)` scans when needed and brings the devices to an
  AL state. A device above that state stays where it is, unless `exact` is true.
- `restart(target, positions=None)` restarts devices through INIT and walks them up to an AL state.
- `set_operation_mode(position, mode)` writes the CiA402 operation mode, such as
  `OperationMode.CYCLIC_SYNC_VELOCITY`, and returns when the drive shows it.
- `set_target(position, kind, value)` writes the `"position"`, `"velocity"` or `"torque"` target, in
  the units of its object.
- `enable(position)` brings a drive to Operation Enabled. The device must exchange process data.
- `disable(position)` brings a drive to Switch On Disabled.
- `quick_stop(position)` sends a quick stop. The drive stops on its quick stop ramp.
- `run_procedure(position, name, params=None, poll_interval_ms=500)` starts a procedure and yields
  its snapshot at every poll until the run ends. Leaving the loop early cancels the run. It raises
  `ProcedureError` when the server refuses the start.
- `process_data_mark()` returns the recorder clock of the server, in epoch microseconds.
  `process_data_dump(from_us=None, to_us=None)` returns the `.mmpd` dump of the cycles between two
  marks as bytes, or of the whole recorder without them. It returns `None` when the server has no
  cycle to dump, and raises `ProcessDataDumpError` for any other refusal. `mmpd_flags()` of the
  result has `MMPD_FLAG_INCOMPLETE_START` set when the server no longer held every cycle right after
  the start.
- `export_eni()` returns the bus as an ENI document, `{"xml": ..., "warnings": ...}`.
  `parse_eni(xml)` reads an ENI document and returns its network with each datagram annotated.
- `start_capture(network_adapter=None, seconds=None)` starts a capture of the EtherCAT frames that
  runs until `stop_capture()`, which returns the path of the pcap file in the user cache and the
  summary of late frames. Linux and macOS servers only. Both raise `CaptureError` with the server's reason.
- `step_changes(run)` yields each snapshot of a run as `(snapshot, changed)`, where `changed` lists
  the steps whose status changed. `format_step(step)` turns a step into one line.
- `step_value(snapshot, step_id)` returns what one step of a run produced, and
  `procedure_failure(snapshot)` why a run failed or was cancelled.
  `procedure_parameter_value(parameter, text)` converts the text of one parameter by the type that
  the descriptor of the procedure declares, and raises `ValueError`, which says what is wrong with
  it. A list splits on commas and line breaks.
- `stream_monitoring(topic)` streams the batches of a monitoring that exists already, from the
  WebSocket.
- `monitoring(parameters, interval_ms=50, topic=None, name=None)` returns a `MonitoringRecording`
  for a `with` block. It creates the monitoring, keeps every row while the block runs, and deletes
  the monitoring at the end. The recording has these methods:
  - `column()` returns the values of one object with their timestamps.
  - `values()` returns the values in a time window.
  - `first()` returns the time of the first value that meets a condition.
  - `print_table()` prints one row every `every_ms`, with the CiA402 state beside a statusword.
  - `to_csv()` returns every row as CSV text, and `write_csv(path)` writes it to a file.
  - `names` gives the name of each column, such as `1:STATUSWORD`, which `print_table()` and
    `write_csv()` use. `sources` gives where each value comes from, `pdo` or `sdo`.
- `notifications()` streams the notifications from the WebSocket.

`monitoring()` raises `MonitoringError` when the server refuses the monitoring, when no row arrives
within 5000 ms, when the rows of the last flush do not arrive, and when the WebSocket closes during
the recording. An error of the `with` block wins over them. A close of the WebSocket during
`stream_monitoring()` or `notifications()` raises `ConnectionError`, because the messages sent
meanwhile are lost.

```python
for snapshot, changed in step_changes(client.run_procedure(1, "store-parameters")):
    for step in changed:
        print(format_step(step))
```

`error_line(error)` returns one line for an error a user can act on, such as
`POST /api/devices/state/transition: HTTP 409, …` or `cannot connect to …`, and `None` for a bug.
`run(main)` calls `main` and ends the script with that line and exit code 1, while a bug keeps its
traceback. Set `MM_TRACEBACK=1` to get the traceback for every error.

`ensure_scanned`, `ensure_state` and `restart` raise a `StateError` when a device does not answer or
does not reach its state. A failed HTTP request raises `requests.HTTPError`, and a server that the
client cannot reach raises `requests.ConnectionError`.

The helpers log each step they take, such as `found 1 device(s)`, through the
`motion_master_client` logger. The log is off by default. Turn on logging at INFO to see it.

The client also writes one line per HTTP request to the logger `motion_master_client.http`: the
method, the path, the status, the round trip, and the times that the server reported in
`Server-Timing`: `server`, and `fieldbus` for a request that ran a fieldbus operation. It is off by
default, as for any logger of a library. A script turns it on with the standard logging of
Python:

```python
logging.basicConfig(format="%(name)s %(message)s")
logging.getLogger("motion_master_client.http").setLevel(logging.DEBUG)
```

Every example turns it on with `-v` or `--verbose`:

```bash
python examples/read-sdo.py --index 0x1000 --subindex 0 --verbose
```

```text
motion_master_client.http GET /api/devices/1/sdo/4096/0 200 round-trip 1.270 ms, server 0.931 ms, fieldbus 0.888 ms
```

A helper returns the decoded result. A script that needs a response, for its headers, calls
`client.call(operation_id, …)`, which returns the `requests.Response`.

## Objects and states

The module names objects and states with classes:

- `Profile`, `Cia402` and `Somanet` name every object of a SOMANET device as an address, for example
  `Cia402.STATUSWORD`. `Profile` holds the CiA 301 communication area (0x1xxx) and the standard MDP
  objects, `Cia402` the CiA402 drive profile (0x6xxx), and `Somanet` the SOMANET vendor area
  (0x2xxx) and FSoE. An address unpacks to `(index, subindex)`, so `read_parameter_value(1, Cia402.STATUSWORD)`
  and the monitoring parameter `(1, *Cia402.STATUSWORD)` name the object the same way. An address
  also carries the type of the value, for a type checker. The names are the same as in the
  TypeScript client, and the C++ names of the server without their `k`, in capitals. The list holds
  every object of every device in the ESI, so an address can name an object that the drive does not
  have. A read of it then fails.
- `AlState` names the AL states, `INIT`, `PREOP`, `BOOT`, `SAFEOP` and `OP`. It is an `IntEnum`, so
  a member goes into a request body as a number, and `AlState(value)` converts an `alState` from a
  response. The name of a member is its label. The server reports `UNKNOWN`, 0, for a device that
  does not answer. `mailbox_active(al_state)` says whether a device in that state answers mailbox
  requests, such as an SDO: in PREOP, SAFEOP and OP.
- `Cia402State` names the CiA402 states. It is a `StrEnum` whose members equal the names that the
  API uses: `Cia402State.OPERATION_ENABLED == "OperationEnabled"`. `Cia402.state(statusword)`
  returns the state that a statusword reports. It is meant for recorded rows, where the server
  sends the raw statusword.
- `OperationMode` names the operation modes, the values of 0x6060 and 0x6061, for example
  `OperationMode.CYCLIC_SYNC_VELOCITY`. It is an `IntEnum`, so
  `set_operation_mode(1, OperationMode.CYCLIC_SYNC_VELOCITY)` sends 9, and `OperationMode(value)`
  converts a mode that the server reports. The values from 0 up are the CiA402 modes. The negative
  values are the SOMANET modes.

`motion_master_objects.py` holds the addresses. The server's `generate-object-addresses` command
writes it from the ESI, with the C++ headers and the TypeScript file, so do not edit it.

## TLS

Motion Master accepts TLS connections only. A release binary includes a Let's Encrypt
certificate for `local.motion-master.synapticon.com`, which resolves to `127.0.0.1`. A public CA
(certificate authority, an organisation that operating systems trust to sign certificates) signs
it. So with the default `host` you can set `verify = true`. The client then verifies the
certificate against the CA store of the system, with no other setup.

The template sets `verify = false`, because that works with every certificate. This includes the
self-signed certificate that the binary uses when it cannot download a real one, for example on a
host with no internet access. Set `verify = true`, or set `verify` to the path of a `cert.pem`,
when you know which certificate the server presents.

## Two ports

Motion Master serves two endpoints, each on its own event loop. The HTTP API is on `http_port`,
61447. The WebSocket is on `ws_port`, 62281. That is why `host` in the config has no port.
`client.call(...)` uses the HTTP API. `client.stream_monitoring(topic)` and
`client.notifications()` use the WebSocket. `stream-monitoring.py` and `notifications.py` show the
WebSocket.

## Why it reads the spec

The scripts name an `operationId`, such as `init` or `readSdo`. They never name a URL or an
HTTP method. At startup the client reads `GET /api/swagger.yml` and builds one table from
`operationId` to the method and the URL template. `call()` looks up the ID, fills the
placeholders of the template from `path`, and sends the request. So the URLs and the methods
are in one place only, the spec of the server.

That gives four results:

- **There is one source of truth.** The same binary implements the API and serves the spec. URLs
  in the scripts would be a second copy of the contract, written by hand, and it would be wrong
  after the API changes. An `operationId` is a stable name, so a script keeps working when a URL
  on the server changes.
- **The client always matches its server.** The spec comes from the running server. So the client
  is correct against the contract of that server, older or newer.
- **The client is standalone.** There is no bundled spec, no code generation and no checkout of
  this repository. Install it with pip, and point it at a
  server.
- **A script shows the API.** Each call names the operation that it invokes. There is no URL
  string to read past.

The cost is one request at startup, and the server must be reachable when the client is built.

## Layout

| File | Purpose |
| --- | --- |
| `motion_master_client.py` | `MotionMasterClient`, which calls the HTTP API and the WebSocket. See [Calls by operationId](#calls-by-operationid). |
| `setup.sh` | Creates and activates the virtual environment. See [Setup](#setup). |
| `motion_master_objects.py` | The generated object addresses. See [Objects and states](#objects-and-states). |
| `requirements.txt` | The Python packages that the client needs. Keep it the same as the dependencies in `pyproject.toml`. |
| `pyproject.toml` | The package that a release publishes to PyPI. The version is set by `tools/bump-version.sh`. |
| `LICENSE` | A copy of the GPL v3 licence of the repository, which the package carries. |
| `config.example.toml` | The config template. Copy it to `config.toml`. |
| `demo.tape` | The [VHS](https://github.com/charmbracelet/vhs) script that records `demo.gif`. Run `vhs demo.tape`. |
| `examples/` | The example scripts. See [Scripts](#scripts). |
| `files/` | Where a script saves a file when `--output` names no other path. Git ignores this directory. |
| `swagger.yml` | A copy of the spec that the client read from the server at its last startup. `from_config()` writes it beside `config.toml`. Look up an `operationId` here when you write a new script. The client writes it again at each startup, and Git ignores it. |

## Licence

GPL v3, the licence of the whole Motion Master repository. See `LICENSE`.
