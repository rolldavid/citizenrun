// Maine's statewide family (D-950, D-951): its fragment checked alone, and expanded over the saved
// state unit and stage 2's office refs with the family's rules part on Maine's legal holidays.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { meHolidays } from '@citizenrun/rules/states/me/holidays';
import { meStatewidePart } from '@citizenrun/rules/states/me/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'me', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'me', 'statewide');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const STATE = 'state:ME';
const STATE_DISTRICT = 'tiger:state:23';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type and the party committee) that the part does not export, answered with no contest and no
 * track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['me_local_odd', 'me_state_general', 'me_state_primary'],
  trackSets: ['me_nonpartisan', 'me_partisan', 'me_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'ME',
  holidays: meHolidays,
  parts: [meStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'me-statewide-'));
  const templatePath = join(dir, 'me.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function governor() {
  const found = officesOf(run, STATE).filter((o) => o.title === 'Governor of Maine');
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error('no Governor');
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

describe('ME statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'ME' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'ME',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of ['statewide', 'legislature', 'federal', 'calendar_pages']) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
    // One statewide entry: the Governor. The Secretary of State, the Treasurer, the Attorney
    // General and the State Auditor are chosen by the Legislature and have no entry.
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    expect(statewide.map((entry) => [entry.key, entry.office_type])).toEqual([
      ['governor', 'governor'],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(meStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(meStatewidePart.trackSets));
    for (const id of [...meStatewidePart.schedules, ...meStatewidePart.trackSets]) {
      expect(id).toMatch(/^me_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    const gov = governor();
    expect([gov.office_type_id, gov.district_key, gov.seats]).toEqual([
      'governor',
      STATE_DISTRICT,
      1,
    ]);
    // 2 M.R.S. § 1: $125,000 from the first Wednesday of January 2027.
    expect(gov.pay_annual_cents).toBe(12_500_000);
    // Me. Const. art. V, pt. 1, §§ 4 and 5; no common item.
    expect(gov.eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '30'],
      [
        'residency',
        'a resident of Maine for 5 years, and at the time of election and during the term',
      ],
      [
        'outside_employment_ban',
        'no person holding an office or place under the United States, Maine or any other power may assume the office of Governor',
      ],
      ['other', 'a citizen of the United States for at least 15 years'],
    ]);
    // Stage 2's offices: one per SLDU and SLDL district, and the two congressional seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([35, 151, 2, 2]);
  });

  it('legislative offices take their chamber eligibility', () => {
    expect(
      chamberEligibility(run.template, 'state-senate', 'state:ME|state-senate')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '25'],
      [
        'residency',
        'a resident of Maine for one year, and of the district for the 3 months before the election and during the term',
      ],
      [
        'outside_employment_ban',
        'a justice or judge, the Attorney General, a district attorney, the Treasurer, the Adjutant General, a judge or register of probate, a register of deeds, a sheriff or deputy or a clerk of the judicial courts may not be a member of the Legislature',
      ],
      ['other', 'a citizen of the United States for 5 years'],
    ]);
    expect(
      chamberEligibility(run.template, 'state-house', 'state:ME|state-house')?.map((e) => e.kind),
    ).toEqual(['min_age', 'residency', 'outside_employment_ban', 'other']);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 4 December 2026 to 1,095 days after it. The Governor is
    // elected every 4 years from 2022, so only the 2026 elections fall in it: the primary on 9 June
    // (the 2nd Tuesday of June), one per party the 2026 candidate's guide lists as qualified, and
    // the general on 3 November (the Tuesday following the first Monday of November). The saved
    // stage 2 refs of the chambers were built before Maine had a template, so they name no
    // schedule and get no election here; the merged template's stage 2 run gives them this
    // fragment's schedule.
    expect(dates(governor().slug)).toEqual([
      '2026-06-09 primary democratic',
      '2026-06-09 primary green_independent',
      '2026-06-09 primary libertarian',
      '2026-06-09 primary republican',
      '2026-11-03 general',
    ]);
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(186);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it('the general carries the non-party and write-in tracks', () => {
    // 2026: the petitions reach the registrar on 25 May, Memorial Day, so on Tuesday 26 May; they
    // are filed on Monday 1 June; the 70th day before 3 November is Tuesday 25 August.
    const election = electionsOf(run, governor().slug).find((e) => e.kind === 'general');
    expect(election?.election_date).toBe('2026-11-03');
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.petition_due, t.closes_on])).toEqual([
      ['independent', '2026-05-26', '2026-06-01'],
      ['write_in', null, '2026-08-25'],
    ]);
  });

  it('a primary carries the party petition and write-in tracks', () => {
    // 2026: 15 March is a Sunday, so the primary petition is filed by Monday 16 March; the 70th
    // day before 9 June is Tuesday 31 March. The Republican primary is one of the four.
    const election = electionsOf(run, governor().slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(election?.election_date).toBe('2026-06-09');
    const tracks = tracksOf(run, election?.source_key ?? '');
    expect(tracks.map((t) => [t.track, t.petition_due, t.closes_on])).toEqual([
      ['party_primary', '2026-03-16', '2026-03-16'],
      ['write_in', null, '2026-03-31'],
    ]);
  });
});
