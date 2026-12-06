import { describe, expect, it } from 'vitest';
import { actionOf, DEFAULT_KEYS, mergeKeys } from '../src/keys.ts';

describe('mergeKeys', () => {
  it('keeps the default keys of an action the page leaves out', () => {
    expect(mergeKeys({ fitY: ['KeyY'] })).toEqual({ ...DEFAULT_KEYS, fitY: ['KeyY'] });
  });

  it('turns an action off with an empty list', () => {
    expect(mergeKeys({ toggleLive: [] }).toggleLive).toEqual([]);
  });

  it('refuses an action it does not know', () => {
    expect(() => mergeKeys({ jump: ['KeyJ'] } as never)).toThrow('no key action jump');
  });

  it('refuses an empty key', () => {
    expect(() => mergeKeys({ fitY: [''] })).toThrow('list of key codes for fitY');
  });

  it('refuses one key for two actions', () => {
    expect(() => mergeKeys({ fitY: ['KeyR'] })).toThrow('KeyR for both resetView and fitY');
  });

  it('takes a key from an action that gives it up', () => {
    expect(mergeKeys({ resetView: ['Home'], fitY: ['KeyR'] }).fitY).toEqual(['KeyR']);
  });
});

describe('actionOf', () => {
  it('finds the action of a key', () => {
    expect(actionOf(DEFAULT_KEYS, 'NumpadAdd')).toBe('zoomInX');
  });

  it('finds nothing for a key without an action', () => {
    expect(actionOf(DEFAULT_KEYS, 'KeyQ')).toBeUndefined();
  });
});
