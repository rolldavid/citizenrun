// New Jersey's statewide family part, run alone on New Jersey's legal holidays: the Division of
// Elections' published timelines of 2023 to 2027 through the shared fixture checker, and cases whose
// expected dates are worked by hand from the Constitution, N.J.S.A. 19:2-1, 19:2-3, 19:11-1, 19:13-3,
// 19:13-5, 19:13-9, 19:13-16, 19:23-6, 19:23-8, 19:23-14, R.S.36:1-1 and P.L.2024, c.107, never read
// from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NJ_STATEWIDE_FIXTURES } from '../../__fixtures__/nj/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { njHolidays } from './holidays.ts';
import {
  NJ_ASSEMBLY,
  NJ_FEDERAL,
  NJ_GOVERNOR,
  NJ_LIEUTENANT_GOVERNOR,
  NJ_LIEUTENANT_GOVERNOR_TRACKS,
  NJ_PARTISAN,
  NJ_PENSION_BOARD,
  NJ_PENSION_BOARD_TRACKS,
  NJ_RUN_PLAN_OFFICE_TYPES,
  NJ_SENATE,
  njPrimaryDay,
  njStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('NJ', njStatewidePart, njHolidays);

const PRIMARY_RANGE =
  'N.J.S.A. 19:2-1 puts the primary on the Tuesday next after the first Monday in June, June 2 to 8 (June 10 in 2025 alone, P.L.2024, c.107).';
const NO_HOLIDAY =
  "No day R.S.36:1-1 names falls on those days: Good Friday is a Friday in March or April, Memorial Day the last Monday in May (May 25 to 31), Juneteenth Day the third Friday in June (June 15 to 21), and Washington's Birthday, Lincoln's Birthday and Martin Luther King's Birthday are in January and February; the Sunday rule moves a day only onto a Monday after a Sunday holiday, and no named day falls on the Sunday before those Mondays.";

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_partisan.party_primary',
    trackSet: NJ_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `${PRIMARY_RANGE} § 19:23-14: petitions are due before 4 p.m. of the 71st day before it, ten weeks and a day, so a Monday from March 23 to 29 (March 24 in 2025, 71 days before the original June 3). ${NO_HOLIDAY}`,
    },
  },
  {
    id: 'nj.nj_partisan.independent',
    trackSet: NJ_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `${PRIMARY_RANGE} § 19:13-9: independent petitions are due before 4 p.m. of the primary's day, a Tuesday from June 2 to 8 (June 10 in 2025). ${NO_HOLIDAY}`,
    },
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'NJ',
    rules,
    fixtures: NJ_STATEWIDE_FIXTURES,
    declaredRules,
    // The Division of Elections' host.
    officialHosts: ['www.nj.gov', 'dspace.njstatelib.org'],
    // The Lieutenant Governor is left out: the Governor's candidate selects the running mate, so the
    // office has no primary and no petition of its own (art. V, § I, ¶ 4; N.J.S.A. 19:3-2.1).
    partisanOfficeTypes: ['governor', 'us-senate', 'us-house', 'state-senate', 'state-house'],
    partyPrimaryExempt: false,
  });
});

function office(officeTypeId: string, schedule: string, trackSet = NJ_PARTISAN): OfficeRef {
  return {
    state: 'NJ',
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule,
    trackSet,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const ASSEMBLY = office('state-house', NJ_ASSEMBLY);
const SENATE = office('state-senate', NJ_SENATE);
const GOVERNOR = office('governor', NJ_GOVERNOR);
const LIEUTENANT_GOVERNOR = office(
  'statewide-executive-other',
  NJ_LIEUTENANT_GOVERNOR,
  NJ_LIEUTENANT_GOVERNOR_TRACKS,
);
const US_HOUSE = office('us-house', NJ_FEDERAL);
const US_SENATE = office('us-senate', NJ_FEDERAL);

const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const of = (o: OfficeRef, year: number) =>
  rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

describe('NJ statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...njStatewidePart.schedules, ...njStatewidePart.trackSets]) {
      expect(id).toMatch(/^nj_[a-z0-9_]+$/);
      // The other families' prefixes are not this family's.
      expect(id).not.toMatch(/^nj_(county|muni|school|district|court|party)_/);
    }
    expect(njStatewidePart.schedules).toEqual([
      'nj_federal',
      'nj_governor',
      'nj_lieutenant_governor',
      'nj_senate',
      'nj_assembly',
      'nj_pension_board',
    ]);
    expect(njStatewidePart.trackSets).toEqual([
      'nj_partisan',
      'nj_lieutenant_governor',
      'nj_pension_board',
    ]);
    expect(njStatewidePart.family).toBe('statewide');
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = njHolidays(2026);
      expect(calendar.state).toBe('NJ');
      // 2026: Easter is April 5, so Good Friday April 3; the third Friday in June is the 19th;
      // Independence Day is a Saturday and stays on the 4th (only a Sunday day moves); the general
      // election November 3.
      expect(calendar.holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        "2026-01-01 New Year's Day",
        "2026-01-19 Martin Luther King's Birthday",
        "2026-02-12 Lincoln's Birthday",
        "2026-02-16 Washington's Birthday",
        '2026-04-03 Good Friday',
        '2026-05-25 Memorial Day',
        '2026-06-19 Juneteenth Day',
        '2026-07-04 Independence Day',
        '2026-09-07 Labor Day',
        '2026-10-12 Columbus Day',
        '2026-11-03 General election day',
        "2026-11-11 Armistice Day or Veterans' Day",
        '2026-11-26 Thanksgiving Day',
        '2026-12-25 Christmas Day',
      ]);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('N.J.S.A. 36:1-1(a)');
        expect(holiday.citation.sourceUrl).toBe('https://pub.njleg.gov/bills/2020/PL20/76_.HTM');
      }
      // 2022: Christmas Day is a Sunday, kept on Monday the 26th under subsection b.; New Year's
      // Day of 2023 likewise on January 2. 2027: the third Friday in June is June 18, not the 19th.
      const christmas2022 = njHolidays(2022).holidays.find((h) => h.name === 'Christmas Day');
      expect(christmas2022?.date).toBe('2022-12-26');
      expect(christmas2022?.citation.citation).toBe('N.J.S.A. 36:1-1(b)');
      expect(njHolidays(2023).holidays.find((h) => h.name === "New Year's Day")?.date).toBe(
        '2023-01-02',
      );
      expect(njHolidays(2027).holidays.find((h) => h.name === 'Juneteenth Day')?.date).toBe(
        '2027-06-18',
      );
      // Easter 2025 is April 20.
      expect(njHolidays(2025).holidays.find((h) => h.name === 'Good Friday')?.date).toBe(
        '2025-04-18',
      );
      expect(() => njHolidays(2020)).toThrow(RangeError);
      expect(() => njHolidays(2101)).toThrow(RangeError);
    });
  });

  it('the 2026 primary petition deadline', async () => {
    await eachZone(() => {
      // 2 June 2026: the 71st day before is Monday 23 March, before 4 p.m., with the Secretary of
      // State (§ 19:23-6), signed by 500 for a congressional district (§ 19:23-8 a.).
      const party = byKind(
        rules.filingTracks({ office: US_HOUSE, contest: primary('2026-06-02') }),
        'party_primary',
      );
      expect([
        party.opensOn?.value ?? null,
        party.closesOn.value,
        party.petitionDue?.value,
        party.closesTime?.value,
      ]).toEqual([null, '2026-03-23', '2026-03-23', '16:00']);
      expect(party.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
      expect(party.closesOn.citation.citation).toBe('N.J.S.A. 19:23-14');
      expect(party.whereToFile?.value).toBe('New Jersey Secretary of State');
      expect(party.whereToFile?.citation.citation).toBe('N.J.S.A. 19:23-6');
      expect(party.withdrawalDeadline).toBeNull();
    });
  });

  it('direct nomination petitions', async () => {
    await eachZone(() => {
      // § 19:13-9: by 4 p.m. on the primary's day, 2 June 2026; § 19:13-16: declined at least 81
      // days before 3 November 2026, so by 14 August.
      const t = byKind(
        rules.filingTracks({ office: US_HOUSE, contest: general('2026-11-03') }),
        'independent',
      );
      expect([
        t.closesOn.value,
        t.petitionDue?.value,
        t.closesTime?.value,
        t.withdrawalDeadline?.value,
      ]).toEqual(['2026-06-02', '2026-06-02', '16:00', '2026-08-14']);
      expect(t.whereToFile?.citation.citation).toBe('N.J.S.A. 19:13-3');
      // 2025: the primary moved to 10 June, and the independent deadline with it (chapter 13 is
      // not among the deadlines P.L.2024, c.107 kept on June 3).
      const of2025 = byKind(
        rules.filingTracks({ office: GOVERNOR, contest: general('2025-11-04') }),
        'independent',
      );
      expect([of2025.closesOn.value, of2025.withdrawalDeadline?.value]).toEqual([
        '2025-06-10',
        '2025-08-15',
      ]);
    });
  });

  it("the Senate follows the Constitution's cycle", async () => {
    await eachZone(() => {
      // Art. IV, § II, ¶ 2: four-year terms, except two years for the term beginning in the second
      // January after a census year; § III, ¶ 4: the year ending in one elects two-year terms. So
      // 2021 (two years), 2023 and 2027 (four), 2031 (two), 2033 (four); none in the others.
      const years = [];
      for (let year = 2023; year <= 2041; year++) {
        if (of(SENATE, year).length > 0) {
          years.push(year);
        }
      }
      expect(years).toEqual([2023, 2027, 2031, 2033, 2037, 2041]);
      expect(of(SENATE, 2027)).toEqual([
        '2027-06-08 primary democratic',
        '2027-06-08 primary republican',
        '2027-11-02 general',
      ]);
      expect(() => rules.contests({ office: SENATE, year: 2021 })).toThrow(RangeError);
    });
  });

  it('the Assembly is elected every odd year', async () => {
    await eachZone(() => {
      expect(of(ASSEMBLY, 2025)).toEqual([
        '2025-06-10 primary democratic',
        '2025-06-10 primary republican',
        '2025-11-04 general',
      ]);
      expect(of(ASSEMBLY, 2026)).toEqual([]);
      expect(of(ASSEMBLY, 2027)).toEqual([
        '2027-06-08 primary democratic',
        '2027-06-08 primary republican',
        '2027-11-02 general',
      ]);
    });
  });

  it("the governor's years", async () => {
    await eachZone(() => {
      // Art. XI, § III, ¶ 1: 1949 and every fourth year after, so 2025 and 2029. The Lieutenant
      // Governor is on the general ballot with the Governor and has no primary (art. V, § I, ¶ 4).
      const years = [2025, 2026, 2027, 2028, 2029].filter((y) => of(GOVERNOR, y).length > 0);
      expect(years).toEqual([2025, 2029]);
      // 2029: June's first Monday is the 4th, so the primary is the 5th; November's first Monday
      // is the 5th, so the general is the 6th.
      expect(of(GOVERNOR, 2029)).toEqual([
        '2029-06-05 primary democratic',
        '2029-06-05 primary republican',
        '2029-11-06 general',
      ]);
      expect(of(LIEUTENANT_GOVERNOR, 2025)).toEqual(['2025-11-04 general']);
      expect(of(LIEUTENANT_GOVERNOR, 2027)).toEqual([]);
      expect(
        rules.filingTracks({ office: LIEUTENANT_GOVERNOR, contest: general('2025-11-04') }),
      ).toEqual([]);
    });
  });

  it('one-time primary moves are versions', async () => {
    await eachZone(() => {
      // Each primary as its timeline states it; 2025's was moved by P.L.2024, c.107.
      const primaries: Record<number, [OfficeRef, string]> = {
        2023: [SENATE, '2023-06-06'],
        2024: [US_HOUSE, '2024-06-04'],
        2025: [GOVERNOR, '2025-06-10'],
        2026: [US_SENATE, '2026-06-02'],
        2027: [ASSEMBLY, '2027-06-08'],
      };
      for (const [year, [o, date]] of Object.entries(primaries)) {
        const [first] = rules.contests({ office: o, year: Number(year) });
        expect(first?.date, year).toBe(date);
        expect(first?.dateCitation.citation, year).toBe(
          year === '2025' ? 'P.L.2024, c.107, s.1' : 'N.J.S.A. 19:2-1',
        );
      }
      // 2028: June's first Monday is the 5th, so the primary is the 6th; computed, not a fixture.
      expect(njPrimaryDay(2028)).toBe('2028-06-06');
      // The 2025 petition stays 71 days before the original 3 June: 24 March.
      const of2025 = byKind(
        rules.filingTracks({ office: GOVERNOR, contest: primary('2025-06-10') }),
        'party_primary',
      );
      expect(of2025.closesOn.value).toBe('2025-03-24');
      expect(of2025.closesOn.citation.citation).toBe('N.J.S.A. 19:23-14; P.L.2024, c.107, s.1');
    });
  });

  it('petition signatures are fixed counts', async () => {
    await eachZone(() => {
      const sig = (o: OfficeRef, contest: ContestRef, kind: TrackKind) =>
        byKind(rules.filingTracks({ office: o, contest }), kind).signatures;
      // § 19:23-8 a.: 2,500 statewide, 500 for a congressional district, 250 for the Legislature.
      expect(sig(GOVERNOR, primary('2025-06-10'), 'party_primary')?.value).toEqual({
        kind: 'fixed',
        count: 2500,
      });
      expect(sig(US_HOUSE, primary('2026-06-02'), 'party_primary')?.value).toEqual({
        kind: 'fixed',
        count: 500,
      });
      const assembly = sig(ASSEMBLY, primary('2027-06-08'), 'party_primary');
      expect(assembly?.value).toEqual({ kind: 'fixed', count: 250 });
      expect(assembly?.citation.quote).toContain('Senate and General Assembly at least 250');
      // § 19:13-5: 2,000 statewide; no more than 250 for any other office.
      expect(sig(US_SENATE, general('2026-11-03'), 'independent')?.value).toEqual({
        kind: 'fixed',
        count: 2000,
      });
      expect(sig(SENATE, general('2027-11-02'), 'independent')?.value).toEqual({
        kind: 'fixed',
        count: 250,
      });
      // The counts quoted stand from 2025 (P.L.2025, c.20); earlier years' are not known yet.
      expect(sig(US_HOUSE, primary('2024-06-04'), 'party_primary')).toBeNull();
    });
  });

  it('no write-in track without a filing rule', async () => {
    await eachZone(() => {
      for (const o of [GOVERNOR, ASSEMBLY, US_HOUSE]) {
        for (const contest of rules.contests({ office: o, year: o === US_HOUSE ? 2026 : 2025 })) {
          const kinds = rules.filingTracks({ office: o, contest }).map((t) => t.track);
          expect(kinds).not.toContain('write_in');
        }
      }
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const contest of rules.contests({ office: ASSEMBLY, year: 2027 })) {
        for (const t of rules.filingTracks({ office: ASSEMBLY, contest })) {
          // "before 4:00 p.m." in § 19:23-14 and § 19:13-9.
          expect(t.closesTime?.value).toBe('16:00');
          expect(t.closesTime?.citation.quote).toContain('before 4:00 p.m.');
        }
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const cases: [OfficeRef, number][] = [
        [GOVERNOR, 2025],
        [GOVERNOR, 2029],
        [SENATE, 2027],
        [ASSEMBLY, 2025],
        [US_HOUSE, 2024],
        [US_SENATE, 2026],
      ];
      for (const [o, year] of cases) {
        for (const contest of rules.contests({ office: o, year })) {
          const kinds = rules.filingTracks({ office: o, contest }).map((t) => t.track);
          expect(kinds, `${o.officeTypeId} ${contest.date}`).toEqual(
            contest.kind === 'primary' ? ['party_primary'] : ['independent'],
          );
        }
      }
    });
  });

  it('a runoff follows its contest', () => {
    // No section of Title 19 read holds a runoff for these offices: no contest kind but primary
    // and general is returned in any year.
    for (const o of [GOVERNOR, SENATE, ASSEMBLY, US_HOUSE]) {
      for (let year = 2023; year <= 2030; year++) {
        for (const c of rules.contests({ office: o, year })) {
          expect(['primary', 'general']).toContain(c.kind);
        }
      }
    }
  });

  it('a runoff takes no filing', () => {
    expect(
      rules.filingTracks({
        office: GOVERNOR,
        contest: { date: '2025-12-02', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      const trustee: OfficeRef = {
        ...office('pension-board', NJ_PENSION_BOARD, NJ_PENSION_BOARD_TRACKS),
        templateKey: 'pers-member-trustees',
        partisan: null,
      };
      for (const year of [2025, 2026, 2027]) {
        expect(rules.contests({ office: trustee, year })).toEqual([]);
      }
      expect(rules.filingTracks({ office: trustee, contest: general('2026-11-03') })).toEqual([]);
      expect(rules.runPlan('pension-board', null, '2026-03-01')).toBeNull();
    });
  });

  it('results have no computable certification day', () => {
    expect(
      rules.certificationDate({ office: ASSEMBLY, contest: general('2027-11-02') }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(njStatewidePart.runPlanOfficeTypes).toEqual(NJ_RUN_PLAN_OFFICE_TYPES);
    for (const type of ['governor', 'state-senate', 'state-house']) {
      for (const t of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'NJ');
          }).not.toThrow();
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2022-12-31')).toBeNull();
    }
    // The Lieutenant Governor: the running mate's template, with no track.
    const running = rules.runPlan('statewide-executive-other', null, '2026-03-01');
    expect(running).not.toBeNull();
    if (running !== null) {
      assertRunPlanTemplate(running, 'NJ');
      const note = running.steps.find((s) => s.id === 'choose_ballot_line')?.note;
      expect(note?.ruleCitation).toBe('N.J. Const. art. V, § I, ¶ 4');
      expect(note?.quote).toContain('shall be selected by the candidate of that party');
    }
    expect(rules.runPlan('statewide-executive-other', 'party_primary', '2026-03-01')).toBeNull();
    // An office type of another family gets the generic template from the API.
    expect(rules.runPlan('county-commission', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const plan = rules.runPlan('state-house', 'party_primary', '2027-01-04');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'NJ');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', null, ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      'N.J.S.A. 19:44A-9(a)',
    );
  });

  it('run plan for a direct-nomination filer', () => {
    const plan = rules.runPlan('state-house', 'independent', '2027-01-04');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'NJ');
    expect(plan.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'register_committee',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: no date of a year the Division has not published (2028 and later).
    for (const fixture of NJ_STATEWIDE_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text).not.toMatch(/20(2[89]|[3-9]\d)-\d\d-\d\d/);
      expect(new URL(fixture.source.url).hostname).toBe('www.nj.gov');
    }
  });
});
