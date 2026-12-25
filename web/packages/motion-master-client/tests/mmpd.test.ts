// The parser of the .mmpd process-data dump, over files built byte by byte here.

import { describe, expect, it } from 'vitest';
import { parseMmpd } from '../src/index';

const SEQUENCE = 40;
// [wkc, expectedWkc, statusword] of each row. The second cycle got no full answer.
const ROWS = [
  [6, 6, 0x0237],
  [3, 6, 0x0237],
  [3, 3, 0x0250],
];

// A file with one device that maps the statusword (input) and the controlword (output).
function mmpdFile(formatVersion: 2 | 3): Uint8Array {
  const bytes: number[] = [];
  const put = (value: number, width: number) => {
    let rest = BigInt.asUintN(width * 8, BigInt(value));
    for (let i = 0; i < width; i++) {
      bytes.push(Number(rest & 0xffn));
      rest >>= 8n;
    }
  };
  const putText = (text: string) => {
    put(text.length, 2);
    bytes.push(...new TextEncoder().encode(text));
  };
  bytes.push(...new TextEncoder().encode('MMPD'));
  put(formatVersion, 2);
  put(0, 2); // flags
  put(SEQUENCE, 8);
  put(ROWS.length, 8);
  put(2, 4); // inputBytes
  put(2, 4); // outputBytes
  put(1, 4); // deviceCount
  put(0, 8); // spanFromNs
  put(0, 8); // spanToNs
  put(1, 2); // slavePosition
  for (let i = 0; i < 4; i++) {
    put(0, 4); // vendorId, productCode, revisionNumber, serialNumber
  }
  putText('SOMANET');
  put(2, 4); // entryCount
  for (const [index, isOutput, name] of [
    [0x6041, 0, 'Statusword'],
    [0x6040, 1, 'Controlword'],
  ] as const) {
    put(index, 2);
    put(0, 1);
    put(isOutput, 1);
    put(0x0006, 2); // UNSIGNED16
    put(16, 2);
    put(0, 4);
    putText(name);
  }
  ROWS.forEach(([wkc = 0, expectedWkc = 0, statusword = 0], i) => {
    put(SEQUENCE + i, 8);
    put(1000 * (i + 1), 8);
    if (formatVersion >= 3) {
      put(wkc, 4);
      put(expectedWkc, 4);
    }
    put(statusword, 2);
    put(0x000f, 2);
  });
  return Uint8Array.from(bytes);
}

describe('parseMmpd', () => {
  it('reads the working counters of a version 3 file', () => {
    const file = parseMmpd(mmpdFile(3));
    expect(file.rowCount).toBe(3);
    expect(file.rowAt(1)).toMatchObject({ sequence: 41n, wkc: 3, expectedWkc: 6 });
    // The third cycle expects less, because a device left, so it is not short.
    expect(file.shortWkcCycles()).toBe(1);
  });

  it('reads a version 2 file, which has no working counters', () => {
    const file = parseMmpd(mmpdFile(2));
    expect(file.rowCount).toBe(3);
    expect(file.rowAt(1)).toMatchObject({ sequence: 41n, wkc: null, expectedWkc: null });
    expect(file.shortWkcCycles()).toBeNull();
  });

  it.each([2, 3] as const)('decodes the same values from a version %i file', (version) => {
    const file = parseMmpd(mmpdFile(version));
    const [statusword, controlword] = file.header.devices[0]!.entries;
    expect(file.decodeSeries(statusword!)).toEqual([0x0237, 0x0237, 0x0250]);
    expect(file.decodeSeries(controlword!)).toEqual([0x000f, 0x000f, 0x000f]);
    expect([...file.timestampsUs()]).toEqual([1, 2, 3]);
  });

  it('refuses a version it does not know', () => {
    const bytes = mmpdFile(3);
    bytes[4] = 4;
    expect(() => parseMmpd(bytes)).toThrow('Unsupported .mmpd format version 4');
  });
});
