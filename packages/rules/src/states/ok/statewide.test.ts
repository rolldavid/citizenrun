// Oklahoma's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the State Election Board's publications the fixtures quote and the sections
// the part cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { OK_STATEWIDE_FIXTURES } from '../../__fixtures__/ok/statewide/index.ts';
import {
  CORPORATION_COMMISSION,
  GOVERNOR,
  REPRESENTATIVE,
  SENATOR_EVEN,
  SENATOR_ODD,
  US_REPRESENTATIVE,
} from '../../__fixtures__/ok/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { okHolidays } from './holidays.ts';
import {
  OK_BIENNIAL,
  OK_CORPORATION_COMMISSION,
  OK_FILING_PERIOD,
  OK_LEGISLATURE,
  OK_PARTISAN,
  OK_PENSION_BOARD,
  OK_QUADRENNIAL,
  okPrimary,
  okStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('OK', okStatewidePart, okHolidays);

/**
 * The April filing period is fixed on weekdays no holiday of 25 O.S. § 82.1(A) reaches, so no
 * published year can show a day moved under § 3-101(C).
 */
const PERIOD_NEVER_ROLLS = (who: string): RuleDeclaration['rolled'] => ({
  never: true,
  fields: ['opensOn', 'closesOn'],
  reason: `${who} files a Declaration of Candidacy from 8:00 a.m. on the first Wednesday of April to 5:00 p.m. on the Friday after it (26 O.S. § 5-110; the second Wednesday before Laws 2023, c. 329), so the period opens on 1 to 14 April and closes on 3 to 16 April, always a Wednesday and a Friday. § 3-101(C) moves a day of the period off an official state holiday, but none of the holidays of 25 O.S. § 82.1(A) falls in April: New Year's Day, the January and February Mondays, Memorial Day, Independence Day, Labor Day, Veterans' Day, Thanksgiving Day and the day after, and Christmas. The 2022, 2024 and 2026 publications show the period on 13 to 15 April, 3 to 5 April and 1 to 3 April.`,
});

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ok.ok_partisan.party_primary',
    trackSet: OK_PARTISAN,
    track: 'party_primary',
    rolled: PERIOD_NEVER_ROLLS('A party’s candidate'),
  },
  {
    id: 'ok.ok_partisan.independent',
    trackSet: OK_PARTISAN,
    track: 'independent',
    rolled: PERIOD_NEVER_ROLLS('An independent candidate'),
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'OK',
    rules,
    fixtures: OK_STATEWIDE_FIXTURES,
    declaredRules,
    // The State Election Board's host and the Legislature's.
    officialHosts: ['oklahoma.gov', 'www.oklegislature.gov'],
    partisanOfficeTypes: [
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'state-treasurer',
      'labor-commissioner',
      'insurance-commissioner',
      'utility-commission',
      'state-senate',
      'state-house',
      'us-house',
      'us-senate',
    ],
    partyPrimaryExempt: false,
  });
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'OK',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: OK_QUADRENNIAL,
    trackSet: OK_PARTISAN,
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

/** An even year's contests as the publications list them: primaries, runoffs, general. */
const year = (primary: string, runoff: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary libertarian`,
  `${primary} primary republican`,
  `${runoff} primary_runoff democratic`,
  `${runoff} primary_runoff libertarian`,
  `${runoff} primary_runoff republican`,
  `${general} general null`,
];

const GOVERNOR_REF = office(GOVERNOR);
const SENATOR_REF = office(SENATOR_EVEN);
const COMMISSION_REF = office(CORPORATION_COMMISSION);
const PRIMARY_2026: ContestRef = { date: '2026-06-16', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('OK statewide part', () => {
  it('the runoff follows the primary', async () => {
    await eachZone(() => {
      // The 2026 archive page: 16 June (third Tuesday in June), 25 August (fourth Tuesday of
      // August), 3 November; 2024: 18 June, 27 August, 5 November; the 2022 packet: 28 June (the
      // last Tuesday in June before Laws 2023, c. 329), 23 August, 8 November.
      expect(dates(GOVERNOR_REF, 2026)).toEqual(year('2026-06-16', '2026-08-25', '2026-11-03'));
      expect(dates(office(US_REPRESENTATIVE), 2024)).toEqual(
        year('2024-06-18', '2024-08-27', '2024-11-05'),
      );
      expect(dates(GOVERNOR_REF, 2022)).toEqual(year('2022-06-28', '2022-08-23', '2022-11-08'));
      const runoff = rules
        .contests({ office: GOVERNOR_REF, year: 2026 })
        .find((c) => c.kind === 'primary_runoff');
      expect(runoff?.dateCitation.citation).toBe('26 O.S. § 1-103');
      expect(okPrimary(2026).citation.citation).toBe('26 O.S. § 1-102');
      expect(okPrimary(2022).citation.validTo).toBe('2023-06-05');
      // Worked by hand: June 2028 has Tuesdays 6, 13, 20, 27, so the third is the 20th.
      expect(okPrimary(2028).value).toBe('2028-06-20');
    });
  });

  it('a runoff takes no filing', () => {
    for (const c of rules.contests({ office: GOVERNOR_REF, year: 2026 })) {
      if (c.kind === 'primary_runoff') {
        expect(rules.filingTracks({ office: GOVERNOR_REF, contest: c }), c.date).toEqual([]);
      }
    }
  });

  it('the April filing period', async () => {
    await eachZone(() => {
      const [only, ...rest] = rules.filingTracks({ office: SENATOR_REF, contest: PRIMARY_2026 });
      expect(rest).toEqual([]);
      // The 2026 archive page: "Candidate filing was held April 1 - 3, 2026"; the list book: "Any
      // candidate lawfully may withdraw until 5:00 p.m., April 7, 2026".
      expect([
        only?.track,
        only?.opensOn?.value,
        only?.closesOn.value,
        only?.closesTime?.value,
        only?.withdrawalDeadline?.value,
        only?.whereToFile?.value,
      ]).toEqual([
        'party_primary',
        '2026-04-01',
        '2026-04-03',
        '17:00',
        '2026-04-07',
        'Secretary of the State Election Board',
      ]);
      expect(only?.closesOn.citation).toEqual(OK_FILING_PERIOD);
      // § 5-112(A)(2)(f): $750 for the State Senate, or a petition of 2 percent in its place.
      expect(only?.fee?.value).toEqual({ kind: 'fixed', cents: 75_000 });
      expect(only?.signatures?.value).toEqual({ kind: 'none' });
      expect(only?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
        ['petition_in_lieu_of_fee', { kind: 'percent_of_registered', percent: 2 }],
      ]);
      // An independent files in the same period and may withdraw until the Friday after the
      // Runoff Primary (25 August 2026): 28 August.
      const [independent] = rules.filingTracks({ office: SENATOR_REF, contest: GENERAL_2026 });
      expect([
        independent?.track,
        independent?.opensOn?.value,
        independent?.closesOn.value,
        independent?.withdrawalDeadline?.value,
      ]).toEqual(['independent', '2026-04-01', '2026-04-03', '2026-08-28']);
    });
  });

  it('each office pays its own fee', () => {
    const fee = (o: Partial<OfficeRef>, c: ContestRef = PRIMARY_2026) =>
      rules.filingTracks({ office: office(o), contest: c })[0]?.fee?.value;
    // § 5-112(A)(2): Governor and U.S. Senator $2,000; U.S. Representative, the other state
    // officers and the Corporation Commission $1,000; State Senate $750; State House $500.
    expect(fee(GOVERNOR)).toEqual({ kind: 'fixed', cents: 200_000 });
    expect(fee({ officeTypeId: 'us-senate', schedule: OK_BIENNIAL })).toEqual({
      kind: 'fixed',
      cents: 200_000,
    });
    expect(fee(US_REPRESENTATIVE)).toEqual({ kind: 'fixed', cents: 100_000 });
    expect(fee(CORPORATION_COMMISSION)).toEqual({ kind: 'fixed', cents: 100_000 });
    expect(fee({ officeTypeId: 'labor-commissioner' })).toEqual({ kind: 'fixed', cents: 100_000 });
    expect(fee(REPRESENTATIVE)).toEqual({ kind: 'fixed', cents: 50_000 });
  });

  it('write-in follows the code', () => {
    // § 5-101: "A person may become a candidate for office and have his name appear on a ballot
    // only after he files a Declaration of Candidacy". Title 26 has no write-in candidacy (its only
    // write-in is the federal write-in absentee ballot of § 14-146), so no contest of the track set
    // has a write_in track.
    for (const o of [GOVERNOR_REF, SENATOR_REF, COMMISSION_REF, office(US_REPRESENTATIVE)]) {
      for (const y of [2022, 2024, 2026, 2028]) {
        for (const c of rules.contests({ office: o, year: y })) {
          const kinds = rules.filingTracks({ office: o, contest: c }).map((t) => t.track);
          expect(kinds, `${o.templateKey} ${c.date}`).not.toContain('write_in');
        }
      }
    }
  });

  it('the Corporation Commission elects in rotation', () => {
    // Const. art. IX, § 15: three commissioners with six-year terms; the State Election Board's
    // Terms of Office list the seats next on the ballot in 2026, 2028 and 2030 (and, in its 2022
    // and 2024 editions, 2022 and 2024). One seat is up at each even year's general election.
    const byYear = Object.fromEntries(
      [2025, 2026, 2027, 2028, 2029, 2030].map((y) => [y, dates(COMMISSION_REF, y).length]),
    );
    expect(byYear).toEqual({ 2025: 0, 2026: 7, 2027: 0, 2028: 7, 2029: 0, 2030: 7 });
    expect(dates(COMMISSION_REF, 2028)).toEqual(year('2028-06-20', '2028-08-22', '2028-11-07'));
    expect(
      dates(office({ ...CORPORATION_COMMISSION, schedule: OK_CORPORATION_COMMISSION }), 2024),
    ).toEqual(year('2024-06-18', '2024-08-27', '2024-11-05'));
  });

  it('the executive officers every fourth year, the Senate by its groups', () => {
    expect(dates(GOVERNOR_REF, 2024)).toEqual([]);
    expect(dates(GOVERNOR_REF, 2030)).toHaveLength(7);
    // 14 O.S. § 80.35.14: the even-numbered districts in 2022 and every four years, the odd in 2024.
    expect(dates(SENATOR_REF, 2026)).toHaveLength(7);
    expect(dates(SENATOR_REF, 2028)).toEqual([]);
    expect(dates(office(SENATOR_ODD), 2028)).toHaveLength(7);
    expect(dates(office(SENATOR_ODD), 2026)).toEqual([]);
    expect(dates(office(REPRESENTATIVE), 2028)).toHaveLength(7);
    expect(dates(office({ schedule: OK_LEGISLATURE, officeTypeId: 'state-house' }), 2027)).toEqual(
      [],
    );
    expect(() =>
      rules.contests({
        office: office({ ...SENATOR_EVEN, staggerGroup: null }),
        year: 2026,
      }),
    ).toThrow(RangeError);
  });

  it('pension trustees have no contest', () => {
    // 11 O.S. § 50-103.1(A) and 47 O.S. § 2-303(A): the system's members elect them as the board
    // sets, so no date and no filing is given.
    for (const templateKey of [
      'police-pension-board-elected-trustees',
      'law-enforcement-retirement-board-elected-trustees',
    ]) {
      const trustees = office({
        templateKey,
        officeTypeId: 'pension-board',
        schedule: OK_PENSION_BOARD,
        trackSet: OK_PENSION_BOARD,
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

  it('results are certified the Tuesday after', () => {
    const certify = (c: ContestRef) =>
      rules.certificationDate({ office: GOVERNOR_REF, contest: c })?.value;
    // The 2022 packet: "Certification of Final Results Tuesday, July 5, 5 P.M." after the
    // 28 June primary; 30 August after the runoff; 15 November after the general (§ 7-136).
    expect(certify({ date: '2022-06-28', kind: 'primary', party: 'republican' })).toBe(
      '2022-07-05',
    );
    expect(certify({ date: '2022-08-23', kind: 'primary_runoff', party: 'republican' })).toBe(
      '2022-08-30',
    );
    expect(certify({ date: '2022-11-08', kind: 'general', party: null })).toBe('2022-11-15');
  });

  it('one track of each kind', () => {
    for (const fixture of OK_STATEWIDE_FIXTURES) {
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
    for (const fixture of OK_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toContain('5:00 p.m.');
          }
        }
      }
    }
  });

  it('holidays carry citations', () => {
    const calendar = okHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).toBe('25 O.S. § 82.1(A)');
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/www\.oklegislature\.gov\//);
    }
    // Worked by hand from § 82.1(A): Independence Day 2026 is a Saturday, so Friday 3 July;
    // Christmas is a Friday, so the weekday "day before or after" the Governor names is not given.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-16',
      '2026-05-25',
      '2026-07-03',
      '2026-09-07',
      '2026-11-11',
      '2026-11-26',
      '2026-11-27',
      '2026-12-25',
    ]);
    // 2022: Christmas on a Sunday adds Monday 26 and Tuesday 27 December; New Year's Day 2022, a
    // Saturday, is Friday 31 December 2021.
    expect(okHolidays(2022).holidays.map((h) => h.date)).toEqual(
      expect.arrayContaining(['2022-12-25', '2022-12-26', '2022-12-27']),
    );
    expect(okHolidays(2021).holidays.map((h) => h.date)).toContain('2021-12-31');
    // 2027: Christmas on a Saturday adds Thursday 23 and Friday 24 December.
    expect(okHolidays(2027).holidays.map((h) => h.date)).toEqual(
      expect.arrayContaining(['2027-12-23', '2027-12-24']),
    );
    expect(() => okHolidays(2019)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(okStatewidePart.schedules).toEqual([
      OK_QUADRENNIAL,
      OK_LEGISLATURE,
      OK_BIENNIAL,
      OK_CORPORATION_COMMISSION,
      OK_PENSION_BOARD,
    ]);
    expect(okStatewidePart.trackSets).toEqual([OK_PARTISAN, OK_PENSION_BOARD]);
    for (const id of [...okStatewidePart.schedules, ...okStatewidePart.trackSets]) {
      expect(id).toMatch(/^ok_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^ok_(county|muni|school|court|special|judicial)_/);
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of okStatewidePart.runPlanOfficeTypes) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, track, '2026-01-01');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'OK');
          }).not.toThrow();
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-01-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-01-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    // The county and city filers' plans are their families'.
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-01-01')).toBeNull();
  });

  const STEPS = [
    ['check_eligibility', null],
    ['choose_ballot_line', null],
    ['collect_signatures', 'closes_on'],
    ['prepare_declaration', 'closes_on'],
    ['register_committee', null],
    ['pay_filing_fee', 'closes_on'],
    ['file_paperwork', 'closes_on'],
    ['confirm_on_ballot', null],
  ];

  it('run plan for a party-primary filer', () => {
    // A State Senate candidate in the 2026 cycle: the fee or the petition goes in with the
    // Declaration by the period's close (§ 5-112(A)); no committee deadline was read.
    const plan = rules.runPlan('state-senate', 'party_primary', '2026-04-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(STEPS);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      '26 O.S. § 5-112(A)',
    );
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('governor', 'independent', '2026-04-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(STEPS);
    expect(plan?.state).toBe('OK');
  });

  it('no computed date in a fixture', () => {
    // The OK date of data/wave-dates.yaml is computed from the statute, and no 2028 calendar is
    // published (D-380).
    const text = JSON.stringify(OK_STATEWIDE_FIXTURES);
    expect(text).not.toContain('2027-12-06');
    expect(text).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: GOVERNOR_REF, year: 2021 })).toThrow(RangeError);
    expect(() =>
      rules.filingTracks({
        office: GOVERNOR_REF,
        contest: { date: '2102-06-21', kind: 'primary', party: 'democratic' },
      }),
    ).toThrow(RangeError);
  });
});
