import { describe, expect, it } from 'vitest';
import { toCents, toIsoDate } from './amounts.ts';
import { FIELD_SEPARATOR, recordTypeOf, splitFields, splitLines } from './lines.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('splitLines', () => {
  it('splits on \\r\\n and \\n, keeps a final line without a newline and skips empty lines', () => {
    expect(splitLines(bytes('HDR\r\nA\n\nB\r\n\r\nC'))).toEqual([
      { n: 1, text: 'HDR' },
      { n: 2, text: 'A' },
      { n: 4, text: 'B' },
      { n: 6, text: 'C' },
    ]);
  });

  it('never splits on ASCII 28, 29 or 30, U+0085, U+2028, a form feed or a vertical tab', () => {
    const line = `A${FIELD_SEPARATOR}B\u001dC\u001eD\u0085E\u2028F\fG\vH`;
    expect(splitLines(bytes(`${line}\n`))).toEqual([{ n: 1, text: line }]);
  });

  it('removes one trailing \\r only', () => {
    expect(splitLines(bytes('A\r\r\n'))).toEqual([{ n: 1, text: 'A\r' }]);
  });
});

describe('splitFields and recordTypeOf', () => {
  it('splits on ASCII 28 only', () => {
    expect(splitFields(`SB23${FIELD_SEPARATOR}x|y,z\u001dw${FIELD_SEPARATOR}`)).toEqual([
      'SB23',
      'x|y,z\u001dw',
      '',
    ]);
  });

  it('knows the seven line types and HDR, case-insensitively', () => {
    expect(recordTypeOf(['hdr'])).toBe('HDR');
    expect(recordTypeOf(['F3XN'])).toBe('F3X');
    expect(recordTypeOf(['f3xa'])).toBe('F3X');
    expect(recordTypeOf(['F3XT'])).toBe('F3X');
    expect(recordTypeOf(['SB23'])).toBe('SB23');
    expect(recordTypeOf(['SA11AI'])).toBe('SA11AI');
    expect(recordTypeOf(['SA16'])).toBe('SA16');
    expect(recordTypeOf(['SE'])).toBe('SE');
    expect(recordTypeOf(['SA3L'])).toBe('SA3L');
    expect(recordTypeOf(['F1N'])).toBe('F1');
    expect(recordTypeOf(['F1A'])).toBe('F1');
    for (const other of ['SB21B', 'SA11C', 'SA15', 'F3LA', 'TEXT', 'F1S', '']) {
      expect(recordTypeOf([other])).toBeNull();
    }
  });
});

describe('toCents and toIsoDate', () => {
  it('parses exact cents without a float', () => {
    expect(toCents('53289529.53')).toEqual({ ok: true, cents: 5_328_952_953 });
    expect(toCents('-50')).toEqual({ ok: true, cents: -5_000 });
    expect(toCents('4.02')).toEqual({ ok: true, cents: 402 });
    expect(toCents('0.1')).toEqual({ ok: true, cents: 10 });
    expect(toCents('-0.00')).toEqual({ ok: true, cents: 0 });
    for (const bad of [
      '1,000.00',
      '10.005',
      '',
      ' 1.00',
      '1.',
      '.5',
      '1e3',
      'NaN',
      '99999999999999999999',
    ]) {
      expect(toCents(bad), bad).toEqual({ ok: false });
    }
  });

  it('reads YYYYMMDD real dates only', () => {
    expect(toIsoDate('20261020')).toBe('2026-10-20');
    expect(toIsoDate('20240229')).toBe('2024-02-29');
    expect(toIsoDate('20260231')).toBeNull();
    expect(toIsoDate('2026-10-20')).toBeNull();
    expect(toIsoDate('')).toBeNull();
  });
});
