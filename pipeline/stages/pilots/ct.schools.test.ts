// Connecticut's school and education boards fragment (D-950, D-951): checked alone, and expanded
// over saved units of the Capitol (09110) and Naugatuck Valley (09140) planning regions with the
// family's rules part. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ctRules } from '@citizenrun/rules/states/ct';
import { ctHolidays } from '@citizenrun/rules/states/ct/holidays';
import { ctSchoolsPart } from '@citizenrun/rules/states/ct/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { GovernmentType, OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ct', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ct', 'schools');
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'hartford-board-of-education',
  'waterbury-board-of-education',
  'town-board-of-education',
]);

const HARTFORD = 'census:216840'; // Hartford School District, a city's dependent system
const WEST_HARTFORD = 'census:160248'; // West Hartford School District, a town's dependent system
const ANDOVER = 'census:116079'; // Andover School District, a town's elementary-only system
const WATERBURY = 'census:116063'; // Waterbury School District, a city's dependent system
const REGION_8 = 'census:210140'; // Regional School District 08, a secondary-only regional district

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
  scratch = await mkdtemp(join(tmpdir(), 'ct-schools-'));
  const templatePath = join(scratch, 'ct.yaml');
  await writeFile(templatePath, fragment.text);
  const own = composeStateRules({ state: 'CT', holidays: ctHolidays, parts: [ctSchoolsPart] });
  const rules = composeStateRules({
    state: 'CT',
    holidays: ctHolidays,
    parts: [ctSchoolsPart, stubbedSectionsPart(fragment.template, own)],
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

const electionRows = (key: string) =>
  electionsOf(run, onlyOffice(key).slug).map((e) => [e.election_date, e.kind, e.party] as const);

async function mine(): Promise<FragmentOffices> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as FragmentOffices;
}

describe('CT school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'CT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', async () => {
    const entries = (await mine()).government_types.flatMap((type) => type.offices);
    expect(new Set(entries.map((o) => o.schedule))).toEqual(new Set(ctSchoolsPart.schedules));
    expect(new Set(entries.map((o) => o.track_set))).toEqual(new Set(ctSchoolsPart.trackSets));
    expect(new Set(entries.map((o) => o.key))).toEqual(OWN_KEYS);
    for (const id of [...ctSchoolsPart.schedules, ...ctSchoolsPart.trackSets]) {
      expect(id.startsWith('ct_school_'), id).toBe(true);
    }
  });

  it('one school district type and no statewide education office', async () => {
    // Stage 1 reads a listing UNIT_TYPE only for general-purpose units, so the towns' and cities'
    // systems and the regional districts share one type, told apart by name. The State Board of
    // Education (Conn. Gen. Stat. § 10-1(b)), the Commissioner (§ 10-3a), the Board of Regents for
    // Higher Education (§ 10a-1a) and the Board of Trustees of The University of Connecticut
    // (§ 10a-103) are appointed: no statewide key, no county type.
    const types = (await mine()).government_types;
    expect(
      types.map((t) => [t.key, t.kind, t.unit_type_codes, t.elected.value, t.offices.length]),
    ).toEqual([['school-district', 'school_district', null, true, 3]]);
    const keys = Object.keys(
      parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as Record<string, unknown>,
    ).sort();
    expect(keys).toEqual(['government_types', 'schema_version', 'state']);
    expect(fragment.stubbed).toContain('statewide');
  });

  it("a cited charter city's board takes its own seats", () => {
    // Hartford Charter ch. IX, § 1: nine members, five appointed by the Mayor and four elected.
    expect(offices(HARTFORD)).toEqual([
      ['school-board', 'Hartford Board of Education', 4, false, 'tiger:unsd:0901920'],
    ]);
    expect(keysOf(HARTFORD)).toEqual(['hartford-board-of-education']);
    const office = onlyOffice(HARTFORD);
    // The term is two years for the members elected in 2025 and four from 2027: null.
    expect([office.body_size, office.term_years, office.partisan]).toEqual([9, null, true]);
  });

  it("Waterbury's board is elected in two groups", () => {
    // Waterbury Charter § 8B-1(b): ten members elected at large (the Mayor sits ex officio);
    // § 2B-2(b)(3): Group A from 2007 and Group B from 2009, each for four years.
    expect(offices(WATERBURY)).toEqual([
      ['school-board', 'Waterbury Board of Education', 10, false, 'tiger:unsd:0904830'],
    ]);
    expect(keysOf(WATERBURY)).toEqual(['waterbury-board-of-education']);
    const office = onlyOffice(WATERBURY);
    expect([office.body_size, office.term_years, office.partisan]).toEqual([10, 4, true]);
  });

  it("a town's board gets its unsized statutory office", () => {
    // §§ 9-203, 9-205, 9-206 and 9-206a let each town fix its board's size: seat_count_known is
    // false while statutory powers, unpaid pay, and eligibility still attach.
    expect(offices(WEST_HARTFORD)).toEqual([
      [
        'school-board',
        'Board of Education, West Hartford School District',
        1,
        false,
        'tiger:unsd:0904920',
      ],
    ]);
    expect(offices(ANDOVER)).toEqual([
      [
        'school-board',
        'Board of Education, Andover School District',
        1,
        false,
        'tiger:elsd:0900030',
      ],
    ]);
    expect(keysOf(ANDOVER)).toEqual(['town-board-of-education']);
    const office = onlyOffice(WEST_HARTFORD);
    expect([
      office.seat_count_known,
      office.body_size,
      office.term_years,
      office.pay_annual_cents,
    ]).toEqual([false, null, null, 0]);
  });

  it('a regional school district gets a placeholder', () => {
    // § 10-46: each member town elects its members, in the number its regional plan sets and at a
    // town meeting or at its election as its legislative body chooses: no entry, PIPE-expand step 3.
    expect(offices(REGION_8)).toEqual([
      ['school-board', 'Regional School District 08', 1, true, 'tiger:scsd:0903750'],
    ]);
    expect(keysOf(REGION_8)).toEqual([null]);
    expect(electionsOf(run, onlyOffice(REGION_8).slug)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-10 to 2029-12-14. A town's board: the regular municipal
    // elections of 2027 (2 November, primaries on 14 September, moved off the Tuesday after Labor
    // Day) and 2029 (6 November, primaries on 11 September), § 9-164(a) and § 9-423(b).
    const town = [
      ['2027-09-14', 'primary', 'democratic'],
      ['2027-09-14', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
      ['2029-09-11', 'primary', 'democratic'],
      ['2029-09-11', 'primary', 'republican'],
      ['2029-11-06', 'general', null],
    ];
    expect(electionRows(WEST_HARTFORD)).toEqual(town);
    expect(electionRows(ANDOVER)).toEqual(town);
    // Waterbury: every odd year, Group A in 2027 and Group B in 2029 (§ 2B-2(a), (b)(3)).
    expect(electionRows(WATERBURY)).toEqual(town);
    // Hartford: 2027 and every fourth year (ch. III, § 4(b)(1)); none in 2029.
    expect(electionRows(HARTFORD)).toEqual(town.slice(0, 3));
  });

  it('filing tracks follow the track set', () => {
    // 2027: the primary petition on the thirty-fourth day before 14 September (11 August); the
    // nominating petition on the ninetieth day before 2 November (4 August); the write-in from 4
    // August to the fourteenth day before early voting, the twenty-ninth day before the election
    // (4 October).
    const slug = onlyOffice(WEST_HARTFORD).slug;
    const election = (date: string, party: string | null) =>
      electionsOf(run, slug).find((e) => e.election_date === date && e.party === party);
    const primary = election('2027-09-14', 'democratic');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['party_primary', '2027-08-11', '16:00']]);
    const general = election('2027-11-02', null);
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['independent', null, '2027-08-04', '16:00'],
      ['write_in', '2027-08-04', '2027-10-04', '16:00'],
    ]);
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check over every school district of stage 1 (the
    // compact fixture school-units.ndjson): each town's or city's system is named by Hartford's or
    // Waterbury's entry or by the placeholder entry; each regional district matches no entry and takes PIPE-expand
    // step 3's placeholder office.
    const text = await readFile(join(FIXTURE, 'school-units.ndjson'), 'utf8');
    const saved = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { kind: string; name: string });
    expect(saved).toHaveLength(166);
    const [type, ...others] = (await mine()).government_types;
    expect(others).toEqual([]);
    if (type === undefined) {
      throw new Error('no school district type');
    }
    expect(type.elected.value).toBe(true);
    const counts = new Map<string, number>();
    let uncovered = 0;
    for (const unit of saved) {
      expect(unit.kind).toBe('school_district');
      const applying = type.offices.filter((entry: OfficeEntry, j: number) =>
        appliesTo(entry, `offices.${String(j)}`, unit.name, null),
      );
      const ordinary = applying.filter(
        (entry) => entry.placeholder !== true && entry.seat_count_known !== false,
      );
      expect(ordinary.length, unit.name).toBeLessThanOrEqual(1);
      const key =
        ordinary[0]?.key ??
        applying.find((entry) => entry.placeholder === true || entry.seat_count_known === false)
          ?.key ??
        'step-3-placeholder';
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (key === 'step-3-placeholder' && !/^Regional School District \d+$/.test(unit.name)) {
        uncovered += 1;
      }
    }
    expect(uncovered).toBe(0);
    expect(Object.fromEntries(counts)).toEqual({
      'hartford-board-of-education': 1,
      'waterbury-board-of-education': 1,
      'town-board-of-education': 147,
      'step-3-placeholder': 17,
    });
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: the boards' powers and pay are quoted from the General Statutes as the General
// Assembly publishes them (chapters 166 and 170), and Waterbury's term start from its charter.
// Every expected value is written by hand from those sections.
describe('Connecticut statute pass, school', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ct');
  const CHAP = (chapter: string) => `https://www.cga.ct.gov/current/pub/chap_${chapter}.htm`;
  const WATERBURY_CHARTER =
    'https://waterburyct.org/filestorage/103431/106697/106738/2025_Charter.pdf';

  type Cited = readonly [power: string, relevance: number, page: string, citation: string];

  // § 10-220(a) the board maintains the schools; § 10-153d(b) it negotiates salaries, hours and
  // conditions of employment with its teachers' representative, and the town's legislative body
  // may reject the contract, so 2.
  const BOARD: readonly Cited[] = [
    ['school-governance', 3, CHAP('170'), 'Conn. Gen. Stat. § 10-220(a)'],
    ['public-employee-bargaining', 2, CHAP('166'), 'Conn. Gen. Stat. § 10-153d(b)'],
  ];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ctRules,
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

  function mergedOffice(unit: string) {
    const found = officesOf(merged, unit).filter((o) => o.office_type_id === 'school-board');
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one school board on ${unit}, got ${String(found.length)}`);
    }
    return office;
  }

  /** An office's power rows as [power, relevance, page, quote], by power id. */
  function rowsOf(unit: string) {
    const slug = mergedOffice(unit).slug;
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
    for (const key of OWN_KEYS) {
      expect(
        mergedEntry(key).powers.map((p): Cited => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual(BOARD);
    }
    expect(mergedEntry('town-board-of-education').powers[1]?.quote).toBe(
      'The local or regional board of education and the organization designated or elected as the exclusive representative for the appropriate unit, through designated officials or their representatives, shall have the duty to negotiate with respect to salaries, hours and other conditions of employment about which either party wishes to negotiate.',
    );
    // Hartford's and Waterbury's boards carry their entry's rows, page and quote included.
    for (const [unit, key, title] of [
      [HARTFORD, 'hartford-board-of-education', 'Hartford Board of Education'],
      [WATERBURY, 'waterbury-board-of-education', 'Waterbury Board of Education'],
    ] as const) {
      expect(mergedOffice(unit).title).toBe(title);
      expect(rowsOf(unit), key).toEqual(quotedRows(key));
      expect(
        rowsOf(unit).map((r) => [r[0], r[1]]),
        key,
      ).toEqual([
        ['public-employee-bargaining', 2],
        ['school-governance', 3],
      ]);
    }
    // Town boards have unknown seat counts (`seat_count_known: false`) and still carry their
    // statutory power rows; regional boards remain placeholders with no power rows.
    for (const unit of [WEST_HARTFORD, ANDOVER]) {
      const office = mergedOffice(unit);
      expect(office.placeholder, unit).toBe(false);
      expect(office.seat_count_known, unit).toBe(false);
      expect(rowsOf(unit), unit).toEqual(quotedRows('town-board-of-education'));
    }
    const regional = mergedOffice(REGION_8);
    expect(regional.placeholder).toBe(true);
    expect(merged.expand.officePowers.filter((p) => p.office_key === regional.slug)).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The boards' list replaces the type's four defaults: a board submits an estimate that the
    // town appropriates (§ 10-222) and chapter 170 gives it no levy and no abatement, so neither is
    // carried; bargaining stays at the default's 2.
    expect([...(defaults.get('school-board') ?? new Map<string, number>())].sort()).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
      ['school-tax-abatements', 2],
    ]);
    for (const unit of [HARTFORD, WATERBURY]) {
      const rows = rowsOf(unit);
      expect(
        rows.filter((r) => r[3] === null),
        unit,
      ).toEqual([]);
      expect(
        rows.map((r) => r[0]),
        unit,
      ).toEqual(['public-employee-bargaining', 'school-governance']);
    }
  });

  it('terms start as the law says', () => {
    // Waterbury Charter § 2B-2(b)(3): the members elected in November hold office from December 1.
    const rule = mergedEntry('waterbury-board-of-education').term_start;
    expect([rule?.value, rule?.source_url, rule?.citation]).toEqual([
      { month: 12, day: 1, nth_weekday: null, year_offset: 0 },
      WATERBURY_CHARTER,
      'Waterbury Charter § 2B-2(b)(3)',
    ]);
    expect(rule === null ? null : termStartDate(rule.value, 2027)).toBe('2027-12-01');
    // § 9-187a: municipal terms begin within 70 days of the election; Hartford's charter names no
    // day for its elected members.
    expect(mergedEntry('town-board-of-education').term_start?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 70 },
    });
    expect(mergedEntry('town-board-of-education').term_start?.citation).toBe(
      'Conn. Gen. Stat. 9-187a',
    );
    expect(mergedEntry('hartford-board-of-education').term_start).toBeNull();
  });

  it('school and district pay and ceilings', () => {
    // § 10-225: no member of the board of education receives compensation for serving as one; the
    // statute sets no maximum.
    for (const key of OWN_KEYS) {
      expect([mergedEntry(key).pay, mergedEntry(key).pay_range], key).toEqual([
        {
          kind: 'none',
          amount_cents: 0,
          period: 'year',
          source_url: CHAP('170'),
          quote:
            'provided no member of the board of education shall receive any compensation for services rendered as such member, but such member may be paid necessary expenses when performing a duty delegated by said board.',
          citation: 'Conn. Gen. Stat. § 10-225',
        },
        null,
      ]);
    }
    const columns = (unit: string) => {
      const office = mergedOffice(unit);
      return [
        office.pay_kind,
        office.pay_amount_cents,
        office.pay_period,
        office.pay_annual_cents,
        office.pay_max_cents,
        office.pay_max_period,
      ];
    };
    expect(columns(HARTFORD)).toEqual(['none', 0, 'year', 0, null, null]);
    expect(columns(WATERBURY)).toEqual(['none', 0, 'year', 0, null, null]);
    for (const unit of [WEST_HARTFORD, ANDOVER]) {
      expect(columns(unit), unit).toEqual(['none', 0, 'year', 0, null, null]);
    }
    // A placeholder regional board carries no pay column at all.
    expect(columns(REGION_8)).toEqual([null, null, null, null, null, null]);
  });

  it('elected superintendents, regents and township officers', () => {
    // The board employs its superintendent (§ 10-157(a)), the State Board recommends the
    // Commissioner (§ 10-3a(a)), and the Board of Regents (§ 10a-1a(a)) and The University of
    // Connecticut's trustees (§ 10a-103) are appointed or chosen outside a public election: no
    // entry and no office of these types or of a state or college board.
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
