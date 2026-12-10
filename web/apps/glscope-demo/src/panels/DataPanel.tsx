import type { GlscopeMemory } from 'glscope';
import { WAVEFORMS, USED_SETTINGS, type Waveform } from '../generator.ts';
import {
  ActionField,
  CheckField,
  ErrorText,
  FieldGrid,
  Intro,
  NumberField,
  RangeField,
  SelectField,
  SubHeading,
  TextField,
} from '../controls.tsx';
import { DATA_HELP, GENERATOR_HELP, TAB_HELP } from '../help.ts';
import {
  GENERATOR_FIELDS,
  QUANTITIES,
  megabytes,
  type GeneratorTexts,
  type SharedTexts,
  type TraceShape,
} from '../model.ts';

/** What the memory estimate counts, after its numbers. */
const MEMORY_NOTE =
  'It counts what the chart holds with these rows on the canvas it has now, with the reduction in use when it is on. The info line above the chart shows what the chart holds now. The browser and the driver take more.';

/** The memory estimate of one kind of data, and its rows. */
interface MemoryRow {
  rows: number;
  bytes: GlscopeMemory;
}

/** A header cell of the memory table, over a number. */
const MEMORY_HEAD = 'p-1 pr-6 text-right font-normal';
/** A number of the memory table, in a fixed-width font so the columns line up. */
const MEMORY_CELL = 'p-1 pr-6 text-right font-mono whitespace-nowrap';

/** The quantities, as options of a select. */
const QUANTITY_OPTIONS = QUANTITIES.map((quantity, index) => [index, quantity.name] as const);

/** The waveforms, as options of a select. */
const WAVEFORM_OPTIONS = WAVEFORMS.map((waveform) => [waveform, waveform] as const);

/**
 * The Data tab: the drives and quantities, the window and the capacity of the chart, the interval
 * of the live data, the fields
 * that every trace shares, and the generator of one quantity.
 */
export function DataPanel(props: {
  driveCountText: string;
  quantityCountText: string;
  onShapeChange: (field: keyof TraceShape, text: string) => void;
  windowText: string;
  onWindowChange: (text: string) => void;
  capacityText: string;
  onCapacityChange: (text: string) => void;
  onCapacityCommit: () => void;
  appendIntervalText: string;
  /** The memory estimate of live data at the capacity, and of fixed data, with their rows. */
  memory: { live: MemoryRow; fixed: MemoryRow };
  onAppendIntervalChange: (text: string) => void;
  shared: SharedTexts;
  sharedError: string | null;
  onSharedChange: (shared: SharedTexts) => void;
  onSetRangesFromGenerators: () => void;
  scalePerDrive: boolean;
  onScalePerDriveChange: (on: boolean) => void;
  /** The quantity the panel edits, as its place in `QUANTITIES`. */
  quantity: number;
  texts: GeneratorTexts;
  error: string | null;
  onQuantityChange: (quantity: number) => void;
  onChange: (texts: GeneratorTexts) => void;
}) {
  const { shared, texts } = props;
  return (
    <>
      <Intro paragraphs={TAB_HELP.data.intro} />
      <FieldGrid>
        <NumberField
          help={DATA_HELP.drives}
          value={props.driveCountText}
          onChange={(text) => props.onShapeChange('drives', text)}
        />
        <NumberField
          help={DATA_HELP.quantities}
          value={props.quantityCountText}
          onChange={(text) => props.onShapeChange('quantities', text)}
        />
        <NumberField
          help={DATA_HELP.window}
          value={props.windowText}
          onChange={props.onWindowChange}
        />
        <NumberField
          help={DATA_HELP.capacity}
          value={props.capacityText}
          onChange={props.onCapacityChange}
          onCommit={props.onCapacityCommit}
        />
        <NumberField
          help={DATA_HELP.appendInterval}
          value={props.appendIntervalText}
          onChange={props.onAppendIntervalChange}
        />
        <TextField
          help={DATA_HELP.sampleRate}
          value={shared.sampleRateHz}
          onChange={(value) => props.onSharedChange({ ...shared, sampleRateHz: value })}
        />
        <TextField
          help={DATA_HELP.fixedDuration}
          value={shared.fixedSeconds}
          onChange={(value) => props.onSharedChange({ ...shared, fixedSeconds: value })}
        />
        <TextField
          help={DATA_HELP.phaseStep}
          value={shared.phaseStepDeg}
          onChange={(value) => props.onSharedChange({ ...shared, phaseStepDeg: value })}
        />
        <CheckField
          help={DATA_HELP.scalePerDrive}
          checked={props.scalePerDrive}
          onChange={props.onScalePerDriveChange}
        />
        <ActionField
          help={DATA_HELP.rangesFromGenerators}
          onClick={props.onSetRangesFromGenerators}
        />
      </FieldGrid>
      {/* A bad value keeps the shared settings as they were. The message says why. */}
      <ErrorText error={props.sharedError} />
      <SubHeading>Memory estimate</SubHeading>
      <table className="w-fit text-sm tabular-nums">
        <thead>
          <tr className="text-left text-xs text-grey-600">
            <th className="p-1 pr-6 font-normal" />
            <th className={MEMORY_HEAD}>Rows</th>
            <th className={MEMORY_HEAD}>CPU</th>
            <th className={MEMORY_HEAD}>GPU</th>
          </tr>
        </thead>
        <tbody>
          {(
            [
              ['Live data at the capacity', props.memory.live],
              ['Fixed data', props.memory.fixed],
            ] as const
          ).map(([name, row]) => (
            <tr key={name}>
              <td className="p-1 pr-6">{name}</td>
              <td className={MEMORY_CELL}>{row.rows.toLocaleString()}</td>
              <td className={MEMORY_CELL}>{megabytes(row.bytes.cpu)}</td>
              <td className={MEMORY_CELL}>{megabytes(row.bytes.gpu)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="max-w-[800px] text-xs text-grey-600">{MEMORY_NOTE}</p>
      <SubHeading>Generator</SubHeading>
      <FieldGrid>
        <SelectField
          help={DATA_HELP.quantity}
          value={props.quantity}
          options={QUANTITY_OPTIONS}
          onChange={props.onQuantityChange}
        />
        <SelectField<Waveform>
          help={DATA_HELP.waveform}
          value={texts.waveform}
          options={WAVEFORM_OPTIONS}
          onChange={(waveform) => props.onChange({ ...texts, waveform })}
        />
        {GENERATOR_FIELDS.filter((field) => USED_SETTINGS[texts.waveform].includes(field)).map(
          (field) => {
            /** The ends of the slider, as min and max read now. */
            const [low, high] = [Number(texts.min), Number(texts.max)];
            // The slider needs good ends. Until min and max are good, the value is a text field.
            if (
              field === 'value' &&
              texts.min.trim() !== '' &&
              texts.max.trim() !== '' &&
              high > low
            ) {
              /** The value, held between the ends as the generator holds it. */
              const value = Math.min(high, Math.max(low, Number(texts.value) || 0));
              return (
                <RangeField
                  key={field}
                  help={GENERATOR_HELP[field]}
                  value={value}
                  min={low}
                  max={high}
                  onChange={(next) => props.onChange({ ...texts, value: String(next) })}
                />
              );
            }
            return (
              <TextField
                key={field}
                help={GENERATOR_HELP[field]}
                value={texts[field]}
                onChange={(value) => props.onChange({ ...texts, [field]: value })}
              />
            );
          },
        )}
      </FieldGrid>
      {/* A bad value keeps the settings of the quantity as they were. The message says why. */}
      <ErrorText error={props.error} />
    </>
  );
}
