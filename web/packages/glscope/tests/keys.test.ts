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
    expect(() => mergeKeys({ fitY: ['Home'] })).toThrow('Home for both resetView and fitY');
  });

  it('takes a key from an action that gives it up', () => {
    expect(mergeKeys({ resetView: ['Digit0'], fitY: ['Home'] }).fitY).toEqual(['Home']);
  });
});

describe('actionOf', () => {
  it('finds the action of a key', () => {
    expect(actionOf(DEFAULT_KEYS, 'NumpadAdd')).toBe('zoomInX');
  });

  it('finds the Shift form of a key with Shift held', () => {
    expect(actionOf(DEFAULT_KEYS, 'Equal', true)).toBe('zoomInY');
  });

  it('finds the key without Shift when it has no Shift form', () => {
    expect(actionOf(DEFAULT_KEYS, 'KeyF', true)).toBe('fitY');
  });

  it('does not find a Shift form without Shift', () => {
    expect(actionOf({ ...DEFAULT_KEYS, zoomInX: [] }, 'Equal')).toBeUndefined();
  });

  it('finds nothing for a key without an action', () => {
    expect(actionOf(DEFAULT_KEYS, 'KeyQ')).toBeUndefined();
  });
});
