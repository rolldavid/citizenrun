// Maryland's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the State Board of Elections' calendars the fixtures quote and the sections
// the part cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MD_STATEWIDE_FIXTURES } from '../../__fixtures__/md/statewide/index.ts';
import {
  COMPTROLLER,
  DELEGATE,
  GOVERNOR,
  SENATOR,
  US_REPRESENTATIVE,
  US_SENATOR,
} from '../../__fixtures__/md/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { mdHolidays } from './holidays.ts';
import {
  MD_FEDERAL,
  MD_GUBERNATORIAL,
  MD_PARTISAN,
  MD_PENSION_BOARD,
  MD_PENSION_TRUSTEE,
  mdStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('MD', mdStatewidePart, mdHolidays);

/** The certificate of candidacy closes on a Tuesday in late February or a Friday in January. */
const PRIMARY_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'The certificate of candidacy closes at 9 p.m. on the last Tuesday in February (22 to 29 February) in a gubernatorial year, and on the 95th day before the primary in any other year (Election Law § 5-303(a)): a Friday from 17 to 23 January before a primary on the fourth Tuesday in April. The one-time deadlines of 2022 (Friday 15 April, the court order) and 2024 (Friday 9 February, 95 days before the primary Chapter 152 of 2023 set) are published. Of the calendar’s holidays only Washington’s birthday (a Monday) falls in late February, and New Year’s Day (1 January, or Monday 2 January) and Dr. Martin Luther King, Jr.’s birthday (a Monday, 15 to 21 January) in January, so none can meet the deadline.',
};

/** The petition and its certificate are due on the first Monday in August. */
const PETITION_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn', 'petitionDue'],
  reason:
    'The certificate of candidacy and the petition of a candidate of no party are due at 5 p.m. on the first Monday in August (Election Law § 5-703(d)(1) and (f)(1)), 1 to 7 August; no holiday of the calendar falls in August.',
};

/** The write-in certificate is due on a Thursday in mid-October. */
const WRITE_IN_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'The write-in certificate is due at 5 p.m. on the 7th day before early voting starts (Election Law § 5-303(c)(2)), and early voting starts on the second Thursday before the general (§ 10-301.1(c)(1)): a Thursday from 14 to 20 October. 2020’s Monday 19 October is the published one-time date. Columbus Day is the second Monday in October (8 to 14 October) and no other holiday of the calendar falls in October.',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'md.md_partisan.party_primary',
    trackSet: MD_PARTISAN,
    track: 'party_primary',
    rolled: PRIMARY_NEVER,
  },
  {
    id: 'md.md_partisan.independent',
    trackSet: MD_PARTISAN,
    track: 'independent',
    rolled: PETITION_NEVER,
  },
  {
    id: 'md.md_partisan.write_in',
    trackSet: MD_PARTISAN,
    track: 'write_in',
    rolled: WRITE_IN_NEVER,
  },
];

runStateRulesSuite({
  state: 'MD',
  rules,
  fixtures: MD_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['elections.maryland.gov', 'mgaleg.maryland.gov'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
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
    state: 'MD',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: MD_FEDERAL,
    trackSet: MD_PARTISAN,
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

const GOVERNOR_REF = office(GOVERNOR);
const HOUSE_REF = office(US_REPRESENTATIVE);
const PRIMARY_2026: ContestRef = { date: '2026-06-23', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('MD statewide part', () => {
  it('the 2026 primary certificate deadline', async () => {
    await eachZone(() => {
      const [only, ...rest] = rules.filingTracks({ office: GOVERNOR_REF, contest: PRIMARY_2026 });
      expect(rest).toEqual([]);
      expect([
        only?.track,
        only?.closesOn.value,
        only?.closesTime?.value,
        only?.withdrawalDeadline?.value,
        only?.whereToFile?.value,
      ]).toEqual([
        'party_primary',
        '2026-02-24',
        '21:00',
        '2026-03-06',
        'State Board of Elections',
      ]);
      expect(only?.closesTime?.citation.quote).toContain('9 p.m.');
    });
  });

  it('presidential and gubernatorial primaries differ', async () => {
    await eachZone(() => {
      expect(dates(HOUSE_REF, 2024)).toEqual([
        '2024-05-14 primary democratic',
        '2024-05-14 primary republican',
        '2024-11-05 general null',
      ]);
      expect(dates(GOVERNOR_REF, 2026)).toEqual([
        '2026-06-23 primary democratic',
        '2026-06-23 primary republican',
        '2026-11-03 general null',
      ]);
      // State officers are elected in 1926 and every fourth year only.
      expect(dates(GOVERNOR_REF, 2024)).toEqual([]);
      expect(dates(GOVERNOR_REF, 2025)).toEqual([]);
      expect(dates(HOUSE_REF, 2025)).toEqual([]);
    });
  });

  it('one-time dates come from their versions', () => {
    const primaryCitation = (o: OfficeRef, year: number) =>
      rules.contests({ office: o, year }).find((c) => c.kind === 'primary')?.dateCitation;
    const y2022 = primaryCitation(GOVERNOR_REF, 2022);
    expect(dates(GOVERNOR_REF, 2022)[0]).toBe('2022-07-19 primary democratic');
    expect(y2022?.citation).toContain('Court of Appeals');
    const y2020 = primaryCitation(HOUSE_REF, 2020);
    expect(dates(HOUSE_REF, 2020)[0]).toBe('2020-06-02 primary democratic');
    expect(y2020?.citation).toContain('Proclamation');
    expect(primaryCitation(HOUSE_REF, 2024)?.citation).toBe('Chapter 152 of the Acts of 2023, § 2');
    // 2026: the general rule's date, equal to the 2026 calendar's 23 June.
    expect(primaryCitation(GOVERNOR_REF, 2026)?.citation).toBe(
      'Md. Code, Election Law § 8-201(a)(2)(i)',
    );
    // 2028: the fourth Tuesday in April (1 April 2028 is a Saturday: Tuesdays 4, 11, 18, 25).
    expect(dates(HOUSE_REF, 2028)[0]).toBe('2028-04-25 primary democratic');
    expect(primaryCitation(HOUSE_REF, 2028)?.citation).toBe(
      'Md. Code, Election Law § 8-201(a)(2)(ii)',
    );
  });

  it('the certificate deadline follows the primary it was computed from', () => {
    const closes = (year: number, date: string) =>
      rules.filingTracks({ office: HOUSE_REF, contest: { date, kind: 'primary', party: null } })[0];
    // 2020: 95 days before the scheduled 28 April, not the postponed 2 June.
    expect(closes(2020, '2020-06-02')?.closesOn.value).toBe('2020-01-24');
    // 2028: 95 days before 25 April 2028 is Friday 21 January; ten days later is Monday 31 January.
    const y2028 = closes(2028, '2028-04-25');
    expect([y2028?.closesOn.value, y2028?.withdrawalDeadline?.value]).toEqual([
      '2028-01-21',
      '2028-01-31',
    ]);
    // 2022's withdrawal deadline moved with the court's orders more than once: none is given.
    expect(closes(2022, '2022-07-19')?.withdrawalDeadline).toBeNull();
  });

  it('withdrawal moves off a holiday', () => {
    // Ten days after 9 February 2024 is Monday 19 February, Washington's birthday: Tuesday 20.
    const [primary] = rules.filingTracks({
      office: HOUSE_REF,
      contest: { date: '2024-05-14', kind: 'primary', party: 'republican' },
    });
    expect(primary?.withdrawalDeadline?.value).toBe('2024-02-20');
    expect(primary?.withdrawalDeadline?.citation.citation).toBe(
      'Md. Code, Election Law §§ 5-502(a), 1-301(b)',
    );
  });

  it('independents file by petition', async () => {
    await eachZone(() => {
      const [independent, writeIn] = rules.filingTracks({
        office: GOVERNOR_REF,
        contest: GENERAL_2026,
      });
      expect([
        independent?.track,
        independent?.closesOn.value,
        independent?.closesTime?.value,
        independent?.petitionDue?.value,
        independent?.petitionDue?.citation.citation,
      ]).toEqual([
        'independent',
        '2026-08-03',
        '17:00',
        '2026-08-03',
        'Md. Code, Election Law § 5-703(f)(1)',
      ]);
      // "the lesser of 10,000 registered voters or 1%": the stated number.
      expect(independent?.signatures?.value).toEqual({ kind: 'fixed', count: 10_000 });
      expect(independent?.signatures?.citation.quote).toContain('lesser of 10,000');
      expect([writeIn?.track, writeIn?.closesOn.value, writeIn?.closesTime?.value]).toEqual([
        'write_in',
        '2026-10-15',
        '17:00',
      ]);
    });
  });

  it('the filing fees of § 5-401', () => {
    const fee = (o: OfficeRef) => rules.filingTracks({ office: o, contest: PRIMARY_2026 })[0]?.fee;
    expect(fee(GOVERNOR_REF)?.value).toEqual({ kind: 'fixed', cents: 29_000 });
    expect(fee(office(COMPTROLLER))?.value).toEqual({ kind: 'fixed', cents: 29_000 });
    expect(fee(office(US_SENATOR))?.value).toEqual({ kind: 'fixed', cents: 29_000 });
    expect(fee(HOUSE_REF)?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(fee(office(SENATOR))?.value).toEqual({ kind: 'fixed', cents: 5_000 });
    expect(fee(office(DELEGATE))?.value).toEqual({ kind: 'fixed', cents: 5_000 });
    const [, writeIn] = rules.filingTracks({ office: GOVERNOR_REF, contest: GENERAL_2026 });
    expect(writeIn?.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn?.whereToFile?.value).toBe('State Board of Elections');
    expect(writeIn?.whereToFile?.citation.citation).toBe('Md. Code, Election Law § 5-302(b)');
  });

  it('pension trustees have no contest', () => {
    const trustee = office({
      officeTypeId: 'pension-board',
      partisan: null,
      schedule: MD_PENSION_BOARD,
      trackSet: MD_PENSION_TRUSTEE,
    });
    expect([2024, 2026, 2027].flatMap((year) => dates(trustee, year))).toEqual([]);
    expect(rules.filingTracks({ office: trustee, contest: GENERAL_2026 })).toEqual([]);
    expect(rules.runPlan('pension-board', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('one track of each kind', () => {
    for (const fixture of MD_STATEWIDE_FIXTURES) {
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
    for (const fixture of MD_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toMatch(/9 p\.m\.|9 pm|5 p\.m\.|5 pm/);
          }
        }
      }
    }
  });

  it('holidays carry citations', () => {
    const calendar = mdHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).not.toBe('');
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\//);
    }
    // Worked by hand: 4 July 2026 is a Saturday and keeps its date (only a Sunday moves); 19 June
    // is a Friday; the general is 3 November.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-05-25',
      '2026-06-19',
      '2026-07-04',
      '2026-09-07',
      '2026-10-12',
      '2026-11-03',
      '2026-11-11',
      '2026-11-26',
      '2026-11-27',
      '2026-12-25',
    ]);
    // 4 July 2027 is a Sunday: Monday 5 July. No statewide general in an odd year.
    const odd = mdHolidays(2027).holidays.map((h) => h.date);
    expect(odd).toContain('2027-07-05');
    expect(odd).not.toContain('2027-07-04');
    expect(odd).not.toContain('2027-11-02');
    // Juneteenth is a holiday from 2022; § 1-111's Lincoln's birthday, Maryland Day, Good Friday
    // and Defenders' Day are not in the calendar.
    expect(mdHolidays(2021).holidays.map((h) => h.date)).not.toContain('2021-06-19');
    expect(mdHolidays(2024).holidays.map((h) => h.date)).not.toContain('2024-03-25');
    expect(mdHolidays(2026).holidays.map((h) => h.date)).not.toContain('2026-02-12');
    expect(() => mdHolidays(2014)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(mdStatewidePart.schedules).toEqual([MD_GUBERNATORIAL, MD_FEDERAL, MD_PENSION_BOARD]);
    expect(mdStatewidePart.trackSets).toEqual([MD_PARTISAN, MD_PENSION_TRUSTEE]);
    for (const id of [...mdStatewidePart.schedules, ...mdStatewidePart.trackSets]) {
      expect(id).toMatch(/^md_[a-z0-9_]+$/);
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of mdStatewidePart.runPlanOfficeTypes) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, track, '2026-03-01');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'MD');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['register_committee', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          const committee = plan.steps.find((s) => s.id === 'register_committee');
          expect(committee?.note?.ruleCitation).toBe('Md. Code, Election Law § 13-202(c)');
          const declaration = plan.steps.find((s) => s.id === 'prepare_declaration');
          if (track === 'independent') {
            expect(declaration?.note?.quote).toContain('not later than the first Monday in July');
          } else {
            expect(declaration?.note?.ruleCitation).toBe('Md. Code, Election Law § 5-301(c)');
          }
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2017-12-31')).toBeNull();
    }
    expect(rules.runPlan('county-commission', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // No 2028 date is published (D-380).
    expect(JSON.stringify(MD_STATEWIDE_FIXTURES)).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: GOVERNOR_REF, year: 2017 })).toThrow(RangeError);
    expect(() =>
      rules.filingTracks({
        office: GOVERNOR_REF,
        contest: { date: '2101-06-28', kind: 'primary', party: 'democratic' },
      }),
    ).toThrow(RangeError);
  });
});
