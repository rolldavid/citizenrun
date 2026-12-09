import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { wvParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { WV_OFFICE_RULES, resolveOffice, wvDistrictNumber, wvRaceOffice } from './contest-map.ts';

/** A row of the given race text on the 2026 general; every other field a fixture value. */
function row(officeText: string) {
  return fixtureFilingRow({ office_text: officeText, election_date: '2026-11-03' });
}

/** One case per rule: a race text as the listing writes it and the slug it places. */
const CASES: readonly { rule: string; race: string; slug: string }[] = [
  {
    rule: 'us-senate',
    race: 'U.S. SENATE',
    // The context's two Senate seats, one with a 2026-11-03 election added below.
    slug: 'wv-west-virginia-u-s-senator-class-2',
  },
  {
    rule: 'us-house',
    race: 'U.S. HOUSE OF REPRESENTATIVES - DISTRICT 1',
    slug: 'wv-west-virginia-u-s-representative-congressional-district-1',
  },
  {
    rule: 'state-senate',
    race: 'STATE SENATE - UNEXPIRED - DISTRICT 3',
    slug: 'wv-west-virginia-state-senate-district-3',
  },
  {
    rule: 'state-house',
    race: 'HOUSE OF DELEGATES - DISTRICT 79',
    slug: 'wv-west-virginia-delegate-district-79',
  },
  {
    rule: 'circuit-judge',
    race: 'CIRCUIT COURT JUDGE - UNEXPIRED - DISTRICT 7',
    slug: 'wv-west-virginia-judge-of-the-circuit-court-seventh-judicial-circuit',
  },
  {
    rule: 'family-court-judge',
    race: 'FAMILY COURT JUDGE - UNEXPIRED - DISTRICT 6',
    slug: 'wv-west-virginia-family-court-judge-sixth-family-court-circuit',
  },
];

/** The fixture context with a 2026-11-03 election for the class 2 Senate seat. */
const withSenateElection: ParseContext = {
  ...wvParseContext,
  elections: [
    ...wvParseContext.elections,
    {
      key: 'wv-west-virginia-u-s-senator-class-2|2026-11-03|general|',
      officeSlug: 'wv-west-virginia-u-s-senator-class-2',
      date: '2026-11-03',
      kind: 'general',
      party: null,
    },
  ],
};

describe('the West Virginia contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(WV_OFFICE_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.race), withSenateElection)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    // Two Senate seats, neither elected on the row's date.
    expect(resolveOffice(row('U.S. SENATE'), wvParseContext)).toBeNull();
  });

  it('a district the context lacks, a race with no number and a race outside the rules give null', () => {
    expect(resolveOffice(row('HOUSE OF DELEGATES - DISTRICT 2'), wvParseContext)).toBeNull();
    expect(resolveOffice(row('HOUSE OF DELEGATES'), wvParseContext)).toBeNull();
    expect(resolveOffice(row('COUNTY COMMISSION - DISTRICT 1'), wvParseContext)).toBeNull();
  });

  it('reads the race text without its unexpired mark and district number', () => {
    expect(wvRaceOffice('STATE SENATE - UNEXPIRED - DISTRICT 17')).toBe('state senate');
    expect(wvRaceOffice('U.S. SENATE')).toBe('u.s. senate');
    expect(wvDistrictNumber('HOUSE OF DELEGATES - DISTRICT 007')).toBe('7');
    expect(wvDistrictNumber('U.S. SENATE')).toBeNull();
  });
});
