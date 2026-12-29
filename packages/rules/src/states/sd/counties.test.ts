import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  SD_COUNTIES_FIXTURES,
  SD_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/sd/counties/index.ts';
import {
  AUDITOR,
  COMMISSION,
  COUNTY_OFFICES,
  SHERIFF,
} from '../../__fixtures__/sd/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/sd/counties/offices.ts';
import { evaluateSignatures } from '../../evaluate.ts';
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
import { SD_COUNTY_PARTISAN, SD_COUNTY_RUN_PLAN_TYPES, sdCountiesPart } from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('SD', sdCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(SD_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = SD_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'sd.sd_county_partisan.party_primary',
    trackSet: SD_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'SDCL 12-6-4 fixes the petition deadline on a Tuesday: the last Tuesday of March (March 25 to 31) until SL 2026, ch 35, and the third Tuesday of March (March 15 to 21) after it. No federal legal public holiday, and no South Dakota holiday of SDCL 1-5-1, falls on a Tuesday in either range.',
    },
  },
  {
    id: 'sd.sd_county_partisan.independent',
    trackSet: SD_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'SDCL 12-7-1 fixes the certificate of nomination on the last Tuesday of April (April 24 to 30). No federal legal public holiday, and no South Dakota holiday of SDCL 1-5-1, falls in that range.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'SD',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sdsos.gov', 'sdlegislature.gov', 'www.scstatehouse.gov'],
  partisanOfficeTypes: [...SD_COUNTY_RUN_PLAN_TYPES],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('SD', fixture, id);
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(fixture, contest).find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

function allCases() {
  return SD_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('South Dakota counties family rules', () => {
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
    expect(SD_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(sdCountiesPart.family).toBe('counties');
    expect(sdCountiesPart.schedules).toEqual([SD_COUNTY_PARTISAN]);
    expect(sdCountiesPart.trackSets).toEqual([SD_COUNTY_PARTISAN]);
    // The pipeline's sd.counties test checks that the fragment names each id.
    for (const id of [...sdCountiesPart.schedules, ...sdCountiesPart.trackSets]) {
      expect(id.startsWith('sd_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
    }
  });

  it('no write-in track', () => {
    // SDCL 12-20-21.2: "If a name is written on a ballot in an attempt to cast a write - in - vote,
    // the write - in vote may not be counted."
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(kinds, fixtureCase.id).not.toContain('write_in');
    }
  });

  it('keeps the January 1 filing and circulation authorities separate across the 2026 deadline amendment', () => {
    for (const year of [2022, 2024, 2026, 2028]) {
      const contests = rules.contests({ office: office(SHERIFF, 'filing'), year });
      expect(contests.length).toBeGreaterThan(1);
      for (const contest of contests) {
        const party = contest.kind === 'primary';
        const track = trackOf(SHERIFF, contest, party ? 'party_primary' : 'independent');
        const day = `${String(year)}-01-01`;
        expect(track.opensOn).toEqual({ value: day, citation: track.closesOn.citation });
        expect(track.opensOn?.citation.quote).toContain('after December thirty-first');
        expect(track.petitionOpens?.value).toBe(day);
        expect(track.petitionOpens?.citation.citation).toBe(
          party ? 'SDCL 12-6-4.1' : 'SDCL 12-7-1.1',
        );
        expect(track.petitionOpens?.citation.quote).toContain('circulated');
      }
    }
  });

  it('the 2026 party petition window', () => {
    const track = trackOf(SHERIFF, PRIMARY_2026, 'party_primary');
    expect(tracksOf(SHERIFF, PRIMARY_2026).map((t) => t.track)).toEqual(['party_primary']);
    expect(track.petitionOpens?.value).toBe('2026-01-01');
    expect(track.closesOn.value).toBe('2026-03-31');
    expect(track.petitionDue?.value).toBe('2026-03-31');
    expect(track.withdrawalDeadline?.value).toBe('2026-04-02');
    expect(track.closesTime?.value).toBe('17:00');
    expect(track.closesOn.citation.citation).toBe('SDCL 12-6-4, as amended by SL 2026, ch 35');
    expect(track.closesOn.citation.quote).toContain('by the last Tuesday of March at five p.m.');
    expect(track.closesOn.citation.validTo).toBe('2026-06-30');
    expect(track.whereToFile?.value).toBe('the county auditor');
  });

  it('the third Tuesday of March from SL 2026, ch 35', () => {
    // SDCL 12-6-4 as it now reads, in force from 1 July 2026 (SDCL 2-14-16). March 2030's Tuesdays
    // are the 5th, 12th, 19th and 26th.
    const primary: ContestRef = { date: '2030-06-04', kind: 'primary', party: 'republican' };
    const track = trackOf(AUDITOR, primary, 'party_primary');
    expect(track.closesOn.value).toBe('2030-03-19');
    expect(track.withdrawalDeadline?.value).toBe('2030-03-21');
    expect(track.closesOn.citation.citation).toBe('SDCL 12-6-4');
    expect(track.closesOn.citation.quote).toContain('third Tuesday of March');
    expect(track.closesOn.citation.validFrom).toBe('2026-07-01');
  });

  it('signatures: a share of the governor vote for independents; 50-voter statutory cap for party filers', () => {
    // 12-6-7 asks the lesser of one percent of the party's vote for Governor and fifty voters.
    const party = trackOf(SHERIFF, PRIMARY_2026, 'party_primary');
    expect(party.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
    const independent = trackOf(SHERIFF, GENERAL_2026, 'independent');
    expect(independent.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 1,
      base: 'last_governor',
    });
    expect(independent.signatures?.citation.citation).toBe('SDCL 12-7-1');
    expect(independent.signatures?.citation.quote).toContain(
      'one percent of the total combined vote',
    );
    if (independent.signatures !== null) {
      expect(
        evaluateSignatures(independent.signatures.value, { office: office(SHERIFF, 'sig') }),
      ).toBeNull();
    }
  });

  it('the general has the independent track only', () => {
    expect(tracksOf(COMMISSION, GENERAL_2026).map((t) => t.track)).toEqual(['independent']);
    const track = trackOf(COMMISSION, GENERAL_2026, 'independent');
    expect([track.petitionOpens?.value, track.closesOn.value]).toEqual([
      '2026-01-01',
      '2026-04-28',
    ]);
    expect(track.closesTime?.value).toBe('17:00');
    // SDCL 12-6-55: first Tuesday in August (August 4, 2026).
    expect(track.withdrawalDeadline?.value).toBe('2026-08-04');
    expect(track.withdrawalDeadline?.citation.citation).toBe('SDCL 12-6-55');
  });

  it('every even year has each party primary and the general; odd years none', () => {
    const years = (fixture: FixtureOffice) =>
      [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
        (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
      );
    expect(years(SHERIFF)).toEqual([2022, 2024, 2026, 2028, 2030]);
    const contests = rules.contests({ office: office(SHERIFF, 'parties'), year: 2030 });
    expect(contests.map((c) => [c.kind, c.party])).toEqual([
      ['primary', 'democratic'],
      ['primary', 'libertarian'],
      ['primary', 'republican'],
      ['general', null],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('SDCL 12-2-1');
    expect(contests.at(-1)?.dateCitation.citation).toBe('SDCL 12-2-2');
    expect(contests.at(-1)?.dateCitation.quote).toContain('November of each even-numbered year');
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    const other = { ...office(SHERIFF, 'other'), schedule: 'sd_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('the canvass is due six days after the election, moved past a holiday', () => {
    const clerk = office(AUDITOR, 'cert');
    // 2026: June 8 and November 9, as the 2026 calendar prints them.
    expect(rules.certificationDate({ office: clerk, contest: PRIMARY_2026 })?.value).toBe(
      '2026-06-08',
    );
    const certified = rules.certificationDate({ office: clerk, contest: GENERAL_2026 });
    expect(certified?.value).toBe('2026-11-09');
    expect(certified?.citation.citation).toBe('SDCL 12-20-36');
    // 2024: November 11 was Veterans Day, so the canvass ran to the 12th (12-1-17), as the 2024
    // calendar assumes ("assuming county canvass was completed on November 12").
    const general2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
    expect(rules.certificationDate({ office: clerk, contest: general2024 })?.value).toBe(
      '2024-11-12',
    );
  });

  it('run plans pass the shared check', () => {
    expect(sdCountiesPart.runPlanOfficeTypes).toEqual(SD_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of SD_COUNTY_RUN_PLAN_TYPES) {
      for (const on of ['2026-01-15', '2026-08-01']) {
        for (const track of ['party_primary', 'independent'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          if (template === null) {
            throw new Error(`no ${track} run plan for ${officeTypeId}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'SD');
          }).not.toThrow();
        }
        expect(rules.runPlan(officeTypeId, null, on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'write_in', on)).toBeNull();
      }
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer and run plan for an independent filer', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const party = rules.runPlan('county-commission', 'party_primary', '2026-02-01');
    expect(party?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(party?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'SDCL 12-6-3.2',
    );
    expect(party?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'SDCL 12-6-7',
    );
    expect(party?.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      'SDCL 12-27-3(2)',
    );
    expect(party?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'last Tuesday of March',
    );
    // After SL 2026, ch 35 the filing step quotes the third Tuesday.
    const later = rules.runPlan('county-commission', 'party_primary', '2027-02-01');
    expect(later?.validFrom).toBe('2026-07-01');
    expect(later?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'third Tuesday of March',
    );
    const independent = rules.runPlan('county-commission', 'independent', '2026-02-01');
    expect(independent?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(independent?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'SDCL 12-7-1',
    );
    expect(independent?.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
  });

  it('every county office type has both filers in 2026', () => {
    const types = (track: TrackKind) =>
      allCases()
        .filter((c) => c.contest.date.startsWith('2026') && c.expect.some((e) => e.track === track))
        .map((c) => c.office.officeTypeId);
    for (const fixture of COUNTY_OFFICES) {
      expect(types('party_primary')).toContain(fixture.officeTypeId);
      expect(types('independent')).toContain(fixture.officeTypeId);
    }
  });

  it('districted county commissioners follow SDCL 7-8-1 even/odd cycles', () => {
    const years = [2022, 2024, 2026, 2028, 2030];
    const forDistrict = (n: number) =>
      years.filter(
        (year) =>
          rules.contests({
            office: {
              ...office(COMMISSION, `dist-${String(n)}`),
              templateKey: 'county-commissioners-district-5',
              districtKey: `parent_fallback:census:134547:district-${String(n)}`,
            },
            year,
          }).length > 0,
      );
    expect(forDistrict(1)).toEqual([2022, 2026, 2030]);
    expect(forDistrict(2)).toEqual([2024, 2028]);
    expect(forDistrict(3)).toEqual([2022, 2026, 2030]);
    expect(forDistrict(4)).toEqual([2024, 2028]);
    expect(forDistrict(5)).toEqual([2022, 2026, 2030]);
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of SD_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
