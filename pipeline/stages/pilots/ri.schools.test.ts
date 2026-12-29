// Rhode Island's school and education boards fragment (D-950, D-951): checked alone, and expanded
// over saved school units (Providence, Newport, Pawtucket, Warwick, Central Falls and the Chariho
// regional district) with the family's rules part. Every expected value below is written by hand
// from the fragment, the saved units and the cited sections, never computed by the code under test.
// Only this family's offices are asserted on.
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { riRules } from '@citizenrun/rules/states/ri';
import { riHolidays } from '@citizenrun/rules/states/ri/holidays';
import { riSchoolsPart } from '@citizenrun/rules/states/ri/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { GovernmentType, OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ri', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ri', 'schools');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'ri',
  'schools',
);
const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');

const PROVIDENCE = 'census:213310'; // Providence School District, under the city's hybrid board
const NEWPORT = 'census:207474'; // Newport School District, a city's dependent system
const PAWTUCKET = 'census:207475'; // Pawtucket School District, a committee on party tickets
const WARWICK = 'census:118574'; // Warwick School District, a committee without party marks
const CENTRAL_FALLS = 'census:227362'; // Central Falls School District, no committee election
const CHARIHO = 'census:182718'; // Chariho Regional School District, governed by its own act

type FragmentOffices = {
  readonly government_types: readonly GovernmentType[];
};

let fragment: FragmentTemplate;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRules): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !rules.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !rules.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  scratch = await mkdtemp(join(tmpdir(), 'ri-schools-'));
  const templatePath = join(scratch, 'ri.yaml');
  await writeFile(templatePath, fragment.text);
  const own = composeStateRules({ state: 'RI', holidays: riHolidays, parts: [riSchoolsPart] });
  const rules = composeStateRules({
    state: 'RI',
    holidays: riHolidays,
    parts: [riSchoolsPart, stubbedSectionsPart(fragment.template, own)],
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

/** A unit's offices as [office type, title, seats, placeholder, district key], by title. */
function offices(key: string) {
  return officesOf(run, key)
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder, o.district_key] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

/** The template key of each of a unit's offices. */
function keysOf(key: string): readonly (string | null)[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key).map((o) => templateKey.get(o.slug) ?? null);
}

function onlyOffice(key: string) {
  const [office, ...rest] = officesOf(run, key);
  if (office === undefined || rest.length > 0) {
    throw new Error(`expected one office on ${key}`);
  }
  return office;
}

const electionRows = (slug: string) =>
  electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party] as const);

async function mine(): Promise<FragmentOffices> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as FragmentOffices;
}

describe('RI school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'RI' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', async () => {
    const entries = (await mine()).government_types.flatMap((type) => type.offices);
    expect(new Set(entries.map((o) => o.schedule))).toEqual(new Set(riSchoolsPart.schedules));
    expect(new Set(entries.map((o) => o.track_set))).toEqual(new Set(riSchoolsPart.trackSets));
    expect(entries).toHaveLength(45);
    expect(entries.every((o) => o.placeholder !== true)).toBe(true);
    for (const id of [...riSchoolsPart.schedules, ...riSchoolsPart.trackSets]) {
      expect(id.startsWith('ri_school_'), id).toBe(true);
    }
  });

  it('one school district type and no statewide education office', async () => {
    // The board of education and its councils (R.I. Gen. Laws §§ 16-97-1, 16-59-2, 16-60-2), the
    // commissioner (§ 16-60-6) and the University's trustees (§ 16-32-2.2) are appointed, and each
    // superintendent is employed by its committee (§ 16-2-9(a)(12)): no statewide key, no county
    // type (Rhode Island has no county government).
    const types = (await mine()).government_types;
    expect(
      types.map((t) => [t.key, t.kind, t.unit_type_codes, t.elected.value, t.offices.length]),
    ).toEqual([['school-district', 'school_district', null, true, 45]]);
    const keys = Object.keys(
      parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as Record<string, unknown>,
    ).sort();
    expect(keys).toEqual(['calendar_pages', 'government_types', 'schema_version', 'state']);
    expect(fragment.stubbed).toContain('statewide');
  });

  it("Providence's elected members sit on their regions, falling back to the city", () => {
    // The city's page: five elected members, one from each of five school board regions, beside
    // five appointed ones; the regions have no TIGER layer, so each stands in on the district.
    const rows = offices(PROVIDENCE);
    expect(
      rows.map(([type, title, seats, placeholder]) => [type, title, seats, placeholder]),
    ).toEqual([
      ['school-board', 'Providence School Board member, Region 1', 1, false],
      ['school-board', 'Providence School Board member, Region 2', 1, false],
      ['school-board', 'Providence School Board member, Region 3', 1, false],
      ['school-board', 'Providence School Board member, Region 4', 1, false],
      ['school-board', 'Providence School Board member, Region 5', 1, false],
    ]);
    expect(new Set(keysOf(PROVIDENCE))).toEqual(new Set(['providence-school-board']));
    for (const office of officesOf(run, PROVIDENCE)) {
      expect([office.body_size, office.partisan, office.term_years]).toEqual([10, false, null]);
      // The window (2025-11-11 to 2029-12-15) holds 7 November 2028, four years after 2024.
      expect(electionRows(office.slug)).toEqual([['2028-11-07', 'general', null]]);
    }
    const fallbacks = run.expand.districtFallbacks.filter((f) =>
      officesOf(run, PROVIDENCE).some((o) => o.district_key === f.district_key),
    );
    expect(fallbacks.map((f) => f.via_district_key)).toEqual(
      Array.from({ length: 5 }, () => 'tiger:unsd:4400900'),
    );
  });

  it("a cited city's committee takes its own seats, and none of the placeholder's", () => {
    // Newport's report: an elected seven-member committee, all at large, two-year terms.
    expect(offices(NEWPORT)).toEqual([
      ['school-board', 'Newport School Committee', 7, false, 'tiger:unsd:4400720'],
    ]);
    expect(keysOf(NEWPORT)).toEqual(['newport-school-committee']);
    for (const e of electionsOf(run, onlyOffice(NEWPORT).slug)) {
      expect(tracksOf(run, e.source_key)).toMatchObject([
        { track: 'nonpartisan', signatures: 100, petition_due: expect.any(String) },
      ]);
    }
    const office = onlyOffice(NEWPORT);
    expect([office.body_size, office.term_years, office.partisan]).toEqual([7, 2, false]);
    // Every even year in the window (2025-11-11 to 2029-12-15): 3 November 2026, 7 November 2028.
    expect(electionRows(office.slug)).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('Pawtucket elects a seven-member partisan committee every two years', () => {
    expect(offices(PAWTUCKET)).toEqual([
      [
        'school-board',
        'School Committee, Pawtucket School District',
        7,
        false,
        'tiger:unsd:4400840',
      ],
    ]);
    expect(keysOf(PAWTUCKET)).toEqual(['pawtucket-school-committee']);
    const office = onlyOffice(PAWTUCKET);
    expect([office.body_size, office.term_years, office.partisan]).toEqual([7, 2, true]);
    // 2026: the eighth Tuesday before 3 November is 8 September, the day after Labor Day, so the
    // primaries are on Wednesday 9 September (§ 17-15-1 as P.L. 2026, ch. 13 left it); 2028: the
    // eighth Tuesday before 7 November is 12 September.
    expect(electionRows(office.slug)).toEqual([
      ['2026-09-09', 'primary', 'democratic'],
      ['2026-09-09', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2028-09-12', 'primary', 'democratic'],
      ['2028-09-12', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('Warwick elects two at-large members and three district members on staggered four-year terms', () => {
    expect(
      offices(WARWICK).map(([type, title, seats, placeholder]) => [
        type,
        title,
        seats,
        placeholder,
      ]),
    ).toEqual([
      ['school-board', 'School Committee at large, Warwick School District', 2, false],
      ['school-board', 'School Committee, Warwick School District, District 1', 1, false],
      ['school-board', 'School Committee, Warwick School District, District 2', 1, false],
      ['school-board', 'School Committee, Warwick School District, District 3', 1, false],
    ]);
    const atLarge = officesOf(run, WARWICK).find((o) => o.title.includes('at large'));
    expect(atLarge).toBeDefined();
    expect(atLarge?.body_size).toBe(5);
    expect(atLarge?.term_years).toBe(4);
    expect(electionRows(atLarge?.slug ?? '')).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('Chariho Regional elects twelve members across its three towns while Central Falls stays placeholder', () => {
    expect(
      offices(CHARIHO).map(([type, title, seats, placeholder]) => [
        type,
        title,
        seats,
        placeholder,
      ]),
    ).toEqual([
      ['school-board', 'School Committee, Chariho Regional School District, Charlestown', 4, false],
      ['school-board', 'School Committee, Chariho Regional School District, Hopkinton', 4, false],
      ['school-board', 'School Committee, Chariho Regional School District, Richmond', 4, false],
    ]);
    expect(offices(CENTRAL_FALLS)).toEqual([
      ['school-board', 'Central Falls School District', 1, true, 'tiger:unsd:4400120'],
    ]);
    expect(keysOf(CENTRAL_FALLS)).toEqual([null]);
    expect(electionsOf(run, onlyOffice(CENTRAL_FALLS).slug)).toEqual([]);
  });

  it('filing tracks follow the track set', () => {
    // 2028: 26 to 28 June (the last Monday to Wednesday in June), 4 p.m.; the papers due on the
    // 60th day before 12 September (14 July); the general election's tracks the same days.
    const pawtucket = onlyOffice(PAWTUCKET).slug;
    const election = (slug: string, date: string, party: string | null) =>
      electionsOf(run, slug).find((e) => e.election_date === date && e.party === party);
    const primary = election(pawtucket, '2028-09-12', 'democratic');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2028-06-26', '2028-06-28', '16:00']]);
    const general = election(pawtucket, '2028-11-07', null);
    expect(tracksOf(run, general?.source_key ?? '').map((t) => t.track)).toEqual(['independent']);
    const newport = election(onlyOffice(NEWPORT).slug, '2028-11-07', null);
    expect(
      tracksOf(run, newport?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['nonpartisan', '2028-06-26', '2028-06-28']]);
  });

  it('every unit gets sized elected seats or the expected step-3 placeholder', async () => {
    const text = await readFile(join(FIXTURE, 'school-units.ndjson'), 'utf8');
    const saved = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { kind: string; name: string });
    expect(saved).toHaveLength(36);
    const [type, ...others] = (await mine()).government_types;
    expect(others).toEqual([]);
    if (type === undefined) {
      throw new Error('no school district type');
    }
    expect(type.elected.value).toBe(true);
    const stepThree: string[] = [];
    let electedUnits = 0;
    let totalSeats = 0;
    for (const unit of saved) {
      expect(unit.kind).toBe('school_district');
      const applying = type.offices.filter((entry: OfficeEntry, j: number) =>
        appliesTo(entry, `offices.${String(j)}`, unit.name, null),
      );
      if (applying.length === 0) {
        stepThree.push(unit.name);
        continue;
      }
      electedUnits += 1;
      for (const entry of applying) {
        expect(entry.placeholder, entry.key).not.toBe(true);
        totalSeats +=
          entry.seats.arrangement === 'at_large'
            ? (entry.seats.count?.value ?? 0)
            : (entry.seats.district_count?.value ?? 0) * (entry.seats.per_district ?? 1);
      }
    }
    expect(electedUnits).toBe(34);
    expect(totalSeats).toBe(206);
    expect(stepThree.sort()).toEqual([
      'Central Falls School District',
      'Foster-Glocester Regional School District',
    ]);
  });

  it('no computed date in a rules fixture', async () => {
    // The RI row of data/wave-dates.yaml (2028-06-26) is computed from § 17-14-1.
    const names = (await readdir(RULES_FIXTURES)).filter((name) => name.endsWith('.ts'));
    expect(names).toContain('2026-election.fixtures.ts');
    for (const name of names) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text, name).not.toContain('2028-06-26');
      expect(text, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: the committees' powers are quoted from the General Laws as the General Assembly
// publishes them (chapters 16-2 and 28-9.3). Every expected value is written by hand from those
// sections and from Providence's Home Rule Charter.
describe('Rhode Island statute pass, school', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ri');
  const LAW = (title: string, chapter: string, section: string) =>
    `https://webserver.rilegislature.gov/Statutes/TITLE${title}/${chapter}/${section}.htm`;

  type Cited = readonly [power: string, relevance: number, page: string, citation: string];

  // § 16-2-9(a): the entire care, control and management of the public schools; § 28-9.3-2(a): the
  // teachers bargain with their school committee, whose money the council appropriates (§ 16-2-21),
  // so 2.
  const COMMITTEE: readonly Cited[] = [
    ['school-governance', 3, LAW('16', '16-2', '16-2-9'), 'R.I. Gen. Laws § 16-2-9(a)'],
    [
      'public-employee-bargaining',
      2,
      LAW('28', '28-9.3', '28-9.3-2'),
      'R.I. Gen. Laws § 28-9.3-2(a)',
    ],
  ];
  // Providence's hybrid board keeps § 16-2-25 alone: § 28-9.3-2(c) gives bargaining to the mayor
  // where the committee is appointed, and no section read says which holds for a board half
  // appointed and half elected.
  const PROVIDENCE_BOARD: readonly Cited[] = [
    ['school-governance', 3, LAW('16', '16-2', '16-2-25'), 'R.I. Gen. Laws § 16-2-25'],
  ];
  const ELECTED_COMMITTEES = [
    'newport-school-committee',
    'pawtucket-school-committee',
    'warwick-school-committee-at-large',
    'chariho-school-committee-charlestown',
  ] as const;

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: riRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = templateOfficeEntries(merged.template.template)
      .map(({ entry }) => entry)
      .filter((entry) => entry.key === key);
    const [entry] = found;
    if (entry === undefined || found.length !== 1) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return entry;
  }

  function mergedOffices(unit: string) {
    return officesOf(merged, unit).filter((o) => o.office_type_id === 'school-board');
  }

  function mergedOffice(unit: string) {
    const found = mergedOffices(unit);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one school board on ${unit}, got ${String(found.length)}`);
    }
    return office;
  }

  /** An office's power rows as [power, relevance, page, quote], by power id. */
  function rowsOf(slug: string) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** An entry's powers as [power, relevance, page, quote], by power id. */
  const quotedRows = (key: string) =>
    mergedEntry(key)
      .powers.map((p) => [p.power, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));

  it('the merged folder carries this fragment', async () => {
    for (const entry of (await mine()).government_types.flatMap((type) => type.offices)) {
      expect(mergedEntry(entry.key).powers, entry.key).toEqual(entry.powers);
      expect(mergedEntry(entry.key).pay, entry.key).toEqual(entry.pay);
      expect(mergedEntry(entry.key).term_start, entry.key).toEqual(entry.term_start ?? null);
    }
  });

  it('statute powers carry their quotes', () => {
    for (const key of ELECTED_COMMITTEES) {
      expect(
        mergedEntry(key).powers.map((p): Cited => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual(COMMITTEE);
    }
    expect(
      mergedEntry('providence-school-board').powers.map((p): Cited => [
        p.power,
        p.relevance,
        p.source_url,
        p.citation,
      ]),
    ).toEqual(PROVIDENCE_BOARD);
    expect(mergedEntry('pawtucket-school-committee').powers[1]?.quote).toBe(
      'The certified teachers in the public school system in any city, town, or regional school district have the right to negotiate professionally and to bargain collectively with their respective school committees and to be represented by an association or labor organization in the negotiation or collective bargaining concerning hours, salary, working conditions, and all other terms and conditions of professional employment.',
    );
    // Newport's committee carries its entry's rows, page and quote included.
    const newport = mergedOffice(NEWPORT);
    expect(newport.title).toBe('Newport School Committee');
    expect(rowsOf(newport.slug)).toEqual(quotedRows('newport-school-committee'));
    expect(rowsOf(newport.slug).map((r) => [r[0], r[1]])).toEqual([
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
    ]);
    // Each of Providence's five region offices carries § 16-2-25 alone.
    const providence = mergedOffices(PROVIDENCE);
    expect(providence).toHaveLength(5);
    for (const office of providence) {
      expect(rowsOf(office.slug), office.title).toEqual(quotedRows('providence-school-board'));
      expect(rowsOf(office.slug).map((r) => [r[0], r[1]])).toEqual([['school-governance', 3]]);
    }
    // Pawtucket, Warwick, and Chariho are now sized non-placeholder committees with statutory powers;
    // Central Falls stays on step 3's placeholder with no power rows.
    for (const unit of [PAWTUCKET, WARWICK, CHARIHO]) {
      for (const office of mergedOffices(unit)) {
        expect(office.placeholder, office.title).toBe(false);
        expect(
          rowsOf(office.slug).map((r) => [r[0], r[1]]),
          office.title,
        ).toEqual([
          ['public-employee-bargaining', 2],
          ['school-governance', 3],
        ]);
      }
    }
    const centralFalls = mergedOffice(CENTRAL_FALLS);
    expect(centralFalls.placeholder).toBe(true);
    expect(rowsOf(centralFalls.slug)).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The committees' list replaces the type's four defaults: a committee submits its estimates to
    // the council that appropriates (§ 16-2-21) and chapters 16-2 and 16-7 give it no levy and no
    // abatement, so neither is carried; bargaining stays at the default's 2.
    expect([...(defaults.get('school-board') ?? new Map<string, number>())].sort()).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
      ['school-tax-abatements', 2],
    ]);
    for (const office of [mergedOffice(NEWPORT), ...mergedOffices(PROVIDENCE)]) {
      const rows = rowsOf(office.slug);
      expect(
        rows.filter((r) => r[3] === null),
        office.title,
      ).toEqual([]);
      expect(
        rows.filter((r) => r[0] === 'property-tax-levy' || r[0] === 'school-tax-abatements'),
        office.title,
      ).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // § 16-2-5 counts each class's term "from the dates of their respective elections" and names no
    // day a term begins; Providence's page and Newport's report name none either: no entry has one.
    for (const key of ['providence-school-board', ...ELECTED_COMMITTEES]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
    expect(mergedOffice(NEWPORT).term_years).toBe(2);
  });

  it('school and district pay and ceilings', () => {
    // Providence Home Rule Charter § 704 leaves compensation to the city council, and the
    // remaining school committees likewise mark local pay ({ local: true }) with no statutory
    // ceiling.
    expect([
      mergedEntry('providence-school-board').pay,
      mergedEntry('providence-school-board').pay_range,
    ]).toEqual([{ local: true }, null]);
    for (const key of ELECTED_COMMITTEES) {
      expect([mergedEntry(key).pay, mergedEntry(key).pay_range], key).toEqual([
        { local: true },
        null,
      ]);
    }
    const columns = (office: ReturnType<typeof mergedOffice>) => [
      office.pay_kind,
      office.pay_amount_cents,
      office.pay_period,
      office.pay_annual_cents,
      office.pay_max_cents,
      office.pay_max_period,
    ];
    // A pay left to the city is no stated pay: the columns stay empty for the crawl to fill.
    for (const office of [
      ...mergedOffices(PROVIDENCE),
      mergedOffice(NEWPORT),
      mergedOffice(PAWTUCKET),
      ...mergedOffices(WARWICK),
    ]) {
      expect(columns(office), office.title).toEqual([null, null, null, null, null, null]);
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // Each committee employs its superintendent (§ 16-2-9(a)(12)), the council on elementary and
    // secondary education appoints the commissioner (§ 16-60-6), the governor appoints the board of
    // education (§ 16-97-1(b)) and the University's trustees (§ 16-32-2.2(a)), and the community
    // college is under the appointed board (§ 16-33.1-1): no entry and no office of these types.
    const types = new Set([
      'school-superintendent',
      'university-regent',
      'state-education-board',
      'community-college-board',
    ]);
    expect(
      templateOfficeEntries(merged.template.template).filter(({ entry }) =>
        types.has(entry.office_type),
      ),
    ).toEqual([]);
    expect(merged.expand.offices.filter((o) => types.has(o.office_type_id))).toEqual([]);
  });
});
