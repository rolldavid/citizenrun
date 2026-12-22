// West Virginia's statewide family part, run alone with the state's holidays. Every expected date
// is worked by hand from the calendars and guides the fixtures quote and the sections the part
// cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WV_STATEWIDE_FIXTURES } from '../../__fixtures__/wv/statewide/index.ts';
import {
  AUDITOR,
  DELEGATE,
  GOVERNOR,
  SENATOR,
  US_SENATOR,
} from '../../__fixtures__/wv/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { wvHolidays } from './holidays.ts';
import {
  WV_GENERAL,
  WV_PARTISAN,
  WV_SENATE,
  WV_STATE_OFFICERS,
  wvStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('WV', wvStatewidePart, wvHolidays);

/** The first day of the certificate of announcement is the second Monday in January (8 to 14). */
const PRIMARY_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['opensOn'],
  reason:
    'The filing period opened on Monday 10 January 2022 and Monday 8 January 2024 and opens on the second Monday in January (8 to 14 January) from 2025 (W. Va. Code § 3-5-7(c)). Of the holidays of § 2-2-1 only New Year’s Day (1 January, or Monday 2 January) and Martin Luther King’s Birthday (the third Monday, 15 to 21 January) fall in January, so no holiday or weekend can meet the opening day. The period closes on a Saturday by the statute itself, with the Secretary of State’s office open that day until 11:59 p.m., so its close is not a rolled date.',
};

/** The no-party deadline, 1 August 2026, a Saturday, published as Monday 3 August 2026. */
const NO_PARTY_ROLLED: RuleDeclaration['rolled'] = {
  caseId: 'wv-2026-house-independent',
  field: 'closesOn',
  unrolled: '2026-08-01',
  direction: 'next_business_day',
};

/** The write-in deadline is 49 days before a general on a Tuesday: a Tuesday, 14 to 20 September. */
const WRITE_IN_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'The write-in certificate is due on the 49th day before the general election (W. Va. Code § 3-6-4a(c)(1)), seven weeks before a Tuesday from 2 to 8 November, so always a Tuesday from 14 to 20 September. The only holiday of § 2-2-1 in September is Labor Day, the first Monday, so none can fall on that Tuesday.',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wv.wv_partisan.party_primary',
    trackSet: WV_PARTISAN,
    track: 'party_primary',
    rolled: PRIMARY_NEVER,
  },
  {
    id: 'wv.wv_partisan.independent',
    trackSet: WV_PARTISAN,
    track: 'independent',
    rolled: NO_PARTY_ROLLED,
  },
  {
    id: 'wv.wv_partisan.write_in',
    trackSet: WV_PARTISAN,
    track: 'write_in',
    rolled: WRITE_IN_NEVER,
  },
];

const OFFICIAL_HOSTS = [
  'sos.wv.gov',
  'code.wvlegislature.gov',
  'wvlegislature.gov',
  'monongaliacountyclerk.com',
  'putnamcountywv.gov',
  'monroecountywv.gov',
];

runStateRulesSuite({
  state: 'WV',
  rules,
  fixtures: WV_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: OFFICIAL_HOSTS,
  partisanOfficeTypes: [
    'governor',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'statewide-executive-other',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
  ],
  partyPrimaryExempt: false,
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'WV',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: WV_GENERAL,
    trackSet: WV_PARTISAN,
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

const HOUSE = office(DELEGATE);
const PRIMARY_2026: ContestRef = { date: '2026-05-12', kind: 'primary', party: 'republican' };

describe('WV statewide part', () => {
  it('the 2026 certificate of announcement window', async () => {
    await eachZone(() => {
      const [only, ...rest] = rules.filingTracks({ office: HOUSE, contest: PRIMARY_2026 });
      expect(rest).toEqual([]);
      expect([
        only?.track,
        only?.opensOn?.value,
        only?.closesOn.value,
        only?.closesTime?.value,
        only?.withdrawalDeadline?.value,
        only?.whereToFile?.value,
      ]).toEqual([
        'party_primary',
        '2026-01-12',
        '2026-01-31',
        '23:59',
        '2026-02-17',
        'Secretary of State',
      ]);
    });
  });

  it('the rule from 2025 gives the next years', async () => {
    await eachZone(() => {
      // 2028: 1 January is a Saturday, so the Mondays are 3 and 10 January; the last Saturday is
      // 29 January; the third Tuesday after it is 15 February. 1 May 2028 is a Monday, so the
      // second Tuesday is 9 May; the general is 7 November.
      expect(dates(HOUSE, 2028)).toEqual([
        '2028-05-09 primary democratic',
        '2028-05-09 primary republican',
        '2028-11-07 general null',
      ]);
      const [primary] = rules.filingTracks({
        office: HOUSE,
        contest: { date: '2028-05-09', kind: 'primary', party: 'democratic' },
      });
      expect([
        primary?.opensOn?.value,
        primary?.closesOn.value,
        primary?.withdrawalDeadline?.value,
      ]).toEqual(['2028-01-10', '2028-01-29', '2028-02-15']);
      // 1 August 2028 is a Tuesday; 49 days before 7 November is 19 September.
      const general = rules.filingTracks({
        office: HOUSE,
        contest: { date: '2028-11-07', kind: 'general', party: null },
      });
      expect(general.map((t) => [t.track, t.closesOn.value])).toEqual([
        ['independent', '2028-08-01'],
        ['write_in', '2028-09-19'],
      ]);
      const writeIn = general.find((t) => t.track === 'write_in');
      expect(writeIn?.whereToFile?.value).toBe('Secretary of State');
      expect(writeIn?.whereToFile?.citation.citation).toContain('3-5-7(b)(1)');
      expect(writeIn?.whereToFile?.citation.citation).toContain('3-6-4a(b)');
      expect(writeIn?.closesTime).toBeNull();
      expect(writeIn?.opensOn).toBeNull();
      expect(dates(HOUSE, 2027)).toEqual([]);
      expect(() => rules.contests({ office: HOUSE, year: 2019 })).toThrow(RangeError);
    });
  });

  it('the no-party deadline moves off a weekend', async () => {
    await eachZone(() => {
      // 1 August 2032 is a Sunday: Monday 2 August 2032 (W. Va. Code § 2-2-2(a)).
      const [independent] = rules.filingTracks({
        office: HOUSE,
        contest: { date: '2032-11-02', kind: 'general', party: null },
      });
      expect([independent?.closesOn.value, independent?.closesOn.citation.citation]).toEqual([
        '2032-08-02',
        'W. Va. Code §§ 3-5-24(a), 2-2-2(a)',
      ]);
    });
  });

  it('senate districts elect every even year', async () => {
    await eachZone(() => {
      const senator = office(SENATOR);
      expect(senator.schedule).toBe(WV_SENATE);
      const years = [2024, 2025, 2026, 2027].filter((y) => dates(senator, y).length > 0);
      expect(years).toEqual([2024, 2026]);
      expect(dates(senator, 2024)).toEqual([
        '2024-05-14 primary democratic',
        '2024-05-14 primary republican',
        '2024-11-05 general null',
      ]);
    });
  });

  it('the executive officers are elected every fourth year', async () => {
    await eachZone(() => {
      const governor = office(GOVERNOR);
      expect(governor.schedule).toBe(WV_STATE_OFFICERS);
      expect([2024, 2026, 2028, 2030, 2032].filter((y) => dates(governor, y).length > 0)).toEqual([
        2024, 2028, 2032,
      ]);
      // No source read states the day of the 2020 primary: 2020 gives the general only.
      expect(dates(governor, 2020)).toEqual(['2020-11-03 general null']);
    });
  });

  it('the filing fee is a share of salary', () => {
    const fee = (o: OfficeRef) => rules.filingTracks({ office: o, contest: PRIMARY_2026 })[0]?.fee;
    expect(fee(HOUSE)?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 0.5 });
    expect(fee(HOUSE)?.citation.citation).toBe('W. Va. Code § 3-5-8(a)(3)');
    expect(fee(office(SENATOR))?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    expect(fee(office(US_SENATOR))?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    expect(fee(office(US_SENATOR))?.citation.citation).toBe('W. Va. Code § 3-5-8(a)(1)');
    const [independent, writeIn] = rules.filingTracks({
      office: HOUSE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(independent?.petitionDue?.value).toBe('2026-08-03');
    expect(independent?.withdrawalDeadline?.value).toBe('2026-08-11');
    expect(independent?.withdrawalDeadline?.citation.citation).toBe('W. Va. Code § 3-5-11(b)(2)');
    expect(writeIn?.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
  });

  it('one track of each kind', () => {
    for (const fixture of WV_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        const tracks = rules.filingTracks({ office: office(c.office), contest: c.contest });
        const kinds = tracks.map((t) => t.track);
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
    for (const fixture of WV_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toContain('11:59 p.m.');
          }
        }
      }
    }
  });

  it('holidays carry citations', () => {
    const calendar = wvHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).not.toBe('');
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\//);
    }
    // Worked by hand: 20 June 2026 is a Saturday, kept on Friday 19 June; 4 July 2026 is a
    // Saturday, kept on Friday 3 July; 11 November 2026 is a Wednesday; the primary is 12 May
    // and the general 3 November.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-05-12',
      '2026-05-25',
      '2026-06-19',
      '2026-07-03',
      '2026-09-07',
      '2026-10-12',
      '2026-11-03',
      '2026-11-11',
      '2026-11-26',
      '2026-11-27',
      '2026-12-25',
    ]);
    const election = calendar.holidays.find((h) => h.date === '2026-11-03');
    expect(election?.citation.quote).toContain('Susan B. Anthony Day');
    // No statewide election in an odd year; 1 January 2028 is a Saturday, kept on 31 December 2027.
    const odd = wvHolidays(2027).holidays.map((h) => h.date);
    expect(odd).toContain('2027-12-31');
    expect(odd.filter((d) => d.startsWith('2027-05') || d.startsWith('2027-11-02'))).toEqual([
      '2027-05-31',
    ]);
    expect(wvHolidays(2028).holidays.map((h) => h.date)).not.toContain('2028-01-01');
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(wvStatewidePart.schedules).toEqual([WV_STATE_OFFICERS, WV_GENERAL, WV_SENATE]);
    expect(wvStatewidePart.trackSets).toEqual([WV_PARTISAN]);
    for (const id of [...wvStatewidePart.schedules, ...wvStatewidePart.trackSets]) {
      expect(id).toMatch(/^wv_[a-z0-9_]+$/);
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of wvStatewidePart.runPlanOfficeTypes) {
      const federal = type === 'us-house' || type === 'us-senate';
      for (const track of ['party_primary', 'independent'] as const) {
        if (federal) {
          expect(rules.runPlan(type, track, '2026-03-01')).toBeNull();
          const current = rules.runPlan(type, track, '2026-12-20');
          if (!current) throw Error('Missing federal filing');
          assertRunPlanTemplate(current, 'WV');
          expect(current.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
            'Secretary of State',
          );
          expect(
            current.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation,
          ).toContain(track === 'party_primary' ? '3-5-7(b)(1)' : '3-5-24(b)(1)');
          continue;
        }
        const plan = rules.runPlan(type, track, '2026-03-01');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'WV');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', track === 'independent' ? 'closes_on' : 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          const signatures = plan.steps.find((s) => s.id === 'collect_signatures');
          if (track === 'independent') {
            expect(signatures?.note?.quote).toContain('not later than August 1');
          } else {
            expect(signatures?.note).toBeNull();
          }
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
    }
    expect(rules.runPlan('county-commission', 'party_primary', '2026-03-01')).toBeNull();
    expect(AUDITOR.officeTypeId).toBe('statewide-executive-other');
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's WV row (2028-01-10) is computed from the statute, and no 2028 date
    // is published (D-380).
    expect(JSON.stringify(WV_STATEWIDE_FIXTURES)).not.toMatch(/2028-/);
  });

  it('pension trustees have no contest', () => {
    // The Consolidated Public Retirement Board's members are all appointed (W. Va. Code § 5-10D-1),
    // so the part exports no pension schedule.
    expect(wvStatewidePart.schedules.some((id) => id.includes('pension'))).toBe(false);
  });
});
