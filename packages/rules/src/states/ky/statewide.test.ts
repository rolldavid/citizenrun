// Kentucky's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the calendars the fixtures quote and the sections the part cites, never read
// from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { KY_STATEWIDE_FIXTURES } from '../../__fixtures__/ky/statewide/index.ts';
import {
  AGRICULTURE_COMMISSIONER,
  ATTORNEY_GENERAL,
  AUDITOR,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  NOMINATED_OFFICERS,
  REPRESENTATIVE,
  SECRETARY_OF_STATE,
  SENATOR_EVEN,
  SENATOR_ODD,
  TREASURER,
  US_REPRESENTATIVE,
} from '../../__fixtures__/ky/statewide/offices.ts';
import { TUESDAY } from '../../dates.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { kyHolidays } from './holidays.ts';
import {
  KY_FEDERAL,
  KY_LEGISLATURE,
  KY_PARTISAN,
  KY_PENSION_BOARD,
  KY_PENSION_TRUSTEE,
  KY_STATEWIDE,
  kyStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('KY', kyStatewidePart, kyHolidays);

/**
 * The party filing period runs from the first Wednesday after the first Monday in November (3 to 9
 * November) to the first Friday following the first Monday in January (5 to 11 January): no
 * holiday of KRS 2.110, 2.190 or 18A.190 falls on either, so neither can move. The independent's
 * statement-of-candidacy form is due on 1 April, which was a Saturday in 2023: the 2023 calendar
 * gives Monday 3 April (KRS 118.367(1)). The petition is due on the first Tuesday after the first
 * Monday in June (2 to 8 June); no searched calendar shows it moved, and the first year a holiday
 * meets it on a contest year of these offices is 2031, when it falls on 3 June, Confederate
 * Memorial Day (KRS 2.110(1)), and KRS 446.030(1)(a) carries it to Wednesday 4 June.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ky.ky_partisan.party_primary',
    trackSet: KY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'KRS 118.165(2) fixes the first Wednesday after the first Monday in November and the first Friday following the first Monday in January; no holiday the list names falls on 3 to 9 November or on 5 to 11 January.',
    },
  },
  {
    id: 'ky.ky_partisan.independent.statement',
    trackSet: KY_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'ky-2023-governor-independent',
      field: 'closesOn',
      unrolled: '2023-04-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ky.ky_partisan.independent.petition',
    trackSet: KY_PARTISAN,
    track: 'independent',
    rolled: {
      published: false,
      fields: [{ field: 'petitionDue', weekday: TUESDAY }],
      direction: 'next_business_day',
      searchedYears: [2023, 2024, 2026, 2027],
      rollCase: {
        year: 2031,
        field: 'petitionDue',
        unrolled: '2031-06-03',
        expected: '2031-06-04',
      },
      reason:
        'KRS 118.365(5) fixes the first Tuesday after the first Monday in June, which falls on 3 June (KRS 2.110(1)) when 2 June is a Monday; no published calendar from 2023 to 2027 had that, and 2031 is the first contest year of these offices that does.',
    },
  },
];

runStateRulesSuite({
  state: 'KY',
  rules,
  fixtures: KY_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['elect.ky.gov'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
  ],
  partyPrimaryExempt: false,
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'KY',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: KY_LEGISLATURE,
    trackSet: KY_PARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const HOUSE = office(REPRESENTATIVE);
const dates = (o: OfficeRef, year: number) =>
  rules.contests({ office: o, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);

describe('KY statewide part', () => {
  it('the primary filing window', async () => {
    await eachZone(() => {
      // The 2026 calendar: signatures and filing from Wednesday 5 November 2025; the filing
      // deadline Friday 9 January 2026 at 4:00 PM, a time the quote states.
      const primary: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
      const [party, ...rest] = rules.filingTracks({ office: HOUSE, contest: primary });
      expect(rest).toEqual([]);
      expect([
        party?.track,
        party?.opensOn?.value,
        party?.closesOn.value,
        party?.closesTime?.value,
        party?.whereToFile?.value,
        party?.fee?.value,
      ]).toEqual([
        'party_primary',
        '2025-11-05',
        '2026-01-09',
        '16:00',
        'the Secretary of State',
        { kind: 'fixed', cents: 20_000 },
      ]);
      expect(party?.closesTime?.citation.quote).toContain('4:00 PM');
      // 2028, from KRS 118.165(2): the first Monday in November 2027 is the 1st, so filing opens
      // on Wednesday 3 November 2027; the first Monday in January 2028 is the 3rd, so it closes
      // on Friday 7 January 2028.
      const [party2028] = rules.filingTracks({
        office: HOUSE,
        contest: { date: '2028-05-16', kind: 'primary', party: 'democratic' },
      });
      expect([party2028?.opensOn?.value, party2028?.closesOn.value]).toEqual([
        '2027-11-03',
        '2028-01-07',
      ]);
      expect(party2028?.signatures?.value).toEqual({ kind: 'fixed', count: 2 });
    });
  });

  it('the independent statement and petition', async () => {
    await eachZone(() => {
      const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      const [independent] = rules.filingTracks({ office: HOUSE, contest: general });
      expect([
        independent?.track,
        independent?.closesOn.value,
        independent?.closesTime?.value,
        independent?.petitionOpens?.value,
        independent?.petitionDue?.value,
        independent?.signatures?.value,
      ]).toEqual([
        'independent',
        '2026-04-01',
        '16:00',
        '2025-11-05',
        '2026-06-02',
        { kind: 'fixed', count: 100 },
      ]);
      // A candidate for Congress files no statement: the June petition closes the track; 400
      // petitioners and the $500 fee.
      const [federal] = rules.filingTracks({ office: office(US_REPRESENTATIVE), contest: general });
      expect([federal?.closesOn.value, federal?.signatures?.value, federal?.fee?.value]).toEqual([
        '2026-06-02',
        { kind: 'fixed', count: 400 },
        { kind: 'fixed', cents: 50_000 },
      ]);
      // 2031: 2 June is a Monday, so the petition falls on 3 June, Confederate Memorial Day, and
      // moves to Wednesday 4 June; 1 April 2029 is a Sunday, but 2029 has no contest of these
      // offices, and 1 April 2031 is a Tuesday.
      const [governor2031] = rules.filingTracks({
        office: office(GOVERNOR),
        contest: { date: '2031-11-04', kind: 'general', party: null },
      });
      expect([governor2031?.closesOn.value, governor2031?.petitionDue?.value]).toEqual([
        '2031-04-01',
        '2031-06-04',
      ]);
      // 1 April 2034 is a Saturday: the statement moves to Monday 3 April 2034.
      const [house2034] = rules.filingTracks({
        office: HOUSE,
        contest: { date: '2034-11-07', kind: 'general', party: null },
      });
      expect(house2034?.closesOn.value).toBe('2034-04-03');
    });
  });

  it('statewide offices in odd years', () => {
    const attorneyGeneral = office(ATTORNEY_GENERAL);
    expect(dates(attorneyGeneral, 2027)).toEqual([
      '2027-05-18 primary democratic',
      '2027-05-18 primary republican',
      '2027-11-02 general null',
    ]);
    expect(dates(attorneyGeneral, 2026)).toEqual([]);
    expect(dates(attorneyGeneral, 2031)).toEqual([
      '2031-05-20 primary democratic',
      '2031-05-20 primary republican',
      '2031-11-04 general null',
    ]);
    // The running mate is designated by the Governor's candidate: no primary and no filing.
    const lieutenant = office(LIEUTENANT_GOVERNOR);
    expect(dates(lieutenant, 2027)).toEqual(['2027-11-02 general null']);
    expect(
      rules.filingTracks({
        office: lieutenant,
        contest: { date: '2027-11-02', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('the senate districts alternate and the house is elected every even year', () => {
    const years = (o: OfficeRef) =>
      [2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2032, 2034].filter(
        (y) => dates(o, y).length > 0,
      );
    expect(years(office(SENATOR_EVEN))).toEqual([2026, 2030, 2034]);
    expect(years(office(SENATOR_ODD))).toEqual([2024, 2028, 2032]);
    expect(years(HOUSE)).toEqual([2024, 2026, 2028, 2030, 2032, 2034]);
    expect(years(office(US_REPRESENTATIVE))).toEqual([2024, 2026, 2028, 2030, 2032, 2034]);
    expect(() =>
      rules.contests({ office: office({ ...SENATOR_EVEN, staggerGroup: 'C' }), year: 2026 }),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: HOUSE, year: 2022 })).toThrow(RangeError);
  });

  it('the state board counts by the third Monday', () => {
    // 2024: the primary of 21 May, certified by Monday 10 June; the general of 5 November by
    // Monday 25 November (the 2024 calendar). 2026: 19 May to 8 June, 3 November to 23 November.
    const at = (date: string, kind: 'primary' | 'general') =>
      rules.certificationDate({
        office: HOUSE,
        contest: { date, kind, party: kind === 'primary' ? 'democratic' : null },
      })?.value;
    expect(at('2024-05-21', 'primary')).toBe('2024-06-10');
    expect(at('2024-11-05', 'general')).toBe('2024-11-25');
    expect(at('2026-05-19', 'primary')).toBe('2026-06-08');
    expect(at('2026-11-03', 'general')).toBe('2026-11-23');
  });

  it('pension trustees have no contest', () => {
    const trustee = office({
      templateKey: 'trs-elected-trustees',
      officeTypeId: 'pension-board',
      schedule: KY_PENSION_BOARD,
      trackSet: KY_PENSION_TRUSTEE,
      partisan: false,
    });
    expect(rules.contests({ office: trustee, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: trustee, year: 2027 })).toEqual([]);
    expect(
      rules.filingTracks({
        office: trustee,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
    expect(rules.runPlan('pension-board', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('no closing hour without a source', () => {
    for (const fixture of KY_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const track of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, c.id).toMatch(/4:00 PM|4 p\.m\./);
          }
        }
      }
    }
    // The 2027 calendar states no hour beside the June petition deadline.
    const [governor2027] = rules.filingTracks({
      office: office(GOVERNOR),
      contest: { date: '2027-11-02', kind: 'general', party: null },
    });
    expect(governor2027?.petitionDue?.citation.quote).not.toMatch(/4:00 PM/);
  });

  it('one track of each kind', () => {
    for (const fixture of KY_STATEWIDE_FIXTURES) {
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

  it('holidays carry citations', () => {
    const calendar = kyHolidays(2028);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).not.toBe('');
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\//);
    }
    // Worked by hand for 2028: the thirteen days of KRS 2.110(1), the presidential election day
    // (7 November), Thanksgiving (23 November), 4 July a Tuesday, 11 November a Saturday kept by
    // the state offices on Friday 10 November, and 3 June a Saturday that KRS 2.110 does not move.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2028-01-01',
      '2028-01-17',
      '2028-01-19',
      '2028-01-30',
      '2028-02-12',
      '2028-02-21',
      '2028-05-29',
      '2028-06-03',
      '2028-07-04',
      '2028-09-04',
      '2028-10-09',
      '2028-11-07',
      '2028-11-10',
      '2028-11-11',
      '2028-11-23',
      '2028-12-25',
    ]);
    // 1 January 2028 is a Saturday: the state offices keep it on Friday 31 December 2027.
    expect(kyHolidays(2027).holidays.map((h) => h.date)).toContain('2027-12-31');
    expect(() => kyHolidays(2020)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(kyStatewidePart.schedules).toEqual([
      KY_STATEWIDE,
      KY_LEGISLATURE,
      KY_FEDERAL,
      KY_PENSION_BOARD,
    ]);
    expect(kyStatewidePart.trackSets).toEqual([KY_PARTISAN, KY_PENSION_TRUSTEE]);
    for (const id of [...kyStatewidePart.schedules, ...kyStatewidePart.trackSets]) {
      expect(id).toMatch(/^ky_/);
    }
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    for (const type of kyStatewidePart.runPlanOfficeTypes) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, track, '2026-03-01');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'KY');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
            ['check_eligibility', 'always', null, []],
            ['choose_ballot_line', 'partisan', null, []],
            ['collect_signatures', 'signatures', 'petition_due', ['petition']],
            ['prepare_declaration', 'always', 'closes_on', ['declaration']],
            ['pay_filing_fee', 'fee', 'closes_on', []],
            ['file_paperwork', 'always', 'closes_on', []],
            ['confirm_on_ballot', 'always', null, []],
          ]);
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2022-11-08')).toBeNull();
    }
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('2027 statewide officers resolve primary and independent filing tracks and run-plan form kinds', () => {
    const officers = [
      GOVERNOR,
      ATTORNEY_GENERAL,
      SECRETARY_OF_STATE,
      TREASURER,
      AUDITOR,
      AGRICULTURE_COMMISSIONER,
    ];
    expect(officers).toEqual(NOMINATED_OFFICERS);
    for (const candidate of officers) {
      const ref = office(candidate);
      expect(dates(ref, 2027), candidate.templateKey).toEqual([
        '2027-05-18 primary democratic',
        '2027-05-18 primary republican',
        '2027-11-02 general null',
      ]);
      for (const party of ['democratic', 'republican'] as const) {
        const [track, ...extra] = rules.filingTracks({
          office: ref,
          contest: { date: '2027-05-18', kind: 'primary', party },
        });
        expect(extra).toEqual([]);
        expect(
          [
            track?.track,
            track?.opensOn?.value,
            track?.closesOn.value,
            track?.closesTime?.value,
            track?.fee?.value,
            track?.signatures?.value,
            track?.whereToFile?.value,
          ],
          `${candidate.templateKey} ${party}`,
        ).toEqual([
          'party_primary',
          '2026-11-04',
          '2027-01-08',
          '16:00',
          { kind: 'fixed', cents: 50_000 },
          { kind: 'fixed', count: 2 },
          'the Secretary of State',
        ]);
      }
      const [independent, ...extraIndependent] = rules.filingTracks({
        office: ref,
        contest: { date: '2027-11-02', kind: 'general', party: null },
      });
      expect(extraIndependent).toEqual([]);
      expect(
        [
          independent?.track,
          independent?.opensOn?.value,
          independent?.closesOn.value,
          independent?.closesTime?.value,
          independent?.petitionOpens?.value,
          independent?.petitionDue?.value,
          independent?.fee?.value,
          independent?.signatures?.value,
          independent?.whereToFile?.value,
        ],
        `${candidate.templateKey} independent`,
      ).toEqual([
        'independent',
        '2026-11-04',
        '2027-04-01',
        '16:00',
        '2026-11-04',
        '2027-06-08',
        { kind: 'fixed', cents: 50_000 },
        { kind: 'fixed', count: 5_000 },
        'the Secretary of State',
      ]);

      const primaryPlan = rules.runPlan(candidate.officeTypeId, 'party_primary', '2026-12-27');
      expect(
        primaryPlan?.steps.find((s) => s.id === 'prepare_declaration')?.formKinds,
        `${candidate.templateKey} party_primary declaration`,
      ).toEqual(['declaration']);
      const independentPlan = rules.runPlan(candidate.officeTypeId, 'independent', '2026-12-27');
      expect(
        independentPlan?.steps.find((s) => s.id === 'collect_signatures')?.formKinds,
        `${candidate.templateKey} independent petition`,
      ).toEqual(['petition']);
    }
  });
});
