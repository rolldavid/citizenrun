import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import { utParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  UT_LTGOV_CONTEST_RULES,
  contestRuleOf,
  resolveOffice,
  utDistrictText,
} from './contest-map.ts';

/** A row with the given office text, on the given election date. */
function row(office: string, date = '2026-11-03'): AllowedFilingRow {
  return fixtureFilingRow({
    office_text: office,
    district_text: utDistrictText(office),
    jurisdiction_text: 'Utah',
    election_date: date,
  });
}

/**
 * One case per rule: the office text as the saved list writes it (the fixture's rows) and the slug of
 * the parse-context fixture. The 2026 list has no U.S. Senate or statewide contest: their cases take
 * the words the rules read, on 2028 dates, when the class 3 Senate seat and the statewide offices are
 * up.
 */
const CASES: readonly { rule: string; office: string; date?: string; slug: string }[] = [
  {
    rule: 'us-senate',
    office: 'U.S. Senate',
    date: '2028-11-07',
    slug: 'ut-utah-u-s-senator-class-3',
  },
  {
    rule: 'us-house',
    office: 'U.S. House District 2',
    slug: 'ut-utah-u-s-representative-congressional-district-2',
  },
  { rule: 'statewide', office: 'Lieutenant Governor', slug: 'ut-lieutenant-governor-of-utah' },
  {
    rule: 'state-senate',
    office: 'State Senate District 1 (Multi-County)',
    slug: 'ut-utah-state-senate-district-1',
  },
  {
    rule: 'state-house',
    office: 'State House District 36',
    slug: 'ut-utah-state-house-district-36',
  },
  {
    rule: 'state-school-board',
    office: 'State School Board District 1 (Multi-County)',
    slug: 'ut-utah-state-board-of-education-district-1',
  },
  {
    rule: 'supreme-court',
    office: 'Justice of the Supreme Court of Utah',
    slug: 'ut-justice-of-the-utah-supreme-court',
  },
  {
    rule: 'court-of-appeals',
    office: 'Judge of the Court of Appeals of Utah',
    slug: 'ut-judge-of-the-utah-court-of-appeals',
  },
  {
    rule: 'district-court',
    office: 'Judge of the District Court of the Fourth Judicial District',
    slug: 'ut-utah-judge-of-the-district-court-fourth-judicial-district',
  },
  {
    rule: 'juvenile-court',
    office: 'Judge of the Juvenile Court of the Third Juvenile Court District',
    slug: 'ut-utah-judge-of-the-juvenile-court-third-judicial-district',
  },
];

describe('the Utah contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(UT_LTGOV_CONTEST_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(contestRuleOf(c.office)).toBe(c.rule);
      expect(resolveOffice(row(c.office, c.date), utParseContext)).toBe(c.slug);
    });
  }

  it('places each statewide office by the template title', () => {
    expect(resolveOffice(row('Governor', '2028-11-07'), utParseContext)).toBe(
      'ut-governor-of-utah',
    );
    expect(resolveOffice(row('Attorney General', '2028-11-07'), utParseContext)).toBe(
      'ut-utah-attorney-general',
    );
    expect(resolveOffice(row('State Auditor', '2028-11-07'), utParseContext)).toBe(
      'ut-utah-state-auditor',
    );
    expect(resolveOffice(row('Utah State Treasurer', '2028-11-07'), utParseContext)).toBe(
      'ut-utah-state-treasurer',
    );
  });

  it('places a seat by its TIGER key, not by a district the context lacks', () => {
    expect(resolveOffice(row('U.S. House District 3'), utParseContext)).toBe(
      'ut-utah-u-s-representative-congressional-district-3',
    );
    expect(resolveOffice(row('State House District 12 (Multi-County)'), utParseContext)).toBe(
      'ut-utah-state-house-district-12',
    );
    // District 4 of the House and District 2 of the Senate are not in the fixture's offices.
    expect(resolveOffice(row('U.S. House District 4'), utParseContext)).toBeNull();
    expect(resolveOffice(row('State Senate District 2'), utParseContext)).toBeNull();
    // A school board seat with a term note keeps its district number.
    expect(contestRuleOf('State School Board District 7 (2-Year Term)')).toBe('state-school-board');
  });

  it('two offices match gives null', () => {
    // Both Senate seats are U.S. Senate offices, and neither has an election on the row's date.
    expect(resolveOffice(row('U.S. Senate', '2026-11-03'), utParseContext)).toBeNull();
  });

  it('a text no rule reads gives null', () => {
    const typo = 'Judge of the Juvenile Court of the Third Juvenile Courtl District';
    expect(contestRuleOf(typo)).toBeNull();
    expect(resolveOffice(row(typo), utParseContext)).toBeNull();
    expect(resolveOffice(row('County Sheriff'), utParseContext)).toBeNull();
  });

  it('district text as the list writes it', () => {
    expect(utDistrictText('State Senate District 1 (Multi-County)')).toBe('District 1');
    expect(utDistrictText('Judge of the District Court of the Fourth Judicial District')).toBe(
      'Fourth Judicial District',
    );
    expect(utDistrictText('Judge of the Juvenile Court of the Third Juvenile Court District')).toBe(
      'Third Juvenile Court District',
    );
    expect(utDistrictText('Justice of the Supreme Court of Utah')).toBeNull();
  });
});
