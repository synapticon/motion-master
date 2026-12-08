import { useState } from 'react';
import type { GlscopeTrace } from 'glscope';
import { Button } from '@synapticon/ui';
import {
  ActionField,
  CELL_INPUT,
  ColorInput,
  ColumnHelp,
  CONTROL,
  ErrorText,
  FieldGrid,
  Intro,
  SelectField,
} from '../controls.tsx';
import { TAB_HELP, TRACE_COLUMN_HELP, TRACE_HELP } from '../help.ts';
import { demoTraces, scaleEntries, type TraceShape } from '../model.ts';

/**
 * The Traces tab: one row per trace, to change its label, colour, width, unit, scale, group and
 * lane, or to remove it, and a row to add a trace for any data column.
 */
export function TracesPanel({
  traces,
  shape,
  scalePerDrive,
  error,
  onChange,
}: {
  traces: GlscopeTrace[];
  /** The drives and quantities, which give the data columns and the scales in use. */
  shape: TraceShape;
  /** Whether each drive has its own scale per quantity. */
  scalePerDrive: boolean;
  error: string | null;
  onChange: (traces: GlscopeTrace[]) => void;
}) {
  // The data column the add button adds a trace for.
  const [addColumn, setAddColumn] = useState(1);
  /** The trace each data column has at start, from column 1. */
  const defaults = demoTraces(shape, scalePerDrive);
  /** The names of the scales in use. */
  const scales = scaleEntries(shape, scalePerDrive).map((entry) => entry.name);

  /** Changes one field of the trace in row `row`. */
  function edit(row: number, change: Partial<GlscopeTrace>) {
    onChange(traces.map((trace, index) => (index === row ? { ...trace, ...change } : trace)));
  }

  /** A text cell for one field of a trace. */
  function textCell(row: number, field: 'label' | 'unit' | 'group' | 'lane') {
    return (
      <td className="p-1">
        <input
          type="text"
          aria-label={`Trace ${row + 1}: ${field}`}
          className={CELL_INPUT}
          value={traces[row][field] ?? ''}
          onChange={(event) => edit(row, { [field]: event.target.value })}
        />
      </td>
    );
  }

  return (
    <>
      <Intro paragraphs={TAB_HELP.traces.intro} />
      <ColumnHelp columns={TRACE_COLUMN_HELP} />
      <table className="w-fit text-sm">
        <thead>
          <tr className="text-left text-xs text-grey-600">
            {TRACE_COLUMN_HELP.map(([name]) => (
              <th key={name} className="p-1 font-normal">
                {name}
              </th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {traces.map((trace, row) => (
            <tr key={row}>
              <td className="p-1">{trace.column}</td>
              {textCell(row, 'label')}
              <td className="p-1">
                <ColorInput
                  label={`Trace ${row + 1}: colour`}
                  value={trace.color}
                  onChange={(color) => edit(row, { color })}
                />
              </td>
              <td className="p-1">
                {/* An empty field leaves the width unset, which is 1. */}
                <input
                  type="number"
                  step={0.5}
                  aria-label={`Trace ${row + 1}: width`}
                  className={`${CELL_INPUT} w-[96px]`}
                  value={trace.width ?? ''}
                  placeholder="1"
                  onChange={(event) =>
                    edit(row, {
                      width: event.target.value === '' ? undefined : Number(event.target.value),
                    })
                  }
                />
              </td>
              {textCell(row, 'unit')}
              <td className="p-1">
                <select
                  aria-label={`Trace ${row + 1}: scale`}
                  className={`${CELL_INPUT} min-w-[168px]`}
                  value={trace.scale}
                  onChange={(event) => edit(row, { scale: event.target.value })}
                >
                  {scales.map((scale) => (
                    <option key={scale}>{scale}</option>
                  ))}
                </select>
              </td>
              {textCell(row, 'group')}
              {textCell(row, 'lane')}
              <td className="p-1">
                <Button
                  className={CONTROL}
                  onClick={() => onChange(traces.filter((_, index) => index !== row))}
                >
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <FieldGrid>
        <SelectField
          help={TRACE_HELP.column}
          value={addColumn}
          options={defaults.map(
            (trace) => [trace.column, `${trace.column}: ${trace.label}`] as const,
          )}
          onChange={setAddColumn}
        />
        <ActionField
          help={TRACE_HELP.add}
          onClick={() => onChange([...traces, defaults[Math.min(addColumn, defaults.length) - 1]])}
        />
      </FieldGrid>
      {/* The chart refuses a bad value and keeps its traces. The message says why. */}
      <ErrorText error={error} />
    </>
  );
}
