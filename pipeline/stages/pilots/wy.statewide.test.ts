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
import { wyHolidays } from '@citizenrun/rules/states/wy/holidays';
import { wyStatewidePart } from '@citizenrun/rules/states/wy/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
    // Term limits are left null (the unit record quotes W.S. 22-5-103 and why).
    expect(statewide.every((entry) => entry.term_limit_terms === null)).toBe(true);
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
      ['party_primary', '2026-05-14', '2026-05-29', null],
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
