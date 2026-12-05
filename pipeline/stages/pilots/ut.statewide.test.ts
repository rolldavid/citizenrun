// Utah's statewide family (D-950, D-951): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected value
// is written by hand from the fragment, the saved units and the cited sections, never computed by
// the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { utHolidays } from '@citizenrun/rules/states/ut/holidays';
import { utStatewidePart } from '@citizenrun/rules/states/ut/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ut', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:UT';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ut_county_general', 'ut_local_odd', 'ut_state_primary'],
  trackSets: ['ut_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'UT',
  holidays: utHolidays,
  parts: [utStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ut-statewide-'));
  const templatePath = join(dir, 'ut.yaml');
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

function tracksOf(title: string, kind: string, party: string | null) {
  const election = electionsOf(run, office(title).slug).find(
    (e) => e.kind === kind && e.party === party,
  );
  return run.deadlines.tracks
    .filter((t) => t.election_key === election?.source_key)
    .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.petition_opens, t.signatures]);
}

const EXECUTIVES = [
  ['Governor of Utah', 'governor'],
  ['Lieutenant Governor of Utah', 'statewide-executive-other'],
  ['Utah Attorney General', 'attorney-general'],
  ['Utah State Auditor', 'statewide-executive-other'],
  ['Utah State Treasurer', 'state-treasurer'],
] as const;

/**
 * The 2028 regular primary of each party of the 2026 certification (the fourth Tuesday of June,
 * 20A-1-201.5(1)) and the general election (20A-1-201(1)), in the order the bundle sorts them.
 */
const PARTISAN_2028 = [
  '2028-06-27 primary constitution',
  '2028-06-27 primary democratic',
  '2028-06-27 primary forward',
  '2028-06-27 primary green',
  '2028-06-27 primary independent_american',
  '2028-06-27 primary libertarian',
  '2028-06-27 primary peoples_freedom',
  '2028-06-27 primary republican',
  '2028-11-07 general',
];

describe('UT statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'UT' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'UT',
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
      [...utStatewidePart.schedules, ...utStatewidePart.trackSets].sort(),
    );
  });

  it('the senate groups name every district once', () => {
    // 36-1-102(1): group A at the 2022 general election, group B at the 2024 general election.
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    const groups = senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first]);
    expect(groups).toEqual([
      [
        'A',
        ['1', '5', '6', '7', '9', '11', '12', '13', '14', '18', '19', '20', '21', '23', '28'],
        4,
        2022,
      ],
      [
        'B',
        ['2', '3', '4', '8', '10', '15', '16', '17', '22', '24', '25', '26', '27', '29'],
        4,
        2024,
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    expect(officesOf(run, STATE)).toHaveLength(EXECUTIVES.length);
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect(
        [found.office_type_id, found.seats, found.district_key, found.partisan],
        title,
      ).toEqual([type, 1, 'tiger:state:49', true]);
    }
  });

  it('stage 2 holds the 29 senate and 75 house districts and the federal offices', async () => {
    // 36-1-101.5(1): "The Utah State Senate shall consist of 29 members"; 36-1-201.5: "75 members".
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([29, 75, 4, 2]);
    // The labels the groups name: the SLDU code without its leading zeros.
    const labels = units.knownRefs
      .filter((r) => r.office_type_id === 'state-senate')
      .map((r) => String(Number(r.district_key.slice(-3))))
      .sort((a, b) => Number(a) - Number(b));
    expect(labels).toEqual(Array.from({ length: 29 }, (_, i) => String(i + 1)));
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30: the executive officers in 2024 and each four
    // years after (Utah Const. art. VII, sec. 1), so 2028 only.
    for (const [title] of EXECUTIVES) {
      expect(dates(title), title).toEqual(PARTISAN_2028);
    }
  });

  it('the 2028 filing tracks', () => {
    // 1 January 2028 is a Saturday: the first business day is 3 January, the fifth 7 January
    // (20A-9-201.5(1)); 28,000 signatures for a statewide race (20A-9-408(8)(b)(i)).
    expect(tracksOf('Governor of Utah', 'primary', 'republican')).toEqual([
      ['party_primary', '2028-01-03', '2028-01-07', '17:00', '2028-01-03', 28_000],
    ]);
    // The running mate files with a letter from the governor candidate and gathers none.
    expect(tracksOf('Lieutenant Governor of Utah', 'primary', 'republican')).toEqual([
      ['party_primary', '2028-01-03', '2028-01-07', '17:00', null, null],
    ]);
    // June 15, 2028 is a Thursday (20A-9-502(5)(a)); 65 days before 7 November is Sunday 3
    // September, so the write-in deadline is Friday 1 September (20A-9-601(1)(a)).
    expect(tracksOf('Utah State Auditor', 'general', null)).toEqual([
      ['independent', '2028-01-03', '2028-06-15', '17:00', null, 1_000],
      ['write_in', null, '2028-09-01', '17:00', null, null],
    ]);
  });
});
