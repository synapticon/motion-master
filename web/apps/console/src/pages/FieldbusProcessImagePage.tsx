import { useQuery } from '@tanstack/react-query';
import { type ProcessImageObject, objectAddressText } from '@synapticon/motion-master-client';
import Callout from '../components/Callout';
import PageHeader from '../components/PageHeader';
import ProcessImageExplainer from '../components/ProcessImageExplainer';
import SlavePositionBadge from '../components/SlavePositionBadge';
import { useConnection } from '../contexts/ConnectionContext';
import { formatEpochUs } from '../utils/format';
import { btnOutline } from '../utils/styles';

function Stat({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: string;
  tone?: string;
  hint: string;
}) {
  return (
    <div className="border border-grey-200 px-4 py-3">
      <p className="text-[10px] uppercase tracking-wide text-grey-500 font-display">{label}</p>
      <p className={`font-mono text-lg mt-0.5 ${tone ?? 'text-grey-800'}`}>{value}</p>
      <p className="text-[11px] leading-snug text-grey-500 mt-1.5">{hint}</p>
    </div>
  );
}

const COLUMNS = [
  {
    label: 'Slave',
    width: 'w-16',
    hint: 'EtherCAT slave position on the bus (1-based; the master is position 0).',
  },
  {
    label: 'Device',
    width: 'w-48',
    hint: 'Human-readable name of the device at that slave position.',
  },
  {
    label: 'Object',
    width: 'w-28',
    hint: 'Object dictionary entry being mapped, as index:subindex (e.g. 6064:00).',
  },
  {
    label: 'Name',
    width: 'w-auto',
    hint: 'Name of the mapped object dictionary entry, read from the device when its parameters are initialized.',
  },
  {
    label: 'Byte',
    width: 'w-20',
    hint: "Byte offset within this direction's image (bitOffset / 8). Outputs and inputs are exchanged as separate images, so each direction is offset from 0 independently — inputs start at 0 of the input image, not after the outputs.",
  },
  {
    label: 'Bit',
    width: 'w-16',
    hint: 'Bit offset within that byte (bitOffset % 8), for sub-byte packed objects.',
  },
  { label: 'Bits', width: 'w-16', hint: 'Width of the mapped object in bits.' },
];

function MappingTable({
  title,
  entries,
  totalBytes,
  deviceName,
}: {
  title: string;
  entries: ProcessImageObject[];
  totalBytes: number;
  deviceName: (pos: number) => string;
}) {
  const mappedBits = entries.reduce((sum, e) => sum + e.bitLength, 0);
  // The server lists no padding, so the entries can cover less than the image.
  const unlistedBits = totalBytes * 8 - mappedBits;
  return (
    <section>
      <div className="flex items-baseline justify-between mb-3 gap-4">
        <p className="eyebrow">{title}</p>
        <p className="text-[11px] text-grey-500 font-mono whitespace-nowrap">
          {entries.length} {entries.length === 1 ? 'entry' : 'entries'} · {totalBytes}{' '}
          {totalBytes === 1 ? 'byte' : 'bytes'}
          {unlistedBits > 0 &&
            ` · ${unlistedBits} ${unlistedBits === 1 ? 'bit' : 'bits'} of padding`}
        </p>
      </div>
      {entries.length === 0 ? (
        <p className="text-xs text-grey-500">No objects mapped in this direction.</p>
      ) : (
        <div className="border border-grey-200 overflow-x-auto">
          <table className="w-full min-w-[640px] text-xs border-collapse table-fixed">
            <colgroup>
              {COLUMNS.map((c) => (
                <col key={c.label} className={c.width} />
              ))}
            </colgroup>
            <thead>
              <tr className="border-b border-grey-200 bg-grey-50">
                {COLUMNS.map((c) => (
                  <th
                    key={c.label}
                    title={c.hint}
                    className="text-left px-4 py-2 font-display uppercase tracking-wide text-grey-600 font-medium whitespace-nowrap cursor-help"
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr
                  key={`${e.slavePosition}-${e.index}-${e.subindex}-${e.bitOffset}`}
                  className="border-b border-grey-100 last:border-0"
                >
                  <td className="px-4 py-2">
                    <SlavePositionBadge position={e.slavePosition} />
                  </td>
                  <td
                    className="px-4 py-2 text-grey-600 truncate"
                    title={deviceName(e.slavePosition)}
                  >
                    {deviceName(e.slavePosition)}
                  </td>
                  <td className="px-4 py-2 font-mono whitespace-nowrap">
                    {objectAddressText(e.index, e.subindex)}
                  </td>
                  <td className="px-4 py-2 text-grey-800 truncate" title={e.name}>
                    {e.name || <span className="text-grey-400">—</span>}
                  </td>
                  <td className="px-4 py-2 font-mono">{Math.floor(e.bitOffset / 8)}</td>
                  <td className="px-4 py-2 font-mono">{e.bitOffset % 8}</td>
                  <td className="px-4 py-2 font-mono">{e.bitLength}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function FieldbusProcessImagePage() {
  const { api } = useConnection();

  const query = useQuery({
    queryKey: ['processImage'],
    queryFn: () => api.getProcessImage(),
    refetchInterval: 2000,
  });

  // Label each slave position with its device name, when the device list is available.
  const devicesQuery = useQuery({
    queryKey: ['devices'],
    queryFn: () => api.getDevices(),
    staleTime: Infinity,
  });
  const deviceNames = new Map(
    (devicesQuery.data?.data ?? []).map((d) => [d.slavePosition, d.name]),
  );
  const deviceName = (pos: number) => deviceNames.get(pos) ?? '';

  const img = query.data?.data;

  return (
    <div>
      <PageHeader
        eyebrow="Fieldbus"
        title="Process Image"
        description={
          <>
            The whole-bus EtherCAT process image published for cyclic exchange — what each device
            maps, where it sits in its direction's image, and the working-counter health. Rebuilt
            automatically whenever a device enters SAFEOP/OP from a lower state; each rebuild is a
            new <span className="font-mono">generation</span>.
          </>
        }
      />
      <div className="p-4 sm:px-8 sm:py-7 space-y-6">
        <ProcessImageExplainer />

        <div className="flex justify-end">
          <button
            onClick={() => query.refetch()}
            disabled={query.isFetching}
            className={btnOutline}
          >
            {query.isFetching ? 'Loading…' : 'Refresh'}
          </button>
        </div>

        {query.isError && (
          <p className="text-xs text-status-bad font-mono">Failed to load process image.</p>
        )}

        {query.isFetching && !query.data && <p className="text-xs text-grey-600">Loading…</p>}

        {img && !img.configured && img.generations === 0 && (
          <p className="text-xs text-grey-600">
            No process image has been published. Bring a device to SAFEOP or OP to map process data.
          </p>
        )}

        {img && (img.configured || img.generations > 0) && (
          <>
            {!img.configured && (
              <Callout variant="warning">
                Not currently exchanging — all devices have left SAFEOP/OP, so the live image was
                torn down. Showing the most recent published image (generation {img.generations}).
                Working-counter health does not apply while the bus is idle.
              </Callout>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <Stat
                label="Output bytes"
                value={String(img.outputBytes)}
                hint="Size of the outputs (RxPDO) section of the flat I/O image — data the master writes and sends to the slaves every cycle."
              />
              <Stat
                label="Input bytes"
                value={String(img.inputBytes)}
                hint="Size of the inputs (TxPDO) section of the flat I/O image — data the slaves return to the master every cycle."
              />
              <Stat
                label="Generations"
                value={String(img.generations)}
                hint="How many times the process image has been built since the last scan or reset. It is built again each time a device enters SAFEOP/OP from a lower state."
              />
              <Stat
                label="Working counter"
                value={img.configured ? `${img.lastWkc} / ${img.expectedWkc}` : 'Idle'}
                tone={
                  !img.configured
                    ? 'text-grey-400'
                    : img.healthy
                      ? 'text-status-good'
                      : 'text-status-bad'
                }
                hint="EtherCAT working counter: last observed vs expected. Each slave adds 2 for a successful write (outputs) and 1 for a successful read (inputs), so a drive doing both adds 3. A match means every device exchanged; a shortfall means one dropped out. Shows Idle when no device is in SAFEOP/OP."
              />
              <Stat
                label="Short cycles"
                value={img.shortWkcCycles.toLocaleString()}
                tone={img.shortWkcCycles > 0 ? 'text-status-bad' : 'text-status-good'}
                hint="Cycles that came back with a working counter below the expected value since the fieldbus was initialised — across every re-map, so bringing a device up or down does not erase it. The reading to the left describes the most recent cycle only, so a fault that has already cleared leaves it looking healthy; this count keeps it."
              />
            </div>

            {img.droppedInputFrames > 0 && (
              <Callout variant="warning">
                <p>
                  <strong>{img.droppedInputFrames.toLocaleString()}</strong> input{' '}
                  {img.droppedInputFrames === 1 ? 'frame was' : 'frames were'} dropped since the
                  process data was configured. A SPoE drive returns its input frames in batches, and
                  Motion Master takes one per cycle. When the cycle falls more than 30 frames
                  behind, the oldest are dropped, so monitoring has gaps.
                </p>
              </Callout>
            )}

            {img.shortWkcCycles > 0 && (
              <Callout variant="warning">
                <p>
                  <strong>{img.shortWkcCycles.toLocaleString()}</strong>{' '}
                  {img.shortWkcCycles === 1 ? 'cycle' : 'cycles'} came back with a working counter
                  below the expected value since the fieldbus was initialised — on each of them, at
                  least one device did not process the frame. First at{' '}
                  <span className="font-mono">{formatEpochUs(img.firstShortWkcUs)}</span>, last at{' '}
                  <span className="font-mono">{formatEpochUs(img.lastShortWkcUs)}</span>.
                </p>
                <p className="mt-1.5 text-grey-600">
                  Cycles a device missed while you were deliberately taking it out of SAFEOP/OP are
                  not counted here, so this is a fault the bus produced on its own — a cable, a
                  connector, or a device dropping out. The count survives a re-map and is cleared
                  only by <em>Reset</em>.
                </p>
              </Callout>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
              <MappingTable
                title="Outputs · RxPDO"
                entries={img.outputs}
                totalBytes={img.outputBytes}
                deviceName={deviceName}
              />
              <MappingTable
                title="Inputs · TxPDO"
                entries={img.inputs}
                totalBytes={img.inputBytes}
                deviceName={deviceName}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
