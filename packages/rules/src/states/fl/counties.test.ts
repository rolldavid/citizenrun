import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  FL_COUNTIES_FIXTURES,
  FL_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/fl/counties/index.ts';
import {
  COLLIER_COMMISSIONER_DISTRICT_1,
  COLLIER_COMMISSIONER_DISTRICT_2,
  LIBERTY_SHERIFF,
  MIAMI_DADE_COMMISSIONER_DISTRICT_1,
  MIAMI_DADE_COMMISSIONER_DISTRICT_2,
  MIAMI_DADE_MAYOR,
  MIAMI_DADE_PROPERTY_APPRAISER,
  PARTISAN_FIXTURE_OFFICES,
  STATE_ATTORNEY_11,
  STATE_ATTORNEY_20,
} from '../../__fixtures__/fl/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/fl/counties/offices.ts';
import { evaluateFee, evaluateSignatures } from '../../evaluate.ts';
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
import { flCountyPay } from '../fl-county-pay.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FL_COUNTY_MIAMI_DADE,
  FL_COUNTY_PARTISAN,
  FL_COUNTY_RUN_PLAN_TYPES,
  FL_COUNTY_STATE_ATTORNEY,
  flCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (D-951); the state's own holidays are the statewide
// family's.
const rules = partRulesForTest('FL', flCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(FL_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = FL_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// s. 99.061 counts every day back from the Tuesday primary (s. 100.061): the 71st and 67th days are
// a Monday and a Friday between June 6 and June 16, the 120th and 116th a Monday and a Friday
// between April 18 and April 28, and the petition deadline of s. 99.095(3), 28 days before the
// first, a Monday between May 9 and 15 or between March 21 and 27. Miami-Dade's 84th and 70th days
// are Tuesdays between May 24 and 30 and between June 7 and 13. No federal holiday falls on those
// days, so no published year can show a roll.
const NEVER_ROLLS =
  'Every day is counted back from the Tuesday primary eleven weeks before the general election (s. 100.061): Mondays and Fridays from June 6 to 16, April 18 to 28, May 9 to 15 and March 21 to 27, and Miami-Dade Tuesdays from May 24 to 30 and June 7 to 13, which no federal holiday reaches.';

function declare(
  trackSet: string,
  track: TrackKind,
  fields: readonly ('opensOn' | 'closesOn' | 'petitionDue')[],
): RuleDeclaration {
  return {
    id: `fl.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { never: true, fields, reason: NEVER_ROLLS },
  };
}

const WITH_PETITION = ['opensOn', 'closesOn', 'petitionDue'] as const;
const declaredRules: readonly RuleDeclaration[] = [
  declare(FL_COUNTY_PARTISAN, 'party_primary', WITH_PETITION),
  declare(FL_COUNTY_PARTISAN, 'independent', WITH_PETITION),
  declare(FL_COUNTY_PARTISAN, 'write_in', ['opensOn', 'closesOn']),
  declare(FL_COUNTY_STATE_ATTORNEY, 'party_primary', WITH_PETITION),
  declare(FL_COUNTY_STATE_ATTORNEY, 'independent', WITH_PETITION),
  declare(FL_COUNTY_STATE_ATTORNEY, 'write_in', ['opensOn', 'closesOn']),
  declare(FL_COUNTY_MIAMI_DADE, 'nonpartisan', WITH_PETITION),
];

const suite: StateSuiteInput = {
  state: 'FL',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['www.leg.state.fl.us', 'dos.fl.gov', 'flsenate.gov', 'miamidade.gov'],
  partisanOfficeTypes: [...new Set(PARTISAN_FIXTURE_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('FL', fixture, id);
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
  const found = FL_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases).find((c) => c.id === id);
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

const PRIMARY_2026 = { date: '2026-08-18', kind: 'primary', party: 'republican' } as const;
const GENERAL_2026 = { date: '2026-11-03', kind: 'general', party: null } as const;

const STEPS = [
  ['check_eligibility', 'always', null],
  ['choose_ballot_line', 'partisan', null],
  ['collect_signatures', 'signatures', 'petition_due'],
  ['prepare_declaration', 'always', 'closes_on'],
  ['pay_filing_fee', 'fee', 'closes_on'],
  ['file_paperwork', 'always', 'closes_on'],
  ['confirm_on_ballot', 'always', null],
];

describe('Florida counties family rules', () => {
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
    expect(flCountiesPart.family).toBe('counties');
    const ids = [...flCountiesPart.schedules, ...flCountiesPart.trackSets];
    expect(new Set(ids)).toEqual(
      new Set([FL_COUNTY_PARTISAN, FL_COUNTY_STATE_ATTORNEY, FL_COUNTY_MIAMI_DADE]),
    );
    // Each id is named by an entry of data/templates/fl/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/fl.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('fl_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of FL_COUNTIES_FIXTURES) {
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
    expect(flCountiesPart.runPlanOfficeTypes).toEqual(FL_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of FL_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent', 'nonpartisan'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'FL');
          }).not.toThrow();
        }
      }
    }
    expect(rules.runPlan('sheriff', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('county-executive', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county commissioner');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(STEPS);
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      's. 99.095(2)(a), F.S.',
    );
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      's. 99.092(1), F.S.',
    );
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      's. 99.061(2), F.S.',
    );
    expect(template.steps.some((s) => s.id === 'register_committee')).toBe(false);
    assertRunPlanTemplate(template, 'FL');
  });

  it('run plan for a no-party filer', () => {
    const template = rules.runPlan('county-commission', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no no-party run plan for a county commissioner');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(STEPS);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      's. 99.0955(1), F.S.',
    );
    assertRunPlanTemplate(template, 'FL');
    // A state attorney qualifies with the Department of State.
    const attorney = rules.runPlan('district-attorney', 'independent', '2026-01-15');
    expect(attorney?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      's. 99.061(1), F.S.',
    );
  });

  it('run plan for a Miami-Dade nonpartisan filer', () => {
    const template = rules.runPlan('county-executive', 'nonpartisan', '2026-01-15');
    if (template === null) {
      throw new Error('no nonpartisan run plan for a county executive');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(STEPS);
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Miami-Dade County Home Rule Charter, s. 3.04(B)',
    );
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note).toBeNull();
    assertRunPlanTemplate(template, 'FL');
  });

  it('two qualifying periods', () => {
    // The 2026 primary of a county office and of the 20th circuit's state attorney: each office's
    // tracks equal its period on the Division's 2026 qualifying page.
    const county = caseOf('fl-2026-collier-commissioner-district-4-primary').expect[0];
    const commissioner = trackOf(COLLIER_COMMISSIONER_DISTRICT_2, PRIMARY_2026, 'party_primary');
    expect([
      commissioner.opensOn?.value,
      commissioner.closesOn.value,
      commissioner.petitionDue?.value,
    ]).toEqual([county?.opensOn, county?.closesOn, county?.petitionDue]);
    expect(commissioner.closesOn.citation.citation).toBe('s. 99.061(2), F.S.');
    expect(commissioner.whereToFile?.value).toBe('The supervisor of elections of the county');
    const published = caseOf('fl-2026-state-attorney-20-primary').expect[0];
    const attorney = trackOf(STATE_ATTORNEY_20, PRIMARY_2026, 'party_primary');
    expect(attorney.petitionDue?.citation.sourceUrl).toBe(
      'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0000-0099/0099/Sections/0099.095.html',
    );
    expect([attorney.opensOn?.value, attorney.closesOn.value, attorney.petitionDue?.value]).toEqual(
      [published?.opensOn, published?.closesOn, published?.petitionDue],
    );
    expect(attorney.closesOn.citation.citation).toBe('s. 99.061(1), F.S.');
    expect(attorney.whereToFile?.value).toBe('The Department of State');
  });

  it('qualifying closes at noon', () => {
    for (const fixture of FL_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          expect(track.closesTime?.value, fixtureCase.id).toBe('12:00');
          expect(track.closesTime?.citation.quote, fixtureCase.id).toMatch(/noon/);
        }
      }
    }
  });

  it('the fee is the cited share of pay', () => {
    // s. 99.092(1): the filing fee of 3 percent, the election assessment of 1 percent and the
    // party assessment of 2 percent of the annual salary; 6 percent of $100,000 is $6,000 and
    // 4 percent is $4,000. A write-in candidate pays none.
    const paid = { ...office(LIBERTY_SHERIFF, 'fee'), payAnnualCents: 10_000_000 };
    const party = rules
      .filingTracks({
        office: paid,
        contest: { date: '2024-08-20', kind: 'primary', party: 'democratic' },
      })
      .find((track) => track.track === 'party_primary');
    const general = rules.filingTracks({
      office: paid,
      contest: { date: '2024-11-05', kind: 'general', party: null },
    });
    const independent = general.find((track) => track.track === 'independent');
    const writeIn = general.find((track) => track.track === 'write_in');
    if (party?.fee == null || independent?.fee == null || writeIn?.fee == null) {
      throw new Error('a fee is missing');
    }
    expect(evaluateFee(party.fee.value, paid)).toBe(600_000);
    expect(evaluateFee(independent.fee.value, paid)).toBe(400_000);
    expect(evaluateFee(writeIn.fee.value, paid)).toBe(0);
    expect(party.fee.citation.quote).toContain('The amount of the party assessment is 2 percent');
    // Miami-Dade's charter fee and the election assessment sit in two sections: no fee is given.
    expect(
      trackOf(MIAMI_DADE_MAYOR, { date: '2024-08-20', kind: 'primary', party: null }, 'nonpartisan')
        .fee,
    ).toBeNull();
  });

  it('the petition is an alternative', () => {
    const party = trackOf(COLLIER_COMMISSIONER_DISTRICT_2, PRIMARY_2026, 'party_primary');
    expect(party.alternatives).toHaveLength(1);
    const [alternative] = party.alternatives;
    expect(alternative?.kind).toBe('petition_in_lieu_of_fee');
    expect(alternative?.signatures.value).toEqual({ kind: 'percent_of_registered', percent: 1 });
    expect(alternative?.signatures.citation.citation).toBe('s. 99.095(2)(a), F.S.');
    if (alternative !== undefined) {
      expect(
        evaluateSignatures(alternative.signatures.value, {
          office: office(COLLIER_COMMISSIONER_DISTRICT_2, 's'),
        }),
      ).toBeNull();
    }
    expect(party.signatures?.value).toEqual({ kind: 'none' });
  });

  it('write-in candidates qualify in the same period', () => {
    const general = rules.filingTracks({
      office: office(COLLIER_COMMISSIONER_DISTRICT_2, 'write-in'),
      contest: GENERAL_2026,
    });
    const independent = general.find((track) => track.track === 'independent');
    const writeIn = general.find((track) => track.track === 'write_in');
    expect([writeIn?.opensOn?.value, writeIn?.closesOn.value]).toEqual([
      independent?.opensOn?.value,
      independent?.closesOn.value,
    ]);
    expect(writeIn?.closesOn.citation.citation).toBe('s. 99.061(4)(a), F.S.');
    expect(writeIn?.alternatives).toEqual([]);
    expect(writeIn?.petitionDue).toBeNull();
  });

  it('a majority can decide a Miami-Dade charter office at the primary', () => {
    const contests = rules.contests({
      office: office(MIAMI_DADE_COMMISSIONER_DISTRICT_2, 'm'),
      year: 2026,
    });
    expect(refs(contests)).toEqual([
      { date: '2026-08-18', kind: 'primary', party: null },
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    expect(contests.map((c) => c.electsOutright)).toEqual([true, false]);
    expect(contests[1]?.dateCitation.citation).toBe(
      'Miami-Dade County Home Rule Charter, s. 3.01(B)',
    );
    // The runoff at the general election takes no filing.
    expect(
      rules.filingTracks({
        office: office(MIAMI_DADE_COMMISSIONER_DISTRICT_2, 'm'),
        contest: GENERAL_2026,
      }),
    ).toEqual([]);
    const appraiser = rules.contests({
      office: office(MIAMI_DADE_PROPERTY_APPRAISER, 'a'),
      year: 2024,
    });
    expect(appraiser[1]?.dateCitation.citation).toBe(
      'Miami-Dade County Home Rule Charter, s. 5.04(A)',
    );
  });

  it('the primary nominates by plurality: no runoff contest', () => {
    const contests = rules.contests({ office: office(LIBERTY_SHERIFF, 'p'), year: 2024 });
    expect(refs(contests)).toEqual([
      { date: '2024-08-20', kind: 'primary', party: 'democratic' },
      { date: '2024-08-20', kind: 'primary', party: 'republican' },
      { date: '2024-11-05', kind: 'general', party: null },
    ]);
    expect(contests.every((c) => !c.electsOutright)).toBe(true);
    expect(contests[0]?.dateCitation.quote).toContain('highest number of votes');
    expect(rules.contests({ office: office(LIBERTY_SHERIFF, 'p'), year: 2025 })).toEqual([]);
  });

  it('county commissioners are elected in their districts’ years', () => {
    // s. 100.041(2)(a): odd-numbered districts in years that are multiples of 4, even-numbered
    // districts in the other even years; Miami-Dade's charter s. 3.01(A): even districts from 1994
    // and odd districts from 1996, every four years.
    const pairs: readonly [FixtureOffice, readonly number[], readonly number[]][] = [
      [COLLIER_COMMISSIONER_DISTRICT_1, [2024, 2028], [2022, 2026]],
      [COLLIER_COMMISSIONER_DISTRICT_2, [2022, 2026, 2030], [2024, 2028]],
      [MIAMI_DADE_COMMISSIONER_DISTRICT_1, [2024, 2028], [2022, 2026]],
      [MIAMI_DADE_COMMISSIONER_DISTRICT_2, [2022, 2026], [2024, 2028]],
    ];
    for (const [fixture, elected, notElected] of pairs) {
      for (const year of elected) {
        expect(
          rules.contests({ office: office(fixture, 'y'), year }).length,
          `${fixture.templateKey} ${String(year)}`,
        ).toBeGreaterThan(0);
      }
      for (const year of notElected) {
        expect(
          rules.contests({ office: office(fixture, 'y'), year }),
          `${fixture.templateKey} ${String(year)}`,
        ).toEqual([]);
      }
    }
  });

  it('keeps the office-specific recipient and the separate write-in deadline evidence', () => {
    const general = { date: '2028-11-07', kind: 'general', party: null } as const;
    for (const [candidate, recipient, subsection] of [
      [LIBERTY_SHERIFF, 'The supervisor of elections of the county', '(2)'],
      [STATE_ATTORNEY_11, 'The Department of State', '(1)'],
    ] as const) {
      const t = trackOf(candidate, general, 'write_in');
      expect(t.whereToFile?.value).toBe(recipient);
      expect(t.whereToFile?.citation.citation).toContain('99.061' + subsection);
      expect(t.whereToFile?.citation.quote).toContain(recipient.slice(4));
      expect(t.closesOn.citation.citation).toBe('s. 99.061(4)(a), F.S.');
      expect(t.fee?.value).toEqual({ kind: 'none' });
    }
    expect(
      trackOf(COLLIER_COMMISSIONER_DISTRICT_2, GENERAL_2026, 'write_in').whereToFile?.value,
    ).toBe('The qualifying officer');
  });

  it('the 2028 cycle, worked by hand', () => {
    // s. 100.031: November 7, 2028; s. 100.061: eleven weeks before, August 22. s. 99.061: noon of
    // the 120th day (April 24) to noon of the 116th (April 28) for a state attorney, the 71st
    // (June 12) to the 67th (June 16) for a county office; s. 99.095(3): petitions 28 days before
    // qualifying opens, March 27 and May 15. Miami-Dade: the 84th day (May 30) to noon of the 70th
    // (June 13).
    const attorney = trackOf(
      STATE_ATTORNEY_11,
      { date: '2028-08-22', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([attorney.opensOn?.value, attorney.closesOn.value, attorney.petitionDue?.value]).toEqual(
      ['2028-04-24', '2028-04-28', '2028-03-27'],
    );
    const sheriff = trackOf(
      LIBERTY_SHERIFF,
      { date: '2028-11-07', kind: 'general', party: null },
      'independent',
    );
    expect([sheriff.opensOn?.value, sheriff.closesOn.value, sheriff.petitionDue?.value]).toEqual([
      '2028-06-12',
      '2028-06-16',
      '2028-05-15',
    ]);
    const mayor = trackOf(
      MIAMI_DADE_MAYOR,
      { date: '2028-08-22', kind: 'primary', party: null },
      'nonpartisan',
    );
    expect([mayor.opensOn?.value, mayor.closesOn.value]).toEqual(['2028-05-30', '2028-06-13']);
  });

  it('county pay is chapter 145’s formula', () => {
    // The part gives flCountyPay's answer: Liberty County's sheriff in fiscal year 2026-27, and
    // null for a charter county's officer (s. 145.012) and for a public defender.
    const sheriff = office(LIBERTY_SHERIFF, 'pay');
    const paid = rules.countyPay({ office: sheriff, year: 2026 });
    expect(paid).not.toBeNull();
    expect(paid).toEqual(flCountyPay({ office: sheriff, year: 2026 }));
    expect(paid?.citation.citation).toContain('145.071(1)');
    expect(
      rules.countyPay({ office: office(MIAMI_DADE_COMMISSIONER_DISTRICT_2, 'pay'), year: 2026 }),
    ).toBeNull();
    expect(rules.countyPay({ office: office(STATE_ATTORNEY_11, 'pay'), year: 2026 })).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // D-380: Florida's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of FL_COUNTIES_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2028-04-24');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });

  it('answers only its own ids and served years', () => {
    const other = { ...office(LIBERTY_SHERIFF, 'other'), schedule: 'fl_other' };
    expect(() =>
      flCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(LIBERTY_SHERIFF, 'early'), year: 2018 })).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({ office: office(LIBERTY_SHERIFF, 'cert'), contest: GENERAL_2026 }),
    ).not.toBeNull();
  });
});
