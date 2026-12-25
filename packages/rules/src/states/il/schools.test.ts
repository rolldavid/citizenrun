// Illinois's school and education part alone (D-951): its fixtures through the shared checker
// with the State holidays of the registered module, and its own cases worked by hand from
// 10 ILCS 5/10-6, 10 ILCS 5/17-16.1, 10 ILCS 5/1-6 and 110 ILCS 805/3-7.10.
import { eachZone } from '@citizenrun/shared/testing';
import { composeStateRules } from '../../compose.ts';
import { describe, expect, it } from 'vitest';
import { IL_SCHOOLS_FIXTURES } from '../../__fixtures__/il/schools/index.ts';
import { COMMUNITY_COLLEGE_TRUSTEE } from '../../__fixtures__/il/schools/offices.ts';
import { THURSDAY } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, TrackOut } from '../../types.ts';
import { ilBaseRules } from './base.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { IL_SCHOOL_COLLEGE_NONPARTISAN, ilSchoolsPart } from './schools.ts';

/** The part alone, with the registered module's State holidays. */
const stateHolidays = (year: number) => ilBaseRules.holidays(year);
const partAlone = partRulesForTest('IL', ilSchoolsPart, stateHolidays);
/**
 * The part composed with the base module: the trustee's office is elected on the base's
 * `il_consolidated` schedule, so the checker's walk over contest years needs the base's contests.
 */
const rules = composeStateRules({
  state: 'IL',
  holidays: stateHolidays,
  parts: [ilSchoolsPart],
  base: ilBaseRules,
});

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'il.il_school_college_nonpartisan.nonpartisan',
    trackSet: IL_SCHOOL_COLLEGE_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      caseId: 'il-2025-consolidated-communityCollegeTrustee',
      field: 'opensOn',
      unrolled: '2024-11-11',
      direction: 'next_business_day',
    },
  },
  {
    id: 'il.il_school_college_nonpartisan.write_in',
    trackSet: IL_SCHOOL_COLLEGE_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The consolidated election write-in declaration is due 61 days before the first Tuesday in April, a Thursday from 30 January to 5 February that no State holiday of 10 ILCS 5/1-6(b) reaches',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'IL',
  rules,
  fixtures: IL_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['cookcountyclerkil.gov', 'ilga.gov'],
  // Community college trustees are elected on a nonpartisan ballot (110 ILCS 805/3-7(a)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const CONSOLIDATED_2027: ContestRef = { date: '2027-04-06', kind: 'general', party: null };

function tracksFor(contest: ContestRef): readonly TrackOut[] {
  return partAlone.filingTracks({
    office: fixtureOffice('IL', COMMUNITY_COLLEGE_TRUSTEE, 'hand'),
    contest,
  });
}

describe('IL school and education rules', () => {
  // The published 2024 and 2026 calendars are the state test's: this family's offices are
  // elected at the odd-year consolidated election alone (see the family record).
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    for (const id of [...ilSchoolsPart.schedules, ...ilSchoolsPart.trackSets]) {
      expect(id.startsWith('il_school_'), id).toBe(true);
    }
    const base = new Set([...ilBaseRules.schedules, ...ilBaseRules.trackSets]);
    for (const id of ilSchoolsPart.trackSets) {
      expect(base.has(id), id).toBe(false);
    }
  });

  it('one track of each kind', () => {
    const tracks = tracksFor(CONSOLIDATED_2027);
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
    // No primary nominates a trustee: a primary contest has no track.
    expect(tracksFor({ date: '2027-02-23', kind: 'primary', party: 'democratic' })).toEqual([]);
  });

  it('papers go to the secretary of the board', () => {
    const [nonpartisan] = tracksFor(CONSOLIDATED_2027);
    expect(nonpartisan?.whereToFile?.value).toBe('the secretary of the board of trustees');
    expect(nonpartisan?.whereToFile?.citation.citation).toBe('110 ILCS 805/3-7.10');
    expect(nonpartisan?.closesTime?.value).toBe('17:00');
    expect(nonpartisan?.closesTime?.citation.citation).toBe('10 ILCS 5/1-4(a)');
    expect(nonpartisan?.fee?.value).toEqual({ kind: 'none' });
  });

  it('the 2029 window and declaration, worked by hand', () => {
    // 3 April 2029 is the first Tuesday in April; 141 days before it is Monday 13 November 2028
    // and 134 days before it Monday 20 November 2028; 61 days before it is Thursday 1 February 2029.
    const tracks = tracksFor({ date: '2029-04-03', kind: 'general', party: null });
    expect(tracks.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value])).toEqual([
      ['nonpartisan', '2028-11-13', '2028-11-20'],
      ['write_in', null, '2029-02-01'],
    ]);
    expect(new Date('2029-02-01T12:00:00Z').getUTCDay()).toBe(THURSDAY);
  });

  it('run plans pass the shared check', () => {
    // The part adds no run plan: a trustee's plan is the base module's nonpartisan template.
    expect(ilSchoolsPart.runPlanOfficeTypes).toEqual([]);
    const template = ilBaseRules.runPlan('community-college-board', 'nonpartisan', '2026-11-16');
    expect(template).not.toBeNull();
    if (template !== null) {
      expect(() => {
        assertRunPlanTemplate(template, 'IL');
      }).not.toThrow();
    }
  });

  it('the composed module dispatches the part beside the base', () => {
    expect(partAlone.trackSets).toEqual([IL_SCHOOL_COLLEGE_NONPARTISAN]);
    const office = fixtureOffice('IL', COMMUNITY_COLLEGE_TRUSTEE, 'composed');
    // The base's schedule gives the consolidated election of 6 April 2027 (10 ILCS 5/2A-1.1(b)).
    expect(rules.contests({ office, year: 2027 }).map((c) => [c.date, c.kind])).toEqual([
      ['2027-04-06', 'general'],
    ]);
    expect(rules.contests({ office, year: 2028 })).toEqual([]);
    expect(rules.filingTracks({ office, contest: CONSOLIDATED_2027 })).toEqual(
      tracksFor(CONSOLIDATED_2027),
    );
    const [nonpartisan] = tracksFor(CONSOLIDATED_2027);
    expect(nonpartisan?.petitionDue?.value).toBe('2026-11-23');
    expect(nonpartisan?.petitionOpens?.value).toBe('2026-08-25');
    expect(nonpartisan?.petitionOpens?.citation.citation).toBe('10 ILCS 5/10-4');
    // Consolidated election canvass: 21 days after election under 10 ILCS 5/22-17.
    const cert = ilSchoolsPart.certificationDate(
      { office, contest: CONSOLIDATED_2027 },
      stateHolidays,
    );
    expect(cert?.value).toBe('2027-04-27');
    expect(cert?.citation.citation).toBe('10 ILCS 5/22-17');
    expect(
      rules.certificationDate({
        office,
        contest: { date: '2025-04-01', kind: 'general', party: null },
      })?.value,
    ).toBe('2025-04-22');
  });
});
