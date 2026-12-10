// Hawaii's special-district fragment checked alone, and every special district of the Census 2026
// listing for Hawaii (LISTING_URL: 16 soil and water conservation districts and the Office of
// Hawaiian Affairs) classified against it with the expand stage's own matcher (PIPE-expand steps
// 1 and 3), before the folder is the state (D-950). The units are built from the listing rows'
// PID6, UNIT_NAME, FUNCTION_NAME and county; the classifier reads only the kind, the name and the
// function. Two saved units (one of each block) are then expanded. Every expected value below is
// worked by hand from the fragment and those rows.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { hiRules } from '@citizenrun/rules/states/hi';
import { hiSpecialDistrictsPart } from '@citizenrun/rules/states/hi/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { titleCaseUnitName } from '../base/listing.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'hi', 'special-districts.yaml');
const SAVED = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'hi',
  'special-districts',
);
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const KONA_SWCD = 'census:102360'; // 88 - SOIL AND WATER CONSERVATION
const OHA = 'census:137838'; // 99 - OTHER MULTI-FUNCTION DISTRICTS

const SWCD = '88 - SOIL AND WATER CONSERVATION';
const OTHER = '99 - OTHER MULTI-FUNCTION DISTRICTS';

/** Hawaii's special districts in the 2026 listing: PID6, UNIT_NAME, FUNCTION_NAME, FIPS_COUNTY. */
const LISTING: readonly (readonly [string, string, string, string])[] = [
  ['124631', "KA'U SOIL AND WATER CONSERVATION DISTRICT", SWCD, '001'],
  ['102360', 'KONA SOIL AND WATER CONSERVATION DISTRICT', SWCD, '001'],
  ['144968', 'MAUNA KEA SOIL AND WATER CONSERVATION DISTRICT', SWCD, '001'],
  ['144969', 'PUNA SOIL AND WATER CONSERVATION DISTRICT', SWCD, '001'],
  ['144970', 'WAIAKEA SOIL AND WATER CONSERVATION DISTRICT', SWCD, '001'],
  ['124632', 'HAMAKUA SOIL AND WATER CONSERVATION DISTRICT', SWCD, '001'],
  ['137838', 'OFFICE OF HAWAIIAN AFFAIRS', OTHER, '003'],
  ['124633', 'SOUTH OAHU SOIL AND WATER CONSERVATION DISTRICT', SWCD, '003'],
  ['144971', 'WEST OAHU SOIL AND WATER CONSERVATION DISTRICT', SWCD, '003'],
  ['144972', 'WINDWARD OAHU SOIL AND WATER CONSERVATION DISTRICT', SWCD, '003'],
  ['144973', 'EAST KAUAI SOIL AND WATER CONSERVATION DISTRICT', SWCD, '007'],
  ['124634', 'WEST KAUAI SOIL AND WATER CONSERVATION DISTRICT', SWCD, '007'],
  ['102361', 'HANA SOIL AND WATER CONSERVATION DISTRICT', SWCD, '009'],
  ['206261', 'MOLOKAI-LANAI SOIL AND WATER CONSERVATION DISTRICT', SWCD, '009'],
  ['124635', 'OLINDA KULA SOIL AND WATER CONSERVATION DISTRICT', SWCD, '009'],
  ['144974', 'WEST MAUI SOIL AND WATER CONSERVATION DISTRICT', SWCD, '009'],
  ['206262', 'CENTRAL MAUI SOIL AND WATER CONSERVATION DISTRICT', SWCD, '009'],
];

function unit([pid6, name, functionName, county]: readonly [
  string,
  string,
  string,
  string,
]): ExpandUnit {
  const key = `census:${pid6}`;
  return {
    key,
    kind: 'special_district',
    name: titleCaseUnitName(name),
    population: null,
    censusActive: true,
    timezone: null,
    unitTypeCode: null,
    functionName,
    schoolLevel: null,
    countyGeoid: `15${county}`,
    placeGeoid: null,
    // A special district's own district is its county approximation (PIPE-base-load step 5).
    ownDistrictKey: `county_approx:${key}`,
    exactViaKeys: [],
  };
}

const UNITS = LISTING.map(unit);

async function fragment(): Promise<StateTemplate> {
  return (await fragmentTemplateForTest(FRAGMENT)).template;
}

/** What PIPE-expand gives a unit: no office for a board the template marks not elected, none for
 * a board whose seats are statewide entries, the placeholder for a unit no block classifies. */
function outcome(template: StateTemplate, u: ExpandUnit): string {
  const match = matchUnit(u, template);
  if (match.kind !== 'special_district') {
    return 'placeholder';
  }
  const block = template.special_districts[match.index];
  if (block?.elected.value === false) {
    return `not elected: ${block.key}`;
  }
  return block?.statewide_seats !== undefined
    ? `statewide seats: ${block.key}`
    : `block: ${String(block?.key)}`;
}

describe('Hawaii special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'HI' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const template = await fragment();
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...hiSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...hiSpecialDistrictsPart.trackSets,
    ]);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['soil-and-water-conservation-district', false],
      ['office-of-hawaiian-affairs', true],
    ]);
  });

  it('a soil and water conservation district gets no office: its directors are elected by land occupiers', async () => {
    // HRS 180-12: "Land occupiers representing individual farms, ranches, or plantations are
    // eligible to have one vote for each one hundred acres or less lying within a district." The
    // block is `elected: false`, so every district of the kind, on every island, gets no office
    // and no placeholder.
    const template = await fragment();
    const swcd = UNITS.filter((u) => u.functionName === SWCD);
    expect(swcd).toHaveLength(16);
    for (const u of swcd) {
      expect(outcome(template, u), u.name).toBe(
        'not elected: soil-and-water-conservation-district',
      );
    }
    expect(swcd.find((u) => u.key === 'census:206261')?.name).toBe(
      'Molokai-lanai Soil and Water Conservation District',
    );
  });

  it("the Office of Hawaiian Affairs gets no placeholder beside its trustees' statewide seats", async () => {
    // Haw. Const. art. XII, § 5: the board of trustees is elected; its nine seats are the statewide
    // family's entries, which the block names (D-993 item 4). The listing unit is classified by its
    // name, and gets no office of its own.
    const template = await fragment();
    const oha = UNITS.find((u) => u.functionName === OTHER);
    expect(oha?.name).toBe('Office of Hawaiian Affairs');
    if (oha === undefined) {
      return;
    }
    expect(outcome(template, oha)).toBe('statewide seats: office-of-hawaiian-affairs');
    const block = template.special_districts.find((b) => b.key === 'office-of-hawaiian-affairs');
    expect(block?.statewide_seats).toEqual([
      'oha-trustee-hawaii-resident',
      'oha-trustee-kauai-resident',
      'oha-trustee-maui-resident',
      'oha-trustee-molokai-resident',
      'oha-trustee-oahu-resident',
      'oha-trustee-at-large',
      'oha-trustee-at-large-2024',
    ]);
    // Another multi-function district of the same code would still be unclassified.
    expect(outcome(template, { ...oha, name: 'Fixture Multi-function District' })).toBe(
      'placeholder',
    );
  });

  it("the family's share of the full-state check: every listed special district is classified or a placeholder", async () => {
    // 17 special districts: 16 classified by the soil and water block (not elected), and the Office
    // of Hawaiian Affairs, whose seats are statewide entries; no placeholder, and no active unit of
    // a kind not `elected: false` is left without an office.
    const template = await fragment();
    const tally = new Map<string, number>();
    for (const u of UNITS) {
      const o = outcome(template, u);
      tally.set(o, (tally.get(o) ?? 0) + 1);
    }
    expect(Object.fromEntries(tally)).toEqual({
      'not elected: soil-and-water-conservation-district': 16,
      'statewide seats: office-of-hawaiian-affairs': 1,
    });
  });
});

/**
 * The ids the fixture template's sections name, which this part does not export, answered with
 * no contest and no track: no assertion reads them.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const own = new Set([...hiSpecialDistrictsPart.schedules, ...hiSpecialDistrictsPart.trackSets]);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !own.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !own.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'HI',
    holidays: (year) => ({ state: 'HI', year, holidays: federalHolidays(year) }),
    parts: [hiSpecialDistrictsPart, stub],
  });
}

let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  scratch = await mkdtemp(join(tmpdir(), 'hi-special-districts-'));
  const templatePath = join(scratch, 'hi.yaml');
  await writeFile(templatePath, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  run = await runPilotExpansion({
    templatePath,
    rules: rulesWithStubs(named),
    units: await loadPilotUnits(SAVED),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('Hawaii special districts on saved units', () => {
  it('each saved unit expands to its offices: a land-occupier district gets none', () => {
    expect(officesOf(run, KONA_SWCD)).toEqual([]);
  });

  it('the Office of Hawaiian Affairs gets no office beside its statewide trustees', () => {
    expect(officesOf(run, OHA)).toEqual([]);
  });

  it('elections follow the schedules: no special district has a contest', () => {
    for (const key of [KONA_SWCD, OHA]) {
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });
});

// The statute pass on the merged folder (D-941, D-942): Hawaii elects no special-district board at
// a public election, so no entry of this family can carry powers, a term start, pay or a pay
// maximum. Soil and water conservation district directors are elected by land occupiers and serve
// without pay (HRS 180-12); the Office of Hawaiian Affairs trustees are statewide entries whose
// powers the statewide family writes.
const MERGED = join(repoRoot(), 'data', 'templates', 'hi');
const FAMILY_TYPES = new Set([
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
  'coop-board',
]);

describe('Hawaii statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: hiRules,
      units: await loadPilotUnits(SAVED),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  it('the merged template writes no special-district office: no board is elected by the public', async () => {
    const text = await readTemplateFile(MERGED);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'HI',
      officeTypeIds,
      powerIds,
      rules: hiRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const template = result.template;
    expect(
      template.special_districts.map((b) => [
        b.key,
        b.elected.value,
        b.offices.length,
        b.statewide_seats?.length ?? 0,
      ]),
    ).toEqual([
      ['soil-and-water-conservation-district', false, 0, 0],
      ['office-of-hawaiian-affairs', true, 0, 7],
    ]);
    expect(template.special_districts[0]?.elected.quote).toBe(
      'Land occupiers representing individual farms, ranches, or plantations are eligible to have one vote for each one hundred acres or less lying within a district.',
    );
    // Every seat the Office of Hawaiian Affairs block names is a statewide entry of the merged
    // folder, so the trustees' powers, term start and pay are carried there.
    const statewideKeys = new Set(template.statewide.map((e) => e.key));
    for (const key of template.special_districts[1]?.statewide_seats ?? []) {
      expect(statewideKeys.has(key), key).toBe(true);
    }
  });

  it('no office of a special-district type exists on the saved units, so none carries statute powers, a term start or pay', () => {
    expect(
      merged.expand.offices
        .filter((o) => FAMILY_TYPES.has(o.office_type_id))
        .map((o) => [o.jurisdiction_key, o.office_type_id]),
    ).toEqual([]);
  });

  it('the saved special districts expand to no office on the merged template, while the state keeps its trustees', () => {
    expect(officesOf(merged, KONA_SWCD)).toEqual([]);
    expect(officesOf(merged, OHA)).toEqual([]);
    // The trustees sit on the state (statewide family), not on the listing unit.
    expect(
      officesOf(merged, 'state:HI').filter((o) => o.title.includes('Office of Hawaiian Affairs'))
        .length,
    ).toBeGreaterThan(0);
  });
});
