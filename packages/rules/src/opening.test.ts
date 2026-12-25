import { describe, expect, it } from 'vitest';
import { isOpeningDate, isOpeningNotSet, openingNotSet } from './opening.ts';
import type { Citation, Computed, IsoDate } from './types.ts';

const CITATION: Citation = {
  citation: 'N.J.S.A. 40A:14-71(a)',
  sourceUrl: 'https://www.nj.gov/state/dos-statutes-elections-40a.shtml',
  quote: 'Petitions shall be filed at least 29 days prior to the date of the election.',
  validFrom: '1970-01-01',
  validTo: null,
};

describe('openingNotSet', () => {
  it('constructs a statutory not_set_by_law sentinel with null value and sectionsRead', () => {
    const out = openingNotSet(CITATION, '2026-12-23', [
      'N.J.S.A. 40A:14-71(a)',
      'N.J.S.A. 40A:14-72(a)',
    ]);
    expect(out).toEqual({
      kind: 'not_set_by_law',
      value: null,
      citation: CITATION,
      readOn: '2026-12-23',
      sectionsRead: ['N.J.S.A. 40A:14-71(a)', 'N.J.S.A. 40A:14-72(a)'],
    });
    expect(isOpeningNotSet(out)).toBe(true);
    expect(isOpeningDate(out)).toBe(false);
  });

  it('distinguishes a dated opening from not_set_by_law and null', () => {
    const dated: Computed<IsoDate> = { value: '2027-01-05', citation: CITATION };
    expect(isOpeningDate(dated)).toBe(true);
    expect(isOpeningNotSet(dated)).toBe(false);
    expect(isOpeningDate(null)).toBe(false);
    expect(isOpeningNotSet(null)).toBe(false);
  });

  it('rejects missing sectionsRead, blank entries, and invalid readOn dates', () => {
    expect(() => openingNotSet(CITATION, '2026-12-23', [])).toThrow(RangeError);
    expect(() => openingNotSet(CITATION, '2026-12-23', ['   '])).toThrow(RangeError);
    expect(() => openingNotSet(CITATION, '2026-13-01', ['N.J.S.A. 40A:14-71(a)'])).toThrow(
      RangeError,
    );
    expect(() => openingNotSet(CITATION, 'not-a-date', ['N.J.S.A. 40A:14-71(a)'])).toThrow(
      RangeError,
    );
  });
});
