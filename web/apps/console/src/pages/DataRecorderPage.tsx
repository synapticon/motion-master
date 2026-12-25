import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  apiErrorMessage,
  deviceParameterText,
  formatBytes,
  isPlottableDataType,
  type MmpdFile,
  type MmpdPdoEntry,
  objectAddressText,
  parseMmpd,
} from '@synapticon/motion-master-client';
import Checkbox from '../components/Checkbox';
import PageHeader from '../components/PageHeader';
import RecorderExplainer from '../components/RecorderExplainer';
import ChartPanel, { type ChartTrace } from '../components/ChartPanel';
import SlavePositionBadge from '../components/SlavePositionBadge';
import { useConnection } from '../contexts/ConnectionContext';
import { DUMPS_FOLDER, userCacheBasename } from '../utils/userCache';
import { btnOutline } from '../utils/styles';

// One PDO object flattened across devices, for the series picker.
interface FlatEntry {
  key: string;
  devicePosition: number;
  deviceName: string;
  entry: MmpdPdoEntry;
  plottable: boolean;
}

function flatten(file: MmpdFile): FlatEntry[] {
  const out: FlatEntry[] = [];
  for (const device of file.header.devices) {
    for (const entry of device.entries) {
      out.push({
        key: `${device.slavePosition}:${entry.index}:${entry.subindex}:${entry.isOutput ? 'o' : 'i'}`,
        devicePosition: device.slavePosition,
        deviceName: device.name,
        entry,
        plottable: isPlottableDataType(entry.dataType),
      });
    }
  }
  return out;
}

// One object's checkbox row in the series picker (direction is conveyed by the column it sits in).
function EntryCheckbox({
  item,
  checked,
  onToggle,
}: {
  item: FlatEntry;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <label
      className={`flex items-center gap-2 py-0.5 text-[11px] ${
        item.plottable ? 'cursor-pointer' : 'text-grey-400 cursor-not-allowed'
      }`}
      title={item.plottable ? item.entry.name : 'Not a plottable numeric type'}
    >
      <Checkbox disabled={!item.plottable} checked={checked} onChange={onToggle} />
      <span className="font-mono">{objectAddressText(item.entry.index, item.entry.subindex)}</span>
      <span className="truncate">{item.entry.name}</span>
    </label>
  );
}

export default function DataRecorderPage() {
  const { api, client } = useConnection();
  const queryClient = useQueryClient();

  const [file, setFile] = useState<MmpdFile | null>(null);
  const [source, setSource] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [viewError, setViewError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Dumps written by "Dump to disk" land in the user cache, so they are listed with the same query
  // the Storage → User Cache page uses — one shared key, so a delete on either page refreshes both.
  const cacheQuery = useQuery({
    queryKey: ['user-cache'],
    queryFn: () => client.listUserCacheFiles(),
  });
  const dumps = useMemo(
    () =>
      (cacheQuery.data?.files ?? [])
        .filter((f) => f.path.startsWith(`${DUMPS_FOLDER}/`))
        // Newest first: the dump you just took is the one you want to open.
        .sort((a, b) => b.modifiedMs - a.modifiedMs),
    [cacheQuery.data],
  );

  // POST → writes a file on the server. Refresh the listing so the new dump appears below.
  const dumpMutation = useMutation({
    mutationFn: () => api.dumpProcessData(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['user-cache'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (path: string) => client.removeUserCacheFile(path),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['user-cache'] }),
  });

  function load(parsed: MmpdFile, src: string) {
    setFile(parsed);
    setSource(src);
    setViewError(null);
    // Auto-select the first plottable object so the chart isn't empty.
    const first = flatten(parsed).find((e) => e.plottable);
    setSelected(new Set(first ? [first.key] : []));
  }

  async function recordAndView() {
    setLoading(true);
    setViewError(null);
    try {
      const bytes = await client.processDataDump();
      if (bytes === null) {
        throw new Error('The server has no cycle to dump. Bring a device to SAFEOP or OP first.');
      }
      const parsed = parseMmpd(bytes);
      load(parsed, `Recorder ring — ${parsed.rowCount.toLocaleString()} cycles`);
    } catch (e) {
      setViewError(apiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  // Fetch a dump the server already wrote and plot it — no download/re-upload round trip, and it
  // works from a browser that never has filesystem access to the machine running Motion Master.
  async function openSavedDump(path: string) {
    setBusyPath(path);
    setViewError(null);
    try {
      const parsed = parseMmpd(await client.readUserCacheFile(path));
      load(parsed, `${userCacheBasename(path)} — ${parsed.rowCount.toLocaleString()} cycles`);
    } catch (e) {
      setViewError(apiErrorMessage(e));
    } finally {
      setBusyPath(null);
    }
  }

  function deleteSavedDump(path: string) {
    if (window.confirm(`Delete ${userCacheBasename(path)} from the server?`)) {
      deleteMutation.mutate(path);
    }
  }

  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0];
    e.target.value = ''; // let the same file be re-picked
    if (!picked) {
      return;
    }
    setLoading(true);
    setViewError(null);
    try {
      const parsed = parseMmpd(await picked.arrayBuffer());
      load(parsed, `${picked.name} — ${parsed.rowCount.toLocaleString()} cycles`);
    } catch (e) {
      setViewError(apiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  const flat = useMemo(() => (file ? flatten(file) : []), [file]);
  const shortWkcCycles = useMemo(() => file?.shortWkcCycles() ?? null, [file]);

  // The columns of the chosen objects: the time stamp of each cycle in epoch µs, then one decoded
  // column per object, with NaN while its device was not exchanging. The chart counts the seconds
  // from the first cycle, and its statistics of the cycle time read the time stamps, so they cover
  // the recorded loop whichever objects are chosen.
  const chart = useMemo(() => {
    const empty = { columns: [] as Float64Array[], traces: [] as ChartTrace[] };
    if (!file) {
      return empty;
    }
    const chosen = flat.filter((e) => selected.has(e.key) && e.plottable);
    if (chosen.length === 0) {
      return empty;
    }
    const ys = chosen.map((e) =>
      Float64Array.from(file.decodeSeries(e.entry), (v) => (v === null ? NaN : v)),
    );
    return {
      columns: [file.timestampsUs(), ...ys],
      traces: chosen.map((e, i): ChartTrace => ({
        column: i + 1,
        label: deviceParameterText(e.devicePosition, e.entry.index, e.entry.subindex),
        title: e.entry.name || '',
      })),
    };
  }, [file, flat, selected]);

  function toggle(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  // Group the picker by device, preserving image order.
  const byDevice = useMemo(() => {
    const groups: { position: number; name: string; outputs: FlatEntry[]; inputs: FlatEntry[] }[] =
      [];
    for (const e of flat) {
      let g = groups.find((x) => x.position === e.devicePosition);
      if (!g) {
        g = { position: e.devicePosition, name: e.deviceName, outputs: [], inputs: [] };
        groups.push(g);
      }
      (e.entry.isOutput ? g.outputs : g.inputs).push(e);
    }
    return groups;
  }, [flat]);

  return (
    <div>
      <PageHeader
        eyebrow="Data"
        title="Recorder"
        description={
          <>
            The lossless process-data recorder captures every cyclic exchange into a circular ring
            held in memory — full raw inputs and outputs, an epoch-nanosecond timestamp, and the
            working counter for each cycle. It is the source for the live monitoring stream and for
            the dumps below, which you can plot straight away, or keep on the server and reopen
            later.
          </>
        }
      />
      <div className="p-4 sm:px-8 sm:py-7 space-y-6">
        <RecorderExplainer />

        <div className="border border-grey-200 px-4 py-3 max-w-2xl">
          <p className="eyebrow mb-1">Recorder dump</p>
          <p className="text-[11px] leading-snug text-grey-600">
            A <span className="font-mono">.mmpd</span> dump is every process-data cycle currently in
            the ring — full raw inputs and outputs, with the current process-image layout embedded
            as a header — captured oldest→newest at the moment you act (works while exchanging too)
            and decodable fully offline. The three buttons differ in{' '}
            <span className="font-medium">where the dump ends up</span>:{' '}
            <span className="font-medium">Record &amp; view</span> keeps it nowhere and plots it
            here and now; <span className="font-medium">Dump to disk</span> stores it on the machine
            running Motion Master until you delete it, ready to reopen from the list below;{' '}
            <span className="font-medium">Open .mmpd file</span> reads one from <em>this</em>{' '}
            computer.
          </p>
          <div className="flex flex-wrap gap-2 mt-3">
            <button
              onClick={recordAndView}
              disabled={loading}
              className={btnOutline}
              title="Stream the current recorder ring into the browser and plot it"
            >
              {loading ? 'Working…' : 'Record & view'}
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={loading}
              className={btnOutline}
              title="Load and decode a .mmpd dump you saved earlier"
            >
              Open .mmpd file
            </button>
            <button
              onClick={() => dumpMutation.mutate()}
              disabled={dumpMutation.isPending}
              className={btnOutline}
              title="Write a .mmpd dump on the machine running Motion Master, kept until you delete it"
            >
              {dumpMutation.isPending ? 'Dumping…' : 'Dump to disk'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".mmpd,application/octet-stream"
              onChange={onPickFile}
              className="hidden"
            />
          </div>
          {viewError && <p className="text-[11px] text-status-bad mt-2">{viewError}</p>}
          {dumpMutation.isSuccess && (
            <p className="text-[11px] text-status-good mt-2 break-all">
              Wrote <span className="font-mono">{dumpMutation.data.data.path}</span>
            </p>
          )}
          {dumpMutation.isError && (
            <p className="text-[11px] text-status-bad mt-2">
              {apiErrorMessage(dumpMutation.error, 'Failed to write the dump.')}
            </p>
          )}
        </div>

        <div className="border border-grey-200 px-4 py-3 max-w-2xl">
          <div className="flex items-center justify-between gap-3">
            <p className="eyebrow">Saved dumps</p>
            <button
              onClick={() => cacheQuery.refetch()}
              disabled={cacheQuery.isFetching}
              className={btnOutline}
            >
              {cacheQuery.isFetching ? 'Loading…' : 'Refresh'}
            </button>
          </div>
          <p className="text-[11px] leading-snug text-grey-600 mt-1">
            Dumps <span className="font-medium">Dump to disk</span> left on the machine running
            Motion Master, in the <span className="font-mono">{DUMPS_FOLDER}/</span> folder of its
            user cache. <span className="font-medium">Open</span> decodes one straight into the
            chart below — the file never leaves the server, so this works from a browser with no
            access to that machine's filesystem. They are large and nothing removes them for you;
            the same files are listed with everything else under{' '}
            <Link to="/storage/user-cache" className="underline hover:text-ocean">
              Storage → User Cache
            </Link>
            .
          </p>

          {cacheQuery.isError && (
            <p className="text-[11px] text-status-bad mt-2">Failed to list the saved dumps.</p>
          )}

          {!cacheQuery.isError && dumps.length === 0 && (
            <p className="text-[11px] text-grey-500 mt-2">
              No saved dumps. <span className="font-medium">Dump to disk</span> writes one here —
              unless <span className="font-mono">recorder.dumpDir</span> points outside the cache
              directory, in which case dumps are written but cannot be reached from a browser.
            </p>
          )}

          {dumps.length > 0 && (
            <ul className="mt-3 border-t border-grey-100">
              {dumps.map((dump) => (
                <li
                  key={dump.path}
                  className="flex items-center justify-between gap-3 py-1.5 border-b border-grey-100 last:border-0"
                >
                  <span className="min-w-0">
                    <span className="font-mono text-[11px] break-all">
                      {userCacheBasename(dump.path)}
                    </span>
                    <span className="text-[11px] text-grey-500">
                      {' · '}
                      {formatBytes(dump.size)}
                      {' · '}
                      {new Date(dump.modifiedMs).toLocaleString()}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => openSavedDump(dump.path)}
                      disabled={busyPath === dump.path}
                      className={btnOutline}
                      title="Decode this dump on the server and plot it here"
                    >
                      {busyPath === dump.path ? 'Opening…' : 'Open'}
                    </button>
                    <button
                      onClick={() => deleteSavedDump(dump.path)}
                      disabled={deleteMutation.isPending}
                      className="border border-grey-300 text-grey-700 px-3 py-1.5 text-xs hover:bg-grey-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      Delete
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {file && (
          <div className="space-y-4">
            <div className="text-[11px] text-grey-600">
              <span className="font-medium text-grey-800">{source}</span>
              {' · '}
              {file.header.devices.length} device{file.header.devices.length === 1 ? '' : 's'}
              {shortWkcCycles !== null && (
                <>
                  {' · '}
                  <span
                    className={shortWkcCycles > 0 ? 'text-status-bad' : ''}
                    title="Cycles whose working counter was below the expected one. The inputs of a device can be those of an earlier cycle there."
                  >
                    {shortWkcCycles.toLocaleString()} short working counter cycle
                    {shortWkcCycles === 1 ? '' : 's'}
                  </span>
                </>
              )}
            </div>

            {chart.traces.length > 0 ? (
              <ChartPanel columns={chart.columns} traces={chart.traces} showCycleStats />
            ) : (
              <p className="text-sm text-grey-500">Select one or more objects below to plot.</p>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {byDevice.map((group) => (
                <div key={group.position} className="border border-grey-200 px-3 py-3">
                  <div className="flex items-center gap-2 mb-1.5">
                    <SlavePositionBadge position={group.position} />
                    <span className="text-[11px] font-medium text-grey-800 truncate">
                      {group.name}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-grey-400 mb-0.5">
                        Outputs
                      </p>
                      {group.outputs.length === 0 ? (
                        <p className="text-[11px] text-grey-300">None</p>
                      ) : (
                        group.outputs.map((item) => (
                          <EntryCheckbox
                            key={item.key}
                            item={item}
                            checked={selected.has(item.key)}
                            onToggle={() => toggle(item.key)}
                          />
                        ))
                      )}
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-grey-400 mb-0.5">
                        Inputs
                      </p>
                      {group.inputs.length === 0 ? (
                        <p className="text-[11px] text-grey-300">None</p>
                      ) : (
                        group.inputs.map((item) => (
                          <EntryCheckbox
                            key={item.key}
                            item={item}
                            checked={selected.has(item.key)}
                            onToggle={() => toggle(item.key)}
                          />
                        ))
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
