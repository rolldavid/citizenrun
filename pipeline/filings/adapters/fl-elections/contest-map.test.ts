import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { flParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  FL_OFFICE_RULES,
  flDistrictName,
  flDistrictNumber,
  flRaceOffice,
  resolveOffice,
} from './contest-map.ts';

/** A row of the given office text on the 2026 general; every other field a fixture value. */
function row(officeText: string) {
  return fixtureFilingRow({ office_text: officeText, election_date: '2026-11-03' });
}

/** One case per rule: an office text as the adapter writes it from the list and the slug it places. */
const CASES: readonly { rule: string; office: string; slug: string }[] = [
  {
    rule: 'us-senate',
    office: 'United States Senator',
    // The context's two Senate seats, one with a 2026-11-03 election added below.
    slug: 'fl-florida-u-s-senator-class-3',
  },
  {
    rule: 'us-house',
    office: 'United States Representative, District 4',
    slug: 'fl-florida-u-s-representative-congressional-district-4',
  },
  {
    rule: 'state-senate',
    office: 'State Senator, District 32',
    slug: 'fl-florida-state-senate-district-32',
  },
  {
    rule: 'state-house',
    office: 'State Representative, District 53',
    slug: 'fl-florida-state-house-district-53',
  },
  { rule: 'governor', office: 'Governor', slug: 'fl-governor-of-florida' },
  { rule: 'attorney-general', office: 'Attorney General', slug: 'fl-attorney-general-of-florida' },
  {
    rule: 'chief-financial-officer',
    office: 'Chief Financial Officer',
    slug: 'fl-chief-financial-officer-of-florida',
  },
  {
    rule: 'commissioner-of-agriculture',
    office: 'Commissioner of Agriculture',
    slug: 'fl-commissioner-of-agriculture-of-florida',
  },
  {
    rule: 'supreme-court',
    office: 'Supreme Court Justice',
    slug: 'fl-justice-of-the-supreme-court-of-florida',
  },
  {
    rule: 'district-court-of-appeal',
    office: 'District Court of Appeal, District 2',
    slug: 'fl-florida-judge-of-the-district-court-of-appeal-second-district',
  },
  {
    rule: 'circuit-judge',
    office: 'Circuit Judge, Circuit 20, Group 20',
    slug: 'fl-florida-circuit-judge-judicial-circuit-20',
  },
  {
    rule: 'state-attorney',
    office: 'State Attorney, Circuit 20',
    slug: 'fl-florida-state-attorney-judicial-circuit-20',
  },
  {
    rule: 'public-defender',
    office: 'Public Defender, Circuit 20',
    slug: 'fl-florida-public-defender-judicial-circuit-20',
  },
  {
    rule: 'special-district',
    office: 'Chipola River Soil & Water Conservation District, Group/Seat 5',
    slug: 'fl-chipola-river-soil-and-water-conservation-district-supervisor',
  },
];

/** The fixture context with a 2026-11-03 election for the class 3 Senate seat. */
const withSenateElection: ParseContext = {
  ...flParseContext,
  elections: [
    ...flParseContext.elections,
    {
      key: 'fl-florida-u-s-senator-class-3|2026-11-03|general|',
      officeSlug: 'fl-florida-u-s-senator-class-3',
      date: '2026-11-03',
      kind: 'general',
      party: null,
    },
  ],
};

describe('the Florida contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(FL_OFFICE_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.office), withSenateElection)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    // Two Senate seats, neither elected on the row's date in the context.
    expect(resolveOffice(row('United States Senator'), flParseContext)).toBeNull();
  });

  it('the Lieutenant Governor is not taken for the Commissioner of Agriculture', () => {
    // Both are statewide-executive-other offices; the rule's title test keeps the right one.
    expect(
      flParseContext.offices.filter((o) => o.officeTypeId === 'statewide-executive-other'),
    ).toHaveLength(2);
    expect(resolveOffice(row('Commissioner of Agriculture'), flParseContext)).toBe(
      'fl-commissioner-of-agriculture-of-florida',
    );
  });

  it('a special district whose office is a placeholder, or whose name the listing lacks, gives null', () => {
    expect(resolveOffice(row('Englewood Water District, Group/Seat 4'), flParseContext)).toBeNull();
    expect(
      resolveOffice(row('Mediterra Community Development District, Group/Seat 2'), flParseContext),
    ).toBeNull();
  });

  it('a district the context lacks, an office with no number and an office outside the rules give null', () => {
    expect(resolveOffice(row('State Representative, District 2'), flParseContext)).toBeNull();
    expect(resolveOffice(row('State Representative'), flParseContext)).toBeNull();
    expect(resolveOffice(row('Circuit Judge, Circuit 7, Group 3'), flParseContext)).toBeNull();
    expect(resolveOffice(row('County Commissioner, District 2'), flParseContext)).toBeNull();
  });

  it('reads the office text without its numbers, and a district name as both sources write it', () => {
    expect(flRaceOffice('Circuit Judge, Circuit 20, Group 20')).toBe('circuit judge');
    expect(flRaceOffice('Englewood Water District, Group/Seat 4')).toBe('englewood water district');
    expect(flRaceOffice('Governor')).toBe('governor');
    expect(flDistrictNumber('Circuit Judge, Circuit 020, Group 20')).toBe('20');
    expect(flDistrictNumber('State Senator, District 6')).toBe('6');
    expect(flDistrictNumber('Governor')).toBeNull();
    expect(flDistrictName('Chipola River Soil & Water Conservation District')).toBe(
      flDistrictName('Chipola River Soil and Water Conservation District'),
    );
    expect(flDistrictName('Lehigh Acres Municipal Services Improvement Dist')).toBe(
      flDistrictName('Lehigh Acres Municipal Services Improvement District'),
    );
  });
});
