import { describe, expect, it } from 'vitest';
import { extractRtfText } from './text-rtf.ts';

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('extractRtfText', () => {
  it('extracts paragraphs and decodes Windows-1252 hex escapes', () => {
    const rtf =
      '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Times New Roman;}}{\\colortbl;\\red0\\green0\\blue0;}' +
      '{\\info{\\title Ignored Title}}' +
      "\\pard \\'a719-215.20. Election of district attorney.\\par " +
      "Term begins on the first Monday of January\\'97following election.\\par}";
    expect(extractRtfText(enc(rtf))).toBe(
      '§19-215.20. Election of district attorney.\nTerm begins on the first Monday of January\u2014following election.',
    );
  });

  it('skips ignorable destinations and field instructions while keeping field results', () => {
    const rtf =
      '{\\rtf1\\ansi{\\*\\bkmkstart _Toc1}Section 2{\\*\\bkmkend _Toc1}\\par ' +
      '{\\field{\\*\\fldinst { HYPERLINK "https://example.test" }}{\\fldrslt {Visible Link}}}\\par ' +
      '{\\header Running Header}{\\footer Page 1}Body text.\\par}';
    expect(extractRtfText(enc(rtf))).toBe('Section 2\nVisible Link\nBody text.');
  });

  it('decodes Unicode escapes with \\uc replacement counts and literal punctuation', () => {
    const rtf = '{\\rtf1\\ansi\\uc1 \\u167?20\\~O.S.\\_92.1A \\{quoted\\} \\\\ path\\tab end\\par}';
    expect(extractRtfText(enc(rtf))).toBe('§20 O.S.-92.1A {quoted} \\ path end');
  });
});
