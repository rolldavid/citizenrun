// Colorado's municipal family (D-950, D-951): its fragment checked alone, validated with the
// family's rules part, and expanded over saved municipal units of the stage 1 output. Every expected
// value is written by hand from the fragment, the saved units and the cited texts, never computed by
// the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coHolidays } from '@citizenrun/rules/states/co/holidays';
import { coMunicipalPart } from '@citizenrun/rules/states/co/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'municipal.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'co', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const LYONS = 'census:189728';
const BOULDER = 'census:161337';
const BROOMFIELD = 'census:196483';
const DENVER = 'census:194647';
const FORT_LUPTON = 'census:161427';
const AURORA = 'census:194644';
const COLORADO_SPRINGS = 'census:161362';
const LAKEWOOD = 'census:161376';

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids no Colorado part
 * exports. A test-only part declares those ids, and only those, with no contests, so every id of
 * this fragment must be one the municipal part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.key !== 'municipality').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !coMunicipalPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !coMunicipalPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'CO', holidays: coHolidays, parts: [coMunicipalPart, stubs] });
}

let fragment: FragmentTemplate;
let rules: StateRules;
let statutory: PilotRun;
let charter: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(fragment.template);
  dir = await mkdtemp(join(tmpdir(), 'co-municipal-'));
  const templatePath = join(dir, 'co.yaml');
  await writeFile(templatePath, fragment.text);
  const run = async (folder: string) =>
    runPilotExpansion({
      templatePath,
      rules,
      units: await loadPilotUnits(join(UNITS, folder)),
      today: TODAY,
      now: NOW,
    });
  statutory = await run('statutory-and-consolidated');
  charter = await run('charter');
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, district: string, placeholder: boolean];

function rows(run: PilotRun, unit: string): Row[] {
  return officesOf(run, unit)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function only(run: PilotRun, unit: string, title: string) {
  const found = officesOf(run, unit).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [office] = found;
  if (office === undefined) {
    throw new Error(`no office ${title}`);
  }
  return office;
}

function dates(run: PilotRun, unit: string, title: string): string[] {
  return electionsOf(run, only(run, unit, title).slug).map((e) => `${e.election_date} ${e.kind}`);
}

function ward(unit: string, label: string): string {
  return `parent_fallback:${unit}:${label}`;
}

describe('CO municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'CO' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'CO',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('government_types');
  });

  it("every id of the part is named by the fragment, and every id it names is the part's", async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'municipal.yaml');
    const text = JSON.stringify(own);
    const named = new Set(
      [...text.matchAll(/"(?:schedule|track_set)":"([a-z0-9_]+)"/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...coMunicipalPart.schedules, ...coMunicipalPart.trackSets].sort(),
    );
  });

  it('a statutory town gets a mayor and trustees', () => {
    // C.R.S. 31-4-301(1): "one mayor and six trustees", elected at large.
    const place = 'tiger:place:0847070';
    expect(rows(statutory, LYONS)).toEqual([
      ['Lyons town Board of Trustees', 'city-council', 6, place, false],
      ['Lyons town Mayor', 'mayor', 1, place, false],
    ]);
  });

  it('a body each unit sets gets its placeholder entry', () => {
    // C.R.S. 31-4-105: a mayor, a clerk and a treasurer at large; the council sets the wards
    // (31-4-104), so the council is the placeholder entry's one office (08 section 5.6 rule 2).
    const place = 'tiger:place:0827700';
    expect(rows(statutory, FORT_LUPTON)).toEqual([
      ['Fort Lupton city City Council', 'city-council', 1, place, true],
      ['Fort Lupton city Clerk', 'city-officer', 1, place, false],
      ['Fort Lupton city Mayor', 'mayor', 1, place, false],
      ['Fort Lupton city Treasurer', 'city-officer', 1, place, false],
    ]);
    const council = only(statutory, FORT_LUPTON, 'Fort Lupton city City Council');
    expect(council.seats_up_next).toBeNull();
  });

  it('Denver and Broomfield take their charter offices', () => {
    // Denver Charter §§ 2.1.1, 3.1.1, 8.2.2: a mayor, eleven district members, two at large and
    // an auditor. Broomfield: a mayor and five wards of two members.
    const denverPlace = 'tiger:place:0820000';
    const districts = Array.from({ length: 11 }, (_, i): Row => [
      `Denver city Council, District ${String(i + 1)}`,
      'city-council',
      1,
      ward(DENVER, `district-${String(i + 1)}`),
      false,
    ]);
    expect(rows(statutory, DENVER)).toEqual(
      [
        ['Denver city Auditor', 'city-officer', 1, denverPlace, false] as Row,
        ['Denver city Council, At Large', 'city-council', 2, denverPlace, false] as Row,
        ...districts,
        ['Denver city Mayor', 'mayor', 1, denverPlace, false] as Row,
      ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    );
    const wards = Array.from({ length: 5 }, (_, i): Row => [
      `Broomfield city Council, Ward ${String(i + 1)}`,
      'city-council',
      2,
      ward(BROOMFIELD, `ward-${String(i + 1)}`),
      false,
    ]);
    expect(rows(statutory, BROOMFIELD)).toEqual([
      ...wards,
      ['Broomfield city Mayor', 'mayor', 1, 'tiger:place:0809280', false],
    ]);
  });

  it('the most populous charter cities take their own entries', () => {
    const aurora = ['I', 'II', 'III', 'IV', 'V', 'VI'].map((n): Row => [
      `Aurora city Council, Ward ${n}`,
      'city-council',
      1,
      ward(AURORA, `ward-${n.toLowerCase()}`),
      false,
    ]);
    expect(rows(charter, AURORA)).toEqual([
      ['Aurora city Council, At Large', 'city-council', 4, 'tiger:place:0804000', false],
      ...aurora,
      ['Aurora city Mayor', 'mayor', 1, 'tiger:place:0804000', false],
    ]);
    const springs = Array.from({ length: 6 }, (_, i): Row => [
      `Colorado Springs city Council, District ${String(i + 1)}`,
      'city-council',
      1,
      ward(COLORADO_SPRINGS, `district-${String(i + 1)}`),
      false,
    ]);
    expect(rows(charter, COLORADO_SPRINGS)).toEqual([
      ['Colorado Springs city Council, At Large', 'city-council', 3, 'tiger:place:0816000', false],
      ...springs,
      ['Colorado Springs city Mayor', 'mayor', 1, 'tiger:place:0816000', false],
    ]);
    const lakewood = Array.from({ length: 5 }, (_, i): Row => [
      `Lakewood city Council, Ward ${String(i + 1)}`,
      'city-council',
      2,
      ward(LAKEWOOD, `ward-${String(i + 1)}`),
      false,
    ]);
    expect(rows(charter, LAKEWOOD)).toEqual([
      ...lakewood,
      ['Lakewood city Mayor', 'mayor', 1, 'tiger:place:0843000', false],
    ]);
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // Boulder is a home rule city whose charter no entry is written from (PIPE-expand step 3): step 3's
    // placeholder office carries the unit's own name as its title.
    expect(rows(statutory, BOULDER)).toEqual([
      ['Boulder city', 'city-council', 1, 'tiger:place:0807850', true],
    ]);
    const [office] = officesOf(statutory, BOULDER);
    expect(office?.seats_up_next).toBeNull();
    expect(electionsOf(statutory, office?.slug ?? '')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30. Towns: the first Tuesday of April in even
    // years; statutory cities: the first Tuesday of November in odd years (C.R.S. 31-1-101(10)).
    for (const title of ['Lyons town Mayor', 'Lyons town Board of Trustees']) {
      expect(dates(statutory, LYONS, title), title).toEqual([
        '2026-04-07 general',
        '2028-04-04 general',
      ]);
    }
    for (const title of [
      'Fort Lupton city Mayor',
      'Fort Lupton city Clerk',
      'Fort Lupton city Treasurer',
      'Fort Lupton city City Council',
    ]) {
      expect(dates(statutory, FORT_LUPTON, title), title).toEqual([
        '2025-11-04 general',
        '2027-11-02 general',
        '2029-11-06 general',
      ]);
    }
    // A charter office has no contest without a cited cycle (D-923).
    expect(dates(statutory, DENVER, 'Denver city Mayor')).toEqual([]);
    expect(dates(statutory, BROOMFIELD, 'Broomfield city Mayor')).toEqual([]);
    expect(dates(charter, AURORA, 'Aurora city Mayor')).toEqual([]);
  });

  it('the nomination petition runs from the 91st to the 71st day before', () => {
    // 4 April 2028 less 91 days is Tuesday 4 January; less 71 days Monday 24 January.
    const election = electionsOf(statutory, only(statutory, LYONS, 'Lyons town Mayor').slug).find(
      (e) => e.election_date === '2028-04-04',
    );
    expect(
      tracksOf(statutory, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', null, '2028-01-24', null]]);
    // 2 November 2027 less 71 days is Monday 23 August.
    const city = electionsOf(
      statutory,
      only(statutory, FORT_LUPTON, 'Fort Lupton city Mayor').slug,
    ).find((e) => e.election_date === '2027-11-02');
    expect(tracksOf(statutory, city?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['nonpartisan', '2027-08-23'],
    ]);
  });
});
