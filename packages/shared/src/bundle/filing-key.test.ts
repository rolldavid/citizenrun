import { describe, expect, it } from 'vitest';
import { filingKey, normaliseOfficeText, normaliseRawName } from './filing-key.ts';
import type { FilingKeyParts } from './filing-key.ts';

function parts(overrides: Partial<FilingKeyParts> = {}): FilingKeyParts {
  return {
    state: 'NC',
    source: 'nc-sbe',
    electionDate: '2028-03-07',
    officeText: 'NC House of Representatives District 012',
    rawName: 'Jane Q. Doe',
    ...overrides,
  };
}

describe('filingKey', () => {
  it("the contract's example", () => {
    expect(filingKey(parts())).toBe(
      'NC|nc-sbe|2028-03-07|nc house of representatives district 012|Jane Q. Doe',
    );
  });

  it('office text is NFKC and lower-cased', () => {
    expect(normaliseOfficeText('ＤＩＳＴＲＩＣＴ\u3000０１２')).toBe('district 012');
    expect(filingKey(parts({ officeText: 'ＤＩＳＴＲＩＣＴ\u3000０１２' }))).toBe(
      'NC|nc-sbe|2028-03-07|district 012|Jane Q. Doe',
    );
  });

  it('whitespace collapses', () => {
    expect(normaliseOfficeText(' NC\tHouse\n\nof  Representatives\u00a0District 012  ')).toBe(
      'nc house of representatives district 012',
    );
    expect(normaliseRawName('  Jane\tQ.\u00a0 Doe\n')).toBe('Jane Q. Doe');
    expect(
      filingKey(
        parts({
          officeText: ' NC\tHouse\n\nof  Representatives\u00a0District 012  ',
          rawName: '  Jane\tQ.\u00a0 Doe\n',
        }),
      ),
    ).toBe('NC|nc-sbe|2028-03-07|nc house of representatives district 012|Jane Q. Doe');
  });

  it('raw name keeps case and composes', () => {
    const decomposed = 'JOSE\u0301 Smith';
    const composed = 'JOS\u00c9 Smith';
    expect(decomposed).not.toBe(composed);
    expect(normaliseRawName(decomposed)).toBe(composed);
    expect(filingKey(parts({ rawName: decomposed }))).toBe(
      `NC|nc-sbe|2028-03-07|nc house of representatives district 012|${composed}`,
    );
  });

  it('pipes inside office text are kept', () => {
    expect(filingKey(parts({ officeText: 'H|NC|04' }))).toBe(
      'NC|nc-sbe|2028-03-07|h|nc|04|Jane Q. Doe',
    );
  });

  it('malformed parts throw', () => {
    expect(() => filingKey(parts({ state: 'nc' }))).toThrow(RangeError);
    expect(() => filingKey(parts({ electionDate: '2028-3-7' }))).toThrow(RangeError);
    expect(() => filingKey(parts({ source: 'NC SBE' }))).toThrow(RangeError);
    expect(() => filingKey(parts({ officeText: '   ' }))).toThrow(RangeError);
    expect(() => filingKey(parts({ rawName: '\t \n' }))).toThrow(RangeError);
  });
});
