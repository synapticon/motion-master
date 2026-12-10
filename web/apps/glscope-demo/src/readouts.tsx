// The readouts beside the chart: the info line above it, and the hover line and the cursor table
// below it. Each shows what the chart reports, in the language of the chart.

import type { GlscopeCursors, GlscopeDataInfo, GlscopeHover, GlscopeTrace } from 'glscope';
import type { ReactNode } from 'react';
import { INFO_HELP, type Help } from './help.ts';

/**
 * How often the info line reads the chart, in ms. Often enough to follow, rare enough for React.
 */
export const INFO_MS = 250;

/**
 * Gives a language that `toLocaleString` takes: the one typed, or `undefined`, the language of the
 * browser, when the typed one is not a valid language tag. The chart shows its own message for a
 * bad one, and the readouts of the demo go on in the language of the browser.
 */
export function validLocale(locale: string | undefined): string | undefined {
  try {
    Intl.getCanonicalLocales(locale);
    return locale;
  } catch {
    return undefined;
  }
}

/** Writes a number with a separator between thousands, such as 47,213 in English. */
function count(value: number, locale: string | undefined): string {
  return value.toLocaleString(locale);
}

/** Writes a number of bytes in MB, with one decimal, in the format of a locale. */
function megabytes(bytes: number, locale: string | undefined): string {
  return `${(bytes / 1e6).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}

/** The decimals of x in seconds: 3, as the chart writes x. */
const X_DIGITS = { minimumFractionDigits: 3, maximumFractionDigits: 3 };

/** Writes an x, which is a time in ms, in seconds with 3 decimals, as the chart writes x. */
function seconds(x: number, locale: string | undefined): string {
  return `${(x / 1000).toLocaleString(locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 })} s`;
}

/** What the info line shows: what the chart reports, and how many rows the demo sent. */
export interface Info extends GlscopeDataInfo {
  sent: number;
}

/** One part of the info line, with its help as a tooltip. A dotted line under it shows that. */
function Part({ help, children }: { help: Help; children: ReactNode }) {
  return (
    <span
      title={help.long === undefined ? help.short : `${help.short} ${help.long}`}
      className="cursor-help underline decoration-grey-300 decoration-dotted underline-offset-2 dark:decoration-grey-700"
    >
      {children}
    </span>
  );
}

/**
 * The info line under the controls. It changes several times a second, so its digits are tabular:
 * each digit has the same width, and the line moves only when a number gets another digit.
 */
export function InfoLine({ info, locale }: { info: Info | null; locale: string | undefined }) {
  if (info === null) {
    return <p className="text-sm text-grey-600">No chart</p>;
  }
  if (info.firstX === undefined || info.lastX === undefined) {
    return <p className="text-sm text-grey-600">Empty</p>;
  }
  const range = (
    <Part help={INFO_HELP.range}>
      x from {seconds(info.firstX, locale)} to {seconds(info.lastX, locale)}
    </Part>
  );
  // Whether the view follows the newest data, stays where a zoom or a pan left it, or is paused.
  // It is last on the line, because its length changes.
  const view = (
    <Part help={INFO_HELP.view}>
      {info.paused
        ? `paused, ${count(info.pendingRows, locale)} rows collected`
        : info.following
          ? 'following'
          : 'stopped'}
    </Part>
  );
  // What the last draw did: how many rows were visible, how many points the GPU drew, the memory
  // that the chart holds after it, and the pixel ratio it drew at.
  const drawn = (
    <>
      <Part help={INFO_HELP.visible}>{count(info.visibleRows, locale)} visible rows</Part> ·{' '}
      <Part help={INFO_HELP.drawn}>
        {count(info.drawnPoints, locale)} points drawn,{' '}
        {info.reduced ? 'min and max per pixel column' : 'every row'}
      </Part>{' '}
      ·{' '}
      <Part help={INFO_HELP.memory}>
        {megabytes(info.memory.cpu, locale)} CPU, {megabytes(info.memory.gpu, locale)} GPU
      </Part>{' '}
      ·{' '}
      <Part help={INFO_HELP.pixelRatio}>
        pixel ratio {info.pixelRatio.toLocaleString(locale, { maximumFractionDigits: 2 })}
      </Part>
    </>
  );
  if (!info.live) {
    return (
      <p className="text-sm text-grey-600 tabular-nums">
        <Part help={INFO_HELP.kind}>Fixed</Part> ·{' '}
        <Part help={INFO_HELP.rows}>{count(info.rows, locale)} rows</Part> · {range} · {drawn} ·{' '}
        {view}
      </p>
    );
  }
  const capacity = count(info.capacity, locale);
  const share = Math.round((100 * info.rows) / info.capacity);
  // The rows that the ring or the pause no longer holds.
  const dropped = info.sent - info.rows - info.pendingRows;
  return (
    <p className="text-sm text-grey-600 tabular-nums">
      <Part help={INFO_HELP.kind}>Live</Part> ·{' '}
      <Part help={INFO_HELP.rows}>
        {count(info.rows, locale)} of {capacity} rows ({share} %)
      </Part>{' '}
      · {range} ·{' '}
      <Part help={INFO_HELP.sent}>
        {count(info.sent, locale)} rows sent, {count(dropped, locale)} dropped
      </Part>{' '}
      · {drawn} · {view}
    </p>
  );
}

// A column of values has a fixed width, so the table does not change width when a dash becomes a
// number. A table cell takes no min-width, so the least width is on a block inside the cell. 13
// characters hold -200,000.000, the largest B − A of a position.
const VALUE_CELL = 'p-1 pr-6 text-right font-mono whitespace-nowrap';
const HEAD_CELL = 'p-1 pr-6 text-right font-normal';
const VALUE_BOX = 'inline-block min-w-[13ch]';

/** A value cell of a table, which keeps its width whatever the value. */
function ValueCell({ children }: { children: string }) {
  return (
    <td className={VALUE_CELL}>
      <span className={VALUE_BOX}>{children}</span>
    </td>
  );
}

/** The name of a trace in a table, with its unit, such as "Drive 1 Velocity (rpm)". */
function traceName({ label, unit }: { label: string; unit?: string }): string {
  return unit ? `${label} (${unit})` : label;
}

/** Writes a value of the hover report, with at most 3 decimals. */
function hoverValue(value: number, locale: string | undefined): string {
  return value.toLocaleString(locale, { maximumFractionDigits: 3 });
}

/**
 * The values of the row under the mouse, from the hover event of the chart, as a table: x, the
 * row, and one row per trace. The table keeps its rows while no row is under the mouse, with a
 * dash for each value, so the page does not jump when the mouse enters or leaves the plot.
 */
export function HoverTable({
  hover,
  traces,
  locale,
}: {
  hover: GlscopeHover | null;
  /** The traces of the chart, for the names of the rows while no row is under the mouse. */
  traces: readonly GlscopeTrace[];
  locale: string | undefined;
}) {
  /** The name and unit of each trace, from the report when there is one. */
  const names = (hover?.traces ?? traces).map(traceName);
  /** One table row: a name and the value, or a dash for none. */
  const rows: [string, string][] = [
    ['x (s)', hover === null ? '–' : (hover.x / 1000).toLocaleString(locale, X_DIGITS)],
    ['Row', hover === null ? '–' : count(hover.row, locale)],
    ...names.map((name, index): [string, string] => {
      /** The value of the trace in the row, or `null` for a gap. */
      const value = hover?.traces[index]?.value ?? null;
      return [name, value === null ? '–' : hoverValue(value, locale)];
    }),
  ];
  return (
    <table className="w-fit text-sm">
      <thead>
        <tr className="text-left text-xs text-grey-600">
          <th className="p-1 pr-6 font-normal" />
          <th className={HEAD_CELL}>Hover</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, value]) => (
          <tr key={name}>
            <td className="p-1 pr-6">{name}</td>
            <ValueCell>{value}</ValueCell>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Writes a cursor value, or a dash for none. */
function cursorValue(value: number | null, locale: string | undefined): string {
  return value === null ? '–' : hoverValue(value, locale);
}

/** Turns an x in ms into seconds, or keeps `null`. */
function toSeconds(x: number | null): number | null {
  return x === null ? null : x / 1000;
}

/**
 * The cursor report of the chart as a table: a row for x, one for the row, and one row per trace with its value at
 * A, at B and the difference. The table keeps its rows while no cursor is placed, with a dash for
 * each value, so the page does not jump at the first click.
 */
export function CursorTable({
  cursors,
  traces,
  locale,
}: {
  cursors: GlscopeCursors | null;
  /** The traces of the chart, for the names of the rows while no cursor is placed. */
  traces: readonly GlscopeTrace[];
  locale: string | undefined;
}) {
  /** One table row: a name, the value at A, at B, and B − A. */
  type Row = [string, number | null, number | null, number | null];
  const rows: Row[] = [
    // x in seconds, as the chart writes it.
    [
      'x (s)',
      toSeconds(cursors?.a?.x ?? null),
      toSeconds(cursors?.b?.x ?? null),
      toSeconds(cursors?.dx ?? null),
    ],
    // The row of each cursor, as the hover table shows it, so the trace rows of both tables line up.
    // A cursor whose row the chart no longer holds has none.
    [
      'Row',
      cursors?.a?.row ?? null,
      cursors?.b?.row ?? null,
      cursors?.a?.row != null && cursors?.b?.row != null ? cursors.b.row - cursors.a.row : null,
    ],
    ...(cursors === null
      ? traces.map((trace): Row => [traceName(trace), null, null, null])
      : cursors.traces.map((trace): Row => [traceName(trace), trace.a, trace.b, trace.delta])),
  ];
  return (
    <div className="flex flex-col gap-1">
      <table className="w-fit text-sm">
        <thead>
          <tr className="text-left text-xs text-grey-600">
            <th className="p-1 pr-6 font-normal" />
            <th className={HEAD_CELL}>A</th>
            <th className={HEAD_CELL}>B</th>
            <th className={HEAD_CELL}>B − A</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, a, b, delta]) => (
            <tr key={name}>
              <td className="p-1 pr-6">{name}</td>
              <ValueCell>{cursorValue(a, locale)}</ValueCell>
              <ValueCell>{cursorValue(b, locale)}</ValueCell>
              <ValueCell>{cursorValue(delta, locale)}</ValueCell>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
