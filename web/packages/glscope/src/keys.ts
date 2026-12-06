// The keys of the chart. Each action has a list of keys, named by `KeyboardEvent.code`. A code
// names the physical key, not the character it types, so the keys sit in the same place on every
// keyboard layout. A key written `Shift+` and a code is that key with Shift held. A key without
// the prefix works with or without Shift, unless its `Shift+` form has an action of its own.

/** An action that a key starts. */
export type GlscopeAction =
  | 'panLeft'
  | 'panRight'
  | 'panUp'
  | 'panDown'
  | 'zoomInX'
  | 'zoomOutX'
  | 'zoomInY'
  | 'zoomOutY'
  | 'toggleLive'
  | 'resetView'
  | 'fitY'
  | 'clearCursors'
  | 'cancel';

/** Keys for some actions, each a list of `KeyboardEvent.code` values. An empty list turns it off. */
export type GlscopeKeys = Partial<Record<GlscopeAction, readonly string[]>>;

/** The keys of every action. */
export type KeyMap = Readonly<Record<GlscopeAction, readonly string[]>>;

/** The keys when the page sets none. */
export const DEFAULT_KEYS: KeyMap = {
  panLeft: ['ArrowLeft'],
  panRight: ['ArrowRight'],
  panUp: ['ArrowUp'],
  panDown: ['ArrowDown'],
  zoomInX: ['Equal', 'NumpadAdd'],
  zoomOutX: ['Minus', 'NumpadSubtract'],
  zoomInY: ['Shift+Equal', 'Shift+NumpadAdd'],
  zoomOutY: ['Shift+Minus', 'Shift+NumpadSubtract'],
  toggleLive: ['Space'],
  resetView: ['Digit0', 'Numpad0', 'Home'],
  fitY: ['KeyF'],
  clearCursors: ['KeyC'],
  cancel: ['Escape'],
};

/**
 * Puts keys over the default keys. An action the page leaves out keeps its default keys.
 *
 * @param keys The keys the page sets.
 * @returns The keys of every action.
 * @throws When an action is not known, when a key is not a non-empty string, or when one key is
 *   given to two actions.
 */
export function mergeKeys(keys: GlscopeKeys): KeyMap {
  /** The keys of every action. */
  const map: Record<GlscopeAction, readonly string[]> = { ...DEFAULT_KEYS };
  for (const [action, codes] of Object.entries(keys)) {
    if (!(action in DEFAULT_KEYS)) {
      throw new Error(`glscope has no key action ${action}`);
    }
    if (
      !Array.isArray(codes) ||
      codes.some((code: unknown) => typeof code !== 'string' || code === '')
    ) {
      throw new Error(`glscope needs a list of key codes for ${action}`);
    }
    map[action as GlscopeAction] = [...(codes as readonly string[])];
  }
  /** The action of each key so far. */
  const owner = new Map<string, GlscopeAction>();
  for (const [action, codes] of Object.entries(map) as [GlscopeAction, readonly string[]][]) {
    for (const code of codes) {
      /** The action that has the key already. */
      const other = owner.get(code);
      if (other !== undefined && other !== action) {
        throw new Error(`glscope got the key ${code} for both ${other} and ${action}`);
      }
      owner.set(code, action);
    }
  }
  return map;
}

/**
 * Finds the action of a key. With Shift held, the `Shift+` form of the key comes first, and the
 * key without the prefix after it.
 *
 * @param map The keys of every action.
 * @param code The `KeyboardEvent.code` of the key.
 * @param shift Whether Shift is held.
 * @returns The action, or `undefined` when the key has none.
 */
export function actionOf(map: KeyMap, code: string, shift = false): GlscopeAction | undefined {
  /** The action of one key, as the map writes it. */
  const find = (key: string) =>
    (Object.keys(map) as GlscopeAction[]).find((action) => map[action].includes(key));
  return (shift ? find(`Shift+${code}`) : undefined) ?? find(code);
}
