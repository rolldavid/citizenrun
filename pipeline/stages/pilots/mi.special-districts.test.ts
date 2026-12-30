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
import { miRules } from '@citizenrun/rules/states/mi';
import { miSpecialDistrictsPart } from '@citizenrun/rules/states/mi/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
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
      ['appointed-district-library', false],
      ['elected-district-library', true],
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

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: the conservation directors' powers are quoted from Part 93 of the Natural Resources
// and Environmental Protection Act as the Legislature publishes it; every expected value is written
// by hand from that text.
describe('Michigan statute pass, special-district', () => {
  const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'mi');
  const MCL_9307 = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-324-9307';
  const MCL_9308 = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-324-9308';
  const PLANS =
    '(j) To develop comprehensive plans for the conservation of farmland, forestland, and natural resources and for the control and prevention of soil erosion within the district or other conservation districts.';
  const STAFF =
    'The board may employ a secretary, technical experts, and such other officers, agents, and employees, permanent and temporary, as the board may require, and shall determine their qualifications, duties, and compensation.';

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: miRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 240_000);

  /** The merged template's special-district entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.special_districts
      .flatMap((b) => b.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no special-district entry ${key}`);
    }
    return found;
  }

  /** The power rows of the merged run's offices of this jurisdiction, sorted by power. */
  function powerRows(jurisdictionKey: string): (string | number | null)[][] {
    const slugs = new Set(officesOf(merged, jurisdictionKey).map((o) => o.slug));
    return merged.expand.officePowers
      .filter((p) => slugs.has(p.office_key))
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  }

  it('the merged folder carries this fragment', () => {
    for (const entry of fragment.template.special_districts.flatMap((b) => b.offices)) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
  });

  it('statute powers carry their quotes', () => {
    // MCL 324.9308(1)(j): the board develops the district's conservation plans; the department
    // approves and coordinates every district's programs (MCL 324.9304(c)), so relevance 2.
    // MCL 324.9307(7): the board alone hires its staff and fixes their pay.
    const entry = mergedEntry('conservation-district-directors');
    expect(entry.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url])).toEqual([
      ['soil-water-conservation', 2, PLANS, MCL_9308],
      ['public-employee-bargaining', 3, STAFF, MCL_9307],
    ]);
    expect(entry.powers.map((p) => p.citation)).toEqual(['MCL 324.9308(1)(j)', 'MCL 324.9307(7)']);
    expect(officesOf(merged, WAYNE_CONSERVATION).map((o) => o.title)).toEqual([DIRECTORS]);
    expect(powerRows(WAYNE_CONSERVATION)).toEqual([
      ['public-employee-bargaining', 3, STAFF, MCL_9307],
      ['soil-water-conservation', 2, PLANS, MCL_9308],
    ]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The type's one default is carried, now quoted, at the statute's relevance 2, not 3.
    expect([
      ...(defaults.get('soil-water-conservation-board') ?? new Map<string, number>()),
    ]).toEqual([['soil-water-conservation', 3]]);
    // A placeholder is a `special-district-other` office with no template entry and no default:
    // no power rows. An appointed district has no office at all.
    expect(defaults.has('special-district-other')).toBe(false);
    for (const key of [PLYMOUTH_LIBRARY, THREE_RIVERS_HEALTH]) {
      expect(
        officesOf(merged, key).map((o) => o.office_type_id),
        key,
      ).toEqual(['special-district-other']);
      expect(powerRows(key), key).toEqual([]);
    }
    for (const [block, key] of Object.entries(NO_PUBLIC_BOARD)) {
      expect(officesOf(merged, key), block).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // Part 93 fixes no day a director's term begins: a director "shall hold office until a
    // successor has been elected and qualified" after the department certifies the annual
    // meeting's election (MCL 324.9307(3)), within 90 days (MCL 324.9307(4)). Nothing is written.
    for (const entry of merged.template.template.special_districts.flatMap((b) => b.offices)) {
      expect(entry.term_start, entry.key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // "A director may be paid a per diem for time spent undertaking his or her duties as a
    // director." (MCL 324.9307(5)): the board sets it, with no amount and no maximum in the part.
    const entry = mergedEntry('conservation-district-directors');
    expect([entry.pay, entry.pay_range]).toEqual([{ local: true }, null]);
    const [directors] = officesOf(merged, WAYNE_CONSERVATION);
    expect([
      directors?.pay_kind,
      directors?.pay_amount_cents,
      directors?.pay_period,
      directors?.pay_max_cents,
      directors?.pay_max_period,
    ]).toEqual([null, null, null, null, null]);
  });
});
