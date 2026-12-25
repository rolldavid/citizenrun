// Wyoming's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's rules part on Wyoming's legal
// holidays, and stage 2's Senate and House offices over every saved legislative district. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections (Wyo. Const. arts. 3 and 4; W.S. 22-2-104, 22-2-105, 22-5-209, 22-5-307, 28-2-117 to
// 28-2-119), never computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wyRules } from '@citizenrun/rules/states/wy';
import { wyHolidays } from '@citizenrun/rules/states/wy/holidays';
import { wyStatewidePart } from '@citizenrun/rules/states/wy/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wy', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wy', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'wy',
  'statewide',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const STATE = 'state:WY';
const STATE_DISTRICT = 'tiger:state:56';

/** The ids the stubbed sections name, answered with no contest and no track. */
function stubSections(ids: { schedules: string[]; trackSets: string[] }): StateRulesPart {
  return {
    family: 'stubbed-sections',
    schedules: ids.schedules,
    trackSets: ids.trackSets,
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

/** Every schedule and track-set id the merged template names that this family's part does not. */
function stubbedIds(fragment: FragmentTemplate): { schedules: string[]; trackSets: string[] } {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const match of fragment.text.matchAll(/^\s*schedule: '?([a-z0-9_]+)'?$/gm)) {
    schedules.add(match[1] ?? '');
  }
  for (const match of fragment.text.matchAll(/^\s*track_set: '?([a-z0-9_]+)'?$/gm)) {
    trackSets.add(match[1] ?? '');
  }
  return {
    schedules: [...schedules].filter((id) => !wyStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !wyStatewidePart.trackSets.includes(id)),
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'WY',
    holidays: wyHolidays,
    parts: [wyStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'wy-statewide-'));
  const templatePath = join(dir, 'wy.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

function stateOffice(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${title}`);
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

const OFFICERS = [
  'Governor of Wyoming',
  'Wyoming Secretary of State',
  'Wyoming State Auditor',
  'Wyoming State Treasurer',
];

describe('WY statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'WY' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'WY',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of ['statewide', 'legislature', 'federal', 'calendar_pages']) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    // Wyo. Const. art. 4, §§ 1 and 11: the Governor, Secretary of State, Auditor and Treasurer (the
    // Superintendent of Public Instruction is the schools family's).
    expect(statewide.map((entry) => [entry.key, entry.office_type, entry.roster_url])).toEqual([
      ['governor', 'governor', null],
      ['secretary-of-state', 'secretary-of-state', null],
      ['state-auditor', 'statewide-executive-other', 'https://sao.wyo.gov/'],
      ['state-treasurer', 'state-treasurer', 'https://statetreasurer.wyo.gov/'],
    ]);
    // Wyo. Stat. § 22-5-103(a)(i) caps the Governor at 2 terms (8 years in any 16-year period);
    // the other statewide executive term limits stay null.
    expect(statewide.map((entry) => [entry.key, entry.term_limit_terms?.value ?? null])).toEqual([
      ['governor', 2],
      ['secretary-of-state', null],
      ['state-auditor', null],
      ['state-treasurer', null],
    ]);
    expect(fragment.template.parties_with_primaries).toEqual(['democratic', 'republican']);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(wyStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(wyStatewidePart.trackSets));
    for (const id of [...wyStatewidePart.schedules, ...wyStatewidePart.trackSets]) {
      expect(id).toMatch(/^wy_/);
    }
    // 28-2-117(b): the odd-numbered districts from 2022, the even-numbered from 2024.
    expect(legislature.map((c) => [c.office_type, c.district_groups])).toEqual([
      [
        'state-senate',
        [
          { group: 'A', districts: 'odd', every: 4, first: 2022 },
          { group: 'B', districts: 'even', every: 4, first: 2024 },
        ],
      ],
      ['state-house', [{ group: 'A', districts: 'all', every: 2, first: 2024 }]],
    ]);
    expect(legislature.every((c) => c.term_limit_terms === null)).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    const own = officesOf(run, STATE)
      .filter(
        (o) => !['us-senate', 'us-house', 'state-senate', 'state-house'].includes(o.office_type_id),
      )
      .map((o) => [o.title, o.office_type_id, o.district_key, o.seats, o.partisan])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(own).toEqual([
      ['Governor of Wyoming', 'governor', STATE_DISTRICT, 1, true],
      ['Wyoming Secretary of State', 'secretary-of-state', STATE_DISTRICT, 1, true],
      ['Wyoming State Auditor', 'statewide-executive-other', STATE_DISTRICT, 1, true],
      ['Wyoming State Treasurer', 'state-treasurer', STATE_DISTRICT, 1, true],
    ]);
    // W.S. 9-3-101(a): $140,000 for the Governor, $125,000 for the other three.
    expect(OFFICERS.map((title) => stateOffice(title).pay_annual_cents)).toEqual([
      14_000_000, 12_500_000, 12_500_000, 12_500_000,
    ]);
    // Stage 2's offices: one per SLDU and SLDL district, the at-large House seat and two Senate
    // seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([31, 62, 1, 2]);
  });

  it('legislative offices take their chamber eligibility', () => {
    for (const type of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(run.template, type, `${STATE}|${type}`)?.map((e) => [e.kind, e.value]),
      ).toEqual([
        ['min_age', type === 'state-senate' ? '25' : '21'],
        [
          'residency',
          'resident of the county or district for the twelve months before the election',
        ],
        [
          'residency',
          'resident of the legislative district for at least one year before the election',
        ],
        ['registered_voter', 'qualified elector'],
        [
          'outside_employment_ban',
          'may not be appointed to a civil office under the state during the term, nor hold an office under the United States or Wyoming (other than notary public or the militia) while a member',
        ],
        ['other', 'citizen of the United States and of Wyoming'],
        [
          'other',
          'not eligible to either house after expulsion from the legislature for corruption',
        ],
        [
          'other',
          'not eligible to the legislature after expulsion for bribery or solicitation of bribery (trading votes on measures)',
        ],
        [
          'other',
          'a person convicted of bribery or corrupt solicitation may not hold any office of honor, trust or profit in Wyoming',
        ],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 15 December 2026 to 1,095 days after it. The four
    // officers are elected in 1974 and every fourth year (22-2-105(a)(ii)): 2026 here, 2030 after
    // the window. The 2026 primary (the first Tuesday after the third Monday in August, 18 August)
    // had Democratic and Republican ballots; the general was 3 November.
    for (const title of OFFICERS) {
      expect(dates(stateOffice(title).slug), title).toEqual([
        '2026-08-18 primary democratic',
        '2026-08-18 primary republican',
        '2026-11-03 general',
        '2030-08-20 primary constitution',
        '2030-08-20 primary democratic',
        '2030-08-20 primary republican',
        '2030-11-05 general',
      ]);
    }
    // The saved stage 2 refs of the chambers were built before Wyoming had a template, so they
    // name no schedule and get no election here; the merged template's stage 2 run gives them this
    // fragment's schedules.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(93);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it('the general carries the independent track', () => {
    // 2026: seventy-one days before 3 November is Monday 24 August (22-5-307, 22-2-110(b)(ii)).
    const election = electionsOf(run, stateOffice('Wyoming State Treasurer').slug).find(
      (e) => e.kind === 'general' && e.election_date === '2026-11-03',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(
      tracks.map((t) => [t.track, t.opens_on, t.petition_due, t.closes_on, t.closes_time]),
    ).toEqual([['independent', null, null, '2026-08-24', null]]);
  });

  it('a primary carries the application for nomination', () => {
    // 2026: 96 to 81 days before 18 August: Thursday 14 May to Friday 29 May (22-5-209).
    const election = electionsOf(run, stateOffice('Governor of Wyoming').slug).find(
      (e) => e.kind === 'primary' && e.party === 'democratic' && e.election_date === '2026-08-18',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])).toEqual([
      ['party_primary', '2026-05-14', '2026-05-29', '17:00'],
    ]);
  });

  it('chamber seats follow the apportionment', async () => {
    const text = await readFile(LEGISLATIVE_DISTRICTS, 'utf8');
    const districts = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    expect([
      districts.filter((d) => d.source_key.startsWith('tiger:sldu:')).length,
      districts.filter((d) => d.source_key.startsWith('tiger:sldl:')).length,
    ]).toEqual([31, 62]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'WY',
        stateFips: '56',
        stateName: 'Wyoming',
        today: '2026-06-01',
        now: new Date('2026-06-01T12:00:00.000Z'),
        districts,
        template: run.template,
        rules,
        openStates: [],
        legislators: [],
      }),
    );
    const seatsOf = (key: string) =>
      known.offices.filter((o) => o.district_key === key).reduce((sum, o) => sum + o.seats, 0);
    // 28-2-118(a) and 28-2-119(a): "There shall be one (1) senator elected from each legislative
    // district" and one representative from each.
    expect(seatsOf('tiger:sldu:56001')).toBe(1);
    expect(seatsOf('tiger:sldl:56062')).toBe(1);
    expect(known.offices.find((o) => o.district_key === 'tiger:sldu:56021')?.title).toBe(
      'State Senator, District 21',
    );
    // 31 Senate districts (28-2-118(b)) and 62 House districts (28-2-119(b)).
    const total = (type: string) =>
      known.offices.filter((o) => o.office_type_id === type).reduce((sum, o) => sum + o.seats, 0);
    expect([total('state-senate'), total('state-house')]).toEqual([31, 62]);
    const refs = known.officeRefs.filter((r) => r.office_type_id.startsWith('state-'));
    expect(refs).toHaveLength(93);
    const ref = (key: string) => refs.find((r) => r.district_key === key);
    // The odd-numbered Senate districts are group A, the even-numbered group B.
    expect([
      ref('tiger:sldu:56001')?.stagger_group,
      ref('tiger:sldu:56002')?.stagger_group,
    ]).toEqual(['A', 'B']);
    expect([ref('tiger:sldu:56001')?.schedule, ref('tiger:sldl:56001')?.schedule]).toEqual([
      'wy_senate',
      'wy_house',
    ]);
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from W.S. 22-5-305(a).
    for (const name of [
      '2020-general.fixtures.ts',
      '2020-primary.fixtures.ts',
      '2022-general.fixtures.ts',
      '2022-primary.fixtures.ts',
      '2024-general.fixtures.ts',
      '2024-primary.fixtures.ts',
      '2026-general.fixtures.ts',
      '2026-primary.fixtures.ts',
    ]) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text, name).not.toContain('2028-01-01');
      expect(text, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

describe('Wyoming statute pass, statewide', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'wy');
  const W = (title: string) => `https://wyoleg.gov/statutes/compress/title${title}.pdf`;
  const CONST = W('97');

  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder with the registered module, over this family's saved units.
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: wyRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function powerRows(key: string): (readonly [string, number, string | null, string | null])[] {
    const title = mergedEntry(key).title;
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return merged.expand.officePowers
      .filter((p) => p.office_key === only.slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  const summary = (key: string) => powerRows(key).map((r) => [r[0], r[1], r[2]]);

  /** An entry's powers as rows, sorted by power id. */
  const asRows = (powers: readonly PowerEntry[]) =>
    powers
      .map((p) => [p.power, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));

  it('the merged folder carries this fragment', async () => {
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    for (const entry of statewide) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
    expect(merged.template.template.legislature).toEqual(legislature);
  });

  it('statute powers carry their quotes', async () => {
    // The Governor returns bills with objections (Wyo. Const. art. 4, § 8); sits on the board of land
    // commissioners (art. 18, § 3), which is the state loan and investment board (W.S. 11-34-102(b))
    // that adopts the state investment policy (9-4-716(a)); chairs the oil and gas conservation
    // commission (30-5-103(c)); appoints judges from the nominating commission's list (art. 5,
    // § 4(b)), the public service commission (37-2-101(a)), the insurance commissioner
    // (26-2-102(b)), the director of workforce services (9-2-2602(a)), the retirement board's
    // appointed members (9-3-404(b)) and the state board of education's (21-2-301(a)).
    expect(summary('governor')).toEqual([
      ['bail-and-sentencing', 1, CONST],
      ['insurance-rate-review', 1, W('26')],
      ['labor-law-enforcement', 1, W('09')],
      ['oil-gas-permits', 2, W('30')],
      ['pension-investment', 1, W('09')],
      ['public-fund-investment', 2, W('09')],
      ['state-education-policy', 1, W('21')],
      ['state-land-leasing', 2, CONST],
      ['state-legislation', 2, CONST],
      ['utility-rates', 1, W('37')],
    ]);
    // The Secretary of State is the chief election officer beside the county clerks (22-2-103) and
    // makes the uniform voting rules (22-2-121(b)).
    expect(summary('secretary-of-state')).toEqual([
      ['election-administration', 2, W('22')],
      ['election-rules-enforcement', 2, W('22')],
      ['public-fund-investment', 2, W('09')],
      ['state-land-leasing', 2, CONST],
    ]);
    expect(summary('state-auditor')).toEqual([
      ['public-fund-investment', 2, W('09')],
      ['state-land-leasing', 2, CONST],
    ]);
    // The Treasurer invests within the board's policy (9-4-715(b)) and is one of the eleven members
    // of the retirement board, which invests the retirement account (9-3-404(a)(i), 9-3-408(b)).
    expect(summary('state-treasurer')).toEqual([
      ['pension-investment', 2, W('09')],
      ['public-fund-investment', 2, W('09')],
      ['state-land-leasing', 2, CONST],
    ]);
    // Every row of every entry carries its entry's quote and page.
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    for (const entry of statewide) {
      expect(entry.powers.length, entry.key).toBeGreaterThan(0);
      expect(powerRows(entry.key), entry.key).toEqual(asRows(entry.powers));
    }
    // The investment board's rows quote 9-4-716(a); the Treasurer's own row quotes 9-4-715(b).
    const fundQuote = (key: string) =>
      powerRows(key).find((row) => row[0] === 'public-fund-investment')?.[3];
    expect(fundQuote('governor')).toMatch(/^The board, in consultation with the investment funds/);
    expect([fundQuote('secretary-of-state'), fundQuote('state-auditor')]).toEqual([
      fundQuote('governor'),
      fundQuote('governor'),
    ]);
    expect(fundQuote('state-treasurer')).toMatch(/^The state treasurer, or his designee/);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The Secretary of State's two defaults (3 and 3) are carried at 2: the county clerks run the
    // county's elections (22-2-103). The Treasurer's public-fund-investment default (3) is carried at
    // 2: the state loan and investment board adopts the policy and approves alternative
    // investments (9-4-715(c), 9-4-716(a)).
    expect([...(defaults.get('secretary-of-state') ?? [])]).toEqual([
      ['election-administration', 3],
      ['election-rules-enforcement', 3],
    ]);
    expect([...(defaults.get('state-treasurer') ?? [])]).toEqual([
      ['public-fund-investment', 3],
      ['pension-investment', 2],
    ]);
    // The State Auditor's type has no defaults; the entry carries what the statutes give it.
    expect([...(defaults.get('statewide-executive-other') ?? [])]).toEqual([]);
    // The chambers carry both national defaults, each quoted from art. 3, § 1.
    for (const chamber of merged.template.template.legislature) {
      expect([...(defaults.get(chamber.office_type) ?? [])], chamber.office_type).toEqual([
        ['state-legislation', 2],
        ['state-health-law', 2],
      ]);
      expect(
        chamber.powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        chamber.office_type,
      ).toEqual([
        ['state-legislation', 2, CONST, 'Wyo. Const. art. 3, § 1'],
        ['state-health-law', 2, CONST, 'Wyo. Const. art. 3, § 1'],
      ]);
    }
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. 3, § 2: the age, the citizenship and twelve months in the county or district; W.S.
    // 22-5-102(a): a year in the legislative district; art. 6, § 15: a qualified elector; art. 3, § 8:
    // the incompatible offices; §§ 12, 42 and 44: the disqualifications for corruption and bribery.
    expect(merged.template.template.eligibility_common.map((e) => [e.kind, e.citation])).toEqual([
      ['registered_voter', 'Wyo. Const. art. 6, § 15'],
    ]);
    for (const [type, age] of [
      ['state-senate', '25'],
      ['state-house', '21'],
    ] as const) {
      const shape = chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
        e.kind,
        e.value,
        e.source_url,
      ]);
      expect(shape, type).toEqual([
        ['min_age', age, CONST],
        [
          'residency',
          'resident of the county or district for the twelve months before the election',
          CONST,
        ],
        [
          'residency',
          'resident of the legislative district for at least one year before the election',
          W('22'),
        ],
        ['registered_voter', 'qualified elector', CONST],
        [
          'outside_employment_ban',
          'may not be appointed to a civil office under the state during the term, nor hold an office under the United States or Wyoming (other than notary public or the militia) while a member',
          CONST,
        ],
        ['other', 'citizen of the United States and of Wyoming', CONST],
        [
          'other',
          'not eligible to either house after expulsion from the legislature for corruption',
          CONST,
        ],
        [
          'other',
          'not eligible to the legislature after expulsion for bribery or solicitation of bribery (trading votes on measures)',
          CONST,
        ],
        [
          'other',
          'a person convicted of bribery or corrupt solicitation may not hold any office of honor, trust or profit in Wyoming',
          CONST,
        ],
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Art. 3, § 5: the members' terms "begin on the first Monday of January thereafter"; W.S.
    // 22-2-107: state officers "assume their offices on the first Monday in January next following
    // their election" (art. 6, § 17 says the same). The first Monday of January 2025 is the 6th and
    // of 2027 the 4th.
    const firstMonday = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' as const },
      year_offset: 1,
    };
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual(firstMonday);
      expect(chamber.term_start?.citation, chamber.office_type).toBe('Wyo. Const. art. 3, § 5');
    }
    for (const key of ['governor', 'secretary-of-state', 'state-auditor', 'state-treasurer']) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(firstMonday);
      expect(mergedEntry(key).term_start?.citation, key).toBe('W.S. 22-2-107');
    }
    expect([termStartDate(firstMonday, 2024), termStartDate(firstMonday, 2026)]).toEqual([
      '2025-01-06',
      '2027-01-04',
    ]);
  });
});
