import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MO_COUNTIES_FIXTURES,
  MO_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/mo/counties/index.ts';
import {
  COUNTY_CLERK,
  EMERGENCY_SERVICES_BOARD_EVEN,
  EMERGENCY_SERVICES_BOARD_ODD,
  MIDTERM_OFFICES,
  PRESIDENTIAL_OFFICES,
  PRESIDING_COMMISSIONER,
  SHERIFF,
} from '../../__fixtures__/mo/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/mo/counties/offices.ts';
import { TUESDAY } from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type {
  NotYetRolled,
  RuleDeclaration,
  StateSuiteInput,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MO_COUNTY_APRIL_EVEN,
  MO_COUNTY_APRIL_ODD,
  MO_COUNTY_MIDTERM,
  MO_COUNTY_NONPARTISAN,
  MO_COUNTY_PARTISAN,
  MO_COUNTY_PRESIDENTIAL,
  MO_COUNTY_RUN_PLAN_TYPES,
  MO_COUNTY_YEARS_UNSTATED,
  moCountiesPart,
  moPrimaryDay,
} from './counties.ts';

// The family test runs on the federal list (D-950); the state's own holidays are the statewide
// family's.
const rules = partRulesForTest('MO', moCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(MO_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = MO_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// The declaration window opens on the last Tuesday in February (22 to 29) and closes on the last
// Tuesday in March (25 to 31). No Missouri or federal holiday falls on a Tuesday in those ranges:
// Lincoln's Birthday is 12 February, Washington's Birthday the third Monday in February.
const PRIMARY_NEVER_ROLLS =
  'The window opens on the last Tuesday in February (22 to 29) and closes on the last Tuesday in March (25 to 31) (RSMo 115.349); no legal holiday falls on a Tuesday in those ranges, and no section moves these dates.';
// The petition closes on the fifteenth Monday before the general election (the first Tuesday after
// the first Monday in November, 2 to 8 November): a Monday from 26 July to 1 August, when no legal
// holiday falls.
const INDEPENDENT_NEVER_ROLLS =
  'The petition closes on the fifteenth Monday before a general election held 2 to 8 November (RSMo 115.329.1), a Monday from 26 July to 1 August; no legal holiday falls in those days, and no section moves the date.';

const NONPARTISAN_CLOSING_ROLL: NotYetRolled = {
  published: false,
  fields: [{ field: 'closesOn', weekday: TUESDAY }],
  direction: 'next_business_day',
  searchedYears: [2022, 2023, 2024, 2025, 2026, 2027],
  rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-01-01', expected: '2030-01-02' },
  reason:
    'RSMo 115.127.5 closes filing on the fourteenth Tuesday before the April election (2021 text) and the thirteenth (2026 text), moving it to the next day that is not a holiday; the published calendars of 2022 to 2027 all close on a Tuesday, and the first holiday on the thirteenth Tuesday is New Year’s Day 2030',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mo.mo_county_partisan.party_primary',
    trackSet: MO_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: PRIMARY_NEVER_ROLLS },
  },
  {
    id: 'mo.mo_county_partisan.independent',
    trackSet: MO_COUNTY_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: INDEPENDENT_NEVER_ROLLS },
  },
  {
    id: 'mo.mo_county_nonpartisan.nonpartisan',
    trackSet: MO_COUNTY_NONPARTISAN,
    track: 'nonpartisan',
    rolled: NONPARTISAN_CLOSING_ROLL,
  },
];

const suite: StateSuiteInput = {
  state: 'MO',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['www.sos.mo.gov', 'revisor.mo.gov', 'www.stlouis-mo.gov'],
  partisanOfficeTypes: [
    ...new Set([...MIDTERM_OFFICES, ...PRESIDENTIAL_OFFICES].map((o) => o.officeTypeId)),
  ],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('MO', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(fixture, 'tracks'), contest })
    .find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${fixture.templateKey} on ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-08-04', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Missouri counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(moCountiesPart.family).toBe('counties');
    const ids = [...moCountiesPart.schedules, ...moCountiesPart.trackSets];
    expect(ids).toEqual([
      MO_COUNTY_MIDTERM,
      MO_COUNTY_PRESIDENTIAL,
      MO_COUNTY_YEARS_UNSTATED,
      MO_COUNTY_APRIL_EVEN,
      MO_COUNTY_APRIL_ODD,
      MO_COUNTY_PARTISAN,
      MO_COUNTY_NONPARTISAN,
    ]);
    // Each is named by an entry of data/templates/mo/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/mo.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('mo_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MO_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    expect(
      rules
        .filingTracks({ office: office(SHERIFF, 'g'), contest: GENERAL_2026 })
        .map((t) => t.track),
    ).toEqual(['independent', 'write_in']);
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of MO_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'MO');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county commissioner');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'RSMo 115.357.1(2)',
    );
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'RSMo 115.353(3)',
    );
    assertRunPlanTemplate(template, 'MO');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('sheriff', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a sheriff');
    }
    expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.quote).toContain(
      'ten thousand voters, whichever is less',
    );
    assertRunPlanTemplate(template, 'MO');
  });

  it('the 2026 primary filing window', () => {
    // RSMo 115.349: 8:00 a.m. on the last Tuesday in February (24 February 2026) to 5:00 p.m. on
    // the last Tuesday in March (31 March 2026), with the county election authority.
    const track = trackOf(PRESIDING_COMMISSIONER, PRIMARY_2026, 'party_primary');
    expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
      '2026-02-24',
      '2026-03-31',
      '17:00',
    ]);
    expect(track.closesTime?.citation.citation).toBe('RSMo 115.349.1');
    expect(track.whereToFile?.value).toBe('County election authority');
    expect(track.withdrawalDeadline?.value).toBe('2026-05-19');
    expect(track.withdrawalDeadline?.citation.citation).toBe('RSMo 115.359.1');
  });

  it('the last Tuesday in February of a leap year', () => {
    // A rule test of the statute's words, not a fixture: the 2028 primary is 8 August 2028 (the first Monday in August is 7 August)
    // (RSMo 115.121.2), and the last Tuesday in February 2028 is 29 February.
    expect(moPrimaryDay(2028)).toBe('2028-08-08');
    const sheriff = office(SHERIFF, 'leap');
    const [primary] = rules.contests({ office: sheriff, year: 2028 });
    if (primary === undefined) {
      throw new Error('no 2028 contest');
    }
    const track = rules
      .filingTracks({ office: sheriff, contest: primary })
      .find((t) => t.track === 'party_primary');
    expect(track?.opensOn?.value).toBe('2028-02-29');
    expect(track?.closesOn.value).toBe('2028-03-28');
  });

  it('the fee has a petition alternative', () => {
    const track = trackOf(COUNTY_CLERK, PRIMARY_2026, 'party_primary');
    expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
    expect(track.signatures?.value).toEqual({ kind: 'none' });
    expect(track.alternatives).toHaveLength(1);
    expect(track.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
    expect(track.alternatives[0]?.signatures.value).toEqual({
      kind: 'percent_of_votes',
      percent: 1,
      base: 'last_same_office',
    });
    expect(track.alternatives[0]?.signatures.citation.citation).toBe('RSMo 115.357.3');
  });

  it('an independent petition is filed from the day after the last general election', () => {
    // Worked by hand: 8:00 a.m. on 6 November 2024, the day after the 2024 general election, to
    // 5:00 p.m. on the fifteenth Monday before 3 November 2026, which is 27 July 2026.
    const track = trackOf(SHERIFF, GENERAL_2026, 'independent');
    expect([
      track.opensOn?.value,
      track.petitionOpens?.value,
      track.closesOn.value,
      track.petitionDue?.value,
      track.withdrawalDeadline?.value,
    ]).toEqual(['2024-11-06', '2024-11-06', '2026-07-27', '2026-07-27', '2026-08-18']);
    expect(track.withdrawalDeadline?.citation.citation).toBe('RSMo 115.359.1');
    expect(track.signatures?.value).toEqual({ kind: 'fixed', count: 10_000 });
    expect(track.fee?.value).toEqual({ kind: 'none' });
  });

  it('a write-in declaration closes on the second Friday before the election', () => {
    // Worked by hand: the Friday immediately before Tuesday 3 November 2026 is 30 October; the
    // second is 23 October, at 5:00 p.m.
    const track = trackOf(SHERIFF, GENERAL_2026, 'write_in');
    expect([track.closesOn.value, track.closesTime?.value]).toEqual(['2026-10-23', '17:00']);
    expect(
      rules
        .filingTracks({ office: office(SHERIFF, 'p'), contest: PRIMARY_2026 })
        .map((t) => t.track),
    ).toEqual(['party_primary']);
  });

  it('each schedule elects in its statutory years', () => {
    const clerk = office(COUNTY_CLERK, 'mid');
    expect(refs(rules.contests({ office: clerk, year: 2026 }))).toEqual([
      { date: '2026-08-04', kind: 'primary', party: 'republican' },
      { date: '2026-08-04', kind: 'primary', party: 'democratic' },
      { date: '2026-08-04', kind: 'primary', party: 'libertarian' },
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    // The 2022 primary also carried the Constitution Party's ballot (official primary results).
    expect(rules.contests({ office: clerk, year: 2022 }).map((c) => c.party)).toEqual([
      'republican',
      'democratic',
      'libertarian',
      'constitution',
      null,
    ]);
    expect(rules.contests({ office: clerk, year: 2028 })).toEqual([]);
    expect(rules.contests({ office: clerk, year: 2027 })).toEqual([]);
    const sheriff = office(SHERIFF, 'pres');
    expect(rules.contests({ office: sheriff, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: sheriff, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-08-08',
      '2028-08-08',
      '2028-08-08',
      '2028-11-07',
    ]);
    const unstated = { ...office(SHERIFF, 'unstated'), schedule: MO_COUNTY_YEARS_UNSTATED };
    for (const year of [2024, 2026, 2027, 2028]) {
      expect(rules.contests({ office: unstated, year })).toEqual([]);
    }
    const nonpartisan = { ...office(PRESIDING_COMMISSIONER, 'clay'), partisan: false };
    expect(refs(rules.contests({ office: nonpartisan, year: 2026 }))).toEqual([
      { date: '2026-08-04', kind: 'primary', party: null },
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    expect(rules.contests({ office: nonpartisan, year: 2026 })[0]?.electsOutright).toBe(true);
  });

  it('nonpartisan April county emergency services boards follow RSMo 115.121.3 and 115.127.5', () => {
    const evenBoard = office(EMERGENCY_SERVICES_BOARD_EVEN, 'even-board');
    const oddBoard = office(EMERGENCY_SERVICES_BOARD_ODD, 'odd-board');
    expect(refs(rules.contests({ office: evenBoard, year: 2026 }))).toEqual([
      { date: '2026-04-07', kind: 'general', party: null },
    ]);
    expect(refs(rules.contests({ office: evenBoard, year: 2027 }))).toEqual([]);
    expect(refs(rules.contests({ office: oddBoard, year: 2026 }))).toEqual([]);
    expect(refs(rules.contests({ office: oddBoard, year: 2027 }))).toEqual([
      { date: '2027-04-06', kind: 'general', party: null },
    ]);

    const track2027 = trackOf(
      EMERGENCY_SERVICES_BOARD_ODD,
      { date: '2027-04-06', kind: 'general', party: null },
      'nonpartisan',
    );
    expect([
      track2027.opensOn?.value,
      track2027.closesOn.value,
      track2027.closesTime?.value,
      track2027.withdrawalDeadline?.value,
    ]).toEqual(['2026-12-15', '2027-01-05', '17:00', '2027-02-09']);
    expect(track2027.fee?.value).toEqual({ kind: 'none' });
    expect(track2027.whereToFile?.value).toBe('County election authority');

    const nonpartisanPlan = rules.runPlan('county-row-other', 'nonpartisan', '2026-12-20');
    expect(nonpartisanPlan).not.toBeNull();
    if (nonpartisanPlan !== null) {
      assertRunPlanTemplate(nonpartisanPlan, 'MO');
    }
  });

  it('county pay keys on assessed valuation: countyPay gives no amount', () => {
    expect(moCountiesPart.countyPay).toBeDefined();
    expect(rules.countyPay({ office: office(SHERIFF, 'pay'), year: 2026 })).toBeNull();
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(SHERIFF, 'other'), schedule: 'mo_other' };
    expect(() =>
      moCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({ office: office(SHERIFF, 'cert'), contest: GENERAL_2026 }),
    ).not.toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml gives Missouri's first 2028 window as 2027-12-14, computed from statute;
    // no fixture holds it or any 2028 date (D-380).
    const text = JSON.stringify(MO_COUNTIES_FIXTURES);
    expect(text.includes('2027-12-14')).toBe(false);
    expect(text.includes('2028-')).toBe(false);
  });
});
