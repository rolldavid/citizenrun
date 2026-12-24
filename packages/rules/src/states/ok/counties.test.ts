import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  OK_COUNTIES_FIXTURES,
  OK_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ok/counties/index.ts';
import {
  CIMARRON_SHERIFF,
  DISTRICT_ATTORNEY_14,
  OKLAHOMA_COUNTY_ASSESSOR,
  OKLAHOMA_COUNTY_CLERK,
  PARTISAN_FIXTURE_OFFICES,
  TULSA_COMMISSIONER_DISTRICT_1,
  TULSA_COMMISSIONER_DISTRICT_2,
} from '../../__fixtures__/ok/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ok/counties/offices.ts';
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
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { OK_COUNTY_PARTISAN, OK_COUNTY_RUN_PLAN_TYPES, okCountiesPart } from './counties.ts';

// The family test runs on the federal list (D-951); the state's own holidays are the statewide
// family's.
const rules = partRulesForTest('OK', okCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(OK_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = OK_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// 26 O.S. § 5-110 fixes the period from the first (before Laws 2023, c. 329, the second) Wednesday
// of April to the next Friday: always weekdays, and no Oklahoma holiday of 25 O.S. § 82.1 and no
// federal holiday falls in April, so no published year can show a roll (§ 3-101).
const NEVER_ROLLS =
  'The filing period runs from a Wednesday in the first half of April to the Friday after it (26 O.S. § 5-110): always weekdays, and neither 25 O.S. § 82.1 nor the federal list holds a holiday in April, so the next-business-day rule of 26 O.S. § 3-101 never moves it.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ok.ok_county_partisan.party_primary',
    trackSet: OK_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS },
  },
  {
    id: 'ok.ok_county_partisan.independent',
    trackSet: OK_COUNTY_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS },
  },
];

const suite: StateSuiteInput = {
  state: 'OK',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['oklahoma.gov', 'oklegislature.gov'],
  partisanOfficeTypes: [...new Set(PARTISAN_FIXTURE_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('OK', fixture, id);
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

function caseOf(id: string): RulesFixture['cases'][number] {
  const found = OK_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases).find((c) => c.id === id);
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

/** Each party's primary and runoff primary and the general election, in date order. */
function electedYear(primary: string, runoff: string, general: string): ContestRef[] {
  const parties = ['democratic', 'libertarian', 'republican'];
  return [
    ...parties.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    ...parties.map((party): ContestRef => ({ date: runoff, kind: 'primary_runoff', party })),
    { date: general, kind: 'general', party: null },
  ];
}

const STEPS = [
  ['check_eligibility', 'always', null],
  ['choose_ballot_line', 'partisan', null],
  ['collect_signatures', 'signatures', 'closes_on'],
  ['prepare_declaration', 'always', 'closes_on'],
  ['pay_filing_fee', 'fee', 'closes_on'],
  ['file_paperwork', 'always', 'closes_on'],
  ['confirm_on_ballot', 'always', null],
];

describe('Oklahoma counties family rules', () => {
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
    expect(okCountiesPart.family).toBe('counties');
    const ids = [...okCountiesPart.schedules, ...okCountiesPart.trackSets];
    expect(ids).toEqual([OK_COUNTY_PARTISAN, OK_COUNTY_PARTISAN]);
    // Each id is named by an entry of data/templates/ok/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/ok.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('ok_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of OK_COUNTIES_FIXTURES) {
      for (const contest of fixture.contests) {
        for (const ref of contest.expect) {
          const kinds = rules
            .filingTracks({ office: office(contest.office, contest.id), contest: ref })
            .map((track) => track.track);
          expect(new Set(kinds).size, `${contest.id} ${ref.date}`).toBe(kinds.length);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(okCountiesPart.runPlanOfficeTypes).toEqual(OK_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of OK_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'OK');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-clerk', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county clerk');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(STEPS);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      '26 O.S. § 5-104',
    );
    // The petition goes in with the declaration, so its step is anchored on the close of filing.
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      '26 O.S. § 5-112(A)',
    );
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note?.quote).toBe(
      'for candidates for county office, Three Hundred Dollars ($300.00)',
    );
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      '26 O.S. § 5-103',
    );
    expect(template.steps.some((s) => s.id === 'register_committee')).toBe(false);
    assertRunPlanTemplate(template, 'OK');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('county-clerk', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a county clerk');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(STEPS);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    assertRunPlanTemplate(template, 'OK');
    // A district attorney's plan names the State Election Board and the $500 fee.
    const attorney = rules.runPlan('district-attorney', 'independent', '2026-01-15');
    expect(attorney?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      '26 O.S. § 5-112(A)(2)(h)',
    );
    expect(attorney?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      '19 O.S. § 215.1',
    );
  });

  it('the April filing period', () => {
    // A county clerk's tracks on the 2026 primary and general equal the 2026 packet's: the county
    // clerk is elected in 2024 and 2028 (19 O.S. § 131(A)), so the fixture's case is the assessor's,
    // whose period is the same.
    const published = caseOf('ok-2026-oklahoma-county-assessor-primary').expect[0];
    const party = trackOf(
      OKLAHOMA_COUNTY_CLERK,
      { date: '2026-06-16', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect([party.opensOn?.value, party.closesOn.value, party.closesTime?.value]).toEqual([
      published?.opensOn,
      published?.closesOn,
      published?.closesTime,
    ]);
    expect(party.closesTime?.citation.quote).toContain('5:00 p.m.');
    expect(party.closesOn.citation.citation).toBe('26 O.S. § 5-110');
    expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 30_000 });
    expect(party.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'percent_of_registered', percent: 2 }],
    ]);
    expect(party.whereToFile?.value).toBe('The secretary of the county election board');
    const independent = trackOf(
      OKLAHOMA_COUNTY_CLERK,
      { date: '2026-11-03', kind: 'general', party: null },
      'independent',
    );
    expect([
      independent.opensOn?.value,
      independent.closesOn.value,
      independent.closesTime?.value,
      independent.withdrawalDeadline?.value,
    ]).toEqual(['2026-04-01', '2026-04-03', '17:00', '2026-08-28']);
  });

  it('the 2022 period opened on the second Wednesday, before Laws 2023, c. 329', () => {
    const party = trackOf(
      TULSA_COMMISSIONER_DISTRICT_1,
      { date: '2022-06-28', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2022-04-13', '2022-04-15']);
    expect(party.closesOn.citation.citation).toBe('26 O.S. § 5-110, before Laws 2023, c. 329');
  });

  it('the runoff follows the primary', () => {
    // From the 2026 packet: each party's primary on June 16, its runoff primary on August 25 and
    // the general election on November 3, none electing outright.
    const contests = rules.contests({ office: office(OKLAHOMA_COUNTY_ASSESSOR, 'r'), year: 2026 });
    expect(refs(contests)).toEqual(electedYear('2026-06-16', '2026-08-25', '2026-11-03'));
    expect(contests.every((c) => !c.electsOutright)).toBe(true);
    expect(contests.find((c) => c.kind === 'primary')?.dateCitation.citation).toBe(
      '26 O.S. § 1-102',
    );
    expect(contests.find((c) => c.kind === 'primary_runoff')?.dateCitation.citation).toBe(
      '26 O.S. § 1-103',
    );
    // 2022: the last Tuesday in June, before Laws 2023, c. 329.
    const in2022 = rules.contests({ office: office(OKLAHOMA_COUNTY_ASSESSOR, 'r'), year: 2022 });
    expect(in2022[0]?.date).toBe('2022-06-28');
    expect(in2022[0]?.dateCitation.citation).toBe('26 O.S. § 1-102, before Laws 2023, c. 329');
    expect(rules.contests({ office: office(OKLAHOMA_COUNTY_ASSESSOR, 'r'), year: 2027 })).toEqual(
      [],
    );
  });

  it('a runoff takes no filing', () => {
    const runoffs = rules
      .contests({ office: office(OKLAHOMA_COUNTY_ASSESSOR, 'runoff'), year: 2026 })
      .filter((c) => c.kind === 'primary_runoff');
    expect(runoffs).toHaveLength(3);
    for (const contest of runoffs) {
      expect(
        rules.filingTracks({ office: office(OKLAHOMA_COUNTY_ASSESSOR, 'runoff'), contest }),
        String(contest.party),
      ).toEqual([]);
    }
  });

  it('write-in follows the code', () => {
    // 26 O.S. § 7-127(1): "If the name of any person is written on a ballot, the name shall not be
    // counted", so no contest of ok_county_partisan has a write_in track.
    for (const fixture of OK_COUNTIES_FIXTURES) {
      for (const contest of fixture.contests) {
        for (const ref of contest.expect) {
          const kinds = rules
            .filingTracks({ office: office(contest.office, contest.id), contest: ref })
            .map((track) => track.track);
          expect(kinds, `${contest.id} ${ref.date}`).not.toContain('write_in');
        }
      }
    }
  });

  it('county commissioners are elected in their districts’ years', () => {
    // 19 O.S. § 131(C): districts one and three from 1990 and district two from 1996, every four
    // years, so 2022, 2026 and 2030 for district one and 2024 and 2028 for district two.
    const one = office(TULSA_COMMISSIONER_DISTRICT_1, 'keyed');
    const two = office(TULSA_COMMISSIONER_DISTRICT_2, 'keyed');
    for (const year of [2022, 2026, 2030]) {
      expect(rules.contests({ office: one, year }).length, String(year)).toBe(7);
      expect(rules.contests({ office: two, year }), String(year)).toEqual([]);
    }
    for (const year of [2024, 2028]) {
      expect(rules.contests({ office: one, year }), String(year)).toEqual([]);
      expect(rules.contests({ office: two, year }).length, String(year)).toBe(7);
    }
    const general = rules.contests({ office: two, year: 2028 }).find((c) => c.kind === 'general');
    expect(general?.date).toBe('2028-11-07');
    expect(general?.dateCitation.quote).toContain('November 1996');
  });

  it('the 2028 cycle, worked by hand', () => {
    // § 5-110: the first Wednesday of April 2028 is April 5, the Friday after it April 7; § 5-115:
    // the second business day after it, Tuesday April 11. § 1-102: the third Tuesday in June,
    // June 20; § 1-103: the fourth Tuesday of August, August 22; § 5-116.1: the Friday after it,
    // August 25. § 1-101: November 7.
    const sheriff = office(CIMARRON_SHERIFF, '2028');
    expect(refs(rules.contests({ office: sheriff, year: 2028 }))).toEqual(
      electedYear('2028-06-20', '2028-08-22', '2028-11-07'),
    );
    const party = trackOf(
      CIMARRON_SHERIFF,
      { date: '2028-06-20', kind: 'primary', party: 'libertarian' },
      'party_primary',
    );
    expect([party.opensOn?.value, party.closesOn.value, party.withdrawalDeadline?.value]).toEqual([
      '2028-04-05',
      '2028-04-07',
      '2028-04-11',
    ]);
    const independent = trackOf(
      CIMARRON_SHERIFF,
      { date: '2028-11-07', kind: 'general', party: null },
      'independent',
    );
    expect(independent.withdrawalDeadline?.value).toBe('2028-08-25');
  });

  it('a filing day on a holiday moves to the next business day', () => {
    // § 3-101(C), on a calendar holding a holiday on the first day of the 2026 period: that day
    // moves to Thursday April 2. No published year shows a roll (the declarations above).
    const holidays = (year: number) => ({
      state: 'OK',
      year,
      holidays:
        year === 2026
          ? [
              {
                date: '2026-04-01',
                name: 'test holiday',
                citation: {
                  citation: 'test',
                  sourceUrl: 'https://oklahoma.gov/',
                  quote: 'test',
                  validFrom: '2026-01-01',
                  validTo: null,
                },
              },
            ]
          : [],
    });
    const [track] = okCountiesPart.filingTracks(
      {
        office: office(OKLAHOMA_COUNTY_ASSESSOR, 'roll'),
        contest: { date: '2026-06-16', kind: 'primary', party: 'republican' },
      },
      holidays,
    );
    expect([track?.opensOn?.value, track?.closesOn.value]).toEqual(['2026-04-02', '2026-04-03']);
  });

  it('district attorneys file with the State Election Board for $500', () => {
    const party = trackOf(
      DISTRICT_ATTORNEY_14,
      { date: '2026-06-16', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 50_000 });
    expect(party.fee?.citation.citation).toBe('26 O.S. § 5-112(A)(2)(h)');
    expect(party.whereToFile?.value).toBe('The Secretary of the State Election Board');
    expect(party.whereToFile?.citation.citation).toBe('19 O.S. § 215.1');
  });

  it('no closing hour without a source', () => {
    for (const fixture of OK_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.value, fixtureCase.id).toBe('17:00');
            expect(track.closesTime.citation.quote, fixtureCase.id).toMatch(/5:00 p\.m\./);
          }
        }
      }
    }
  });

  it('county pay is left to each county: the part gives no countyPay', () => {
    // 19 O.S. § 180.62(B): the board sets the salaries within the limits allowed by law, and
    // § 180.63 adds increments by gross assessed valuation; so `county_pay` is local (D-317).
    expect(okCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: office(CIMARRON_SHERIFF, 'pay'), year: 2026 })).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // D-380: Oklahoma's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of OK_COUNTIES_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2027-12-06');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });

  it('answers only its own ids and served years', () => {
    const other = { ...office(CIMARRON_SHERIFF, 'other'), schedule: 'ok_other' };
    expect(() =>
      okCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(CIMARRON_SHERIFF, 'early'), year: 2020 })).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({
        office: office(CIMARRON_SHERIFF, 'cert'),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });
});
