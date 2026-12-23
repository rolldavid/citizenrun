// Wyoming's counties family part, run alone on the federal holiday list (D-950; README "Rules
// parts" item 4). Every expected date is worked by hand from the cited sections and the published
// calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  WY_COUNTIES_FIXTURES,
  WY_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/wy/counties/index.ts';
import {
  CLERK,
  COMMISSION_A,
  COMMISSION_B,
  COMMISSION_FIVE,
  DISTRICT_ATTORNEY,
  OFFICERS_YEAR,
  SHERIFF,
  TREASURER,
} from '../../__fixtures__/wy/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/wy/counties/offices.ts';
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
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  WY_COUNTY_COMMISSION,
  WY_COUNTY_OFFICERS,
  WY_COUNTY_PARTISAN,
  WY_COUNTY_RUN_PLAN_TYPES,
  wyCountiesPart,
} from './counties.ts';

const rules = partRulesForTest('WY', wyCountiesPart);

/**
 * One declaration per (track set, track) the fixtures exercise. The primary is the first Tuesday
 * after the third Monday in August (August 16 to 22), so the application opens 96 days before it on
 * a Thursday, May 12 to 18, and closes 81 days before it on a Friday, May 27 to June 2. The general
 * is the Tuesday after the first Monday in November (November 2 to 8), so the independent petition
 * is due seventy-one days before it on a Monday, August 23 to 29. Neither the federal list nor
 * W.S. 8-4-101 names a holiday on any of those days (Memorial Day is the last Monday in May, Labor
 * Day the first Monday in September), so W.S. 22-2-110 never moves them.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wy.wy_county_partisan.party_primary',
    trackSet: WY_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The application opens on a Thursday, May 12 to 18, and closes on a Friday, May 27 to June 2 (96 and 81 days before the primary of August 16 to 22); no holiday falls on those days.',
    },
  },
  {
    id: 'wy.wy_county_partisan.independent',
    trackSet: WY_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The petition is due seventy-one days before the general of November 2 to 8: a Monday, August 23 to 29. No holiday falls then; Labor Day is the first Monday in September.',
    },
  },
];

const STATE_ONLY: ReadonlySet<string> = new Set(WY_COUNTIES_STATE_TEST_CASES);

const suite: StateSuiteInput = {
  state: 'WY',
  rules,
  fixtures: WY_COUNTIES_FIXTURES.map((fixture) => ({
    ...fixture,
    cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
  })),
  declaredRules,
  officialHosts: ['sos.wyo.gov', 'wyoleg.gov'],
  // Every county office is nominated at a party primary (22-5-204, 22-6-117(a)(ix)) and may be
  // nominated by an independent petition (22-5-301).
  partisanOfficeTypes: [...WY_COUNTY_RUN_PLAN_TYPES],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id = 'test'): OfficeRef {
  return fixtureOffice('WY', fixture, id);
}

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture), contest });
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(fixture, contest).find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

function years(fixture: FixtureOffice, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: office(fixture), year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

function dates(fixture: FixtureOffice, year: number): string[] {
  return rules
    .contests({ office: office(fixture), year })
    .map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

describe('WY counties part', () => {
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
    expect(WY_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(wyCountiesPart.family).toBe('counties');
    expect(wyCountiesPart.schedules).toEqual([WY_COUNTY_COMMISSION, WY_COUNTY_OFFICERS]);
    expect(wyCountiesPart.trackSets).toEqual([WY_COUNTY_PARTISAN]);
    // The pipeline's wy.counties test checks that the fragment names each id.
    for (const id of [...wyCountiesPart.schedules, ...wyCountiesPart.trackSets]) {
      expect(id.startsWith('wy_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixtureCase of WY_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases)) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
    }
  });

  it('the partisan filing period', async () => {
    await eachZone(() => {
      // 22-5-209: 96 to 81 days before the primary of 18 August 2026, filed with the county clerk
      // (22-5-206(b)) with the $100 fee of 22-5-208(a)(i).
      const party = trackOf(SHERIFF, primary('2026-08-18', 'republican'), 'party_primary');
      expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2026-05-14', '2026-05-29']);
      expect(party.closesTime?.value).toBe('17:00');
      expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
      expect(party.fee?.citation.citation).toBe('W.S. 22-5-208(a)(i)');
      expect(party.whereToFile?.value).toBe('the county clerk');
      expect(party.whereToFile?.citation.citation).toBe('W.S. 22-5-206(b)');
      // 22-5-307 with 22-2-110(b)(ii): seventy-one days before the general of 3 November 2026; the
      // petition circulates only in the election year (22-5-305(a)).
      const petition = trackOf(SHERIFF, general('2026-11-03'), 'independent');
      expect(petition.closesOn.value).toBe('2026-08-24');
      expect(petition.petitionOpens?.value).toBe('2026-01-01');
      expect(petition.signatures).toBeNull();
      expect(petition.fee?.citation.citation).toBe('W.S. 22-5-306(b)');
      expect(tracksOf(SHERIFF, general('2026-11-03')).map((t) => t.track)).toEqual(['independent']);
      // A district attorney files with the county clerk too (22-5-206(b)).
      const da = trackOf(DISTRICT_ATTORNEY, primary('2026-08-18', 'democratic'), 'party_primary');
      expect(da.whereToFile?.value).toBe('the county clerk');
    });
  });

  it('county officers in gubernatorial years', async () => {
    await eachZone(() => {
      // 22-2-105(a)(ii): 1974 and every fourth year: 2022, 2026, 2030; never 2024 or 2028.
      expect(years(TREASURER, 2022, 2034)).toEqual([2022, 2026, 2030, 2034]);
      expect(dates(CLERK, 2026)).toEqual([
        '2026-08-18 primary democratic',
        '2026-08-18 primary republican',
        '2026-11-03 general null',
      ]);
      // From 2027 the Constitution Party is a major party with its own primary ballot (22-5-202).
      expect(dates(CLERK, 2030)).toEqual([
        '2030-08-20 primary constitution',
        '2030-08-20 primary democratic',
        '2030-08-20 primary republican',
        '2030-11-05 general null',
      ]);
      const contest = rules.contests({ office: office(CLERK), year: 2026 }).at(-1);
      expect(contest?.dateCitation.citation).toBe('W.S. 22-2-105(a)(ii)');
    });
  });

  it('commissioners at every general election', async () => {
    await eachZone(() => {
      // 22-2-105(a)(ii): county commissioners at every general election; which seats are up is the
      // template's (stagger groups, or elected in part).
      for (const fixture of [COMMISSION_A, COMMISSION_B, COMMISSION_FIVE]) {
        expect(years(fixture, 2022, 2028)).toEqual([2022, 2024, 2026, 2028]);
      }
      expect(dates(COMMISSION_B, 2024)).toEqual([
        '2024-08-20 primary democratic',
        '2024-08-20 primary republican',
        '2024-11-05 general null',
      ]);
      expect(rules.contests({ office: office(COMMISSION_A), year: 2025 })).toEqual([]);
      expect(() => rules.contests({ office: office(COMMISSION_A), year: 2021 })).toThrow(
        RangeError,
      );
      const other = { ...office(COMMISSION_A), schedule: 'wy_county_other' };
      expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
    });
  });

  it('the county canvass certifies by the first Friday after the election', () => {
    // 22-16-103(c)(i); the 2022 calendar dates the general's county abstracts Fri Nov 11, 2022 and
    // the 2026 calendar the primary's Fri Aug 21, 2026.
    const clerk = office(CLERK);
    const cert = (contest: ContestRef) =>
      rules.certificationDate({ office: clerk, contest })?.value ?? null;
    expect(cert(general('2022-11-08'))).toBe('2022-11-11');
    expect(cert(primary('2022-08-16', 'republican'))).toBe('2022-08-19');
    expect(cert(primary('2026-08-18', 'republican'))).toBe('2026-08-21');
    expect(
      rules.certificationDate({ office: clerk, contest: general('2026-11-03') })?.citation.citation,
    ).toBe('W.S. 22-16-103(c)(i)');
  });

  it('no closing hour without a source', () => {
    for (const fixtureCase of WY_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases)) {
      for (const track of tracksOf(fixtureCase.office, fixtureCase.contest)) {
        if (track.track === 'party_primary') {
          expect(track.closesTime?.value, fixtureCase.id).toBe('17:00');
          expect(track.closesTime?.citation.quote, fixtureCase.id).toContain('5:00 PM');
        } else {
          expect(track.closesTime, fixtureCase.id).toBeNull();
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(wyCountiesPart.runPlanOfficeTypes).toEqual(WY_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of WY_COUNTY_RUN_PLAN_TYPES) {
      for (const on of ['2022-02-01', '2024-03-01', '2026-05-01']) {
        for (const track of [null, 'party_primary', 'independent'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          if (template === null) {
            throw new Error(`no ${String(track)} run plan for ${officeTypeId}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'WY');
          }).not.toThrow();
        }
        expect(rules.runPlan(officeTypeId, 'write_in', on)).toBeNull();
      }
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer and run plan for an independent filer', () => {
    const steps = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    for (const track of ['party_primary', 'independent'] as const) {
      const plan = rules.runPlan('county-clerk', track, '2026-02-01');
      expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(steps);
      expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
        'W.S. 22-5-307',
      );
      expect(plan?.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
        'W.S. 22-25-101(b)',
      );
      expect(plan?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
        'W.S. 22-5-206(b)',
      );
    }
  });

  it('every county office type has both filers in each officers year', () => {
    for (const year of ['2022', '2026']) {
      const types = (track: TrackKind) =>
        WY_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases)
          .filter((c) => c.contest.date.startsWith(year) && c.expect.some((e) => e.track === track))
          .map((c) => c.office.officeTypeId);
      for (const fixture of OFFICERS_YEAR) {
        expect(types('party_primary'), year).toContain(fixture.officeTypeId);
        expect(types('independent'), year).toContain(fixture.officeTypeId);
      }
    }
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's Wyoming row is computed_from_statute; no fixture holds a 2027 or 2028
    // date (D-380).
    for (const fixture of WY_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
