// Delaware's statewide family (D-950): its fragment checked alone, the fragment expanded over the
// saved state unit and stage 2's office refs with the family's rules part on Delaware's legal
// holidays, and stage 2's Senate and House offices over every saved legislative district. Every
// expected value below is written by hand from the fragment, the saved units and the cited sections
// (Del. Const. art. II, §§ 2 and 3, art. III, §§ 2, 19 and 21; 15 Del. C. §§ 3002, 3101 and 3402;
// 18 Del. C. § 301; 29 Del. C. §§ 801, 802 and 806), never computed by the code under test. The
// test asserts only on this family's offices.
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema } from '@citizenrun/shared';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { deHolidays } from '@citizenrun/rules/states/de/holidays';
import { deStatewidePart } from '@citizenrun/rules/states/de/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'de', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'de', 'statewide');
const LEGISLATIVE_DISTRICTS = join(UNITS, 'legislative-districts.ndjson');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'de',
  'statewide',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const STATE = 'state:DE';
const STATE_DISTRICT = 'tiger:state:10';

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
    schedules: [...schedules].filter((id) => !deStatewidePart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !deStatewidePart.trackSets.includes(id)),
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
    state: 'DE',
    holidays: deHolidays,
    parts: [deStatewidePart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'de-statewide-'));
  const templatePath = join(dir, 'de.yaml');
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

describe('DE statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'DE' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'DE',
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
    expect(
      statewide.map((entry) => [entry.key, entry.office_type, entry.wikidata_position]),
    ).toEqual([
      ['governor', 'governor', 'Q20801656'],
      ['lieutenant-governor', 'statewide-executive-other', 'Q17031696'],
      ['insurance-commissioner', 'insurance-commissioner', 'Q104164726'],
      ['attorney-general', 'attorney-general', 'Q5253226'],
      ['state-treasurer', 'state-treasurer', 'Q104164282'],
      ['auditor-of-accounts', 'statewide-executive-other', 'Q104164477'],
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
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(deStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(deStatewidePart.trackSets));
    for (const id of [...deStatewidePart.schedules, ...deStatewidePart.trackSets]) {
      expect(id).toMatch(/^de_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The state unit: the Governor and Lieutenant Governor (Del. Const. art. III, §§ 2 and 19), the
    // Insurance Commissioner (18 Del. C. § 301) and the three officers of art. III, § 21. No
    // pension trustee is elected (29 Del. C. § 8308(e)).
    const own = officesOf(run, STATE)
      .filter(
        (o) => !['us-senate', 'us-house', 'state-senate', 'state-house'].includes(o.office_type_id),
      )
      .map((o) => [o.title, o.office_type_id, o.district_key, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(own).toEqual([
      ['Attorney General of Delaware', 'attorney-general', STATE_DISTRICT, 1],
      ['Auditor of Accounts of Delaware', 'statewide-executive-other', STATE_DISTRICT, 1],
      ['Governor of Delaware', 'governor', STATE_DISTRICT, 1],
      ['Insurance Commissioner of Delaware', 'insurance-commissioner', STATE_DISTRICT, 1],
      ['Lieutenant Governor of Delaware', 'statewide-executive-other', STATE_DISTRICT, 1],
      ['State Treasurer of Delaware', 'state-treasurer', STATE_DISTRICT, 1],
    ]);
    // No section read fixes an amount: pay is set through the appropriations acts.
    expect(stateOffice('Governor of Delaware').pay_annual_cents).toBeNull();
    // Stage 2's offices: one per SLDU and SLDL district, the at-large House seat and two Senate seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([21, 41, 1, 2]);
  });

  it('legislative offices take their chamber eligibility', () => {
    expect(
      chamberEligibility(run.template, 'state-senate', `${STATE}|state-senate`)?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '27'],
      [
        'residency',
        'a citizen and inhabitant of Delaware for the 3 years before the election, and an inhabitant of the senatorial district for the last year of that time',
      ],
      ['residency', 'resides in the senatorial district throughout the term'],
      [
        'outside_employment_ban',
        'may not, while a member, be a member of Congress or hold an office under the State or the United States, other than an officer appointed by the courts, an attorney-at-law or a militia officer, nor be concerned in an army or navy contract',
      ],
      [
        'outside_employment_ban',
        'may not, during the term, be appointed to a civil office of the State created, or whose pay was increased, during that term',
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 15 December 2026 to 1,095 days after it. The Governor,
    // the Lieutenant Governor and the Insurance Commissioner are elected in 2024 and 2028, so 2028
    // is in it: the primaries on the second Tuesday after the first Monday in September (12
    // September, 15 Del. C. § 3101(3)), one per major party, and the election on 7 November.
    for (const title of [
      'Governor of Delaware',
      'Lieutenant Governor of Delaware',
      'Insurance Commissioner of Delaware',
    ]) {
      expect(dates(stateOffice(title).slug), title).toEqual([
        '2028-09-12 primary democratic',
        '2028-09-12 primary republican',
        '2028-11-07 general',
      ]);
    }
    // The three officers of art. III, § 21 are elected in 2022, 2026 and 2030: 2026 is in it.
    for (const title of [
      'Attorney General of Delaware',
      'State Treasurer of Delaware',
      'Auditor of Accounts of Delaware',
    ]) {
      expect(dates(stateOffice(title).slug), title).toEqual([
        '2026-09-15 primary democratic',
        '2026-09-15 primary republican',
        '2026-11-03 general',
      ]);
    }
    // The saved stage 2 refs of the chambers were built before Delaware had a template, so they
    // name no schedule and get no election here; the merged template's stage 2 run gives them
    // this fragment's schedules.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(62);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it('the general carries the unaffiliated petition and the write-in', () => {
    // 2026: petitions circulated from 1 January, the declaration and petitions due on 1 September,
    // a Tuesday, at no hour the section names (15 Del. C. § 3002); the write-in declaration by
    // 4:30 p.m. on 20 September, a Sunday, so Monday 21 September (§ 3402(c)).
    const election = electionsOf(run, stateOffice('Attorney General of Delaware').slug).find(
      (e) => e.kind === 'general' && e.election_date === '2026-11-03',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(
      tracks.map((t) => [t.track, t.petition_opens, t.petition_due, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2026-01-01', '2026-09-01', '2026-09-01', null],
      ['write_in', null, null, '2026-09-21', '16:30'],
    ]);
  });

  it('a primary carries the notification of candidacy', () => {
    // 2028: notification by 12 noon on the second Tuesday in July, 11 July (§ 3101(1)), to the
    // chair of the party's state committee (§ 3106(a)(1)).
    const election = electionsOf(run, stateOffice('Governor of Delaware').slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2028-09-12',
    );
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.closes_on, t.closes_time, t.where_to_file])).toEqual([
      [
        'party_primary',
        '2028-07-11',
        '12:00',
        'The chair of the state committee of the candidate’s party, with the filing fee to the State Election Commissioner',
      ],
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
    ]).toEqual([21, 41]);
    const known = buildKnownBodies(
      await knownInput({
        state: 'DE',
        stateFips: '10',
        stateName: 'Delaware',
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
    // 29 Del. C. §§ 801 and 802: each district elects one member.
    expect(seatsOf('tiger:sldu:10001')).toBe(1);
    expect(seatsOf('tiger:sldl:10041')).toBe(1);
    expect(known.offices.find((o) => o.district_key === 'tiger:sldl:10041')?.title).toBe(
      'State Representative, District 41',
    );
    expect(known.offices.find((o) => o.district_key === 'tiger:sldu:10021')?.title).toBe(
      'State Senator, District 21',
    );
    // 21 Senators and 41 Representatives (§§ 801 and 802).
    const total = (type: string) =>
      known.offices.filter((o) => o.office_type_id === type).reduce((sum, o) => sum + o.seats, 0);
    expect([total('state-senate'), total('state-house')]).toEqual([21, 41]);
    const refs = known.officeRefs.filter((r) => r.office_type_id.startsWith('state-'));
    expect(refs).toHaveLength(62);
    const ref = (district: string) => refs.find((r) => r.district_key === district);
    // 29 Del. C. § 806: districts 1 and 20 in group A, 2 and 21 in group B.
    expect(
      ['tiger:sldu:10001', 'tiger:sldu:10020', 'tiger:sldu:10002', 'tiger:sldu:10021'].map((d) => [
        ref(d)?.schedule,
        ref(d)?.stagger_group,
      ]),
    ).toEqual([
      ['de_senate', 'A'],
      ['de_senate', 'A'],
      ['de_senate', 'B'],
      ['de_senate', 'B'],
    ]);
    expect(ref('tiger:sldl:10007')?.schedule).toBe('de_house');
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from 15 Del. C. § 3002(d).
    const files = (await readdir(RULES_FIXTURES)).filter((name) => name.endsWith('.fixtures.ts'));
    expect(files.sort()).toEqual([
      '2022-general.fixtures.ts',
      '2022-primary.fixtures.ts',
      '2024-general.fixtures.ts',
      '2024-primary.fixtures.ts',
      '2026-general.fixtures.ts',
      '2026-primary.fixtures.ts',
    ]);
    for (const name of files) {
      const text = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(text, name).not.toContain('2028-01-01');
      expect(text, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
