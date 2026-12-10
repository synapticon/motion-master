// The controls of the demo. Each control shows its label, the input, one sentence that says what it
// does, and a help button that opens a longer text in a popover. The texts come from `help.ts`.

import { useId, useState, type ReactNode } from 'react';
import { Button } from '@synapticon/ui';
import type { Help } from './help.ts';
import { CONTROL, INPUT } from './styles.ts';

export { CONTROL };

// The hex field beside a colour picker: in a fixed-width font.
const HEX_INPUT =
  'h-[38px] w-[104px] min-w-0 border border-grey-700 bg-transparent px-2 font-mono text-sm';
/** A text input inside a table cell, with no label. */
export const CELL_INPUT = 'h-[38px] w-full border border-grey-700 bg-transparent px-2 text-sm';

/** A CSS name from an id of React, which can hold characters such as `:` that a CSS name cannot. */
function cssName(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * A "?" button and the popover it opens. The popover is the `popover` element of the browser: it
 * lies above the page, and Escape or a click outside it closes it. CSS anchor positioning in
 * `index.css` puts it below its button.
 */
function HelpPopover({
  label,
  wide = false,
  children,
}: {
  /** What the help is about, for a screen reader and the tooltip of the button. */
  label: string;
  /** Whether the popover is wide, for a list. */
  wide?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  // The browser shows the popover, so the button learns of it from the toggle event.
  const [open, setOpen] = useState(false);
  /** The name that ties the popover to its button. */
  const anchor = `--help-${cssName(id)}`;
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        style={{ anchorName: anchor }}
        className="inline-flex h-[20px] w-[20px] shrink-0 cursor-pointer items-center justify-center border border-grey-600 text-xs text-grey-600 hover:border-syn-red hover:text-syn-red aria-expanded:border-syn-red aria-expanded:text-syn-red"
        aria-expanded={open}
        aria-label={`Help: ${label}`}
        title={`Help: ${label}`}
      >
        ?
      </button>
      <div
        id={id}
        popover="auto"
        style={{ positionAnchor: anchor }}
        className={`help-popover ${wide ? 'w-[640px]' : 'w-[320px]'} max-w-[calc(100vw-16px)] border border-grey-700 bg-white p-3 text-xs text-black shadow-overlay-2 dark:bg-grey-900 dark:text-grey-100`}
        onToggle={(event) => setOpen(event.newState === 'open')}
      >
        {children}
      </div>
    </>
  );
}

/** The popover of a control: its label and its longer text. Nothing for a control without one. */
function ControlHelp({ help }: { help: Help }) {
  if (help.long === undefined) {
    return null;
  }
  return (
    <HelpPopover label={help.label}>
      <p className="mb-1 font-semibold">{help.label}</p>
      <p>{help.long}</p>
    </HelpPopover>
  );
}

/** The one sentence under a control. */
function ShortHelp({ help }: { help: Help }) {
  return <p className="text-xs text-grey-600">{help.short}</p>;
}

/**
 * A control with its label above it, and its one sentence below it.
 *
 * @param children Renders the input, with the id that the label points at.
 */
export function Field({ help, children }: { help: Help; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-[20px] items-center justify-between gap-2 text-xs text-grey-600">
        <label htmlFor={id}>{help.label}</label>
        <ControlHelp help={help} />
      </div>
      {children(id)}
      <ShortHelp help={help} />
    </div>
  );
}

/** A slider from a lowest to a highest number, with the value as text beside it. */
export function RangeField({
  help,
  value,
  min,
  max,
  onChange,
}: {
  help: Help;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <Field help={help}>
      {(id) => (
        <div className="flex h-[38px] items-center gap-2">
          <input
            id={id}
            type="range"
            min={min}
            max={max}
            step={(max - min) / 1000}
            className="min-w-0 flex-1 accent-syn-red"
            value={value}
            onChange={(event) => onChange(Number(event.target.value))}
          />
          <span className="w-[64px] text-right font-mono text-sm tabular-nums">
            {Number(value.toPrecision(4))}
          </span>
        </div>
      )}
    </Field>
  );
}

/** A number input. */
export function NumberField({
  help,
  value,
  min = 1,
  step,
  onChange,
  onCommit,
}: {
  help: Help;
  value: string;
  /** The lowest value the arrows of the field go to. */
  min?: number;
  /** How far one press of an arrow of the field moves. 1 when not set. */
  step?: number;
  onChange: (value: string) => void;
  /** Called on Enter and when the field loses the focus. */
  onCommit?: () => void;
}) {
  return (
    <Field help={help}>
      {(id) => (
        <input
          id={id}
          type="number"
          min={min}
          step={step}
          className={INPUT}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onCommit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              onCommit?.();
            }
          }}
        />
      )}
    </Field>
  );
}

/** A text input, for any number or for text. */
export function TextField({
  help,
  value,
  numeric = true,
  onChange,
}: {
  help: Help;
  value: string;
  /** Whether the field takes a number, so a touch keyboard shows digits. */
  numeric?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field help={help}>
      {(id) => (
        <input
          id={id}
          type="text"
          inputMode={numeric ? 'decimal' : undefined}
          className={INPUT}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

/** A select, with the value and the label of each option. */
export function SelectField<T extends string | number>({
  help,
  value,
  options,
  onChange,
}: {
  help: Help;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <Field help={help}>
      {(id) => (
        <select
          id={id}
          className={INPUT}
          value={value}
          onChange={(event) => {
            // The option of the index, so a number keeps its type.
            onChange(options[event.target.selectedIndex][0]);
          }}
        >
          {options.map(([option, label]) => (
            <option key={option} value={option}>
              {label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** A checkbox with its label beside it, and its help below it. */
export function CheckField({
  help,
  checked,
  onChange,
}: {
  help: Help;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    // The space above lines the checkbox up with the inputs of a field, below their labels.
    <div className="flex flex-col gap-1 pt-[24px]">
      <div className="flex h-[38px] items-center justify-between gap-2 text-sm">
        <label htmlFor={id} className="flex items-center gap-2">
          <input
            id={id}
            type="checkbox"
            checked={checked}
            onChange={(event) => onChange(event.target.checked)}
          />
          {help.label}
        </label>
        <ControlHelp help={help} />
      </div>
      <ShortHelp help={help} />
    </div>
  );
}

/** A button that does one action, with its help below it. */
export function ActionField({
  help,
  label = help.label,
  onClick,
}: {
  help: Help;
  /** The text of the button, when it is not the label of the help. */
  label?: string;
  onClick: () => void;
}) {
  return (
    // The space above lines the button up with the inputs of a field, below their labels.
    <div className="flex flex-col gap-1 pt-[24px]">
      <div className="flex items-center justify-between gap-2">
        <Button className={CONTROL} onClick={onClick}>
          {label}
        </Button>
        <ControlHelp help={help} />
      </div>
      <ShortHelp help={help} />
    </div>
  );
}

/** Writes a hex colour in its long form, `#rrggbb` or `#rrggbbaa`. */
function longHex(hex: string): string {
  if (hex.length === 4 || hex.length === 5) {
    return '#' + [...hex.slice(1)].map((digit) => digit + digit).join('');
  }
  return hex;
}

/**
 * A colour picker and the hex text beside it. A colour picker knows no alpha, so a change in the
 * picker keeps the alpha of the colour as it was. The text takes any hex form, alpha included.
 */
export function ColorInput({
  id,
  label,
  value,
  fallback,
  onChange,
}: {
  /** The id of the text, for a label that points at it. */
  id?: string;
  /** The name of the colour, for a screen reader. */
  label: string;
  value: string;
  /** The colour the picker shows while the text is empty, and the hint in the empty text. */
  fallback?: string;
  onChange: (value: string) => void;
}) {
  const long = longHex(value === '' && fallback !== undefined ? fallback : value);
  return (
    <span className="flex gap-1">
      <input
        type="color"
        aria-label={`${label}: picker`}
        className="h-[38px] w-[38px] shrink-0 cursor-pointer border border-grey-700 bg-transparent"
        value={long.slice(0, 7)}
        onChange={(event) => onChange(event.target.value + long.slice(7))}
      />
      <input
        id={id}
        type="text"
        aria-label={id === undefined ? label : undefined}
        className={HEX_INPUT}
        value={value}
        placeholder={fallback === undefined ? undefined : 'theme'}
        onChange={(event) => onChange(event.target.value)}
      />
    </span>
  );
}

/** A colour with its label and its help. */
export function ColorField({
  help,
  value,
  onChange,
}: {
  help: Help;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field help={help}>
      {(id) => <ColorInput id={id} label={help.label} value={value} onChange={onChange} />}
    </Field>
  );
}

/** The controls of a panel, in columns that fill the width. */
export function FieldGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(224px,1fr))] items-start gap-x-5 gap-y-4">
      {children}
    </div>
  );
}

/** A heading inside a panel. */
export function SubHeading({ children }: { children: ReactNode }) {
  return <h3 className="font-display text-sm uppercase">{children}</h3>;
}

/** The text at the top of a panel, which defines the terms the panel uses. */
export function Intro({ paragraphs }: { paragraphs: readonly string[] }) {
  return (
    <div className="flex max-w-[800px] flex-col gap-2 text-sm">
      {paragraphs.map((paragraph) => (
        <p key={paragraph}>{paragraph}</p>
      ))}
    </div>
  );
}

/** A message that says why the chart or the demo refused a value. Nothing without one. */
export function ErrorText({ error }: { error: string | null }) {
  return error === null ? null : <p className="text-sm text-status-bad">{error}</p>;
}

/** What each column of a table means, as a list above the table. */
export function ColumnHelp({ columns }: { columns: readonly (readonly [string, string])[] }) {
  return (
    <dl className="grid max-w-[800px] grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-xs">
      {columns.map(([name, text]) => (
        <div key={name} className="contents">
          <dt className="font-semibold">{name}</dt>
          <dd className="text-grey-600">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The help of a row of buttons: a "?" at the end of the row with what each button does. */
export function ButtonRowHelp({ name, entries }: { name: string; entries: readonly Help[] }) {
  return (
    <HelpPopover label={name} wide>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2">
        {entries.map((help) => (
          <div key={help.label} className="contents">
            <dt className="font-semibold">{help.label}</dt>
            <dd>
              {help.short}
              {help.long !== undefined && <span className="text-grey-600"> {help.long}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </HelpPopover>
  );
}
