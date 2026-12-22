// Florida's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the calendars the fixtures quote and the sections the part cites, never read
// from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  FL_STATEWIDE_FEDERAL_FIXTURES,
  FL_STATEWIDE_FIXTURES,
} from '../../__fixtures__/fl/statewide/index.ts';
import { OFFICE } from '../../__fixtures__/fl/statewide/offices.ts';
import { evaluateFee, evaluateSignatures } from '../../evaluate.ts';
import {
  checkCitesStatute,
  checkFallsWhereItFalls,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  runStateRulesSuite,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { flHolidays } from './holidays.ts';
import {
  FL_BIENNIAL,
  FL_CABINET,
  FL_FEDERAL,
  FL_HOUSE,
  FL_QUALIFYING_SECTION,
  FL_SENATE,
  FL_STATE,
  FL_WRITE_IN_SECTION,
  flFederalApportionment,
  flPrimary,
  flStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('FL', flStatewidePart, flHolidays);

/**
 * The state period's close: s. 99.061(1) fixes noon of the 67th day before the primary, and no
 * section moves a qualifying day off a legal holiday. The 2024 calendar closes it on Friday 14 June,
 * Flag Day (s. 683.01(1)(n)), unmoved.
 */
const STATE_CLOSE_REASON =
  'Qualifying for a state office ends at noon of the 67th day before the primary (s. 99.061(1)); the primary is a Tuesday, so the day is a Friday from 12 to 18 June. No section of the Election Code moves a qualifying day off a legal holiday, and the 2024 calendar ends qualifying on Friday 14 June, Flag Day (s. 683.01(1)(n)), unmoved.';
/** The general's papers close with the same period: 67 days before a primary 77 days (eleven weeks) before the general. */
const GENERAL_CLOSE_REASON =
  'A candidate with no party affiliation (s. 99.0955(1)) and a write-in candidate (s. 99.061(4)(a)) qualify in the state period, which ends at noon of the 67th day before the primary; the primary is the Tuesday eleven weeks before the general (s. 100.061), so the day is the 144th before the general, a Friday from 12 to 18 June. The 2024 calendar ends it on Friday 14 June, Flag Day, unmoved.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'fl.fl_state.party_primary',
    trackSet: FL_STATE,
    track: 'party_primary',
    rolled: {
      fallsWhereItFalls: true,
      fields: ['closesOn'],
      on: { daysBeforeContest: 67 },
      statute: FL_QUALIFYING_SECTION,
      reason: STATE_CLOSE_REASON,
    },
  },
  {
    id: 'fl.fl_state.independent',
    trackSet: FL_STATE,
    track: 'independent',
    rolled: {
      fallsWhereItFalls: true,
      fields: ['closesOn'],
      on: { daysBeforeContest: 144 },
      statute: FL_QUALIFYING_SECTION,
      reason: GENERAL_CLOSE_REASON,
    },
  },
  {
    id: 'fl.fl_state.write_in',
    trackSet: FL_STATE,
    track: 'write_in',
    rolled: {
      fallsWhereItFalls: true,
      fields: ['closesOn'],
      on: { daysBeforeContest: 144 },
      statute: FL_WRITE_IN_SECTION,
      reason: GENERAL_CLOSE_REASON,
    },
  },
];

/** Every partisan office type of the fragment; the seats in Congress wait with their rules. */
const PARTISAN_OFFICE_TYPES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'state-senate',
  'state-house',
];
const OFFICIAL_HOSTS = [
  'files.floridados.gov',
  'dos.fl.gov',
  'www.leg.state.fl.us',
  'www.flsenate.gov',
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'FL',
    rules,
    fixtures: FL_STATEWIDE_FIXTURES,
    declaredRules,
    officialHosts: OFFICIAL_HOSTS,
    partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
    partyPrimaryExempt: false,
  });
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'FL',
    templateKey: 'x',
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: FL_CABINET,
    trackSet: FL_STATE,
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
  `${primary} primary democratic`,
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
      t.petitionDue?.value ?? null,
    ]);

const primaryOf = (date: string): ContestRef => ({ date, kind: 'primary', party: 'republican' });
const generalOf = (date: string): ContestRef => ({ date, kind: 'general', party: null });
const PRIMARY_2026 = primaryOf('2026-08-18');
const GENERAL_2026 = generalOf('2026-11-03');
const HOUSE = ref(OFFICE.REPRESENTATIVE);
const US_HOUSE = ref(OFFICE.US_REPRESENTATIVE);
const US_SENATE = ref(OFFICE.US_SENATOR);

function only(tracks: readonly TrackOut[], kind: TrackOut['track']): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found).toHaveLength(1);
  const [track] = found;
  if (track === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return track;
}

describe('FL statewide part', () => {
  it('the primary is the Tuesday eleven weeks before the general', async () => {
    await eachZone(() => {
      // The calendars: 18 August 2020, 23 August 2022, 20 August 2024, 18 August 2026.
      expect(flPrimary(2020)).toBe('2020-08-18');
      expect(flPrimary(2022)).toBe('2022-08-23');
      expect(flPrimary(2024)).toBe('2024-08-20');
      expect(flPrimary(2026)).toBe('2026-08-18');
      // Worked by hand: the general of 2028 is 7 November, so the primary is 22 August.
      expect(flPrimary(2028)).toBe('2028-08-22');
      expect(dates(HOUSE, 2026)).toEqual(year('2026-08-18', '2026-11-03'));
      expect(dates(HOUSE, 2027)).toEqual([]);
    });
  });

  it('two qualifying periods', async () => {
    await eachZone(() => {
      // The 2026 calendar: the U.S. Senator from noon Monday 20 April to noon Friday 24 April, its
      // petitions due 23 March; a state representative from noon Monday 8 June to noon Friday
      // 12 June, petitions due 11 May.
      expect(shape(US_SENATE, PRIMARY_2026)).toEqual([
        ['party_primary', '2026-04-20', '2026-04-24', '12:00', '2026-03-23'],
      ]);
      expect(shape(HOUSE, PRIMARY_2026)).toEqual([
        ['party_primary', '2026-06-08', '2026-06-12', '12:00', '2026-05-11'],
      ]);
      expect(shape(HOUSE, GENERAL_2026)).toEqual([
        ['independent', '2026-06-08', '2026-06-12', '12:00', '2026-05-11'],
        ['write_in', '2026-06-08', '2026-06-12', '12:00', null],
      ]);
    });
  });

  it('the apportionment year moves the federal period', async () => {
    await eachZone(() => {
      // 2022, the second year after the 2020 census (Art. III, s. 16(a)): every federal office
      // qualified with the state offices, noon 13 June to noon 17 June (the 2022 calendar).
      expect(shape(US_HOUSE, primaryOf('2022-08-23'))).toEqual([
        ['party_primary', '2022-06-13', '2022-06-17', '12:00', '2022-05-16'],
      ]);
      expect(shape(US_SENATE, primaryOf('2022-08-23'))).toEqual([
        ['party_primary', '2022-06-13', '2022-06-17', '12:00', '2022-05-16'],
      ]);
      // 2024 is no such year: noon 22 April to noon 26 April (the 2024 calendar).
      expect(shape(US_HOUSE, primaryOf('2024-08-20'))).toEqual([
        ['party_primary', '2024-04-22', '2024-04-26', '12:00', '2024-03-25'],
      ]);
      // 2026: apportionment declared for the congressional seats only (the 2026 calendar).
      expect(shape(US_HOUSE, PRIMARY_2026)[0]?.slice(1, 3)).toEqual(['2026-06-08', '2026-06-12']);
      expect(shape(US_SENATE, PRIMARY_2026)[0]?.slice(1, 3)).toEqual(['2026-04-20', '2026-04-24']);
      // 2032 is the second year after the 2030 census: its primary is 17 August (the general is
      // 2 November), so the period runs from Monday 7 June to Friday 11 June.
      expect(flFederalApportionment(2032, 'us-senate')).toBe(true);
      expect(flFederalApportionment(2028, 'us-house')).toBe(false);
      expect(flFederalApportionment(2026, 'us-senate')).toBe(false);
      expect(flFederalApportionment(2022, 'state-house')).toBe(false);
      expect(shape(US_HOUSE, primaryOf('2032-08-17'))[0]?.slice(1, 3)).toEqual([
        '2032-06-07',
        '2032-06-11',
      ]);
      const [moved] = rules.filingTracks({ office: US_HOUSE, contest: primaryOf('2022-08-23') });
      expect(moved?.closesOn.citation.citation).toBe('s. 99.061(9), F.S.');
      const [unmoved] = rules.filingTracks({ office: US_HOUSE, contest: primaryOf('2024-08-20') });
      expect(unmoved?.closesOn.citation.citation).toBe('s. 99.061(1), F.S.');
    });
  });

  it('the federal fixtures match the calendars', () => {
    const input: StateSuiteInput = {
      state: 'FL',
      rules,
      fixtures: FL_STATEWIDE_FEDERAL_FIXTURES,
      declaredRules: [],
      officialHosts: OFFICIAL_HOSTS,
      partisanOfficeTypes: ['us-house', 'us-senate'],
      partyPrimaryExempt: false,
    };
    expect(checkMatchesCalendar(input)).toEqual([]);
    expect(checkCitesStatute(input)).toEqual([]);
    expect(checkValidFrom(input)).toEqual([]);
    expect(checkOfficialSource(input)).toEqual([]);
  });

  it('no single falls-where-it-falls day fits the federal period', () => {
    // The 116th day before the primary holds in 2020, 2024 and 2026 (the Senate), but s. 99.061(9)
    // makes it the 67th in a year of apportionment: the 2022 cases and the 2026 House case publish
    // that day. Until a declaration form takes a day per branch, the federal rules stay undeclared
    // and their fixtures stay out of the suite.
    const input: StateSuiteInput = {
      state: 'FL',
      rules,
      fixtures: FL_STATEWIDE_FEDERAL_FIXTURES,
      declaredRules: [],
      officialHosts: OFFICIAL_HOSTS,
      partisanOfficeTypes: [],
      partyPrimaryExempt: false,
    };
    const decl = {
      id: 'fl.fl_federal.party_primary',
      trackSet: FL_FEDERAL,
      track: 'party_primary',
      rolled: {
        fallsWhereItFalls: true,
        fields: ['closesOn'],
        on: { daysBeforeContest: 116 },
        statute: FL_QUALIFYING_SECTION,
        reason: 'Federal qualifying ends at noon of the 116th day before the primary.',
      },
    } as const;
    const problems = checkFallsWhereItFalls(input, decl).map((p) => p.detail);
    expect(problems.some((p) => p.includes('fl-2022-us-house-party-primary'))).toBe(true);
    expect(problems.some((p) => p.includes('fl-2026-us-house-party-primary'))).toBe(true);
    expect(checkThreeYearsAndRoll(input).map((p) => p.where)).toEqual([
      `${FL_FEDERAL} party_primary`,
      `${FL_FEDERAL} independent`,
      `${FL_FEDERAL} write_in`,
    ]);
  });

  it('qualifying closes at noon', () => {
    for (const fixture of [...FL_STATEWIDE_FIXTURES, ...FL_STATEWIDE_FEDERAL_FIXTURES]) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          expect(t.closesTime?.value, c.id).toBe('12:00');
          expect(t.closesTime?.citation.quote, c.id).toMatch(/not later than noon/);
          expect(c.quote, c.id).toMatch(/noon/i);
        }
      }
    }
  });

  it('the fee is the cited share of pay', () => {
    // s. 99.092(1): a filing fee of 3 percent and an election assessment of 1 percent of the annual
    // salary, and a party assessment of 2 percent. On a salary of $100,000.00 (a fixture value): a
    // party candidate pays $6,000.00, a candidate with no party affiliation $4,000.00, a write-in
    // candidate nothing (s. 99.061(4)(b)).
    const paid = office({ ...OFFICE.REPRESENTATIVE[1], payAnnualCents: 10_000_000 });
    const [party] = rules.filingTracks({ office: paid, contest: PRIMARY_2026 });
    const general = rules.filingTracks({ office: paid, contest: GENERAL_2026 });
    const fee = (t: TrackOut | undefined) =>
      t?.fee === null || t?.fee === undefined ? null : evaluateFee(t.fee.value, paid);
    expect(fee(party)).toBe(600_000);
    expect(fee(only(general, 'independent'))).toBe(400_000);
    expect(fee(only(general, 'write_in'))).toBe(0);
    expect(party?.fee?.citation.citation).toBe('s. 99.092(1), F.S.');
    for (const part of ['3 percent', '1 percent', '2 percent']) {
      expect(party?.fee?.citation.quote).toContain(part);
    }
    expect(only(general, 'write_in').fee?.citation.citation).toBe('s. 99.061(4)(b), F.S.');
  });

  it('the petition is an alternative', () => {
    const [party] = rules.filingTracks({ office: HOUSE, contest: PRIMARY_2026 });
    expect(party?.signatures?.value).toEqual({ kind: 'none' });
    expect(party?.alternatives).toHaveLength(1);
    const [alternative] = party?.alternatives ?? [];
    expect(alternative?.kind).toBe('petition_in_lieu_of_fee');
    expect(alternative?.signatures.value).toEqual({ kind: 'percent_of_registered', percent: 1 });
    expect(alternative?.signatures.citation.citation).toBe('s. 99.095(2)(a), F.S.');
    if (alternative !== undefined) {
      expect(evaluateSignatures(alternative.signatures.value, { office: HOUSE })).toBeNull();
    }
    // Due before noon of the 28th day before qualifying opens (s. 99.095(3)): 11 May 2026.
    expect(party?.petitionDue?.value).toBe('2026-05-11');
    expect(party?.whereToFile?.value).toBe('Department of State');
  });

  it('write-in candidates qualify in the same period', () => {
    const general = rules.filingTracks({ office: HOUSE, contest: GENERAL_2026 });
    const writeIn = only(general, 'write_in');
    expect([writeIn.opensOn?.value, writeIn.closesOn.value]).toEqual(['2026-06-08', '2026-06-12']);
    expect(writeIn.closesOn.citation.citation).toBe('s. 99.061(4)(a), F.S.');
    expect(writeIn.alternatives).toEqual([]);
    // No write-in at a primary: the write-in space is on the general election ballot only.
    expect(
      rules.filingTracks({ office: HOUSE, contest: PRIMARY_2026 }).map((t) => t.track),
    ).toEqual(['party_primary']);
  });

  it('the Lieutenant Governor files nothing of his own', () => {
    const lieutenant = ref(OFFICE.LIEUTENANT_GOVERNOR);
    expect(dates(lieutenant, 2026)).toEqual(year('2026-08-18', '2026-11-03'));
    expect(rules.filingTracks({ office: lieutenant, contest: PRIMARY_2026 })).toEqual([]);
    expect(rules.filingTracks({ office: lieutenant, contest: GENERAL_2026 })).toEqual([]);
  });

  it('the Governor and Cabinet are elected in the even years between presidential years', () => {
    // Art. IV, s. 5(a): 2022, 2026, 2030.
    const governor = ref(OFFICE.GOVERNOR);
    expect([2022, 2024, 2026, 2028, 2030].map((y) => dates(governor, y).length)).toEqual([
      3, 0, 3, 0, 3,
    ]);
    expect(dates(governor, 2030)).toEqual(year('2030-08-20', '2030-11-05'));
  });

  it('senate districts follow their groups', () => {
    // Art. III, s. 15(a): odd districts in years that are multiples of four, even districts in the
    // other even years.
    const odd = ref(OFFICE.SENATOR_ODD);
    const even = ref(OFFICE.SENATOR_EVEN);
    expect(dates(odd, 2024)).toEqual(year('2024-08-20', '2024-11-05'));
    expect(dates(odd, 2026)).toEqual([]);
    expect(dates(even, 2024)).toEqual([]);
    expect(dates(even, 2026)).toEqual(year('2026-08-18', '2026-11-03'));
    expect(dates(odd, 2028)).toEqual(year('2028-08-22', '2028-11-07'));
    expect(() =>
      rules.contests({ office: office({ schedule: FL_SENATE, staggerGroup: null }), year: 2026 }),
    ).toThrow(RangeError);
  });

  it('results are certified on the ninth and fourteenth days after', () => {
    // s. 102.111(2); the 2026 calendar: Thursday 27 August and Tuesday 17 November.
    const certify = (o: OfficeRef, c: ContestRef) =>
      rules.certificationDate({ office: o, contest: c })?.value ?? null;
    expect(certify(HOUSE, PRIMARY_2026)).toBe('2026-08-27');
    expect(certify(ref(OFFICE.GOVERNOR), GENERAL_2026)).toBe('2026-11-17');
    expect(certify(US_SENATE, GENERAL_2026)).toBe('2026-11-17');
    expect(certify(office({ officeTypeId: 'county-clerk' }), GENERAL_2026)).toBeNull();
  });

  it('one track of each kind', () => {
    for (const fixture of [...FL_STATEWIDE_FIXTURES, ...FL_STATEWIDE_FEDERAL_FIXTURES]) {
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
    const calendar = flHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).toMatch(/^s\. 683\.01\((1\)\([b-u]|2)\), F\.S\.$/);
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toContain('0683.01.html');
    }
    // Worked by hand from s. 683.01: Susan B. Anthony's Birthday, Confederate Memorial Day and Flag
    // Day fall on a Sunday in 2026, so the Mondays after are holidays too (s. 683.01(2)); Easter is
    // 5 April, so Good Friday is 3 April; the general election is 3 November.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-15',
      '2026-01-19',
      '2026-02-12',
      '2026-02-15',
      '2026-02-16',
      '2026-02-16',
      '2026-03-26',
      '2026-04-02',
      '2026-04-03',
      '2026-04-26',
      '2026-04-27',
      '2026-05-25',
      '2026-06-03',
      '2026-06-14',
      '2026-06-15',
      '2026-07-04',
      '2026-09-07',
      '2026-10-12',
      '2026-11-03',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    // Tuskegee Airmen Commemoration Day from 2025 (ch. 2024-83, in force 1 July 2024); General
    // Election Day only in an even year; no Juneteenth (s. 683.01 does not name it).
    expect(flHolidays(2024).holidays.map((h) => h.name)).not.toContain(
      'Tuskegee Airmen Commemoration Day',
    );
    expect(flHolidays(2025).holidays.find((h) => h.name.startsWith('Tuskegee'))?.date).toBe(
      '2025-03-27',
    );
    expect(flHolidays(2027).holidays.map((h) => h.name)).not.toContain('General Election Day');
    expect(calendar.holidays.map((h) => h.date)).not.toContain('2026-06-19');
    expect(() => flHolidays(2018)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(flStatewidePart.schedules).toEqual([FL_CABINET, FL_SENATE, FL_HOUSE, FL_BIENNIAL]);
    expect(flStatewidePart.trackSets).toEqual([FL_STATE, FL_FEDERAL]);
    for (const id of [...flStatewidePart.schedules, ...flStatewidePart.trackSets]) {
      expect(id).toMatch(/^fl_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^fl_(county|muni|school|court|district|party)_/);
    }
  });

  it('run plans pass the shared check', () => {
    const tracks = ['party_primary', 'independent', 'write_in', 'nonpartisan', null] as const;
    let checked = 0;
    for (const type of flStatewidePart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-01-01');
        if (plan !== null) {
          checked += 1;
          expect(
            () => {
              assertRunPlanTemplate(plan, 'FL');
            },
            `${type} ${String(track)}`,
          ).not.toThrow();
        }
      }
      expect(rules.runPlan(type, 'party_primary', '2019-12-31')).toBeNull();
    }
    // Six office types, each with a party-primary and a no-party plan.
    expect(checked).toBe(12);
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-01-01')).toBeNull();
  });

  const FILER_STEPS = [
    ['check_eligibility', null],
    ['choose_ballot_line', null],
    ['collect_signatures', 'petition_due'],
    ['prepare_declaration', 'closes_on'],
    ['register_committee', 'closes_on'],
    ['pay_filing_fee', 'closes_on'],
    ['file_paperwork', 'closes_on'],
    ['confirm_on_ballot', null],
  ];

  it('run plan for a party-primary filer', () => {
    const plan = rules.runPlan('state-house', 'party_primary', '2026-03-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(FILER_STEPS);
    expect(plan?.state).toBe('FL');
    const committee = plan?.steps.find((s) => s.id === 'register_committee');
    expect(committee?.note?.ruleCitation).toBe('s. 106.021(1)(a), F.S.');
    expect(committee?.note?.quote).toContain('before qualifying for office');
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      's. 99.095(3), F.S.',
    );
  });

  it('run plan for a no-party filer', () => {
    const plan = rules.runPlan('governor', 'independent', '2026-03-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(FILER_STEPS);
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'FL');
    }
    expect(rules.runPlan('governor', 'write_in', '2026-03-01')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's FL row (2028-04-24, computed from statute) and any 2028 date are in no
    // fixture (D-380).
    const text = JSON.stringify([...FL_STATEWIDE_FIXTURES, ...FL_STATEWIDE_FEDERAL_FIXTURES]);
    expect(text).not.toContain('2028-04-24');
    expect(text).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: ref(OFFICE.GOVERNOR), year: 2019 })).toThrow(RangeError);
    expect(rules.contests({ office: office({ schedule: FL_BIENNIAL }), year: 2027 })).toEqual([]);
    expect(rules.contests({ office: office({ schedule: FL_HOUSE }), year: 2029 })).toEqual([]);
  });
});
