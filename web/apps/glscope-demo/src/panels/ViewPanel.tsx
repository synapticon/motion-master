import { ErrorText, FieldGrid, Intro, TextField } from '../controls.tsx';
import { TAB_HELP, VIEW_HELP } from '../help.ts';
import type { ViewStyle } from '../model.ts';

/** The View tab: how far a zoom and a pan go, and when an auto range shrinks. */
export function ViewPanel(props: {
  viewTexts: Record<keyof ViewStyle, string>;
  onViewChange: (field: keyof ViewStyle, text: string) => void;
  viewError: string | null;
}) {
  /** A text field of the view. */
  const viewField = (field: keyof ViewStyle) => (
    <TextField
      help={VIEW_HELP[field]}
      value={props.viewTexts[field]}
      onChange={(text) => props.onViewChange(field, text)}
    />
  );
  return (
    <>
      <Intro paragraphs={TAB_HELP.view.intro} />
      <FieldGrid>
        {viewField('zoomStep')}
        {viewField('panStep')}
        {viewField('minXSpan')}
        {viewField('wheelZoomFactor')}
        {viewField('dragZoomFactor')}
        {viewField('fitMargin')}
        {viewField('autoShrinkDelay')}
      </FieldGrid>
      <ErrorText error={props.viewError} />
    </>
  );
}
