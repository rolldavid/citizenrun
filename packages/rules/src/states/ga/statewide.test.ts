// Georgia's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the Secretary of State's calendars the fixtures quote and the sections the
// part cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { GA_STATEWIDE_FIXTURES } from '../../__fixtures__/ga/statewide/index.ts';
import {
  GOVERNOR,
  PSC_3,
  REPRESENTATIVE,
  SENATOR,
  US_REPRESENTATIVE,
  US_SENATOR,
} from '../../__fixtures__/ga/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { gaHolidays } from './holidays.ts';
import {
  GA_BIENNIAL,
  GA_GUBERNATORIAL,
  GA_PARTISAN,
  GA_PSC,
  gaStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('GA', gaStatewidePart, gaHolidays);

/** Qualifying runs from the Monday to the Friday of the eleventh week before the primary. */
const PRIMARY_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['opensOn', 'closesOn'],
  reason:
    'Party candidates qualify from 9:00 A.M. on the Monday of the eleventh week before the primary to 12:00 Noon on the Friday after it, "notwithstanding the fact that any such days may be legal holidays" (§ 21-2-153(c)(1)(A)). The primary is the Tuesday of the twenty-fourth week before the November election (§ 21-2-150), which falls on 2 to 8 November, so the primary falls on 18 to 24 May, qualifying opens on a Monday from 1 to 7 March and closes on a Friday from 5 to 11 March. No Georgia holiday falls in March.',
};

/** The notice of candidacy runs in the thirty-fifth week; the petition is due the second Tuesday in July. */
const INDEPENDENT_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['opensOn', 'closesOn', 'petitionDue'],
  reason:
    'An independent candidate files a notice of candidacy from 9:00 A.M. on the Monday of the thirty-fifth week before the election to 12:00 Noon on the Friday after it, notwithstanding legal holidays (§ 21-2-132(d)(2)): with the election on 2 to 8 November, a Monday from 1 to 7 March and a Friday from 5 to 11 March. The nomination petition is due by 12:00 Noon on the second Tuesday in July (§ 21-2-132(e)), 8 to 14 July. No Georgia holiday falls in March, and Independence Day is observed on 3, 4 or 5 July.',
};

/** The write-in notice is due on the Tuesday after the first Monday in September. */
const WRITE_IN_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'A write-in candidate files and publishes notice no later than the Tuesday after the first Monday in September (§ 21-2-133(a)), a Tuesday from 2 to 8 September. Labor Day is that Monday and no other Georgia holiday falls in September.',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_partisan.party_primary',
    trackSet: GA_PARTISAN,
    track: 'party_primary',
    rolled: PRIMARY_NEVER,
  },
  {
    id: 'ga.ga_partisan.independent',
    trackSet: GA_PARTISAN,
    track: 'independent',
    rolled: INDEPENDENT_NEVER,
  },
  {
    id: 'ga.ga_partisan.write_in',
    trackSet: GA_PARTISAN,
    track: 'write_in',
    rolled: WRITE_IN_NEVER,
  },
];

runStateRulesSuite({
  state: 'GA',
  rules,
  fixtures: GA_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['fayettecountyga.gov', 'decaturcountyga.gov', 'www.legis.ga.gov'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'insurance-commissioner',
    'labor-commissioner',
    'utility-commission',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
  ],
  partyPrimaryExempt: false,
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'GA',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: GA_BIENNIAL,
    trackSet: GA_PARTISAN,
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

/** An even year's contests as the calendars list them: primaries, primary runoffs, general, runoff. */
const year = (primary: string, runoff: string, general: string, generalRunoff: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${runoff} primary_runoff democratic`,
  `${runoff} primary_runoff republican`,
  `${general} general null`,
  `${generalRunoff} general_runoff null`,
];

const GOVERNOR_REF = office(GOVERNOR);
const SENATOR_REF = office(SENATOR);
const PRIMARY_2026: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const seat = (n: number) =>
  office({
    templateKey: `public-service-commission-district-${String(n)}`,
    officeTypeId: 'utility-commission',
    schedule: GA_PSC,
    termYears: 6,
  });

describe('GA statewide part', () => {
  it('the 2026 qualifying week for a state office', async () => {
    await eachZone(() => {
      const [only, ...rest] = rules.filingTracks({ office: SENATOR_REF, contest: PRIMARY_2026 });
      expect(rest).toEqual([]);
      // The 2026 calendar: "March 2, 2026 – 9AM through March 6, 2026 – 12PM".
      expect([
        only?.track,
        only?.opensOn?.value,
        only?.closesOn.value,
        only?.closesTime?.value,
      ]).toEqual(['party_primary', '2026-03-02', '2026-03-06', '12:00']);
      expect(only?.closesTime?.citation.quote).toContain('12:00 Noon');
    });
  });

  it('partisan candidates qualify with the party at the capitol', () => {
    const [primary] = rules.filingTracks({ office: GOVERNOR_REF, contest: PRIMARY_2026 });
    expect(primary?.whereToFile?.value).toBe('The state capitol');
    expect(primary?.whereToFile?.citation.citation).toBe('O.C.G.A. § 21-2-153(c)(1)(A)');
    expect(primary?.whereToFile?.citation.quote).toContain(
      'shall be conducted in the state capitol',
    );
  });

  it('the qualifying fee is a share of the salary', () => {
    const fee = (o: OfficeRef) => rules.filingTracks({ office: o, contest: PRIMARY_2026 })[0];
    const governor = fee(GOVERNOR_REF);
    expect(governor?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 3 });
    expect(governor?.fee?.citation.citation).toBe('O.C.G.A. § 21-2-131(a)(2)');
    // A pauper's affidavit with a petition of one-fourth of 1 percent statewide, 1 percent otherwise.
    expect(governor?.alternatives).toEqual([
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: expect.objectContaining({
          value: { kind: 'percent_of_registered', percent: 0.25 },
        }) as unknown,
      },
    ]);
    // Members of the General Assembly pay $400.
    expect(fee(SENATOR_REF)?.fee?.value).toEqual({ kind: 'fixed', cents: 40_000 });
    expect(fee(office(REPRESENTATIVE))?.fee?.value).toEqual({ kind: 'fixed', cents: 40_000 });
    expect(fee(SENATOR_REF)?.alternatives[0]?.signatures.value).toEqual({
      kind: 'percent_of_registered',
      percent: 1,
    });
    expect(fee(office(US_REPRESENTATIVE))?.fee?.value).toEqual({
      kind: 'percent_of_annual_pay',
      percent: 3,
    });
  });

  it('independents file a notice in March and a petition in July', async () => {
    await eachZone(() => {
      const [independent, writeIn] = rules.filingTracks({
        office: GOVERNOR_REF,
        contest: GENERAL_2026,
      });
      expect([
        independent?.track,
        independent?.opensOn?.value,
        independent?.closesOn.value,
        independent?.closesTime?.value,
        independent?.petitionOpens?.value,
        independent?.petitionDue?.value,
        independent?.whereToFile?.value,
      ]).toEqual([
        'independent',
        '2026-03-02',
        '2026-03-06',
        '12:00',
        '2026-06-22',
        '2026-07-14',
        'Secretary of State',
      ]);
      expect(independent?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 1 });
      const senator = rules.filingTracks({ office: SENATOR_REF, contest: GENERAL_2026 })[0];
      expect(senator?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 5 });
      // No requirement is given for a U.S. Representative (the family record says why).
      const house = rules.filingTracks({
        office: office(US_REPRESENTATIVE),
        contest: GENERAL_2026,
      })[0];
      expect(house?.signatures).toBeNull();
      expect([
        writeIn?.track,
        writeIn?.opensOn?.value,
        writeIn?.closesOn.value,
        writeIn?.closesTime,
      ]).toEqual(['write_in', '2026-01-01', '2026-09-08', null]);
    });
  });

  it('the executive officers are elected every fourth year', async () => {
    await eachZone(() => {
      expect(dates(GOVERNOR_REF, 2026)).toEqual(
        year('2026-05-19', '2026-06-16', '2026-11-03', '2026-12-01'),
      );
      expect(dates(GOVERNOR_REF, 2022)).toEqual(
        year('2022-05-24', '2022-06-21', '2022-11-08', '2022-12-06'),
      );
      expect(dates(GOVERNOR_REF, 2024)).toEqual([]);
      expect(dates(GOVERNOR_REF, 2028)).toEqual([]);
      expect(dates(SENATOR_REF, 2024)).toEqual(
        year('2024-05-21', '2024-06-18', '2024-11-05', '2024-12-03'),
      );
      expect(dates(SENATOR_REF, 2025)).toEqual([]);
      expect(dates(office(US_SENATOR), 2028)).toEqual(
        year('2028-05-23', '2028-06-20', '2028-11-07', '2028-12-05'),
      );
    });
  });

  it('a runoff follows its contest', () => {
    const contests = rules.contests({ office: GOVERNOR_REF, year: 2026 });
    const runoffs = contests.filter((c) => c.kind.endsWith('_runoff'));
    // Twenty-eight days after 19 May and after 3 November 2026 (the 2026 calendar's runoff dates).
    expect(runoffs.map((c) => [c.date, c.kind, c.party, c.dateCitation.citation])).toEqual([
      ['2026-06-16', 'primary_runoff', 'democratic', 'O.C.G.A. § 21-2-501(a)(1)'],
      ['2026-06-16', 'primary_runoff', 'republican', 'O.C.G.A. § 21-2-501(a)(1)'],
      ['2026-12-01', 'general_runoff', null, 'O.C.G.A. § 21-2-501(a)(1)'],
    ]);
    const y2024 = rules.contests({ office: SENATOR_REF, year: 2024 });
    expect(y2024.filter((c) => c.kind.endsWith('_runoff')).map((c) => c.date)).toEqual([
      '2024-06-18',
      '2024-06-18',
      '2024-12-03',
    ]);
  });

  it('a runoff takes no filing', () => {
    for (const c of rules.contests({ office: GOVERNOR_REF, year: 2026 })) {
      if (c.kind.endsWith('_runoff')) {
        expect(rules.filingTracks({ office: GOVERNOR_REF, contest: c }), c.date).toEqual([]);
      }
    }
  });

  it('the commission seats follow the act', () => {
    const special2025 = [
      '2025-06-17 primary democratic',
      '2025-06-17 primary republican',
      '2025-07-15 primary_runoff democratic',
      '2025-07-15 primary_runoff republican',
      '2025-11-04 special null',
      '2025-12-02 general_runoff null',
    ];
    const y2026 = year('2026-05-19', '2026-06-16', '2026-11-03', '2026-12-01');
    const y2028 = year('2028-05-23', '2028-06-20', '2028-11-07', '2028-12-05');
    const y2030 = year('2030-05-21', '2030-06-18', '2030-11-05', '2030-12-03');
    const byYear = (n: number) =>
      Object.fromEntries(
        [2024, 2025, 2026, 2027, 2028, 2029, 2030]
          .map((y) => [y, dates(seat(n), y)] as const)
          .filter(([, list]) => list.length > 0),
      );
    expect(byYear(1)).toEqual({ 2028: y2028 });
    expect(byYear(2)).toEqual({ 2025: special2025, 2030: y2030 });
    expect(byYear(3)).toEqual({ 2025: special2025, 2026: y2026 });
    expect(byYear(4)).toEqual({ 2028: y2028 });
    expect(byYear(5)).toEqual({ 2026: y2026 });
    // Then every sixth year (§ 46-2-1(d)(2)).
    expect(dates(seat(3), 2032)).toHaveLength(6);
    expect(dates(seat(1), 2034)).toHaveLength(6);
    expect(dates(seat(1), 2032)).toEqual([]);
    // A key the act does not name has no contest.
    expect(dates(office({ schedule: GA_PSC, templateKey: 'x' }), 2026)).toEqual([]);
    // The 2025 specials name the week of qualifying but not its days: no track.
    expect(
      rules.filingTracks({
        office: seat(2),
        contest: { date: '2025-06-17', kind: 'primary', party: 'democratic' },
      }),
    ).toEqual([]);
  });

  it('the state certifies by the seventeenth day', () => {
    const certify = (c: ContestRef) =>
      rules.certificationDate({ office: GOVERNOR_REF, contest: c })?.value;
    // The 2026 calendar: 5 June, 6 July ("moved to next business day due to state holiday": 3 July
    // is Independence Day observed), 20 November and 18 December.
    expect(certify(PRIMARY_2026)).toBe('2026-06-05');
    expect(certify({ date: '2026-06-16', kind: 'primary_runoff', party: 'democratic' })).toBe(
      '2026-07-06',
    );
    expect(certify(GENERAL_2026)).toBe('2026-11-20');
    expect(certify({ date: '2026-12-01', kind: 'general_runoff', party: null })).toBe('2026-12-18');
  });

  it('one track of each kind', () => {
    for (const fixture of GA_STATEWIDE_FIXTURES) {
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
    for (const fixture of GA_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toContain('12:00 Noon');
          }
        }
      }
    }
  });

  it('holidays carry citations', () => {
    const calendar = gaHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).toBe('O.C.G.A. § 1-4-1(a)(1)');
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/www\.legis\.ga\.gov\//);
    }
    // Worked by hand: 4 July 2026 is a Saturday, observed Friday 3 July; 19 June is a Friday.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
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
    // Juneteenth is a Georgia holiday from 4 April 2022: 2021's (observed 18 June) is not listed;
    // 2022's falls on a Sunday and is observed Monday 20 June.
    const y2021 = gaHolidays(2021).holidays;
    expect(y2021.map((h) => h.date)).not.toContain('2021-06-18');
    expect(y2021.find((h) => h.date === '2021-12-31')?.citation.validTo).toBe('2022-04-03');
    expect(gaHolidays(2022).holidays.map((h) => h.date)).toContain('2022-06-20');
    expect(() => gaHolidays(2019)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(gaStatewidePart.schedules).toEqual([GA_GUBERNATORIAL, GA_BIENNIAL, GA_PSC]);
    expect(gaStatewidePart.trackSets).toEqual([GA_PARTISAN]);
    for (const id of [...gaStatewidePart.schedules, ...gaStatewidePart.trackSets]) {
      expect(id).toMatch(/^ga_[a-z0-9_]+$/);
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of gaStatewidePart.runPlanOfficeTypes) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, track, '2026-03-01');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'GA');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['register_committee', null],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          const committee = plan.steps.find((s) => s.id === 'register_committee');
          expect(committee?.note?.ruleCitation).toBe('O.C.G.A. § 21-5-30(g)');
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    expect(rules.runPlan('county-commission', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // No 2028 calendar is published (D-380).
    expect(JSON.stringify(GA_STATEWIDE_FIXTURES)).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: GOVERNOR_REF, year: 2021 })).toThrow(RangeError);
    expect(() => rules.contests({ office: office(PSC_3), year: 2021 })).toThrow(RangeError);
    expect(() =>
      rules.filingTracks({
        office: GOVERNOR_REF,
        contest: { date: '2101-05-24', kind: 'primary', party: 'democratic' },
      }),
    ).toThrow(RangeError);
  });
});
