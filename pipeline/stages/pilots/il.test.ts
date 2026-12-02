// Illinois's template expanded in process over the captured rows of DeKalb County (17037) and
// Kankakee County (17091) with the state's own rules module (PIPE-state-unit), before the module is
// registered. Every expected value below is written by hand from data/templates/il.yaml, the
// capture's listing rows and the rules package's Illinois module.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ilRules } from '@citizenrun/rules/states/il';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'il.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'il');

const DEKALB_COUNTY = 'census:124840';
const KANKAKEE_COUNTY = 'census:162142';
const KANKAKEE_CITY = 'census:193197';
const SOMONAUK_VILLAGE = 'census:162286';
const CORTLAND_TOWN = 'census:124903';
const DEKALB_TOWNSHIP = 'census:162841';
const SYCAMORE_SCHOOLS = 'census:178852';
const KANKAKEE_COLLEGE = 'census:103659';
const KANKAKEE_VALLEY_PARK = 'census:146152';
const SANDWICH_LIBRARY = 'census:137943';
const MALTA_FIRE = 'census:145768';

let units: PilotUnits;
let run: PilotRun;

beforeAll(async () => {
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: TEMPLATE,
    rules: ilRules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 60_000);

function titlesAndTypes(jurisdictionKey: string): [string, string, number, boolean][] {
  return officesOf(run, jurisdictionKey)
    .map((o): [string, string, number, boolean] => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

describe('Illinois pilot expansion', () => {
  it('the template validates', async () => {
    const text = await readFile(TEMPLATE, 'utf8');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'IL',
      officeTypeIds,
      powerIds,
      rules: ilRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual([]);
    if (result.ok) {
      const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
        entries.flatMap((e) => [e.schedule, e.track_set]);
      const named = new Set([
        ...ids(result.template.government_types.flatMap((t) => t.offices)),
        ...ids(result.template.statewide),
        ...ids(result.template.legislature),
        ...ids(result.template.special_districts.flatMap((b) => b.offices)),
        ...ids(result.template.party_committee.offices),
      ]);
      const exported = new Set([...ilRules.schedules, ...ilRules.trackSets]);
      for (const id of named) {
        expect(exported.has(id), id).toBe(true);
      }
    }
  });

  it('expands every government type', () => {
    // The county type's general entries, with the county board's placeholder: 55 ILCS 5/2-3002 lets
    // each county set its board's size, so no count is written.
    expect(titlesAndTypes(DEKALB_COUNTY)).toEqual([
      ['DeKalb County Board', 'county-commission', 1, true],
      ['DeKalb County Clerk', 'county-clerk', 1, false],
      ['DeKalb County Recorder', 'county-row-other', 1, false],
      ['DeKalb County Sheriff', 'sheriff', 1, false],
      ["DeKalb County State's Attorney", 'district-attorney', 1, false],
      ['DeKalb County Treasurer', 'county-treasurer', 1, false],
    ]);
    // A city: mayor, clerk and treasurer, and the council's placeholder (its wards vary by city).
    expect(titlesAndTypes(KANKAKEE_CITY)).toEqual([
      ['Kankakee city Clerk', 'city-officer', 1, false],
      ['Kankakee city Council', 'city-council', 1, true],
      ['Kankakee city Mayor', 'mayor', 1, false],
      ['Kankakee city Treasurer', 'city-officer', 1, false],
    ]);
    // A village: president, 6 trustees (65 ILCS 5/3.1-25-5) and clerk.
    expect(titlesAndTypes(SOMONAUK_VILLAGE)).toEqual([
      ['Somonauk village Board of Trustees', 'city-council', 6, false],
      ['Somonauk village Clerk', 'city-officer', 1, false],
      ['Somonauk village President', 'mayor', 1, false],
    ]);
    // An incorporated town matches neither the city nor the village entries: the placeholder.
    expect(titlesAndTypes(CORTLAND_TOWN)).toEqual([['Cortland town', 'city-council', 1, true]]);
    // A unit school district: the 7-member board of 105 ILCS 5/10-10.
    expect(titlesAndTypes(SYCAMORE_SCHOOLS)).toEqual([
      ['Sycamore Community Unit School District 427 Board of Education', 'school-board', 7, false],
    ]);
    // A community college district: an elected board with no count written, so the placeholder.
    expect(titlesAndTypes(KANKAKEE_COLLEGE)).toEqual([
      ['Kankakee Community College', 'school-board', 1, true],
    ]);
  });

  it('Cook County offices narrow by name', () => {
    // Neither captured county is Cook: the Cook board entry is absent and the recorder and the
    // county board placeholder, which leave Cook out by name, are present.
    for (const county of [DEKALB_COUNTY, KANKAKEE_COUNTY]) {
      const titles = officesOf(run, county).map((o) => o.title);
      expect(titles.some((t) => t.startsWith('Cook County Board of Commissioners'))).toBe(false);
      expect(titles.filter((t) => t.endsWith(' Recorder'))).toHaveLength(1);
    }
  });

  it('a city council with wards falls back to the city', () => {
    const council = only(
      officesOf(run, KANKAKEE_CITY).filter((o) => o.office_type_id === 'city-council'),
    );
    expect(council.placeholder).toBe(true);
    expect(council.district_key).toBe('tiger:place:1738934');
  });

  it('a township gets its officers', () => {
    expect(titlesAndTypes(DEKALB_TOWNSHIP)).toEqual([
      ['DeKalb township Assessor', 'county-assessor', 1, false],
      ['DeKalb township Clerk', 'city-officer', 1, false],
      ['DeKalb township Supervisor', 'township-board', 1, false],
    ]);
    for (const office of officesOf(run, DEKALB_TOWNSHIP)) {
      expect(office.district_key).toBe('tiger:cousub:1703719174');
    }
  });

  it('a special district of each block gets its board', () => {
    expect(titlesAndTypes(KANKAKEE_VALLEY_PARK)).toEqual([
      ['Kankakee Valley Park District Board of Commissioners', 'special-district-other', 5, false],
    ]);
    expect(titlesAndTypes(SANDWICH_LIBRARY)).toEqual([
      ['Sandwich Public Library District Board of Trustees', 'special-district-other', 7, false],
    ]);
    expect(only(officesOf(run, KANKAKEE_VALLEY_PARK)).district_key).toBe(
      `county_approx:${KANKAKEE_VALLEY_PARK}`,
    );
    expect(only(officesOf(run, SANDWICH_LIBRARY)).district_key).toBe(
      `county_approx:${SANDWICH_LIBRARY}`,
    );
  });

  it('an unclassified special district gets a placeholder', () => {
    const office = only(officesOf(run, MALTA_FIRE));
    expect([office.office_type_id, office.placeholder, office.seats]).toEqual([
      'special-district-other',
      true,
      1,
    ]);
    expect(electionsOf(run, office.slug)).toEqual([]);
    expect(placeholderCount(run, 'special_district')).toBeGreaterThan(0);
  });

  it('party committees per county and party', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key)
      .sort();
    // Two counties, the two parties with primaries.
    expect(parties).toEqual([
      'party:IL:17037:democratic',
      'party:IL:17037:republican',
      'party:IL:17091:democratic',
      'party:IL:17091:republican',
    ]);
    for (const key of parties) {
      const party = key.split(':')[3];
      const offices = officesOf(run, key);
      expect(offices.map((o) => [o.office_type_id, o.party_selection])).toEqual([
        ['party-precinct-committee', 'primary_ballot'],
      ]);
      // 10 ILCS 5/7-8(b): every 2 years at the general primary, the third Tuesday in March.
      const primary = electionsOf(run, offices[0]?.slug ?? '').find(
        (e) => e.election_date === '2028-03-21',
      );
      expect(primary).toMatchObject({ kind: 'primary', party });
    }
  });

  it('elections follow the schedules', () => {
    const stateKey = 'state:IL';
    const governor = only(officesOf(run, stateKey).filter((o) => o.office_type_id === 'governor'));
    expect(electionsOf(run, governor.slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2026-03-17', 'primary', 'democratic'],
      ['2026-03-17', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    const attorney = only(
      officesOf(run, DEKALB_COUNTY).filter((o) => o.office_type_id === 'district-attorney'),
    );
    // Ill. Const. art. VI, sec. 19: elected in 1972 and every fourth year: 2028 in the window.
    expect(electionsOf(run, attorney.slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2028-03-21', 'primary', 'democratic'],
      ['2028-03-21', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    // A congressional office with no general after today also gets its next regular general past
    // the window (D-940): the class 2 Senate seat, elected on 2026-11-03, is next up in 2032.
    const beyond = run.expand.elections.filter((e) => e.election_date > '2029-11-15');
    expect(beyond.map((e) => [e.office_key, e.election_date, e.kind, e.party])).toEqual([
      ['il-illinois-u-s-senator-class-2', '2032-11-02', 'general', null],
    ]);
    for (const election of run.expand.elections) {
      expect(election.election_date >= '2025-10-12').toBe(true);
      if (beyond.includes(election)) continue;
      expect(election.election_date <= '2029-11-15').toBe(true);
    }
    const trustees = officesOf(run, stateKey).filter((o) => o.office_type_id === 'pension-board');
    expect(trustees).toHaveLength(2);
    for (const office of trustees) {
      expect(electionsOf(run, office.slug)).toEqual([]);
    }
  });
});
