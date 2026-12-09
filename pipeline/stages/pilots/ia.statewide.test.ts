// Iowa's statewide family (D-950, D-951): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected value
// is written by hand from the fragment, the saved units and the cited sections, never computed by
// the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { iaHolidays } from '@citizenrun/rules/states/ia/holidays';
import { iaStatewidePart } from '@citizenrun/rules/states/ia/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ia', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:IA';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ia_county_general', 'ia_local_odd', 'ia_state_primary'],
  trackSets: ['ia_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'IA',
  holidays: iaHolidays,
  parts: [iaStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ia-statewide-'));
  const templatePath = join(dir, 'ia.yaml');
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

function deadlines(title: string, kind: string, party: string | null) {
  const election = electionsOf(run, office(title).slug).find(
    (e) => e.kind === kind && e.party === party,
  );
  return run.deadlines.tracks
    .filter((t) => t.election_key === election?.source_key)
    .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

const EXECUTIVES = [
  ['Governor of Iowa', 'governor'],
  ['Lieutenant Governor of Iowa', 'statewide-executive-other'],
  ['Iowa Secretary of State', 'secretary-of-state'],
  ['Iowa Auditor of State', 'statewide-executive-other'],
  ['Iowa Treasurer of State', 'state-treasurer'],
  ['Iowa Secretary of Agriculture', 'statewide-executive-other'],
  ['Iowa Attorney General', 'attorney-general'],
] as const;

/** The member-elected trustees of Iowa Code 97A.5(1)(b)(3) and (4). */
const TRUSTEES = [
  'Iowa Peace Officers’ Retirement, Accident, and Disability System Board of Trustees, Active Member Trustee',
  'Iowa Peace Officers’ Retirement, Accident, and Disability System Board of Trustees, Retired Member Trustee',
] as const;

describe('IA statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'IA' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'IA',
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
      [...iaStatewidePart.schedules, ...iaStatewidePart.trackSets].sort(),
    );
  });

  it("the Senate's groups are the odd and the even districts", () => {
    // Iowa Const. art. III, sec. 6 (one half every two years); the Secretary of State, February
    // 25, 2022: "All 25 odd-numbered senate districts will be on the ballot."
    const [senate, house] = fragment.template.legislature;
    expect(senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'odd', 4, 2022],
      ['B', 'even', 4, 2024],
    ]);
    expect(senate?.schedule).toBe('ia_senate');
    expect(house?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'all', 2, 2022],
    ]);
    // Iowa Code 2.10(1): twenty-five thousand dollars a year.
    expect(senate?.pay).toMatchObject({ kind: 'salary', amount_cents: 2_500_000, period: 'year' });
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        type,
        1,
        'tiger:state:19',
      ]);
      expect(found.partisan, title).toBe(true);
    }
    for (const title of TRUSTEES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        'pension-board',
        1,
        'tiger:state:19',
      ]);
      expect(found.partisan, title).toBeNull();
    }
    expect(officesOf(run, STATE).filter((o) => o.office_type_id === 'pension-board')).toHaveLength(
      TRUSTEES.length,
    );
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 50 senators and 100 representatives (the TIGER layers of the 2021 plan), four members of
    // Congress and two senators. The saved refs come from stage 2, which ran before this fragment
    // existed, so they carry no schedule: the chambers' years are the rules part's test's (senate
    // groups alternate) and stage 2's once the state is registered.
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([50, 100, 4, 2]);
    expect(
      units.knownRefs.filter((r) => r.office_type_id === 'state-senate').map((r) => r.district_key),
    ).toContain('tiger:sldu:19001');
    expect(
      units.knownRefs.filter((r) => r.office_type_id === 'state-house').map((r) => r.district_key),
    ).toContain('tiger:sldl:19100');
  });

  it('elections follow the schedules', () => {
    // On December 1, 2026 the state officers' cycle is 2026's, whose winners take office in
    // January: the June 2 primary of each party and the November 3 general (Iowa Code 39.9, 43.7,
    // 39.1).
    const stateYear = [
      '2026-06-02 primary democratic',
      '2026-06-02 primary republican',
      '2026-11-03 general',
    ];
    for (const [title] of EXECUTIVES) {
      if (title === 'Lieutenant Governor of Iowa') {
        continue;
      }
      expect([...dates(title)].sort(), title).toEqual([...stateYear].sort());
    }
    // The Lieutenant Governor: no primary (Iowa Code 43.123), the 2026 general only.
    expect(dates('Lieutenant Governor of Iowa')).toEqual(['2026-11-03 general']);
    // The system runs its members' ballot: no public contest.
    for (const title of TRUSTEES) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('the filing windows open and close at the stated hours', () => {
    // Iowa Code 43.11(2): 99 and 81 days before Tuesday, June 2, 2026: Monday, February 23 and
    // Friday, March 13, 2026, 5:00 p.m., as the 2026 primary candidate's guide prints them.
    expect(deadlines('Governor of Iowa', 'primary', 'republican')).toEqual([
      ['party_primary', '2026-02-23', '2026-03-13', '17:00'],
    ]);
    // Iowa Code 44.4(1) as amended in 2025: from February 23, 2026 to 5:00 p.m. on the primary day,
    // June 2, 2026, as the 2026 general candidate's guide prints it.
    expect(deadlines('Iowa Secretary of State', 'general', null)).toEqual([
      ['independent', '2026-02-23', '2026-06-02', '17:00'],
    ]);
  });
});
