import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { akParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { AK_CONTEST_RULES, akDistrictText, contestRuleOf, resolveOffice } from './contest-map.ts';

/** A row with the given office text, on the given election date. */
function row(office: string, date = '2026-11-03'): AllowedFilingRow {
  return fixtureFilingRow({
    office_text: office,
    district_text: akDistrictText(office),
    jurisdiction_text: 'Alaska',
    election_date: date,
  });
}

/** One case per rule: the office text as the saved list writes it and the slug of the parse-context fixture. */
const CASES: readonly { rule: string; office: string; slug: string }[] = [
  { rule: 'governor', office: 'GOVERNOR', slug: 'ak-governor-of-alaska' },
  {
    rule: 'lieutenant-governor',
    office: 'LIEUTENANT GOVERNOR',
    slug: 'ak-lieutenant-governor-of-alaska',
  },
  { rule: 'us-senate', office: 'UNITED STATES SENATOR', slug: 'ak-alaska-u-s-senator-class-2' },
  {
    rule: 'us-house',
    office: 'UNITED STATES REPRESENTATIVE',
    slug: 'ak-alaska-u-s-representative-congressional-district-at-large',
  },
  { rule: 'state-senate', office: 'SENATE DISTRICT A', slug: 'ak-alaska-state-senate-district-a' },
  { rule: 'state-house', office: 'HOUSE DISTRICT 01', slug: 'ak-alaska-state-house-district-1' },
  {
    rule: 'supreme-court',
    office: 'SUPREME COURT',
    slug: 'ak-justice-of-the-alaska-supreme-court',
  },
];

describe('the Alaska contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(AK_CONTEST_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(contestRuleOf(c.office)).toBe(c.rule);
      expect(resolveOffice(row(c.office), akParseContext)).toBe(c.slug);
    });
  }

  it('places the lettered Senate and the zero-padded House through the district mapper', () => {
    expect(resolveOffice(row('SENATE DISTRICT C'), akParseContext)).toBe(
      'ak-alaska-state-senate-district-c',
    );
    expect(resolveOffice(row('HOUSE DISTRICT 08'), akParseContext)).toBe(
      'ak-alaska-state-house-district-8',
    );
    expect(resolveOffice(row('HOUSE DISTRICT 28'), akParseContext)).toBe(
      'ak-alaska-state-house-district-28',
    );
    // No such district, and a district the context lacks.
    expect(contestRuleOf('SENATE DISTRICT U')).toBe('state-senate');
    expect(resolveOffice(row('SENATE DISTRICT U'), akParseContext)).toBeNull();
    expect(resolveOffice(row('HOUSE DISTRICT 41'), akParseContext)).toBeNull();
    expect(resolveOffice(row('HOUSE DISTRICT 13'), akParseContext)).toBeNull();
  });

  it('the contest lookup reads no party', () => {
    const governor = row('GOVERNOR');
    expect(resolveOffice({ ...governor, party: 'republican' }, akParseContext)).toBe(
      'ak-governor-of-alaska',
    );
    expect(resolveOffice({ ...governor, party: null }, akParseContext)).toBe(
      'ak-governor-of-alaska',
    );
  });

  it('two offices match gives null', () => {
    // Both Senate seats are up on 7 November 2028 in no row of the context, and neither is up on a
    // date with no election: the heading names no single seat.
    expect(resolveOffice(row('UNITED STATES SENATOR', '2027-11-02'), akParseContext)).toBeNull();
    const both: ParseContext = {
      ...akParseContext,
      elections: [
        ...akParseContext.elections,
        {
          key: 'fixture-class-3-2026',
          officeSlug: 'ak-alaska-u-s-senator-class-3',
          date: '2026-11-03',
          kind: 'general',
          party: null,
        },
      ],
    };
    expect(resolveOffice(row('UNITED STATES SENATOR'), both)).toBeNull();
    // The class 3 seat is the 2028 contest.
    expect(resolveOffice(row('UNITED STATES SENATOR', '2028-11-07'), akParseContext)).toBe(
      'ak-alaska-u-s-senator-class-3',
    );
  });

  it('a heading no rule reads gives null', () => {
    for (const office of [
      'STATE SUPERIOR COURT 03',
      'STATE DISTRICT COURT 04',
      'COURT OF APPEALS',
    ]) {
      expect(contestRuleOf(office)).toBeNull();
      expect(resolveOffice(row(office), akParseContext)).toBeNull();
    }
  });

  it('district words as the list writes them', () => {
    expect(akDistrictText('SENATE DISTRICT A')).toBe('DISTRICT A');
    expect(akDistrictText('HOUSE DISTRICT 01')).toBe('DISTRICT 01');
    expect(akDistrictText('STATE SUPERIOR COURT 03')).toBe('COURT 03');
    expect(akDistrictText('STATE DISTRICT COURT 04')).toBe('COURT 04');
    expect(akDistrictText('GOVERNOR')).toBeNull();
    expect(akDistrictText('SUPREME COURT')).toBeNull();
  });
});
