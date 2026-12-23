// Wisconsin's statewide family part, run alone on the state's holidays. Every expected date is
// worked by hand from Wis. Stat. 5.02, 7.70, 8.15, 8.20, 990.001 and 995.20 and Wis. Const.
// art. IV, secs. 4 and 5, art. V, sec. 1 and art. VI, sec. 1, or read in the county clerks'
// published notices of the partisan primary and general election.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WI_STATEWIDE_FIXTURES } from '../../__fixtures__/wi/statewide/index.ts';
import {
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  STATE_HOUSE,
  STATE_SENATE_EVEN,
  STATE_SENATE_ODD,
  STATE_TREASURER,
  US_HOUSE,
} from '../../__fixtures__/wi/statewide/offices.ts';
import { MONDAY, SATURDAY, SUNDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
import { evaluateSignatures } from '../../evaluate.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { wiHolidayList, wiHolidays } from './holidays.ts';
import {
  WI_PARTISAN,
  WI_PENSION_BOARD,
  WI_STATEWIDE_RUN_PLAN_TYPES,
  wiPartisanPrimary,
  wiStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('WI', wiStatewidePart, wiHolidays);

/**
 * Both tracks close at 5 p.m. on June 1 (Wis. Stat. 8.15 (1), 8.20 (8) (a)), moved to the next
 * business day by Wis. Stat. 990.001 (4) (b) and (c). June 1, 2024 was a Saturday, and the 2024
 * notice gives Monday, June 3.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wi.wi_partisan.party_primary',
    trackSet: WI_PARTISAN,
    track: 'party_primary',
    rolled: {
      caseId: 'wi-2024-primary-stateHouse-papers',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'wi.wi_partisan.independent',
    trackSet: WI_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'wi-2024-general-stateHouse-independent',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
];

runStateRulesSuite({
  state: 'WI',
  rules,
  fixtures: WI_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['docs.legis.wisconsin.gov', 'ruskcounty.org', 'manitowoccountywi.gov'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'state-senate',
    'state-house',
  ],
  partyPrimaryExempt: false,
});

function office(partial: Parameters<typeof fixtureOffice>[1]): OfficeRef {
  return {
    state: 'WI',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    jurisdictionKind: 'state',
    ...partial,
  };
}

const HOUSE = office(STATE_HOUSE);
const SENATE_ODD = office(STATE_SENATE_ODD);
const SENATE_EVEN = office(STATE_SENATE_EVEN);
const GOV = office(GOVERNOR);
const LT_GOV = office(LIEUTENANT_GOVERNOR);
const TREASURER = office(STATE_TREASURER);
const CONGRESS = office(US_HOUSE);
const PENSION: OfficeRef = {
  ...office({
    templateKey: 'etf-board-annuitant-member',
    officeTypeId: 'pension-board',
    schedule: WI_PENSION_BOARD,
    trackSet: 'wi_pension_board',
  }),
  partisan: null,
};

const PARTIES = ['constitution', 'democratic', 'libertarian', 'republican', 'wisconsin_green'];

function track(o: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const found = rules.filingTracks({ office: o, contest }).filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function summary(o: OfficeRef, year: number): readonly string[] {
  return rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
}

function cycle(primaryDay: string, generalDay: string): readonly string[] {
  return [...PARTIES.map((party) => `${primaryDay} primary ${party}`), `${generalDay} general`];
}

describe('WI statewide part', () => {
  it('the partisan cycle', async () => {
    await eachZone(() => {
      // Wis. Stat. 5.02 (12s) and (5): the 2nd Tuesday in August and the Tuesday after the first
      // Monday in November of every even year; one primary per party of the 2026 primary.
      expect(summary(HOUSE, 2026)).toEqual(cycle('2026-08-11', '2026-11-03'));
      expect(summary(HOUSE, 2024)).toEqual(cycle('2024-08-13', '2024-11-05'));
      expect(summary(HOUSE, 2027)).toEqual([]);
      expect(summary(CONGRESS, 2028)).toEqual(cycle('2028-08-08', '2028-11-07'));
      expect([2022, 2024, 2026, 2028, 2030].map(wiPartisanPrimary)).toEqual([
        '2022-08-09',
        '2024-08-13',
        '2026-08-11',
        '2028-08-08',
        '2030-08-13',
      ]);
      for (const c of rules.contests({ office: HOUSE, year: 2026 })) {
        expect(c.electsOutright).toBe(false);
      }
    });
  });

  it('the constitutional officers every four years', async () => {
    await eachZone(() => {
      // Art. VI, sec. 1: 1970 and every 4 years after; art. V, sec. 1: the Governor and Lieutenant
      // Governor at the same time. The Lieutenant Governor has a primary of his or her own.
      const years = [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030];
      for (const o of [GOV, LT_GOV, TREASURER]) {
        expect(years.filter((year) => summary(o, year).length > 0)).toEqual([2022, 2026, 2030]);
      }
      expect(summary(LT_GOV, 2026)).toEqual(cycle('2026-08-11', '2026-11-03'));
      expect(rules.contests({ office: GOV, year: 2026 })[0]?.dateCitation.citation).toBe(
        'Wis. Const. art. VI, sec. 1; art. V, secs. 1 and 3',
      );
    });
  });

  it('the senate alternates odd and even districts', async () => {
    await eachZone(() => {
      // Art. IV, sec. 5; the 2022 and 2026 notices list odd-numbered districts only.
      const years = [2022, 2024, 2026, 2028, 2030, 2032];
      expect(years.filter((year) => summary(SENATE_ODD, year).length > 0)).toEqual([
        2022, 2026, 2030,
      ]);
      expect(years.filter((year) => summary(SENATE_EVEN, year).length > 0)).toEqual([
        2024, 2028, 2032,
      ]);
      expect(() =>
        rules.contests({ office: { ...SENATE_ODD, staggerGroup: null }, year: 2026 }),
      ).toThrow(/no Senate group/);
    });
  });

  it('nomination papers circulate from April 15 and are filed by 5 p.m. on June 1', async () => {
    await eachZone(() => {
      const papers = track(HOUSE, primary('2026-08-11', 'democratic'), 'party_primary');
      expect([
        papers.opensOn,
        papers.petitionOpens?.value,
        papers.closesOn.value,
        papers.closesTime?.value,
        papers.petitionDue?.value,
      ]).toEqual([null, '2026-04-15', '2026-06-01', '17:00', '2026-06-01']);
      expect(papers.closesOn.citation.citation).toBe('Wis. Stat. 8.15 (1)');
      expect(papers.whereToFile?.value).toBe('the Wisconsin Elections Commission');
      // Wisconsin requires nomination papers and no filing fee; no withdrawal day was read.
      expect([papers.fee?.value, papers.withdrawalDeadline]).toEqual([{ kind: 'none' }, null]);
      const independent = track(HOUSE, general('2026-11-03'), 'independent');
      expect([independent.closesOn.value, independent.closesTime?.value]).toEqual([
        '2026-06-01',
        '17:00',
      ]);
      expect(independent.closesOn.citation.citation).toBe('Wis. Stat. 8.20 (8) (a)');
    });
  });

  it('the deadline moves off a weekend', async () => {
    await eachZone(() => {
      // June 1, 2030 is a Saturday: Monday, June 3 (990.001 (4) (c)). June 1, 2036 is a Sunday:
      // Monday, June 2 (990.001 (4) (b)). June 1, 2028 is a Thursday and stays.
      const cases = [
        ['2028-08-08', '2028-06-01', null],
        ['2030-08-13', '2030-06-03', SATURDAY],
        ['2036-08-12', '2036-06-02', SUNDAY],
      ] as const;
      for (const [day, closes, unrolledWeekday] of cases) {
        const year = day.slice(0, 4);
        const t = track(HOUSE, primary(day, 'republican'), 'party_primary');
        expect(t.closesOn.value, day).toBe(closes);
        if (unrolledWeekday !== null) {
          expect(weekdayOf(`${year}-06-01`)).toBe(unrolledWeekday);
          expect(weekdayOf(closes)).toBe(MONDAY);
        }
      }
    });
  });

  it('signatures are a range', async () => {
    await eachZone(() => {
      // Wis. Stat. 8.15 (6), and 8.20 (4) for independents.
      const contest = primary('2026-08-11', 'republican');
      const range = (o: OfficeRef) => track(o, contest, 'party_primary').signatures?.value;
      expect(range(GOV)).toEqual({ kind: 'range', min: 2000, max: 4000 });
      expect(range(CONGRESS)).toEqual({ kind: 'range', min: 1000, max: 2000 });
      expect(range(SENATE_ODD)).toEqual({ kind: 'range', min: 400, max: 800 });
      const house = track(HOUSE, contest, 'party_primary').signatures;
      expect(house?.value).toEqual({ kind: 'range', min: 200, max: 400 });
      expect(house?.citation.citation).toBe('Wis. Stat. 8.15 (6) (d)');
      if (house !== null) {
        expect(evaluateSignatures(house.value, { office: HOUSE })).toBe(200);
      }
      const independent = track(HOUSE, general('2026-11-03'), 'independent').signatures;
      expect(independent?.value).toEqual({ kind: 'range', min: 200, max: 400 });
      expect(independent?.citation.citation).toBe('Wis. Stat. 8.20 (4); Wis. Stat. 8.15 (6) (d)');
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of WI_STATEWIDE_FIXTURES) {
        for (const c of fixture.cases) {
          const tracks = rules.filingTracks({
            office: fixtureOffice('WI', c.office, c.id),
            contest: c.contest,
          });
          const kinds = tracks.map((t) => t.track);
          expect(new Set(kinds).size, c.id).toBe(kinds.length);
        }
      }
      expect(
        rules.filingTracks({ office: GOV, contest: general('2026-11-03') }).map((t) => t.track),
      ).toEqual(['independent']);
      expect(
        rules
          .filingTracks({ office: GOV, contest: primary('2026-08-11', 'libertarian') })
          .map((t) => t.track),
      ).toEqual(['party_primary']);
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of WI_STATEWIDE_FIXTURES) {
        for (const c of fixture.cases) {
          expect(c.quote, c.id).toContain('5:00 p.m.');
          for (const t of rules.filingTracks({
            office: fixtureOffice('WI', c.office, c.id),
            contest: c.contest,
          })) {
            expect(t.closesTime?.value, c.id).toBe('17:00');
            expect(t.closesTime?.citation.quote, c.id).toContain('no later than 5 p.m. on');
          }
        }
      }
    });
  });

  it('the state canvass', async () => {
    await eachZone(() => {
      const canvass = (o: OfficeRef, c: ContestRef) =>
        rules.certificationDate({ office: o, contest: c })?.value;
      // 7.70 (3) (a): the 3rd Wednesday after the primary: 12, 19 and 26 August 2026.
      const afterPrimary = canvass(HOUSE, primary('2026-08-11', 'republican'));
      expect(afterPrimary).toBe('2026-08-26');
      expect(weekdayOf(afterPrimary ?? '')).toBe(WEDNESDAY);
      // December 1 after a general election; 21 days after a presidential election (3) (cm).
      expect(canvass(GOV, general('2026-11-03'))).toBe('2026-12-01');
      expect(canvass(HOUSE, general('2024-11-05'))).toBe('2024-11-26');
      expect(canvass(PENSION, general('2026-11-03'))).toBeUndefined();
    });
  });

  it('holidays carry citations', () => {
    expect(wiHolidayList(2026).map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-05-25',
      '2026-06-19',
      '2026-07-04',
      '2026-08-11',
      '2026-09-07',
      '2026-10-12',
      '2026-11-03',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    for (const holiday of wiHolidayList(2026)) {
      expect(holiday.citation.citation).toBe('Wis. Stat. 995.20');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/docs\.legis\.wisconsin\.gov\//);
    }
    // An odd year has no partisan primary or general election day.
    expect(wiHolidayList(2027).length).toBe(11);
    // January 15 until 2015 Wis. Act 198 took effect on March 2, 2016: Friday, January 15, 2016;
    // Sunday, January 15, 2012 held on Monday the 16th; then the 3rd Monday, January 16, 2017.
    expect(wiHolidayList(2016)[1]).toMatchObject({ date: '2016-01-15', name: 'January 15' });
    expect(wiHolidayList(2016)[1]?.citation.citation).toBe('Wis. Stat. 995.20 (2011-12)');
    expect(wiHolidayList(2012)[1]?.date).toBe('2012-01-16');
    expect(
      wiHolidayList(2017)
        .slice(0, 2)
        .map((h) => h.date),
    ).toEqual(['2017-01-02', '2017-01-16']);
    // January 1, 2013 and 2019 were Tuesdays and are holidays.
    expect(wiHolidayList(2013)[0]?.date).toBe('2013-01-01');
    expect(wiHolidayList(2019)[0]?.date).toBe('2019-01-01');
    // A Saturday holiday stays where it falls (only a Sunday moves).
    expect(wiHolidayList(2026).some((h) => h.date === '2026-07-03')).toBe(false);
    expect(wiHolidays(2026).state).toBe('WI');
    expect(() => wiHolidayList(2011)).toThrow(RangeError);
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      for (const year of [2026, 2027, 2028]) {
        expect(rules.contests({ office: PENSION, year })).toEqual([]);
      }
      expect(rules.filingTracks({ office: PENSION, contest: general('2026-11-03') })).toEqual([]);
      expect(rules.runPlan('pension-board', null, '2026-06-01')).toBeNull();
    });
  });

  it('ids carry the family prefix', () => {
    // That each id is named by an entry of the fragment is checked beside the fragment
    // (pipeline/stages/pilots/wi.statewide.test.ts).
    for (const id of [...wiStatewidePart.schedules, ...wiStatewidePart.trackSets]) {
      expect(id).toMatch(/^wi_/);
    }
    expect(wiStatewidePart.family).toBe('statewide');
    expect(wiStatewidePart.schedules).toEqual([
      'wi_statewide',
      'wi_senate',
      'wi_general',
      'wi_pension_board',
    ]);
    expect(wiStatewidePart.trackSets).toEqual(['wi_partisan', 'wi_pension_board']);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly TrackKind[] = ['party_primary', 'independent'];
    expect(wiStatewidePart.runPlanOfficeTypes).toEqual([...WI_STATEWIDE_RUN_PLAN_TYPES]);
    for (const type of wiStatewidePart.runPlanOfficeTypes) {
      for (const kind of tracks) {
        const plan = rules.runPlan(type, kind, '2026-05-01');
        expect(plan, `${type} ${kind}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'WI');
          }).not.toThrow();
        }
      }
      expect(rules.runPlan(type, 'nonpartisan', '2026-05-01')).toBeNull();
      expect(rules.runPlan(type, 'write_in', '2026-05-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-05-01')).toBeNull();
    }
    expect(rules.runPlan('us-house', 'party_primary', '2026-05-01')).toBeNull();
    expect(rules.runPlan('state-house', 'party_primary', '2021-12-31')).toBeNull();
  });

  const EXPECTED_STEPS = [
    ['check_eligibility', 'always', null, []],
    ['choose_ballot_line', 'partisan', null, []],
    ['collect_signatures', 'signatures', 'petition_due', ['petition']],
    ['prepare_declaration', 'always', 'closes_on', ['declaration']],
    ['register_committee', 'always', null, ['finance_registration']],
    ['pay_filing_fee', 'fee', 'closes_on', []],
    ['file_paperwork', 'always', 'closes_on', []],
    ['confirm_on_ballot', 'always', null, []],
  ];

  it('run plan for a partisan primary filer', () => {
    const plan = rules.runPlan('state-house', 'party_primary', '2026-04-15');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual(EXPECTED_STEPS);
    expect(plan?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Wis. Stat. 8.15 (7)',
    );
    expect(plan?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'Wis. Stat. 8.21 (1)',
    );
    expect(plan?.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      'Wis. Stat. 8.15 (4) (b)',
    );
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'WI');
    }
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('state-house', 'independent', '2026-04-15');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual(EXPECTED_STEPS);
    expect(plan?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Wis. Stat. 8.20 (9)',
    );
    expect(plan?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'Wis. Stat. 8.20 (7)',
    );
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'WI');
    }
  });

  it('no computed date in a fixture', () => {
    // D-380: every fixture date is a published one; no year after 2026.
    for (const fixture of WI_STATEWIDE_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/20(2[789]|[3-9]\d)-\d\d-\d\d/);
    }
  });
});
