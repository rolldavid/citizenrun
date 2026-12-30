import { describe, expect, it } from 'vitest';
import { FILE_NAME_MAX, fileNameOf } from './file-name.ts';

const PDF = 'application/pdf';

describe('fileNameOf', () => {
  it.each([
    ['Budget 2027.pdf', 'Budget 2027.pdf'],
    ['Budget.PDF', 'Budget.pdf'],
    ['/home/someone/private/plan.pdf', 'plan.pdf'],
    ['C:\\Users\\someone\\plan.pdf', 'plan.pdf'],
    ['../../etc/passwd', 'passwd.pdf'],
    ['invoice.pdf.exe', 'invoice.pdf.exe.pdf'],
    ['.hidden', 'hidden.pdf'],
    ['  two   words .pdf', 'two words.pdf'],
    ['a\u0000b\nc.pdf', 'ab c.pdf'],
    ['what? "this": <x>|*.pdf', 'what_ _this__ _x___.pdf'],
    ['re\u0301sume\u0301.pdf', 'r\u00e9sum\u00e9.pdf'],
    ['', 'file.pdf'],
    ['.pdf', 'file.pdf'],
    ['...', 'file.pdf'],
    [undefined, 'file.pdf'],
  ])('%j becomes %j', (raw, name) => {
    expect(fileNameOf(raw, PDF)).toBe(name);
  });

  it('takes characters that turn the direction of text out of the name', () => {
    // Drawn, the first reads `reportexe.pdf`; what is stored reads the same way it is written.
    expect(fileNameOf('report\u202Efdp.exe', PDF)).toBe('reportfdp.exe.pdf');
    for (const sign of ['\u200E', '\u200F', '\u061C', '\u202A', '\u2066', '\u2067', '\u2069']) {
      expect(fileNameOf(`a${sign}b.pdf`, PDF), sign.codePointAt(0)?.toString(16)).toBe('ab.pdf');
    }
  });

  it('takes characters nobody sees out of the name', () => {
    for (const sign of [
      '\u200B',
      '\u200D',
      '\uFEFF',
      '\u00AD',
      '\u034F',
      '\u3164',
      '\u2800',
      '\uFE0F',
    ]) {
      expect(fileNameOf(`a${sign}b.pdf`, PDF), sign.codePointAt(0)?.toString(16)).toBe('ab.pdf');
      expect(fileNameOf(`${sign}.pdf`, PDF)).toBe('file.pdf');
    }
  });

  it('gives the ending of the type and not the one that was sent', () => {
    expect(fileNameOf('table.pdf', 'text/csv')).toBe('table.pdf.csv');
    expect(fileNameOf('notes.txt', 'text/plain')).toBe('notes.txt');
  });

  it('cuts a long name between characters and keeps the ending', () => {
    const name = fileNameOf(`${'\u{1F4C4}'.repeat(300)}.pdf`, PDF);
    expect(Array.from(name)).toHaveLength(FILE_NAME_MAX);
    expect(name.endsWith('\u{1F4C4}.pdf')).toBe(true);
  });
});
