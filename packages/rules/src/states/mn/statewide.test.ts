// Minnesota's statewide family part, run alone on the state's holidays. Every expected date is
// worked by hand from Minn. Stat. 204D.03, 204B.09, 204B.12, 204C.32, 204C.33 and 645.44 and
// Minn. Const. art. IV, secs. 3 and 4, or read in the Secretary of State's calendars.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MN_STATEWIDE_FIXTURES } from '../../__fixtures__/mn/statewide/index.ts';
import { GOVERNOR, STATE_HOUSE, STATE_SENATE } from '../../__fixtures__/mn/statewide/offices.ts';
import { TUESDAY, THURSDAY, daysBefore, weekdayOf } from '../../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { mnHolidayList, mnHolidays } from './holidays.ts';
import {
  MN_PARTISAN,
  MN_PENSION_BOARD,
  MN_SENATE,
  MN_STATEWIDE_RUN_PLAN_TYPES,
  isSenateYear,
  mnStatePrimary,
  mnStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('MN', mnStatewidePart, mnHolidays);

/**
 * Every rolled field of the three rules falls on a weekday no holiday of Minn. Stat. 645.44 reaches
 * in its range: the affidavit and petition window is the 84th to the 70th day before the second
 * Tuesday in August (8 to 14 August), so it opens on a Tuesday from 16 to 22 May and closes on a
 * Tuesday from 30 May to 5 June, where only Memorial Day (a Monday) falls; a write-in request
 * opens with that window and closes on the seventh day before the general election (a Tuesday from
 * 26 October to 1 November) or, from 2026, its 19th day (a Thursday from 14 to 20 October), where
 * no holiday falls.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mn.mn_partisan.party_primary',
    trackSet: MN_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Opens on the 84th and closes on the 70th day before the second Tuesday in August: Tuesdays from 16 May to 5 June, where only Memorial Day, a Monday, is a holiday.',
    },
  },
  {
    id: 'mn.mn_partisan.independent',
    trackSet: MN_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'Petitions are filed in the affidavit window, the 84th to the 70th day before the state primary: Tuesdays from 16 May to 5 June, where no holiday falls on a Tuesday.',
    },
  },
  {
    id: 'mn.mn_partisan.write_in',
    trackSet: MN_PARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Opens on the 84th day before the primary (a Tuesday, 16 to 22 May) and closes on the 7th day before the general (a Tuesday, 26 October to 1 November) or from 2026 its 19th day (a Thursday, 14 to 20 October): no holiday falls there.',
    },
  },
];

runStateRulesSuite({
  state: 'MN',
  rules,
  fixtures: MN_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['sos.mn.gov', 'revisor.mn.gov'],
  partisanOfficeTypes: ['governor', 'state-senate', 'state-house'],
  partyPrimaryExempt: false,
});

function office(partial: Parameters<typeof fixtureOffice>[1]): OfficeRef {
  return {
    state: 'MN',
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
const SENATE = office(STATE_SENATE);
const GOV = office(GOVERNOR);
const PENSION: OfficeRef = {
  ...office({
    templateKey: 'pera-member-trustees',
    officeTypeId: 'pension-board',
    schedule: MN_PENSION_BOARD,
    trackSet: 'mn_pension_board',
  }),
  partisan: null,
};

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

describe('MN statewide part', () => {
  it('the 2026 primary filing period', async () => {
    await eachZone(() => {
      const affidavit = track(HOUSE, primary('2026-08-11', 'republican'), 'party_primary');
      expect([affidavit.opensOn?.value, affidavit.closesOn.value]).toEqual([
        '2026-05-19',
        '2026-06-02',
      ]);
      expect(affidavit.closesTime?.value).toBe('17:00');
      expect(affidavit.closesOn.citation.citation).toBe('Minn. Stat. 204B.09, subd. 1(a)');
      // Minn. Stat. 204B.09, subd. 1(a): nominating petitions in the same window.
      const petition = track(HOUSE, general('2026-11-03'), 'independent');
      expect([
        petition.opensOn?.value,
        petition.closesOn.value,
        petition.petitionOpens?.value,
        petition.petitionDue?.value,
      ]).toEqual(['2026-05-19', '2026-06-02', '2026-05-19', '2026-06-02']);
      // Minn. Stat. 204B.12, subd. 1: two days after the last day for filing.
      expect(affidavit.withdrawalDeadline?.value).toBe('2026-06-04');
    });
  });

  it('the windows count back from the election', async () => {
    await eachZone(() => {
      // Second Tuesdays in August, worked by hand: 9 August 2022, 13 August 2024, 11 August 2026.
      const cases = [
        ['2022-08-09', '2022-05-17', '2022-05-31'],
        ['2024-08-13', '2024-05-21', '2024-06-04'],
        ['2026-08-11', '2026-05-19', '2026-06-02'],
      ] as const;
      for (const [day, opens, closes] of cases) {
        expect(mnStatePrimary(Number(day.slice(0, 4)))).toBe(day);
        expect(daysBefore(day, 84)).toBe(opens);
        expect(daysBefore(day, 70)).toBe(closes);
        const t = track(HOUSE, primary(day, 'democratic_farmer_labor'), 'party_primary');
        expect([t.opensOn?.value, t.closesOn.value], day).toEqual([opens, closes]);
        expect(weekdayOf(t.closesOn.value)).toBe(TUESDAY);
      }
    });
  });

  it('the senate follows its cycle', async () => {
    await eachZone(() => {
      // Art. IV, sec. 4: senators for two years in 2020 (until the new apportionment), for four
      // years in 2022 and 2026, for two years in 2030, and for four years again from 2032.
      const years = [2020, 2022, 2024, 2026, 2028, 2030, 2032];
      const elected = years.filter((year) => rules.contests({ office: SENATE, year }).length > 0);
      expect(elected).toEqual([2020, 2022, 2026, 2030, 2032]);
      expect(years.filter((year) => isSenateYear(year))).toEqual(elected);
      for (const year of [2021, 2023, 2025, 2027, 2029, 2031]) {
        expect(rules.contests({ office: SENATE, year }), String(year)).toEqual([]);
      }
      expect(
        rules.contests({ office: SENATE, year: 2030 }).map((c) => `${c.date} ${c.kind}`),
      ).toEqual(['2030-08-13 primary', '2030-08-13 primary', '2030-11-05 general']);
      expect(rules.contests({ office: SENATE, year: 2030 })[0]?.dateCitation.citation).toBe(
        'Minn. Const. art. IV, secs. 3 and 4; Minn. Stat. 204D.03',
      );
      // The House is elected every even year.
      expect(years.filter((year) => rules.contests({ office: HOUSE, year }).length > 0)).toEqual(
        years,
      );
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of MN_STATEWIDE_FIXTURES) {
        for (const c of fixture.cases) {
          const tracks = rules.filingTracks({
            office: fixtureOffice('MN', c.office, c.id),
            contest: c.contest,
          });
          const kinds = tracks.map((t) => t.track);
          expect(new Set(kinds).size, c.id).toBe(kinds.length);
        }
      }
      expect(
        rules.filingTracks({ office: GOV, contest: general('2026-11-03') }).map((t) => t.track),
      ).toEqual(['independent', 'write_in']);
      expect(
        rules
          .filingTracks({ office: GOV, contest: primary('2026-08-11', 'republican') })
          .map((t) => t.track),
      ).toEqual(['party_primary']);
    });
  });

  it('write-in requests are a track', async () => {
    await eachZone(() => {
      // 204B.09, subd. 3(a): the seventh day before the general until 2025, the 19th from 2026.
      const before = track(HOUSE, general('2024-11-05'), 'write_in');
      expect([before.opensOn?.value, before.closesOn.value, before.closesTime?.value]).toEqual([
        '2024-05-21',
        '2024-10-29',
        '17:00',
      ]);
      expect(before.closesOn.citation.citation).toBe('Minn. Stat. 204B.09, subd. 3(a) (2024)');
      const after = track(HOUSE, general('2026-11-03'), 'write_in');
      expect([after.opensOn?.value, after.closesOn.value]).toEqual(['2026-05-19', '2026-10-15']);
      expect(weekdayOf(after.closesOn.value)).toBe(THURSDAY);
      expect(after.closesOn.citation.validFrom).toBe('2026-01-01');
      expect(after.fee?.value).toEqual({ kind: 'none' });
    });
  });

  it('the petition in lieu of the fee is an alternative', async () => {
    await eachZone(() => {
      const contest = primary('2026-08-11', 'democratic_farmer_labor');
      const summary = (o: OfficeRef) => {
        const t = track(o, contest, 'party_primary');
        return [
          t.fee?.value,
          t.alternatives.map((a) => [a.kind, a.signatures.value, a.signatures.citation.citation]),
        ];
      };
      // 204B.11, subd. 1(a) and subd. 2.
      expect(summary(GOV)).toEqual([
        { kind: 'fixed', cents: 30000 },
        [
          [
            'petition_in_lieu_of_fee',
            { kind: 'fixed', count: 2000 },
            'Minn. Stat. 204B.11, subd. 2(a)',
          ],
        ],
      ]);
      expect(summary(HOUSE)).toEqual([
        { kind: 'fixed', cents: 10000 },
        [
          [
            'petition_in_lieu_of_fee',
            { kind: 'fixed', count: 500 },
            'Minn. Stat. 204B.11, subd. 2(c)',
          ],
        ],
      ]);
      const usSenate = office({
        templateKey: 'us-senate',
        officeTypeId: 'us-senate',
        schedule: 'mn_state_primary_general',
        trackSet: MN_PARTISAN,
      });
      const usHouse = { ...usSenate, templateKey: 'us-house', officeTypeId: 'us-house' };
      expect(summary(usSenate)).toEqual([
        { kind: 'fixed', cents: 40000 },
        [
          [
            'petition_in_lieu_of_fee',
            { kind: 'fixed', count: 2000 },
            'Minn. Stat. 204B.11, subd. 2(a)',
          ],
        ],
      ]);
      expect(summary(usHouse)).toEqual([
        { kind: 'fixed', cents: 30000 },
        [
          [
            'petition_in_lieu_of_fee',
            { kind: 'fixed', count: 1000 },
            'Minn. Stat. 204B.11, subd. 2(b)',
          ],
        ],
      ]);
      expect(track(usHouse, contest, 'party_primary').whereToFile?.value).toBe(
        'the Secretary of State',
      );
    });
  });

  it('results are final with the state canvass', async () => {
    await eachZone(() => {
      const canvass = (o: OfficeRef, c: ContestRef) =>
        rules.certificationDate({ office: o, contest: c })?.value;
      // 204C.32, subd. 2: seven days after the primary.
      expect(canvass(HOUSE, primary('2026-08-11', 'republican'))).toBe('2026-08-18');
      // 204C.33, subd. 3: the third Tuesday after the 2022 general; the 16th day from August 2024.
      expect(canvass(HOUSE, general('2022-11-08'))).toBe('2022-11-29');
      expect(canvass(HOUSE, general('2024-11-05'))).toBe('2024-11-21');
      expect(canvass(SENATE, general('2026-11-03'))).toBe('2026-11-19');
      // 6 November 2040: its 16th day, 22 November 2040, is Thanksgiving Day (the fourth
      // Thursday), so the board meets on Friday 23 November.
      expect(canvass(HOUSE, general('2040-11-06'))).toBe('2040-11-23');
      expect(canvass(PENSION, general('2026-11-03'))).toBeUndefined();
    });
  });

  it('holidays carry citations', () => {
    const list = mnHolidayList(2026);
    expect(list.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-05-25',
      '2026-06-19',
      '2026-07-03',
      '2026-09-07',
      '2026-10-12',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    for (const holiday of list) {
      expect(holiday.citation.citation).toBe('Minn. Stat. 645.44, subd. 5(a)');
      expect(holiday.citation.quote).toContain('Juneteenth, June 19;');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/www\.revisor\.mn\.gov\//);
    }
    // Juneteenth is a holiday from 4 February 2023 (Laws 2023, chapter 62, article 2, section 117).
    expect(mnHolidayList(2022).some((h) => h.name === 'Juneteenth')).toBe(false);
    expect(mnHolidayList(2023).find((h) => h.name === 'Juneteenth')?.date).toBe('2023-06-19');
    // New Year's Day 2028 is a Saturday: held on Friday 31 December 2027.
    expect(mnHolidayList(2027).at(-1)?.date).toBe('2027-12-31');
    expect(mnHolidayList(2028)[0]?.date).toBe('2028-01-17');
    expect(mnHolidays(2026).state).toBe('MN');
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
    // (pipeline/stages/pilots/mn.statewide.test.ts).
    for (const id of [...mnStatewidePart.schedules, ...mnStatewidePart.trackSets]) {
      expect(id).toMatch(/^mn_/);
    }
    expect(mnStatewidePart.family).toBe('statewide');
    expect(mnStatewidePart.schedules).toEqual([
      'mn_state_primary_general',
      MN_SENATE,
      MN_PENSION_BOARD,
    ]);
    expect(mnStatewidePart.trackSets).toEqual([MN_PARTISAN, 'mn_pension_board']);
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly TrackKind[] = ['party_primary', 'independent', 'write_in'];
    expect(mnStatewidePart.runPlanOfficeTypes).toEqual([...MN_STATEWIDE_RUN_PLAN_TYPES]);
    for (const type of mnStatewidePart.runPlanOfficeTypes) {
      for (const kind of tracks) {
        const plan = rules.runPlan(type, kind, '2026-05-01');
        expect(plan, `${type} ${kind}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'MN');
          }).not.toThrow();
        }
      }
      expect(rules.runPlan(type, 'nonpartisan', '2026-05-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-05-01')).toBeNull();
    }
    expect(rules.runPlan('us-house', 'party_primary', '2026-05-01')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const plan = rules.runPlan('state-house', 'party_primary', '2026-05-19');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Minn. Stat. 204B.06, subd. 2',
    );
    expect(plan?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'Minn. Stat. 204B.09, subd. 1(b); Minn. Stat. § 204B.06, subd. 1(b)',
    );
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'MN');
    }
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('state-house', 'independent', '2026-05-19');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Minn. Stat. 204B.08, subd. 1',
    );
    expect(plan?.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      'Minn. Stat. 10A.105, subd. 1',
    );
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'MN');
    }
  });

  it('no computed date in a fixture', () => {
    // D-380: every fixture date is a published one; no 2027 window and no year after 2026.
    for (const fixture of MN_STATEWIDE_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text).not.toMatch(/2027-07-(1[3-9]|2[0-7])/);
      expect(text).not.toMatch(/20(2[789]|[3-9]\d)-\d\d-\d\d/);
    }
  });
});
