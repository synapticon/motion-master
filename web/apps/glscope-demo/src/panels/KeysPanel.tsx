import type { GlscopeAction } from 'glscope';
import { ErrorText, FieldGrid, Intro, TextField } from '../controls.tsx';
import { KEY_ACTION_HELP, TAB_HELP } from '../help.ts';
import { KEY_ACTIONS } from '../model.ts';

/** The Keys tab: the keys of each action of the chart. */
export function KeysPanel(props: {
  keyTexts: Record<GlscopeAction, string>;
  onKeyChange: (action: GlscopeAction, text: string) => void;
  keyError: string | null;
}) {
  return (
    <>
      <Intro paragraphs={TAB_HELP.keys.intro} />
      <FieldGrid>
        {KEY_ACTIONS.map((action) => (
          <TextField
            key={action}
            help={{ label: action, short: KEY_ACTION_HELP[action] }}
            value={props.keyTexts[action]}
            numeric={false}
            onChange={(text) => props.onKeyChange(action, text)}
          />
        ))}
      </FieldGrid>
      <ErrorText error={props.keyError} />
    </>
  );
}
