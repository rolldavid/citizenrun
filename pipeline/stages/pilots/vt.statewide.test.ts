// Vermont's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's rules part on Vermont's legal
// holidays, and stage 2's Senate and House offices over every saved legislative district. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections (17 V.S.A. §§ 1881 and 1893b, Vt. Const. ch. II, §§ 13 and 18), never computed by the
// code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { vtHolidays } from '@citizenrun/rules/states/vt/holidays';
import { vtStatewidePart } from '@citizenrun/rules/states/vt/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'vt', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'vt', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'vt',
  'statewide',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const STATE = 'state:VT';
const STATE_DISTRICT = 'tiger:state:50';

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
    schedules: [...schedules].filter((id) => !vtStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !vtStatewidePart.trackSets.includes(id)),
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
    state: 'VT',
    holidays: vtHolidays,
    parts: [vtStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'vt-statewide-'));
  const templatePath = join(dir, 'vt.yaml');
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

describe('VT statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'VT' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'VT',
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
      ['treasurer', 'state-treasurer'],
      ['auditor-of-accounts', 'statewide-executive-other'],
      ['attorney-general', 'attorney-general'],
      ['teachers-retirement-trustees', 'pension-board'],
      ['municipal-retirement-employee-representatives', 'pension-board'],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(vtStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(vtStatewidePart.trackSets));
    for (const id of [...vtStatewidePart.schedules, ...vtStatewidePart.trackSets]) {
      expect(id).toMatch(/^vt_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The state unit: the six officers of Vt. Const. ch. II, §§ 43 and 48 and 3 V.S.A. § 151, and
    // the member-elected pension trustees (16 V.S.A. § 1942(b)(4); 24 V.S.A. § 5062(a)(1)(B)).
    const own = officesOf(run, STATE)
      .filter(
        (o) => !['us-senate', 'us-house', 'state-senate', 'state-house'].includes(o.office_type_id),
      )
      .map((o) => [o.title, o.office_type_id, o.district_key, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(own).toEqual([
      ['Attorney General of Vermont', 'attorney-general', STATE_DISTRICT, 1],
      ['Auditor of Accounts of Vermont', 'statewide-executive-other', STATE_DISTRICT, 1],
      [
        'Board of Trustees of the State Teachers’ Retirement System, trustees elected by the members of the System',
        'pension-board',
        STATE_DISTRICT,
        2,
      ],
      ['Governor of Vermont', 'governor', STATE_DISTRICT, 1],
      ['Lieutenant Governor of Vermont', 'statewide-executive-other', STATE_DISTRICT, 1],
      [
        'Retirement Board of the Municipal Employees’ Retirement System, employee representatives elected by the membership of the System',
        'pension-board',
        STATE_DISTRICT,
        2,
      ],
      ['Secretary of State of Vermont', 'secretary-of-state', STATE_DISTRICT, 1],
      ['State Treasurer of Vermont', 'state-treasurer', STATE_DISTRICT, 1],
    ]);
    // 32 V.S.A. § 1003(a): the salaries as of 12 July 2026.
    expect(stateOffice('Governor of Vermont').pay_annual_cents).toBe(24_352_000);
    expect(stateOffice('Attorney General of Vermont').pay_annual_cents).toBe(18_489_400);
    // Stage 2's offices: one per SLDU and SLDL district, the at-large House seat and the two
    // Senate seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([16, 109, 1, 2]);
  });

  it('legislative offices take their chamber eligibility', () => {
    for (const type of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(run.template, type, `${STATE}|${type}`)?.map((e) => [e.kind, e.value]),
      ).toEqual([
        [
          'residency',
          'resided in Vermont for two years, the last year in the legislative district',
        ],
        [
          'outside_employment_ban',
          type === 'state-senate'
            ? 'may not at the same time hold the office of Governor, Lieutenant Governor, Justice of the Supreme Court, Treasurer, member of the House, Surveyor-General or Sheriff'
            : 'may not at the same time hold the office of Governor, Lieutenant Governor, Justice of the Supreme Court, Treasurer, member of the Senate, Surveyor-General or Sheriff',
        ],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 15 December 2026 to 1,095 days after it. The officers
    // are elected every two years from 2024 (Vt. Const. ch. II, § 43): the primaries on the second
    // Tuesday in August (11 August 2026, 8 August 2028), one per major party, and the generals on
    // the Tuesday after the first Monday in November (3 November 2026, 7 November 2028).
    const expected = [
      '2026-08-11 primary democratic',
      '2026-08-11 primary progressive',
      '2026-08-11 primary republican',
      '2026-11-03 general',
      '2028-08-08 primary democratic',
      '2028-08-08 primary progressive',
      '2028-08-08 primary republican',
      '2028-11-07 general',
    ];
    for (const title of [
      'Governor of Vermont',
      'Lieutenant Governor of Vermont',
      'Secretary of State of Vermont',
      'State Treasurer of Vermont',
      'Auditor of Accounts of Vermont',
      'Attorney General of Vermont',
    ]) {
      expect(dates(stateOffice(title).slug), title).toEqual(expected);
    }
    // The pension boards set their own elections (16 V.S.A. § 1942(b)(4); 24 V.S.A. § 5062(n)).
    for (const office of officesOf(run, STATE).filter(
      (o) => o.office_type_id === 'pension-board',
    )) {
      expect(dates(office.slug), office.title).toEqual([]);
    }
    // The saved stage 2 refs of the chambers were built before Vermont had a template, so they
    // name no schedule and get no election here; the merged template's stage 2 run gives them this
    // fragment's schedule.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(125);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it('the general carries the independent and write-in tracks', () => {
    // 2026: the statement of nomination by 5 p.m. on Thursday 6 August, the Thursday before the
    // primary (17 V.S.A. § 2402(d)(1)(C)); withdrawal by the tenth day after the primary, Friday
    // 21 August (§ 2412); the write-in registration by Thursday 29 October (§ 2472(b)(5)(A)).
    const election = electionsOf(run, stateOffice('Governor of Vermont').slug).find(
      (e) => e.kind === 'general' && e.election_date === '2026-11-03',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(
      tracks.map((t) => [t.track, t.opens_on, t.petition_due, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2026-04-27', '2026-08-06', '2026-08-06', '17:00'],
      ['write_in', null, null, '2026-10-29', '17:00'],
    ]);
  });

  it('a primary carries the primary petition and write-in tracks', () => {
    // 2026: petitions from Monday 27 April to 5 p.m. on Thursday 28 May (§ 2356(a)); the write-in
    // registration by Thursday 6 August (§ 2370(a)(1)).
    const election = electionsOf(run, stateOffice('Attorney General of Vermont').slug).find(
      (e) => e.kind === 'primary' && e.party === 'progressive' && e.election_date === '2026-08-11',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.opens_on, t.petition_due, t.closes_on])).toEqual([
      ['party_primary', '2026-04-27', '2026-05-28', '2026-05-28'],
      ['write_in', null, null, '2026-08-06'],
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
    ]).toEqual([16, 109]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'VT',
        stateFips: '50',
        stateName: 'Vermont',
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
    // 17 V.S.A. § 1881: Caledonia one Senator, Addison two, Chittenden-Southeast three.
    expect(seatsOf('tiger:sldu:50CAL')).toBe(1);
    expect(seatsOf('tiger:sldu:50ADD')).toBe(2);
    expect(seatsOf('tiger:sldu:50CHS')).toBe(3);
    // 17 V.S.A. § 1893b: Addison-2 one Representative, Addison-4 two.
    expect(seatsOf('tiger:sldl:50A-2')).toBe(1);
    expect(seatsOf('tiger:sldl:50A-4')).toBe(2);
    expect(known.offices.find((o) => o.district_key === 'tiger:sldl:50A-4')?.title).toBe(
      'State Representative, District A-4',
    );
    // Each chamber's total is its constitutional size: thirty Senators (Vt. Const. ch. II, § 18)
    // and one hundred fifty Representatives (ch. II, § 13).
    const total = (type: string) =>
      known.offices.filter((o) => o.office_type_id === type).reduce((sum, o) => sum + o.seats, 0);
    expect([total('state-senate'), total('state-house')]).toEqual([30, 150]);
    const refs = known.officeRefs.filter((r) => r.office_type_id.startsWith('state-'));
    expect(refs).toHaveLength(125);
    expect(refs.every((r) => r.schedule === 'vt_primary_general')).toBe(true);
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from 17 V.S.A. § 2356.
    for (const name of [
      '2020-general.fixtures.ts',
      '2022-primary.fixtures.ts',
      '2024-primary.fixtures.ts',
      '2026-general.fixtures.ts',
      '2026-primary.fixtures.ts',
    ]) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text, name).not.toContain('2028-04-24');
      expect(text, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
