// Oklahoma's special-district fragment (D-950, D-951): checked alone and expanded in process over
// saved special districts with the family's own rules part, before the folder is the state. The
// main folder holds one unit of every block but the conservancy districts (Muskogee, Jackson, Logan
// and Cleveland counties); `others/` holds a conservancy district and a district no block
// classifies (Okmulgee and Tulsa counties). Every expected value below is worked by hand from the
// fragment, its cited sections and the saved listing rows, never computed by the code under test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { okRules } from '@citizenrun/rules/states/ok';
import { okSpecialDistrictsPart } from '@citizenrun/rules/states/ok/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ok', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ok',
  'special-districts',
);

// The two elected blocks.
const GOOSENECK_BEND_FIRE = 'census:220132'; // 24 - LOCAL FIRE PROTECTION, Muskogee
const MUSKOGEE_CONSERVATION = 'census:154465'; // 88 - SOIL AND WATER CONSERVATION, Muskogee
// One unit of each block whose board is elected by members or landowners, or appointed.
const NO_PUBLIC_BOARD = {
  'rural-water-sewer-gas-solid-waste-district': 'census:214599', // Muskogee County RWD 14
  'master-conservancy-district': 'census:154329', // Central Oklahoma MCD, Cleveland
  'conservancy-district': 'census:191276', // Okmulgee Creek Conservancy District (others/)
  'irrigation-district': 'census:111446', // Lugert Altus Irrigation District, Jackson
  'housing-authority': 'census:133122', // Muskogee City Housing Authority
  'emergency-medical-service-district': 'census:133121', // Muskogee County EMS District
  'circuit-engineering-district': 'census:249153', // Eastern Oklahoma CED 2, Muskogee
  'public-library-system': 'census:111467', // Eastern Oklahoma District Library System
  'rural-road-improvement-district': 'census:221728', // Oak Springs RRID, Logan
  'port-authority': 'census:154468', // Muskogee City-County Port Authority
} as const;
// And one that no block classifies.
const TULSA_WATER_IMPROVEMENT = 'census:220131'; // 91 - WATER SUPPLY UTILITY, Tulsa (others/)

const IN_OTHERS: ReadonlySet<string> = new Set([
  NO_PUBLIC_BOARD['conservancy-district'],
  TULSA_WATER_IMPROVEMENT,
]);

const FIRE_TITLE = 'Gooseneck Bend Fire Protection District Director';
const POSITION = (n: 1 | 2 | 3) =>
  `Muskogee County Conservation District Director, Position ${String(n)}`;

let fragment: FragmentTemplate;
let main: PilotRun;
let others: PilotRun;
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
  scratch = await mkdtemp(join(tmpdir(), 'ok-special-districts-'));
  const templatePath = join(scratch, 'ok.yaml');
  await writeFile(templatePath, fragment.text);
  const rules: StateRules = composeStateRules({
    state: 'OK',
    holidays: (year) => ({ state: 'OK', year, holidays: federalHolidays(year) }),
    parts: [okSpecialDistrictsPart, stubbedSectionsPart(fragment.template, okSpecialDistrictsPart)],
  });
  const expand = async (folder: string) =>
    runPilotExpansion({
      templatePath,
      rules,
      units: await loadPilotUnits(folder),
      today: TODAY,
      now: NOW,
    });
  main = await expand(FIXTURE);
  others = await expand(join(FIXTURE, 'others'));
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function runOf(key: string): PilotRun {
  return IN_OTHERS.has(key) ? others : main;
}

type Row = readonly [string, string, number, boolean, string];

function offices(key: string): readonly Row[] {
  return officesOf(runOf(key), key).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function officeTitled(title: string) {
  const found = main.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function elections(title: string): readonly (readonly [string, string, string | null])[] {
  return electionsOf(main, officeTitled(title).slug).map(
    (e) => [e.election_date, e.kind, e.party] as const,
  );
}

describe('Oklahoma special districts', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts',
      { officeTypeIds },
      { state: 'OK' },
    );
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', () => {
    const entries = fragment.template.special_districts.flatMap((b) => b.offices);
    expect(entries.map((o) => o.key)).toEqual([
      'fire-protection-district-directors',
      'conservation-district-director-position-1',
      'conservation-district-director-position-2',
      'conservation-district-director-position-3',
    ]);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...okSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...okSpecialDistrictsPart.trackSets,
    ]);
    // D-321's order: fire, water (each statutory kind), hospital (no unit), soil and water; then
    // the rest, largest unit count first.
    expect(fragment.template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['fire-protection-district', true],
      ['rural-water-sewer-gas-solid-waste-district', false],
      ['master-conservancy-district', false],
      ['conservancy-district', false],
      ['irrigation-district', false],
      ['conservation-district', true],
      ['housing-authority', false],
      ['emergency-medical-service-district', false],
      ['circuit-engineering-district', false],
      ['public-library-system', false],
      ['rural-road-improvement-district', false],
      ['port-authority', false],
    ]);
    for (const block of fragment.template.special_districts) {
      expect(block.elected.source_url, block.key).toMatch(
        /^https:\/\/www\.oklegislature\.gov\/(OK_Statutes|OKStatutes)\/CompleteTitles\//,
      );
    }
  });

  it('a special district of each block gets its board', () => {
    // A fire protection district: the statute's three directors (19 O.S. § 901.5(B)); a
    // conservation district: its three elected positions of five directors, one seat each
    // (27A O.S. § 3-3-201).
    expect(offices(GOOSENECK_BEND_FIRE)).toEqual([
      [FIRE_TITLE, 'fire-district-board', 3, false, `county_approx:${GOOSENECK_BEND_FIRE}`],
    ]);
    expect([...offices(MUSKOGEE_CONSERVATION)].sort((a, b) => (a[0] < b[0] ? -1 : 1))).toEqual(
      ([1, 2, 3] as const).map((n) => [
        POSITION(n),
        'soil-water-conservation-board',
        1,
        false,
        `county_approx:${MUSKOGEE_CONSERVATION}`,
      ]),
    );
    const fire = officeTitled(FIRE_TITLE);
    expect([fire.body_size, fire.term_years, fire.partisan]).toEqual([3, 6, false]);
    const conservation = officeTitled(POSITION(1));
    expect([conservation.body_size, conservation.term_years, conservation.partisan]).toEqual([
      5,
      3,
      false,
    ]);
  });

  it('a member-elected or appointed district gets no office', () => {
    // Rural water districts' members, conservancy and irrigation landowners and road district
    // property owners elect their boards; the other kinds are appointed: no office, no placeholder.
    for (const [block, key] of Object.entries(NO_PUBLIC_BOARD)) {
      expect(offices(key), block).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(TULSA_WATER_IMPROVEMENT)).toEqual([
      [
        'Tulsa County Water Improvement District 3',
        'special-district-other',
        1,
        true,
        `county_approx:${TULSA_WATER_IMPROVEMENT}`,
      ],
    ]);
    const placeholder = officesOf(others, TULSA_WATER_IMPROVEMENT)[0];
    expect([placeholder?.term_years, placeholder?.partisan, placeholder?.seats_up_next]).toEqual([
      null,
      null,
      null,
    ]);
    expect(electionsOf(others, placeholder?.slug ?? '')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 2026-12-14 (2025-11-09) to 1,095 days after
    // (2029-12-13). The fire board's groups elect one seat in each even year at the General
    // Election (2026: November 3; 2028: November 7); the odd-year days (November 18, 2025, moved
    // off Veterans Day, and November 9, 2027) elect no seat of a three-member board.
    expect(elections(FIRE_TITLE)).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(officeTitled(FIRE_TITLE).seats_up_next).toBe(1);
    // A conservation district elects one position on the first Tuesday in June of each year, in
    // turn: position 1 in 2026 and 2029, position 2 in 2027, position 3 in 2028 (and 2025, before
    // the window).
    expect(elections(POSITION(1))).toEqual([
      ['2026-06-02', 'general', null],
      ['2029-06-05', 'general', null],
    ]);
    expect(elections(POSITION(2))).toEqual([['2027-06-01', 'general', null]]);
    expect(elections(POSITION(3))).toEqual([['2028-06-06', 'general', null]]);
    for (const n of [1, 2, 3] as const) {
      expect(officeTitled(POSITION(n)).seats_up_next, POSITION(n)).toBe(1);
    }
    for (const key of Object.values(NO_PUBLIC_BOARD)) {
      const run = runOf(key);
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });

  it('the filing comes from the part', () => {
    // 2028: July 4 is a Tuesday, so candidates file from Monday July 10 to Wednesday July 12 at
    // 5 p.m. (19 O.S. § 901.5(E)(4)). 2027: May 1 is a Saturday, so conservation candidates file
    // from Monday May 3 to Friday May 14.
    const fireElection = electionsOf(main, officeTitled(FIRE_TITLE).slug).find(
      (e) => e.election_date === '2028-11-07',
    );
    expect(
      main.deadlines.tracks
        .filter((t) => t.election_key === fireElection?.source_key)
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
    ).toEqual([['nonpartisan', '2028-07-10', '2028-07-12', '17:00']]);
    const conservationElection = electionsOf(main, officeTitled(POSITION(2)).slug).find(
      (e) => e.election_date === '2027-06-01',
    );
    expect(
      main.deadlines.tracks
        .filter((t) => t.election_key === conservationElection?.source_key)
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
    ).toEqual([['nonpartisan', '2027-05-03', '2027-05-14', null]]);
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: the fire directors' powers are quoted from Title 19 and the conservation directors'
// from Title 27A, as the Legislature publishes them; every expected value is written by hand from
// those texts.
describe('Oklahoma statute pass, special-district', () => {
  const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ok');
  const TITLE_19 = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os19.pdf';
  const TITLE_27A = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os27A.pdf';
  const LEVY =
    '1. Except as otherwise provided by this subsection, the board shall also levy an annual assessment sufficient to care for the cost of operation of the district and the maintenance of the fire department and its equipment, and for payment of salaries of the officers and employees of the district, provided, that no such annual assessment for operation, maintenance, and salaries shall exceed seven (7) mills on the dollar of assessed value of the property in the district.';
  const FIRE_STAFF =
    '7. Employ such officers and employees as may be required, fix their compensation and prescribe their duties;';
  const PROGRAMS =
    '8. Develop resource conservation programs and annual work plans as provided in the Conservation District Act;';
  const CONSERVATION_STAFF =
    'A. The directors of a district may employ a secretary, technical experts and other employees as necessary and determine their duties and compensation.';
  const CONSERVATION_KEYS = [1, 2, 3].map(
    (n) => `conservation-district-director-position-${String(n)}`,
  );

  let mergedMain: PilotRun;
  let mergedOthers: PilotRun;

  beforeAll(async () => {
    const expand = async (folder: string) =>
      runPilotExpansion({
        templatePath: STATE_TEMPLATE,
        rules: okRules,
        units: await loadPilotUnits(folder),
        today: TODAY,
        now: NOW,
      });
    mergedMain = await expand(FIXTURE);
    mergedOthers = await expand(join(FIXTURE, 'others'));
  }, 240_000);

  /** The merged template's special-district entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = mergedMain.template.template.special_districts
      .flatMap((b) => b.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no special-district entry ${key}`);
    }
    return found;
  }

  function mergedOffice(run: PilotRun, title: string) {
    const found = run.expand.offices.find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  /** The power rows of the merged run's office with this title, sorted by power. */
  function powerRows(run: PilotRun, title: string): (string | number | null)[][] {
    const slug = mergedOffice(run, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  }

  /** Rows sorted by power, as `powerRows` gives them. */
  const byPower = (rows: (string | number)[][]) =>
    [...rows].sort((a, b) => String(a[0]).localeCompare(String(b[0])));

  it('the merged folder carries this fragment', () => {
    for (const entry of fragment.template.special_districts.flatMap((b) => b.offices)) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
  });

  it('statute powers carry their quotes', () => {
    // 19 O.S. § 901.19(B)(1): the board levies the operating assessment itself up to seven mills;
    // § 901.7(A)(7): it fixes its employees' pay, shared through arbitration (§ 901.30-3(B)).
    const fire = [
      ['property-tax-levy', 3, LEVY, TITLE_19],
      ['public-employee-bargaining', 2, FIRE_STAFF, TITLE_19],
    ];
    const fireEntry = mergedEntry('fire-protection-district-directors');
    expect(fireEntry.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url])).toEqual(
      fire,
    );
    expect(fireEntry.powers.map((p) => p.citation)).toEqual([
      '19 O.S. § 901.19(B)(1)',
      '19 O.S. § 901.7(A)(7)',
    ]);
    expect(powerRows(mergedMain, FIRE_TITLE)).toEqual(byPower(fire));
    // 27A O.S. § 3-3-105(A)(8): the district's programs, which the Commission adopts or revises
    // (§ 3-3-108(E)); § 3-3-103(A): the directors' own employees.
    const conservation = [
      ['soil-water-conservation', 2, PROGRAMS, TITLE_27A],
      ['public-employee-bargaining', 3, CONSERVATION_STAFF, TITLE_27A],
    ];
    for (const key of CONSERVATION_KEYS) {
      const entry = mergedEntry(key);
      expect(
        entry.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]),
        key,
      ).toEqual(conservation);
      expect(
        entry.powers.map((p) => p.citation),
        key,
      ).toEqual(['27A O.S. § 3-3-105(A)(8)', '27A O.S. § 3-3-103(A)']);
    }
    for (const n of [1, 2, 3] as const) {
      expect(powerRows(mergedMain, POSITION(n)), POSITION(n)).toEqual(byPower(conservation));
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The conservation board's one default is carried at the statute's relevance (2, not 3), and
    // the pay of its own staff is added; the fire board's type has no default at all.
    expect([
      ...(defaults.get('soil-water-conservation-board') ?? new Map<string, number>()),
    ]).toEqual([['soil-water-conservation', 3]]);
    expect(defaults.has('fire-district-board')).toBe(false);
    expect(powerRows(mergedMain, POSITION(1)).map((r) => [r[0], r[1]])).toEqual([
      ['public-employee-bargaining', 3],
      ['soil-water-conservation', 2],
    ]);
    // A placeholder is a `special-district-other` office with no template entry and no default:
    // no power rows. A member-elected or appointed district has no office at all.
    expect(powerRows(mergedOthers, 'Tulsa County Water Improvement District 3')).toEqual([]);
    for (const key of Object.values(NO_PUBLIC_BOARD)) {
      const run = IN_OTHERS.has(key) ? mergedOthers : mergedMain;
      expect(officesOf(run, key), key).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // 27A O.S. § 3-3-201(B)(1): "staggered terms beginning July 1", so the June election's winner
    // takes office on July 1 of the same year. No section read fixes the day a fire director's term
    // begins (§ 901.5(B) says only that a successor is elected at the General Election).
    for (const key of CONSERVATION_KEYS) {
      const rule = mergedEntry(key).term_start;
      expect(rule?.value, key).toEqual({ month: 7, day: 1, nth_weekday: null, year_offset: 0 });
      expect([rule?.citation, rule?.source_url], key).toEqual([
        '27A O.S. § 3-3-201(B)(1)',
        TITLE_27A,
      ]);
      expect(rule === null ? null : termStartDate(rule.value, 2026), key).toBe('2026-07-01');
    }
    expect(mergedEntry('fire-protection-district-directors').term_start).toBeNull();
  });

  it('school and district pay and ceilings', () => {
    // 19 O.S. § 901.6: "The chairman and members of the board shall serve without compensation."
    const fire = mergedOffice(mergedMain, FIRE_TITLE);
    expect([
      fire.pay_kind,
      fire.pay_amount_cents,
      fire.pay_period,
      fire.pay_max_cents,
      fire.pay_max_period,
    ]).toEqual(['none', 0, 'year', null, null]);
    // 27A O.S. § 3-3-201(G): a per diem of at most $50 a meeting, as the Commission sets it. The
    // entry marks local pay ({ local: true }) with no numeric amount; the maximum belongs to the
    // statute pay file, which this harness does not join, so no pay or maximum column of a
    // conservation director is set here.
    for (const n of [1, 2, 3] as const) {
      const office = mergedOffice(mergedMain, POSITION(n));
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        POSITION(n),
      ).toEqual([null, null, null, null, null]);
    }
    for (const key of CONSERVATION_KEYS) {
      expect([mergedEntry(key).pay, mergedEntry(key).pay_range], key).toEqual([
        { local: true },
        null,
      ]);
    }
  });
});
