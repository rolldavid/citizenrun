// Michigan's school and education part, run alone with the federal holidays (the family gives none
// of the state's). Every expected date is worked by hand from the calendars the fixtures quote and
// the sections the part cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MI_SCHOOLS_FIXTURES } from '../../__fixtures__/mi/schools/index.ts';
import {
  BOARD_MEMBER,
  COMMUNITY_COLLEGE_TRUSTEE,
  STATE_BOARD_MEMBER,
  UM_REGENT,
  WCCCD_TRUSTEE,
} from '../../__fixtures__/mi/schools/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MI_SCHOOL_BOARD,
  MI_SCHOOL_CONVENTION,
  MI_SCHOOL_CONVENTION_TYPES,
  MI_SCHOOL_NONPARTISAN,
  MI_SCHOOL_STATEWIDE_BOARDS,
  MI_SCHOOL_STATE_BOARD_CONVENTION,
  MI_SCHOOL_UNIVERSITY_CONVENTION,
  MI_SCHOOL_WCCCD,
  MI_SCHOOL_WCCCD_TRACKS,
  miSchoolPrimary,
  miSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('MI', miSchoolsPart);

const BOARD_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    "A school or community college board candidate's petition is due by 4 p.m. on the fifteenth Tuesday before the election (MCL 168.303(1)). The general November election is a Tuesday from 2 to 8 November, so the deadline is a Tuesday from 20 to 26 July. MCL 168.13 moves a day off a Saturday, Sunday or legal holiday, but the only July holiday of MCL 435.101 and the federal list is July 4. The 2022, 2024 and 2026 calendars show 26 July, 23 July and 21 July, none moved.",
};
const GENERAL_WRITE_IN_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    "A write-in candidate's declaration of intent is due by 4 p.m. on the second Friday before the election (MCL 168.737a(1)): for a general on 2 to 8 November a Friday from 23 to 29 October, where no holiday falls (Columbus Day is a Monday, Veterans Day November 11). The 2022, 2024 and 2026 calendars show 28 October, 25 October and 23 October.",
};
const WCCCD_PETITION_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    "A Wayne County Community College trustee's petition is due by 4 p.m. of the fifteenth Tuesday before the primary (MCL 389.83(2)). The August primary is the Tuesday after the first Monday in August, 2 to 8 August, so the deadline is a Tuesday from 19 to 25 April, and neither MCL 435.101 nor the federal list has an April holiday. The 2022, 2024 and 2026 calendars show 19 April, 23 April and 21 April.",
};
const WCCCD_WRITE_IN_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    "A write-in candidate's declaration of intent is due by 4 p.m. on the second Friday before the election (MCL 168.737a(1)): for the August primary a Friday from 22 to 28 July, for the general a Friday from 23 to 29 October; no holiday falls on either range. The 2022, 2024 and 2026 calendars show 22 July, 26 July and 24 July for the primary.",
};
const QUALIFYING_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'A qualifying petition is due by 4 p.m. of the 110th day before the general (MCL 168.590c(2)). The general is a Tuesday from 2 to 8 November, so the deadline is a Thursday from 15 to 21 July, after July 4 and before any other holiday. The 2022, 2024 and 2026 calendars show 21 July, 18 July and 16 July, none moved.',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mi.mi_school_nonpartisan.nonpartisan',
    trackSet: MI_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    rolled: BOARD_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_school_nonpartisan.write_in',
    trackSet: MI_SCHOOL_NONPARTISAN,
    track: 'write_in',
    rolled: GENERAL_WRITE_IN_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_school_wcccd.nonpartisan',
    trackSet: MI_SCHOOL_WCCCD_TRACKS,
    track: 'nonpartisan',
    rolled: WCCCD_PETITION_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_school_wcccd.write_in',
    trackSet: MI_SCHOOL_WCCCD_TRACKS,
    track: 'write_in',
    rolled: WCCCD_WRITE_IN_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_school_convention.independent',
    trackSet: MI_SCHOOL_CONVENTION,
    track: 'independent',
    rolled: QUALIFYING_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_school_convention.write_in',
    trackSet: MI_SCHOOL_CONVENTION,
    track: 'write_in',
    rolled: GENERAL_WRITE_IN_NEVER_ROLLS,
  },
];

/**
 * No partisan office type: the convention boards (`state-education-board`, `university-regent`)
 * are nominated by the parties' fall state conventions, with no paper filed for the nomination
 * (MCL 168.282, 168.282a), and every other office of the family is nonpartisan.
 */
const PARTISAN_OFFICE_TYPES: readonly string[] = [];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'MI',
    rules,
    fixtures: MI_SCHOOLS_FIXTURES,
    declaredRules,
    // The Legislature's host and the county clerks' hosts that publish the Bureau's calendars.
    officialHosts: [
      'www.legislature.mi.gov',
      'www.cheboygancounty.net',
      'montcalmcountymi.gov',
      'www.waynecountymi.gov',
    ],
    partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
    partyPrimaryExempt: false,
  });
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'MI',
    templateKey: 'x',
    officeTypeId: 'school-board',
    jurisdictionKind: 'school_district',
    countyGeoid: null,
    partisan: false,
    schedule: MI_SCHOOL_BOARD,
    trackSet: MI_SCHOOL_NONPARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const dates = (o: OfficeRef, year: number) =>
  rules.contests({ office: o, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);

const shape = (o: OfficeRef, c: ContestRef) =>
  rules
    .filingTracks({ office: o, contest: c })
    .map((t) => [
      t.track,
      t.closesOn.value,
      t.closesTime?.value ?? null,
      t.withdrawalDeadline?.value ?? null,
    ]);

const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2026: ContestRef = { date: '2026-08-04', kind: 'primary', party: null };
const BOARD = office(BOARD_MEMBER);
const STATE_BOARD = office(STATE_BOARD_MEMBER);
const REGENT = office(UM_REGENT);
const WCCCD = office(WCCCD_TRUSTEE);
const WCCCD_NO_CYCLE = office({ ...WCCCD_TRUSTEE, derivedCycle: null });

describe('MI school and education part', () => {
  it('school boards are on the November ballot', async () => {
    await eachZone(() => {
      // MCL 168.642c: the general November election; 2026's is November 3. The Wayne County
      // calendar: petitions by 4 p.m. on July 21, withdrawal by July 24; write-ins by October 23.
      expect(dates(BOARD, 2026)).toEqual(['2026-11-03 general null']);
      expect(dates(BOARD, 2027)).toEqual([]);
      expect(dates(office(COMMUNITY_COLLEGE_TRUSTEE), 2028)).toEqual(['2028-11-07 general null']);
      expect(shape(BOARD, GENERAL_2026)).toEqual([
        ['nonpartisan', '2026-07-21', '16:00', '2026-07-24'],
        ['write_in', '2026-10-23', '16:00', null],
      ]);
      const kinds = rules.filingTracks({ office: BOARD, contest: GENERAL_2026 });
      expect(kinds.filter((t) => t.track === 'nonpartisan')).toHaveLength(1);
      expect(rules.filingTracks({ office: BOARD, contest: PRIMARY_2026 })).toEqual([]);
    });
  });

  it('a board candidate files a petition or pays $100', () => {
    const [track] = rules.filingTracks({
      office: office({ population: 7_396 }),
      contest: GENERAL_2026,
    });
    // MCL 168.303(8): $100 in place of the petition; (1)(a): 6 to 20 signatures under 10,000.
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'range', min: 6, max: 20 }],
    ]);
    const [large] = rules.filingTracks({
      office: office({ population: 638_530 }),
      contest: GENERAL_2026,
    });
    expect(large?.alternatives[0]?.signatures.value).toEqual({ kind: 'range', min: 40, max: 100 });
    // With no census population the count is not known.
    expect(rules.filingTracks({ office: BOARD, contest: GENERAL_2026 })[0]?.alternatives).toEqual(
      [],
    );
    expect(track?.closesOn.citation.citation).toBe('MCL 168.303(1)');
    expect(track?.withdrawalDeadline?.citation.citation).toBe('MCL 168.303(10)');
  });

  it('two board seats each general', () => {
    // MCL 168.286a and 168.286: two members at every general; no primary (the conventions nominate).
    for (const o of [STATE_BOARD, REGENT]) {
      expect(dates(o, 2024)).toEqual(['2024-11-05 general null']);
      expect(dates(o, 2026)).toEqual(['2026-11-03 general null']);
      expect(dates(o, 2027)).toEqual([]);
    }
    expect(rules.contests({ office: STATE_BOARD, year: 2026 })[0]?.dateCitation.citation).toBe(
      'MCL 168.286a',
    );
    expect(rules.contests({ office: REGENT, year: 2026 })[0]?.dateCitation.citation).toBe(
      'MCL 168.286',
    );
  });

  it('a convention board has no party primary track', () => {
    // The 2026 calendar: qualifying petitions by July 16 (withdrawal July 20, the third day after
    // being Sunday July 19), write-ins by October 23.
    for (const o of [STATE_BOARD, REGENT]) {
      expect(shape(o, GENERAL_2026)).toEqual([
        ['independent', '2026-07-16', '16:00', '2026-07-20'],
        ['write_in', '2026-10-23', '16:00', null],
      ]);
      expect(rules.filingTracks({ office: o, contest: PRIMARY_2026 })).toEqual([]);
    }
    const [qualifying] = rules.filingTracks({ office: STATE_BOARD, contest: GENERAL_2026 });
    expect(qualifying?.whereToFile?.value).toBe(
      "the Department of State's Bureau of Elections in Lansing",
    );
    expect(qualifying?.signatures).toBeNull();
  });

  it('the convention path is a run plan note', () => {
    for (const [type, section] of [
      ['state-education-board', MI_SCHOOL_STATE_BOARD_CONVENTION],
      ['university-regent', MI_SCHOOL_UNIVERSITY_CONVENTION],
    ] as const) {
      expect(rules.runPlan(type, 'party_primary', '2026-06-01'), type).toBeNull();
      const plan = rules.runPlan(type, null, '2026-06-01');
      expect(plan, type).not.toBeNull();
      if (plan !== null) {
        expect(() => {
          assertRunPlanTemplate(plan, 'MI');
        }).not.toThrow();
        const choose = plan.steps.find((s) => s.id === 'choose_ballot_line');
        expect(choose?.note?.ruleCitation).toBe(section.citation);
        expect(choose?.note?.quote).toBe(section.quote);
      }
    }
    expect(MI_SCHOOL_STATE_BOARD_CONVENTION.citation).toBe('MCL 168.282a');
    expect(MI_SCHOOL_UNIVERSITY_CONVENTION.citation).toBe('MCL 168.282');
  });

  it('convention office types are left out of the party-primary case', () => {
    for (const type of MI_SCHOOL_CONVENTION_TYPES) {
      expect(PARTISAN_OFFICE_TYPES).not.toContain(type);
    }
    expect(MI_SCHOOL_CONVENTION_TYPES).toEqual(['state-education-board', 'university-regent']);
  });

  it('a Wayne County Community College trustee district has elections only on a derived cycle', () => {
    // No source gives a trustee district's years (D-923): none without a result to anchor them.
    expect(dates(WCCCD_NO_CYCLE, 2026)).toEqual([]);
    // With a cycle: the August primary (the Tuesday after the first Monday) and the general.
    expect(dates(WCCCD, 2026)).toEqual(['2026-08-04 primary null', '2026-11-03 general null']);
    expect(miSchoolPrimary(2028)).toBe('2028-08-08');
    // The 2026 calendar: petitions by 4 p.m. on April 21, withdrawal by April 24.
    expect(shape(WCCCD, PRIMARY_2026)).toEqual([
      ['nonpartisan', '2026-04-21', '16:00', '2026-04-24'],
      ['write_in', '2026-07-24', '16:00', null],
    ]);
    const [petition] = rules.filingTracks({ office: WCCCD, contest: PRIMARY_2026 });
    expect(petition?.signatures?.value).toEqual({ kind: 'range', min: 250, max: 500 });
    expect(petition?.fee?.value).toEqual({ kind: 'none' });
    expect(shape(WCCCD, GENERAL_2026)).toEqual([['write_in', '2026-10-23', '16:00', null]]);
  });

  it('results are canvassed by the county and the state boards', () => {
    const certify = (o: OfficeRef, c: ContestRef) =>
      rules.certificationDate({ office: o, contest: c })?.value ?? null;
    // MCL 168.822(1): 14 days after November 3, 2026 is Tuesday November 17; MCL 168.842(1): 20
    // days after is Monday November 23.
    expect(certify(BOARD, GENERAL_2026)).toBe('2026-11-17');
    expect(certify(STATE_BOARD, GENERAL_2026)).toBe('2026-11-23');
    expect(certify(WCCCD, PRIMARY_2026)).toBe('2026-08-18');
    expect(certify(BOARD, PRIMARY_2026)).toBeNull();
    expect(certify(STATE_BOARD, PRIMARY_2026)).toBeNull();
  });

  it('one track of each kind', () => {
    for (const fixture of MI_SCHOOLS_FIXTURES) {
      for (const c of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(c.office), contest: c.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, c.id).toBe(kinds.length);
      }
      for (const c of fixture.contests) {
        for (const contest of rules.contests({ office: office(c.office), year: c.year })) {
          const kinds = rules
            .filingTracks({ office: office(c.office), contest })
            .map((t) => t.track);
          expect(new Set(kinds).size, c.id).toBe(kinds.length);
        }
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of MI_SCHOOLS_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toContain('4 p.m.');
          }
        }
      }
    }
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(miSchoolsPart.schedules).toEqual([
      MI_SCHOOL_BOARD,
      MI_SCHOOL_WCCCD,
      MI_SCHOOL_STATEWIDE_BOARDS,
    ]);
    expect(miSchoolsPart.trackSets).toEqual([
      MI_SCHOOL_NONPARTISAN,
      MI_SCHOOL_WCCCD_TRACKS,
      MI_SCHOOL_CONVENTION,
    ]);
    for (const id of [...miSchoolsPart.schedules, ...miSchoolsPart.trackSets]) {
      expect(id).toMatch(/^mi_school_[a-z0-9_]+$/);
    }
  });

  it('run plans pass the shared check', () => {
    const tracks = ['party_primary', 'independent', 'nonpartisan', 'write_in', null] as const;
    let checked = 0;
    for (const type of miSchoolsPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-01-01');
        if (plan !== null) {
          checked += 1;
          expect(
            () => {
              assertRunPlanTemplate(plan, 'MI');
            },
            `${type} ${String(track)}`,
          ).not.toThrow();
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-01-01')).not.toBeNull();
      expect(rules.runPlan(type, 'nonpartisan', '2021-12-31')).toBeNull();
    }
    // school board and community college board: nonpartisan; the two convention types:
    // independent and the convention plan. Each type has a write-in declaration.
    expect(checked).toBe(10);
    expect(rules.runPlan('county-clerk', 'nonpartisan', '2026-01-01')).toBeNull();
  });

  it('run plan for a nonpartisan filer', () => {
    const plan = rules.runPlan('school-board', 'nonpartisan', '2026-06-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'MCL 168.303(1)',
    );
    expect(plan?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'MCL 168.303(8)',
    );
    expect(rules.runPlan('school-board', 'party_primary', '2026-06-01')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // The unverified "by Apr 20, 2027" and any 2028 date are in no fixture (D-380).
    const text = JSON.stringify(MI_SCHOOLS_FIXTURES);
    expect(text).not.toContain('2027-04-20');
    expect(text).not.toMatch(/2028-/);
  });

  it('an unknown schedule or track set throws', () => {
    const holidays = federalHolidayCalendar('MI');
    expect(() =>
      miSchoolsPart.contests({ office: office({ schedule: 'mi_other' }), year: 2026 }, holidays),
    ).toThrow(RangeError);
    expect(() =>
      miSchoolsPart.filingTracks(
        { office: office({ trackSet: 'mi_other' }), contest: GENERAL_2026 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(rules.contests({ office: BOARD, year: 2020 })).toEqual([]);
  });
});
