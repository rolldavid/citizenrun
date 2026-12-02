// Ohio's template expanded in process over the captured rows of Mercer County (39107) and Summit
// County (39153), a charter county, with the state's own rules module (PIPE-state-unit). Every
// expected value below is written by hand from data/templates/oh.yaml, the capture's listing rows
// and the published fixtures of the rules package.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ohRules } from '@citizenrun/rules/states/oh';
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
  tracksOf,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'oh.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'oh');

const MERCER_COUNTY = 'census:132376';
const SUMMIT_COUNTY = 'census:132383';
const MENDON_VILLAGE = 'census:172532'; // population 613
const COLDWATER_VILLAGE = 'census:172531'; // population 4,729
const CELINA_CITY = 'census:191176';
const BLACK_CREEK_TOWNSHIP = 'census:173066';
const FORT_RECOVERY_LOCAL_SCHOOLS = 'census:182024';
const CELINA_CITY_SCHOOLS = 'census:203572';
const MERCER_SWCD = 'census:132860';
const MERCER_HOSPITAL_DISTRICT = 'census:132861';
const SOUTHWEST_MERCER_FIRE = 'census:207006';

let units: PilotUnits;
let run: PilotRun;

beforeAll(async () => {
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: TEMPLATE,
    rules: ohRules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 60_000);

function offices(jurisdictionKey: string): [string, string, number, boolean][] {
  return officesOf(run, jurisdictionKey)
    .map((o): [string, string, number, boolean] => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function electionDates(officeSlug: string): [string, string, string | null][] {
  return electionsOf(run, officeSlug).map((e): [string, string, string | null] => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

describe('Ohio pilot expansion', () => {
  it('the template validates', async () => {
    const text = await readFile(TEMPLATE, 'utf8');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'OH',
      officeTypeIds,
      powerIds,
      rules: ohRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual([]);
  });

  it('expands every government type', () => {
    expect(offices(MERCER_COUNTY)).toEqual([
      ['Mercer County Auditor', 'county-clerk', 1, false],
      ['Mercer County Board of Commissioners', 'county-commission', 3, false],
      ['Mercer County Prosecuting Attorney', 'district-attorney', 1, false],
      ['Mercer County Recorder', 'county-row-other', 1, false],
      ['Mercer County Sheriff', 'sheriff', 1, false],
      ['Mercer County Treasurer', 'county-treasurer', 1, false],
    ]);
    // A village of fewer than two thousand people (R.C. 3513.251): mayor and six council members.
    expect(offices(MENDON_VILLAGE)).toEqual([
      ['Mendon village Council', 'city-council', 6, false],
      ['Mendon village Mayor', 'mayor', 1, false],
    ]);
    // A local school district: a board of five (R.C. 3313.01).
    expect(offices(FORT_RECOVERY_LOCAL_SCHOOLS)).toEqual([
      ['Fort Recovery Local School District Board of Education', 'school-board', 5, false],
    ]);
    // A city school district: the board's placeholder entry (no statutory default size written).
    expect(offices(CELINA_CITY_SCHOOLS)).toEqual([
      ['Celina City School District Board of Education', 'school-board', 1, true],
    ]);
    expect(offices('state:OH').map((o) => o[0])).toEqual([
      'Governor of Ohio',
      'Lieutenant Governor of Ohio',
      'Ohio Attorney General',
      'Ohio Auditor of State',
      'Ohio Secretary of State',
      'Ohio Treasurer of State',
    ]);
  });

  it('a charter county takes the placeholder until its charter offices are written', () => {
    // Summit County's charter offices are not written yet; the statutory county entries leave it
    // out by name, so it holds one placeholder office and none of the statutory officers.
    expect(offices(SUMMIT_COUNTY)).toEqual([['Summit County', 'county-commission', 1, true]]);
  });

  it('a city and a larger village take the placeholder until their plan of government is written', () => {
    expect(offices(CELINA_CITY)).toEqual([['Celina city', 'city-council', 1, true]]);
    expect(offices(COLDWATER_VILLAGE)).toEqual([['Coldwater village', 'city-council', 1, true]]);
  });

  it('a township gets three trustees and a fiscal officer', () => {
    expect(offices(BLACK_CREEK_TOWNSHIP)).toEqual([
      ['Black Creek township Board of Trustees', 'township-board', 3, false],
      ['Black Creek township Fiscal Officer', 'city-officer', 1, false],
    ]);
  });

  it('a special district of each block gets its board', () => {
    expect(offices(MERCER_SWCD)).toEqual([
      [
        'Mercer County Soil and Water Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
        false,
      ],
    ]);
  });

  it('an appointed district gets no office', () => {
    // The joint township district hospital board is the townships' trustees (R.C. 513.07).
    expect(offices(MERCER_HOSPITAL_DISTRICT)).toEqual([]);
  });

  it('an unclassified special district gets a placeholder', () => {
    // A fire district that is not a joint fire district matches no block.
    expect(offices(SOUTHWEST_MERCER_FIRE)).toEqual([
      ['Southwest Mercer Fire District', 'special-district-other', 1, true],
    ]);
    expect(placeholderCount(run, 'special_district')).toBeGreaterThan(0);
  });

  it('precinct committees per county and party', () => {
    const keys = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key)
      .sort();
    expect(keys).toEqual([
      'party:OH:39107:democratic',
      'party:OH:39107:republican',
      'party:OH:39153:democratic',
      'party:OH:39153:republican',
    ]);
    for (const key of keys) {
      const committee = officesOf(run, key);
      expect(
        committee.map((o) => [o.office_type_id, o.party_selection]),
        key,
      ).toEqual([['party-precinct-committee', 'primary_ballot']]);
      const party = key.split(':')[3] ?? '';
      // R.C. 3517.03: elected at the primary of an even-numbered year; the first in the window.
      expect(electionDates(committee[0]?.slug ?? '').slice(0, 1), key).toEqual([
        ['2026-05-05', 'primary', party],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    const commissioners = officesOf(run, MERCER_COUNTY).find(
      (o) => o.office_type_id === 'county-commission',
    );
    // R.C. 305.01: one commissioner in 1974 and every four years, two in 1972 and every four years.
    expect(electionDates(commissioners?.slug ?? '')).toEqual([
      ['2026-05-05', 'primary', 'democratic'],
      ['2026-05-05', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2028-03-21', 'primary', 'democratic'],
      ['2028-03-21', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    const primary2026 = electionsOf(run, commissioners?.slug ?? '').find(
      (e) => e.election_date === '2026-05-05' && e.party === 'republican',
    );
    // 2026-primary.fixtures.ts: filing deadline 4:00 p.m., February 4, 2026; write-ins February 23.
    expect(
      tracksOf(run, primary2026?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['party_primary', '2026-02-04', '16:00'],
      ['write_in', '2026-02-23', '16:00'],
    ]);
    // The other county officers: R.C. 309.01 to 321.01 say "quadrennially" and name no year.
    const sheriff = officesOf(run, MERCER_COUNTY).find((o) => o.office_type_id === 'sheriff');
    expect(electionDates(sheriff?.slug ?? '')).toEqual([]);
    const trustees = officesOf(run, BLACK_CREEK_TOWNSHIP).find(
      (o) => o.office_type_id === 'township-board',
    );
    // R.C. 505.01: two trustees in 1949 and every four years, one in 1951 and every four years.
    expect(electionDates(trustees?.slug ?? '')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    const swcd = officesOf(run, MERCER_SWCD)[0];
    expect(electionDates(swcd?.slug ?? '')).toEqual([]);
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
    expect(run.deadlines.counts['ref_missing']).toBe(0);
  });
});
