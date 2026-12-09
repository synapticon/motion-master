// Short names of keys for the buttons of the demo, from the `KeyboardEvent.code` values of the
// chart: `KeyF` is F, `ArrowLeft` is ←, and `Shift+Equal` is Shift + =.

import { DEFAULT_KEYS, type GlscopeAction, type GlscopeKeys } from 'glscope';

/** The names of the codes that the prefix rules below do not give a short name. */
const NAMES: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Equal: '=',
  Minus: '−',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num −',
  Escape: 'Esc',
};

/** The short name of a key, such as F for `KeyF` and Shift + = for `Shift+Equal`. */
export function keyName(code: string): string {
  const shift = code.startsWith('Shift+');
  /** The code without the Shift prefix. */
  const base = shift ? code.slice('Shift+'.length) : code;
  const name =
    NAMES[base] ??
    base
      .replace(/^Key/, '')
      .replace(/^Digit/, '')
      .replace(/^Numpad/, 'Num ');
  return shift ? `Shift + ${name}` : name;
}

/** The keys of an action: the keys that the page set for it, or its default keys. */
export function keysOf(keys: GlscopeKeys, action: GlscopeAction): readonly string[] {
  return keys[action] ?? DEFAULT_KEYS[action];
}
