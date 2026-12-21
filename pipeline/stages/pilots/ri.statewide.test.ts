// Rhode Island's statewide family (D-950): its fragment checked alone, the fragment expanded over
// the saved state unit and stage 2's office refs with the family's rules part on Rhode Island's
// legal holidays, and stage 2's Senate and House offices over every saved legislative district.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections (R.I. Const. art. IV, § 1 and art. IX, § 1; R.I. Gen. Laws §§ 17-2-1, 17-3-1, 17-14-1,
// 17-14-11, 17-15-1, 22-1-1, 22-2-1 and 36-8-4), never computed by the code under test. The test
// asserts only on this family's offices.
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { riHolidays } from '@citizenrun/rules/states/ri/holidays';
import { riStatewidePart } from '@citizenrun/rules/states/ri/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { knownInput } from '../s02-known.fixtures.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ri', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ri', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'ri',
  'statewide',
);
const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const STATE = 'state:RI';
const STATE_DISTRICT = 'tiger:state:44';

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
    schedules: [...schedules].filter((id) => !riStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !riStatewidePart.trackSets.includes(id)),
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
    state: 'RI',
    holidays: riHolidays,
    parts: [riStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'ri-statewide-'));
  const templatePath = join(dir, 'ri.yaml');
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

const GENERAL_OFFICERS = [
  ['Governor of Rhode Island', 'governor'],
  ['Lieutenant Governor of Rhode Island', 'statewide-executive-other'],
  ['Secretary of State of Rhode Island', 'secretary-of-state'],
  ['Attorney General of Rhode Island', 'attorney-general'],
  ['General Treasurer of Rhode Island', 'state-treasurer'],
] as const;

const RETIREMENT_BOARD = [
  [
    "Retirement Board of the Employees' Retirement System, members elected by active state employees",
    2,
  ],
  ["Retirement Board of the Employees' Retirement System, members elected by active teachers", 2],
  [
    "Retirement Board of the Employees' Retirement System, member elected by active municipal employees",
    1,
  ],
  ["Retirement Board of the Employees' Retirement System, members elected by retired members", 2],
] as const;

describe('RI statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'RI' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'RI',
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
    expect(statewide.map((entry) => [entry.key, entry.office_type])).toEqual([
      ['governor', 'governor'],
      ['lieutenant-governor', 'statewide-executive-other'],
      ['secretary-of-state', 'secretary-of-state'],
      ['attorney-general', 'attorney-general'],
      ['general-treasurer', 'state-treasurer'],
      ['retirement-board-active-state-employee-members', 'pension-board'],
      ['retirement-board-active-teacher-members', 'pension-board'],
      ['retirement-board-active-municipal-employee-member', 'pension-board'],
      ['retirement-board-retired-members', 'pension-board'],
    ]);
    // No county government: the fragment writes no government type (and no county office).
    expect(own['government_types']).toBeUndefined();
    expect(await readFile(FRAGMENT, 'utf8')).not.toMatch(/kind: '?county'?/);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(riStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(riStatewidePart.trackSets));
    for (const id of [...riStatewidePart.schedules, ...riStatewidePart.trackSets]) {
      expect(id).toMatch(/^ri_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The state unit: the five general officers (17-2-1) and the retirement board's seven
    // member-elected seats in four entries (36-8-4(a)), on the state's district.
    const own = officesOf(run, STATE)
      .filter(
        (o) => !['us-senate', 'us-house', 'state-senate', 'state-house'].includes(o.office_type_id),
      )
      .map((o) => [o.title, o.office_type_id, o.district_key, o.seats]);
    expect(own).toEqual(
      expect.arrayContaining([
        ...GENERAL_OFFICERS.map(([title, type]) => [title, type, STATE_DISTRICT, 1]),
        ...RETIREMENT_BOARD.map(([title, seats]) => [
          title,
          'pension-board',
          STATE_DISTRICT,
          seats,
        ]),
      ]),
    );
    expect(own).toHaveLength(9);
    // Stage 2's offices: one per SLDU and SLDL district, the two U.S. House districts and the two
    // Senate seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([38, 75, 2, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 16 December 2026 to 1,095 days after it. The general
    // officers are elected in 1994 and every four years after it (Const. art. IV, § 1): in the
    // window only 2026, with the primaries on Wednesday 9 September (the eighth Tuesday, 8
    // September, is the day after Labor Day; § 17-15-1) and the general on 3 November.
    for (const [title] of GENERAL_OFFICERS) {
      expect(dates(stateOffice(title).slug), title).toEqual([
        '2026-09-09 primary democratic',
        '2026-09-09 primary republican',
        '2026-11-03 general',
      ]);
    }
    // § 36-8-4(c)(2): the retirement board gives each election, so none is computed.
    for (const [title] of RETIREMENT_BOARD) {
      expect(dates(stateOffice(title).slug), title).toEqual([]);
    }
    // The saved stage 2 refs of the chambers were built before Rhode Island had a template, so
    // they name no schedule and get no election here; the merged template's stage 2 run gives them
    // this fragment's schedule.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(113);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it('the general carries the independent declaration and nomination papers', () => {
    // 2026: declarations from Monday 22 June to 4 p.m. on Wednesday 24 June (§ 17-14-1); papers
    // prepared by Tuesday 30 June (§ 17-14-4(a)) and due on Friday 10 July, the 60th day before
    // Tuesday 8 September (§ 17-14-11(a)).
    const election = electionsOf(run, stateOffice('General Treasurer of Rhode Island').slug).find(
      (e) => e.kind === 'general' && e.election_date === '2026-11-03',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(
      tracks.map((t) => [
        t.track,
        t.opens_on,
        t.petition_opens,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['independent', '2026-06-22', '2026-06-30', '2026-07-10', '2026-06-24', '16:00']]);
  });

  it('a primary carries the declaration of candidacy', () => {
    const election = electionsOf(run, stateOffice('Governor of Rhode Island').slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2026-09-09',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.opens_on, t.petition_due, t.closes_on])).toEqual([
      ['party_primary', '2026-06-22', '2026-07-10', '2026-06-24'],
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
    ]).toEqual([38, 75]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'RI',
        stateFips: '44',
        stateName: 'Rhode Island',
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
    // §§ 22-1-1 and 22-2-1: one senator and one representative per district.
    expect(seatsOf('tiger:sldu:44001')).toBe(1);
    expect(seatsOf('tiger:sldu:44038')).toBe(1);
    expect(seatsOf('tiger:sldl:44001')).toBe(1);
    expect(seatsOf('tiger:sldl:44075')).toBe(1);
    expect(known.offices.find((o) => o.district_key === 'tiger:sldl:44075')?.title).toBe(
      'State Representative, District 75',
    );
    expect(known.offices.find((o) => o.district_key === 'tiger:sldu:44012')?.title).toBe(
      'State Senator, District 12',
    );
    // Thirty-eight senators (Const. art. VIII, § 1; § 22-1-1) and seventy-five representatives
    // (Const. art. VII, § 1; § 22-2-1).
    const total = (type: string) =>
      known.offices.filter((o) => o.office_type_id === type).reduce((sum, o) => sum + o.seats, 0);
    expect([total('state-senate'), total('state-house')]).toEqual([38, 75]);
    const refs = known.officeRefs.filter((r) => r.office_type_id.startsWith('state-'));
    expect(refs).toHaveLength(113);
    expect(refs.every((r) => r.schedule === 'ri_legislature')).toBe(true);
  });

  it('no computed date in a rules fixture', async () => {
    // The RI row of data/wave-dates.yaml (2028-06-26) is computed from § 17-14-1.
    const names = (await readdir(RULES_FIXTURES)).filter((name) => name.endsWith('.ts'));
    expect(names).toContain('2026-primary.fixtures.ts');
    for (const name of names) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text, name).not.toContain('2028-06-26');
      expect(text, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
