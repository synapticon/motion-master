import type { GlscopeTheme } from 'glscope';
import {
  ActionField,
  ColorField,
  ErrorText,
  FieldGrid,
  Intro,
  NumberField,
  TextField,
} from '../controls.tsx';
import { TAB_HELP, THEME_HELP } from '../help.ts';

/** The colour fields of a theme, in the order of the panel. */
const COLOR_FIELDS = [
  'plotBackground',
  'grid',
  'border',
  'axisText',
  'hoverLine',
  'cursorA',
  'cursorB',
  'cursorSpan',
  'selection',
  'limit',
  'labelBackground',
] as const;

/** The Theme tab: every value of the theme in use, and a reset to the built-in values. */
export function ThemePanel({
  name,
  theme,
  error,
  onChange,
  onReset,
}: {
  /** The name of the theme in use: light or dark. */
  name: string;
  theme: GlscopeTheme;
  error: string | null;
  onChange: (theme: GlscopeTheme) => void;
  onReset: () => void;
}) {
  return (
    <>
      <Intro paragraphs={TAB_HELP.theme.intro} />
      <FieldGrid>
        {COLOR_FIELDS.map((field) => (
          <ColorField
            key={field}
            help={THEME_HELP[field]}
            value={theme[field]}
            onChange={(value) => onChange({ ...theme, [field]: value })}
          />
        ))}
        <NumberField
          help={THEME_HELP.boost}
          value={String(theme.boost)}
          min={-1}
          step={0.05}
          onChange={(value) => onChange({ ...theme, boost: Number(value) })}
        />
        <NumberField
          help={THEME_HELP.scaleGridFade}
          value={String(theme.scaleGridFade)}
          min={0}
          step={0.05}
          onChange={(value) => onChange({ ...theme, scaleGridFade: Number(value) })}
        />
        <TextField
          help={THEME_HELP.fontFamily}
          value={theme.fontFamily}
          numeric={false}
          onChange={(value) => onChange({ ...theme, fontFamily: value })}
        />
        <NumberField
          help={THEME_HELP.fontSize}
          value={String(theme.fontSize)}
          onChange={(value) => onChange({ ...theme, fontSize: Number(value) })}
        />
        <ActionField help={THEME_HELP.reset} label={`Reset ${name}`} onClick={onReset} />
      </FieldGrid>
      {/* The chart refuses a bad value and keeps the theme it had. The message says why. */}
      <ErrorText error={error} />
    </>
  );
}
