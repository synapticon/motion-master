import {
  CELL_INPUT,
  CheckField,
  ColumnHelp,
  ErrorText,
  FieldGrid,
  Intro,
  SelectField,
  SubHeading,
  TextField,
} from '../controls.tsx';
import { AXES_HELP, TAB_HELP, type Help } from '../help.ts';
import { Y_FORMATS, type ScaleRow } from '../model.ts';

/** The y label formats, as options of a select. */
const Y_FORMAT_OPTIONS = Object.keys(Y_FORMATS).map((name) => [name, name] as const);

/** The columns of the scale table, with their help. */
const SCALE_COLUMNS: Help[] = [
  AXES_HELP.scaleSide,
  AXES_HELP.scaleMin,
  AXES_HELP.scaleMax,
  AXES_HELP.scaleAxis,
  AXES_HELP.scaleAuto,
  AXES_HELP.scaleGrid,
];

/** The Axes tab: how x and y are written, and one row per scale in use. */
export function AxesPanel(props: {
  yFormatName: string;
  onYFormatChange: (name: string) => void;
  xScaleText: string;
  onXScaleChange: (text: string) => void;
  xUnit: string;
  onXUnitChange: (unit: string) => void;
  xOriginFirst: boolean;
  onXOriginFirstChange: (first: boolean) => void;
  localeText: string;
  onLocaleChange: (text: string) => void;
  gridToggles: boolean;
  onGridTogglesChange: (on: boolean) => void;
  axisUnits: boolean;
  onAxisUnitsChange: (on: boolean) => void;
  /** The scales in use, each with its name and its row. */
  scaleRows: (readonly [string, ScaleRow])[];
  onScaleRowChange: (name: string, change: Partial<ScaleRow>) => void;
  xError: string | null;
  localeError: string | null;
  scaleError: string | null;
}) {
  return (
    <>
      <Intro paragraphs={TAB_HELP.axes.intro} />
      <FieldGrid>
        <SelectField
          help={AXES_HELP.yFormat}
          value={props.yFormatName}
          options={Y_FORMAT_OPTIONS}
          onChange={props.onYFormatChange}
        />
        <TextField
          help={AXES_HELP.xScale}
          value={props.xScaleText}
          onChange={props.onXScaleChange}
        />
        <TextField
          help={AXES_HELP.xUnit}
          value={props.xUnit}
          numeric={false}
          onChange={props.onXUnitChange}
        />
        <CheckField
          help={AXES_HELP.xOrigin}
          checked={props.xOriginFirst}
          onChange={props.onXOriginFirstChange}
        />
        <TextField
          help={AXES_HELP.locale}
          value={props.localeText}
          numeric={false}
          onChange={props.onLocaleChange}
        />
        <CheckField
          help={AXES_HELP.gridToggles}
          checked={props.gridToggles}
          onChange={props.onGridTogglesChange}
        />
        <CheckField
          help={AXES_HELP.axisUnits}
          checked={props.axisUnits}
          onChange={props.onAxisUnitsChange}
        />
      </FieldGrid>
      <ErrorText error={props.xError} />
      <ErrorText error={props.localeError} />
      <SubHeading>Scales</SubHeading>
      <ColumnHelp
        columns={SCALE_COLUMNS.map((help) => [
          help.label,
          help.long === undefined ? help.short : `${help.short} ${help.long}`,
        ])}
      />
      <table className="w-fit text-sm">
        <thead>
          <tr className="text-left text-xs text-grey-600">
            <th className="p-1 font-normal">Scale</th>
            {SCALE_COLUMNS.map((help) => (
              <th key={help.label} className="p-1 font-normal">
                {help.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.scaleRows.map(([name, row]) => (
            <tr key={name}>
              <td className="p-1 pr-4">{name}</td>
              <td className="p-1">
                <select
                  aria-label={`${name}: side`}
                  className={`${CELL_INPUT} w-[96px]`}
                  value={row.side}
                  onChange={(event) =>
                    props.onScaleRowChange(name, {
                      side: event.target.value as ScaleRow['side'],
                    })
                  }
                >
                  <option>left</option>
                  <option>right</option>
                </select>
              </td>
              <td className="p-1">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`${name}: min`}
                  className={`${CELL_INPUT} w-[128px]`}
                  value={row.minText}
                  onChange={(event) =>
                    props.onScaleRowChange(name, { minText: event.target.value })
                  }
                />
              </td>
              <td className="p-1">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`${name}: max`}
                  className={`${CELL_INPUT} w-[128px]`}
                  value={row.maxText}
                  onChange={(event) =>
                    props.onScaleRowChange(name, { maxText: event.target.value })
                  }
                />
              </td>
              <td className="p-1 text-center">
                <input
                  type="checkbox"
                  aria-label={`${name}: axis visible`}
                  checked={row.axis}
                  onChange={(event) => props.onScaleRowChange(name, { axis: event.target.checked })}
                />
              </td>
              <td className="p-1 text-center">
                <input
                  type="checkbox"
                  aria-label={`${name}: auto range`}
                  checked={row.auto}
                  onChange={(event) => props.onScaleRowChange(name, { auto: event.target.checked })}
                />
              </td>
              <td className="p-1">
                <select
                  aria-label={`${name}: grid`}
                  className={`${CELL_INPUT} w-[96px]`}
                  value={row.grid}
                  onChange={(event) =>
                    props.onScaleRowChange(name, {
                      grid: event.target.value as ScaleRow['grid'],
                    })
                  }
                >
                  <option value="auto">auto</option>
                  <option value="on">on</option>
                  <option value="off">off</option>
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ErrorText error={props.scaleError} />
    </>
  );
}
