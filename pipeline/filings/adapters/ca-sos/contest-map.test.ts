import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import { caParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { CA_CONTEST_RULES, resolveOffice } from './contest-map.ts';

/** A row with the given heading as its office text, on the given election date. */
function row(office: string, date = '2026-11-03'): AllowedFilingRow {
  const district = /\bDistrict (\d+)$/u.exec(office);
  return fixtureFilingRow({
    office_text: office,
    district_text: district === null ? null : `District ${district[1] ?? ''}`,
    jurisdiction_text: 'California',
    election_date: date,
  });
}

/**
 * One case per rule, the heading as the saved lists write it (the fixture's rows) and the slug from
 * the parse-context fixture. The 2026 lists have no U.S. Senate contest: its case takes the
 * heading the rule reads and the primary of 2028, when only the class 3 seat is up.
 */
const CASES: readonly { rule: string; office: string; date?: string; slug: string }[] = [
  {
    rule: 'us-senate',
    office: 'United States Senator',
    date: '2028-03-07',
    slug: 'ca-california-u-s-senator-class-3',
  },
  {
    rule: 'us-house',
    office: 'United States Representative District 14',
    slug: 'ca-california-u-s-representative-congressional-district-14',
  },
  {
    rule: 'state-senate',
    office: 'State Senate District 2',
    slug: 'ca-california-state-senate-district-2',
  },
  {
    rule: 'state-house',
    office: 'State Assembly Member District 7',
    slug: 'ca-california-assembly-district-7',
  },
  {
    rule: 'board-of-equalization',
    office: 'Board of Equalization Member District 1',
    slug: 'ca-california-member-state-board-of-equalization-district-1',
  },
  { rule: 'governor', office: 'Governor', slug: 'ca-california-governor' },
  {
    rule: 'lieutenant-governor',
    office: 'Lieutenant Governor',
    slug: 'ca-california-lieutenant-governor',
  },
  {
    rule: 'secretary-of-state',
    office: 'Secretary of State',
    slug: 'ca-california-secretary-of-state',
  },
  { rule: 'controller', office: 'Controller', slug: 'ca-california-controller' },
  { rule: 'treasurer', office: 'Treasurer', slug: 'ca-california-treasurer' },
  { rule: 'attorney-general', office: 'Attorney General', slug: 'ca-california-attorney-general' },
  {
    rule: 'insurance-commissioner',
    office: 'Insurance Commissioner',
    slug: 'ca-california-insurance-commissioner',
  },
  {
    rule: 'superintendent-of-public-instruction',
    office: 'Superintendent of Public Instruction',
    slug: 'ca-california-superintendent-of-public-instruction',
  },
];

describe('ca-sos contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(CA_CONTEST_RULES.map((r) => r.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.office, c.date), caParseContext)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    // Neither U.S. Senate seat has an election on the 2026 general, so the two cannot be told apart.
    expect(resolveOffice(row('United States Senator', '2026-11-03'), caParseContext)).toBeNull();
  });

  it('an unknown heading and a district no office has give null', () => {
    expect(resolveOffice(row('President of the United States'), caParseContext)).toBeNull();
    expect(
      resolveOffice(row('United States Representative District 99'), caParseContext),
    ).toBeNull();
  });
});
