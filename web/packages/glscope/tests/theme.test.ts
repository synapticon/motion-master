import { describe, expect, it } from 'vitest';
import { boostColor, checkTheme, darkTheme, lightTheme } from '../src/theme.ts';

describe('the built-in themes', () => {
  it.each([
    ['light', lightTheme],
    ['dark', darkTheme],
  ])('%s passes the check', (_, theme) => {
    expect(checkTheme(theme)).toEqual(theme);
  });

  it('cannot be changed by a page', () => {
    expect(Object.isFrozen(lightTheme)).toBe(true);
    expect(Object.isFrozen(darkTheme)).toBe(true);
  });
});

describe('checkTheme', () => {
  it('returns a copy, so a later change by the page does not reach the chart', () => {
    const theme = { ...lightTheme };
    const checked = checkTheme(theme);
    theme.grid = '#000000';
    expect(checked.grid).toBe(lightTheme.grid);
  });

  it('accepts a built-in theme with one colour changed', () => {
    expect(checkTheme({ ...darkTheme, grid: '#333' }).grid).toBe('#333');
  });

  it('names the field of a bad colour', () => {
    expect(() => checkTheme({ ...lightTheme, cursorB: 'purple' })).toThrow(/field cursorB/);
  });

  it.each([-1.1, 1.1, NaN])('refuses a boost of %d', (boost) => {
    expect(() => checkTheme({ ...lightTheme, boost })).toThrow(/field boost/);
  });

  it.each([-0.1, 1.1, NaN])('refuses a scale grid fade of %d', (scaleGridFade) => {
    expect(() => checkTheme({ ...lightTheme, scaleGridFade })).toThrow(/field scaleGridFade/);
  });

  it.each([0, -1, Infinity, NaN])('refuses a font size of %d', (fontSize) => {
    expect(() => checkTheme({ ...lightTheme, fontSize })).toThrow(/field fontSize/);
  });

  it('refuses an empty font family', () => {
    expect(() => checkTheme({ ...lightTheme, fontFamily: ' ' })).toThrow(/field fontFamily/);
  });
});

describe('boostColor', () => {
  it('changes nothing at 0', () => {
    expect(boostColor([0.2, 0.4, 0.6, 1], 0)).toEqual([0.2, 0.4, 0.6, 1]);
  });

  it('moves toward white above 0', () => {
    const [r, g, b, a] = boostColor([0, 0.5, 1, 1], 0.5);
    expect([r, g, b, a]).toEqual([0.5, 0.75, 1, 1]);
  });

  it('moves toward black below 0', () => {
    const [r, g, b, a] = boostColor([0, 0.5, 1, 1], -0.5);
    expect([r, g, b, a]).toEqual([0, 0.25, 0.5, 1]);
  });

  it('keeps alpha', () => {
    expect(boostColor([0, 0, 0, 0.25], 1)).toEqual([1, 1, 1, 0.25]);
  });
});
