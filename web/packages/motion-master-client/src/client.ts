// The MotionMasterClient facade: a single connection object that composes the generated HTTP API
// (`client.api.*`, flat — e.g. `client.api.getVersion()`) with the WebSocket connection
// (`client.ws`). It is a *connection, not a model*: it holds no mutable device/parameter/AL state
// — the HTTP API and the monitoring stream are the source of truth. It runs in a browser and in
// Node.js 22 or later with the global `fetch` and `WebSocket` of either.

import createDebug from 'debug';
import { AlState, alStateName } from './al-state';
import type { Cia402State, OperationMode } from './cia402';
import { readConfig, type FieldbusSettings } from './config';
import type { EniExport, EniParseResult } from './eni';
import {
  CaptureError,
  ConnectionError,
  HttpError,
  MonitoringError,
  ProcedureError,
  ProcessDataDumpError,
  StateError,
} from './errors';
import { Api } from './generated/Api';
import type {
  AutoTuningRunRequest,
  AutoTuningRunResponse,
  Cia402Status,
  DeviceFile,
  EsiParseResult,
  EthernetDiscovery,
  HrdRecording,
  IcMuRestoreFile,
  IntegroVariant,
  ParameterCacheFile,
  ProcedureRequest,
  ProcedureSnapshot,
  SlaveInformationInterface,
  UserCacheListing,
} from './generated/data-contracts';
import type { ApiConfig } from './generated/http-client';
import { API_BASE_URL, WS_URL } from './constants';
import { MonitoringRecording } from './monitoring-recording';
import type { ObjectAddress } from './objects';
import { formatHex } from './hex';
import {
  type DeviceParameterAddress,
  objectAddressText,
  parameterTriple,
} from './parameter-address';
import { listen } from './stream';
import { encodeUserCachePath } from './user-cache';
import { formatTimes } from './format';
import { fieldbusTimeMs, serverTimeMs } from './server-timing';
import {
  type MonitoringBatch,
  type NotificationData,
  WebSocketConnection,
  type WebSocketConstructor,
} from './web-socket-connection';

export interface MotionMasterClientOptions {
  /** Origin of the HTTP API, such as `https://127.0.0.1:61447`. Default: the bundled localhost dev origin. */
  baseUrl?: string;
  /** URL of the WebSocket, such as `wss://127.0.0.1:62281`. Default: the bundled localhost dev origin. */
  wsUrl?: string;
  /**
   * The WebSocket class for `client.ws`. Default: the global `WebSocket` of the browser or of
   * Node.js. Pass the class of the `ws` package to give the WebSocket its own TLS options, through
   * `webSocketOptions`.
   */
  WebSocket?: WebSocketConstructor;
  /**
   * The second argument of the WebSocket constructor, such as `{ rejectUnauthorized: false }` for
   * the `ws` package. Set it only with `WebSocket` from `ws`: the global `WebSocket` takes no TLS
   * option, and a browser refuses an object here.
   */
  webSocketOptions?: unknown;
  /** Custom `fetch` forwarded to the HTTP client (e.g. request logging in tests). */
  customFetch?: ApiConfig['customFetch'];
  /** The body of `POST /api/init`, for example `{ driver: 'soem', networkAdapter: 'eth0' }`. */
  fieldbus?: FieldbusSettings;
}

export type { FieldbusSettings };

// One line for each step a helper takes, such as "found 1 device(s)". Off by default. Turn it on
// with DEBUG=motion-master-client in Node.js, or localStorage.debug = 'motion-master-client' in a
// browser.
const log = createDebug('motion-master-client');

// One line for each request: the method, the path, the status, the round trip that the client
// measured, and the times that the server reported in Server-Timing: `server`, and `fieldbus` for a
// request that ran a fieldbus operation. Off by default. Turn it on with
// DEBUG=motion-master-client:http, or with DEBUG=motion-master-client* together with the steps.
const logHttp = createDebug('motion-master-client:http');

/** Writes the line of one request to the `motion-master-client:http` log. */
function logRequest(request: Request, startMs: number, outcome: Response | string): void {
  const { pathname, search } = new URL(request.url);
  const roundTripMs = performance.now() - startMs;
  if (typeof outcome === 'string') {
    logHttp('%s %s %s %s', request.method, pathname + search, outcome, formatTimes(roundTripMs));
    return;
  }
  const times = formatTimes(roundTripMs, {
    serverMs: serverTimeMs(outcome),
    fieldbusMs: fieldbusTimeMs(outcome),
  });
  logHttp('%s %s %d %s', request.method, pathname + search, outcome.status, times);
}

/** An AL state that a device can be commanded to. `UNKNOWN` is only ever reported. */
export type TargetAlState = Exclude<AlState, typeof AlState.UNKNOWN>;

type Data<K extends keyof Api> = Api[K] extends (...args: never[]) => Promise<{ data: infer D }>
  ? D
  : never;

/** The target that `setTarget` writes: 0x607A, 0x60FF or 0x6071. */
export type Cia402TargetKind = Parameters<Api['setCia402Target']>[1]['target'];

/** The layout of a high resolution data recording: the selection the recording was made with. */
export type HrdData = Parameters<Api['readHrdRecording']>[1]['data'];

/** A scanned device, as `GET /api/devices` gives it. */
export type DeviceInfo = Data<'getDevices'>[number];

// The states a device climbs through, from the bottom. BOOT is not on it, because BOOT is reachable
// only from INIT. satisfied() orders the states with it.
const LADDER: AlState[] = [AlState.INIT, AlState.PREOP, AlState.SAFEOP, AlState.OP];

/** Returns whether a device in `current` already meets `target`. */
function satisfied(current: AlState, target: AlState, exact: boolean): boolean {
  if (current === target) {
    return true;
  }
  if (exact || current === AlState.BOOT || target === AlState.BOOT) {
    return false;
  }
  return LADDER.indexOf(current) > LADDER.indexOf(target);
}

/** Says which devices of a state change did not reach `step`, and why. */
function notReached(
  result: Data<'transitionToState'> | Data<'restartDevices'>,
  step: AlState,
): string {
  const failed = result.devices
    .filter((d) => !d.reached)
    .map(
      (d) =>
        `device ${d.slavePosition} in ${alStateName(d.alState)} with alStatusCode ` +
        formatHex(d.alStatusCode),
    )
    .join(', ');
  return `not every device reached ${alStateName(step)}: ${failed}`;
}

/** Waits `ms` milliseconds, or rejects with the reason of `signal` when it aborts first. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// How long monitoring() waits for the first row. After the span it waits two flush intervals for
// the last rows, and this margin on top.
const FIRST_ROW_TIMEOUT_MS = 5000;
const LAST_FLUSH_MARGIN_MS = 2000;

/** Returns a topic that no other monitoring has, such as `ts-1f3a9c0b7e2d`. */
function uniqueTopic(): string {
  return `ts-${globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

/**
 * Throws when `url` has none of `protocols`, such as `localhost:61447`, which parses as a URL of the
 * scheme `localhost`. `fetch` and `WebSocket` find that only at the first request, and report it as
 * a failed connection. A URL that does not parse at all passes, so that the Console, which builds
 * its client from a host the user typed, keeps running and shows the failed requests.
 */
function checkUrl(option: string, url: string, protocols: readonly string[]): void {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return;
  }
  if (!protocols.includes(protocol)) {
    const schemes = protocols.map((p) => p.slice(0, -1)).join(' or ');
    throw new Error(`${option} must be a URL that starts with ${schemes}: "${url}"`);
  }
}

/**
 * Returns the request of a failed fetch, for its error: the URL, the method and the headers. The
 * body is left out, because a stream cannot be read twice.
 */
function requestOf(input: RequestInfo | URL, init?: RequestInit): Request {
  if (input instanceof Request) {
    return new Request(input.url, { method: input.method, headers: input.headers });
  }
  return new Request(input, { method: init?.method, headers: init?.headers });
}

/**
 * Returns a `fetch` that throws a `ConnectionError` when a request does not reach the server and an
 * `HttpError` when the server refuses it. Every request of the client goes through it, `client.api`
 * included. The global `fetch` stays as it is.
 *
 * @param customFetch The `fetch` to wrap. Without it, the global `fetch` is read at each request, so
 *   a tool that replaces it later, such as MSW in the tests, still gets the requests.
 */
/** What a read of a file returns: its bytes, its text or its JSON. */
type BodyFormat = 'bytes' | 'text' | 'json';

async function decodeBody(response: Response, format: BodyFormat): Promise<unknown> {
  if (format === 'text') {
    return response.text();
  }
  if (format === 'json') {
    return response.json();
  }
  return new Uint8Array(await response.arrayBuffer());
}

function throwingFetch(customFetch?: typeof fetch): typeof fetch {
  return async (input, init) => {
    const doFetch = customFetch ?? globalThis.fetch;
    const startMs = performance.now();
    let response: Response;
    try {
      response = await doFetch(input, init);
    } catch (error) {
      if (logHttp.enabled) {
        logRequest(requestOf(input, init), startMs, error instanceof Error ? error.name : 'failed');
      }
      // fetch rejects with a TypeError when the request does not reach the server. An abort rejects
      // with an AbortError, which stays as it is.
      if (error instanceof TypeError) {
        const request = requestOf(input, init);
        const origin = new URL(request.url).origin;
        throw new ConnectionError(`cannot connect to ${origin}`, request, { cause: error });
      }
      throw error;
    }
    if (logHttp.enabled) {
      logRequest(requestOf(input, init), startMs, response);
    }
    if (!response.ok) {
      throw await HttpError.from(requestOf(input, init), response);
    }
    return response;
  };
}

export class MotionMasterClient {
  /**
   * The generated HTTP API client. Flat method surface: `client.api.getVersion()`,
   * `client.api.scan()`, `client.api.readSdo(...)`, ...
   */
  readonly api: Api;

  /**
   * The WebSocket connection: `client.ws.subscribe(topic, cb)`,
   * `client.ws.onNotification(cb)`. Connects lazily.
   */
  readonly ws: WebSocketConnection;

  /** The body of `POST /api/init`, from the options or from config.jsonc. */
  readonly fieldbus?: FieldbusSettings;

  private readonly httpBaseUrl: string;

  constructor(options: MotionMasterClientOptions = {}) {
    this.httpBaseUrl = options.baseUrl ?? API_BASE_URL;
    const wsUrl = options.wsUrl ?? WS_URL;
    checkUrl('baseUrl', this.httpBaseUrl, ['http:', 'https:']);
    checkUrl('wsUrl', wsUrl, ['ws:', 'wss:']);
    this.fieldbus = options.fieldbus;
    // Every request goes through throwingFetch, client.api included, so each refusal is an
    // HttpError and each request has its line in the http log.
    this.api = new Api({
      baseUrl: this.httpBaseUrl,
      customFetch: throwingFetch(options.customFetch),
    });
    this.ws = new WebSocketConnection({
      url: wsUrl,
      WebSocket: options.WebSocket,
      protocolsOrOptions: options.webSocketOptions,
    });
  }

  /**
   * Builds a client from config.jsonc. Node.js only.
   *
   * Without `path`, it reads config.jsonc in the current directory, and else config.jsonc in the
   * folder of the package. The first is for a client installed from npm. The second is for a clone
   * of the repository. The file gives the host, the two ports, the TLS verification and the
   * `fieldbus` object, the body of `POST /api/init`. config.example.jsonc is the template.
   *
   * `verify: false` turns off TLS verification for the whole process, because the built-in fetch
   * and WebSocket of Node.js take no TLS option. A certificate file in `verify` is refused: start
   * node with `NODE_EXTRA_CA_CERTS` instead.
   */
  static async fromConfig(options: { path?: string } = {}): Promise<MotionMasterClient> {
    return new MotionMasterClient(await readConfig(options.path));
  }

  /**
   * Opens the fieldbus driver, unless one is open already.
   *
   * Uses `fieldbus` when given, otherwise the settings of the client. Unlike `api.init`, a 409
   * "already initialised" counts as success, so a program can call this every time it starts.
   */
  async init(options: { fieldbus?: FieldbusSettings } = {}): Promise<void> {
    const body = options.fieldbus ?? this.fieldbus;
    if (body === undefined) {
      throw new Error('no fieldbus settings: pass them to MotionMasterClient or to init()');
    }
    try {
      await this.api.init(body);
      log('opened the %s driver', body.driver ?? 'soem');
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 409)) {
        throw error;
      }
    }
  }

  /**
   * Closes the fieldbus driver and forgets every device (`reset`).
   *
   * The server commands no AL state, so the devices stay in the state they are in. A reset with no
   * driver open also succeeds. Call `init()` before the next step that needs the bus.
   */
  async reset(): Promise<void> {
    await this.api.reset();
    log('closed the driver and forgot every device');
  }

  /**
   * Scans the bus and returns the number of devices found (`scan`).
   *
   * The devices stay in INIT. Call `init()` first. Unlike `ensureScanned()`, this scans every time
   * and returns 0 rather than throwing when the bus is empty.
   */
  async scan(): Promise<number> {
    const found = (await this.api.scan()).data.slaves;
    log('found %d device(s)', found);
    return found;
  }

  /**
   * Returns the scanned devices, in bus order, as `GET /api/devices` gives them (`getDevices`).
   * The list is empty before the first scan.
   */
  async devices(): Promise<DeviceInfo[]> {
    return (await this.api.getDevices()).data;
  }

  /**
   * Returns every parameter of a device, each with its value and metadata. The list is the object
   * dictionary as the server enumerated it (`getDeviceParameters`).
   */
  async parameters(slavePosition: number): Promise<Data<'getDeviceParameters'>> {
    return (await this.api.getDeviceParameters(slavePosition)).data;
  }

  /**
   * Builds the parameter list of a device again and returns it (`initializeDeviceParameters`). The
   * definitions come from the parameter cache, or from a read of the object dictionary. With
   * `readValues`, the server also reads the value of every entry. The device must be in PREOP,
   * SAFEOP or OP.
   */
  async initializeParameters(
    slavePosition: number,
    options: { readValues?: boolean } = {},
  ): Promise<Data<'initializeDeviceParameters'>> {
    const readValues = options.readValues ?? false;
    return (await this.api.initializeDeviceParameters(slavePosition, { readValues })).data;
  }

  /**
   * Reads the value of every parameter of a device and returns the list
   * (`readAllDeviceParameterValues`). The list stays as it is. A PDO-mapped entry comes from the process
   * image while the device exchanges process data, and every other entry is read by SDO. An entry
   * that fails to read keeps its value, and its `syncState` says so. The device must be in PREOP,
   * SAFEOP or OP and must have a parameter list.
   */
  async readAllParameterValues(
    slavePosition: number,
  ): Promise<Data<'readAllDeviceParameterValues'>> {
    return (await this.api.readAllDeviceParameterValues(slavePosition)).data;
  }

  /** Returns the .hardware_description of a device, parsed (`getDeviceHardwareDescription`). */
  async hardwareDescription(slavePosition: number): Promise<Data<'getDeviceHardwareDescription'>> {
    return (await this.api.getDeviceHardwareDescription(slavePosition)).data;
  }

  /**
   * Reads one object of a device and returns its value, decoded by the server. The address gives
   * the type of the value: `readParameterValue(1, Cia402.STATUSWORD)` is a `Promise<number>`.
   */
  async readParameterValue<T>(slavePosition: number, address: ObjectAddress<T>): Promise<T> {
    const response = await this.api.readDeviceParameterValue(
      slavePosition,
      address.index,
      address.subindex,
    );
    return response.data.value as T;
  }

  /**
   * Writes one object, converted by the server to its data type (`writeDeviceParameterValue`), and returns the
   * value that the server reads back. The server writes a PDO-mapped object of an exchanging device
   * into the process data, and any other object with an SDO download.
   *
   *     await client.writeParameterValue(1, Cia402.TARGET_VELOCITY, 0);
   */
  async writeParameterValue<T>(
    slavePosition: number,
    address: ObjectAddress<T>,
    value: T,
  ): Promise<T> {
    const body = { value: value as Data<'writeDeviceParameterValue'>['value'] };
    const response = await this.api.writeDeviceParameterValue(
      slavePosition,
      address.index,
      address.subindex,
      body,
    );
    return response.data.value as T;
  }

  /**
   * Reads many objects, of one or more devices, in one request (`readDeviceParameterValues`). Returns one
   * result for each, in the same order. A read that fails does not throw and does not stop the ones
   * after it. Its value is `null`, and its `error` says why, so check `error` of every result.
   *
   *     await client.readParameterValues([
   *       [1, Cia402.STATUSWORD],
   *       [2, Cia402.STATUSWORD],
   *     ]);
   */
  async readParameterValues(
    objects: [slavePosition: number, address: ObjectAddress<unknown>][],
  ): Promise<Data<'readDeviceParameterValues'>> {
    const body = objects.map(([slavePosition, address]) => [
      slavePosition,
      address.index,
      address.subindex,
    ]);
    return (await this.api.readDeviceParameterValues(body)).data;
  }

  /**
   * Writes many objects, of one or more devices, in one request (`writeDeviceParameterValues`). Returns
   * one result for each, in the same order. `via` is `'pdo'` for a value in the process data,
   * `'sdo'` for one written by SDO, and `null` for one that was not written. A value that fails does
   * not throw and does not stop the ones after it, so check `error` of every result.
   *
   *     await client.writeParameterValues([
   *       [1, Cia402.TARGET_VELOCITY, 0],
   *       [2, Cia402.TARGET_VELOCITY, 0],
   *     ]);
   */
  async writeParameterValues(
    values: [slavePosition: number, address: ObjectAddress<unknown>, value: unknown][],
  ): Promise<Data<'writeDeviceParameterValues'>> {
    const body = values.map(([slavePosition, address, value]) => [
      slavePosition,
      address.index,
      address.subindex,
      value,
    ]);
    return (await this.api.writeDeviceParameterValues(body)).data;
  }

  /**
   * Returns the raw bytes of one object, read with an SDO upload (`readSdo`). `readParameterValue()`
   * decodes the value by its data type instead, and `integerFromBytes()` turns bytes into an integer.
   */
  async readSdo(slavePosition: number, index: number, subindex: number): Promise<Uint8Array> {
    return new Uint8Array((await this.api.readSdo(slavePosition, index, subindex)).data.data);
  }

  /** Writes raw bytes to one object with an SDO download (`writeSdo`). */
  async writeSdo(
    slavePosition: number,
    index: number,
    subindex: number,
    data: Uint8Array | readonly number[],
  ): Promise<void> {
    await this.api.writeSdo(slavePosition, index, subindex, { data: [...data] });
  }

  /**
   * Returns the files on a device (`listDeviceFiles`), each with the size that the device reports.
   * `byteCount` is missing when the device reports a name without a size.
   */
  async listFiles(slavePosition: number): Promise<DeviceFile[]> {
    return (await this.api.listDeviceFiles(slavePosition)).data;
  }

  /**
   * Reads a file from a device over FoE (`foeReadFile`). The name is percent-encoded in the path,
   * so any name works, a space included. `format` says what to return: `'bytes'`, a `Uint8Array`
   * (the default), `'text'`, the file decoded as UTF-8, such as a CSV, `'json'`, the file parsed as
   * JSON. The names are those of the methods of a `fetch` response.
   */
  readFile(
    slavePosition: number,
    name: string,
    options?: { format?: 'bytes'; signal?: AbortSignal },
  ): Promise<Uint8Array>;
  readFile(
    slavePosition: number,
    name: string,
    options: { format: 'text'; signal?: AbortSignal },
  ): Promise<string>;
  readFile(
    slavePosition: number,
    name: string,
    options: { format: 'json'; signal?: AbortSignal },
  ): Promise<unknown>;
  async readFile(
    slavePosition: number,
    name: string,
    options: { format?: BodyFormat; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    const { format = 'bytes', signal } = options;
    // No response format: the generated client returns the answer with its body unread.
    const response = await this.api.foeReadFile(slavePosition, encodeURIComponent(name), {
      signal,
    });
    return decodeBody(response, format);
  }

  /**
   * Writes a file to a device over FoE (`foeWriteFile`), and replaces a file of the same name. A
   * string is written as UTF-8.
   */
  async writeFile(
    slavePosition: number,
    name: string,
    content: Uint8Array | string,
    options: { signal?: AbortSignal } = {},
  ): Promise<void> {
    const body = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    await this.api.foeWriteFile(slavePosition, encodeURIComponent(name), body, {
      signal: options.signal,
    });
  }

  /** Removes a file from the flash of a device (`deleteDeviceFile`). */
  async removeFile(slavePosition: number, name: string): Promise<void> {
    await this.api.deleteDeviceFile(slavePosition, encodeURIComponent(name));
  }

  /**
   * Reads the SII of a device, the configuration in its EEPROM (`readSii`). `format` says what to
   * return: `'json'`, the parsed SII (the default), or `'bytes'`, the raw EEPROM image.
   */
  readSii(
    slavePosition: number,
    options?: { format?: 'json'; signal?: AbortSignal },
  ): Promise<SlaveInformationInterface>;
  readSii(
    slavePosition: number,
    options: { format: 'bytes'; signal?: AbortSignal },
  ): Promise<Uint8Array>;
  async readSii(
    slavePosition: number,
    options: { format?: 'json' | 'bytes'; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    const { format = 'json', signal } = options;
    if (format === 'json') {
      return (await this.api.readSii(slavePosition, { signal })).data;
    }
    // The Accept header selects the raw image. With no response format, the generated client
    // returns the answer with its body unread.
    const response = await this.api.readSii(slavePosition, {
      format: undefined,
      headers: { Accept: 'application/octet-stream' },
      signal,
    });
    return new Uint8Array(await response.arrayBuffer());
  }

  /**
   * Writes a raw SII image to the EEPROM of a device (`writeSii`). A wrong image can leave the
   * device unidentifiable, and the device takes the new image only after a power cycle.
   */
  async writeSii(
    slavePosition: number,
    image: Uint8Array,
    options: { signal?: AbortSignal } = {},
  ): Promise<void> {
    await this.api.writeSii(slavePosition, image, { signal: options.signal });
  }

  /**
   * Decodes a raw SII image (`parseSii`), such as a file that `readSii()` saved, and returns the
   * parsed SII. No device is involved.
   */
  async parseSii(
    image: Uint8Array,
    options: { signal?: AbortSignal } = {},
  ): Promise<SlaveInformationInterface> {
    return (await this.api.parseSii(image, { signal: options.signal })).data;
  }

  /**
   * Reads the high resolution data recording of a device (`readHrdRecording`): the files that the
   * `hrd-streaming` procedure left on the drive, decoded as `data` says. `format` says what to
   * return: `'json'`, the decoded recording (the default), or `'csv'`, the recording as CSV text,
   * a header row of column names and then one row per sample.
   */
  readHrdRecording(
    slavePosition: number,
    data: HrdData,
    options?: { format?: 'json'; signal?: AbortSignal },
  ): Promise<HrdRecording>;
  readHrdRecording(
    slavePosition: number,
    data: HrdData,
    options: { format: 'csv'; signal?: AbortSignal },
  ): Promise<string>;
  async readHrdRecording(
    slavePosition: number,
    data: HrdData,
    options: { format?: 'json' | 'csv'; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    const { format = 'json', signal } = options;
    if (format === 'json') {
      return (await this.api.readHrdRecording(slavePosition, { data }, { signal })).data;
    }
    // The Accept header selects the CSV. With no response format, the generated client returns the
    // answer with its body unread.
    const response = await this.api.readHrdRecording(
      slavePosition,
      { data },
      { format: undefined, headers: { Accept: 'text/csv' }, signal },
    );
    return response.text();
  }

  /**
   * Reads an object until `predicate(value)` is true, and returns that value.
   *
   * Each read is `readParameterValue()`, so a PDO-mapped object of an exchanging device costs no bus
   * transfer. `timeoutMs` is 1000 and `intervalMs` 50 when not given.
   *
   *     await client.waitForParameterValue(1, Cia402.STATUSWORD, (sw) => (sw & 0x0400) !== 0); // target reached
   *
   * Throws a `DOMException` named `TimeoutError` with the last value when the predicate is still
   * false after `timeoutMs`, and the reason of `signal` when it aborts.
   */
  async waitForParameterValue<T>(
    slavePosition: number,
    address: ObjectAddress<T>,
    predicate: (value: T) => unknown,
    options: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal } = {},
  ): Promise<T> {
    const { timeoutMs = 1000, intervalMs = 50, signal } = options;
    const deadline = performance.now() + timeoutMs;
    for (;;) {
      signal?.throwIfAborted();
      const value = await this.readParameterValue(slavePosition, address);
      if (predicate(value)) {
        return value;
      }
      if (performance.now() >= deadline) {
        const where = objectAddressText(address.index, address.subindex);
        throw new DOMException(
          `device ${slavePosition} ${where} is ${String(value)} after ${timeoutMs} ms`,
          'TimeoutError',
        );
      }
      await sleep(intervalMs, signal);
    }
  }

  /**
   * Scans when the last scan is missing or wrong, and moves no device.
   *
   * A program that needs the devices known but no AL state calls this instead of `ensureState()`,
   * so that it leaves every device where it is, BOOT included. Call `init()` first.
   *
   * Throws a `StateError` when the scan finds no device.
   */
  async ensureScanned(): Promise<void> {
    // Over SPoE, devicesOnWire is null, so `required` stays false before the first scan.
    // devicesScanned is 0 until a scan ran on either driver.
    const scan = (await this.api.getScanStatus()).data;
    if (scan.required || scan.devicesScanned === 0) {
      log('scanning the bus');
      if ((await this.scan()) === 0) {
        throw new StateError('no devices on the bus');
      }
    }
  }

  /**
   * Brings the devices to the AL state a program needs.
   *
   * Scans when the last scan is missing or wrong, then asks the server to walk each device to
   * `state` (`transitionToState`), one legal transition at a time. A device already above `state`
   * stays where it is, because SAFEOP and OP keep the mailbox of PREOP. Pass `exact: true` when the
   * program needs that one state. A target of BOOT is always exact. Without `positions`, every
   * scanned device counts. Call `init()` first.
   *
   * Throws a `StateError` when a device does not answer or does not reach `state`.
   */
  async ensureState(
    state: TargetAlState,
    options: { positions?: number[]; exact?: boolean } = {},
  ): Promise<void> {
    const { positions, exact = false } = options;
    await this.ensureScanned();

    const query = positions?.length ? { positions: positions.join(',') } : undefined;
    const devices = (await this.api.getDeviceStates(query)).data;
    for (const d of devices) {
      if (d.reachability !== 'answering') {
        throw new StateError(`device ${d.slavePosition} is ${d.reachability}`);
      }
    }
    const group = devices
      .filter((d) => !satisfied(d.alState, state, exact))
      .map((d) => d.slavePosition);
    if (group.length === 0) {
      return;
    }
    log('device(s) [%s] -> %s', group.join(', '), alStateName(state));
    const result = (await this.api.transitionToState({ state, positions: group })).data;
    if (!result.ok) {
      throw new StateError(notReached(result, state));
    }
  }

  /**
   * Restarts devices through INIT, then walks them up to the AL state `target`.
   *
   * The server does the walk (`restartDevices`), one state at a time. Without `positions`, every
   * scanned device restarts. Scans first when the last scan is missing or wrong. Call `init()`
   * first. A restart drops each device out of process data exchange, so a drive that was enabled
   * is disabled.
   *
   * Throws a `StateError` when a device does not reach a step.
   */
  async restart(target: TargetAlState, options: { positions?: number[] } = {}): Promise<void> {
    const { positions } = options;
    await this.ensureScanned();
    const who = positions?.length ? `[${positions.join(', ')}]` : 'all';
    log('restart device(s) %s -> %s', who, alStateName(target));
    const body = positions?.length ? { state: target, positions } : { state: target };
    const result = (await this.api.restartDevices(body)).data;
    if (!result.ok) {
      throw new StateError(notReached(result, result.step));
    }
  }

  /**
   * Subscribes to the topic of a monitoring and yields each batch of rows from the WebSocket.
   * The monitoring must exist already: create it with `client.api.createMonitoring`. A batch is a
   * list of rows, `[timestampUs, v0, v1, ...]`, with the values in the order of the parameters of
   * the monitoring. The stream is lossless: a batch holds every cycle recorded since the batch
   * before. Leaving the `for await` loop unsubscribes.
   *
   *     for await (const rows of client.streamMonitoring('left-leg')) { ... }
   *
   * An abort of `signal` ends the loop with its reason. `close()` ends the loop, and any other close
   * of the WebSocket throws a `ConnectionError`, because the batches sent meanwhile are lost.
   */
  streamMonitoring(
    topic: string,
    options: { signal?: AbortSignal } = {},
  ): AsyncGenerator<MonitoringBatch, void, undefined> {
    return listen(
      (listener: (rows: MonitoringBatch) => void) => this.ws.subscribe(topic, listener),
      { signal: options.signal, onClose: (listener) => this.ws.onClose(listener) },
    );
  }

  /**
   * Writes the CiA402 operation mode (0x6060) of a drive (`setCia402OperationMode`), such as
   * `OperationMode.CYCLIC_SYNC_VELOCITY`.
   *
   * The server waits until 0x6061 shows the mode, so the drive runs in it when this returns.
   * Returns the CiA402 status. Throws an `HttpError`, 409, when the drive does not take the mode.
   */
  async setOperationMode(slavePosition: number, mode: OperationMode): Promise<Cia402Status> {
    return (await this.api.setCia402OperationMode(slavePosition, { mode })).data;
  }

  /**
   * Writes the target of one kind, `'position'`, `'velocity'` or `'torque'` (`setCia402Target`).
   * The value is in the units of the object: 0x607A, 0x60FF or 0x6071.
   */
  async setTarget(slavePosition: number, kind: Cia402TargetKind, value: number): Promise<void> {
    await this.api.setCia402Target(slavePosition, { target: kind, value });
  }

  /**
   * Brings a drive to Operation Enabled, and returns its CiA402 status.
   *
   * The server walks the CiA402 state machine (`transitionToCia402State`), and it leaves a quick
   * stop. The device must exchange process data.
   */
  async enable(slavePosition: number): Promise<Cia402Status> {
    return this.toCia402State(slavePosition, 'OperationEnabled');
  }

  /** Brings a drive to Switch On Disabled, and returns its CiA402 status. */
  async disable(slavePosition: number): Promise<Cia402Status> {
    return this.toCia402State(slavePosition, 'SwitchOnDisabled');
  }

  /**
   * Sends a quick stop to a drive (`runCia402Command`), and returns its CiA402 status.
   *
   * It returns at once. The drive stops on its quick stop ramp, and 0x605A says the state it ends
   * in.
   */
  async quickStop(slavePosition: number): Promise<Cia402Status> {
    return (await this.api.runCia402Command(slavePosition, { command: 'quickStop' })).data;
  }

  private async toCia402State(
    slavePosition: number,
    state: Extract<Cia402State, 'OperationEnabled' | 'SwitchOnDisabled'>,
  ): Promise<Cia402Status> {
    return (await this.api.transitionToCia402State(slavePosition, { state })).data;
  }

  /**
   * Starts a procedure on a device and yields its snapshot at every poll until the run ends.
   *
   * The last snapshot yielded has the final status: succeeded, failed or cancelled. Polling is
   * lossless, because every finished step keeps its status and value, so a step that starts and
   * ends between two polls still shows. When the caller leaves the loop before the run ends, the
   * run is cancelled, so that the drive does not continue alone. `pollIntervalMs` is 500 when not
   * given. An abort of `signal` ends the loop with its reason, and cancels the run too.
   *
   *     for await (const [snapshot, changed] of stepChanges(client.runProcedure(1, 'offset-detection'))) { ... }
   *
   * Throws a `ProcedureError` when the server refuses the start: 409 when another procedure runs on
   * the device, 404 when the device has no procedure of that name, 400 for a parameter the
   * procedure refuses.
   */
  async *runProcedure(
    slavePosition: number,
    name: string,
    options: { params?: ProcedureRequest; pollIntervalMs?: number; signal?: AbortSignal } = {},
  ): AsyncGenerator<ProcedureSnapshot, void, undefined> {
    const { params = {}, pollIntervalMs = 500, signal } = options;
    // An aborted signal starts no run. The start itself takes no signal: an abort while it is on
    // the way could leave a run going that this loop never cancels.
    signal?.throwIfAborted();
    let snapshot: ProcedureSnapshot;
    try {
      snapshot = (await this.api.startProcedure(slavePosition, name, params)).data;
    } catch (error) {
      if (!(error instanceof HttpError)) {
        throw error;
      }
      throw new ProcedureError(
        `${name} on device ${slavePosition}: ${error.reason} (HTTP ${error.status})`,
        { cause: error },
      );
    }
    try {
      for (;;) {
        yield snapshot;
        if (snapshot.status !== 'running') {
          return;
        }
        await sleep(pollIntervalMs, signal);
        snapshot = (await this.api.getProcedure(slavePosition, name, { signal })).data;
      }
    } finally {
      if (snapshot.status === 'running') {
        log('cancelling %s on device %d', name, slavePosition);
        // A failed cancel has nothing to add to the error or the early exit that brought the run
        // here.
        await this.api.cancelProcedure(slavePosition, name).catch(() => {});
      }
    }
  }

  /**
   * Subscribes to the notifications topic and yields the data of each notification.
   *
   * Every notification source publishes to the one `notifications` topic, so one subscription
   * receives every event, also a kind that a later server adds. `data.event` names the kind. Leaving
   * the `for await` loop unsubscribes.
   *
   * An abort of `signal` ends the loop with its reason. `close()` ends the loop, and any other close
   * of the WebSocket throws a `ConnectionError`, because the notifications sent meanwhile are lost.
   */
  notifications(
    options: { signal?: AbortSignal } = {},
  ): AsyncGenerator<NotificationData, void, undefined> {
    return listen(
      (listener: (data: NotificationData) => void) => this.ws.onNotification(listener),
      { signal: options.signal, onClose: (listener) => this.ws.onClose(listener) },
    );
  }

  /**
   * Records the rows of the parameters while `span` runs, and returns the recording.
   *
   * `parameters` is a list of `[devicePosition, index, subindex]` or `[devicePosition, address]`.
   * Create it after the devices are in SAFEOP or OP, because the server decides once, at creation,
   * whether each object comes from the process data or from SDO reads. Without `topic`, a unique one
   * is chosen. `intervalMs` is the flush cadence, 50 when not given.
   *
   * It creates the monitoring and waits for the first row, so nothing `span` does is missed. After
   * `span`, it waits for the rows of the last flush and deletes the monitoring, also when `span`
   * throws. The rows stay readable in the recording.
   *
   *     const m = await client.monitoring([[1, Cia402.VELOCITY_ACTUAL_VALUE]], async () => {
   *       // the move
   *     });
   *     const velocity = m.column(1, Cia402.VELOCITY_ACTUAL_VALUE);
   *
   * Throws a `MonitoringError` when the server refuses the monitoring, when no row arrives within
   * 5000 ms, when the rows of the last flush do not arrive, and when the WebSocket closes during the
   * recording. An error of `span` wins over them.
   *
   * An abort of `signal` stops the wait for the first row and for the last flush, deletes the
   * monitoring, and throws its reason. `span` gets no signal from here: pass the same signal to what
   * `span` waits for, so that it ends too.
   */
  async monitoring(
    parameters: readonly DeviceParameterAddress[],
    span: () => unknown,
    options: { intervalMs?: number; topic?: string; name?: string; signal?: AbortSignal } = {},
  ): Promise<MonitoringRecording> {
    const { intervalMs = 50, topic = uniqueTopic(), name, signal } = options;
    signal?.throwIfAborted();
    // Throws when there is no WebSocket class, before the monitoring exists on the server.
    this.ws.assertAvailable();
    const body = {
      topic,
      interval: intervalMs,
      parameters: parameters.map(parameterTriple),
      ...(name === undefined ? {} : { name }),
    };
    let created;
    try {
      created = (await this.api.createMonitoring(body)).data;
    } catch (error) {
      if (!(error instanceof HttpError)) {
        throw error;
      }
      throw new MonitoringError(
        `cannot create monitoring ${topic}: ${error.reason} (HTTP ${error.status})`,
        { cause: error },
      );
    }
    const recording = new MonitoringRecording(topic, created.parameters);

    // The WebSocket listener counts the batches and wakes the one wait that runs at a time. A close
    // of the WebSocket and an abort of the signal wake it too.
    let batches = 0;
    let socketError: MonitoringError | null = null;
    let wake = () => {};
    const ended = () => socketError !== null || signal?.aborted === true;
    const waitFor = (condition: () => boolean, timeoutMs: number) =>
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(condition()), timeoutMs);
        wake = () => {
          if (condition() || ended()) {
            clearTimeout(timer);
            resolve(condition());
          }
        };
        wake();
      });
    const onAbort = () => wake();
    signal?.addEventListener('abort', onAbort);
    let unsubscribe = () => {};
    let stopWatching = () => {};
    const stop = async () => {
      signal?.removeEventListener('abort', onAbort);
      // Stop watching first: the last unsubscribe can close the socket, which is no failure.
      stopWatching();
      unsubscribe();
      await this.api.deleteMonitoring(topic).catch(() => {});
    };

    // From here on the monitoring exists, so every failure deletes it.
    try {
      // Watch before subscribing, because subscribing opens the socket, which can fail at once.
      stopWatching = this.ws.onStateChange((state) => {
        if (state === 'closed') {
          socketError = new MonitoringError(
            `monitoring ${topic}: the WebSocket closed during the recording`,
          );
          wake();
        }
      });
      unsubscribe = this.ws.subscribe(topic, (rows) => {
        recording.rows.push(...rows);
        batches += 1;
        wake();
      });
      const arrived = await waitFor(() => recording.rows.length > 0, FIRST_ROW_TIMEOUT_MS);
      signal?.throwIfAborted();
      if (socketError !== null) {
        throw socketError;
      }
      if (!arrived) {
        throw new MonitoringError(`monitoring ${topic}: no row after ${FIRST_ROW_TIMEOUT_MS} ms`);
      }
    } catch (error) {
      await stop();
      throw error;
    }

    let flushed: boolean;
    const flushTimeoutMs = 2 * intervalMs + LAST_FLUSH_MARGIN_MS;
    try {
      await span();
    } finally {
      // A row is in a batch only after the next flush, so wait for two more batches.
      const target = batches + 2;
      flushed = await waitFor(() => batches >= target, flushTimeoutMs);
      await stop();
    }
    signal?.throwIfAborted();
    if (socketError !== null) {
      throw socketError;
    }
    if (!flushed) {
      throw new MonitoringError(
        `monitoring ${topic}: the rows of the last flush did not arrive within ${flushTimeoutMs} ms`,
      );
    }
    return recording;
  }

  /**
   * Starts a capture of the EtherCAT frames that runs until `stopCapture()` (`startCapture`).
   *
   * Returns once the capture records, with the path of its pcap file in the user cache. The capture
   * runs as a program of its own, so a reset, an init or a scan in between does not end it.
   * `networkAdapter` defaults to the network adapter of the bus, so name it when no bus is up.
   * `seconds` is the upper limit for a capture that is never stopped, 600 when not given.
   *
   * Throws a `CaptureError` with the server's reason when it refuses, for example while another
   * capture runs (409) or on Windows (501).
   */
  async startCapture(options: { networkAdapter?: string; seconds?: number } = {}): Promise<string> {
    const { networkAdapter, seconds } = options;
    const body = {
      ...(networkAdapter ? { networkAdapter } : {}),
      ...(seconds === undefined ? {} : { seconds }),
    };
    try {
      const started = (await this.api.startCapture(body)).data;
      log('capturing on %s into %s', started.networkAdapter, started.path);
      return started.path;
    } catch (error) {
      if (!(error instanceof HttpError)) {
        throw error;
      }
      throw new CaptureError(`the capture did not start: ${error.reason} (HTTP ${error.status})`, {
        cause: error,
      });
    }
  }

  /**
   * Stops the started capture and returns its path and summary (`stopCapture`).
   *
   * The result is the body of `POST /api/captures/stop`: `path`, the pcap file in the user cache,
   * and `summary`. Throws a `CaptureError` with the server's reason when no capture was started or
   * the capture failed.
   */
  async stopCapture(): Promise<Data<'stopCapture'>> {
    try {
      const stopped = (await this.api.stopCapture()).data;
      log('stopped the capture into %s', stopped.path);
      return stopped;
    } catch (error) {
      if (!(error instanceof HttpError)) {
        throw error;
      }
      throw new CaptureError(
        `the capture did not stop cleanly: ${error.reason} (HTTP ${error.status})`,
        { cause: error },
      );
    }
  }

  /**
   * Returns the recorder clock of the server now, in epoch microseconds (`getProcessDataMark`).
   *
   * Pass it as `fromUs` or `toUs` of `processDataDump()` to dump one part of a run. It is the
   * server's clock, the one that stamps every recorded cycle, so it matches the cycles also when this
   * client runs on another computer.
   */
  async processDataMark(): Promise<number> {
    return (await this.api.getProcessDataMark()).data.timestampUs;
  }

  /**
   * Returns the .mmpd dump of the recorder ring as bytes (`streamProcessDataDump`).
   *
   * `fromUs` and `toUs` limit it to the cycles of a span, both included, in epoch microseconds of the
   * server clock: take them from `processDataMark()`. Without them the dump is the whole ring.
   * `parseMmpd()` decodes the bytes. When the server no longer held every cycle right after
   * `fromUs`, the flags of the header have `MMPD_FLAG_INCOMPLETE_START` set.
   *
   * Returns `null` when the server has no cycle to dump: no process image was ever mapped, or no
   * cycle is in the span (409). Throws a `ProcessDataDumpError` for every other refusal.
   */
  async processDataDump(
    options: { fromUs?: number; toUs?: number; signal?: AbortSignal } = {},
  ): Promise<Uint8Array | null> {
    const { fromUs, toUs, signal } = options;
    let response: Response;
    try {
      // No response format: the generated client returns the answer with its body unread.
      response = await this.api.streamProcessDataDump(
        { from: fromUs, to: toUs },
        { headers: { Accept: 'application/octet-stream' }, signal },
      );
    } catch (error) {
      if (!(error instanceof HttpError)) {
        throw error;
      }
      if (error.status === 409) {
        log('no process-data dump: %s', error.reason);
        return null;
      }
      throw new ProcessDataDumpError(
        `the process-data dump failed: ${error.reason} (HTTP ${error.status})`,
        { cause: error },
      );
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  /**
   * Exports the bus as an ENI document (`exportEni`), with the number of parts the server could not
   * read.
   *
   * A bus that has not reached SAFEOP or OP answers 409, because before that there is no mapping to
   * describe. A refused request throws an HttpError.
   */
  async exportEni(options: { signal?: AbortSignal } = {}): Promise<EniExport> {
    // No response format: the generated client returns the answer with its body unread.
    const response = await this.api.exportEni({
      headers: { Accept: 'application/xml' },
      signal: options.signal,
    });
    const warnings = Number.parseInt(response.headers.get('X-Eni-Warnings') ?? '0', 10);
    return { xml: await response.text(), warnings: Number.isFinite(warnings) ? warnings : 0 };
  }

  /**
   * Reads an ENI document (`parseEni`) and returns its network, with each datagram annotated. Any
   * ENI that follows ETG.2100 is read, not only one that `exportEni()` wrote. A refused request
   * throws an HttpError.
   */
  async parseEni(xml: string, options: { signal?: AbortSignal } = {}): Promise<EniParseResult> {
    // The generated answer types `network` as a bare object; EniParseResult has the full shape.
    const response = await this.api.parseEni(xml, { signal: options.signal });
    return response.data as unknown as EniParseResult;
  }

  /**
   * Reads an ESI document (`parseEsi`) and returns every device it describes, each with its own
   * object table. No device is involved. `modules` limits the merge to these `ModuleIdent` values,
   * where a slot offers a choice; without it, every module that a slot references is merged.
   */
  async parseEsi(
    xml: string | Uint8Array,
    options: { modules?: number[]; signal?: AbortSignal } = {},
  ): Promise<EsiParseResult> {
    const { modules = [], signal } = options;
    // The document goes as bytes, because an ESI may declare an encoding other than UTF-8.
    const bytes = typeof xml === 'string' ? new TextEncoder().encode(xml) : xml;
    const query = modules.length > 0 ? { modules: modules.join(',') } : undefined;
    return (await this.api.parseEsi(bytes, query, { signal })).data;
  }

  /** Decodes the `.variant` file of an Integro (`parseIntegroVariant`). No device is involved. */
  async parseIntegroVariant(
    bytes: Uint8Array,
    options: { signal?: AbortSignal } = {},
  ): Promise<IntegroVariant> {
    return (await this.api.parseIntegroVariant(bytes, { signal: options.signal })).data;
  }

  /**
   * Decodes an iC-MU restore file, the `circulo_integrated_encoder_<port>_config.bin` that a
   * configuration writes (`parseIcMuRestoreFile`). No device is involved.
   */
  async parseIcMuRestoreFile(
    bytes: Uint8Array,
    options: { signal?: AbortSignal } = {},
  ): Promise<IcMuRestoreFile> {
    return (await this.api.parseIcMuRestoreFile(bytes, { signal: options.signal })).data;
  }

  /**
   * Finds the drives on a network adapter of the server (`discoverEthernetDevices`).
   * `networkAdapter` is the name or the MAC address of the network adapter. `durationMs` is how
   * long the server collects answers, 2000 when not given; 35000 also catches every drive that only
   * sends LLDP. The result has one row per drive, with its IP address, which `fieldbus.ipAddresses`
   * of a SPoE driver takes.
   */
  async discoverEthernetDevices(
    networkAdapter: string,
    options: { durationMs?: number; signal?: AbortSignal } = {},
  ): Promise<EthernetDiscovery> {
    const { durationMs, signal } = options;
    const result = (
      await this.api.discoverEthernetDevices({ networkAdapter, durationMs }, { signal })
    ).data;
    log('found %d device(s) on %s', result.devices.length, result.networkAdapter);
    return result;
  }

  /**
   * Returns the files in the user cache of the server (`listUserCacheFiles`): its `root` folder on
   * the computer of the server, and each file with its `path` relative to the root, its `size` and
   * its `modifiedMs`.
   */
  async listUserCacheFiles(options: { signal?: AbortSignal } = {}): Promise<UserCacheListing> {
    return (await this.api.listUserCacheFiles({ signal: options.signal })).data;
  }

  /**
   * Reads a file of the user cache (`getUserCacheFile`). `path` is relative to the root, with `/`
   * between the folders, such as `'dumps/recorder-1.mmpd'`. `format` says what to return, as for
   * `readFile()`: `'bytes'` (the default), `'text'` or `'json'`.
   */
  readUserCacheFile(
    path: string,
    options?: { format?: 'bytes'; signal?: AbortSignal },
  ): Promise<Uint8Array>;
  readUserCacheFile(
    path: string,
    options: { format: 'text'; signal?: AbortSignal },
  ): Promise<string>;
  readUserCacheFile(
    path: string,
    options: { format: 'json'; signal?: AbortSignal },
  ): Promise<unknown>;
  async readUserCacheFile(
    path: string,
    options: { format?: BodyFormat; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    const { format = 'bytes', signal } = options;
    // No response format: the generated client returns the answer with its body unread.
    const response = await this.api.getUserCacheFile(encodeUserCachePath(path), { signal });
    return decodeBody(response, format);
  }

  /**
   * Writes a file into the user cache (`putUserCacheFile`), and replaces a file of the same path.
   * The server creates the folders of the path. A string is written as UTF-8.
   */
  async writeUserCacheFile(
    path: string,
    content: Uint8Array | string,
    options: { signal?: AbortSignal } = {},
  ): Promise<void> {
    const body = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    await this.api.putUserCacheFile(encodeUserCachePath(path), body, { signal: options.signal });
  }

  /** Removes a file from the user cache (`deleteUserCacheFile`). */
  async removeUserCacheFile(path: string, options: { signal?: AbortSignal } = {}): Promise<void> {
    await this.api.deleteUserCacheFile(encodeUserCachePath(path), { signal: options.signal });
  }

  /**
   * Returns the files of the parameter cache (`listParameterCacheFiles`), sorted by `id`. Each
   * file holds the object dictionary of one vendor, product and firmware version, which a scan of
   * such a device reads from the cache instead of from the device.
   */
  async listParameterCacheFiles(
    options: { signal?: AbortSignal } = {},
  ): Promise<ParameterCacheFile[]> {
    return (await this.api.listParameterCacheFiles({ signal: options.signal })).data;
  }

  /**
   * Reads one file of the parameter cache (`getParameterCacheFile`), by the `id` that
   * `listParameterCacheFiles()` gives. `format` says what to return: `'json'`, the parsed file
   * (the default), or `'bytes'`, the file as the server keeps it.
   */
  readParameterCacheFile(
    id: string,
    options?: { format?: 'json'; signal?: AbortSignal },
  ): Promise<unknown>;
  readParameterCacheFile(
    id: string,
    options: { format: 'bytes'; signal?: AbortSignal },
  ): Promise<Uint8Array>;
  async readParameterCacheFile(
    id: string,
    options: { format?: 'json' | 'bytes'; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    const { format = 'json', signal } = options;
    // No response format: the generated client returns the answer with its body unread.
    const response = await this.api.getParameterCacheFile(id, { format: undefined, signal });
    return decodeBody(response, format);
  }

  /**
   * Removes one file of the parameter cache (`deleteParameterCacheFile`). A device that already has
   * its parameter list keeps it. Such a device reads its object dictionary from the device again at
   * the next scan or `initializeParameters()`.
   */
  async removeParameterCacheFile(
    id: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<void> {
    await this.api.deleteParameterCacheFile(id, { signal: options.signal });
  }

  /**
   * Runs one function of the auto-tuning program of the server (`runAutoTuning`), such as
   * `{ run: 'auto_tune_velocity_controller', data: { … } }`, and returns its result. The program
   * answers an input that it refuses with an `error` property in the result, not with an error
   * status, so a caller checks the result for one.
   */
  async runAutoTuning(
    request: AutoTuningRunRequest,
    options: { signal?: AbortSignal } = {},
  ): Promise<AutoTuningRunResponse> {
    return (await this.api.runAutoTuning(request, { signal: options.signal })).data;
  }

  /**
   * Returns the log of the server (`getLog`), the entries it keeps in memory, one per line, oldest
   * first.
   */
  async serverLog(options: { signal?: AbortSignal } = {}): Promise<string> {
    // No response format: the generated client returns the answer with its body unread.
    return (await this.api.getLog({ signal: options.signal })).text();
  }

  /** Closes the WebSocket connection (and cancels reconnection). The HTTP API needs no teardown. */
  close(): void {
    this.ws.close();
  }
}
