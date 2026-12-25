/* eslint-disable */
/* tslint:disable */
// @ts-nocheck
/*
 * ---------------------------------------------------------------
 * ## THIS FILE WAS GENERATED VIA SWAGGER-TYPESCRIPT-API        ##
 * ##                                                           ##
 * ## AUTHOR: acacode                                           ##
 * ## SOURCE: https://github.com/acacode/swagger-typescript-api ##
 * ---------------------------------------------------------------
 */

import {
  AlStatusCode,
  AutoTuningError,
  AutoTuningRunRequest,
  AutoTuningRunResponse,
  AutoTuningStatus,
  BrakeState,
  CaptureSummary,
  Cia402Status,
  ConfigFileView,
  DcSyncStatus,
  Device,
  DeviceDiagnostics,
  DeviceFile,
  DeviceParameter,
  DeviceParameterValueReadResult,
  DeviceParameterValueWriteResult,
  Encoders,
  ErrorBody,
  EscRegister,
  EsiParseResult,
  EthernetDiscovery,
  FirmwareCompatibility,
  FirmwarePackageEntry,
  FirmwarePackageName,
  FoeErrorCode,
  FullFirmwareDescriptors,
  GameLoopHealth,
  HardwareDescription,
  HrdRecording,
  IcHausRegister,
  IcMuCalibrationCurve,
  IcMuRestoreFile,
  IcMuStatusBit,
  IdentifiedPlantModel,
  IntegroVariant,
  IntegroVariantOption,
  MailboxErrorCode,
  Monitoring,
  ObjectDataTypeInfo,
  OperationModes,
  ParameterCacheFile,
  ParameterValue,
  PdoMapping,
  PdoMappingRequest,
  ProcedureListing,
  ProcedureRequest,
  ProcedureSnapshot,
  ProcessDataWatchdog,
  ProcessImageObject,
  SdoAbortCode,
  SlaveConfig,
  SlaveInformationInterface,
  UserCacheListing,
} from "./data-contracts";
import { ContentType, HttpClient, RequestParams } from "./http-client";

export class Api<
  SecurityDataType = unknown,
> extends HttpClient<SecurityDataType> {
  /**
   * No description
   *
   * @name GetNetworkAdapters
   * @summary List the network adapters of the host
   * @request GET:/api/network-adapters
   */
  getNetworkAdapters = (
    query?: {
      /**
       * When `true`, list only the wired network adapters that are hardware, the ones a bus can run on. This leaves out the loopback, Wi-Fi, bridges, tunnels and other virtual adapters. On Linux, an adapter is wired when `/sys/class/net/<name>` gives type 1 (Ethernet), a `device` link and no `wireless` entry. On Windows, it is wired when its type is Ethernet and Windows reports it as a hardware interface. On macOS, Wi-Fi counts as wired, because its link layer reports Ethernet.
       * @default false
       */
      wiredOnly?: boolean;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * MAC address in colon-separated uppercase format
         * @example "AA:BB:CC:DD:EE:FF"
         */
        macLinux: string;
        /**
         * MAC address in dash-separated uppercase format
         * @example "AA-BB-CC-DD-EE-FF"
         */
        macWindows: string;
        /**
         * OS interface name (e.g. eth0 on Linux, \\Device\\NPF_{GUID} on Windows)
         * @example "eth0"
         */
        name: string;
        /**
         * Human-readable hardware description. Populated on Windows, where the interface name is a GUID device path that identifies nothing; empty on Linux and macOS, where the interface name is the identification. Clients must fall back to `name` when it is empty.
         * @example "Realtek USB GbE Family Controller"
         */
        description: string;
        /**
         * True for a wired network adapter that is hardware, the kind a bus can run on. `wiredOnly=true` lists only these. The rule for each operating system is in the description of `wiredOnly`.
         * @example true
         */
        wired: boolean;
      }[],
      void
    >({
      path: `/api/network-adapters`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Sends a PROFINET DCP Identify All and an EtherNet/IP ListIdentity request on the network adapter at the same time, collects the answers for `durationMs`, and listens for LLDP during that time. Answers the drives found, one row per drive. The discovery opens no connection to a drive, so it does not disturb a client that works with one, for example over SPoE. DCP finds a drive with PROFINET firmware, also one without an IP address. ListIdentity finds a drive with EtherNet/IP firmware that has an IP address. It needs an IPv4 address on the network adapter, and it is not sent without one; `warnings` says so. LLDP finds a drive with either firmware, but a drive sends its LLDP frame by itself, about every 30 s. A `durationMs` of 35000 catches it for sure, and a shorter one only by chance. The ListIdentity request asks every drive to answer within `durationMs` minus 500 ms, at a random time. The broadcast reaches every drive at the same moment, and answers that arrive together can overflow the switch port or the receive buffer of the host. The answers are UDP datagrams, and UDP does not send a lost one again, so a lost answer is a drive that is not found. A longer `durationMs` spreads the answers of a long chain over a longer time, so fewer of them arrive at the same moment. The answers of one drive are merged by its IP address or by its MAC address. The MAC address of an LLDP answer is its chassis ID, not the source address of the frame, because a drive sends LLDP from another MAC address. The discovery needs raw access to the network adapter: `CAP_NET_RAW` on Linux, which the packages grant at install, Npcap on Windows, and read and write access to `/dev/bpf*` on macOS.
   *
   * @name DiscoverEthernetDevices
   * @summary Find the drives on a network adapter
   * @request GET:/api/ethernet/discovery
   */
  discoverEthernetDevices = (
    query: {
      /**
       * The name or the MAC address of the network adapter, as `GET /api/network-adapters` lists it
       * @example "eth0"
       */
      networkAdapter: string;
      /**
       * How long to collect answers, in ms. At least 1000 and at most 60000. 35000 includes every drive that sends LLDP.
       * @min 1000
       * @max 60000
       * @default 2000
       */
      durationMs?: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<EthernetDiscovery, void>({
      path: `/api/ethernet/discovery`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * No description
   *
   * @name GetVersion
   * @summary Get Motion Master version
   * @request GET:/api/version
   */
  getVersion = (params: RequestParams = {}) =>
    this.request<
      {
        /** @example "6.0.0" */
        version: string;
      },
      any
    >({
      path: `/api/version`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns this document — the OpenAPI specification embedded in the running binary — as YAML. Lets a client discover the exact API contract of the server it is talking to without a packaged file or a matching source checkout; the served spec always matches the running version.
   *
   * @name GetSwaggerYml
   * @summary Get this OpenAPI specification
   * @request GET:/api/swagger.yml
   */
  getSwaggerYml = (params: RequestParams = {}) =>
    this.request<string, any>({
      path: `/api/swagger.yml`,
      method: "GET",
      ...params,
    });
  /**
   * @description The config file that the server read at start, and the configuration that it started with: the built-in defaults with the config file laid over them. The file is the one that `--config` names, else a `motion-master.jsonc` beside the executable, else none. `config` has the shape of the config file, and `motion-master.example.jsonc` documents every key. For a directory that the file leaves empty, `config` gives the directory in use, such as `logging.file.directory` under `userCache.directory`. `tls` gives the certificate files that the server found. Read-only: a change needs an edit of the config file and a restart. A setting that changes at runtime, such as the period of `PUT /api/game-loop`, keeps its value from the start here.
   *
   * @name GetStartedConfig
   * @summary Get the configuration Motion Master was started with
   * @request GET:/api/config
   */
  getStartedConfig = (params: RequestParams = {}) =>
    this.request<
      {
        /** The path of the config file that the server read, or null when it read none. */
        file: string | null;
        /** The configuration, in the shape of the config file. */
        config: Record<string, any>;
      },
      any
    >({
      path: `/api/config`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description A best-effort snapshot of the operating system and hardware Motion Master is running on, for the Connection page's System panel. Every field is best-effort: one that cannot be determined on the current platform is returned empty (strings) or zero (numbers) rather than failing the request. Collected on demand — not cached.
   *
   * @name GetSystemInfo
   * @summary Get host OS and hardware information
   * @request GET:/api/system-info
   */
  getSystemInfo = (params: RequestParams = {}) =>
    this.request<
      {
        /**
         * Friendly OS name.
         * @example "Ubuntu 24.04 LTS"
         */
        osName: string;
        /**
         * Kernel or OS build identifier.
         * @example "6.8.0-31-generic"
         */
        kernel: string;
        /**
         * Machine architecture.
         * @example "x86_64"
         */
        architecture: string;
        /**
         * Network host name.
         * @example "motion-master-pi"
         */
        hostname: string;
        /**
         * CPU brand string.
         * @example "Intel(R) Core(TM) i7-1185G7 @ 3.00GHz"
         */
        cpuModel: string;
        /**
         * Logical processor count.
         * @example 8
         */
        cpuCores: number;
        /**
         * Total physical RAM in bytes (0 if unknown).
         * @format int64
         * @example 16777216000
         */
        totalMemoryBytes: number;
        /**
         * Capacity of the filesystem holding the working directory, in bytes.
         * @format int64
         * @example 250790436864
         */
        diskTotalBytes: number;
        /**
         * Space available to an unprivileged process on that filesystem, in bytes.
         * @format int64
         * @example 98765432100
         */
        diskFreeBytes: number;
        /**
         * Container runtime when running inside one ("docker", "podman", "containerd", "kubernetes", "lxc"); empty on bare metal.
         * @example "docker"
         */
        container: string;
        /**
         * Docker version reported by `docker --version` on the host; empty if the docker CLI is not installed/on PATH (including inside Motion Master's own image).
         * @example "27.1.1"
         */
        dockerVersion: string;
      },
      any
    >({
      path: `/api/system-info`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reports the validity window and identity of the certificate file of the server. The server loads that file when it starts, so after `POST /api/cert/refresh` this answer describes the new file while the server serves the old certificate until it restarts. `expiresSoon` trips within 7 days of `notAfter`, so the PWA can prompt the user to refresh. Note that an already-expired certificate blocks the browser from reaching this endpoint at all; the binary self-heals an expired/missing certificate at startup (fetching from the rolling release) and exposes `motion-master update-cert` for manual refresh. Returns 500 if the certificate file cannot be read or parsed.
   *
   * @name GetCert
   * @summary Get the TLS certificate validity window
   * @request GET:/api/cert
   */
  getCert = (params: RequestParams = {}) =>
    this.request<
      {
        /**
         * Filesystem path of the certificate being served.
         * @example "/opt/motion-master/cert.pem"
         */
        path: string;
        /**
         * Subject common name (CN).
         * @example "local.motion-master.synapticon.com"
         */
        subject: string;
        /**
         * The certificate's subjectAltName DNS entries — the hostnames it is valid for, and what a browser actually checks (the CN is legacy and ignored). The bundled certificate covers both the loopback name and the `*.ip.…` wildcard used by off-loopback deployments, so one file serves either. Empty for a certificate with no SAN extension.
         * @example ["local.motion-master.synapticon.com","*.ip.motion-master.synapticon.com"]
         */
        dnsNames: string[];
        /**
         * Issuer common name (CN).
         * @example "R10"
         */
        issuer: string;
        /**
         * Start of the validity window (ISO 8601 UTC).
         * @format date-time
         * @example "2026-05-01T00:00:00Z"
         */
        notBefore: string;
        /**
         * End of the validity window / expiry (ISO 8601 UTC).
         * @format date-time
         * @example "2026-08-01T00:00:00Z"
         */
        notAfter: string;
        /**
         * Whole days until expiry; negative once expired.
         * @example 56
         */
        daysRemaining: number;
        /**
         * Whether the certificate is already past notAfter.
         * @example false
         */
        expired: boolean;
        /**
         * True when expired or within 7 days of notAfter.
         * @example false
         */
        expiresSoon: boolean;
        /** Every certificate present in the served PEM file, leaf first, in chain order (leaf → intermediate(s)). A fullchain PEM usually stops at the intermediate — the root lives in the OS trust store and is not transmitted — but the last entry's `issuer` still names that root. */
        chain: {
          /**
           * Subject common name (CN) of this certificate.
           * @example "local.motion-master.synapticon.com"
           */
          subject: string;
          /**
           * Issuer common name (CN) — the subject of the next link up.
           * @example "R10"
           */
          issuer: string;
          /**
           * Subject organization (O) — the friendly CA name (e.g. "Let's Encrypt") that the short CN does not carry; empty if absent (leaf certs often have no O).
           * @example "Let's Encrypt"
           */
          organization: string;
          /**
           * Issuer organization (O) — names the next link's (or, for the last link, the root's) organization; empty if absent.
           * @example "Internet Security Research Group"
           */
          issuerOrganization: string;
        }[];
      },
      {
        /**
         * Human-readable reason the certificate could not be read.
         * @example "cannot parse PEM certificate: /opt/motion-master/cert.pem"
         */
        error: string;
      }
    >({
      path: `/api/cert`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Downloads a fresh certificate and key from the rolling release, validates the pair (parses, CN matches, not expired, key matches cert), and atomically replaces the certificate and key files that the server uses, wherever they are. The new certificate only takes effect after a restart (the TLS listener loads the certificate once at startup), indicated by `restartRequired` in the response. Use the still-valid proactive case; an already-expired certificate is healed by the binary at startup instead.
   *
   * @name RefreshCert
   * @summary Fetch and install a fresh TLS certificate
   * @request POST:/api/cert/refresh
   */
  refreshCert = (params: RequestParams = {}) =>
    this.request<
      {
        /** @example "/opt/motion-master/cert.pem" */
        path?: string;
        /** @example "local.motion-master.synapticon.com" */
        subject?: string;
        /** @example "R10" */
        issuer?: string;
        /** @format date-time */
        notBefore?: string;
        /** @format date-time */
        notAfter: string;
        /** @example 89 */
        daysRemaining: number;
        /** @example false */
        expired?: boolean;
        /** @example false */
        expiresSoon?: boolean;
        /**
         * Always true — restart Motion Master to serve the new certificate.
         * @example true
         */
        restartRequired: boolean;
      },
      | {
          /** @example "downloaded key does not match certificate" */
          error: string;
        }
      | {
          /** @example "certificate refresh is not configured" */
          error: string;
        }
    >({
      path: `/api/cert/refresh`,
      method: "POST",
      format: "json",
      ...params,
    });
  /**
   * No description
   *
   * @name GetDevice
   * @summary Get a single fieldbus device by bus position
   * @request GET:/api/devices/{slavePosition}
   */
  getDevice = (slavePosition: number, params: RequestParams = {}) =>
    this.request<
      Device,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Constructs the requested fieldbus driver and makes it available for subsequent calls to /api/scan. The body is the `fieldbus` block of the config file, and the same rules check it. The driver defaults to SOEM when omitted. SOEM opens the network adapter. It has no network adapter auto-detect, so a request without `networkAdapter` answers 400. SPoE connects to each drive at scan time. It needs `ipAddresses`, one address per drive, and the list order is the position order.
   *
   * @name Init
   * @summary Initialise the fieldbus driver
   * @request POST:/api/init
   */
  init = (
    data?: {
      /**
       * Fieldbus driver to use
       * @default "soem"
       * @example "soem"
       */
      driver?: "soem" | "spoe";
      /**
       * SOEM only. Name or MAC address of the network adapter. Required for SOEM, because there is no auto-detect. A request without it answers 400.
       * @example "eth0"
       */
      networkAdapter?: string;
      /**
       * SPoE only. One IP address per drive, at least one. The list order is the position order, and a drive that does not answer keeps its position.
       * @example ["192.168.0.10"]
       */
      ipAddresses?: string[];
      /** SPoE only. */
      spoe?: {
        /**
         * Who owns the drive's state. In `monitor` mode a PLC owns it, Motion Master only parametrises and observes, and a state change answers 409. In `control` mode Motion Master owns it.
         * @default "monitor"
         */
        mode?: "monitor" | "control";
        /**
         * Control mode only. The drive faults when no SPoE message arrives for this long. At least 50. Firmware with SPoE protocol 1.0 cannot set it and uses a fixed watchdog.
         * @min 50
         * @default 75
         */
        watchdogMs?: number;
        /**
         * The TCP port of the SPoE server on every drive.
         * @min 1
         * @max 65535
         * @default 8080
         */
        port?: number;
      };
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /** @example true */
        ok: boolean;
      },
      | void
      | {
          /** @example "already initialised — call reset() first" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "FPRD slave 1: wkc=0"
           */
          error: string;
        }
    >({
      path: `/api/init`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Compares the bus with the last scan. Two changes make that scan wrong. A device that resets, for example after a power cycle, loses the station address the scan gave it, and no longer answers at it. A device added to or removed from the chain changes the number of devices on the wire, even when every known device still answers. The server reads the AL state of every scanned device, as `GET /api/devices/state` does, and with SOEM it counts the devices on the wire with one broadcast read. A device that lost its station address still answers a broadcast, so it is counted. Before the first scan, `devicesScanned` is 0, so any device on the wire makes `required` true. A device swapped for another at the same position without a reset is not detected, because it keeps the old address and answers normally.
   *
   * @name GetScanStatus
   * @summary Read whether the bus needs a new scan
   * @request GET:/api/scan
   */
  getScanStatus = (params: RequestParams = {}) =>
    this.request<
      {
        /**
         * True when `unreachable` is not empty, or when `devicesOnWire` is not null and differs from `devicesScanned`.
         * @example true
         */
        required: boolean;
        /**
         * The number of devices on the wire now. Null over SPoE, which cannot count them.
         * @example 3
         */
        devicesOnWire: number | null;
        /**
         * The number of devices the last scan found
         * @example 2
         */
        devicesScanned: number;
        /**
         * Positions whose `reachability` is not `answering`, in position order. `GET /api/devices/state` tells why for each one.
         * @example [2]
         */
        unreachable: number[];
      },
      | {
          /** @example "no driver is open — call POST /api/init first" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/scan`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Scans the fieldbus for slaves and configures their sync managers and FMMUs. Must be called after a successful POST /api/init. With SOEM, slaves remain in INIT state after this call, and state transitions are driven by subsequent API calls. An SPoE drive starts in OP. When a scan finds a device already in SAFEOP or OP, it reads that device's object dictionary and publishes the process image, so the exchange starts with no state change. The dictionary comes from the parameter cache when the cache has it. Otherwise the first read of a drive model takes several seconds. If this step fails, the scan still returns 200 and the server logs a warning. A later state change to SAFEOP or OP maps the image again. An empty bus is a successful scan returning 0 slaves, not an error: the master cannot distinguish a bus with no devices powered from a disconnected one, and the user recovers by powering devices on and scanning again. Without a driver the scan answers 409, and a 500 means that the driver failed. A scan does not wait for work already in flight. A procedure that is running keeps running against the devices it started on, and fails at its next bus transfer. Retained procedure snapshots are discarded, because a position may name different hardware after a scan. A scan frees the recording, the retained process images and the previous device set, so it first waits up to 200 ms for the real-time loop to leave the cycle it is in. If the loop is stalled — a cyclic task that overruns, or severe CPU contention — the scan fails with 500 and changes nothing, rather than freeing memory the loop is still reading. `GET /api/game-loop` shows the stall. The same applies to `POST /api/process-data`, which re-allocates the recorder. `POST /api/reset` never fails this way: it holds the memory back instead and reclaims it later.
   *
   * @name Scan
   * @summary Scan the bus for slaves
   * @request POST:/api/scan
   */
  scan = (params: RequestParams = {}) =>
    this.request<
      {
        /**
         * Number of slaves discovered on the bus (0 if empty/unpowered)
         * @example 3
         */
        slaves: number;
      },
      | {
          /** @example "no driver is open — call POST /api/init first" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/scan`,
      method: "POST",
      format: "json",
      ...params,
    });
  /**
   * @description Tears down all master-side state — unpublishes the process image, frees the recorder, removes all Device objects, and closes the network interface (releasing the NIC). It does not command the slaves to any AL state; the master simply stops talking to the bus. After this returns, POST /api/init and POST /api/scan may be called again. A reset with no driver open also answers 200, because the state it asks for already holds. A reset never fails. When the real-time loop does not leave its cycle within 200 ms, the reset keeps the recorder, the process images and the previous devices in memory instead of freeing them, and the next drain that succeeds frees them.
   *
   * @name Reset
   * @summary Reset the fieldbus driver and clear the device list
   * @request POST:/api/reset
   */
  reset = (params: RequestParams = {}) =>
    this.request<
      {
        /** @example true */
        ok: boolean;
      },
      any
    >({
      path: `/api/reset`,
      method: "POST",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the most recent in-memory log lines as plain text, one entry per line. The ring buffer holds up to 100 000 entries, and a full one answers with several MB, depending on the length of the lines. It holds the lines at `logging.level` of the configuration and above, so at the default `info` it holds no `debug` lines. The log file has its own level, `logging.file.level`, which is `debug` by default.
   *
   * @name GetLog
   * @summary Get recent log output
   * @request GET:/api/log
   */
  getLog = (params: RequestParams = {}) =>
    this.request<string, any>({
      path: `/api/log`,
      method: "GET",
      ...params,
    });
  /**
   * @description Reports what Motion Master knows about the auto-tuning process. The tuning calculations run in a separate executable, which Motion Master starts at startup and reaches over loopback. That executable is downloaded by the install scripts rather than shipped in a release, so a machine may not have it — this endpoint is how a client tells the four cases apart: switched off in the configuration, not installed, installed but would not start, or running. The values are a startup snapshot. `started` says the process answered when Motion Master waited for it, not that it is alive now. Nothing polls it: a call is the honest test, and `POST /api/auto-tuning/run` makes one.
   *
   * @name GetAutoTuning
   * @summary Auto-tuning process status
   * @request GET:/api/auto-tuning
   */
  getAutoTuning = (params: RequestParams = {}) =>
    this.request<AutoTuningStatus, any>({
      path: `/api/auto-tuning`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Forwards the request to the auto-tuning process and returns its reply unchanged. The body is a JSON object with `run`, naming the function, and `data`, holding that function's inputs — the same shape the auto-tuning program takes on its own API. **A rejected input is reported with 200 and an `error` property**, not with a 4xx. The auto-tuning program keeps 4xx and 5xx for a malformed request, an unknown function name, and a routine that threw, so a client tests for `error` in the body rather than relying on the status alone. Motion Master passes both through untouched; only 400, 502 and 503 below are its own. Measurement data travels in the body. `identify_plant_model` takes the chirp measurements as `data.csv` text, and the bode data comes back inline as `bode`, so no file is written and nothing needs a shared filesystem view. The schemas here are a copy of the auto-tuning program's own, taken from version 3.1.1, and they exist so that the generated clients are typed. That program's current description is served verbatim at `GET /api/auto-tuning/swagger.yml`, which is the authority if the two ever disagree.
   *
   * @name RunAutoTuning
   * @summary Run an auto-tuning function
   * @request POST:/api/auto-tuning/run
   */
  runAutoTuning = (data: AutoTuningRunRequest, params: RequestParams = {}) =>
    this.request<
      AutoTuningRunResponse,
      | AutoTuningError
      | {
          error: string;
        }
    >({
      path: `/api/auto-tuning/run`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Serves the OpenAPI document the auto-tuning process carries, fetched from it on each request. The schemas under `/api/auto-tuning/run` above are a copy of these, so this is where to look when a version of the program disagrees with them.
   *
   * @name GetAutoTuningSpec
   * @summary The auto-tuning program's own API description
   * @request GET:/api/auto-tuning/swagger.yml
   */
  getAutoTuningSpec = (params: RequestParams = {}) =>
    this.request<
      string,
      {
        error: string;
      }
    >({
      path: `/api/auto-tuning/swagger.yml`,
      method: "GET",
      ...params,
    });
  /**
   * @description Returns the static catalogue of EtherCAT AL Status Codes defined in ETG.1000.6 §6.4.1. These codes appear in the alStatusCode field of the device state response when an error is present and identify the cause of the state transition failure.
   *
   * @name GetAlStatusCodes
   * @summary List all known AL Status Codes
   * @request GET:/api/meta/al-status-codes
   */
  getAlStatusCodes = (params: RequestParams = {}) =>
    this.request<AlStatusCode[], any>({
      path: `/api/meta/al-status-codes`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the static catalogue of well-known EtherCAT Slave Controller registers from the Beckhoff ESC datasheet (Section II) and ETG.1000.4. Use the address and length fields as inputs to the device register read/write endpoints.
   *
   * @name GetRegisters
   * @summary List all known ESC registers
   * @request GET:/api/meta/esc-registers
   */
  getRegisters = (params: RequestParams = {}) =>
    this.request<EscRegister[], any>({
      path: `/api/meta/esc-registers`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the static catalogue of standard File over EtherCAT (FoE) error codes defined in ETG.1000.6 §5.5.  These codes appear in the FoE ERROR packet sent by the slave when a file transfer fails, and are surfaced in the error message returned by the file read endpoint.  Vendor-specific codes outside the 0x8000 range are not listed here.
   *
   * @name GetFoeErrorCodes
   * @summary List all known FoE error codes
   * @request GET:/api/meta/foe-error-codes
   */
  getFoeErrorCodes = (params: RequestParams = {}) =>
    this.request<FoeErrorCode[], any>({
      path: `/api/meta/foe-error-codes`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the static catalogue of CoE SDO abort codes defined in ETG.1000.6 §5.6.2.7.2, Table 41 (which reproduces the CANopen CiA 301 abort transfer codes).  A slave returns one of these when a mailbox SDO read/write fails; the code is embedded in the error text returned by the SDO endpoints.
   *
   * @name GetSdoAbortCodes
   * @summary List all known CoE SDO abort codes
   * @request GET:/api/meta/sdo-abort-codes
   */
  getSdoAbortCodes = (params: RequestParams = {}) =>
    this.request<SdoAbortCode[], any>({
      path: `/api/meta/sdo-abort-codes`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description The register maps of the two iC-Haus chips inside a Circulo's internal encoder — the reference tables for POST /api/devices/{slavePosition}/procedures/encoder-register-communication, and documentation in their own right. Static: they describe the chips, not any connected device, so no bus and no scan are needed. Two chips, and the iC-MU is the one in charge. The iC-MU is the position encoder proper, a magnetic off-axis absolute chip speaking BiSS-C to the drive. The iC-PVL is a battery-buffered Hall multiturn counter behind it, reached over I2C through the iC-MU rather than directly. The response is a list of register *spaces*, not of registers, because an address alone names nothing: the same iC-PVL address 0x00 is a configuration register in one space and the status register in another, depending on which I2C device id addressed it. Each space says which chip it belongs to and how it is reached. A row is one address, or the range the datasheet prints as one row — `address` and `lastAddress` are equal in the ordinary case. `fields` lists the named pieces of the register, most significant bit first, each with the datasheet's own one-line description; it is empty exactly when `reserved` is true. `layout` is those same fields rendered as the datasheet prints the row, e.g. `GC_M(1:0) | GF_M(5:0)`, derived rather than stored so it cannot disagree with them. `spiOnly` marks the iC-MU's 0x80-0xAF, which is reachable over SPI only and so beyond the drive's register communication service. A field's `bits` is its own bit slice as the register map prints it, not its position within the byte: `GC_M(1:0)` occupies bits 7:6 of address 0x00 and reads "1:0" because those are the field's two bits. A value wider than one register is spread across several, which is why `RESABZ` reads "7:0" at 0x13 and "15:8" at 0x14. Granularity follows each datasheet's own register map. The iC-PVL prints its status registers bit by bit, so those arrive as eight fields; the iC-MU prints its own as `STATUS0(7:0)`, so that is one field. Transcribed from the vendors' datasheets: iC-MU Series Rev B1 (Tables 90 and 91) and iC-PVL Rev F2 (Tables 5, 6 and 7), with descriptions from their CONFIGURATION PARAMETERS indexes and, for the iC-PVL status bytes, its status tables. The prose behind those one-liners is not reproduced.
   *
   * @name GetIcHausRegisters
   * @summary The Circulo internal encoder's register maps
   * @request GET:/api/meta/ic-haus-registers
   */
  getIcHausRegisters = (params: RequestParams = {}) =>
    this.request<
      {
        /** @example "iC-MU" */
        chip: "iC-MU" | "iC-PVL";
        /**
         * The datasheet's own name for the space.
         * @example "CONF, bank 0, addresses 0x00-0x3F"
         */
        name: string;
        /** How the space is reached, which is what decides whether the register communication service can read it at all. */
        addressing: string;
        registers: IcHausRegister[];
      }[],
      any
    >({
      path: `/api/meta/ic-haus-registers`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description The register map of the Integro's internal (Kübler) encoder — the reference table for POST /api/devices/{slavePosition}/procedures/kuebler-register-communication, and documentation in its own right. Static: it describes the encoder type, not any connected device, so it needs no bus and no scan. Transcribed from the vendor's own draft table, then corrected against what the encoder really does: the draft calls four registers not implemented that the encoder calibration sequence reads or writes, and leaves out four more. Each entry carries the width, the access type, whether the encoder implements it, and the vendor's bit definitions verbatim, which for a bit-field register is the only place its meaning is recorded. A register the draft does not document says so in `definition`, because a reader has nowhere else to look. `format` says how to read the assembled value, because signedness is not uniform and one register is not a single number at all: `unsigned`, `signed`, `bitField` (the number means nothing on its own), or `signedHalves` — two signed 16-bit values packed into 32 bits, which register 0x3C is the only case of. `readableInOneCommand` says whether one command can carry the register, since the command's length byte caps at 4 bytes. Every register fits today, so it is true for all of them.
   *
   * @name GetKueblerRegisters
   * @summary The Integro internal encoder's register map
   * @request GET:/api/meta/kuebler-registers
   */
  getKueblerRegisters = (params: RequestParams = {}) =>
    this.request<
      {
        /**
         * Register address, as OS command 19 carries it.
         * @example 48
         */
        address: number;
        /**
         * Width in bits — 8, 16, 32, or 64.
         * @example 32
         */
        bits: number;
        /**
         * The vendor's own name for the register.
         * @example "Absolute position ST"
         */
        name: string;
        /** @example "ro" */
        access: "ro" | "wo" | "rw";
        /**
         * Whether the encoder implements it, per the vendor's draft.
         * @example true
         */
        implemented: boolean;
        /**
         * How to read the assembled value.
         * @example "unsigned"
         */
        format: "unsigned" | "signed" | "bitField" | "signedHalves";
        /**
         * The vendor's bit definitions, clauses joined with "; ".
         * @example "Left aligned 32 bit singleturn position"
         */
        definition: string;
        /**
         * False only for the 64-bit register, which exceeds the command's 4-byte length field.
         * @example true
         */
        readableInOneCommand: boolean;
      }[],
      any
    >({
      path: `/api/meta/kuebler-registers`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the static catalogue of CoE mailbox error codes defined in ETG.1000.4, Table 30 ("Error Reply Service Data").  A slave returns one of these when the mailbox layer (below a specific protocol such as CoE/FoE) rejects a transfer; the code is embedded in the error text the mailbox endpoints return.
   *
   * @name GetMailboxErrorCodes
   * @summary List all known CoE mailbox error codes
   * @request GET:/api/meta/mailbox-error-codes
   */
  getMailboxErrorCodes = (params: RequestParams = {}) =>
    this.request<MailboxErrorCode[], any>({
      path: `/api/meta/mailbox-error-codes`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the data type codes that the server knows, sorted by code. The codes come from ETG.1000.6 Table 64 and ETG.1020 Tables 119 to 121. The two documents disagree about 0x000B: ETG.1000.6 names it UNICODE_STRING, and ETG.1020 names it ARRAY_OF_UINT and gives UNICODE_STRING the code 0x0268. The list keeps the ETG.1000.6 meaning of 0x000B and names 0x0268 WSTRING. The list is the same on every call, and the route does not touch the bus.
   *
   * @name GetObjectDataTypes
   * @summary List the data types of the CoE object dictionary
   * @request GET:/api/meta/object-data-types
   */
  getObjectDataTypes = (params: RequestParams = {}) =>
    this.request<ObjectDataTypeInfo[], any>({
      path: `/api/meta/object-data-types`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Rebuilds the parameter list of the device at `slavePosition`. The definitions come from one of three sources. A device without CoE gets them from the process data objects in its SII. Otherwise, when the parameter cache holds a file for the vendor ID, the product code and the firmware version (0x100A) of the device, the definitions come from that file and no object dictionary is read. Otherwise the server reads the whole CoE object dictionary with the SDO Information service and writes the definitions to the parameter cache, unless an entry was not read. On a fully populated drive that read takes several seconds. When the ESI cache holds the ESI of the device, the server then adds the description and the options of each entry from it, and the unit, the default, the minimum and the maximum where CoE gave none. The device must be in PREOP, SAFEOP, or OP (mailbox communication active). When `readValues=true` each entry is additionally read via SDO upload and the decoded value is stored on the parameter. An entry that fails to read keeps the value of an earlier read with `syncState` `stale`, or the type-appropriate default with `syncState` `unknown`, and the call still succeeds. Check `syncState` to find the entries that were not read.
   *
   * @name InitializeDeviceParameters
   * @summary Initialise the parameter list for a device from its object dictionary
   * @request POST:/api/devices/{slavePosition}/parameters/init
   */
  initializeDeviceParameters = (
    slavePosition: number,
    query?: {
      /**
       * When `true`, perform an SDO upload for every entry and decode the value.  Defaults to `false` — only schema (name, type, access) is populated.
       * @default false
       */
      readValues?: boolean;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      DeviceParameter[],
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/parameters/init`,
      method: "POST",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Reads the value of every readable entry in the parameter list of the device at `slavePosition`, and returns the list ordered by `(index, subindex)`. The list itself stays as it is. To build it again, use `POST /api/devices/{slavePosition}/parameters/init`. Each value comes from one of two places: - A PDO-mapped entry comes from the process image while the device exchanges process data. - Every other entry is read by SDO. A record or an array is read with one Complete Access upload when the device supports it and `parameters.useCompleteAccess` is on. Write-only entries are skipped. An entry that fails to read keeps its value, and a `synced` entry becomes `stale`. The call still answers 200, so check `syncState` to find the entries that were not read.
   *
   * @name ReadAllDeviceParameterValues
   * @summary Read the value of every parameter of a device, and keep the list
   * @request POST:/api/devices/{slavePosition}/parameters/read
   */
  readAllDeviceParameterValues = (
    slavePosition: number,
    params: RequestParams = {},
  ) =>
    this.request<
      DeviceParameter[],
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/parameters/read`,
      method: "POST",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the parameter list that the server holds for the device at `slavePosition`. The entries are ordered ascending by `(index, subindex)`. The route does not touch the bus. Each `value` is the last known value, and its `syncState` tells how fresh it is. These calls fill the list: - `POST /api/devices/{slavePosition}/parameters/init`. - The automatic read when the device reaches PREOP, SAFEOP or OP, or when a scan finds it in one of these states. The setting `parameters.readObjectDictionaryOnPreop` turns it on, and it is on by default. - `POST /api/monitorings` with an object of a device that has no list yet. A device without CoE gets its list from the PDO categories of its SII. The list is empty until one of these calls succeeds. When the automatic read fails, `parametersUnavailable` of the device in `GET /api/devices` is true.
   *
   * @name GetDeviceParameters
   * @summary Get the parameter list of a device, with no bus access
   * @request GET:/api/devices/{slavePosition}/parameters
   */
  getDeviceParameters = (slavePosition: number, params: RequestParams = {}) =>
    this.request<
      DeviceParameter[],
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/parameters`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reads one parameter of the device at `slavePosition`, and returns the whole `DeviceParameter`: the value with its definition and `syncState`. `source` says where the value comes from: - `auto`, the default, reads the device. A PDO-mapped entry comes from the process image while the device exchanges process data. Every other entry is read by SDO. A device in INIT or BOOT has no mailbox, so `auto` answers 409 there. A write-only entry answers 400. - `cache` returns the value that the server holds, with no bus access. The answer carries no `fieldbus` metric in `Server-Timing`. `GET /api/devices/{slavePosition}/sdo/{index}/{subindex}` reads by SDO only, and returns the raw bytes.
   *
   * @name ReadDeviceParameterValue
   * @summary Read a single parameter value (PDO-aware, with optional cache-only mode)
   * @request GET:/api/devices/{slavePosition}/parameters/{index}/{subindex}
   */
  readDeviceParameterValue = (
    slavePosition: number,
    index: number,
    subindex: number,
    query?: {
      /**
       * `auto`, the default, reads the device. `cache` returns the value that the server holds, with no bus access. Any other value answers 400.
       * @default "auto"
       */
      source?: "auto" | "cache";
    },
    params: RequestParams = {},
  ) =>
    this.request<
      DeviceParameter,
      | void
      | ErrorBody
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/parameters/${index}/${subindex}`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Writes one parameter of the device at `slavePosition`. The value is converted to the parameter's declared data type, then routed: staged into the process image when the device is exchanging and the object is output (RxPDO) mapped — sent on the next cycle — otherwise written via an SDO download. A device in INIT or BOOT has no mailbox, so it answers 409 there, and nothing is written. This is the endpoint to set a target (e.g. target torque 0x6071) or the operation mode (0x6060): it knows which objects are PDO-mapped and stages them into the process data, falling back to SDO transparently. Returns the updated `DeviceParameter` (with the converted value and resulting sync state). A value the data type cannot hold is refused with 400, and nothing is written. That is a number outside the limits of an integer type (300 or -1 for an UNSIGNED8), a number with a fraction for an integer type, or a number outside the range of a REAL32. Every value that fits the data type is sent unchanged, even one outside the object's documented range, because the drive decides whether a value is valid. A string longer than its object is sent unchanged too, and the server logs a warning. To send arbitrary bytes, use `writeSdo`. Both `index` and `subindex` accept decimal or hexadecimal notation; prefix with `0x` for hex.
   *
   * @name WriteDeviceParameterValue
   * @summary Write a single parameter value (PDO-aware)
   * @request PUT:/api/devices/{slavePosition}/parameters/{index}/{subindex}
   */
  writeDeviceParameterValue = (
    slavePosition: number,
    index: number,
    subindex: number,
    data: {
      /**
       * The value to set. The server converts it to the declared type of the parameter. `ParameterValue` says which JSON type each `dataType` uses.
       * @example 100
       */
      value: ParameterValue;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      DeviceParameter,
      | void
      | ErrorBody
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/parameters/${index}/${subindex}`,
      method: "PUT",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Reads `length` bytes from the ESC register at `address` on the slave at `slavePosition` using a Configured-Address Read (FPRD) datagram. `address` takes decimal or hex, such as `272` or `0x0110` for DL Status.
   *
   * @name ReadRegister
   * @summary Read bytes from an ESC register
   * @request GET:/api/devices/{slavePosition}/registers/{address}
   */
  readRegister = (
    slavePosition: number,
    address: number,
    query: {
      /**
       * Number of bytes to read
       * @min 1
       * @example 2
       */
      length: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * Register bytes in ascending address order
         * @example [65,0]
         */
        data: number[];
      },
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/registers/${address}`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Writes bytes to the ESC register at `address` on the slave at `slavePosition` using a Configured-Address Write (FPWR) datagram. `address` takes decimal or hex, such as `272` or `0x0110` for DL Status.
   *
   * @name WriteRegister
   * @summary Write bytes to an ESC register
   * @request POST:/api/devices/{slavePosition}/registers/{address}
   */
  writeRegister = (
    slavePosition: number,
    address: number,
    data: {
      /**
       * Bytes to write in ascending address order
       * @example [1,0]
       */
      data: number[];
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /** @example true */
        ok: boolean;
      },
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/registers/${address}`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Reads the process-data watchdog timeout the slave at `slavePosition` is configured with, decoded from the watchdog divider (0x0400) and process-data watchdog time (0x0420) ESC registers. This is the configured timeout itself, not the expiration counter exposed by `GET /api/devices/diagnostics`. A device in OP that misses process data past this timeout faults itself to SAFEOP+error; raising it lets a device tolerate the brief PDO pause of a whole-bus re-map.
   *
   * @name GetProcessDataWatchdog
   * @summary Read the process-data (sync-manager) watchdog configuration
   * @request GET:/api/devices/{slavePosition}/watchdog
   */
  getProcessDataWatchdog = (
    slavePosition: number,
    params: RequestParams = {},
  ) =>
    this.request<
      ProcessDataWatchdog,
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/watchdog`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Sets the process-data watchdog timeout of the slave at `slavePosition`, writing the process-data watchdog time register (0x0420). The device's watchdog divider (0x0400) is left untouched (it is shared with the PDI watchdog), so the achieved timeout is rounded to that divider's tick base — the response reports the value actually programmed. A `timeoutMs` of 0 disables the watchdog, and the device may then stay in OP when its outputs stop. The write persists across re-maps and re-scans until the ESC reloads EEPROM (power cycle). A new timeout applies at once, but enable a disabled watchdog before the step to OP: a SOMANET Circulo that enters OP with the watchdog disabled ignores it until the next step from SAFEOP to OP.
   *
   * @name SetProcessDataWatchdog
   * @summary Set the process-data (sync-manager) watchdog timeout
   * @request PUT:/api/devices/{slavePosition}/watchdog
   */
  setProcessDataWatchdog = (
    slavePosition: number,
    data: {
      /**
       * Desired watchdog timeout in milliseconds; 0 disables the watchdog
       * @format double
       * @min 0
       * @max 2147483647
       * @example 200
       */
      timeoutMs: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      ProcessDataWatchdog,
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/watchdog`,
      method: "PUT",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Reads the PDO mapping of the slave at `slavePosition`, grouped by mapping object: the sync-manager assignment (0x1C12 outputs / 0x1C13 inputs) and, for each assigned mapping object (0x16xx / 0x1Axx), its `pdoIndex` and ordered entries. `outputs` are RxPDO objects (master→slave), `inputs` are TxPDO objects (slave→master). Each entry carries its derived `bitOffset` within the direction's window. This is the grouped, round-trippable counterpart of the flat, whole-bus `GET /api/process-image`. The mapping of a device with CoE is read over SDO on every call, so the device must be in PREOP, SAFEOP or OP. In INIT and BOOT it has no mailbox, and the answer is 409. A device without CoE, such as an I/O terminal, has a fixed mapping in its SII EEPROM. It is read from there in every AL state, and `origin` is then `sii`. Such a mapping cannot be written.
   *
   * @name GetDevicePdoMapping
   * @summary Read a device's PDO mapping grouped by object
   * @request GET:/api/devices/{slavePosition}/pdo-mapping
   */
  getDevicePdoMapping = (slavePosition: number, params: RequestParams = {}) =>
    this.request<
      PdoMapping,
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/pdo-mapping`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reconfigures the PDO mapping of the slave at `slavePosition` over CoE: both directions' sync-manager assignment (0x1C12 outputs / 0x1C13 inputs) and the referenced mapping objects (0x16xx / 0x1Axx). `outputs` are RxPDO objects (master→slave), `inputs` are TxPDO objects (slave→master); the array order is the sync-manager assignment order, which fixes each object's position in the process image. Both directions must be present — an empty array clears that sync manager's assignment. **The device must be in PREOP.** The mapping and assignment objects are writable only in PREOP; in SAFEOP/OP the sync managers are active and the slave rejects the write, and INIT/BOOT have no CoE mailbox. Take the device to PREOP through INIT with `POST /api/devices/state/restart`, call this, then transition it back to SAFEOP/OP with `POST /api/devices/state/transition`. The step to SAFEOP maps the process image of the whole bus again, from the new mapping. Do not step the device down from SAFEOP or OP to PREOP: some firmware of the SOMANET Integro then refuses the write with SDO abort 0x08000000. The write follows the CoE ordering rule (clear assignment, rewrite each mapping object, then re-assign), and is read back and verified. A device can have a PDO with fixed entries, such as the safety PDOs 0x1700 and 0x1B00 of a Circulo with a Safe Motion Module. Such a PDO can be assigned, but a request with other entries for it answers 500. The server makes up to 3 attempts. After a 500, the device can hold a part of the new mapping, or no assignment at all. It stays in PREOP. Write a mapping again before the device goes to SAFEOP. The response is the device's grouped read-back mapping (same shape as GET), whose `bitOffset` values are derived by the device (the request omits them). This endpoint does not itself change the AL state or re-map the process image.
   *
   * @name WriteDevicePdoMapping
   * @summary Rewrite a device's PDO mapping (CoE)
   * @request PUT:/api/devices/{slavePosition}/pdo-mapping
   */
  writeDevicePdoMapping = (
    slavePosition: number,
    data: PdoMappingRequest,
    params: RequestParams = {},
  ) =>
    this.request<
      PdoMapping,
      | ErrorBody
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/pdo-mapping`,
      method: "PUT",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Returns the drive's current control state — the decoded state-machine state, the raw status (0x6041) and control (0x6040) words, and the active operation mode (display object 0x6061). The values are read live (from the process image when the device is exchanging, else over SDO), so poll this to drive a motion UI. Only valid for a CiA402 device (see the isCia402 flag on GET /api/devices).
   *
   * @name GetCia402Status
   * @summary Read a device's CiA402 control snapshot
   * @request GET:/api/devices/{slavePosition}/cia402
   */
  getCia402Status = (slavePosition: number, params: RequestParams = {}) =>
    this.request<
      Cia402Status,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/cia402`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Every operation mode the device has, standard and manufacturer-specific, with what the drive says about each. The standard modes are CiA402's (ETG.6010 §6.8.1) and carry the bit of "Supported drive modes" (0x6502) that advertises them, decoded into `supported`. The manufacturer modes are the vendor's own — the negative half of 0x6060 — and are listed only for a device whose vendor this server knows; their `supported` is null, because 0x6502 reserves bits 16-31 for the vendor without defining them, so a drive has no way to advertise one that a master could read. That null means "the drive does not say", not "no". Read this once per device and cache it: it is a static property of the firmware, and the one thing that makes a negative value of 0x6061 nameable rather than "Unknown".
   *
   * @name GetOperationModes
   * @summary List a device's operation modes
   * @request GET:/api/devices/{slavePosition}/operation-modes
   */
  getOperationModes = (slavePosition: number, params: RequestParams = {}) =>
    this.request<
      OperationModes,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/operation-modes`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Writes the requested operation mode to 0x6060, waits until the drive shows it in 0x6061, and returns the control snapshot. A 200 means the drive runs in the mode: the operationMode of the response is the requested mode. A drive takes a new mode some cycles after the write, so the server reads 0x6061 again until it shows the mode, for up to 200 ms. A drive that does not take the mode in that time is answered with 409, which names the mode 0x6061 shows and the drive's error code from 0x603F when it has one. Mode 0 asks for no mode, so there is nothing to wait for, and it returns after the write. Any value object 0x6060 can hold is accepted, standard or manufacturer-specific — the negative half of that range belongs to the vendor, so a SOMANET's diagnostics (-2) or system identification (-4) go through here like any other. Whether a given drive has the mode is the drive's answer: a 409 when it does not take it. GET /api/devices/{slavePosition}/operation-modes is what lists the modes beforehand.
   *
   * @name SetCia402OperationMode
   * @summary Set a device's CiA402 operation mode
   * @request POST:/api/devices/{slavePosition}/cia402/mode
   */
  setCia402OperationMode = (
    slavePosition: number,
    data: {
      /**
       * Operation mode to request (the 0x6060 value). Standard modes are 0 NoMode, 1 Profile Position, 2 Velocity, 3 Profile Velocity, 4 Profile Torque, 6 Homing, 7 Interpolated Position, 8 Cyclic Sync Position, 9 Cyclic Sync Velocity, 10 Cyclic Sync Torque, 11 Cyclic Sync Torque with Commutation Angle; negative values are the vendor's.
       * @min -128
       * @max 127
       * @example 9
       */
      mode: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      Cia402Status,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/cia402/mode`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Walks the CiA402 device-control state machine to the state you name, issuing whatever transitions that takes and re-reading the drive between each — so multi-hop paths are ordinary: Switch On Disabled up to Operation Enabled, Quick Stop Active back down to Ready To Switch On. Starting from Fault begins with a fault reset, and a fault whose cause is still present is reported as such (with the drive's 0x603F error code) rather than as a timeout. Only the five states a master can command are accepted. Not Ready To Switch On, Fault Reaction Active and Fault are entered by the drive itself and are rejected as a bad request. **Asking for Operation Enabled while the drive is in Quick Stop Active leaves that quick stop** (CiA402 transition 16), because naming the destination is an explicit instruction to go there. The "enable" command on the sibling endpoint deliberately does not, so a procedure preparing a drive cannot undo somebody's stop by accident. The device must be exchanging process data for any of this to progress — the statusword has to update between polls, and the firmware refuses Operation Enabled unless master communication is live. Returns the resulting control snapshot.
   *
   * @name TransitionToCia402State
   * @summary Bring a drive to a CiA402 state
   * @request POST:/api/devices/{slavePosition}/cia402/state
   */
  transitionToCia402State = (
    slavePosition: number,
    data: {
      /**
       * The state to bring the drive to.
       * @example "OperationEnabled"
       */
      state:
        | "SwitchOnDisabled"
        | "ReadyToSwitchOn"
        | "SwitchedOn"
        | "OperationEnabled"
        | "QuickStopActive";
    },
    params: RequestParams = {},
  ) =>
    this.request<
      Cia402Status,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/cia402/state`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Drives the CiA402 device-control state machine. "enable" walks every intermediate transition to Operation Enabled (clearing a fault first if needed); "disable" goes to Switch On Disabled; "quickStop" triggers a quick stop; "faultReset" clears a latched fault. The device must be exchanging process data for "enable" to make progress. Returns the resulting control snapshot. Use POST /api/devices/{slavePosition}/cia402/state to name a destination instead of an action — it reaches states these four cannot, and it is the one that will leave a quick stop. "enable" here deliberately will not.
   *
   * @name RunCia402Command
   * @summary Run a CiA402 state-machine command
   * @request POST:/api/devices/{slavePosition}/cia402/command
   */
  runCia402Command = (
    slavePosition: number,
    data: {
      /**
       * The state-machine action to perform.
       * @example "enable"
       */
      command: "enable" | "disable" | "quickStop" | "faultReset";
    },
    params: RequestParams = {},
  ) =>
    this.request<
      Cia402Status,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/cia402/command`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Writes the one setpoint that matches the active operation mode — target position (0x607A, INTEGER32) in PP/CSP, target velocity (0x60FF, INTEGER32) in PV/CSV, or target torque (0x6071, INTEGER16, per-mille of rated) in PT/CST. All are signed: negative values command reverse motion or regenerative torque. Routes through the live process image when the object is PDO-mapped and the device is exchanging, else an SDO download.
   *
   * @name SetCia402Target
   * @summary Set a CiA402 cyclic setpoint (target)
   * @request POST:/api/devices/{slavePosition}/cia402/target
   */
  setCia402Target = (
    slavePosition: number,
    data: {
      /**
       * Which setpoint to write (pick the one matching the active mode).
       * @example "velocity"
       */
      target: "position" | "velocity" | "torque";
      /**
       * The setpoint value in the object's own units (signed). For torque it is per-mille of rated and is narrowed to INTEGER16.
       * @example 1000
       */
      value: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      void,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/cia402/target`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      ...params,
    });
  /**
   * @description Copies the actual value into the target of one kind: position actual value (0x6064) into target position (0x607A), velocity actual value (0x606C) into target velocity (0x60FF), or torque actual value (0x6077) into target torque (0x6071). Without `kind` the pair is the one the active operation mode (0x6061) acts on. A drive holds its actual position only until the first setpoint reaches it. In CSP the master sends 0x607A every cycle, so a drive enabled with a stale target position steps to it at once, and that step can pull the supply down. Call this before you enable a drive in CSP. Motion Master never does it on its own: an enable writes the controlword and nothing else.
   *
   * @name SetCia402TargetToActual
   * @summary Set a CiA402 target to its actual value
   * @request POST:/api/devices/{slavePosition}/cia402/target/actual
   */
  setCia402TargetToActual = (
    slavePosition: number,
    query?: {
      /**
       * Which pair to copy. Omit it to copy the pair of the active operation mode.
       * @example "position"
       */
      kind?: "position" | "velocity" | "torque";
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * The pair that was copied.
         * @example "position"
         */
        kind: "position" | "velocity" | "torque";
        /**
         * The value written, in the object's own units. Torque is per mille of rated, widened from INTEGER16.
         * @example 123456
         */
        value: number;
      },
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/cia402/target/actual`,
      method: "POST",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Returns every procedure available on the device, each with its descriptor and the state of its current or last run. One request is enough to render a whole per-device procedures view: the descriptor carries the title, description and caveats to display, and the snapshot says whether anything is running or how the last run went. The list is per device, not global — a procedure is offered only where it applies, so a third-party slave reports an empty list rather than controls that could only ever fail. A procedure that has never run reports an idle snapshot (`status` `idle`, `runCount` 0, every step `idle`), so every entry has the same shape.
   *
   * @name ListProcedures
   * @summary List the procedures a device supports
   * @request GET:/api/devices/{slavePosition}/procedures
   */
  listProcedures = (slavePosition: number, params: RequestParams = {}) =>
    this.request<
      ProcedureListing[],
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/procedures`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Starts the named procedure and returns as soon as the run is under way — this does **not** wait for it to finish. Poll `GET` on the same path for its outcome, or `DELETE` to cancel it. The request body carries the procedure's parameters, and each descriptor from `GET /api/devices/{slavePosition}/procedures` reports its own in `parameters` — name, type, bounds, default, and whether it is required — which is enough to build a form for any procedure without hard-coding one per name. A procedure that takes no parameters may be started with no body. Only one procedure may run on a device at a time; a second start is refused with 409 while the first is in flight. Most procedures require an active mailbox, so the device must be in PREOP, SAFEOP or OP. A run the drive answers with an error is not a failure of *this* request — it is reported in the snapshot as a failed run.
   *
   * @name StartProcedure
   * @summary Start a procedure on a device
   * @request POST:/api/devices/{slavePosition}/procedures/{procedureName}
   */
  startProcedure = (
    slavePosition: number,
    procedureName: string,
    data?: ProcedureRequest,
    params: RequestParams = {},
  ) =>
    this.request<ProcedureSnapshot, void | ErrorBody>({
      path: `/api/devices/${slavePosition}/procedures/${procedureName}`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Returns the current run, or the last one to have finished. This is the whole progress surface — there is no push channel — and polling it is lossless: every finished step keeps its terminal status and value, so a step that both starts and completes between two polls is still reported as succeeded. A polling loop is `while status == "running"`. A procedure that has never run is not an absence: it reports an idle snapshot built from the procedure's step template, so a client renders one shape and needs no empty-state branch. The snapshot is retained after a run ends, so a client that reconnects (or a user returning to a page) sees how the last run went. It is dropped when the device set is rebuilt by a scan or reset, because bus positions may then name different hardware.
   *
   * @name GetProcedure
   * @summary Read the state of a procedure on a device
   * @request GET:/api/devices/{slavePosition}/procedures/{procedureName}
   */
  getProcedure = (
    slavePosition: number,
    procedureName: string,
    params: RequestParams = {},
  ) =>
    this.request<ProcedureSnapshot, void | ErrorBody>({
      path: `/api/devices/${slavePosition}/procedures/${procedureName}`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Asks the running procedure to stop and returns immediately. Where the procedure is waiting on the drive it also tells the drive to abort (for an OS command, 0x1024 = 3), so a run that is waiting stops when asked rather than carrying on to completion. The run then finishes with status `cancelled`. This cancels the *run*, not the record: the snapshot remains and reports how far it got.
   *
   * @name CancelProcedure
   * @summary Cancel a running procedure on a device
   * @request DELETE:/api/devices/{slavePosition}/procedures/{procedureName}
   */
  cancelProcedure = (
    slavePosition: number,
    procedureName: string,
    params: RequestParams = {},
  ) =>
    this.request<void, void | ErrorBody>({
      path: `/api/devices/${slavePosition}/procedures/${procedureName}`,
      method: "DELETE",
      ...params,
    });
  /**
   * @description Reports both encoder configuration records, 0x2110 (encoder 1) and 0x2112 (encoder 2), and the encoder each controller uses: position control from 0x2012:09, velocity control from 0x2011:05, commutation from 0x2010:0C. A record whose type is `none` is still listed, because the controller fields refer to the ordinal. Read this to learn what one revolution is in position counts. A position in 0x6064 or 0x607A is in counts of the position encoder, unscaled by the gear ratio (0x6091), so one revolution of that encoder is its `resolution`. The feed constant (0x6092) is not applied here.
   *
   * @name GetEncoders
   * @summary Read a SOMANET drive's encoders and which controller uses which
   * @request GET:/api/devices/{slavePosition}/encoders
   */
  getEncoders = (slavePosition: number, params: RequestParams = {}) =>
    this.request<
      Encoders,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/encoders`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reports the brake objects (0x2004) that decide what a release or engage will do: its current state, the release strategy, the pull time and the pull/hold voltages. Read this before commanding the brake. `softwareControllable` is false when the release strategy is `manualOutputVoltage`, meaning the firmware does not drive the brake at all and both commands below are no-ops. `releaseMovesShaft` is true for a pin brake, whose release procedure turns the motor to lift the load off the pin.
   *
   * @name GetBrake
   * @summary Read a drive's brake configuration and state
   * @request GET:/api/devices/{slavePosition}/brake
   */
  getBrake = (slavePosition: number, params: RequestParams = {}) =>
    this.request<
      BrakeState,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/brake`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reads the files the `hrd-streaming` procedure recorded, concatenates them in order and decodes them into samples. Run that procedure first; this endpoint only reads what is already on the drive. **`data` is required and must match what was recorded.** Nothing on the drive says which signal its files hold, so the wrong selection reinterprets the same bytes as a different layout and returns plausible nonsense. The procedure's `configure-stream` step reports the selection it used for exactly this reason. Samples travel positionally — `columns` names the fields of each row, once, the way a monitoring topic ships its parameter order once — because a full recording is up to ten thousand rows. `trailingBytes` is what was left over past the last whole sample: the drive allocates its files in fixed-size blocks, so a recording that does not fill the last block ends in padding rather than data. Answers **JSON or CSV**, chosen by the `Accept` header. CSV is the same numbers in the same column order, one header row then one row per sample — a file to open in a spreadsheet rather than JSON to read, which for ten thousand rows is usually what is wanted. Values are decoded, not raw: `velocityRpm` is converted out of the file's Q15 fixed point (exactly — multiply by 32768 to recover the stored integer), while `torquePermil` and the encoder's `raw` word are the file's own values. Blocks for the transfer, which is up to five 8 KB FoE reads plus the listing.
   *
   * @name ReadHrdRecording
   * @summary Read back a drive's high resolution data recording
   * @request GET:/api/devices/{slavePosition}/hrd
   */
  readHrdRecording = (
    slavePosition: number,
    query: {
      /**
       * Which layout the files hold — the same selection the recording was made with.
       * @example "encoder-raw"
       */
      data: "encoder-raw" | "system-identification";
    },
    params: RequestParams = {},
  ) =>
    this.request<
      HrdRecording,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/hrd`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Writes "disengaged" to the brake state object (0x2004:07) and waits the drive's pull time (0x2004:03) plus `settle` before answering, because the firmware blocks motion — and motion-related OS commands — until the pull time expires. Answers with the brake state read back. **The release only actually happens while the drive is in OP ENABLED.** In any other state the write merely energises the brake output (phase D). Note also that entering OP ENABLED releases the brake automatically in normal operation but **not** in diagnostics mode, where the master owns the brake — which is why a diagnostics procedure has to call this. **On a pin brake this moves the shaft**: the controller raises current progressively until the load has lifted off the pin by the minimum displacement (0x2004:08), reversing direction if it reaches the current ceiling (0x2004:09, a percentage of rated current) first. Check `releaseMovesShaft` on `GET .../brake`. Brake release is open-loop — nothing confirms the brake let go — so the wait is the only margin there is. A brake whose release strategy is `manualOutputVoltage` is left alone and the returned state says so; that is not an error. **A released brake stays released**: nothing re-engages it for you, so on a vertical or loaded axis engage it again when you are done.
   *
   * @name ReleaseBrake
   * @summary Release (disengage) a drive's brake
   * @request POST:/api/devices/{slavePosition}/brake/release
   */
  releaseBrake = (
    slavePosition: number,
    query?: {
      /**
       * Extra wait in milliseconds on top of the drive's pull time. Size it for the machine — release is open-loop, so this is the only margin between "commanded" and "assumed released".
       * @min 0
       * @default 50
       * @example 50
       */
      settle?: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      BrakeState,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/brake/release`,
      method: "POST",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Writes "engaged" to the brake state object (0x2004:07) and waits `settle` before answering with the brake state read back. There is no pull time on the way in — a brake is spring-engaged, so engaging it is the removal of voltage — so the wait is only `settle`. As with release, a brake whose release strategy is `manualOutputVoltage` is left alone and the returned state says so.
   *
   * @name EngageBrake
   * @summary Engage a drive's brake
   * @request POST:/api/devices/{slavePosition}/brake/engage
   */
  engageBrake = (
    slavePosition: number,
    query?: {
      /**
       * How long to wait in milliseconds after commanding the brake before answering.
       * @min 0
       * @default 50
       * @example 50
       */
      settle?: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      BrakeState,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/brake/engage`,
      method: "POST",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Reads object `index:subindex` of the device at `slavePosition` with a CoE SDO upload, and returns the bytes as the device sends them, little-endian. The read needs no parameter list, applies no data type, and changes no cached value. A device in INIT or BOOT has no mailbox, so it answers 409, and nothing is read. `GET /api/devices/{slavePosition}/parameters/{index}/{subindex}` returns the value decoded by its data type, and reads a PDO-mapped entry from the process image.
   *
   * @name ReadSdo
   * @summary Read the raw bytes of an object dictionary entry (CoE SDO upload)
   * @request GET:/api/devices/{slavePosition}/sdo/{index}/{subindex}
   */
  readSdo = (
    slavePosition: number,
    index: number,
    subindex: number,
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * Object bytes as transferred by the SDO upload
         * @example [0,0,0,0]
         */
        data: number[];
      },
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/sdo/${index}/${subindex}`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Writes the bytes in `data` to object `index:subindex` of the device at `slavePosition` with a CoE SDO download. The bytes are sent unchanged, in the order given, so a value of more than one byte is given little-endian. The server does not check the bytes against the object. The write needs no parameter list and applies no data type. The device can refuse the bytes with an SDO abort, which answers 500. A device in INIT or BOOT has no mailbox, so it answers 409, and nothing is written. The cached value of the object does not take the bytes. After a successful write, a `synced` cached value becomes `stale`, because the device may now hold something else. Read the parameter again to see the value the device holds. `PUT /api/devices/{slavePosition}/parameters/{index}/{subindex}` writes a value that the server encodes by the data type of the object.
   *
   * @name WriteSdo
   * @summary Write raw bytes to an object dictionary entry (CoE SDO download)
   * @request PUT:/api/devices/{slavePosition}/sdo/{index}/{subindex}
   */
  writeSdo = (
    slavePosition: number,
    index: number,
    subindex: number,
    data: {
      /**
       * The bytes to write, sent unchanged. The server does not check their count.
       * @example [100,0,0,0]
       */
      data: number[];
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /** @example true */
        ok: boolean;
      },
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/sdo/${index}/${subindex}`,
      method: "PUT",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Lists what the device holds — firmware images, the ESI, logs, configuration and any high resolution data recording — with the size it reports for each. **Vendor-specific despite reading like a filesystem listing.** EtherCAT defines no directory service, so SOMANET firmware serves its own as a pseudo-file (`fs-getlist`) read over FoE. A device that is not a SOMANET drive is refused rather than probed. `byteCount` is absent when the device reported a name without a size, which is a formatting quirk of one entry rather than a reason to hide the file.
   *
   * @name ListDeviceFiles
   * @summary List the files stored on a device
   * @request GET:/api/devices/{slavePosition}/files
   */
  listDeviceFiles = (slavePosition: number, params: RequestParams = {}) =>
    this.request<
      DeviceFile[],
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/files`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reads and decodes the device's `.hardware_description` file over FoE — its product id and revision, serial number, the components it is built from, and the assembly it was packaged into. It is also the only source of the descriptor that decides which firmware belongs on the device, which is what most callers want it for (see `/api/devices/{slavePosition}/firmware-compatibility`). **Readable in BOOT as well as PREOP and above.** The bootloader deliberately allows this one file, which is what lets a compatibility check work on a drive a failed install left stranded there — precisely when knowing whether the package was the right one matters most.
   *
   * @name GetDeviceHardwareDescription
   * @summary Read what a device says it is
   * @request GET:/api/devices/{slavePosition}/hardware-description
   */
  getDeviceHardwareDescription = (
    slavePosition: number,
    params: RequestParams = {},
  ) =>
    this.request<
      HardwareDescription,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/hardware-description`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reads and decodes the device's `.variant` file over FoE — which features the Integro was licensed with. **A 404 is the ordinary answer for most devices.** Only Integro drives carry this file, so the resource being absent is normal rather than a problem. Its one property that matters beyond inspection is `fieldbusProtocol`, which the hardware description deliberately does not carry and a full firmware descriptor ends with.
   *
   * @name GetDeviceIntegroVariant
   * @summary Read a device's Integro variant file
   * @request GET:/api/devices/{slavePosition}/variant
   */
  getDeviceIntegroVariant = (
    slavePosition: number,
    params: RequestParams = {},
  ) =>
    this.request<IntegroVariant, void | ErrorBody>({
      path: `/api/devices/${slavePosition}/variant`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reads and decodes the drive's `plant_model.csv` over FoE: the transfer function from torque in Nm to velocity in rad/s that the `plant-identification` procedure fitted, and the chirp it was identified with. Controller and notch filter auto-tuning compute from this model. **A 404 is the answer for a drive that was never identified.** The file is written by the procedure and by nothing else, so its absence is a state rather than a problem. The Bode data is not in the file; it is in the result of the run that produced the model.
   *
   * @name GetDevicePlantModel
   * @summary Read the plant model stored on a drive
   * @request GET:/api/devices/{slavePosition}/plant-model
   */
  getDevicePlantModel = (slavePosition: number, params: RequestParams = {}) =>
    this.request<IdentifiedPlantModel, void | ErrorBody>({
      path: `/api/devices/${slavePosition}/plant-model`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reads `config.csv` from a SOMANET drive over FoE, parses it as the drive's own parser does, and gives each row the name of its object from the object dictionary and its outcome on a load: `loads`, `unknown-object` or `not-loadable`. The rows keep the order of the file. A line the drive would ignore or read differently is in `problems`. With `live=true`, each row of an object the drive has also gets the value in memory, read over SDO, and whether the value in the file differs from it.
   *
   * @name GetDeviceConfigFile
   * @summary Read the drive's config.csv as rows with names
   * @request GET:/api/devices/{slavePosition}/config-file
   */
  getDeviceConfigFile = (
    slavePosition: number,
    query?: {
      /**
       * Read the value in memory of each row's object too, one SDO read each.
       * @default false
       */
      live?: boolean;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      ConfigFileView,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/config-file`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Reads the device's `.hardware_description` and `.variant` and assembles the full firmware descriptors it accepts: the device's own, and the assembly's where the hardware description names one. These are the descriptors `firmware-compatibility` compares a package against, without a package to compare.
   *
   * @name GetDeviceFirmwareDescriptors
   * @summary Read the firmware descriptors a device accepts
   * @request GET:/api/devices/{slavePosition}/firmware-descriptors
   */
  getDeviceFirmwareDescriptors = (
    slavePosition: number,
    params: RequestParams = {},
  ) =>
    this.request<
      FullFirmwareDescriptors,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/firmware-descriptors`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reads the device's `.hardware_description` and `.variant`, assembles the full firmware descriptors it accepts, and compares them against the descriptor in `filename`. **A mismatch is a `200` carrying `compatible: false`**, not an error status: the client asked a question and got an answer, and the body names both descriptors so it can say which hardware the package was for. A `4xx` means the question could not be asked — the filename is not a package name, or the hardware description could not be read. **Nothing acts on the answer.** The firmware installation procedure writes whatever it is given, on purpose, so this exists to tell a user before they start.
   *
   * @name CheckDeviceFirmwareCompatibility
   * @summary Check whether a firmware package belongs on a device
   * @request GET:/api/devices/{slavePosition}/firmware-compatibility
   */
  checkDeviceFirmwareCompatibility = (
    slavePosition: number,
    query: {
      /**
       * The package filename, with no directory part.
       * @example "package_SOMANET-Circulo-7_8500-04-2332_motion-drive_v5.6.10.zip"
       */
      filename: string;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      FirmwareCompatibility,
      void | {
        /** @example "no device at bus position 9" */
        error: string;
      }
    >({
      path: `/api/devices/${slavePosition}/firmware-compatibility`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Sends an FoE read request for `filename` to the device at `slavePosition` and returns the raw file bytes.  FoE is available in BOOT, PREOP, SAFEOP and OP states (device-dependent); the caller is responsible for ensuring the device is in a suitable state before calling.  The call blocks until the full file has been received. Over EtherCAT it waits up to 6 s for the device's answer and tries a read that gets no answer up to 3 times, so a device that never answers takes about 18 s to fail. A refusal from the device is not tried again, except FoE error 0x8004 Illegal and 0x800B Program error, which a SOMANET drive sends for a file it can serve a moment later; those count as attempts. A device that answers the read with FoE BUSY gets an acknowledgement, and Motion Master keeps waiting for the file for up to 6 s. After a failure without an answer, Motion Master aborts the transfer on the device, so that the next request works. Over SPoE it waits the configured file timeout for each packet. When the device refuses the read, the error names the FoE error code it sent and its meaning, and the device's error text when that adds anything, e.g. `FOEread slave 1 'x.bin' failed (FoE error 0x8001: Not found)`. A device that never answered gives `(no response)`.
   *
   * @name FoeReadFile
   * @summary Read a file from a device via FoE (File over EtherCAT)
   * @request GET:/api/devices/{slavePosition}/files/{filename}
   */
  foeReadFile = (
    slavePosition: number,
    filename: string,
    params: RequestParams = {},
  ) =>
    this.request<
      Blob,
      | void
      | ErrorBody
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/files/${filename}`,
      method: "GET",
      ...params,
    });
  /**
   * @description Sends an FoE write request for `filename` to the device at `slavePosition`, streaming the raw request body as the file contents.  FoE is available in BOOT, PREOP, SAFEOP and OP states (device-dependent); the caller is responsible for ensuring the device is in a suitable state before calling. Over EtherCAT it waits up to 10 s for the device to acknowledge each packet. A write that fails without an answer is aborted on the device and is not tried again.
   *
   * @name FoeWriteFile
   * @summary Write a file to a device via FoE (File over EtherCAT)
   * @request PUT:/api/devices/{slavePosition}/files/{filename}
   */
  foeWriteFile = (
    slavePosition: number,
    filename: string,
    data: Blob | Uint8Array,
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /** @example true */
        ok?: boolean;
      },
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/files/${filename}`,
      method: "PUT",
      body: data,
      type: ContentType.Binary,
      format: "json",
      ...params,
    });
  /**
   * @description Deletes `filename` from the flash of the device at `slavePosition`. Motion Master waits up to 10 s for the device to answer, and 30 s for the ESI (`SOMANET_CiA_402.xml.zip`), because the device answers only after it has erased the file. **Vendor-specific despite reading like a filesystem operation.** FoE has no delete, so SOMANET firmware acts on a pseudo-file instead: reading the name `fs-remove=<filename>` removes that file. This endpoint exists so no client has to know that, and a device that is not a SOMANET drive is refused rather than probed. **A file that was not there answers 200.** The caller asked for the file to be gone, and it is. Every other FoE failure is a 500 naming the reason. The file is gone from flash immediately. Deleting `config.csv` discards the stored parameter values, so the drive falls back to its defaults on the next power cycle.
   *
   * @name DeleteDeviceFile
   * @summary Delete a file from a device
   * @request DELETE:/api/devices/{slavePosition}/files/{filename}
   */
  deleteDeviceFile = (
    slavePosition: number,
    filename: string,
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /** @example true */
        ok?: boolean;
      },
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/files/${filename}`,
      method: "DELETE",
      format: "json",
      ...params,
    });
  /**
   * @description Reads the raw SII EEPROM image of the device at `slavePosition` through the ESC's EEPROM-control registers and returns either the parsed structure or the raw bytes, selected by the `Accept` request header. With `Accept: application/json` (or `*\/*`, or no `Accept` header) the parsed `SlaveInformationInterface` is returned — the 128-byte fixed header plus the decoded category section (strings, general info, FMMU/Sync-Manager and PDO defaults, distributed-clock settings).  With `Accept: application/octet-stream` the raw EEPROM image is returned unparsed, suitable for a hex dump or archival. EEPROM access is a control-plane operation and is most reliable while the device is in INIT or PREOP.  String-index fields in the parsed structure (e.g. `general.nameIdx`) are 1-based references into `category.strings`.
   *
   * @name ReadSii
   * @summary Read a device's SII (Slave Information Interface / EEPROM)
   * @request GET:/api/devices/{slavePosition}/sii
   */
  readSii = (slavePosition: number, params: RequestParams = {}) =>
    this.request<
      SlaveInformationInterface,
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/sii`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Writes the raw SII image in the request body to the device's EEPROM, one 16-bit word at a time. The image is parse-validated first and rejected if it is not a well-formed SII (a guard against bricking the device). **Destructive:** a wrong image can leave the device unidentifiable until re-flashed. The device adopts the new contents only after a **power cycle**, and the write is most reliable while the device is in INIT or PREOP. Intended for restoring a previously downloaded image.
   *
   * @name WriteSii
   * @summary Write a raw SII (EEPROM) image to a device
   * @request PUT:/api/devices/{slavePosition}/sii
   */
  writeSii = (
    slavePosition: number,
    data: Blob | Uint8Array,
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /** @example true */
        ok?: boolean;
      },
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/${slavePosition}/sii`,
      method: "PUT",
      body: data,
      type: ContentType.Binary,
      format: "json",
      ...params,
    });
  /**
   * @description Decodes a raw SII EEPROM image supplied in the request body and returns the parsed structure — the same decoder the device read path uses, exposed as a bus-independent utility. No device is involved; the Tools SII page uses this to view previously downloaded `.bin` files offline.
   *
   * @name ParseSii
   * @summary Parse a raw SII (EEPROM) image
   * @request POST:/api/sii/parse
   */
  parseSii = (data: Blob | Uint8Array, params: RequestParams = {}) =>
    this.request<SlaveInformationInterface, void>({
      path: `/api/sii/parse`,
      method: "POST",
      body: data,
      type: ContentType.Binary,
      format: "json",
      ...params,
    });
  /**
   * @description Breaks a firmware package filename into the five fields the SOMANET naming convention defines (Hardware description specification §3.4.2) — `package_<hardware>_<fullFirmwareDescriptor>_<software>_v<version>.zip` — and, where the descriptor is the numeric `<id>-<version>[-<key>[-<fieldbus>]]` kind, decodes it further. The specification allows a descriptor that is not (its own example `Branded-Drive-Elite` carries `MyProduct-v25-key3-ecat`), so those four fields are omitted rather than guessed. Bus-independent, like `/api/sii/parse` and `/api/esi/parse`, but a `GET` with a query because there is no file to upload — only a short string. This is the same decoder firmware installation uses to decide whether a package can be cached, so what it reports is what that will do.
   *
   * @name GetFirmwarePackageName
   * @summary Decode a SOMANET firmware package filename
   * @request GET:/api/firmware-package-name
   */
  getFirmwarePackageName = (
    query: {
      /**
       * The package filename, with no directory part.
       * @example "package_SOMANET-Circulo-7_8500-04-2332_motion-drive_v5.6.10.zip"
       */
      filename: string;
    },
    params: RequestParams = {},
  ) =>
    this.request<FirmwarePackageName, void>({
      path: `/api/firmware-package-name`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Lists the entries of a package in the firmware cache (`firmwares/` in the user cache), each with the place a `firmware-installation` sends it. An install always writes the entries of kind `app-firmware`, `com-firmware` and `sii`. It writes an entry of kind `extra-file` only when its `extraFiles` names it. Only the zip directory is read, and no entry is decompressed.
   *
   * @name ListFirmwarePackageEntries
   * @summary List the entries of a cached firmware package
   * @request GET:/api/firmware-package-entries
   */
  listFirmwarePackageEntries = (
    query: {
      /**
       * The package filename, with no directory part.
       * @example "package_SOMANET-Circulo-7_8500-04-2332_motion-drive_v5.6.10.zip"
       */
      filename: string;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        entries: FirmwarePackageEntry[];
      },
      void
    >({
      path: `/api/firmware-package-entries`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Decodes a `.hardware_description` supplied in the request body. No device is involved — the same parse a device read uses, so a file saved from one device can be inspected with no hardware present. Three things fail a parse: content that is not JSON, content with no `device` object, and a device carrying no `id` or no `version`. Everything else is accepted as written. Those three required fields are exactly what a descriptor is built from, which is also what makes this a usable type check — arbitrary JSON is rejected rather than yielding an empty descriptor. The `fileVersion` major is reported but not enforced: a bump means "a new parser is needed", but refusing an unknown one would make a drive flashed with a future file unreadable today.
   *
   * @name ParseHardwareDescription
   * @summary Parse a .hardware_description file
   * @request POST:/api/hardware-description/parse
   */
  parseHardwareDescription = (data: string, params: RequestParams = {}) =>
    this.request<HardwareDescription, void>({
      path: `/api/hardware-description/parse`,
      method: "POST",
      body: data,
      type: ContentType.Text,
      format: "json",
      ...params,
    });
  /**
   * @description Decodes an encoder status word, the value of 0x2111:04 or 0x2113:04, into the same bits the `ic-mu-encoder-status` procedure reports. Bus-independent: it reads nothing from a drive, so a value from a log can be decoded with no hardware present. A `GET` with a query, like `/api/firmware-package-name`, because the input is one number.
   *
   * @name GetIcMuEncoderStatus
   * @summary Decode an iC-MU encoder status word
   * @request GET:/api/ic-mu-encoder-status
   */
  getIcMuEncoderStatus = (
    query: {
      /**
       * The word, in decimal or in hexadecimal with a 0x prefix.
       * @example "0x1000"
       */
      encoderStatus: string;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * @format int64
         * @example 4096
         */
        encoderStatus: number;
        encoderStatusBits: IcMuStatusBit[];
      },
      void
    >({
      path: `/api/ic-mu-encoder-status`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Decodes a `circulo_integrated_encoder_<sensor port>_config.bin` supplied in the request body. The `ic-mu-encoder-configuration` procedure writes this file. It holds `[address, value]` pairs of iC-MU registers, and the drive writes them into the encoder when the iC-MU reports a corrupted EEPROM. Each pair comes back with the iC-MU register at its address. The file is refused when the drive would refuse it: an odd length, or more than 66 bytes.
   *
   * @name ParseIcMuRestoreFile
   * @summary Parse an iC-MU restore file
   * @request POST:/api/ic-mu-restore-file/parse
   */
  parseIcMuRestoreFile = (
    data: Blob | Uint8Array,
    params: RequestParams = {},
  ) =>
    this.request<IcMuRestoreFile, void>({
      path: `/api/ic-mu-restore-file/parse`,
      method: "POST",
      body: data,
      type: ContentType.Binary,
      format: "json",
      ...params,
    });
  /**
   * @description Decodes a `.variant` file supplied in the request body. Binary rather than text, hence a `POST` with bytes like `/api/sii/parse` rather than a query like `/api/firmware-package-name`. Trailing bytes past the last option are accepted: the firmware reads only as many options as the count claims and ignores the rest, so refusing padding would reject a file the drive is happy with.
   *
   * @name ParseIntegroVariant
   * @summary Parse a .variant file
   * @request POST:/api/integro-variant/parse
   */
  parseIntegroVariant = (data: Blob | Uint8Array, params: RequestParams = {}) =>
    this.request<IntegroVariant, void>({
      path: `/api/integro-variant/parse`,
      method: "POST",
      body: data,
      type: ContentType.Binary,
      format: "json",
      ...params,
    });
  /**
   * @description Every option an Integro can be licensed with, in code order. Static data: no device, no bus, no request body. Served so a client can explain a decoded file — or simply show what is available — without carrying a second copy of a table that belongs to the firmware. The codes ascend with real gaps, and the catalogue keeps codes current firmware no longer implements, because files written years ago still carry them.
   *
   * @name ListIntegroVariantOptions
   * @summary The whole Integro variant option catalogue
   * @request GET:/api/integro-variant/options
   */
  listIntegroVariantOptions = (params: RequestParams = {}) =>
    this.request<IntegroVariantOption[], any>({
      path: `/api/integro-variant/options`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Decodes an ENI document supplied in the request body. No device is involved, and that is the point: the useful case is reading a configuration somebody else's tool wrote — acontis EC-Engineer, TwinCAT — rather than the one this master exports from `GET /api/eni`. **An ENI is a script, not a description.** Every configuration step in it is an EtherCAT datagram or a CoE download tagged with the AL-state transition it belongs to, so a listing of the raw elements would show `FPWR to 2064, data 0018060064000100` and leave the reading undone. Each datagram therefore carries a `register` object naming what its `ado` selects, with the instance for a repeating block, and `decoded` fields where the payload is a sync-manager or FMMU register block. A write to AL Control reports `requestsState`, and the read that follows it reports `waitsForState`. **The process image gives a value a name, a size and an offset, and nothing more.** Each variable of `processImage` therefore carries `devicePosition`, the device whose window holds it, counted from 1 in bus order; `object`, its `index` and `subindex` from the PDOs of that device; and its name split at the first dot into `scope`, the label a tool gave the device, and `signal`. `devicePosition`, `object` and `scope` are null where the document does not say. Every enumeration is spelled out beside its value — `cmd` 5 with `cmdName` `FPWR`, transitions as `IP`/`PS`/`SO` — and every payload carries its hex beside its byte count, because the reader of this JSON is a person rather than a master. Tolerant by design. Only three things fail: XML that will not parse, a root that is not `EtherCATConfig`, and a missing `Config`. Anything else costs that value and a line in `warnings`, including an element this model has no room for. The sample documents ETG itself ships need that tolerance: two of them omit elements their own schema marks mandatory, and a previous port of `A` is spec-legal while ENI Schema 1.7 enumerates only `B`, `C` and `D`.
   *
   * @name ParseEni
   * @summary Parse an EtherCAT Network Information (ENI) file
   * @request POST:/api/eni/parse
   */
  parseEni = (data: string, params: RequestParams = {}) =>
    this.request<
      {
        /** The master, every device, the cyclic frame and the process image, keyed by the model's own field names. */
        network: object;
        /** One line per element seen and not modelled, or per value that would not decode. Each names a place in the document. */
        warnings: string[];
        summary: {
          /** Devices in the document */
          devices: number;
          /** EtherCAT init commands, master and devices together */
          datagrams: number;
          /** CoE init commands, which live under a device's mailbox */
          coeTransfers: number;
        };
      },
      void
    >({
      path: `/api/eni/parse`,
      method: "POST",
      body: data,
      type: ContentType.Xml,
      format: "json",
      ...params,
    });
  /**
   * @description Decodes a vendor's ESI XML supplied in the request body. No device is involved — the Tools page uses this to inspect an ESI with no hardware present, which is the only way to see object descriptions, enum option labels, engineering units and min/max bounds: the CoE SDO-Information service reports none of them. The response carries the vendor, every module, and **every device with its own assembled `entries` table** — one row per addressable `(index, subindex)`, merged from the device's own dictionary plus the dictionaries of the modules its slots reference, with each row recording in `source` where it came from. Object-level annotation (an object's description and raw properties) is attached to **subindex 0 only** — that row *is* the object — rather than repeated onto every subindex. A RECORD member still carries its own description on its own row; an ARRAY element carries none, because the ESI describes an array once rather than per element. To read an object's text for any subindex, look at subindex 0 of the same index. Where a slot offers mutually exclusive module variants the merge necessarily collides; it is resolved last-wins and reported in that device's `warnings`. Pass `modules` to model one concrete configuration instead.
   *
   * @name ParseEsi
   * @summary Parse an EtherCAT Slave Information (ESI) file
   * @request POST:/api/esi/parse
   */
  parseEsi = (
    data: Blob | Uint8Array,
    query?: {
      /** Comma-separated `ModuleIdent` values (hexadecimal or decimal) restricting the merge, applied to every device by intersection with the idents that device's slots actually reference. Omit to merge every module each device references. */
      modules?: string;
    },
    params: RequestParams = {},
  ) =>
    this.request<EsiParseResult, void>({
      path: `/api/esi/parse`,
      method: "POST",
      query: query,
      body: data,
      type: ContentType.Xml,
      format: "json",
      ...params,
    });
  /**
   * @description Reads live link-quality and watchdog diagnostics from each slave's EtherCAT Slave Controller (DL Status 0x0110, error-counter block 0x0300–0x0313, watchdog block 0x0440–0x0443) via FPRD. Counters are 8-bit, saturate at 255, and are cleared only by a power cycle or explicit write — poll this endpoint and watch for a rising delta rather than an absolute value. The per-port counters localise a degrading link to a specific cable/connector; the watchdog counters distinguish a slave that stopped receiving process data from a master-side problem. Omit `positions` to query all discovered devices. Returns 500 for transports without an ESC (e.g. SPoE).
   *
   * @name GetDeviceDiagnostics
   * @summary Read live ESC health diagnostics for devices
   * @request GET:/api/devices/diagnostics
   */
  getDeviceDiagnostics = (
    query?: {
      /**
       * Comma-separated list of 1-based slave positions to query (e.g. `1,2,3`). Omit to query all discovered devices.
       * @example "1,2"
       */
      positions?: string;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      DeviceDiagnostics[],
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/diagnostics`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Reads each slave's distributed-clock unit live from its EtherCAT Slave Controller (system-time delay 0x0928 and system-time difference 0x092C) via FPRD. The reference clock is the first DC-capable slave; every other DC slave continuously corrects its local clock toward it, and `systemTimeDifference` is the live deviation in nanoseconds. The figure is meaningful only while the bus is exchanging process data in SAFEOP/OP (the reference time is distributed in the cyclic frame) and converges toward zero as the slaves' drift loops settle — poll this endpoint and watch for a slave whose deviation stays large or grows rather than an absolute value. Non-DC slaves report `dcCapable` false with zeroed values. Omit `positions` to query all discovered devices. Returns 500 for transports without an ESC (e.g. SPoE).
   *
   * @name GetDcSync
   * @summary Read live distributed-clock synchronisation status for devices
   * @request GET:/api/dc-sync
   */
  getDcSync = (
    query?: {
      /**
       * Comma-separated list of 1-based slave positions to query (e.g. `1,2,3`). Omit to query all discovered devices.
       * @example "1,2"
       */
      positions?: string;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      DcSyncStatus[],
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/dc-sync`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Runs the capture program `motion-master-capture`, which ships beside the server binary, on the network adapter the bus is on, waits for it to exit, and answers the summary. The program records every EtherCAT frame that leaves or enters the network adapter with a kernel timestamp and writes them as a pcap file under `captures/` in the user cache, so the file is listed, downloaded and deleted through the `/api/user-cache` routes and opens in Wireshark. The summary matches each frame the master sent to the frame that came back for it, by the index and the header of its first datagram, and reports per kind of frame how late the returns were. The cyclic process-data frame is one kind; mailbox and register datagrams, the control plane, are the other. The bands are the three waits the driver uses, 2 ms, 20 ms and 100 ms, and they are cumulative: a frame later than 100 ms counts in all three. A frame sent again with the same index and header while its first copy had no answer counts once, as `resent`, and its return is timed from the first copy. The time is the kernel's, taken at the boundary to the NIC driver on both sides: when the frame is handed to the driver, and when the driver hands its return back. So the number covers the NIC, the wire and the device, and not the host's own queues and scheduling between that boundary and Motion Master. A capture that shows late frames puts the delay on the wire or in the device. A clean capture beside the server's own warnings, "mailbox write(s) got no frame back", puts it inside the host. Read the two together. One capture at a time, including one started with `POST /api/captures/start`. The capture adds no frame to the bus and runs on a thread of its own, so the bus is not touched. The program needs `CAP_NET_RAW`, which the packages grant it at install.
   *
   * @name RunCapture
   * @summary Record the EtherCAT frames of the network adapter of the bus for a number of seconds
   * @request POST:/api/captures
   */
  runCapture = (
    data?: {
      /**
       * How long to record. A capture is a measurement a person starts.
       * @min 1
       * @max 300
       * @default 30
       */
      seconds?: number;
      /**
       * The network adapter to record, when no bus is up. Defaults to the network adapter of the bus.
       * @example "enp0s13f0u1u2"
       */
      networkAdapter?: string;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * The pcap file, relative to the user-cache root
         * @example "captures/capture-20261022-143005-enp0s13f0u1u2.pcap"
         */
        path: string;
        /** @example "enp0s13f0u1u2" */
        networkAdapter: string;
        /** @example 30 */
        seconds: number;
        /** How late the frames of a capture came back. See `POST /api/captures`. */
        summary: CaptureSummary;
      },
      void | {
        error: string;
      }
    >({
      path: `/api/captures`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Starts the capture program `motion-master-capture` on a network adapter and answers once it records, so that a client can record exactly a span of work: start the capture, do the work, stop it with `POST /api/captures/stop`. The bench tests record one capture per test this way. The capture runs as a program of its own, so nothing the server does to the bus ends it: a reset, an init, a scan or an AL state change in between is recorded, not interrupted. Name the network adapter when the bus is not up yet, because with no bus there is no network adapter to default to. `seconds` is an upper limit, for a client that never stops the capture. The program then ends by itself, and its file stays under `captures/` in the user cache. A start after that is not refused. One capture at a time: this answers 409 while a capture runs, whether it was started here or by `POST /api/captures`. Linux and macOS only. Windows has no signal that ends a program without a console, so this answers 501 there; use `POST /api/captures` with a number of seconds instead.
   *
   * @name StartCapture
   * @summary Start a capture of the EtherCAT frames that runs until it is stopped
   * @request POST:/api/captures/start
   */
  startCapture = (
    data?: {
      /** The network adapter to record. Defaults to the network adapter of the bus. */
      networkAdapter?: string;
      /**
       * The longest the capture runs when nobody stops it.
       * @min 1
       * @max 3600
       * @default 600
       */
      seconds?: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /** The pcap file the capture writes, relative to the user-cache root */
        path: string;
        networkAdapter: string;
        /** The upper limit of the capture */
        seconds: number;
      },
      void | {
        error: string;
      }
    >({
      path: `/api/captures/start`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Ends the capture that `POST /api/captures/start` started, waits for the program to write its file, and answers the path and the summary, as `POST /api/captures` does. The program ends within 100 ms of the request. The file stays under `captures/` in the user cache, where the `/api/user-cache` routes download and delete it.
   *
   * @name StopCapture
   * @summary Stop the started capture and answer its summary
   * @request POST:/api/captures/stop
   */
  stopCapture = (params: RequestParams = {}) =>
    this.request<
      {
        /** The pcap file, relative to the user-cache root */
        path: string;
        /** How late the frames of a capture came back. See `POST /api/captures`. */
        summary: CaptureSummary;
      },
      {
        error: string;
      } | void
    >({
      path: `/api/captures/stop`,
      method: "POST",
      format: "json",
      ...params,
    });
  /**
   * @description Reads `captures/{name}` from the user cache and answers the summary that `POST /api/captures` answers, over any Ethernet pcap: a file the server recorded, or one from `tcpdump` on another host that a user put into `captures/` with `PUT /api/user-cache/captures/{name}`. Microsecond and nanosecond timestamps and both byte orders are read.
   *
   * @name GetCaptureSummary
   * @summary Summarise a pcap file in the user cache
   * @request GET:/api/captures/{name}
   */
  getCaptureSummary = (name: string, params: RequestParams = {}) =>
    this.request<
      {
        /** @example "captures/capture-20261022-143005-enp0s13f0u1u2.pcap" */
        path: string;
        /** How late the frames of a capture came back. See `POST /api/captures`. */
        summary: CaptureSummary;
      },
      void
    >({
      path: `/api/captures/${name}`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Reads the parameters one after another, in the order of the list. Each one follows the rules of `readDeviceParameterValue` with `source=auto`: a mapped object, on a device in SAFEOP or OP, comes from the process data. Any other object is read with an SDO upload. A read that is refused or fails does not stop the ones after it. The answer is 200 with one result for each entry, so check the `error` of every result. The values are not from one moment, because each SDO upload takes time. To record values of the same cycle, create a monitoring.
   *
   * @name ReadDeviceParameterValues
   * @summary Read many parameters, of one or more devices
   * @request POST:/api/devices/parameters/read
   */
  readDeviceParameterValues = (
    data: IcMuCalibrationCurve,
    params: RequestParams = {},
  ) =>
    this.request<DeviceParameterValueReadResult[], ErrorBody>({
      path: `/api/devices/parameters/read`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Writes the values one after another, in the order of the list. Each one follows the rules of `writeDeviceParameterValue`: an object that is output-mapped, on a device in SAFEOP or OP, goes into the process data and is sent on every cycle from the next one on. Any other object is written with an SDO download. A value that is refused or fails does not stop the ones after it. The answer is 200 with one result for each value, so check the `error` of every result. The server keeps the order of the list and waits for each SDO download. Put the outputs that belong together next to each other, because an SDO download between them delays the ones after it. Outputs next to each other normally go out in the same cycle. When a cycle starts while the server stores them, the rest go out one cycle later.
   *
   * @name WriteDeviceParameterValues
   * @summary Write many parameters, of one or more devices
   * @request POST:/api/devices/parameters/write
   */
  writeDeviceParameterValues = (data: any[][], params: RequestParams = {}) =>
    this.request<DeviceParameterValueWriteResult[], ErrorBody>({
      path: `/api/devices/parameters/write`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Reads the current EtherCAT Application Layer state for one or more devices. Omit the `positions` query parameter to query all discovered devices.
   *
   * @name GetDeviceStates
   * @summary Read current AL state for devices
   * @request GET:/api/devices/state
   */
  getDeviceStates = (
    query?: {
      /**
       * Comma-separated list of 1-based slave positions to query (e.g. `1,2,3`). Omit to query all discovered devices.
       * @example "1,2"
       */
      positions?: string;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * 1-based position on the fieldbus
         * @example 1
         */
        slavePosition: number;
        /**
         * Raw AL Status register value (ETG.1000.6 §6.4.1). Bits 3:0 encode the state; bit 4 is the error indicator.
         * @example 17
         */
        alStatus: number;
        /**
         * Current AL state decoded from alStatus (ETG.1000.6 encoding): 0 = UNKNOWN, 1 = INIT, 2 = PREOP, 3 = BOOT, 4 = SAFEOP, 8 = OP. UNKNOWN when the device does not answer (see `reachability`).
         * @example 1
         */
        alState: 0 | 1 | 2 | 3 | 4 | 8;
        /**
         * True when the AL Status error indicator bit (bit 4) is set
         * @example true
         */
        error: boolean;
        /**
         * AL Status Code register (ETG.1000.6 §6.4.1). Non-zero when error is true; identifies the error cause (e.g. 0x0014 = No valid firmware).
         * @example 20
         */
        alStatusCode: number;
        /**
         * Whether the device answers at the station address the master gave it. `addressLost`: nothing answers at that address, but a device answers at its wire position. A reset, such as a power cycle, clears the address. Run `POST /api/scan` to command it again. `notAnswering`: nothing answers at that address or at its wire position. Check the cabling and the power. If devices were removed from the chain, run a scan. The wire position is checked by position only, so after a change to the chain the device that answers there can be a different one. When the value is not `answering`, the state of the device is unknown, and `alStatus`, `alState` and `alStatusCode` are 0.
         * @example "answering"
         */
        reachability: "answering" | "addressLost" | "notAnswering";
      }[],
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /** @example "no driver is open — call POST /api/init first" */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/state`,
      method: "GET",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Commands one EtherCAT Application Layer transition to one or more devices and blocks until all targeted devices arrive or the timeout elapses. The transition must be one the AL state machine allows for every targeted device: a climb of one state (INIT, PREOP, SAFEOP, OP), a drop of any number of states, BOOT entered and left only through INIT, or the state a device is in, which acknowledges an AL error it holds. Any other request is refused with 409, and no device is commanded. To reach a state that is more than one transition away, use POST /api/devices/state/transition, which walks. The settled state of every targeted device is then read back and returned in `devices`, each with a `reached` flag; `ok` is true only when every device reached the target. A device that did not reach it carries an `alStatusCode` explaining why. A device that does not answer at its address is not commanded, so the request does not wait out the timeout for it. Its `reachability` says why, and the other devices are still commanded. Omit `positions` or pass an empty array to target all discovered devices. State values are the standard AL state register encodings from ETG.1000.6: 1 (INIT), 2 (PREOP), 3 (BOOT), 4 (SAFEOP), 8 (OP).
   *
   * @name ChangeState
   * @summary Change the AL state of devices by one transition
   * @request POST:/api/devices/state
   */
  changeState = (
    data: {
      /**
       * 1-based slave positions to target. Omit or pass an empty array to target all discovered devices.
       * @example [1,2]
       */
      positions?: number[];
      /**
       * Target EtherCAT AL state (ETG.1000.6 AL control register encoding): 1 = INIT, 2 = PREOP, 3 = BOOT, 4 = SAFEOP, 8 = OP.
       * @example 8
       */
      state: 1 | 2 | 3 | 4 | 8;
      /**
       * Maximum time to wait for all devices, in milliseconds
       * @min 0
       * @max 2147483647
       * @default 5000
       * @example 5000
       */
      timeoutMs?: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * True only when every targeted device reached the target state.
         * @example true
         */
        ok: boolean;
        /** Settled state of each targeted device, in the order targeted. */
        devices: {
          /**
           * 1-based position on the fieldbus
           * @example 1
           */
          slavePosition: number;
          /**
           * Raw AL Status register value (ETG.1000.6 §6.4.1). Bits 3:0 encode the state; bit 4 is the error indicator.
           * @example 2
           */
          alStatus: number;
          /**
           * Current AL state decoded from alStatus (ETG.1000.6 encoding): 0 = UNKNOWN, 1 = INIT, 2 = PREOP, 3 = BOOT, 4 = SAFEOP, 8 = OP. UNKNOWN when the device does not answer (see `reachability`).
           * @example 2
           */
          alState: 0 | 1 | 2 | 3 | 4 | 8;
          /**
           * True when the AL Status error indicator bit (bit 4) is set
           * @example false
           */
          error: boolean;
          /**
           * AL Status Code register (ETG.1000.6 §6.4.1). Non-zero when error is true; identifies the error cause (e.g. 0x0014 = No valid firmware).
           * @example 0
           */
          alStatusCode: number;
          /**
           * Whether the device answers at the station address the master gave it. `addressLost`: nothing answers at that address, but a device answers at its wire position. A reset, such as a power cycle, clears the address. Run `POST /api/scan` to command it again. `notAnswering`: nothing answers at that address or at its wire position. Check the cabling and the power. If devices were removed from the chain, run a scan. The wire position is checked by position only, so after a change to the chain the device that answers there can be a different one. When the value is not `answering`, the state of the device is unknown, and `alStatus`, `alState` and `alStatusCode` are 0.
           * @example "answering"
           */
          reachability: "answering" | "addressLost" | "notAnswering";
          /**
           * True when this device reached the requested target state (error clear and alState equal to the requested state).
           * @example true
           */
          reached: boolean;
        }[];
      },
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /** Which device cannot take the transition, or why the driver refuses state changes */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/state`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Brings one or more devices to the requested EtherCAT Application Layer state, one legal transition at a time, and blocks until the walk ends. The AL state machine climbs one state at a time, may drop any number of states at once, and enters and leaves BOOT only through INIT, so a request for OP takes a device in INIT through PREOP and SAFEOP, and a device in BOOT through INIT first. Each device walks from the state it is in. Each step waits up to `timeoutMs` for its devices, and the walk stops at the first step a device does not reach. A device already in the requested state is commanded there once, which acknowledges an AL error it holds. The settled state of every targeted device is then read back and returned in `devices`, each with a `reached` flag; `ok` is true only when every device reached the target. A device that did not reach it carries an `alStatusCode` explaining why. A device that does not answer at its address is not commanded, so the request does not wait out the timeout for it. Its `reachability` says why, and the other devices are still commanded. Omit `positions` or pass an empty array to target all discovered devices. State values are the standard AL state register encodings from ETG.1000.6: 1 (INIT), 2 (PREOP), 3 (BOOT), 4 (SAFEOP), 8 (OP).
   *
   * @name TransitionToState
   * @summary Walk devices to an EtherCAT AL state
   * @request POST:/api/devices/state/transition
   */
  transitionToState = (
    data: {
      /**
       * 1-based slave positions to target. Omit or pass an empty array to target all discovered devices.
       * @example [1,2]
       */
      positions?: number[];
      /**
       * Target EtherCAT AL state (ETG.1000.6 AL control register encoding): 1 = INIT, 2 = PREOP, 3 = BOOT, 4 = SAFEOP, 8 = OP.
       * @example 8
       */
      state: 1 | 2 | 3 | 4 | 8;
      /**
       * Maximum time to wait for all devices, in milliseconds, for each step
       * @min 0
       * @max 2147483647
       * @default 5000
       * @example 5000
       */
      timeoutMs?: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * True only when every targeted device reached the target state.
         * @example true
         */
        ok: boolean;
        /** Settled state of each targeted device, in the order targeted. */
        devices: {
          /**
           * 1-based position on the fieldbus
           * @example 1
           */
          slavePosition: number;
          /**
           * Raw AL Status register value (ETG.1000.6 §6.4.1). Bits 3:0 encode the state; bit 4 is the error indicator.
           * @example 2
           */
          alStatus: number;
          /**
           * Current AL state decoded from alStatus (ETG.1000.6 encoding): 0 = UNKNOWN, 1 = INIT, 2 = PREOP, 3 = BOOT, 4 = SAFEOP, 8 = OP. UNKNOWN when the device does not answer (see `reachability`).
           * @example 2
           */
          alState: 0 | 1 | 2 | 3 | 4 | 8;
          /**
           * True when the AL Status error indicator bit (bit 4) is set
           * @example false
           */
          error: boolean;
          /**
           * AL Status Code register (ETG.1000.6 §6.4.1). Non-zero when error is true; identifies the error cause (e.g. 0x0014 = No valid firmware).
           * @example 0
           */
          alStatusCode: number;
          /**
           * Whether the device answers at the station address the master gave it. `addressLost`: nothing answers at that address, but a device answers at its wire position. A reset, such as a power cycle, clears the address. Run `POST /api/scan` to command it again. `notAnswering`: nothing answers at that address or at its wire position. Check the cabling and the power. If devices were removed from the chain, run a scan. The wire position is checked by position only, so after a change to the chain the device that answers there can be a different one. When the value is not `answering`, the state of the device is unknown, and `alStatus`, `alState` and `alStatusCode` are 0.
           * @example "answering"
           */
          reachability: "answering" | "addressLost" | "notAnswering";
          /**
           * True when this device reached the requested target state (error clear and alState equal to the requested state).
           * @example true
           */
          reached: boolean;
        }[];
      },
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /** Why the driver refuses state changes */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/state/transition`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Commands one or more devices to INIT and then up to `state` one EtherCAT Application Layer state at a time: PREOP, SAFEOP, OP. A `state` of BOOT is INIT and then BOOT. Each step blocks until every targeted device arrives or the timeout elapses, and the walk stops at the first step a device does not reach. `step` is the last state commanded, and `devices` holds the settled state of every targeted device after it, each with a `reached` flag. `ok` is true only when `step` is `state` and every device reached it. A restart drops every targeted device out of process data exchange, so a drive that was enabled is disabled, and a monitoring reports null for it until it exchanges again. State values are the standard AL state register encodings from ETG.1000.6: 1 (INIT), 2 (PREOP), 3 (BOOT), 4 (SAFEOP), 8 (OP).
   *
   * @name RestartDevices
   * @summary Restart devices through INIT up to an AL state
   * @request POST:/api/devices/state/restart
   */
  restartDevices = (
    data: {
      /**
       * 1-based slave positions to restart. Omit or pass an empty array to restart all discovered devices.
       * @example [1,2]
       */
      positions?: number[];
      /**
       * The EtherCAT AL state to end in (ETG.1000.6 AL control register encoding): 1 = INIT, 2 = PREOP, 3 = BOOT, 4 = SAFEOP, 8 = OP.
       * @example 8
       */
      state: 1 | 2 | 3 | 4 | 8;
      /**
       * Maximum time to wait for all devices, in milliseconds, for each step
       * @min 0
       * @max 2147483647
       * @default 5000
       * @example 5000
       */
      timeoutMs?: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * True only when every targeted device reached `state`.
         * @example true
         */
        ok: boolean;
        /**
         * The last AL state the restart commanded. It is `state` when every device arrived, and the state a device fell short of otherwise.
         * @example 8
         */
        step: 1 | 2 | 3 | 4 | 8;
        /** Settled state of each targeted device, in the order targeted. */
        devices: {
          /**
           * 1-based position on the fieldbus
           * @example 1
           */
          slavePosition: number;
          /**
           * Raw AL Status register value (ETG.1000.6 §6.4.1). Bits 3:0 encode the state; bit 4 is the error indicator.
           * @example 2
           */
          alStatus: number;
          /**
           * Current AL state decoded from alStatus (ETG.1000.6 encoding): 0 = UNKNOWN, 1 = INIT, 2 = PREOP, 3 = BOOT, 4 = SAFEOP, 8 = OP. UNKNOWN when the device does not answer (see `reachability`).
           * @example 2
           */
          alState: 0 | 1 | 2 | 3 | 4 | 8;
          /**
           * True when the AL Status error indicator bit (bit 4) is set
           * @example false
           */
          error: boolean;
          /**
           * AL Status Code register (ETG.1000.6 §6.4.1). Non-zero when error is true; identifies the error cause (e.g. 0x0014 = No valid firmware).
           * @example 0
           */
          alStatusCode: number;
          /**
           * Whether the device answers at the station address the master gave it. `addressLost`: nothing answers at that address, but a device answers at its wire position. A reset, such as a power cycle, clears the address. Run `POST /api/scan` to command it again. `notAnswering`: nothing answers at that address or at its wire position. Check the cabling and the power. If devices were removed from the chain, run a scan. The wire position is checked by position only, so after a change to the chain the device that answers there can be a different one. When the value is not `answering`, the state of the device is unknown, and `alStatus`, `alState` and `alStatusCode` are 0.
           * @example "answering"
           */
          reachability: "answering" | "addressLost" | "notAnswering";
          /**
           * True when this device reached `step` (error clear and alState equal to `step`).
           * @example true
           */
          reached: boolean;
        }[];
      },
      | void
      | {
          /** @example "no device at bus position 9" */
          error: string;
        }
      | {
          /** Why the driver refuses state changes */
          error: string;
        }
      | {
          /**
           * Human-readable error message from the driver
           * @example "SDOread slave 1 0x2345:01 failed (no response — mailbox timeout)"
           */
          error: string;
        }
    >({
      path: `/api/devices/state/restart`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * No description
   *
   * @name GetDevices
   * @summary List all fieldbus devices
   * @request GET:/api/devices
   */
  getDevices = (params: RequestParams = {}) =>
    this.request<Device[], any>({
      path: `/api/devices`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the whole-bus process image: the byte sizes of each direction, the expected and last working counters and overall health, the number of retained image generations (one per map since the last scan or reset), and every mapped object resolved to its absolute bit offset. Padding in a mapping is left out, so the offsets can have gaps, and the lengths can add up to less than the size of the image. While an image is live `configured` is true and the layout describes it. When no image is published (no device is in SAFEOP/OP) but at least one generation has been mapped, `configured` is false and the layout describes the most recent retained generation — the last-known mapping — so a bus that has dropped out of SAFEOP/OP stays inspectable; `lastWkc` then holds the final exchange value and working-counter health does not apply. The object lists are empty only before any image has ever been mapped. Object `name` is populated only for devices whose object dictionary has been enumerated.
   *
   * @name GetProcessImage
   * @summary Inspect the published EtherCAT process image
   * @request GET:/api/process-image
   */
  getProcessImage = (params: RequestParams = {}) =>
    this.request<
      {
        /**
         * Whether an image is currently published for exchange
         * @example true
         */
        configured: boolean;
        /**
         * Size of the output image (master→slave) in bytes
         * @example 12
         */
        outputBytes: number;
        /**
         * Size of the input image (slave→master) in bytes
         * @example 16
         */
        inputBytes: number;
        /**
         * Working counter expected from the devices currently exchanging. A device in SAFEOP or OP counts 2 for mapped outputs and 1 for mapped inputs. A device below SAFEOP, or with the AL error flag set, counts 0.
         * @example 3
         */
        expectedWkc: number;
        /**
         * Working counter from the most recent exchange. 0 before the first exchange of an image and after a scan or a reset. -1 when no frame came back.
         * @example 3
         */
        lastWkc: number;
        /**
         * Whether the last working counter meets the expected value
         * @example true
         */
        healthy: boolean;
        /**
         * Cycles that answered with a working counter below the value expected at the time, counted since `POST /api/init` and cleared only by `POST /api/reset`. `healthy` is a sample of the most recent cycle and so cannot see a fault that has already cleared; this count can.
         *
         * It spans every re-map rather than resetting per image, because a re-map happens whenever a device is brought into or out of SAFEOP/OP — which is exactly when someone is chasing a fault. `generations` says how many images the count spans. Cycles missed while a device was being deliberately commanded out of an exchange state are not counted: the expectation is lowered before the transition is commanded.
         * @format int64
         * @example 0
         */
        shortWkcCycles: number;
        /**
         * Input frames the driver dropped since the process data was configured, summed over all devices. Only a transport that buffers input frames can drop one: a SPoE drive returns its frames in batches, and the oldest are dropped when the real-time loop falls more than 30 cycles behind. Every other transport reports 0.
         * @format int64
         * @example 0
         */
        droppedInputFrames: number;
        /**
         * Epoch microseconds of the first such cycle, 0 if there has been none
         * @format int64
         * @example 0
         */
        firstShortWkcUs: number;
        /**
         * Epoch microseconds of the most recent such cycle, 0 if there has been none
         * @format int64
         * @example 0
         */
        lastShortWkcUs: number;
        /**
         * Number of process images retained since the last scan or reset. Each map adds one.
         * @example 1
         */
        generations: number;
        /** Output-mapped objects (RxPDO), in image order */
        outputs: ProcessImageObject[];
        /** Input-mapped objects (TxPDO), in image order */
        inputs: ProcessImageObject[];
      },
      any
    >({
      path: `/api/process-image`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns a point-in-time snapshot of the RT cyclic loop: the configured period and target rate, the cumulative achieved rate, the executed- and skipped-cycle counters, per-cycle task-execution timing (last / worst / mean), and whether real-time scheduling was acquired. Skipped cycles accumulate whenever the loop cannot meet its period (common on non-RT hosts such as Windows userspace) — a steadily rising `skippedCycles`, or an `achievedHz` well below `targetHz`, means the configured period is too aggressive for the hardware. The counters run since the loop started or since the last change of the period with `PUT /api/game-loop`. Poll this endpoint and diff `executedCycles`/`skippedCycles` against `timestampUs` to chart the instantaneous rate over time.
   *
   * @name GetGameLoop
   * @summary Inspect real-time game-loop health
   * @request GET:/api/game-loop
   */
  getGameLoop = (params: RequestParams = {}) =>
    this.request<GameLoopHealth, void>({
      path: `/api/game-loop`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Retimes the running RT loop to a new cycle period, in microseconds. The change takes effect within one cycle, and the answer comes after it. It is transient — it is not written back to the config file, so a restart reverts to the configured `gameLoop.periodUs`. Intended for tuning on hosts that cannot sustain the configured rate: if `skippedCycles` climbs steadily (common on Windows userspace), raise the period (e.g. from 1000 to 2000 µs) until the loop meets its grid. Only the master cadence is retimed — the process-data recorder ring is not resized, and no drive-side watchdog is touched, so raising the period toward a drive's PDO/SM watchdog window can fault that drive. Applying a period starts a fresh health epoch: the cumulative counters (`executedCycles`, `skippedCycles`, the `achievedHz` average, and `maxExecNs`/`avgExecNs`) reset so the snapshot reflects only the new period — letting you see straight away whether the change improved the loop's health. The period that the loop already runs with changes nothing and keeps the counters. Returns the updated health snapshot.
   *
   * @name SetGameLoopPeriod
   * @summary Change the real-time cycle period
   * @request PUT:/api/game-loop
   */
  setGameLoopPeriod = (
    data: {
      /**
       * New cycle period in microseconds, at most one second.
       * @format int64
       * @min 1
       * @max 1000000
       * @example 2000
       */
      periodUs: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<GameLoopHealth, void>({
      path: `/api/game-loop`,
      method: "PUT",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * @description Returns the time now on the clock the recorder stamps every cycle with. Pass it as `from` or `to` of `GET` or `POST /api/process-data/dump` to dump only the cycles of one part of a run, with no reset between the parts. The server reads its own clock, so a client on another computer gets a mark that matches the timestamps of the cycles. A step of the server clock, for example by NTP, moves the cycles it stamps against the marks taken before it.
   *
   * @name GetProcessDataMark
   * @summary Read the recorder clock, to mark the start or the end of a dump span
   * @request GET:/api/process-data/mark
   */
  getProcessDataMark = (params: RequestParams = {}) =>
    this.request<
      {
        /**
         * Epoch microseconds of the server clock
         * @format int64
         * @example 1762952400123456
         */
        timestampUs: number;
      },
      any
    >({
      path: `/api/process-data/mark`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Streams the same `.mmpd` serialisation as the POST variant (the recorder's current span, with the process image embedded as a header) directly in the response body instead of writing a file — for the client SDK / browser, which parses the bytes offline. Request with `Accept: application/octet-stream`. Same span semantics as the POST; works in any state. When the recorder no longer held every cycle right after `from`, bit 0 of the `flags` field of the file is set.
   *
   * @name StreamProcessDataDump
   * @summary Stream the recorder ring as a binary .mmpd
   * @request GET:/api/process-data/dump
   */
  streamProcessDataDump = (
    query?: {
      /**
       * The start of the span, in epoch microseconds of the server clock, included. Take it from `GET /api/process-data/mark`. Without it, the span starts at the oldest cycle the recorder holds.
       * @format int64
       * @min 0
       */
      from?: number;
      /**
       * The end of the span, in epoch microseconds of the server clock, included. Without it, the span ends at the newest cycle at the instant of the call.
       * @format int64
       * @min 0
       */
      to?: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      Blob,
      {
        /** Human-readable reason the dump could not be produced */
        error: string;
      }
    >({
      path: `/api/process-data/dump`,
      method: "GET",
      query: query,
      ...params,
    });
  /**
   * @description Serialises the process-data recorder's current span — every cycle from the oldest still in the ring up to the newest at the instant of the call, or only the cycles between `from` and `to` — to a `.mmpd` file and returns its path. Each cycle's full raw input and output images, sequence, epoch-nanosecond timestamp, and working counter with the expected one are written, with the process image (per-device identity and PDO object layout, including object names and data types where the object dictionary has been enumerated) embedded as a header, so the file decodes fully offline with no running Motion Master and no live bus. Works in any state: while devices are exchanging (SAFEOP/OP) it captures tail→head at that moment and ignores cycles recorded afterwards; after the bus has left the exchange states it uses the most recent retained image layout. The file is written under the configured `recorder.dumpDir`, created if absent; by default that is a `dumps` subdirectory of the user-cache root, so the written file is also reachable through the `/api/user-cache` endpoints — list it, download it, or delete it there. The name is `dump-<UTC time>-<number>.mmpd`. The number counts the dumps since the server started, so two dumps in the same second get different names. Only the path is returned here. (Setting an explicit `recorder.dumpDir` outside the cache root opts out of that; the file is then only reachable from a shell on the server.)
   *
   * @name DumpProcessData
   * @summary Dump the recorder ring to a binary .mmpd file
   * @request POST:/api/process-data/dump
   */
  dumpProcessData = (
    query?: {
      /**
       * The start of the span, in epoch microseconds of the server clock, included. Take it from `GET /api/process-data/mark`. Without it, the span starts at the oldest cycle the recorder holds.
       * @format int64
       * @min 0
       */
      from?: number;
      /**
       * The end of the span, in epoch microseconds of the server clock, included. Without it, the span ends at the newest cycle at the instant of the call.
       * @format int64
       * @min 0
       */
      to?: number;
    },
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * Absolute path of the written .mmpd file
         * @example "/tmp/motion-master/dump-20260610T141530Z-0.mmpd"
         */
        path: string;
        /**
         * Number of cycles in the file
         * @format int64
         */
        rows: number;
        /** The recorder no longer held every cycle right after `from`: a re-map, a reset or a scan discarded some, or the ring overwrote them. The file holds the cycles of the span it still had. Bit 0 of the `flags` field of the file says the same. */
        incompleteStart: boolean;
      },
      | {
          /** Human-readable reason the dump could not be produced */
          error: string;
        }
      | {
          /**
           * Human-readable reason the dump could not be produced
           * @example "the recorder is empty — no cycles have been recorded yet"
           */
          error: string;
        }
      | {
          /** Human-readable reason the file could not be written */
          error: string;
        }
    >({
      path: `/api/process-data/dump`,
      method: "POST",
      query: query,
      format: "json",
      ...params,
    });
  /**
   * @description Returns the static ESC configuration the master programmed into every slave during the last scan: station/alias addresses, mapped process-data sizes, the mailbox transport windows, the distributed-clock setup, and the configured Sync Managers and FMMUs. Read from cached state with no bus I/O and valid once the bus has been scanned. The list is empty before any scan, or when the active transport has no ESC (e.g. SPoE). Numeric fields (SM/FMMU type, mailbox protocol bits, SM flags) are raw register values; the client decodes them. `deviceName` is empty when no known device occupies the slave.
   *
   * @name GetBusConfig
   * @summary Inspect each slave's static EtherCAT Slave Controller configuration
   * @request GET:/api/bus-config
   */
  getBusConfig = (params: RequestParams = {}) =>
    this.request<SlaveConfig[], any>({
      path: `/api/bus-config`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the bus as an ENI document, the vendor-neutral configuration a third-party master (acontis EC-Master, TwinCAT, CODESYS) replays to bring the same bus up. Where an ESI file describes one device family, an ENI describes one assembled network, and it is imperative rather than declarative: every configuration step is an EtherCAT datagram or a CoE download tagged with the AL-state transition it belongs to. The document carries each device's identity and addresses, its Sync Manager and FMMU register writes, its mailbox windows, its PDO assignment as CoE downloads, the AL-state walk with a read that holds the master until the device arrives, the cyclic frame, and the named process image. Conforms to ENI Schema 1.7 (ETG.2100). The bus must be configured. FMMUs and logical addresses come into being at the SAFEOP transition, so a bus in PREOP has no mapping to describe and the call returns 409. **This drives the bus.** Each device's SII is read for its port layout and bootstrap mailbox, and its PDO assignment is read over CoE, so the call costs one EEPROM read and a short burst of SDO uploads per device. It is an export action, not an accessor. Distributed clocks are left out, so the generated configuration runs in free-run — which is how Motion Master runs the bus itself. The `DC` element needs an `AssignActivate` word, and a SOMANET drive does not carry the SII category that holds one. `X-Eni-Warnings` counts the parts that were asked for and not answered; each is also logged. A warning costs one optional element, never the document: a device whose SII will not read keeps every init command.
   *
   * @name ExportEni
   * @summary Export the bus as an EtherCAT Network Information (ENI) file
   * @request GET:/api/eni
   */
  exportEni = (params: RequestParams = {}) =>
    this.request<
      Blob | Uint8Array,
      | {
          /** Human-readable reason the export could not be produced */
          error: string;
        }
      | {
          /** The field that could not be written */
          error: string;
        }
      | {
          error: string;
        }
    >({
      path: `/api/eni`,
      method: "GET",
      ...params,
    });
  /**
   * @description Returns every registered monitoring as a resource — its configuration plus, per parameter, how its value is sourced, and the current buffer fill.
   *
   * @name ListMonitorings
   * @summary List all monitorings
   * @request GET:/api/monitorings
   */
  listMonitorings = (params: RequestParams = {}) =>
    this.request<Monitoring[], any>({
      path: `/api/monitorings`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Registers a monitoring and starts sampling it off the real-time thread. Each parameter is classified once against the published process image: PDO-mapped objects are decoded from the live image; the rest are polled over SDO in the background. Create monitorings after the bus is operational so PDO objects are recognised as PDO. Monitoring is live-only — a parameter samples `null` while its owning device is not exchanging (SAFEOP/OP).
   *
   * @name CreateMonitoring
   * @summary Create a monitoring
   * @request POST:/api/monitorings
   */
  createMonitoring = (
    data: {
      /**
       * URL-safe unique id; also the WebSocket topic.
       * @pattern ^[A-Za-z0-9._-]{1,64}$
       * @example "left-leg"
       */
      topic: string;
      /**
       * Optional human-readable label.
       * @example "Left Leg"
       */
      name?: string;
      /**
       * Flush cadence in milliseconds (5–2000). Not a sample rate: every recorded cycle since the last flush is delivered, so a longer interval yields a larger batch rather than fewer samples. 16 ms (~one batch per 60 Hz display frame) is a good default for live plotting.
       * @min 5
       * @max 2000
       * @example 16
       */
      interval: number;
      /**
       * Objects to sample, each as `[devicePosition, index, subindex]`.
       * @minItems 1
       * @example [[1,8240,1],[1,24676,0]]
       */
      parameters: number[][];
    },
    params: RequestParams = {},
  ) =>
    this.request<
      Monitoring,
      {
        error: string;
      }
    >({
      path: `/api/monitorings`,
      method: "POST",
      body: data,
      type: ContentType.Json,
      format: "json",
      ...params,
    });
  /**
   * No description
   *
   * @name GetMonitoring
   * @summary Get a monitoring
   * @request GET:/api/monitorings/{topic}
   */
  getMonitoring = (topic: string, params: RequestParams = {}) =>
    this.request<Monitoring, void>({
      path: `/api/monitorings/${topic}`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Stops sampling and releases the monitoring's SDO parameters from the shared refresher — an object no remaining monitoring needs stops being polled.
   *
   * @name DeleteMonitoring
   * @summary Delete a monitoring
   * @request DELETE:/api/monitorings/{topic}
   */
  deleteMonitoring = (topic: string, params: RequestParams = {}) =>
    this.request<void, void>({
      path: `/api/monitorings/${topic}`,
      method: "DELETE",
      ...params,
    });
  /**
   * @description Returns one entry per file of the parameter cache, sorted by `id`. A file holds the object dictionary definitions of one device kind, keyed by vendor ID, product code and firmware version (object 0x100A), and no values. With it, a later scan of the same hardware skips the enumeration over SDO Information. A device without 0x100A is not cached. The list includes every file in the cache directory, also when the cache is turned off in the configuration, so that a file can still be read and deleted. A file of another format version, a file that is not valid JSON, and a file whose name does not match its contents are left out. The route does not touch the bus.
   *
   * @name ListParameterCacheFiles
   * @summary List the files of the parameter cache
   * @request GET:/api/parameter-cache
   */
  listParameterCacheFiles = (params: RequestParams = {}) =>
    this.request<ParameterCacheFile[], any>({
      path: `/api/parameter-cache`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the file that `id` names, unchanged, so that it can be saved or read offline. The id comes from `GET /api/parameter-cache`. The file holds `formatVersion`, `vendorId`, `productCode`, `firmwareVersion` and `parameters`, the object dictionary definitions of one device kind, with no values. The route reads the file also when the cache is turned off in the configuration. It does not touch the bus.
   *
   * @name GetParameterCacheFile
   * @summary Read one file of the parameter cache
   * @request GET:/api/parameter-cache/{id}
   */
  getParameterCacheFile = (id: string, params: RequestParams = {}) =>
    this.request<object, void>({
      path: `/api/parameter-cache/${id}`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Deletes the file that `id` names. The id comes from `GET /api/parameter-cache`. Use it when a firmware changed its object dictionary and kept its version string. A device that already has its parameter list keeps it. The device reads its object dictionary from the device again at the next scan, or at `POST /api/devices/{slavePosition}/parameters/init`. The route deletes the file also when the cache is turned off in the configuration. It does not touch the bus.
   *
   * @name DeleteParameterCacheFile
   * @summary Delete one file of the parameter cache
   * @request DELETE:/api/parameter-cache/{id}
   */
  deleteParameterCacheFile = (id: string, params: RequestParams = {}) =>
    this.request<void, void>({
      path: `/api/parameter-cache/${id}`,
      method: "DELETE",
      ...params,
    });
  /**
   * @description Returns every file in Motion Master's per-user cache directory, flattened: one entry per file with its full path relative to the cache root, whatever the nesting. Directories have no entries of their own. Independent of the bus — works whether or not a driver is initialised. The cache is a plain file store for data that should outlive a restart. The store itself neither validates nor interprets an upload — `PUT` accepts any bytes at any valid path, and putting a file here does not, on its own, make Motion Master do anything with it; the client chooses the paths. That is separate from whether a *feature* reads a given file, and several do: `parameters/` (the on-disk object-dictionary cache) and `dumps/` (`.mmpd` recorder dumps) are written and consumed by those features. `esis/` holds ESI files, which a client adds and the firmware installation stores from each package it caches, named `esi-<vendor>-<version>.xml`; a device whose vendor and firmware version (0x100A) match a file takes the units, ranges, descriptions and options of its parameters from it at the next scan or parameter init. Their files appear in this listing alongside everything else, so a client must not assume every entry was uploaded through this API, nor that deleting one is inconsequential.
   *
   * @name ListUserCacheFiles
   * @summary List the files in the user cache
   * @request GET:/api/user-cache
   */
  listUserCacheFiles = (params: RequestParams = {}) =>
    this.request<UserCacheListing, void>({
      path: `/api/user-cache`,
      method: "GET",
      format: "json",
      ...params,
    });
  /**
   * @description Returns the file verbatim, always as `application/octet-stream` and always with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and a `default-src 'none'; sandbox` CSP. The bytes are whatever a user uploaded, served from the API's own origin, so a browser must never *render* them — a rendered upload would be stored XSS against the origin that controls the drives, which CORS cannot help with. No extension is trusted to name a content type, and the attachment carries no `filename` (the path is user-controlled and must not reach a response header). Clients read the bytes and name the saved file themselves.
   *
   * @name GetUserCacheFile
   * @summary Download a user-cache file
   * @request GET:/api/user-cache/{path}
   */
  getUserCacheFile = (path: string, params: RequestParams = {}) =>
    this.request<Blob, void>({
      path: `/api/user-cache/${path}`,
      method: "GET",
      ...params,
    });
  /**
   * @description Writes the request body to the given path, creating parent directories as needed and replacing any existing file. The write is atomic — a concurrent reader sees either the old contents or the new one, never a partial file. The body is taken as raw bytes whatever its content type.
   *
   * @name PutUserCacheFile
   * @summary Upload a user-cache file
   * @request PUT:/api/user-cache/{path}
   */
  putUserCacheFile = (
    path: string,
    data: Blob | Uint8Array,
    params: RequestParams = {},
  ) =>
    this.request<
      {
        /**
         * The path written, relative to the cache root.
         * @example "configs/machine-a.json"
         */
        path: string;
        /**
         * Bytes written.
         * @example 20480
         */
        size: number;
      },
      void
    >({
      path: `/api/user-cache/${path}`,
      method: "PUT",
      body: data,
      type: ContentType.Binary,
      format: "json",
      ...params,
    });
  /**
   * @description Removes a file, or a directory and everything under it. Directories left empty between the removed path and the cache root are pruned, so no husks remain. A file the running server holds open is refused — see `deletable` on `UserCacheFile`.
   *
   * @name DeleteUserCacheFile
   * @summary Delete a user-cache file or directory
   * @request DELETE:/api/user-cache/{path}
   */
  deleteUserCacheFile = (path: string, params: RequestParams = {}) =>
    this.request<void, void>({
      path: `/api/user-cache/${path}`,
      method: "DELETE",
      ...params,
    });
}
