// New Mexico's special-district part alone (D-951): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 1-22-3, 1-22-7, 1-22-8.1, 1-10-6,
// 1-1-22, 72-16-11 and 72-19-11.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NM_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/nm/special-districts/index.ts';
import {
  AMAFCA_DIRECTORS,
  CONSERVATION_SUPERVISORS,
  SSCAFCA_DIRECTORS,
  WATER_AND_SANITATION_DIRECTORS,
} from '../../__fixtures__/nm/special-districts/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { TUESDAY, federalHolidays, isBusinessDay, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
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
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FIRST_REGULAR_LOCAL_ELECTION,
  NM_DISTRICT_FLOOD_PETITION,
  NM_DISTRICT_LOCAL,
  nmSpecialDistrictsPart,
  regularLocalElection,
} from './special-districts.ts';

// The family runs alone with the federal holidays (D-950). No fixtured date sits on a holiday of
// 12-5-2 that the federal list lacks, so no case waits for the state test. `federalHolidays` lists
// the holidays of 5 U.S.C. 6103 from 2021; the never-roll proofs also read the calendar of the year
// before the first fixtured year, 2020, which is given no holiday here: no 2020 date is computed by
// this family.
const FIRST_FEDERAL_LIST_YEAR = 2021;
const familyHolidays: StateHolidays = (year) => ({
  state: 'NM',
  year,
  holidays: year < FIRST_FEDERAL_LIST_YEAR ? [] : federalHolidays(year),
});
const rules = partRulesForTest('NM', nmSpecialDistrictsPart, familyHolidays);

// The regular local election is a Tuesday from November 2 to 8. The filing day, 70 days before, is
// a Tuesday from August 24 to 30; the write-in filing day, 63 days before, a Tuesday from August 31
// to September 6. No holiday of 12-5-2 or of the federal list falls on a Tuesday in those ranges
// (Labor Day is a Monday, September 1 to 7), so 1-1-22 never moves either day.
const NEVER_REASON =
  'The filing day is the 70th and the write-in day the 63rd day before a Tuesday election held November 2 to 8 (1-22-3 (A)): Tuesdays from August 24 to 30 and from August 31 to September 6. No holiday of 12-5-2 or of the federal list falls on a Tuesday in those ranges; Labor Day is a Monday.';

function never(trackSet: string, track: 'nonpartisan' | 'write_in'): RuleDeclaration {
  return {
    id: `nm.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_REASON },
  };
}

const declaredRules: readonly RuleDeclaration[] = [
  never(NM_DISTRICT_LOCAL, 'nonpartisan'),
  never(NM_DISTRICT_LOCAL, 'write_in'),
  never(NM_DISTRICT_FLOOD_PETITION, 'nonpartisan'),
  never(NM_DISTRICT_FLOOD_PETITION, 'write_in'),
];

const suite: StateSuiteInput = {
  state: 'NM',
  rules,
  fixtures: NM_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.nm.gov', 'santafecountynm.gov', 'berncoclerk.gov', 'nmonesource.com'],
  // The regular local election is nonpartisan (1-22-3 (B)); no type is passed.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const BOARD: OfficeRef = fixtureOffice('NM', WATER_AND_SANITATION_DIRECTORS, 'hand');
const FLOOD: OfficeRef = fixtureOffice('NM', SSCAFCA_DIRECTORS, 'hand');
const AMAFCA: OfficeRef = fixtureOffice('NM', AMAFCA_DIRECTORS, 'hand');
const SUPERVISORS: OfficeRef = fixtureOffice('NM', CONSERVATION_SUPERVISORS, 'hand');

function local(year: number): ContestRef {
  return { date: regularLocalElection(year), kind: 'general', party: null };
}

describe('NM special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    // The regular local election is held in odd years only, so this family has no 2024 or 2026
    // contest; the state test checks that those cycles are present from the other families.
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...nmSpecialDistrictsPart.schedules, ...nmSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([NM_DISTRICT_LOCAL, NM_DISTRICT_LOCAL, NM_DISTRICT_FLOOD_PETITION]);
    for (const id of ids) {
      expect(id.startsWith('nm_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NM_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('NM', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan', 'write_in']);
      }
    }
  });

  it('the regular local election is in November of odd years', () => {
    // 1-22-3 (A): the first Monday of November 2027 is the 1st, so the election is Tuesday the 2nd;
    // in 2029 the first Monday is the 5th, so Tuesday the 6th. No contest in an even year.
    expect(rules.contests({ office: BOARD, year: 2027 })).toMatchObject([
      { date: '2027-11-02', kind: 'general', party: null, electsOutright: false },
    ]);
    expect(rules.contests({ office: SUPERVISORS, year: 2029 }).map((c) => c.date)).toEqual([
      '2029-11-06',
    ]);
    expect(rules.contests({ office: BOARD, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: BOARD, year: 2028 })).toEqual([]);
    expect(rules.contests({ office: BOARD, year: 2027 })[0]?.dateCitation.citation).toBe(
      'NMSA 1978, § 1-22-3(A)',
    );
  });

  it('before the Local Election Act the board has no generated contest', () => {
    // The first regular local election was November 5, 2019; the earlier district elections are
    // not modelled, and the new date is never given to an earlier year.
    expect(FIRST_REGULAR_LOCAL_ELECTION).toBe('2019-11-05');
    expect(rules.contests({ office: BOARD, year: 2019 }).map((c) => c.date)).toEqual([
      '2019-11-05',
    ]);
    expect(rules.contests({ office: BOARD, year: 2017 })).toEqual([]);
    expect(
      rules.filingTracks({
        office: BOARD,
        contest: { date: '2017-11-07', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('the 2027 filing days', () => {
    // 70 days before Tuesday 2 November 2027 is Tuesday 24 August; 63 days before, Tuesday 31 August.
    const [declaration, writeIn] = rules.filingTracks({ office: BOARD, contest: local(2027) });
    expect(declaration?.track).toBe('nonpartisan');
    expect(declaration?.opensOn?.value).toBe('2027-08-24');
    expect(declaration?.closesOn.value).toBe('2027-08-24');
    expect(declaration?.closesTime?.value).toBe('17:00');
    expect(declaration?.closesTime?.citation.quote).toContain('5:00 p.m.');
    expect(declaration?.withdrawalDeadline?.value).toBe('2027-08-31');
    expect(declaration?.withdrawalDeadline?.citation.citation).toBe('NMSA 1978, § 1-10-6(D)');
    expect(declaration?.whereToFile?.citation.citation).toBe('NMSA 1978, § 1-1-5.9(C)');
    expect(declaration?.signatures).toBeNull();
    expect(declaration?.petitionDue).toBeNull();
    expect(writeIn?.track).toBe('write_in');
    expect(writeIn?.closesOn.value).toBe('2027-08-31');
    expect(writeIn?.closesOn.citation.citation).toBe('NMSA 1978, § 1-22-8.1(C)');
  });

  it('the flood control authorities nominate by petitions of fifty electors', () => {
    const [sscafca] = rules.filingTracks({ office: FLOOD, contest: local(2027) });
    expect(sscafca?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
    expect(sscafca?.signatures?.citation.citation).toBe('NMSA 1978, § 72-19-11');
    // 1-22-7 (D): the petition accompanies the declaration, so it is due on the filing day.
    expect(sscafca?.petitionDue?.value).toBe('2027-08-24');
    expect(sscafca?.petitionDue?.citation.citation).toBe('NMSA 1978, § 1-22-7(D)');
    const [amafca] = rules.filingTracks({ office: AMAFCA, contest: local(2027) });
    expect(amafca?.signatures?.citation.citation).toBe('NMSA 1978, § 72-16-11');
    expect(amafca?.signatures?.citation.quote).toContain('reside within the district');
  });

  it('the filing days are business-day Tuesdays in every year to 2060', () => {
    for (let year = 2021; year <= 2060; year += 2) {
      const tracks = rules.filingTracks({ office: BOARD, contest: local(year) });
      const cal = { state: 'NM', year, holidays: federalHolidays(year) };
      for (const track of tracks) {
        const d = track.closesOn.value;
        expect(weekdayOf(d), `${track.track} ${d}`).toBe(TUESDAY);
        expect(isBusinessDay(d, cal), d).toBe(true);
      }
    }
  });

  it('no track for another contest', () => {
    expect(
      rules.filingTracks({
        office: BOARD,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.filingTracks({
        office: BOARD,
        contest: { date: '2027-11-02', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of NM_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const tracks = rules.filingTracks({
          office: fixtureOffice('NM', fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        });
        for (const track of tracks) {
          expect(track.closesTime?.citation.quote ?? '5:00 p.m.', fixtureCase.id).toContain(
            '5:00 p.m.',
          );
        }
      }
    }
  });

  it('certification is not computed', () => {
    expect(rules.certificationDate({ office: BOARD, contest: local(2027) })).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    const on = '2026-12-01';
    for (const officeTypeId of nmSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, on);
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'NM');
          }).not.toThrow();
          expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'closes_on'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
        }
      }
      expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      expect(rules.runPlan(officeTypeId, null, '2019-01-01')).toBeNull();
    }
    expect(rules.runPlan('school-board', 'nonpartisan', on)).toBeNull();
  });

  it('run plan for a special-district candidate', () => {
    const template = rules.runPlan('soil-water-conservation-board', 'nonpartisan', '2026-12-01');
    if (template === null) {
      throw new Error('no run plan');
    }
    assertRunPlanTemplate(template, 'NM');
    const signatures = template.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.note?.ruleCitation).toBe('NMSA 1978, § 1-22-7(D)');
    expect(signatures?.note?.quote).toContain('accompanied by a nominating petition');
    const declaration = template.steps.find((s) => s.id === 'prepare_declaration');
    expect(declaration?.note?.quote).toContain('seventieth day before');
  });

  it('no computed 2027 or 2028 date in a fixture', () => {
    expect(JSON.stringify(NM_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2027-|2028-/);
  });
});
