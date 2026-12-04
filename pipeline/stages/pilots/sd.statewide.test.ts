// South Dakota's statewide family (D-950, D-951): its fragment checked alone, validated with the
// family's rules part, and expanded over the saved state unit and stage 2's office refs. Every
// expected value is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { sdHolidays } from '@citizenrun/rules/states/sd/holidays';
import { sdStatewidePart } from '@citizenrun/rules/states/sd/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sd', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sd', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:SD';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['sd_county_general', 'sd_local_odd', 'sd_state_primary', 'sd_state_general'],
  trackSets: ['sd_nonpartisan', 'sd_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'SD',
  holidays: sdHolidays,
  parts: [sdStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'sd-statewide-'));
  const templatePath = join(dir, 'sd.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function office(title: string) {
  const found = officesOf(run, STATE).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title}`);
  }
  return only;
}

function dates(title: string): readonly string[] {
  return electionsOf(run, office(title).slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

/** Each office of the fragment: title, office type and seats (art. IV, §§ 1, 2, 7; 49-1-2; 3-12C-203). */
const OFFICES = [
  ['Governor of South Dakota', 'governor', 1],
  ['Lieutenant Governor of South Dakota', 'statewide-executive-other', 1],
  ['South Dakota Secretary of State', 'secretary-of-state', 1],
  ['South Dakota Attorney General', 'attorney-general', 1],
  ['South Dakota State Auditor', 'statewide-executive-other', 1],
  ['South Dakota State Treasurer', 'state-treasurer', 1],
  ['South Dakota Commissioner of School and Public Lands', 'oil-gas-land-commission', 1],
  ['South Dakota Public Utilities Commissioner', 'utility-commission', 3],
  [
    'South Dakota Retirement System Board of Trustees, trustees elected by member and employer groups',
    'pension-board',
    14,
  ],
] as const;

const CONVENTION_OFFICES = [
  'South Dakota Secretary of State',
  'South Dakota Attorney General',
  'South Dakota State Auditor',
  'South Dakota State Treasurer',
  'South Dakota Commissioner of School and Public Lands',
] as const;

/** The labels stage 2 gives an SLDL key: the last three characters with leading zeros removed. */
function label(districtKey: string): string {
  return districtKey.slice(-3).replace(/^0+/, '');
}

describe('SD statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'SD' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'SD',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it("every id of the part is named by the fragment, and every id it names is the part's", async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml');
    const text = JSON.stringify(own);
    const named = new Set(
      [...text.matchAll(/"(?:schedule|track_set)":"([a-z0-9_]+)"/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...new Set([...sdStatewidePart.schedules, ...sdStatewidePart.trackSets])].sort(),
    );
  });

  it('the House counts follow the statute', async () => {
    // 2-2-46: two representatives per district; Districts 26 and 28 each two single-member districts.
    const house = fragment.template.legislature.find((c) => c.office_type === 'state-house');
    expect(house?.seats_per_district?.count.value).toBe(2);
    expect(house?.seats_per_district?.arrangement).toBe('together');
    expect(house?.seats_by_district?.map((item) => [item.districts, item.count.value])).toEqual([
      [['26A', '26B', '28A', '28B'], 1],
    ]);
    // Every one-member label is a label stage 2 gives an SLDL district, and every other SLDL
    // label is a district number from 1 to 35 other than 26 and 28.
    const units = await loadPilotUnits(UNITS);
    const labels = units.knownRefs
      .filter((r) => r.office_type_id === 'state-house')
      .map((r) => label(r.district_key))
      .sort();
    expect(labels.filter((l) => /[A-Z]/.test(l))).toEqual(['26A', '26B', '28A', '28B']);
    const numbered = labels.filter((l) => /^\d+$/.test(l)).map(Number);
    expect(numbered).toHaveLength(33);
    expect(numbered.includes(26) || numbered.includes(28)).toBe(false);
    // Stage 2's own seat counts agree: one for each lettered district, two for the others.
    const seats = new Map(
      units.knownRefs
        .filter((r) => r.office_type_id === 'state-house')
        .map((r) => [label(r.district_key), r.seats]),
    );
    expect(['26A', '26B', '28A', '28B'].map((l) => seats.get(l))).toEqual([1, 1, 1, 1]);
    expect(new Set(numbered.map((n) => seats.get(String(n))))).toEqual(new Set([2]));
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    expect(senate?.seats_per_district).toBeNull();
  });

  it('stage 2 holds the two chambers and the federal offices', async () => {
    // 2-2-42: thirty-five senators; 2-2-44: seventy representatives in thirty-five districts, two of
    // which are each split in two (33 two-member offices and 4 one-member offices).
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([35, 37, 1, 2]);
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type, seats] of OFFICES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        type,
        seats,
        'tiger:state:46',
      ]);
    }
    expect(officesOf(run, STATE)).toHaveLength(OFFICES.length);
    expect(office('Governor of South Dakota').partisan).toBe(true);
    expect(office('Lieutenant Governor of South Dakota').partisan).toBeNull();
  });

  it('elections follow the schedules', () => {
    // The 2026 primary (12-2-1, June 2) of the three recognized parties, the runoff eight weeks later
    // (12-6-51.1, July 28) and the general (12-2-2, November 3); the next Governor in 2030.
    expect(dates('Governor of South Dakota')).toEqual([
      '2026-06-02 primary democratic',
      '2026-06-02 primary libertarian',
      '2026-06-02 primary republican',
      '2026-07-28 primary_runoff democratic',
      '2026-07-28 primary_runoff libertarian',
      '2026-07-28 primary_runoff republican',
      '2026-11-03 general',
    ]);
    // The lieutenant governor with the Governor (art. IV, § 2), the convention officers at the
    // general (12-5-21; art. IV, § 7).
    expect(dates('Lieutenant Governor of South Dakota')).toEqual(['2026-11-03 general']);
    for (const title of CONVENTION_OFFICES) {
      expect(dates(title), title).toEqual(['2026-11-03 general']);
    }
    // 49-1-2: one commissioner at each general election (2026 and 2028 in the window).
    const commissioner = dates('South Dakota Public Utilities Commissioner');
    expect(commissioner.map((d) => `${d.slice(0, 4)} ${d.slice(11)}`)).toEqual([
      '2026 general',
      '2028 general',
    ]);
    // 3-12C-204: the board runs its own elections.
    expect(
      dates(
        'South Dakota Retirement System Board of Trustees, trustees elected by member and employer groups',
      ),
    ).toEqual([]);
  });

  it('the party petition and the independent certificate', () => {
    const governor = office('Governor of South Dakota');
    const elections = electionsOf(run, governor.slug);
    const tracksOf = (kind: string, party: string | null) => {
      const election = elections.find((e) => e.kind === kind && e.party === party);
      return run.deadlines.tracks
        .filter((t) => t.election_key === election?.source_key)
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    };
    // The 2026 calendar: petitions by March 31; independent certificates by April 28.
    expect(tracksOf('primary', 'republican')).toEqual([
      ['party_primary', '2026-01-01', '2026-03-31', '17:00'],
    ]);
    expect(tracksOf('general', null)).toEqual([
      ['independent', '2026-01-01', '2026-04-28', '17:00'],
    ]);
    expect(tracksOf('primary_runoff', 'republican')).toEqual([]);
  });

  it('a convention office has no party primary track', () => {
    const attorney = office('South Dakota Attorney General');
    const keys = new Set(electionsOf(run, attorney.slug).map((e) => e.source_key));
    const tracks = run.deadlines.tracks.filter((t) => keys.has(t.election_key));
    expect(tracks.map((t) => t.track)).toEqual(['independent']);
  });

  it('the running mate files nothing', () => {
    const lieutenant = office('Lieutenant Governor of South Dakota');
    const keys = new Set(electionsOf(run, lieutenant.slug).map((e) => e.source_key));
    expect(run.deadlines.tracks.filter((t) => keys.has(t.election_key))).toEqual([]);
  });
});
