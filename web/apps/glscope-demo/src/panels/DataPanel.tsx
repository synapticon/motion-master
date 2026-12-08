import { WAVEFORMS, USED_SETTINGS, type Waveform } from '../generator.ts';
import {
  ActionField,
  CheckField,
  ErrorText,
  FieldGrid,
  Intro,
  NumberField,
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
  type MemoryEstimate,
  type SharedTexts,
  type TraceShape,
} from '../model.ts';

/** What the memory estimate counts, after its numbers. */
const MEMORY_NOTE =
  'It counts the stores that grow with the rows, with the reduction in use when it is on. The browser and the driver take more.';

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
  /** The memory estimate of live data at the capacity, and of fixed data. */
  memory: { live: MemoryEstimate; fixed: MemoryEstimate };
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
      <p className="text-xs text-grey-600 tabular-nums">
        Memory estimate: live data at this capacity takes about {megabytes(props.memory.live.cpu)}{' '}
        on the CPU and {megabytes(props.memory.live.gpu)} on the GPU. Fixed data takes about{' '}
        {megabytes(props.memory.fixed.cpu)} on the CPU and {megabytes(props.memory.fixed.gpu)} on
        the GPU. {MEMORY_NOTE}
      </p>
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
          (field) => (
            <TextField
              key={field}
              help={GENERATOR_HELP[field]}
              value={texts[field]}
              onChange={(value) => props.onChange({ ...texts, [field]: value })}
            />
          ),
        )}
      </FieldGrid>
      {/* A bad value keeps the settings of the quantity as they were. The message says why. */}
      <ErrorText error={props.error} />
    </>
  );
}
