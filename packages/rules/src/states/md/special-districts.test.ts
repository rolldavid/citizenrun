// Maryland's special-district part alone (D-950). Two village boards of Montgomery County's special
// taxing districts are elected: the Friendship Heights Village Council (§ 66-4) and the Drummond
// Citizens' Committee (§ 65-5). Their election days come from the county code; neither chapter
// fixes a day for the candidacy, so the part gives no filing track and the fixtures hold contests
// only.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MD_SPECIAL_DISTRICTS_FIXTURES,
  MD_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from '../../__fixtures__/md/special-districts/index.ts';
import {
  DRUMMOND_COMMITTEE,
  FRIENDSHIP_HEIGHTS_COUNCIL,
} from '../../__fixtures__/md/special-districts/offices.ts';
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
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MD_DISTRICT_DRUMMOND,
  MD_DISTRICT_FRIENDSHIP_HEIGHTS,
  MD_DISTRICT_SPECIAL_TAX_AREA,
  mdSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('MD', mdSpecialDistrictsPart);

const suite: StateSuiteInput = {
  state: 'MD',
  rules,
  fixtures: MD_SPECIAL_DISTRICTS_FIXTURES,
  // No (track set, track) pair: the part gives no filing track, so no fixture case exercises one.
  declaredRules: [],
  officialHosts: ['friendshipheightsmd.gov', 'drummondmd.gov'],
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

/** The office types of the special-district family (README "Family packages"). */
const FAMILY_TYPES = [
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
  'coop-board',
] as const;

const heights = fixtureOffice('MD', FRIENDSHIP_HEIGHTS_COUNCIL, 'hand');
const drummond = fixtureOffice('MD', DRUMMOND_COMMITTEE, 'hand');

describe('MD special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(MD_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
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
    // Friendship Heights elects in odd years and Drummond's 2024 notice is not published: the 2024
    // calendar is the state test's to hold, from the other families' fixtures.
    expect(checkCyclesPresent(suite).map((p) => p.detail)).toEqual([
      'no fixture holds a contest or case dated in 2024',
    ]);
  });

  it('ids carry the family prefix', () => {
    // Each is named by an entry of data/templates/md/special-districts.yaml: the family's expansion
    // test asserts that the fragment names exactly these ids (a rules test reads no file).
    const ids = [...mdSpecialDistrictsPart.schedules, ...mdSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      MD_DISTRICT_FRIENDSHIP_HEIGHTS,
      MD_DISTRICT_DRUMMOND,
      MD_DISTRICT_SPECIAL_TAX_AREA,
    ]);
    for (const id of ids) {
      expect(id.startsWith('md_district_'), id).toBe(true);
    }
    expect(mdSpecialDistrictsPart.family).toBe('special-districts');
  });

  it('one track of each kind', () => {
    for (const fixture of [
      ...MD_SPECIAL_DISTRICTS_FIXTURES,
      ...MD_SPECIAL_DISTRICTS_STATE_FIXTURES,
    ]) {
      for (const fixtureContest of fixture.contests) {
        const office = fixtureOffice('MD', fixtureContest.office, fixtureContest.id);
        for (const contest of rules.contests({ office, year: fixtureContest.year })) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size, fixtureContest.id).toBe(kinds.length);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(mdSpecialDistrictsPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of mdSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan', 'independent', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (template !== null) {
          assertRunPlanTemplate(template, 'MD');
        }
      }
    }
    // With no run plan of its own, every type of the family falls to the generic template.
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [null, 'party_primary', 'nonpartisan', 'independent'] as const) {
        expect(
          mdSpecialDistrictsPart.runPlan(officeTypeId, track, '2026-01-05'),
          `${officeTypeId} ${String(track)}`,
        ).toBeNull();
      }
    }
  });

  it('the Friendship Heights council is elected on the second Monday in May of odd years', () => {
    // § 66-4(a): "On the second Monday in May in the year 1923, and on the same date in every second
    // year thereafter". Hand-worked: 2023-05-08, 2029-05-14; none in an even year.
    expect(rules.contests({ office: heights, year: 2023 }).map((c) => c.date)).toEqual([
      '2023-05-08',
    ]);
    expect(rules.contests({ office: heights, year: 2029 }).map((c) => c.date)).toEqual([
      '2029-05-14',
    ]);
    expect(rules.contests({ office: heights, year: 2024 })).toEqual([]);
    const [contest] = rules.contests({ office: heights, year: 2025 });
    expect(contest?.dateCitation.citation).toBe('Montgomery County Code § 66-4(a)');
    expect(contest?.electsOutright).toBe(false);
  });

  it('the Drummond committee is elected on the first Monday in May of every year', () => {
    // § 65-5: "On the first Monday in May in the year 1917 and on the same day in each year
    // thereafter". Hand-worked: 2024-05-06, 2025-05-05.
    expect(rules.contests({ office: drummond, year: 2024 }).map((c) => c.date)).toEqual([
      '2024-05-06',
    ]);
    expect(rules.contests({ office: drummond, year: 2025 }).map((c) => c.date)).toEqual([
      '2025-05-05',
    ]);
    const [contest] = rules.contests({ office: drummond, year: 2026 });
    expect(contest?.kind).toBe('general');
    expect(contest?.party).toBeNull();
  });

  it('no filing track and no certification day is given', () => {
    for (const office of [heights, drummond]) {
      for (const contest of rules.contests({ office, year: 2027 })) {
        expect(rules.filingTracks({ office, contest })).toEqual([]);
        expect(rules.certificationDate({ office, contest })).toBeNull();
      }
    }
  });

  it('an id the part does not export is refused', () => {
    const office = fixtureOffice(
      'MD',
      {
        ...FRIENDSHIP_HEIGHTS_COUNCIL,
        schedule: 'md_district_unknown',
        trackSet: 'md_district_unknown',
      },
      'hand',
    );
    const holidays = () => ({ state: 'MD', year: 2026, holidays: [] });
    expect(() => mdSpecialDistrictsPart.contests({ office, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      mdSpecialDistrictsPart.filingTracks(
        { office, contest: { date: '2026-05-04', kind: 'general', party: null } },
        holidays,
      ),
    ).toThrow(RangeError);
  });
});
