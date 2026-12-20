// Connecticut's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's rules part on Connecticut's legal
// holidays, and stage 2's Senate and House offices over every saved legislative district. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections (Conn. Gen. Stat. §§ 9-181, 9-373a, 9-400, 9-404a, 9-423, 9-453i and 10-183l; Conn.
// Const. art. III, §§ 3 and 4), never computed by the code under test. The test asserts only on
// this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ctHolidays } from '@citizenrun/rules/states/ct/holidays';
import { ctStatewidePart } from '@citizenrun/rules/states/ct/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ct', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ct', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'ct',
  'statewide',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const STATE = 'state:CT';
const STATE_DISTRICT = 'tiger:state:09';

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
    schedules: [...schedules].filter((id) => !ctStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !ctStatewidePart.trackSets.includes(id)),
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
    state: 'CT',
    holidays: ctHolidays,
    parts: [ctStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'ct-statewide-'));
  const templatePath = join(dir, 'ct.yaml');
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
  'Governor of Connecticut',
  'Lieutenant Governor of Connecticut',
  'Secretary of the State of Connecticut',
  'Treasurer of Connecticut',
  'Comptroller of Connecticut',
  'Attorney General of Connecticut',
];

describe('CT statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'CT' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'CT',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of ['statewide', 'legislature', 'federal', 'calendar_pages']) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
    const own = await ownFragment();
    expect(own['government_types']).toBeUndefined();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    expect(statewide.map((entry) => [entry.key, entry.office_type])).toEqual([
      ['governor', 'governor'],
      ['lieutenant-governor', 'statewide-executive-other'],
      ['secretary-of-the-state', 'secretary-of-state'],
      ['treasurer', 'state-treasurer'],
      ['comptroller', 'state-treasurer'],
      ['attorney-general', 'attorney-general'],
      ['teachers-retirement-board-active-teachers', 'pension-board'],
      ['teachers-retirement-board-retired-and-active-teachers', 'pension-board'],
      ['teachers-retirement-board-bargaining-unit-teacher', 'pension-board'],
      ['teachers-retirement-board-retired-members', 'pension-board'],
    ]);
    expect(
      StateTemplateSchema.shape.parties_with_primaries.parse(own['parties_with_primaries']),
    ).toEqual(['democratic', 'republican']);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(ctStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(ctStatewidePart.trackSets));
    for (const id of [...ctStatewidePart.schedules, ...ctStatewidePart.trackSets]) {
      expect(id).toMatch(/^ct_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The state unit: the six officers of Conn. Gen. Stat. § 9-181 and the Teachers' Retirement
    // Board's member-elected seats (§ 10-183l(a)(2) to (4): 2, 3, 1 and 2).
    const own = officesOf(run, STATE)
      .filter(
        (o) => !['us-senate', 'us-house', 'state-senate', 'state-house'].includes(o.office_type_id),
      )
      .map((o) => [o.title, o.office_type_id, o.district_key, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(own).toEqual([
      ['Attorney General of Connecticut', 'attorney-general', STATE_DISTRICT, 1],
      ['Comptroller of Connecticut', 'state-treasurer', STATE_DISTRICT, 1],
      ['Governor of Connecticut', 'governor', STATE_DISTRICT, 1],
      ['Lieutenant Governor of Connecticut', 'statewide-executive-other', STATE_DISTRICT, 1],
      ['Secretary of the State of Connecticut', 'secretary-of-state', STATE_DISTRICT, 1],
      [
        "Teachers' Retirement Board, one active teacher of another bargaining unit elected by all the members of the system",
        'pension-board',
        STATE_DISTRICT,
        1,
      ],
      [
        "Teachers' Retirement Board, two active teachers elected by all the members of the system",
        'pension-board',
        STATE_DISTRICT,
        2,
      ],
      [
        "Teachers' Retirement Board, two retired teachers and one active teacher elected by all the members of the system",
        'pension-board',
        STATE_DISTRICT,
        3,
      ],
      [
        "Teachers' Retirement Board, two retired teachers elected by the retired members of the system",
        'pension-board',
        STATE_DISTRICT,
        2,
      ],
      ['Treasurer of Connecticut', 'state-treasurer', STATE_DISTRICT, 1],
    ]);
    // Pay is tied to judges' salaries the template does not hold: no value.
    expect(stateOffice('Governor of Connecticut').pay_annual_cents).toBeNull();
    // Stage 2's offices: one per SLDU and SLDL district, five House seats and two Senate seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([36, 151, 5, 2]);
  });

  it('legislative offices take their chamber eligibility', () => {
    expect(
      chamberEligibility(run.template, 'state-house', `${STATE}|state-house`)?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '18'],
      ['residency', 'an elector residing in the assembly district'],
      // Conn. Const. art. VI, § 10 (eligibility_common): no chamber entry sets this kind.
      ['registered_voter', 'an elector of Connecticut'],
      [
        'outside_employment_ban',
        'may not, during the term, hold or accept an appointive position or office in the judicial or executive department of the state, in the courts of its political subdivisions or in a county government',
      ],
      [
        'outside_employment_ban',
        'may not be a member of Congress or hold a federal office, or an office in the judicial or executive department of the state or in a county government, while a member',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 15 December 2026 to 1,095 days after it. The officers
    // are elected in 2026 and 2030 (§ 9-181), so only 2026 is in it: the primaries on the second
    // Tuesday in August (11 August, § 9-423(a)), one per major party, and the election on 3
    // November.
    for (const title of OFFICERS) {
      expect(dates(stateOffice(title).slug), title).toEqual([
        '2026-08-11 primary democratic',
        '2026-08-11 primary republican',
        '2026-11-03 general',
      ]);
    }
    // The Teachers' Retirement Board sets its own elections (§ 10-183l(a)).
    for (const office of officesOf(run, STATE).filter(
      (o) => o.office_type_id === 'pension-board',
    )) {
      expect(dates(office.slug), office.title).toEqual([]);
    }
    // The saved stage 2 refs of the chambers were built before Connecticut had a template, so
    // they name no schedule and get no election here; the merged template's stage 2 run gives them
    // this fragment's schedule.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(187);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it('the general carries the nominating petition and the write-in', () => {
    // 2026: the nominating petition to the town clerk by 4 p.m. on the ninetieth day before
    // 3 November, Wednesday 5 August (§ 9-453i(a)); the write-in registration from 5 August to
    // 4 p.m. on Monday 5 October, the fourteenth day before early voting starts on 19 October
    // (§§ 9-373a, 9-163aa).
    const election = electionsOf(run, stateOffice('Governor of Connecticut').slug).find(
      (e) => e.kind === 'general' && e.election_date === '2026-11-03',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(
      tracks.map((t) => [t.track, t.opens_on, t.petition_due, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', null, '2026-08-05', '2026-08-05', '16:00'],
      ['write_in', '2026-08-05', null, '2026-10-05', '16:00'],
    ]);
  });

  it('a primary carries the primary petition', () => {
    // 2026: forms from the one-hundred-fifth day before the 11 August primary, 28 April
    // (§ 9-404a); petitions to the registrars by 4 p.m. on the sixty-third day, 9 June (§ 9-400).
    const election = electionsOf(run, stateOffice('Attorney General of Connecticut').slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2026-08-11',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(
      tracks.map((t) => [t.track, t.petition_opens, t.petition_due, t.closes_on, t.closes_time]),
    ).toEqual([['party_primary', '2026-04-28', '2026-06-09', '2026-06-09', '16:00']]);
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
    ]).toEqual([36, 151]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'CT',
        stateFips: '09',
        stateName: 'Connecticut',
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
    // Conn. Const. art. III, §§ 3 and 4: each district elects no more than one member.
    expect(seatsOf('tiger:sldu:09001')).toBe(1);
    expect(seatsOf('tiger:sldl:09151')).toBe(1);
    expect(known.offices.find((o) => o.district_key === 'tiger:sldl:09151')?.title).toBe(
      'State Representative, District 151',
    );
    // The 2021 districting plan: 36 senatorial and 151 assembly districts, one member each, within
    // the constitution's ranges (thirty to fifty; one hundred twenty-five to two hundred
    // twenty-five).
    const total = (type: string) =>
      known.offices.filter((o) => o.office_type_id === type).reduce((sum, o) => sum + o.seats, 0);
    expect([total('state-senate'), total('state-house')]).toEqual([36, 151]);
    const refs = known.officeRefs.filter((r) => r.office_type_id.startsWith('state-'));
    expect(refs).toHaveLength(187);
    expect(refs.every((r) => r.schedule === 'ct_legislature')).toBe(true);
  });

  it('uses the separately verified annual salary of the term on all 187 districts', async () => {
    const districts = (await readFile(LEGISLATIVE_DISTRICTS, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => BDistrictSchema.parse(JSON.parse(line)));
    const input = await knownInput({
      state: 'CT',
      stateFips: '09',
      stateName: 'Connecticut',
      districts,
    });
    const current = 'https://www.cga.ct.gov/2025/rpt/pdf/2025-R-0151.pdf';
    const future = 'https://www.cga.ct.gov/hr/legislators/salary.asp';
    const verified = {
      grounded: true,
      checked_at: NOW.toISOString(),
      text_sha256: '0'.repeat(64),
      reason: 'grounded',
    } as const;
    for (const [today, mark, cents, url] of [
      ['2026-12-18', 'pay', 4_360_000, current],
      ['2027-01-05', 'pay', 4_360_000, current],
      ['2027-01-06', 'next_pay', 4_660_800, future],
      ['2029-01-02', 'next_pay', 4_660_800, future],
      ['2029-01-03', 'next_pay', null, undefined],
      ['2027-01-06', 'pay', null, undefined],
      ['2027-01-05', 'next_pay', null, undefined],
    ] as const) {
      const grounded = {
        ...run.template.grounded,
        ['legislature.0.' + mark]: verified,
        ['legislature.1.' + mark]: verified,
      };
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      const offices = known.offices.filter((o) => o.office_type_id.startsWith('state-'));
      expect(offices).toHaveLength(187);
      for (const office of offices) {
        expect(office.pay_annual_cents, today).toBe(cents);
        expect(office.field_meta['pay_annual_cents']?.source_url, today).toBe(url);
      }
      expect(
        known.officeRefs
          .filter((r) => r.office_type_id.startsWith('state-'))
          .every((r) => r.pay_annual_cents === null),
      ).toBe(true);
    }
  });

  it('rejects a future salary using the same period as the current salary', async () => {
    const text = fragment.text.replaceAll(
      'https://www.cga.ct.gov/hr/legislators/salary.asp',
      'https://www.cga.ct.gov/2025/rpt/pdf/2025-R-0151.pdf',
    );
    const result = validateTemplateText(text, {
      state: 'CT',
      ...(await loadReferenceIds(repoRoot())),
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual([
      'legislature.0.next_pay',
      'legislature.1.next_pay',
    ]);
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from Conn. Gen. Stat.
    // § 9-453b.
    for (const name of [
      '2022-general.fixtures.ts',
      '2022-primary.fixtures.ts',
      '2024-general.fixtures.ts',
      '2024-primary.fixtures.ts',
      '2026-general.fixtures.ts',
      '2026-primary.fixtures.ts',
    ]) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text, name).not.toContain('2028-01-03');
      expect(text, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
