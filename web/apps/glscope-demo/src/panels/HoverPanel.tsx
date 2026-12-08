import {
  CheckField,
  ErrorText,
  FieldGrid,
  Intro,
  SelectField,
  SubHeading,
  TextField,
} from '../controls.tsx';
import { HOVER_HELP, TAB_HELP } from '../help.ts';
import { HOVER_VALUE_FORMATS } from '../model.ts';

/** The value formats, as options of a select. */
const VALUE_FORMAT_OPTIONS = Object.keys(HOVER_VALUE_FORMATS).map((name) => [name, name] as const);

/** The hover fields as typed. */
export interface HoverTexts {
  lineWidth: string;
  lineDash: string;
  pointRadius: string;
  labelPadding: string;
  labelHeight: string;
  labelGap: string;
  deltaGap: string;
}

/** The cursor fields as typed. */
export interface CursorTexts {
  lineWidth: string;
  clickDistance: string;
  grabDistance: string;
}

/** The Hover and cursors tab: the look of the hover line and its labels, and of the cursors. */
export function HoverPanel(props: {
  hoverTexts: HoverTexts;
  onHoverChange: (field: keyof HoverTexts, text: string) => void;
  hoverLabels: boolean;
  onHoverLabelsChange: () => void;
  valueFormat: string;
  onValueFormatChange: (name: string) => void;
  hoverError: string | null;
  cursorTexts: CursorTexts;
  onCursorChange: (field: keyof CursorTexts, text: string) => void;
  cursorShade: boolean;
  onCursorShadeChange: (on: boolean) => void;
  cursorError: string | null;
}) {
  const { hoverTexts, cursorTexts } = props;
  /** A text field of the hover line. */
  const hoverField = (field: keyof HoverTexts) => (
    <TextField
      help={HOVER_HELP[field]}
      value={hoverTexts[field]}
      onChange={(text) => props.onHoverChange(field, text)}
    />
  );
  return (
    <>
      <Intro paragraphs={TAB_HELP.hover.intro} />
      <SubHeading>Hover line</SubHeading>
      <FieldGrid>
        {hoverField('lineWidth')}
        {hoverField('lineDash')}
        {hoverField('pointRadius')}
        <CheckField
          help={HOVER_HELP.labels}
          checked={props.hoverLabels}
          onChange={props.onHoverLabelsChange}
        />
        {hoverField('labelPadding')}
        {hoverField('labelHeight')}
        {hoverField('labelGap')}
        {hoverField('deltaGap')}
        <SelectField
          help={HOVER_HELP.valueFormat}
          value={props.valueFormat}
          options={VALUE_FORMAT_OPTIONS}
          onChange={props.onValueFormatChange}
        />
      </FieldGrid>
      <ErrorText error={props.hoverError} />
      <SubHeading>Cursors</SubHeading>
      <FieldGrid>
        <TextField
          help={HOVER_HELP.cursorLineWidth}
          value={cursorTexts.lineWidth}
          onChange={(text) => props.onCursorChange('lineWidth', text)}
        />
        <TextField
          help={HOVER_HELP.clickDistance}
          value={cursorTexts.clickDistance}
          onChange={(text) => props.onCursorChange('clickDistance', text)}
        />
        <TextField
          help={HOVER_HELP.grabDistance}
          value={cursorTexts.grabDistance}
          onChange={(text) => props.onCursorChange('grabDistance', text)}
        />
        <CheckField
          help={HOVER_HELP.cursorShade}
          checked={props.cursorShade}
          onChange={props.onCursorShadeChange}
        />
      </FieldGrid>
      <ErrorText error={props.cursorError} />
    </>
  );
}
