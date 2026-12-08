import type { GlscopeLimitGroups } from 'glscope';
import { Button } from '@synapticon/ui';
import {
  ActionField,
  CELL_INPUT,
  CheckField,
  ColorInput,
  ColumnHelp,
  CONTROL,
  ErrorText,
  FieldGrid,
  Intro,
  SelectField,
  TextField,
} from '../controls.tsx';
import { LIMIT_COLUMN_HELP, LIMIT_HELP, TAB_HELP } from '../help.ts';
import { LIMIT_STYLE_FIELDS, type LimitRow, type LimitStyleField } from '../model.ts';

/** The choices of when a label names its group, as options of a select. */
const GROUP_OPTIONS: [GlscopeLimitGroups, string][] = [
  ['auto', 'Auto: in a lane of several groups'],
  ['always', 'Always'],
  ['never', 'Never'],
];

/**
 * The Limits tab: the switch and the look of the limits, then one row per limit, to change it or to
 * remove it, and a button to add one.
 */
export function LimitsPanel({
  rows,
  scales,
  themeLimit,
  show,
  groups,
  styleTexts,
  error,
  onRowsChange,
  onShowChange,
  onGroupsChange,
  onStyleChange,
}: {
  rows: LimitRow[];
  /** The names of the scales in use. */
  scales: string[];
  /** The limit colour of the theme, which a row without a colour of its own takes. */
  themeLimit: string;
  show: boolean;
  /** When a label names the group of its limit. */
  groups: GlscopeLimitGroups;
  styleTexts: Record<LimitStyleField, string>;
  error: string | null;
  onRowsChange: (rows: LimitRow[]) => void;
  onShowChange: (show: boolean) => void;
  onGroupsChange: (groups: GlscopeLimitGroups) => void;
  onStyleChange: (field: LimitStyleField, text: string) => void;
}) {
  /** Changes one field of the limit in row `row`. */
  function edit(row: number, change: Partial<LimitRow>) {
    onRowsChange(rows.map((limit, index) => (index === row ? { ...limit, ...change } : limit)));
  }

  /** A text cell for one field of a limit. */
  function textCell(
    row: number,
    field: 'label' | 'valueText' | 'unit' | 'group' | 'widthText',
    name: string,
  ) {
    return (
      <td className="p-1">
        <input
          type="text"
          aria-label={`Limit ${row + 1}: ${name}`}
          // The label is the longest text, so its cell is the widest.
          className={`${CELL_INPUT} ${field === 'label' ? 'min-w-[208px]' : ''}`}
          value={rows[row][field]}
          onChange={(event) => edit(row, { [field]: event.target.value })}
        />
      </td>
    );
  }

  /** Adds an upper limit at 0 on the first scale. */
  function add() {
    onRowsChange([
      ...rows,
      {
        scale: scales[0],
        side: 'upper',
        label: 'Limit',
        valueText: '0',
        unit: '',
        group: '',
        color: '',
        widthText: '',
      },
    ]);
  }

  return (
    <>
      <Intro paragraphs={TAB_HELP.limits.intro} />
      <FieldGrid>
        <CheckField help={LIMIT_HELP.show} checked={show} onChange={onShowChange} />
        <SelectField
          help={LIMIT_HELP.groups}
          value={groups}
          options={GROUP_OPTIONS}
          onChange={onGroupsChange}
        />
        {LIMIT_STYLE_FIELDS.map((field) => (
          <TextField
            key={field}
            help={LIMIT_HELP[field]}
            value={styleTexts[field]}
            onChange={(text) => onStyleChange(field, text)}
          />
        ))}
      </FieldGrid>
      <ColumnHelp columns={LIMIT_COLUMN_HELP} />
      <table className="w-fit text-sm">
        <thead>
          <tr className="text-left text-xs text-grey-600">
            {LIMIT_COLUMN_HELP.map(([name]) => (
              <th key={name} className="p-1 font-normal">
                {name}
              </th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((limit, row) => (
            <tr key={row}>
              <td className="p-1">
                <select
                  aria-label={`Limit ${row + 1}: scale`}
                  className={`${CELL_INPUT} min-w-[168px]`}
                  value={limit.scale}
                  onChange={(event) => edit(row, { scale: event.target.value })}
                >
                  {/* A scale that is no longer in use stays in the list, so the row keeps it. */}
                  {[...new Set([...scales, limit.scale])].map((scale) => (
                    <option key={scale}>{scale}</option>
                  ))}
                </select>
              </td>
              <td className="p-1">
                <select
                  aria-label={`Limit ${row + 1}: side`}
                  className={`${CELL_INPUT} min-w-[96px]`}
                  value={limit.side}
                  onChange={(event) => edit(row, { side: event.target.value as 'upper' | 'lower' })}
                >
                  <option>upper</option>
                  <option>lower</option>
                </select>
              </td>
              {textCell(row, 'label', 'label')}
              {textCell(row, 'valueText', 'value')}
              {textCell(row, 'unit', 'unit')}
              {textCell(row, 'group', 'group')}
              <td className="p-1">
                <ColorInput
                  label={`Limit ${row + 1}: colour`}
                  value={limit.color}
                  fallback={themeLimit}
                  onChange={(color) => edit(row, { color })}
                />
              </td>
              {textCell(row, 'widthText', 'width')}
              <td className="p-1">
                <Button
                  className={CONTROL}
                  onClick={() => onRowsChange(rows.filter((_, index) => index !== row))}
                >
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <FieldGrid>
        <ActionField help={LIMIT_HELP.add} onClick={add} />
      </FieldGrid>
      {/* The chart refuses a bad limit and keeps its limits. The message says why. */}
      <ErrorText error={error} />
    </>
  );
}
