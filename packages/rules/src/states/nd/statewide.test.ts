// North Dakota's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the calendars the fixtures quote and the sections the part cites, never read
// from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { ND_STATEWIDE_FIXTURES } from '../../__fixtures__/nd/statewide/index.ts';
import { OFFICE } from '../../__fixtures__/nd/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { ndHolidays } from './holidays.ts';
import {
  ND_BIENNIAL,
  ND_ENDORSEMENT_SECTION,
  ND_EXECUTIVE_MIDTERM,
  ND_EXECUTIVE_PRESIDENTIAL,
  ND_HOUSE,
  ND_PARTISAN,
  ND_PENSION_BOARD,
  ND_PSC,
  ND_SENATE,
  ndPrimary,
  ndStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('ND', ndStatewidePart, ndHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nd.nd_partisan.party_primary',
    trackSet: ND_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A party certificate of endorsement or nominating petition is due before 4 p.m. of the sixty-fourth day before the primary (N.D.C.C. § 16.1-11-06(1)). The primary is the second Tuesday in June, 8 to 14 June, so the sixty-fourth day before is a Monday from 5 to 11 April. The only April holiday of N.D.C.C. § 1-03-01 is Good Friday, a Friday, so the deadline never meets a holiday. The 2022, 2024 and 2026 calendars show 11 April, 8 April and 6 April, none moved.',
    },
  },
  {
    id: 'nd.nd_partisan.independent',
    trackSet: ND_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'nd-2024-us-house-independent',
      field: 'closesOn',
      unrolled: '2024-09-02',
      direction: 'next_business_day',
    },
  },
  {
    id: 'nd.nd_partisan.write_in',
    trackSet: ND_PARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A write-in certificate is due by 4 p.m. on the twenty-first day before the election (N.D.C.C. § 16.1-12-02.2), a Tuesday: 18 to 24 May before a June primary, 12 to 18 October before a November general. Before 2025 ch. 200 a legislative certificate was due on the fourth day before, a Friday: 4 to 10 June or 29 October to 4 November. No holiday of N.D.C.C. § 1-03-01 falls on a Tuesday in those ranges, nor on a Friday in them (Good Friday is in March or April; a Saturday November 11 makes Friday 10 November). The 2022, 2024 and 2026 calendars show every date unmoved.',
    },
  },
];

/** Every partisan office type of the fragment and the federal block; none is nominated outright by a convention. */
const PARTISAN_OFFICE_TYPES = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'insurance-commissioner',
  'utility-commission',
  'state-senate',
  'state-house',
  'us-house',
  'us-senate',
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'ND',
    rules,
    fixtures: ND_STATEWIDE_FIXTURES,
    declaredRules,
    // The Legislative Assembly's host, and the Secretary of State's hosts of 2022 and since.
    officialHosts: ['ndlegis.gov', 'www.sos.nd.gov', 'vip.sos.nd.gov'],
    partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
    partyPrimaryExempt: false,
  });
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'ND',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: ND_EXECUTIVE_MIDTERM,
    trackSet: ND_PARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const ref = (named: readonly [string, Partial<OfficeRef>]) => office(named[1]);

const dates = (o: OfficeRef, year: number) =>
  rules.contests({ office: o, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);

const year = (primary: string, general: string) => [
  `${primary} primary democratic_nonpartisan_league`,
  `${primary} primary republican`,
  `${general} general null`,
];

const shape = (o: OfficeRef, c: ContestRef) =>
  rules
    .filingTracks({ office: o, contest: c })
    .map((t) => [
      t.track,
      t.opensOn?.value ?? null,
      t.closesOn.value,
      t.closesTime?.value ?? null,
      t.petitionOpens?.value ?? null,
      t.withdrawalDeadline?.value ?? null,
    ]);

const PRIMARY_2026: ContestRef = { date: '2026-06-09', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const REP_ODD = ref(OFFICE.REPRESENTATIVE_ODD);
const REP_4A = ref(OFFICE.REPRESENTATIVE_4A);

describe('ND statewide part', () => {
  it('the primary is the second Tuesday in June', async () => {
    await eachZone(() => {
      // The calendars: June 14, 2022; June 11, 2024; June 9, 2026 (§ 16.1-11-01).
      expect(ndPrimary(2022)).toBe('2022-06-14');
      expect(ndPrimary(2024)).toBe('2024-06-11');
      expect(ndPrimary(2026)).toBe('2026-06-09');
      // Worked by hand: June 2028's first Tuesday is the 6th, so the primary is the 13th.
      expect(ndPrimary(2028)).toBe('2028-06-13');
      expect(dates(ref(OFFICE.US_REPRESENTATIVE), 2026)).toEqual(year('2026-06-09', '2026-11-03'));
      expect(dates(ref(OFFICE.US_REPRESENTATIVE), 2027)).toEqual([]);
    });
  });

  it('the petition deadline before the June primary', async () => {
    await eachZone(() => {
      // The 2026 guide: circulation from Thursday, January 1; filing from Friday, January 2 (New
      // Year's Day is a holiday); last day 4 p.m., Monday, April 6; withdrawal by Wednesday, April 8.
      // The write-in certificate by 4 p.m., Tuesday, May 19.
      expect(shape(REP_ODD, PRIMARY_2026)).toEqual([
        ['party_primary', '2026-01-02', '2026-04-06', '16:00', '2026-01-01', '2026-04-08'],
        ['write_in', null, '2026-05-19', '16:00', null, null],
      ]);
      // The independent's certificate: from Friday, April 3, to 4 p.m., Monday, August 31;
      // withdrawal by Wednesday, September 2; the write-in certificate by Tuesday, October 13.
      expect(shape(REP_ODD, GENERAL_2026)).toEqual([
        ['independent', null, '2026-08-31', '16:00', '2026-04-03', '2026-09-02'],
        ['write_in', null, '2026-10-13', '16:00', null, null],
      ]);
      const [petition] = rules.filingTracks({ office: REP_ODD, contest: PRIMARY_2026 });
      expect(petition?.closesOn.citation.citation).toBe('N.D.C.C. § 16.1-11-06(1)');
      expect(petition?.whereToFile?.value).toBe('Secretary of State');
      // One percent of the district's population: the census figure is not the office's, so null.
      expect(petition?.signatures).toBeNull();
      expect(petition?.fee?.value).toEqual({ kind: 'none' });
    });
  });

  it('an independent filing day on Labor Day moves to the next day', () => {
    // 2024: the sixty-fourth day before November 5 is Monday, September 2, Labor Day, so the
    // calendar gives Tuesday, September 3, and withdrawal by Thursday, September 5; circulation from
    // Friday, April 5, 150 days before the sixty-fourth day.
    const general2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
    expect(shape(ref(OFFICE.SENATOR_EVEN), general2024)[0]).toEqual([
      'independent',
      null,
      '2024-09-03',
      '16:00',
      '2024-04-05',
      '2024-09-05',
    ]);
  });

  it('signatures by office', () => {
    const general = (o: OfficeRef) =>
      rules.filingTracks({ office: o, contest: GENERAL_2026 })[0]?.signatures?.value ?? null;
    // § 16.1-12-02(1): no fewer than 1,000 for a statewide office.
    expect(general(ref(OFFICE.SECRETARY_OF_STATE))).toEqual({ kind: 'fixed', count: 1_000 });
    // § 16.1-12-02(2): two percent, at most 300; District 1 (15,976 people) reaches the cap.
    expect(general(REP_ODD)).toEqual({ kind: 'fixed', count: 300 });
    // Subdistrict 4A (8,350 people): two percent of the census figure, left unknown.
    expect(general(REP_4A)).toBeNull();
    // § 16.1-11-06(1)(b)(3)(a): three percent of the party's last vote for the office.
    const [petition] = rules.filingTracks({
      office: ref(OFFICE.SECRETARY_OF_STATE),
      contest: PRIMARY_2026,
    });
    expect(petition?.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 3,
      base: 'last_same_office',
    });
  });

  it('a legislative write-in moved from the fourth to the twenty-first day in 2025', () => {
    // The 2024 calendar: 4 p.m., Friday, June 7 for a legislative certificate, Tuesday, May 21 for a
    // statewide one; 2025 ch. 200 (in force August 1, 2025) made both the twenty-first day.
    const primary2024: ContestRef = { date: '2024-06-11', kind: 'primary', party: 'republican' };
    const writeIn = (o: OfficeRef, c: ContestRef) =>
      rules.filingTracks({ office: o, contest: c }).find((t) => t.track === 'write_in');
    expect(writeIn(ref(OFFICE.REPRESENTATIVE_EVEN), primary2024)?.closesOn.value).toBe(
      '2024-06-07',
    );
    expect(writeIn(ref(OFFICE.GOVERNOR), primary2024)?.closesOn.value).toBe('2024-05-21');
    expect(writeIn(REP_ODD, PRIMARY_2026)?.closesOn.value).toBe('2026-05-19');
    expect(writeIn(REP_ODD, PRIMARY_2026)?.closesOn.citation.citation).toBe(
      'N.D.C.C. § 16.1-12-02.2(3)',
    );
  });

  it('the endorsement route is a run plan note', () => {
    const kinds = rules
      .filingTracks({ office: REP_ODD, contest: PRIMARY_2026 })
      .filter((t) => t.track === 'party_primary');
    expect(kinds).toHaveLength(1);
    const plan = rules.runPlan('state-house', 'party_primary', '2026-03-01');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      expect(() => {
        assertRunPlanTemplate(plan, 'ND');
      }).not.toThrow();
      const collect = plan.steps.find((s) => s.id === 'collect_signatures');
      expect(collect?.note?.ruleCitation).toBe('N.D.C.C. § 16.1-11-06(1)');
      expect(collect?.note?.quote).toBe(ND_ENDORSEMENT_SECTION.quote);
      expect(collect?.note?.quote).toContain('The certificate of endorsement signed by the state');
    }
  });

  it('the Public Service Commission elects in rotation', () => {
    // Const. art. V, § 5: six-year terms, one commissioner elected every two years.
    const psc = ref(OFFICE.PSC);
    expect([2026, 2027, 2028, 2029, 2030, 2031].map((y) => dates(psc, y).length)).toEqual([
      3, 0, 3, 0, 3, 0,
    ]);
    expect(dates(psc, 2028)).toEqual(year('2028-06-13', '2028-11-07'));
  });

  it('senate districts follow their groups', () => {
    // § 54-03-01.15: odd districts in 2022 for four years, even districts in 2024.
    const odd = ref(OFFICE.SENATOR_ODD);
    const even = ref(OFFICE.SENATOR_EVEN);
    expect(dates(odd, 2024)).toEqual([]);
    expect(dates(odd, 2026)).toEqual(year('2026-06-09', '2026-11-03'));
    expect(dates(even, 2024)).toEqual(year('2024-06-11', '2024-11-05'));
    expect(dates(even, 2026)).toEqual([]);
    // Subdistrict 4A is elected with the even districts.
    expect(dates(REP_4A, 2026)).toEqual([]);
    expect(dates(REP_4A, 2028)).toEqual(year('2028-06-13', '2028-11-07'));
    // An office with no group is refused rather than given a cycle.
    expect(() =>
      rules.contests({ office: office({ schedule: ND_SENATE, staggerGroup: null }), year: 2026 }),
    ).toThrow(RangeError);
  });

  it('the executives alternate between the two cycles', () => {
    // Const. art. V, § 5: the Governor's group from 2024; the Secretary of State's from 2022 (two-
    // year terms in 2004).
    expect(dates(ref(OFFICE.GOVERNOR), 2026)).toEqual([]);
    expect(dates(ref(OFFICE.GOVERNOR), 2028)).toEqual(year('2028-06-13', '2028-11-07'));
    expect(dates(ref(OFFICE.SECRETARY_OF_STATE), 2026)).toEqual(year('2026-06-09', '2026-11-03'));
    expect(dates(ref(OFFICE.SECRETARY_OF_STATE), 2028)).toEqual([]);
  });

  it('the Lieutenant Governor files nothing of his own', () => {
    const lieutenant = ref(OFFICE.LIEUTENANT_GOVERNOR);
    const primary2024: ContestRef = { date: '2024-06-11', kind: 'primary', party: 'republican' };
    expect(dates(lieutenant, 2024)).toEqual(year('2024-06-11', '2024-11-05'));
    expect(rules.filingTracks({ office: lieutenant, contest: primary2024 })).toEqual([]);
  });

  it('results are canvassed by the seventeenth day after', () => {
    const certify = (o: OfficeRef, c: ContestRef) =>
      rules.certificationDate({ office: o, contest: c })?.value ?? null;
    // § 16.1-15-35: the 2026 guide's "Must meet by June 26, 2026"; November 3 + 17 is Friday 20.
    expect(certify(REP_ODD, PRIMARY_2026)).toBe('2026-06-26');
    expect(certify(ref(OFFICE.SECRETARY_OF_STATE), GENERAL_2026)).toBe('2026-11-20');
    expect(
      certify(
        office({
          schedule: ND_PENSION_BOARD,
          trackSet: ND_PENSION_BOARD,
          officeTypeId: 'pension-board',
        }),
        GENERAL_2026,
      ),
    ).toBeNull();
  });

  it('pension trustees have no contest', () => {
    // § 54-52-03(4): the board calls the election of its members.
    const trustees = office({
      templateKey: 'public-employees-retirement-board-elected-members',
      officeTypeId: 'pension-board',
      schedule: ND_PENSION_BOARD,
      trackSet: ND_PENSION_BOARD,
      partisan: null,
    });
    for (const y of [2026, 2027, 2028]) {
      expect(rules.contests({ office: trustees, year: y })).toEqual([]);
    }
    expect(rules.filingTracks({ office: trustees, contest: GENERAL_2026 })).toEqual([]);
    expect(rules.runPlan('pension-board', 'nonpartisan', '2026-03-01')).toBeNull();
  });

  it('one track of each kind', () => {
    for (const fixture of ND_STATEWIDE_FIXTURES) {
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
    for (const fixture of ND_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toMatch(/four p\.m\.|4:00 p\.m\./);
          }
        }
      }
    }
  });

  it('holidays carry citations', () => {
    const calendar = ndHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).toMatch(/^N\.D\.C\.C\. § 1-03-0/);
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toBe('https://ndlegis.gov/cencode/t01c03.pdf');
    }
    // Worked by hand from § 1-03-01: Easter 2026 is April 5, so Good Friday is April 3; July 4,
    // 2026 is a Saturday, so Friday July 3 is the holiday too (§ 1-03-02.1).
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-04-03',
      '2026-05-25',
      '2026-07-03',
      '2026-07-04',
      '2026-09-07',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    // 2022: January 1 is a Saturday, so Friday December 31, 2021 is the holiday (in 2021's list);
    // December 25 is a Sunday, so Monday December 26 is the holiday (§ 1-03-02).
    expect(ndHolidays(2021).holidays.map((h) => h.date)).toContain('2021-12-31');
    expect(ndHolidays(2022).holidays.map((h) => h.date)).toContain('2022-12-26');
    // No Juneteenth and no Columbus Day: § 1-03-01 names neither.
    const days2026 = calendar.holidays.map((h) => h.date);
    expect(days2026).not.toContain('2026-06-19');
    expect(days2026).not.toContain('2026-10-12');
    expect(() => ndHolidays(2020)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(ndStatewidePart.schedules).toEqual([
      ND_EXECUTIVE_PRESIDENTIAL,
      ND_EXECUTIVE_MIDTERM,
      ND_PSC,
      ND_SENATE,
      ND_HOUSE,
      ND_BIENNIAL,
      ND_PENSION_BOARD,
    ]);
    expect(ndStatewidePart.trackSets).toEqual([ND_PARTISAN, ND_PENSION_BOARD]);
    for (const id of [...ndStatewidePart.schedules, ...ndStatewidePart.trackSets]) {
      expect(id).toMatch(/^nd_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^nd_(county|muni|school|court|district|party)_/);
    }
  });

  it('run plans pass the shared check', () => {
    const tracks = ['party_primary', 'independent', 'write_in', 'nonpartisan', null] as const;
    let checked = 0;
    for (const type of ndStatewidePart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-01-01');
        if (plan !== null) {
          checked += 1;
          expect(
            () => {
              assertRunPlanTemplate(plan, 'ND');
            },
            `${type} ${String(track)}`,
          ).not.toThrow();
        }
      }
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    // Nine office types, each with a party-primary and an independent plan.
    expect(checked).toBe(18);
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-01-01')).toBeNull();
  });

  const FILER_STEPS = [
    ['check_eligibility', null],
    ['choose_ballot_line', null],
    ['collect_signatures', 'closes_on'],
    ['prepare_declaration', 'closes_on'],
    ['pay_filing_fee', 'closes_on'],
    ['file_paperwork', 'closes_on'],
    ['confirm_on_ballot', null],
  ];

  it('run plan for a party-primary filer', () => {
    const plan = rules.runPlan('state-house', 'party_primary', '2026-03-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(FILER_STEPS);
    expect(plan?.state).toBe('ND');
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('state-house', 'independent', '2026-03-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(FILER_STEPS);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'N.D.C.C. § 16.1-12-04(3)',
    );
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's ND row (2028-01-01, computed from statute) and any 2028 date are in
    // no fixture (D-380).
    const text = JSON.stringify(ND_STATEWIDE_FIXTURES);
    expect(text).not.toContain('2028-01-01');
    expect(text).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: ref(OFFICE.GOVERNOR), year: 2021 })).toThrow(RangeError);
    expect(rules.contests({ office: office({ schedule: ND_BIENNIAL }), year: 2027 })).toEqual([]);
  });
});
