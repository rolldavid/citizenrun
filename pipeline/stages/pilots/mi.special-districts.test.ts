// Michigan's special-district fragment (D-950, D-951): checked alone and expanded in process over
// saved special districts with the family's own rules part, before the folder is the state. The
// folder holds one unit of each block (Wayne, Kalkaska) and two districts no block classifies: a
// district library, whose agreement chooses an elected or an appointed board, and a hospital board
// that is not a hospital authority (St. Joseph). Every expected value below is worked by hand from
// the fragment, its cited sections and the saved listing rows, never computed by the code under
// test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { miSpecialDistrictsPart } from '@citizenrun/rules/states/mi/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mi', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'mi',
  'special-districts',
);

// The elected block.
const WAYNE_CONSERVATION = 'census:106639'; // 88 - SOIL AND WATER CONSERVATION, Wayne
// One unit of each block whose board is appointed.
const NO_PUBLIC_BOARD = {
  'hospital-authority': 'census:128585', // Kalkaska County Hospital Authority
  'cooperative-library': 'census:211356', // The Library Network, Wayne
  'port-authority': 'census:128612', // Detroit-Wayne County Port Authority
} as const;
// And two that no block classifies.
const PLYMOUTH_LIBRARY = 'census:149813'; // 52 - LIBRARIES, Wayne: a district library
const THREE_RIVERS_HEALTH = 'census:149795'; // 40 - HOSPITALS, St. Joseph: not a hospital authority

const DIRECTORS = 'Wayne County Conservation District Director';

let fragment: FragmentTemplate;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks.
 */
function stubbedSectionsPart(template: StateTemplate, part: StateRulesPart): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !part.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !part.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  scratch = await mkdtemp(join(tmpdir(), 'mi-special-districts-'));
  const templatePath = join(scratch, 'mi.yaml');
  await writeFile(templatePath, fragment.text);
  const rules: StateRules = composeStateRules({
    state: 'MI',
    holidays: (year) => ({ state: 'MI', year, holidays: federalHolidays(year) }),
    parts: [miSpecialDistrictsPart, stubbedSectionsPart(fragment.template, miSpecialDistrictsPart)],
  });
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

type Row = readonly [string, string, number, boolean, string];

function offices(key: string): readonly Row[] {
  return officesOf(run, key).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

describe('Michigan special districts', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts',
      { officeTypeIds },
      { state: 'MI' },
    );
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', () => {
    const entries = fragment.template.special_districts.flatMap((b) => b.offices);
    expect(entries.map((o) => o.key)).toEqual(['conservation-district-directors']);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...miSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...miSpecialDistrictsPart.trackSets,
    ]);
    // D-321's order: fire and water (no block: each unit's articles or charter choose its board),
    // hospital, soil and water; then the rest, largest unit count first.
    expect(fragment.template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['hospital-authority', false],
      ['conservation-district', true],
      ['cooperative-library', false],
      ['port-authority', false],
    ]);
    for (const block of fragment.template.special_districts) {
      expect(block.elected.source_url, block.key).toMatch(
        /^https:\/\/www\.legislature\.mi\.gov\/Laws\/MCL\?objectName=mcl-/,
      );
    }
    expect(fragment.template.calendar_pages).toEqual([]);
  });

  it('a special district of each block gets its board', () => {
    // A conservation district: five directors elected at large (MCL 324.9307(1)), four-year
    // terms, nonpartisan, on the district's own county approximation.
    expect(offices(WAYNE_CONSERVATION)).toEqual([
      [DIRECTORS, 'soil-water-conservation-board', 5, false, `county_approx:${WAYNE_CONSERVATION}`],
    ]);
    const [directors] = officesOf(run, WAYNE_CONSERVATION);
    expect([directors?.body_size, directors?.term_years, directors?.partisan]).toEqual([
      5,
      4,
      false,
    ]);
  });

  it('an appointed district gets no office', () => {
    // Hospital authorities' boards are appointed by the member cities, villages and townships
    // (MCL 331.5(1)); cooperative library boards represent the participating libraries
    // (MCL 397.557); the port authority's members are appointed (MCL 120.105(5)).
    for (const [block, key] of Object.entries(NO_PUBLIC_BOARD)) {
      expect(offices(key), block).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(PLYMOUTH_LIBRARY)).toEqual([
      [
        'Plymouth Library District',
        'special-district-other',
        1,
        true,
        `county_approx:${PLYMOUTH_LIBRARY}`,
      ],
    ]);
    // A hospital board whose name is not a hospital authority's is not classified by the
    // hospital block's name pattern.
    expect(offices(THREE_RIVERS_HEALTH)).toEqual([
      [
        'Three Rivers Health Governing Board',
        'special-district-other',
        1,
        true,
        `county_approx:${THREE_RIVERS_HEALTH}`,
      ],
    ]);
    for (const key of [PLYMOUTH_LIBRARY, THREE_RIVERS_HEALTH]) {
      const placeholder = officesOf(run, key)[0];
      expect([placeholder?.term_years, placeholder?.partisan, placeholder?.seats_up_next]).toEqual([
        null,
        null,
        null,
      ]);
      expect(electionsOf(run, placeholder?.slug ?? ''), key).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // Each board sets its annual meeting's date (MCL 324.9307(2)), so the directors have no
    // election in the window, no seats up and no filing track.
    const [directors] = officesOf(run, WAYNE_CONSERVATION);
    expect(electionsOf(run, directors?.slug ?? '')).toEqual([]);
    expect(run.deadlines.tracks).toEqual([]);
    for (const key of Object.values(NO_PUBLIC_BOARD)) {
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });
});
