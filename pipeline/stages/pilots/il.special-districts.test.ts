// Illinois's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, one unclassified) with the state's own rules module, before the folder
// is the state (D-950, D-951). Every expected value below is worked by hand from the fragment, the
// saved listing rows and the Illinois rules module; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ilRules } from '@citizenrun/rules/states/il';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'il', 'special-districts.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'il',
  'single-file',
  'zz-il.yaml',
);
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'il',
  'special-districts',
);

// One saved unit per block of the fragment, and one that no block classifies.
const MWRD = 'census:125468';
const SPRINGFIELD_EXPOSITION = 'census:204392';
const SPRINGFIELD_PARK = 'census:146706';
const WINNETKA_LIBRARY = 'census:217583';
const FAYETTE_HOSPITAL = 'census:145906';
const NORTH_COOK_SWCD = 'census:145684';
const LINCOLN_LANSING_DRAINAGE = 'census:212446';
const CHICAGO_HOUSING = 'census:103200';
const AVENA_CEMETERY = 'census:145915';
const CHICAGO_GARY_AIRPORT = 'census:137936';
const CHICAGO_PUBLIC_BUILDING = 'census:145700';
const DES_PLAINES_MOSQUITO = 'census:145628';
const FOREST_RIVER_LIGHTING = 'census:103215';
const WEST_SUBURBAN_TRANSIT = 'census:206307';
const MUNICIPAL_ELECTRIC_AGENCY = 'census:206445';
const MASSAC_TUBERCULOSIS = 'census:146486';
const BARRINGTON_FIRE = 'census:103190';

/** The keys of the single file's blocks this fragment carries unchanged. */
const MOVED = ['park-district', 'public-library-district'];

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The Illinois module with the ids of the stubbed sections (the fixture template's township,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; this family's offices name only ids the Illinois module exports.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(ilRules.schedules);
  const trackSets = new Set(ilRules.trackSets);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !schedules.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !trackSets.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'IL',
    holidays: (year) => ilRules.holidays(year),
    parts: [stub],
    base: ilRules,
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'il-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'il.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean, string];

function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string | null][] {
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string | null] => [
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

describe('Illinois special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'IL' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names only schedules and track sets the Illinois module exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const ids = template.special_districts.flatMap((b) =>
      b.offices.flatMap((o) => [o.schedule, o.track_set]),
    );
    const exported = new Set([...ilRules.schedules, ...ilRules.trackSets]);
    expect(ids.filter((id) => !exported.has(id))).toEqual([]);
    expect(ids.length).toBeGreaterThan(0);
  });

  it('the moved entries are unchanged', async () => {
    const single = StateTemplateSchema.parse(
      parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'il.yaml'),
    );
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    for (const key of MOVED) {
      const before = single.special_districts.find((b) => b.key === key);
      const after = template.special_districts.find((b) => b.key === key);
      expect(before, key).toBeDefined();
      expect(after, key).toEqual(before);
    }
    // The single file's public water district block is not carried: 70 ILCS 3705/4.2 lets each
    // district choose an elected or an appointed board, so the kind gets no block and its units the
    // placeholder office (PIPE-template-schema).
    expect(single.special_districts.map((b) => b.key)).toEqual(['public-water-district', ...MOVED]);
    expect(template.special_districts.some((b) => b.key === 'public-water-district')).toBe(false);
  });

  it('each saved unit expands to its offices', () => {
    expect(offices(MWRD)).toEqual([
      [
        'Metro Water Reclamation of Greater Chicago Board of Trustees',
        'water-district-board',
        9,
        false,
        `county_approx:${MWRD}`,
      ],
    ]);
    expect(offices(SPRINGFIELD_EXPOSITION)).toEqual([
      [
        'Springfield Metropolitan Exposition and Auditorium Authority Board',
        'special-district-other',
        11,
        false,
        `county_approx:${SPRINGFIELD_EXPOSITION}`,
      ],
    ]);
    expect(offices(SPRINGFIELD_PARK)).toEqual([
      [
        'Springfield Park District Board of Commissioners',
        'special-district-other',
        5,
        false,
        `county_approx:${SPRINGFIELD_PARK}`,
      ],
    ]);
    expect(offices(WINNETKA_LIBRARY)).toEqual([
      [
        'Winnetka-northfield Public Library District Board of Trustees',
        'special-district-other',
        7,
        false,
        `county_approx:${WINNETKA_LIBRARY}`,
      ],
    ]);
    // Boards appointed, or chosen by landowners, create no office and no placeholder.
    for (const key of [
      FAYETTE_HOSPITAL,
      NORTH_COOK_SWCD,
      LINCOLN_LANSING_DRAINAGE,
      CHICAGO_HOUSING,
      AVENA_CEMETERY,
      CHICAGO_GARY_AIRPORT,
      CHICAGO_PUBLIC_BUILDING,
      DES_PLAINES_MOSQUITO,
      FOREST_RIVER_LIGHTING,
      WEST_SUBURBAN_TRANSIT,
      MUNICIPAL_ELECTRIC_AGENCY,
      MASSAC_TUBERCULOSIS,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
    // A fire protection district's board is appointed or elected as each district decides
    // (70 ILCS 705/4, 4a): no block, so the placeholder office with no election.
    expect(offices(BARRINGTON_FIRE)).toEqual([
      [
        'Barrington Countryside Fire Protection District',
        'special-district-other',
        1,
        true,
        `county_approx:${BARRINGTON_FIRE}`,
      ],
    ]);
    expect(elections(BARRINGTON_FIRE)).toEqual([]);
  });

  it('the water reclamation district elects three trustees at each general election', () => {
    // 70 ILCS 2605/3: nine trustees, three at each general election, for six years; nominated at
    // the general primary (10 ILCS 5/2A-1.2(b)(1)), the third Tuesday in March.
    expect(elections(MWRD)).toEqual([
      ['2026-03-17', 'primary', 'democratic'],
      ['2026-03-17', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2028-03-21', 'primary', 'democratic'],
      ['2028-03-21', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    const [office] = officesOf(run, MWRD);
    expect(office?.seats_up_next).toBe(3);
  });

  it('the Springfield exposition authority elects its groups at the consolidated election', () => {
    // 70 ILCS 200/255-65: six-year terms from the 1981, 1983 and 1985 elections (4, 4 and 3
    // members): 2027 elects the 1985 group's 3 seats, 2029 the 1981 group's 4 seats; the first
    // Tuesday in April, with no primary (10 ILCS 5/2A-1.2(d)).
    expect(elections(SPRINGFIELD_EXPOSITION)).toEqual([
      ['2027-04-06', 'general', null],
      ['2029-04-03', 'general', null],
    ]);
    const [office] = officesOf(run, SPRINGFIELD_EXPOSITION);
    expect(office?.seats_up_next).toBe(3);
  });

  it('a six-year board on a two-year cycle with no stagger has no known years', () => {
    // Park commissioners and library trustees serve six years at a consolidated election held
    // every two years, and no source says which seats are up when: not known yet.
    expect(elections(SPRINGFIELD_PARK)).toEqual([]);
    expect(elections(WINNETKA_LIBRARY)).toEqual([]);
  });
});
