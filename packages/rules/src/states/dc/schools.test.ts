// The District of Columbia's school and education part alone (D-951): its fixtures through the
// shared checker with the federal holiday list, and its own cases worked by hand from D.C. Code
// §§ 1-1001.08(n), 1-1001.10(a)(5), 1-1021.01 and 38-2651.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { DC_SCHOOLS_FIXTURES } from '../../__fixtures__/dc/schools/index.ts';
import {
  SBOE_AT_LARGE,
  SBOE_WARD_1,
  SBOE_WARD_2,
  SBOE_WARD_6,
} from '../../__fixtures__/dc/schools/offices.ts';
import { FRIDAY, MONDAY, SATURDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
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
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  DC_SCHOOL_NONPARTISAN,
  DC_SCHOOL_SBOE,
  SBOE_AT_LARGE_KEY,
  SBOE_CYCLES,
  dcSchoolsPart,
  sboeWardKey,
} from './schools.ts';

const rules = partRulesForTest('DC', dcSchoolsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'dc.dc_school_nonpartisan.nonpartisan',
    trackSet: DC_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    // The 115th day before Tuesday 5 November 2024 was Saturday 13 July 2024; the Board's calendar
    // gives Monday 15 July as the first day to file (D.C. Code § 1-1021.01).
    rolled: {
      caseId: 'dc-2024-general-sboeAtLarge',
      field: 'opensOn',
      unrolled: '2024-07-13',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'DC',
  rules,
  fixtures: DC_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['dcboe.org', 'www.dcboe.org', 'code.dccouncil.gov'],
  // The State Board of Education is elected on a nonpartisan ballot (D.C. Code § 38-2651(f)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function tracksFor(contest: ContestRef, office = SBOE_WARD_6): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('DC', office, 'hand'), contest });
}

/** The District's first 2028 window as `data/wave-dates.yaml` computes it from statute. */
const COMPUTED_2028_WINDOW = '2028-02-12';

describe('DC school and education rules', () => {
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

  // That each id is named by an entry of data/templates/dc/schools.yaml is asserted in
  // pipeline/stages/pilots/dc.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(dcSchoolsPart.schedules).toEqual([DC_SCHOOL_SBOE]);
    expect(dcSchoolsPart.trackSets).toEqual([DC_SCHOOL_NONPARTISAN]);
    for (const id of [...dcSchoolsPart.schedules, ...dcSchoolsPart.trackSets]) {
      expect(id.startsWith('dc_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of DC_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracksFor(fixtureCase.contest, fixtureCase.office).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('ward seats follow the stagger', () => {
    // D.C. Code § 38-2651(d)(3)(B): wards 1, 3, 5 and 6 served two-year terms from 2008, wards 2,
    // 4, 7 and 8 and the at-large member four-year terms; every later term is four years.
    const years = (key: string): number[] =>
      [2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
        (year) =>
          rules.contests({
            office: fixtureOffice('DC', { ...SBOE_WARD_1, templateKey: key }, key),
            year,
          }).length > 0,
      );
    for (const ward of [1, 3, 5, 6]) {
      expect(years(sboeWardKey(ward)), `ward ${String(ward)}`).toEqual([2026, 2030]);
    }
    for (const ward of [2, 4, 7, 8]) {
      expect(years(sboeWardKey(ward)), `ward ${String(ward)}`).toEqual([2024, 2028]);
    }
    expect(years(SBOE_AT_LARGE_KEY)).toEqual([2024, 2028]);
    expect(Object.keys(SBOE_CYCLES)).toHaveLength(9);
    // A key with no cited cycle gets no contest (D-923).
    expect(years('state-board-of-education-ward-9')).toEqual([]);
  });

  it('State Board of Education seats are nonpartisan', () => {
    for (const [office, year, date] of [
      [SBOE_WARD_6, 2026, '2026-11-03'],
      [SBOE_WARD_2, 2024, '2024-11-05'],
      [SBOE_AT_LARGE, 2024, '2024-11-05'],
    ] as const) {
      const ref = fixtureOffice('DC', office, office.templateKey);
      const contests = rules.contests({ office: ref, year });
      expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
        [date, 'general', null, false],
      ]);
      expect(contests[0]?.dateCitation.citation).toBe('D.C. Code § 1-1001.10(a)(5)');
      const [contest] = contests;
      if (contest === undefined) {
        continue;
      }
      expect(rules.filingTracks({ office: ref, contest }).map((t) => t.track)).toEqual([
        'nonpartisan',
      ]);
    }
    // No primary nominates a State Board of Education candidate.
    expect(tracksFor({ date: '2026-06-16', kind: 'primary', party: 'democratic' })).toEqual([]);
  });

  it('the petition signatures of a ward and an at-large candidate', () => {
    const [ward] = tracksFor({ date: '2026-11-03', kind: 'general', party: null });
    expect(ward?.signatures?.value).toEqual({ kind: 'fixed', count: 200 });
    const [atLarge] = tracksFor(
      { date: '2024-11-05', kind: 'general', party: null },
      SBOE_AT_LARGE,
    );
    expect(atLarge?.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
    expect(atLarge?.signatures?.citation.citation).toBe('D.C. Code § 1-1001.08(n)');
    expect(ward?.whereToFile?.value).toBe('District of Columbia Board of Elections');
    expect(ward?.closesTime?.value).toBe('17:00');
    expect(ward?.closesTime?.citation.citation).toBe('D.C. Code § 1-1001.08(q)');
    expect(ward?.petitionDue?.value).toBe('2026-08-05');
    expect(ward?.fee?.value).toEqual({ kind: 'none' });
    expect(ward?.withdrawalDeadline?.value).toBe('2026-09-10');
    expect(ward?.withdrawalDeadline?.citation.citation).toBe('3 DCMR § 603.4');
  });

  it('the 2030 window, worked by hand', () => {
    // 5 November 2030 is the Tuesday after the first Monday. 144 days before it is Friday 14 June;
    // 115 days before it is Saturday 13 July, so the first filing day is Monday 15 July; 90 days
    // before it is Wednesday 7 August.
    expect(weekdayOf('2030-11-05')).toBe(TUESDAY);
    expect(weekdayOf('2030-06-14')).toBe(FRIDAY);
    expect(weekdayOf('2030-07-13')).toBe(SATURDAY);
    expect(weekdayOf('2030-07-15')).toBe(MONDAY);
    expect(weekdayOf('2030-08-07')).toBe(WEDNESDAY);
    const [contest] = rules.contests({
      office: fixtureOffice('DC', SBOE_WARD_6, 'w6'),
      year: 2030,
    });
    expect(contest?.date).toBe('2030-11-05');
    const [nonpartisan] = tracksFor({ date: '2030-11-05', kind: 'general', party: null });
    expect([
      nonpartisan?.petitionOpens?.value,
      nonpartisan?.opensOn?.value,
      nonpartisan?.closesOn.value,
    ]).toEqual(['2030-06-14', '2030-07-15', '2030-08-07']);
  });

  it('certification is not known', () => {
    expect(
      rules.certificationDate({
        office: fixtureOffice('DC', SBOE_WARD_6, 'c'),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(dcSchoolsPart.runPlanOfficeTypes).toEqual(['state-education-board']);
    for (const on of ['2024-06-14', '2026-06-12']) {
      const template = rules.runPlan('state-education-board', 'nonpartisan', on);
      expect(template, on).not.toBeNull();
      if (template === null) {
        continue;
      }
      expect(() => {
        assertRunPlanTemplate(template, 'DC');
      }).not.toThrow();
      expect(template.steps.map((step) => step.id)).toEqual([
        'check_eligibility',
        'choose_ballot_line',
        'collect_signatures',
        'prepare_declaration',
        'pay_filing_fee',
        'file_paperwork',
        'confirm_on_ballot',
      ]);
      const signatures = template.steps.find((step) => step.id === 'collect_signatures');
      // The nominating petition is the filing paper: due on the filing deadline.
      expect(signatures?.anchor).toBe('closes_on');
      expect(signatures?.note?.ruleCitation).toBe('D.C. Code § 1-1001.08(n)');
      expect(signatures?.note?.quote).toContain('90th calendar day');
    }
    // No other track or office type has a template of this part.
    expect(rules.runPlan('state-education-board', 'party_primary', '2026-06-12')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2026-06-12')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    for (const fixture of DC_SCHOOLS_FIXTURES) {
      expect(JSON.stringify(fixture).includes(COMPUTED_2028_WINDOW), fixture.source.url).toBe(
        false,
      );
    }
  });
});
