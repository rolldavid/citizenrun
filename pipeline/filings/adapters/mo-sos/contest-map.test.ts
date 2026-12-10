import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { moParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  MO_SOS_CONTEST_RULES,
  contestRuleOf,
  moDistrictText,
  resolveOffice,
} from './contest-map.ts';

/** A row with the given office text, on the given election date. */
function row(office: string, date = '2026-08-04'): AllowedFilingRow {
  return fixtureFilingRow({
    office_text: office,
    district_text: moDistrictText(office),
    jurisdiction_text: 'Missouri',
    election_date: date,
  });
}

/** One case per rule: the office heading as the saved list writes it and the slug of the parse-context fixture. */
const CASES: readonly { rule: string; office: string; slug: string }[] = [
  { rule: 'statewide', office: 'State Auditor', slug: 'mo-missouri-state-auditor' },
  {
    rule: 'us-house',
    office: 'U.S. REPRESENTATIVE - DISTRICT 5',
    slug: 'mo-missouri-u-s-representative-congressional-district-5',
  },
  {
    rule: 'state-senate',
    office: 'State Senator - District 2',
    slug: 'mo-missouri-state-senate-district-2',
  },
  {
    rule: 'state-house',
    office: 'State Representative - District 1',
    slug: 'mo-missouri-state-house-district-1',
  },
  {
    rule: 'circuit-judge-division',
    office: 'Circuit Judge - Circuit 11 Division 1',
    slug: 'mo-missouri-circuit-judge-circuit-11-division-1',
  },
  {
    rule: 'circuit-judge',
    office: 'Circuit Judge - Circuit 36',
    slug: 'mo-missouri-circuit-judge-circuit-36',
  },
];

describe('the Missouri contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(MO_SOS_CONTEST_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(contestRuleOf(c.office)).toBe(c.rule);
      expect(resolveOffice(row(c.office), moParseContext)).toBe(c.slug);
    });
  }

  it('places each statewide office by the template title', () => {
    for (const [office, slug] of [
      ['Governor', 'mo-governor-of-missouri'],
      ['Lieutenant Governor', 'mo-lieutenant-governor-of-missouri'],
      ['Secretary of State', 'mo-missouri-secretary-of-state'],
      ['State Treasurer', 'mo-missouri-state-treasurer'],
      ['Attorney General', 'mo-missouri-attorney-general'],
    ] as const) {
      expect(resolveOffice(row(office, '2028-08-04'), moParseContext)).toBe(slug);
    }
  });

  it('places a seat by its TIGER key, not by a district the context lacks', () => {
    expect(resolveOffice(row('U.S. REPRESENTATIVE - DISTRICT 2'), moParseContext)).toBe(
      'mo-missouri-u-s-representative-congressional-district-2',
    );
    // District 3 of Congress and District 4 of the Senate are not in the fixture's offices.
    expect(resolveOffice(row('U.S. REPRESENTATIVE - DISTRICT 3'), moParseContext)).toBeNull();
    expect(resolveOffice(row('State Senator - District 4'), moParseContext)).toBeNull();
    expect(resolveOffice(row('State Representative - District 0'), moParseContext)).toBeNull();
  });

  it('strips a primary pair suffix before matching', () => {
    expect(contestRuleOf('State Representative - District 1 (Republican)')).toBe('state-house');
    expect(
      resolveOffice(row('State Representative - District 1 (Libertarian)'), moParseContext),
    ).toBe('mo-missouri-state-house-district-1');
  });

  it('a division the template does not name falls back to the circuit seats up on the date', () => {
    // Circuit 11, Division 2 has no 2026 election, so Division 1's heading never reaches it; a
    // Circuit 19 heading has no division title, and one Circuit 19 seat up on the date is placed.
    const one: ParseContext = {
      ...moParseContext,
      elections: moParseContext.elections.filter(
        (e) => e.officeSlug !== 'mo-missouri-circuit-judge-circuit-19-seat-first-elected-2002',
      ),
    };
    expect(resolveOffice(row('Circuit Judge - Circuit 19 Division 2'), one)).toBe(
      'mo-missouri-circuit-judge-circuit-19-seat-first-elected-1984',
    );
    expect(
      resolveOffice(row('Circuit Judge - Circuit 19 Division 2', '2027-08-03'), one),
    ).toBeNull();
  });

  it('two offices match gives null', () => {
    // Two Circuit 19 seats are up on 4 August 2026: the list's Division 2 heading names neither.
    expect(contestRuleOf('Circuit Judge - Circuit 19 Division 2')).toBe('circuit-judge-division');
    expect(resolveOffice(row('Circuit Judge - Circuit 19 Division 2'), moParseContext)).toBeNull();
    expect(resolveOffice(row('Circuit Judge - Circuit 19 Division 3'), moParseContext)).toBeNull();
  });

  it('a heading no rule reads gives null', () => {
    expect(contestRuleOf('Associate Circuit Judge - Fixture County')).toBeNull();
    expect(
      resolveOffice(row('Associate Circuit Judge - Fixture County'), moParseContext),
    ).toBeNull();
  });

  it('district words as the list writes them', () => {
    expect(moDistrictText('U.S. REPRESENTATIVE - DISTRICT 1')).toBe('DISTRICT 1');
    expect(moDistrictText('State Senator - District 2')).toBe('District 2');
    expect(moDistrictText('Circuit Judge - Circuit 11 Division 1')).toBe('Circuit 11 Division 1');
    expect(moDistrictText('Circuit Judge - Circuit 36')).toBe('Circuit 36');
    expect(moDistrictText('State Auditor')).toBeNull();
  });
});
