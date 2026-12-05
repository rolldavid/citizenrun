// Maine's school and education part alone (D-951): the shared checker over its fixtures (none: no
// election authority publishes a date for these boards), and its own cases worked by hand from
// 20-A M.R.S. 1253, 1473, 1651, 1653 and 2302 and 30-A M.R.S. 2528.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { ME_SCHOOLS_FIXTURES } from '../../__fixtures__/me/schools/index.ts';
import { SAD_DIRECTOR, SCHOOL_COMMITTEE_MEMBER } from '../../__fixtures__/me/schools/offices.ts';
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
import { ME_SCHOOL_LOCAL, ME_SCHOOL_UNIT, meSchoolsPart } from './schools.ts';

const rules = partRulesForTest('ME', meSchoolsPart);

// No fixture case exercises a (track set, track) pair, so no rule is declared (P7 item 2).
const declaredRules: readonly RuleDeclaration[] = [];

const suite: StateSuiteInput = {
  state: 'ME',
  rules,
  fixtures: ME_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['legislature.maine.gov', 'www.maine.gov'],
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

describe('ME school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    // The boards are elected at each member municipality's annual meeting or municipal election,
    // on a date the municipality sets: no published calendar holds a date of theirs, so the family
    // has no fixture and declares no rule (see the family record).
    expect(ME_SCHOOLS_FIXTURES).toEqual([]);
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
    // The pipeline's family test checks that data/templates/me/schools.yaml names each id.
    expect(meSchoolsPart.schedules).toEqual([ME_SCHOOL_UNIT]);
    expect(meSchoolsPart.trackSets).toEqual([ME_SCHOOL_LOCAL]);
    for (const id of [...meSchoolsPart.schedules, ...meSchoolsPart.trackSets]) {
      expect(id.startsWith('me_school_'), id).toBe(true);
      expect(id).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it('no election date is computed for a school board', () => {
    // No statute fixes the date: a district's directors are elected at "the annual election to be
    // held in the municipality" (20-A M.R.S. 1253(2)(B)(3)), a town's committee "at its annual
    // meeting" (20-A M.R.S. 2302), each on the date its municipality sets (D-330).
    for (const office of [SAD_DIRECTOR, SCHOOL_COMMITTEE_MEMBER]) {
      for (let year = 2022; year <= 2030; year += 1) {
        expect(rules.contests({ office: fixtureOffice('ME', office, 'hand'), year })).toEqual([]);
      }
    }
  });

  it('one track of each kind', () => {
    // Nomination papers are filed with the municipal clerk by a day counted from the municipality's
    // own election day (30-A M.R.S. 2528(4)(C)): with no date, no track, so never two of one kind.
    const office = fixtureOffice('ME', SAD_DIRECTOR, 'hand');
    for (const kind of KINDS) {
      const tracks = rules.filingTracks({
        office,
        contest: { date: '2026-06-09', kind, party: null },
      });
      expect(new Set(tracks.map((t) => t.track)).size).toBe(tracks.length);
      expect(tracks).toEqual([]);
    }
    expect(
      rules.certificationDate({
        office,
        contest: { date: '2026-06-09', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    // The part answers no run plan: a board member's plan is the generic template (03b section
    // 4.14), so there is no state template to pass through assertRunPlanTemplate.
    expect(meSchoolsPart.runPlanOfficeTypes).toEqual([]);
    for (const track of [...TRACKS, null]) {
      expect(rules.runPlan('school-board', track, '2026-06-01')).toBeNull();
    }
  });

  it('an id of another family is refused', () => {
    const office = { ...fixtureOffice('ME', SAD_DIRECTOR, 'hand'), schedule: 'me_muni_town' };
    expect(() =>
      meSchoolsPart.contests({ office, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    const other = { ...fixtureOffice('ME', SAD_DIRECTOR, 'hand'), trackSet: 'me_muni_local' };
    expect(() =>
      meSchoolsPart.filingTracks(
        { office: other, contest: { date: '2026-11-03', kind: 'general', party: null } },
        (year) => rules.holidays(year),
      ),
    ).toThrow(RangeError);
  });
});
