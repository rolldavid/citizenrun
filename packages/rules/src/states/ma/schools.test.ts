// Massachusetts's school and education part alone (D-951): the shared checker over its fixtures
// (none: no election authority publishes a statewide date for these committees), and its own cases
// worked by hand from M.G.L. c. 41, § 1, c. 53, § 10, c. 71, §§ 14B and 14E, and c. 74, § 24.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MA_SCHOOLS_FIXTURES } from '../../__fixtures__/ma/schools/index.ts';
import {
  REGIONAL_SCHOOL_COMMITTEE,
  SPRINGFIELD_SCHOOL_COMMITTEE,
  TOWN_SCHOOL_COMMITTEE,
} from '../../__fixtures__/ma/schools/offices.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, TrackKind } from '../../types.ts';
import { MA_SCHOOL_LOCAL, MA_SCHOOL_UNIT, maSchoolsPart } from './schools.ts';

const rules = partRulesForTest('MA', maSchoolsPart);

// No fixture case exercises a (track set, track) pair, so no rule is declared (P7 item 2).
const declaredRules: readonly RuleDeclaration[] = [];

const suite: StateSuiteInput = {
  state: 'MA',
  rules,
  fixtures: MA_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['malegislature.gov', 'www.sec.state.ma.us'],
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const KINDS: readonly ContestRef['kind'][] = [
  'primary',
  'primary_runoff',
  'general',
  'general_runoff',
  'special',
];
const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

describe('MA school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    // The committees are elected at each town's annual election, each city's election and as each
    // regional agreement provides, on dates set locally: no published statewide calendar holds a
    // date of theirs, so the family has no fixture and declares no rule (see the family record).
    expect(MA_SCHOOLS_FIXTURES).toEqual([]);
    expect(declaredRules).toEqual([]);
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ma/schools.yaml names each id.
    expect(maSchoolsPart.schedules).toEqual([MA_SCHOOL_UNIT]);
    expect(maSchoolsPart.trackSets).toEqual([MA_SCHOOL_LOCAL]);
    for (const id of [...maSchoolsPart.schedules, ...maSchoolsPart.trackSets]) {
      expect(id.startsWith('ma_school_'), id).toBe(true);
      expect(id).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it('town annual elections are left to the town', () => {
    // A town chooses its committee "at its annual meeting" on the date its bylaw sets (M.G.L. c. 41,
    // § 1), a city at the election its charter or special act sets (St. 2007, c. 125, § 2), and a
    // regional district as its agreement provides (c. 71, §§ 14B(a), 14E): no date is computed (D-330).
    for (const office of [
      TOWN_SCHOOL_COMMITTEE,
      REGIONAL_SCHOOL_COMMITTEE,
      SPRINGFIELD_SCHOOL_COMMITTEE,
    ]) {
      for (let year = 2022; year <= 2030; year += 1) {
        expect(rules.contests({ office: fixtureOffice('MA', office, 'hand'), year })).toEqual([]);
      }
    }
  });

  it('one track of each kind', () => {
    // Town nomination papers are due "the thirty-fifth day preceding the date of the election"
    // (M.G.L. c. 53, § 10), a day counted from the town's own election day: with no date, no track,
    // so never two of one kind.
    const office = fixtureOffice('MA', TOWN_SCHOOL_COMMITTEE, 'hand');
    for (const kind of KINDS) {
      const tracks = rules.filingTracks({
        office,
        contest: { date: '2026-05-05', kind, party: null },
      });
      expect(new Set(tracks.map((t) => t.track)).size).toBe(tracks.length);
      expect(tracks).toEqual([]);
    }
    expect(
      rules.certificationDate({
        office,
        contest: { date: '2026-05-05', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    // The part answers no run plan: a committee member's plan is the generic template (03b section
    // 4.14), so there is no state template to pass through assertRunPlanTemplate.
    expect(maSchoolsPart.runPlanOfficeTypes).toEqual([]);
    for (const track of [...TRACKS, null]) {
      expect(rules.runPlan('school-board', track, '2026-06-01')).toBeNull();
    }
  });

  it('an id of another family is refused', () => {
    const office = {
      ...fixtureOffice('MA', TOWN_SCHOOL_COMMITTEE, 'hand'),
      schedule: 'ma_muni_town',
    };
    expect(() =>
      maSchoolsPart.contests({ office, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    const other = {
      ...fixtureOffice('MA', TOWN_SCHOOL_COMMITTEE, 'hand'),
      trackSet: 'ma_muni_local',
    };
    expect(() =>
      maSchoolsPart.filingTracks(
        { office: other, contest: { date: '2026-11-03', kind: 'general', party: null } },
        (year) => rules.holidays(year),
      ),
    ).toThrow(RangeError);
  });
});
