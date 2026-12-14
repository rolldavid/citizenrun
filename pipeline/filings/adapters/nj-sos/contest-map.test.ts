import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import { njParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { NJ_CONTEST_RULES, resolveOffice } from './contest-map.ts';

/** A row with the given office text, as the parser builds it, on the given election date. */
function row(office: string, date = '2026-11-03'): AllowedFilingRow {
  const district = /\bDistrict (\d+)$/u.exec(office);
  return fixtureFilingRow({
    office_text: office,
    district_text: district === null ? null : `District ${district[1] ?? ''}`,
    jurisdiction_text: 'New Jersey',
    election_date: date,
  });
}

/**
 * One case per rule, the office text as the parser builds it from the lists' headings (the
 * fixture's rows for the two federal offices) and the slug from the parse-context fixture. The 2026
 * lists name no state office: the legislative cases take the 2027 elections and the gubernatorial
 * ones the 2029 general, each with the heading words the rule reads.
 */
const CASES: readonly { rule: string; office: string; date?: string; slug: string }[] = [
  { rule: 'us-senate', office: 'US Senate', slug: 'nj-new-jersey-u-s-senator-class-2' },
  {
    rule: 'us-house',
    office: 'House of Representatives District 8',
    slug: 'nj-new-jersey-u-s-representative-congressional-district-8',
  },
  {
    rule: 'state-senate',
    office: 'State Senate District 1',
    date: '2027-11-02',
    slug: 'nj-new-jersey-state-senate-district-1',
  },
  {
    rule: 'state-house',
    office: 'General Assembly District 2',
    date: '2027-11-02',
    slug: 'nj-new-jersey-assembly-district-02',
  },
  {
    rule: 'lieutenant-governor',
    office: 'Lieutenant Governor',
    date: '2029-11-06',
    slug: 'nj-lieutenant-governor-of-new-jersey',
  },
  { rule: 'governor', office: 'Governor', date: '2029-11-06', slug: 'nj-governor-of-new-jersey' },
];

describe('nj-sos contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(NJ_CONTEST_RULES.map((r) => r.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.office, c.date), njParseContext)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    // Neither U.S. Senate seat has an election on the 2027 general, so the two cannot be told apart.
    expect(resolveOffice(row('US Senate', '2027-11-02'), njParseContext)).toBeNull();
  });

  it('an unknown heading and a district no office has give null', () => {
    expect(resolveOffice(row('President of the United States'), njParseContext)).toBeNull();
    expect(resolveOffice(row('House of Representatives District 13'), njParseContext)).toBeNull();
  });
});
