// The District of Columbia's special-district part alone (D-950). The family has no public
// election: the listing's one special district, the Washington Metropolitan Area Transit Authority,
// has an appointed board, so the part exports no schedule, no track set and no run plan, and no
// fixture holds a contest of this family.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  DC_SPECIAL_DISTRICTS_FIXTURES,
  DC_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from '../../__fixtures__/dc/special-districts/index.ts';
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
import type { OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { dcSpecialDistrictsPart } from './special-districts.ts';

const rules = partRulesForTest('DC', dcSpecialDistrictsPart);

const suite: StateSuiteInput = {
  state: 'DC',
  rules,
  fixtures: DC_SPECIAL_DISTRICTS_FIXTURES,
  // No (track set, track) pair: the family files no papers for a public election.
  declaredRules: [],
  officialHosts: ['dcboe.org', 'code.dccouncil.gov'],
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

function districtOffice(schedule: string, trackSet: string): OfficeRef {
  return fixtureOffice(
    'DC',
    {
      templateKey: 'not-in-the-fragment',
      officeTypeId: 'special-district-other',
      jurisdictionKind: 'special_district',
      schedule,
      trackSet,
      termYears: null,
      staggerGroup: null,
      countyGeoid: null,
      partisan: null,
      payAnnualCents: null,
      population: null,
    },
    'hand',
  );
}

describe('DC special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(DC_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
    expect(DC_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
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
    // The 2024 and 2026 calendars are the state test's to hold: this family has no contest in
    // either, so the presence check reports both years here and passes on the state's fixtures.
    expect(checkCyclesPresent(suite).map((p) => p.detail)).toEqual([
      'no fixture holds a contest or case dated in 2024',
      'no fixture holds a contest or case dated in 2026',
    ]);
  });

  it('ids carry the family prefix', () => {
    // The fragment names no schedule and no track set (the expansion test checks it), so the part
    // exports none.
    const ids = [...dcSpecialDistrictsPart.schedules, ...dcSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([]);
    for (const id of ids) {
      expect(id.startsWith('dc_district_'), id).toBe(true);
    }
    expect(dcSpecialDistrictsPart.family).toBe('special-districts');
  });

  it('one track of each kind', () => {
    for (const fixture of [
      ...DC_SPECIAL_DISTRICTS_FIXTURES,
      ...DC_SPECIAL_DISTRICTS_STATE_FIXTURES,
    ]) {
      for (const fixtureContest of fixture.contests) {
        const office = fixtureOffice('DC', fixtureContest.office, fixtureContest.id);
        for (const contest of rules.contests({ office, year: fixtureContest.year })) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(new Set(kinds).size, fixtureContest.id).toBe(kinds.length);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(dcSpecialDistrictsPart.runPlanOfficeTypes).toEqual([]);
    for (const officeTypeId of dcSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan', 'independent', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (template !== null) {
          assertRunPlanTemplate(template, 'DC');
        }
      }
    }
    // With no run plan of its own, every type of the family falls to the generic template.
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [null, 'party_primary', 'nonpartisan', 'independent'] as const) {
        expect(
          dcSpecialDistrictsPart.runPlan(officeTypeId, track, '2026-01-05'),
          `${officeTypeId} ${String(track)}`,
        ).toBeNull();
      }
    }
  });

  it('an id the part does not export is refused', () => {
    const office = districtOffice('dc_district_unknown', 'dc_district_unknown');
    expect(() =>
      dcSpecialDistrictsPart.contests({ office, year: 2026 }, () => ({
        state: 'DC',
        year: 2026,
        holidays: [],
      })),
    ).toThrow(RangeError);
    expect(() =>
      dcSpecialDistrictsPart.filingTracks(
        { office, contest: { date: '2026-11-03', kind: 'general', party: null } },
        () => ({ state: 'DC', year: 2026, holidays: [] }),
      ),
    ).toThrow(RangeError);
    expect(
      dcSpecialDistrictsPart.certificationDate(
        { office, contest: { date: '2026-11-03', kind: 'general', party: null } },
        () => ({ state: 'DC', year: 2026, holidays: [] }),
      ),
    ).toBeNull();
  });
});
