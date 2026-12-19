import { Fragment, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import PageHeader from '../components/PageHeader';
import Checkbox from '../components/Checkbox';
import ControlExplainer from '../components/ControlExplainer';
import EthernetDiscovery from '../components/EthernetDiscovery';
import { RequestTiming, requestTiming, type RequestTimingValue } from '../components/RequestTiming';
import SlavePositionBadge from '../components/SlavePositionBadge';
import { useConnection, type SpoeMode } from '../contexts/ConnectionContext';
import { btnOutline } from '../utils/styles';
import {
  AlState,
  alStateName,
  apiErrorMessage,
  formatHex,
  HttpError,
  type TargetAlState,
} from '@synapticon/motion-master-client';

// AL state transition targets, in the order the buttons are rendered. BOOT leads
// (it is the odd one out — file-transfer only) and is styled distinctly; the rest
// are colored per state so each is recognizable at a glance. The hint spells out
// what communication each state enables, since that is what users actually reason
// about when choosing a target.
type TransitionTarget = {
  value: TargetAlState;
  cls: string;
  hint: string;
};
// The targets of a restart, the end state first. A restart always starts at INIT.
const RESTART_TARGETS: TargetAlState[] = [
  AlState.OP,
  AlState.SAFEOP,
  AlState.PREOP,
  AlState.BOOT,
  AlState.INIT,
];

const TRANSITION_TARGETS: TransitionTarget[] = [
  {
    value: AlState.BOOT,
    cls: 'bg-status-warn text-grey-900 hover:brightness-95',
    hint: 'Firmware-download state, reachable only from INIT (and only returns to INIT). Just the FoE mailbox is available — no CoE/SDO, no process data. Its mailbox uses larger SyncManagers sized for firmware payloads.',
  },
  {
    value: AlState.INIT,
    cls: 'bg-grey-700 text-white hover:bg-grey-800',
    hint: 'No mailbox and no process data. Reachable directly from any state.',
  },
  {
    value: AlState.PREOP,
    cls: 'bg-ocean text-white hover:bg-ocean-dark',
    hint: 'Mailbox communication (CoE/SDO) is available. No process data yet.',
  },
  {
    value: AlState.SAFEOP,
    cls: 'bg-status-info text-white hover:brightness-110',
    hint: 'Inputs (TxPDO) are exchanged and the mailbox stays active; outputs are held in their safe state, not applied.',
  },
  {
    value: AlState.OP,
    cls: 'bg-green-600 text-white hover:brightness-110',
    hint: 'Everything active: inputs, outputs, and mailbox. The drive enters it only once valid outputs are already being sent.',
  },
];

const inputCls = 'border border-grey-300 px-3 py-2 text-sm w-full bg-white';
const labelCls = 'block text-xs text-grey-600 mb-1 uppercase tracking-wide';
const btnCls =
  'bg-syn-red text-white px-4 py-2 text-xs hover:bg-ocean disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer w-full transition-colors';

// The two roles a SPoE connection can take. The wording follows the mode-selection design.
const SPOE_MODES: { value: SpoeMode; title: string; description: string }[] = [
  {
    value: 'monitor',
    title: 'Monitoring mode',
    description:
      "The drive takes its commands and setpoints from a PLC or another master. Motion Master observes the process data and the control behaviour, and tunes parameters. It cannot change the drive's state.",
  },
  {
    value: 'control',
    title: 'Control mode',
    description:
      'Motion Master takes full control of the drive, to commission, maintain and configure it, send test signals and watch the response. No PLC or master controls it. If no SPoE message arrives within the watchdog time, 75 ms by default, the drive faults.',
  },
];

export default function FieldbusControlPage() {
  const queryClient = useQueryClient();
  const {
    api,
    driver,
    setDriver,
    networkAdapter,
    setNetworkAdapter,
    ipAddresses,
    setIpAddresses,
    spoeMode,
    setSpoeMode,
    spoePort,
    setSpoePort,
    hasScanned,
    setHasScanned,
    setIsInitialized,
    alreadyInitialized,
    setAlreadyInitialized,
  } = useConnection();
  const alStatusCodesQuery = useQuery({
    queryKey: ['alStatusCodes'],
    queryFn: () => api.getAlStatusCodes(),
    staleTime: Infinity,
  });
  const alStatusCodeMap = Object.fromEntries(
    (alStatusCodesQuery.data?.data ?? []).map((c) => [c.code, c]),
  );

  type DeviceState = { alState: number; error: boolean; alStatusCode: number };
  const [deviceStates, setDeviceStates] = useState<Record<number, DeviceState>>({});
  const [readingStates, setReadingStates] = useState(false);

  async function readStatesFor(positions: number[]) {
    if (positions.length === 0) {
      setDeviceStates({});
      return;
    }
    setReadingStates(true);
    try {
      const res = await api.getDeviceStates({ positions: positions.join(',') });
      const next: Record<number, DeviceState> = {};
      for (const entry of res.data) {
        next[entry.slavePosition] = {
          alState: entry.alState,
          error: entry.error,
          alStatusCode: entry.alStatusCode,
        };
      }
      setDeviceStates(next);
    } finally {
      setReadingStates(false);
    }
  }

  // Non-destructive refresh: re-read the device list and current AL states.
  // Unlike Scan this issues no bus reconfiguration, so slaves
  // keep their state (e.g. PREOP / OP). States are read off the freshly
  // re-fetched list so a refresh right after a scan reflects the new devices.
  async function refreshDevices() {
    const res = await devicesQuery.refetch();
    await readStatesFor(res.data?.data.map((d) => d.slavePosition) ?? []);
    // Keep the sidebar's shared AL-state query in sync with fieldbus actions
    // (scan / transition / manual refresh); the sidebar derives the mailbox icon from it.
    void queryClient.invalidateQueries({ queryKey: ['deviceStates'] });
  }

  // One address per line or separated by commas, in position order.
  const spoeAddresses = ipAddresses
    .split(/[\s,]+/)
    .map((a) => a.trim())
    .filter((a) => a.length > 0);
  const canInit = driver === 'spoe' ? spoeAddresses.length > 0 : networkAdapter.trim().length > 0;

  // Appends the addresses that discovery found and the user selected, after the ones in the list.
  function addIpAddresses(found: string[]) {
    const added = found.filter((a) => !spoeAddresses.includes(a));
    setIpAddresses([...spoeAddresses, ...added].join('\n'));
  }

  const initMutation = useMutation({
    mutationFn: () =>
      driver === 'spoe'
        ? api.init({
            driver,
            ipAddresses: spoeAddresses,
            spoe: { mode: spoeMode, port: Number(spoePort) || 8080 },
          })
        : api.init({ driver, networkAdapter }),
    onSuccess: () => {
      setAlreadyInitialized(false);
      setIsInitialized(true);
    },
    onError: (err) => {
      // 409 = already initialized on the server; surface it as info, not an error.
      if (err instanceof HttpError && err.status === 409) {
        setAlreadyInitialized(true);
        setIsInitialized(true);
      }
    },
  });

  const resetMutation = useMutation({
    mutationFn: () => api.reset(),
    onSuccess: () => {
      setHasScanned(false);
      setIsInitialized(false);
      setAlreadyInitialized(false);
      setDeviceStates({});
      queryClient.removeQueries({ queryKey: ['devices'] });
    },
  });

  const scanMutation = useMutation({
    mutationFn: () => api.scan(),
    onSuccess: () => {
      setHasScanned(true);
      // Pull the freshly discovered devices and their actual (post-scan: INIT)
      // states so the table reflects reality without a manual Refresh.
      return refreshDevices();
    },
  });

  const devicesQuery = useQuery({
    queryKey: ['devices'],
    queryFn: () => api.getDevices(),
    enabled: hasScanned,
  });

  // The list stays closed until its button reads it. After that, a change of the checkbox reads it
  // again.
  const [wiredOnly, setWiredOnly] = useState(true);
  const [networkAdaptersRequested, setNetworkAdaptersRequested] = useState(false);
  const networkAdaptersQuery = useQuery({
    queryKey: ['network-adapters', wiredOnly],
    queryFn: () => api.getNetworkAdapters({ wiredOnly }),
    enabled: networkAdaptersRequested,
  });

  const transitionMutation = useMutation({
    // Time just the transition request — the server blocks until devices settle (or time out),
    // so this is the real wall-clock the state change took. Measured here, not around onSuccess,
    // so the follow-up refresh below is excluded.
    mutationFn: async (state: TargetAlState) => {
      const start = performance.now();
      const res = await api.transitionToState({ state });
      return { res, timing: requestTiming(res, start) };
    },
    // The transition blocks server-side until devices arrive (or time out), so
    // re-read states afterwards to show where each device actually landed.
    onSuccess: () => refreshDevices(),
  });

  // Per-device transition: same endpoint, but scoped to a single slave via `positions`.
  // The server walks to the target one legal AL transition at a time, so the dropdown offers
  // every state and we surface where the slave ended up.
  // Last result is kept per slave position for the inline row feedback.
  type DeviceTransitionResult = {
    target: TargetAlState;
    alState: number;
    error: boolean;
    alStatusCode: number;
    timing: RequestTimingValue | null;
    requestError?: string;
  };
  const [deviceTransitionResult, setDeviceTransitionResult] = useState<
    Record<number, DeviceTransitionResult>
  >({});

  const deviceTransitionMutation = useMutation({
    mutationFn: async ({ position, state }: { position: number; state: TargetAlState }) => {
      const start = performance.now();
      const res = await api.transitionToState({ state, positions: [position] });
      return { position, target: state, res, timing: requestTiming(res, start) };
    },
    // Clear the previous result for this row as soon as a new transition starts.
    onMutate: ({ position }) => {
      setDeviceTransitionResult((prev) => {
        const next = { ...prev };
        delete next[position];
        return next;
      });
    },
    onSuccess: ({ position, target, res, timing }) => {
      // Scoped to one slave, so the response carries exactly that device.
      const entry =
        res.data.devices.find((d) => d.slavePosition === position) ?? res.data.devices[0];
      if (entry) {
        setDeviceTransitionResult((prev) => ({
          ...prev,
          [position]: {
            target,
            alState: entry.alState,
            error: entry.error,
            alStatusCode: entry.alStatusCode,
            timing,
          },
        }));
      }
      return refreshDevices();
    },
    onError: (err, { position, state }) => {
      setDeviceTransitionResult((prev) => ({
        ...prev,
        [position]: {
          target: state,
          alState: AlState.UNKNOWN,
          error: true,
          alStatusCode: 0,
          timing: null,
          requestError: apiErrorMessage(err),
        },
      }));
    },
  });

  // Restart: INIT, then one AL state at a time up to the chosen target. The server walks the
  // steps and stops at the first one a device does not reach, so the result names that step.
  const [restartTarget, setRestartTarget] = useState<TargetAlState>(8);
  const restartMutation = useMutation({
    mutationFn: async (target: TargetAlState) => {
      const start = performance.now();
      const res = await api.restartDevices({ state: target });
      return { target, res, timing: requestTiming(res, start) };
    },
    onSuccess: () => refreshDevices(),
  });
  // The bus-wide, the per-device and the restart transitions all command the same bus, so one in
  // flight blocks the other two.
  const anyTransitionPending =
    transitionMutation.isPending || deviceTransitionMutation.isPending || restartMutation.isPending;

  // When the device list first appears without us having read states yet — a page
  // refresh that restored the session, or navigating back to the Control page — read
  // the actual AL states once so the table isn't blank until a manual refresh.
  // Scan/transition set states themselves, so this only fills the initial gap.
  const autoReadStates = useRef(false);
  useEffect(() => {
    if (autoReadStates.current) {
      return;
    }
    if (devicesQuery.isSuccess && devicesQuery.data.data.length > 0) {
      autoReadStates.current = true;
      void readStatesFor(devicesQuery.data.data.map((d) => d.slavePosition));
    }
  }, [devicesQuery.isSuccess, devicesQuery.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <PageHeader
        eyebrow="Fieldbus"
        title="Control"
        description="Initialize the EtherCAT fieldbus, scan for slave devices, and command AL state transitions across the bus."
      />
      <div className="p-4 sm:px-8 sm:py-7 space-y-6">
        <ControlExplainer />

        {/* Row 1 — Init + Reset */}
        <section>
          <div className="grid grid-cols-1 2xl:grid-cols-4 gap-6">
            {/* Init */}
            <div className="border border-grey-200 p-5 space-y-4 2xl:col-span-3">
              <h3 className="text-sm font-display uppercase">Init</h3>
              <p className="text-xs text-grey-600">
                Initialize the fieldbus driver with the selected protocol: SOEM on a network network
                adapter, or SPoE to drives at IP addresses. Must be called before scanning.
              </p>
              <div className="space-y-3">
                <div>
                  <label className={labelCls}>Driver</label>
                  <select
                    value={driver}
                    onChange={(e) => setDriver(e.target.value as 'soem' | 'spoe')}
                    className={inputCls}
                  >
                    <option value="soem">SOEM (Simple Open EtherCAT Master)</option>
                    <option value="spoe">SPoE (SOMANET Protocol over Ethernet)</option>
                  </select>
                </div>
                {driver === 'spoe' && (
                  <>
                    <div>
                      <label className={labelCls}>Role of Motion Master</label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {SPOE_MODES.map((m) => (
                          <button
                            key={m.value}
                            type="button"
                            role="radio"
                            aria-checked={spoeMode === m.value}
                            onClick={() => setSpoeMode(m.value)}
                            className={`text-left border p-3 transition-colors cursor-pointer ${
                              spoeMode === m.value
                                ? 'border-syn-red bg-syn-red/5'
                                : 'border-grey-300 hover:border-grey-400'
                            }`}
                          >
                            <span className="block text-xs font-display font-medium uppercase tracking-wide">
                              {m.title}
                            </span>
                            <span className="block text-xs text-grey-700 mt-1 normal-case tracking-normal">
                              {m.description}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className={labelCls}>IP Addresses</label>
                      <textarea
                        value={ipAddresses}
                        onChange={(e) => setIpAddresses(e.target.value)}
                        placeholder={'192.168.0.10\n192.168.0.11'}
                        rows={3}
                        className={`${inputCls} font-mono`}
                      />
                      <p className="text-xs text-grey-600 mt-1">
                        One drive per line. The order is the position order, and a drive that does
                        not answer keeps its position. Each drive serves one client: while another
                        commissioning tool or another Motion Master holds a drive, this one gets no
                        answer from it.
                      </p>
                    </div>
                    <EthernetDiscovery onAdd={addIpAddresses} />
                    <div>
                      <label className={labelCls}>Port</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={spoePort}
                        onChange={(e) => setSpoePort(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                  </>
                )}
                {driver === 'soem' && (
                  <div>
                    <label className={labelCls}>Network adapter</label>
                    <input
                      type="text"
                      value={networkAdapter}
                      onChange={(e) => setNetworkAdapter(e.target.value)}
                      placeholder="network adapter name or MAC address"
                      className={inputCls}
                    />
                    <button
                      onClick={() => {
                        if (networkAdaptersRequested) {
                          void networkAdaptersQuery.refetch();
                        } else {
                          setNetworkAdaptersRequested(true);
                        }
                      }}
                      disabled={networkAdaptersQuery.isFetching}
                      className={`${btnOutline} w-full mt-2`}
                    >
                      {networkAdaptersQuery.isFetching ? 'Reading…' : 'Read Network Adapters'}
                    </button>
                    <label className="inline-flex items-center gap-2 text-xs text-grey-700 cursor-pointer mt-2">
                      <Checkbox checked={wiredOnly} onChange={setWiredOnly} />
                      Wired only: leave out the loopback, Wi-Fi and virtual adapters
                    </label>
                    {networkAdaptersQuery.isSuccess &&
                      networkAdaptersQuery.data.data.length === 0 && (
                        <p className="text-xs text-grey-600 mt-2">No network adapters found.</p>
                      )}
                    {networkAdaptersQuery.isSuccess &&
                      networkAdaptersQuery.data.data.length > 0 && (
                        <ul className="border border-grey-200 divide-y divide-grey-100 mt-2">
                          {networkAdaptersQuery.data.data.map((a) => (
                            <li key={a.name}>
                              <button
                                onClick={() => setNetworkAdapter(a.name)}
                                className="w-full text-left px-3 py-2 text-xs hover:bg-grey-50 transition-colors"
                              >
                                <span>{a.description || a.name}</span>
                                <span className="text-grey-500 ml-2 font-mono">{a.macLinux}</span>
                                {a.wired && <span className="text-grey-500 ml-2">wired</span>}
                                {a.description && (
                                  <span className="block text-grey-500 font-mono">{a.name}</span>
                                )}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                  </div>
                )}
              </div>
              <button
                onClick={() => initMutation.mutate()}
                disabled={initMutation.isPending || !canInit}
                className={btnCls}
              >
                {initMutation.isPending ? 'Initializing…' : 'Init'}
              </button>
              {!canInit && (
                <p className="text-grey-500 text-xs">
                  {driver === 'spoe'
                    ? 'Enter at least one IP address to initialize.'
                    : 'Select a network adapter to initialize.'}
                </p>
              )}
              {initMutation.isSuccess && <p className="text-status-good text-xs">Initialized</p>}
              {initMutation.isError &&
                !(initMutation.error instanceof HttpError && initMutation.error.status === 409) && (
                  <p className="text-status-bad text-xs">{apiErrorMessage(initMutation.error)}</p>
                )}
              {alreadyInitialized && !initMutation.isSuccess && (
                <div className="border-l-2 border-status-info bg-status-info/10 px-3 py-2">
                  <p className="text-xs font-display font-medium uppercase tracking-wide text-status-info">
                    Fieldbus already initialized
                  </p>
                  <p className="text-xs text-grey-700 mt-0.5">
                    Reusing the existing session. Reset first to re-initialize.
                  </p>
                </div>
              )}
            </div>

            {/* Reset */}
            <div className="border border-grey-200 p-5 space-y-4 2xl:col-span-1">
              <h3 className="text-sm font-display uppercase">Reset</h3>
              <p className="text-xs text-grey-600">
                Reset the fieldbus driver and clear the device list. Init must be performed again
                afterwards.
              </p>
              <button
                onClick={() => resetMutation.mutate()}
                disabled={resetMutation.isPending}
                className={btnCls}
              >
                {resetMutation.isPending ? 'Resetting…' : 'Reset'}
              </button>
              {resetMutation.isSuccess && <p className="text-status-good text-xs">Reset</p>}
              {resetMutation.isError && (
                <p className="text-status-bad text-xs">{apiErrorMessage(resetMutation.error)}</p>
              )}
            </div>
          </div>
        </section>

        {/* Row 2 — Scan + Transition to State */}
        <section>
          <div className="grid grid-cols-1 2xl:grid-cols-4 gap-6">
            {/* Scan + Devices */}
            <div className="border border-grey-200 p-5 space-y-4 2xl:col-span-3">
              <h3 className="text-sm font-display uppercase">Scan</h3>
              <p className="text-xs text-grey-600">
                Discover EtherCAT slaves on the bus. Requires a successful init first. Re-discovers
                the bus and resets all slaves to INIT — use Refresh below to update the list and
                states without disturbing slave state.
              </p>
              <button
                onClick={() => scanMutation.mutate()}
                disabled={scanMutation.isPending}
                className={btnCls}
              >
                {scanMutation.isPending ? 'Scanning…' : 'Scan'}
              </button>
              {scanMutation.isSuccess && (
                <p className="text-status-good text-xs">
                  {scanMutation.data.data.slaves}{' '}
                  {scanMutation.data.data.slaves === 1 ? 'slave' : 'slaves'} discovered
                </p>
              )}
              {scanMutation.isError && (
                <p className="text-status-bad text-xs">{apiErrorMessage(scanMutation.error)}</p>
              )}

              {hasScanned && (
                <div className="pt-2 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="eyebrow text-xs">Devices</p>
                    <div className="flex items-center gap-2">
                      <select
                        value={restartTarget}
                        disabled={anyTransitionPending}
                        onChange={(e) =>
                          setRestartTarget(Number(e.currentTarget.value) as TargetAlState)
                        }
                        title="The AL state the restart ends in."
                        className="border border-grey-300 px-2 h-[30px] text-xs bg-white disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {RESTART_TARGETS.map((target) => (
                          <option key={target} value={target}>
                            {alStateName(target)} ({target})
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={() => restartMutation.mutate(restartTarget)}
                        disabled={anyTransitionPending}
                        className={`${btnOutline} h-[30px] inline-flex items-center`}
                        title="Command every slave to INIT, then up one AL state at a time to the chosen target. Drops every slave out of process data exchange, so an enabled drive is disabled."
                      >
                        {restartMutation.isPending ? 'Restarting…' : 'Restart'}
                      </button>
                      <button
                        onClick={refreshDevices}
                        disabled={devicesQuery.isFetching || readingStates}
                        className={`${btnOutline} h-[30px] inline-flex items-center`}
                        title="Re-read the device list and AL states without re-scanning the bus — slaves keep their current state."
                      >
                        {devicesQuery.isFetching || readingStates ? 'Refreshing…' : 'Refresh'}
                      </button>
                    </div>
                  </div>
                  {restartMutation.isSuccess &&
                    (() => {
                      const { target, res, timing } = restartMutation.data;
                      const body = res.data;
                      const elapsed = (
                        <>
                          {' — '}
                          <RequestTiming timing={timing} className="" />
                        </>
                      );
                      if (body.ok) {
                        return (
                          <p className="text-status-good text-xs">
                            Restarted to {alStateName(target)} ({target}){elapsed}
                          </p>
                        );
                      }
                      const failed = body.devices.filter((d) => !d.reached);
                      const detail = failed
                        .map((d) => {
                          const stateLabel = alStateName(d.alState) ?? formatHex(d.alState, 2);
                          const codeEntry = d.error
                            ? (alStatusCodeMap[d.alStatusCode] ?? null)
                            : null;
                          const code = codeEntry
                            ? ` — ${formatHex(d.alStatusCode)} ${codeEntry.name}`
                            : '';
                          return `Device ${d.slavePosition} stuck in ${stateLabel} (${d.alState})${code}`;
                        })
                        .join('; ');
                      return (
                        <p className="text-status-bad text-xs">
                          Restart to {alStateName(target)} ({target}) stopped at{' '}
                          {alStateName(body.step)} ({body.step}){elapsed}. {detail}
                        </p>
                      );
                    })()}
                  {restartMutation.isError && (
                    <p className="text-status-bad text-xs">
                      {apiErrorMessage(restartMutation.error)}
                    </p>
                  )}
                  <p className="text-xs text-grey-600">
                    Use the <span className="font-medium">Action</span> dropdown to command an
                    individual slave to an AL state. The bus-wide buttons under “Transition to
                    State” move every slave at once.
                    <span className="font-medium"> Restart</span> commands every slave to INIT and
                    then up one state at a time to the chosen target, OP by default.
                  </p>
                  <div className="border border-grey-200 overflow-x-auto">
                    {devicesQuery.isFetching && !devicesQuery.data && (
                      <p className="p-4 text-xs text-grey-600">Loading devices…</p>
                    )}
                    {devicesQuery.isSuccess && devicesQuery.data.data.length === 0 && (
                      <p className="p-4 text-xs text-grey-600">No devices found.</p>
                    )}
                    {devicesQuery.isSuccess && devicesQuery.data.data.length > 0 && (
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-grey-200 bg-grey-50">
                            {[
                              'Position',
                              'Name',
                              'Vendor ID',
                              'Product Code',
                              'Revision',
                              'Serial',
                              'AL State',
                              'Action',
                            ].map((h) => (
                              <th
                                key={h}
                                className={`${h === 'Action' ? 'text-right' : 'text-left'} px-4 py-2 font-display uppercase tracking-wide text-grey-600 font-medium`}
                              >
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {devicesQuery.data.data.map((d) => {
                            const pos = d.slavePosition;
                            const rowPending =
                              deviceTransitionMutation.isPending &&
                              deviceTransitionMutation.variables?.position === pos;
                            // Block all per-device dropdowns while any transition (bus-wide or
                            // per-device) is in flight — they all command the same bus.
                            const busy = anyTransitionPending;
                            const result = deviceTransitionResult[pos];
                            return (
                              <Fragment key={pos}>
                                {/* When a transition result is shown, the row separator moves to the
                                    detail row below so the device row + its result read as one unit. */}
                                <tr
                                  className={result ? '' : 'border-b border-grey-100 last:border-0'}
                                >
                                  <td className="px-4 py-2">
                                    <SlavePositionBadge position={d.slavePosition} />
                                  </td>
                                  <td className="px-4 py-2">{d.name}</td>
                                  <td className="px-4 py-2 font-mono">
                                    {formatHex(d.vendorId, 8)}
                                  </td>
                                  <td className="px-4 py-2 font-mono">
                                    <span className="cursor-help" title={d.productName}>
                                      {formatHex(d.productCode, 8)}
                                    </span>
                                  </td>
                                  <td className="px-4 py-2 font-mono">
                                    {formatHex(d.revisionNumber, 8)}
                                  </td>
                                  <td className="px-4 py-2 font-mono">{d.serialNumber}</td>
                                  <td className="px-4 py-2">
                                    {deviceStates[d.slavePosition] !== undefined &&
                                    deviceStates[d.slavePosition].alState !== AlState.UNKNOWN
                                      ? (() => {
                                          const ds = deviceStates[d.slavePosition];
                                          const stateLabel =
                                            alStateName(ds.alState) ?? formatHex(ds.alState, 2);
                                          const errorEntry = ds.error
                                            ? (alStatusCodeMap[ds.alStatusCode] ?? null)
                                            : null;
                                          return (
                                            <span className={ds.error ? 'text-status-bad' : ''}>
                                              {stateLabel} ({ds.alState})
                                              {errorEntry && (
                                                <span
                                                  className="cursor-help"
                                                  title={errorEntry.description}
                                                >
                                                  {' — '}
                                                  {formatHex(ds.alStatusCode)} {errorEntry.name}
                                                  {errorEntry.terminal && (
                                                    <span
                                                      className="ml-1 cursor-help text-grey-600"
                                                      title="Terminal: the slave cannot reach the requested state by retrying. Re-init, reflash, or power cycle is required."
                                                    >
                                                      (terminal)
                                                    </span>
                                                  )}
                                                </span>
                                              )}
                                              {ds.error && !errorEntry && (
                                                <span>
                                                  {' — '}
                                                  {formatHex(ds.alStatusCode)}
                                                </span>
                                              )}
                                            </span>
                                          );
                                        })()
                                      : '—'}
                                  </td>
                                  <td className="px-4 py-2 text-right">
                                    <select
                                      value=""
                                      disabled={busy}
                                      onChange={(e) => {
                                        const state = Number(
                                          e.currentTarget.value,
                                        ) as TargetAlState;
                                        // Reset to the placeholder so re-selecting the same target
                                        // re-fires.
                                        e.currentTarget.value = '';
                                        if (state) {
                                          deviceTransitionMutation.mutate({ position: pos, state });
                                        }
                                      }}
                                      title="Bring just this slave to an AL state, one legal step at a time."
                                      className="border border-grey-300 px-2 py-1 text-xs bg-white disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                    >
                                      <option value="">
                                        {rowPending ? 'Transitioning…' : 'Change AL state…'}
                                      </option>
                                      {TRANSITION_TARGETS.map((t) => (
                                        <option key={t.value} value={t.value}>
                                          {alStateName(t.value)} ({t.value})
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                </tr>
                                {/* Transition result on its own full-width row, right-aligned so it
                                    sits under the Action dropdown that produced it. Long AL-status
                                    messages wrap here without widening the column or shifting the table. */}
                                {result && (
                                  <tr className="border-b border-grey-100 last:border-0">
                                    <td colSpan={8} className="px-4 pb-2 pt-0 text-xs text-right">
                                      <span className="text-grey-500">Slave {pos}: </span>
                                      {(() => {
                                        if (result.requestError) {
                                          return (
                                            <span className="text-status-bad">
                                              {result.requestError}
                                            </span>
                                          );
                                        }
                                        const reached =
                                          !result.error && result.alState === result.target;
                                        if (reached) {
                                          return (
                                            <span className="text-status-good">
                                              → {alStateName(result.target)} ({result.target})
                                              {result.timing && (
                                                <>
                                                  {' — '}
                                                  <RequestTiming
                                                    timing={result.timing}
                                                    className=""
                                                  />
                                                </>
                                              )}
                                            </span>
                                          );
                                        }
                                        const stateLabel =
                                          alStateName(result.alState) ??
                                          formatHex(result.alState, 2);
                                        const codeEntry = result.error
                                          ? (alStatusCodeMap[result.alStatusCode] ?? null)
                                          : null;
                                        const code = result.error
                                          ? ` — ${formatHex(result.alStatusCode)}${codeEntry ? ` ${codeEntry.name}` : ''}`
                                          : '';
                                        // Stuck in INIT with no error reported: usually a drive
                                        // carried over from another master that needs a power-cycle
                                        // (same case the bus-wide panel explains).
                                        const silentInit =
                                          result.target !== 1 &&
                                          result.alState === AlState.INIT &&
                                          !result.error &&
                                          result.alStatusCode === 0;
                                        return (
                                          <span className="text-status-bad">
                                            stuck in {stateLabel} ({result.alState}){code}
                                            {silentInit && (
                                              <span className="block text-grey-600">
                                                No error reported — if moved from another master,
                                                power-cycle and rescan.
                                              </span>
                                            )}
                                          </span>
                                        );
                                      })()}
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Transition to State */}
            <div className="border border-grey-200 p-5 space-y-4 2xl:col-span-1">
              <h3 className="text-sm font-display uppercase">Transition to State</h3>
              <p className="text-xs text-grey-600">
                Command all slaves to transition to an EtherCAT AL state. Requires a successful scan
                first.
              </p>
              <p className="text-xs text-grey-600">
                The server takes each slave there one legal step at a time. Going up is step by step
                — INIT → PREOP → SAFEOP → OP — a drop of several states is one step (e.g. OP →
                INIT), and BOOT is entered and left only through INIT. The walk stops at the first
                step a slave does not reach, and its AL status code says why.
              </p>
              <div className="space-y-4">
                {TRANSITION_TARGETS.map(({ value, cls, hint }) => {
                  const isThisPending =
                    transitionMutation.isPending && transitionMutation.variables === value;
                  return (
                    <div key={value} className="space-y-1.5">
                      <button
                        onClick={() => transitionMutation.mutate(value)}
                        disabled={anyTransitionPending}
                        className={`${cls} px-4 py-2 text-xs w-full font-display uppercase tracking-wide transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer`}
                      >
                        {isThisPending ? 'Transitioning…' : `${alStateName(value)} (${value})`}
                      </button>
                      <p className="text-xs text-grey-600">{hint}</p>
                    </div>
                  );
                })}
              </div>
              {transitionMutation.isSuccess &&
                transitionMutation.variables !== undefined &&
                transitionMutation.data &&
                (() => {
                  // The request returns HTTP 200 whenever the bus was commanded — it does NOT mean
                  // the devices arrived. The server reports per-device truth in `ok` /
                  // `devices[].reached` (a device commanded to PREOP can stay in INIT with AL
                  // status code "No error"), so branch on that here rather than treating any 200 as
                  // a successful transition.
                  const target = transitionMutation.variables;
                  const body = transitionMutation.data.res.data;
                  const elapsed = (
                    <>
                      {' — '}
                      <RequestTiming timing={transitionMutation.data.timing} className="" />
                    </>
                  );
                  if (body.ok) {
                    return (
                      <p className="text-status-good text-xs">
                        Transitioned to {alStateName(target)} ({target}){elapsed}
                      </p>
                    );
                  }
                  const failed = body.devices.filter((d) => !d.reached);
                  const detail = failed
                    .map((d) => {
                      const stateLabel = alStateName(d.alState) ?? formatHex(d.alState, 2);
                      const codeEntry = d.error ? (alStatusCodeMap[d.alStatusCode] ?? null) : null;
                      const code = codeEntry
                        ? ` — ${formatHex(d.alStatusCode)} ${codeEntry.name}`
                        : '';
                      return `Device ${d.slavePosition} stuck in ${stateLabel} (${d.alState})${code}`;
                    })
                    .join('; ');
                  // A device that stays in Init (1) after being asked to leave it, with the error
                  // bit clear and AL status code 0x0000 ("No error"), is not reporting a fault —
                  // its firmware silently isn't servicing the transition. The usual cause is a
                  // drive that was last run by a different EtherCAT master and moved over without a
                  // power-cycle; the firmware latches state that only cutting power clears. Surface
                  // that, since the silent no-error failure is otherwise baffling.
                  const silentlyStuckInInit =
                    target !== 1 &&
                    failed.some(
                      (d) => d.alState === AlState.INIT && !d.error && d.alStatusCode === 0,
                    );
                  return (
                    <>
                      <p className="text-status-bad text-xs">
                        Failed to reach {alStateName(target)} ({target}){elapsed}. {detail}
                      </p>
                      {silentlyStuckInInit && (
                        <p className="text-grey-600 text-xs">
                          The drive reports no error — it is silently ignoring the request. If you
                          just moved this drive from another EtherCAT master, power-cycle it once
                          after connecting, then scan again.
                        </p>
                      )}
                    </>
                  );
                })()}
              {transitionMutation.isError && (
                <p className="text-status-bad text-xs">
                  {apiErrorMessage(transitionMutation.error)}
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
