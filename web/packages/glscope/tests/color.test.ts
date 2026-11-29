import { describe, expect, it } from 'vitest';
import { parseHexColor, toCssColor } from '../src/color.ts';

describe('parseHexColor', () => {
  it('reads #rrggbb as an opaque colour', () => {
    expect(parseHexColor('#00849b')).toEqual([0, 0x84 / 255, 0x9b / 255, 1]);
  });

  it('reads #rrggbbaa with its alpha', () => {
    expect(parseHexColor('#ff000080')).toEqual([1, 0, 0, 0x80 / 255]);
  });

  it('repeats each digit of #rgb', () => {
    expect(parseHexColor('#0af')).toEqual(parseHexColor('#00aaff'));
  });

  it('repeats each digit of #rgba', () => {
    expect(parseHexColor('#0af8')).toEqual(parseHexColor('#00aaff88'));
  });

  it('reads upper case as lower case', () => {
    expect(parseHexColor('#00849B')).toEqual(parseHexColor('#00849b'));
  });

  it.each(['00849b', '#00849', '#00849b0', '#gggggg', 'red', 'rgb(0, 0, 0)', '', '#00849b '])(
    'refuses %j',
    (text) => {
      expect(() => parseHexColor(text)).toThrow(/#rgb, #rgba, #rrggbb or #rrggbbaa/);
    },
  );
});

describe('toCssColor', () => {
  it('writes red, green and blue from 0 to 255, and alpha from 0 to 1', () => {
    expect(toCssColor([0, 0x84 / 255, 0x9b / 255, 1])).toBe('rgba(0, 132, 155, 1)');
    expect(toCssColor([1, 0, 0, 0.5])).toBe('rgba(255, 0, 0, 0.5)');
  });

  it('gives back the colour that parseHexColor read', () => {
    expect(toCssColor(parseHexColor('#e0004d'))).toBe('rgba(224, 0, 77, 1)');
  });
});
