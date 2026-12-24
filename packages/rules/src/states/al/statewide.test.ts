// Alabama's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the Secretary of State's calendars the fixtures quote and the sections the
// part cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AL_STATEWIDE_FIXTURES } from '../../__fixtures__/al/statewide/index.ts';
import {
  GOVERNOR,
  PSC_PLACE_1,
  PSC_PRESIDENT,
  SENATOR,
  US_REPRESENTATIVE,
} from '../../__fixtures__/al/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { alHolidays } from './holidays.ts';
import {
  AL_BIENNIAL,
  AL_DECLARATION_CITATION,
  AL_PARTISAN,
  AL_PENSION_BOARD,
  AL_PSC,
  AL_QUADRENNIAL,
  alPrimary,
  alStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('AL', alStatewidePart, alHolidays);

/**
 * The declaration of candidacy is due by 5 p.m. on the 116th day before the primary, and no rule
 * moves it: the 2024 calendar dates it Friday 10 November 2023, the day the same calendar lists as
 * Veterans' Day observed.
 */
const DECLARATION_FALLS: RuleDeclaration['rolled'] = {
  fallsWhereItFalls: true,
  fields: ['closesOn'],
  on: { daysBeforeContest: 116 },
  statute: AL_DECLARATION_CITATION,
  reason:
    'A party candidate files a declaration of candidacy with the party chair no later than 5 PM on the 116th day before the primary (§ 17-13-5(a), as the Secretary of State’s calendars state it). The primary is a Tuesday, so the day is always a Friday; in a presidential year (primary on 1 to 7 March) it falls on 6 to 12 November of the year before, where Veterans’ Day can be observed. The 2024 calendar dates it on Friday 10 November 2023 and lists that day as Veterans’ Day observed: the date is not moved.',
};

/** The independent's petition is due on the day of the primary, a Tuesday no state holiday reaches. */
const PETITION_NEVER: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'An independent candidate files the petition no later than 5 PM on the day of the primary (§ 17-9-3(a)(3)). The primary is the first Tuesday in March in a presidential year (1 to 7 March), the fourth Tuesday in May before Act 2025-283 (22 to 28 May) and the Tuesday before Memorial Day after it (19 to 25 May). No state holiday of § 1-3-8 falls on a Tuesday in those weeks: the Monday holidays never do, and the fixed-date ones are 1 January, 19 June, 4 July, 11 November and 25 December with their Friday or Monday observances. Mardi Gras is a holiday only in Mobile and Baldwin Counties.',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'al.al_partisan.party_primary',
    trackSet: AL_PARTISAN,
    track: 'party_primary',
    rolled: DECLARATION_FALLS,
  },
  {
    id: 'al.al_partisan.independent',
    trackSet: AL_PARTISAN,
    track: 'independent',
    rolled: PETITION_NEVER,
  },
];

runStateRulesSuite({
  state: 'AL',
  rules,
  fixtures: AL_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['www.sos.alabama.gov', 'alison.legislature.state.al.us'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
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
    state: 'AL',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: AL_QUADRENNIAL,
    trackSet: AL_PARTISAN,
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

/** An even year's contests as the calendars list them: primaries, primary runoffs, general. */
const year = (primary: string, runoff: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${runoff} primary_runoff democratic`,
  `${runoff} primary_runoff republican`,
  `${general} general null`,
];

const GOVERNOR_REF = office(GOVERNOR);
const SENATOR_REF = office(SENATOR);
const US_HOUSE_REF = office(US_REPRESENTATIVE);
const PRIMARY_2026: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('AL statewide part', () => {
  it('the presidential-year primary date', async () => {
    await eachZone(() => {
      // The 2024 calendar: 5 March (first Tuesday in March); the 2026 calendar: 19 May (the
      // Tuesday before Memorial Day, 25 May); the 2022 calendar: 24 May (fourth Tuesday in May).
      expect(dates(US_HOUSE_REF, 2024)).toEqual(year('2024-03-05', '2024-04-16', '2024-11-05'));
      expect(dates(US_HOUSE_REF, 2026)).toEqual(year('2026-05-19', '2026-06-16', '2026-11-03'));
      expect(dates(US_HOUSE_REF, 2022)).toEqual(year('2022-05-24', '2022-06-21', '2022-11-08'));
      expect(alPrimary(2024).citation.citation).toBe('Ala. Code § 17-13-3(b)');
      expect(alPrimary(2026).citation.citation).toContain('Act 2025-283');
      expect(alPrimary(2022).citation.validTo).toBe('2025-05-05');
      // Worked by hand: Memorial Day 2030 is 27 May, so the primary is 21 May; 2028 is 7 March.
      expect(alPrimary(2030).value).toBe('2030-05-21');
      expect(alPrimary(2028).value).toBe('2028-03-07');
    });
  });

  it('a runoff follows the primary', () => {
    const runoffs = rules
      .contests({ office: GOVERNOR_REF, year: 2026 })
      .filter((c) => c.kind === 'primary_runoff');
    // The fourth Tuesday after 19 May 2026 (§ 17-13-3(a)).
    expect(runoffs.map((c) => [c.date, c.party, c.dateCitation.citation])).toEqual([
      ['2026-06-16', 'democratic', 'Ala. Code § 17-13-3(a)'],
      ['2026-06-16', 'republican', 'Ala. Code § 17-13-3(a)'],
    ]);
    // 2024: the third Tuesday in April under Act 2023-501, not the fourth Tuesday after 5 March.
    const y2024 = rules.contests({ office: US_HOUSE_REF, year: 2024 });
    const runoff2024 = y2024.find((c) => c.kind === 'primary_runoff');
    expect(runoff2024?.date).toBe('2024-04-16');
    expect(runoff2024?.dateCitation.citation).toBe('Act 2023-501, § 1(b)');
    // 2028 has no such act: 7 March plus 28 days.
    const runoff2028 = rules
      .contests({ office: US_HOUSE_REF, year: 2028 })
      .find((c) => c.kind === 'primary_runoff');
    expect(runoff2028?.date).toBe('2028-04-04');
  });

  it('a runoff takes no filing', () => {
    for (const c of rules.contests({ office: GOVERNOR_REF, year: 2026 })) {
      if (c.kind === 'primary_runoff') {
        expect(rules.filingTracks({ office: GOVERNOR_REF, contest: c }), c.date).toEqual([]);
      }
    }
  });

  it('the executive officers and the Legislature are elected every fourth year', () => {
    expect(dates(GOVERNOR_REF, 2026)).toEqual(year('2026-05-19', '2026-06-16', '2026-11-03'));
    expect(dates(SENATOR_REF, 2022)).toEqual(year('2022-05-24', '2022-06-21', '2022-11-08'));
    expect(dates(GOVERNOR_REF, 2024)).toEqual([]);
    expect(dates(SENATOR_REF, 2028)).toEqual([]);
    expect(dates(SENATOR_REF, 2030)).toHaveLength(5);
    const general = (o: OfficeRef) =>
      rules.contests({ office: o, year: 2026 }).find((c) => c.kind === 'general')?.dateCitation;
    expect(general(GOVERNOR_REF)?.citation).toBe('Ala. Const. § 114');
    expect(general(SENATOR_REF)?.citation).toBe('Ala. Const. § 46(a)');
    expect(dates(office({ schedule: AL_BIENNIAL }), 2025)).toEqual([]);
  });

  it('qualifying is with the party', async () => {
    await eachZone(() => {
      const [only, ...rest] = rules.filingTracks({ office: SENATOR_REF, contest: PRIMARY_2026 });
      expect(rest).toEqual([]);
      // The 2026 calendar: "no later than this day by 5 PM; 116 days before the election",
      // Friday, January 23, 2026.
      expect([
        only?.track,
        only?.opensOn?.value ?? null,
        only?.closesOn.value,
        only?.closesTime?.value,
        only?.whereToFile?.value,
      ]).toEqual(['party_primary', null, '2026-01-23', '17:00', 'The party’s state chair']);
      expect(only?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
      expect(only?.whereToFile?.citation.quote).toContain('state party chairman');
      expect(only?.closesOn.citation.citation).toBe('Ala. Code § 17-13-5(a)');
    });
  });

  it('the qualifying fee is the party’s, not given', () => {
    // The party sets its qualifying fee; the Code's text was not read, so no fee is given.
    const [primary] = rules.filingTracks({ office: GOVERNOR_REF, contest: PRIMARY_2026 });
    expect(primary?.fee).toBeNull();
    expect(primary?.alternatives).toEqual([]);
  });

  it('an independent petitions by the day of the primary', async () => {
    await eachZone(() => {
      const [only, ...rest] = rules.filingTracks({ office: GOVERNOR_REF, contest: GENERAL_2026 });
      expect(rest).toEqual([]);
      expect([
        only?.track,
        only?.closesOn.value,
        only?.closesTime?.value,
        only?.petitionDue,
        only?.whereToFile?.value,
      ]).toEqual(['independent', '2026-05-19', '17:00', null, 'Secretary of State']);
      expect(only?.fee?.value).toEqual({ kind: 'none' });
      expect(only?.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 3,
        base: 'last_governor',
      });
      // 2024: the petition was due on 5 March, the presidential-year primary.
      const y2024 = rules.filingTracks({
        office: US_HOUSE_REF,
        contest: { date: '2024-11-05', kind: 'general', party: null },
      });
      expect(y2024.map((t) => t.closesOn.value)).toEqual(['2024-03-05']);
    });
  });

  it('the Public Service Commission is statewide', () => {
    const seat = (o: Partial<OfficeRef>) =>
      Object.fromEntries(
        [2022, 2024, 2026, 2028, 2030, 2032]
          .map((y) => [y, dates(office(o), y)] as const)
          .filter(([, list]) => list.length > 0),
      );
    // The president: every fourth year from 1940 until 2028, so last in 2024.
    expect(seat(PSC_PRESIDENT)).toEqual({ 2024: year('2024-03-05', '2024-04-16', '2024-11-05') });
    // The associates: every fourth year from 1942 until 2026.
    const places = {
      2022: year('2022-05-24', '2022-06-21', '2022-11-08'),
      2026: year('2026-05-19', '2026-06-16', '2026-11-03'),
    };
    expect(seat(PSC_PLACE_1)).toEqual(places);
    expect(seat({ ...PSC_PLACE_1, templateKey: 'public-service-commission-place-2' })).toEqual(
      places,
    );
    expect(dates(office({ schedule: AL_PSC, templateKey: 'x' }), 2026)).toEqual([]);
  });

  it('district commissioners follow the phase-in', () => {
    const district = (n: number) => (y: number) =>
      dates(
        office({ ...PSC_PLACE_1, templateKey: `public-service-commission-district-${String(n)}` }),
        y,
      );
    // § 37-1-3(b)(3)b.: the Seventh District first in November 2028, a presidential year (primary
    // 7 March, runoff 4 April, general 7 November); then every six years (§ 37-1-3(c)): 2034, with
    // the primary on the Tuesday before Memorial Day (29 May), 23 May, the runoff 20 June and the
    // general 7 November.
    const seventh = district(7);
    expect(seventh(2026)).toEqual([]);
    expect(seventh(2028)).toEqual(year('2028-03-07', '2028-04-04', '2028-11-07'));
    expect([2030, 2032].map(seventh)).toEqual([[], []]);
    expect(seventh(2034)).toEqual(year('2034-05-23', '2034-06-20', '2034-11-07'));
    // § 37-1-3(b)(3)c.: the Second District first in November 2030 (Memorial Day 27 May: primary
    // 21 May, runoff 18 June, general 5 November), then 2036.
    const second = district(2);
    expect([2026, 2028].map(second)).toEqual([[], []]);
    expect(second(2030)).toEqual(year('2030-05-21', '2030-06-18', '2030-11-05'));
    expect([2032, 2034].map(second)).toEqual([[], []]);
    // The Act names no year for the other five districts, so they have no contest yet.
    for (const n of [1, 3, 4, 5, 6]) {
      for (const y of [2026, 2028, 2030, 2032, 2034]) {
        expect(district(n)(y), `district ${String(n)} ${String(y)}`).toEqual([]);
      }
    }
  });

  it('pension trustees have no contest', () => {
    // The Board of Control of each system conducts its trustees' ballot by its own rules
    // (§ 16-25-19(b)(4), (c); § 36-27-23(b)(6) to (8)), so no date and no filing is given.
    for (const templateKey of [
      'trs-board-elected-trustees',
      'ers-board-state-employee-trustees',
      'ers-board-retiree-trustees',
      'ers-board-local-employer-trustees',
    ]) {
      const trustees = office({
        templateKey,
        officeTypeId: 'pension-board',
        schedule: AL_PENSION_BOARD,
        trackSet: AL_PENSION_BOARD,
        partisan: null,
      });
      for (const y of [2026, 2027, 2028]) {
        expect(rules.contests({ office: trustees, year: y }), templateKey).toEqual([]);
      }
      expect(rules.filingTracks({ office: trustees, contest: GENERAL_2026 })).toEqual([]);
      expect(rules.certificationDate({ office: trustees, contest: GENERAL_2026 })).toBeNull();
    }
    expect(rules.runPlan('pension-board', 'nonpartisan', '2026-03-01')).toBeNull();
  });

  it('the returns are canvassed within 22 days', () => {
    const certify = (c: ContestRef) =>
      rules.certificationDate({ office: GOVERNOR_REF, contest: c })?.value;
    // The 2026 calendar: 10 June, 8 July and 25 November.
    expect(certify(PRIMARY_2026)).toBe('2026-06-10');
    expect(certify({ date: '2026-06-16', kind: 'primary_runoff', party: 'democratic' })).toBe(
      '2026-07-08',
    );
    expect(certify(GENERAL_2026)).toBe('2026-11-25');
  });

  it('one track of each kind', () => {
    for (const fixture of AL_STATEWIDE_FIXTURES) {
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
    for (const fixture of AL_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toContain('5 PM');
          }
        }
      }
    }
  });

  it('holidays carry citations', () => {
    const calendar = alHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).toBe('Ala. Code § 1-3-8(a)');
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/alison\.legislature\.state\.al\.us\//);
    }
    // The 2026 calendar's state holidays (Mardi Gras, a holiday in two counties, is not one):
    // 4 July is a Saturday, observed Friday 3 July.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-04-27',
      '2026-05-25',
      '2026-06-01',
      '2026-06-19',
      '2026-07-03',
      '2026-09-07',
      '2026-10-12',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    // The 2024 calendar: Veterans' Day 2023 observed Friday 10 November; Juneteenth is a state
    // holiday only from 1 June 2025.
    const y2023 = alHolidays(2023).holidays;
    expect(y2023.find((h) => h.date === '2023-11-10')?.citation.validTo).toBe('2025-05-31');
    expect(alHolidays(2024).holidays.map((h) => h.date)).not.toContain('2024-06-19');
    // The 2022 calendar: Christmas 2021 and New Year's Day 2022 recognized on 24 and 31 December.
    expect(alHolidays(2021).holidays.map((h) => h.date)).toEqual(
      expect.arrayContaining(['2021-12-24', '2021-12-31']),
    );
    expect(() => alHolidays(2014)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(alStatewidePart.schedules).toEqual([
      AL_QUADRENNIAL,
      AL_BIENNIAL,
      AL_PSC,
      AL_PENSION_BOARD,
    ]);
    expect(alStatewidePart.trackSets).toEqual([AL_PARTISAN, AL_PENSION_BOARD]);
    for (const id of [...alStatewidePart.schedules, ...alStatewidePart.trackSets]) {
      expect(id).toMatch(/^al_[a-z0-9_]+$/);
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of alStatewidePart.runPlanOfficeTypes) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, track, '2026-01-01');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'AL');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'closes_on'],
            ['prepare_declaration', 'closes_on'],
            ['register_committee', null],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          const signatures = plan.steps.find((s) => s.id === 'collect_signatures');
          expect(signatures?.note?.ruleCitation).toBe('Ala. Code § 17-9-3(a)(3)');
          const committee = plan.steps.find((s) => s.id === 'register_committee');
          expect(committee?.note?.ruleCitation).toBe('Ala. Code § 17-5-4');
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-01-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-01-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    // The county and city filers' plans are their families' (counties, municipal).
    expect(rules.runPlan('county-commission', 'party_primary', '2026-01-01')).toBeNull();
    expect(rules.runPlan('city-council', 'nonpartisan', '2026-01-01')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // No 2028 calendar is published (D-380).
    expect(JSON.stringify(AL_STATEWIDE_FIXTURES)).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: GOVERNOR_REF, year: 2021 })).toThrow(RangeError);
    expect(() =>
      rules.filingTracks({
        office: GOVERNOR_REF,
        contest: { date: '2102-05-24', kind: 'primary', party: 'democratic' },
      }),
    ).toThrow(RangeError);
  });
});
