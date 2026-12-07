// Missouri's statewide family (D-950, D-951): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected value
// is written by hand from the fragment, the saved units and the cited sections, never computed by
// the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { moHolidays } from '@citizenrun/rules/states/mo/holidays';
import { moStatewidePart } from '@citizenrun/rules/states/mo/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mo', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mo', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:MO';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['mo_county_general', 'mo_local_odd', 'mo_state_primary'],
  trackSets: ['mo_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'MO',
  holidays: moHolidays,
  parts: [moStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'mo-statewide-'));
  const templatePath = join(dir, 'mo.yaml');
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
  ['Governor of Missouri', 'governor'],
  ['Lieutenant Governor of Missouri', 'statewide-executive-other'],
  ['Missouri Secretary of State', 'secretary-of-state'],
  ['Missouri State Auditor', 'statewide-executive-other'],
  ['Missouri State Treasurer', 'state-treasurer'],
  ['Missouri Attorney General', 'attorney-general'],
] as const;

/** The member-elected trustees: RSMo 104.450, 104.160, 169.020, 50.1030, 56.809 and 57.958. */
const TRUSTEES = [
  ['Missouri State Employees’ Retirement System Board of Trustees, Employee Trustee', 2],
  ['Missouri State Employees’ Retirement System Board of Trustees, Retiree Trustee', 1],
  [
    'MoDOT and Patrol Employees’ Retirement System Board of Trustees, Transportation Employee Trustee',
    1,
  ],
  [
    'MoDOT and Patrol Employees’ Retirement System Board of Trustees, Highway Patrol Employee Trustee',
    1,
  ],
  [
    'MoDOT and Patrol Employees’ Retirement System Board of Trustees, Transportation Retiree Trustee',
    1,
  ],
  [
    'MoDOT and Patrol Employees’ Retirement System Board of Trustees, Highway Patrol Retiree Trustee',
    1,
  ],
  [
    'Public School and Education Employee Retirement Systems of Missouri Board of Trustees, Elected Trustee',
    4,
  ],
  ['Missouri County Employees’ Retirement Fund Board of Directors, Elected Director', 9],
  [
    'Missouri Prosecuting Attorneys and Circuit Attorneys’ Retirement System Board of Trustees, Trustee',
    5,
  ],
  ['Missouri Sheriffs’ Retirement System Board of Directors, Director', 5],
] as const;

describe('MO statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'MO' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MO',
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
      [...moStatewidePart.schedules, ...moStatewidePart.trackSets].sort(),
    );
  });

  it("the Senate's groups are the even and the odd districts", () => {
    // Mo. Const. art. III, sec. 11: the even-numbered districts first in 1946, the odd in 1948;
    // the Secretary of State's 2024 and 2026 filing sheets: "17 State Senators – odd numbered
    // districts" (2024), "17 State Senators – even numbered districts" (2026).
    const [senate, house] = fragment.template.legislature;
    expect(senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'even', 4, 2022],
      ['B', 'odd', 4, 2024],
    ]);
    expect(senate?.schedule).toBe('mo_senate');
    expect(house?.district_groups.map((g) => [g.group, g.districts, g.every, g.first])).toEqual([
      ['A', 'all', 2, 2022],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        type,
        1,
        'tiger:state:29',
      ]);
      expect(found.partisan, title).toBe(true);
    }
    for (const [title, seats] of TRUSTEES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        'pension-board',
        seats,
        'tiger:state:29',
      ]);
      expect(found.partisan, title).toBeNull();
    }
    expect(officesOf(run, STATE).filter((o) => o.office_type_id === 'pension-board')).toHaveLength(
      TRUSTEES.length,
    );
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 34 senators (Mo. Const. art. III, sec. 5), 163 representatives (art. III, sec. 3(a)), eight
    // members of Congress and two senators. The saved refs come from stage 2, which ran before
    // this fragment existed, so they carry no schedule: the chambers' years are the rules part's
    // test's (senate groups alternate) and stage 2's once the state is registered.
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([34, 163, 8, 2]);
    expect(
      units.knownRefs.filter((r) => r.office_type_id === 'state-senate').map((r) => r.district_key),
    ).toContain('tiger:sldu:29034');
  });

  it('elections follow the schedules', () => {
    // The officers elected at the presidential elections: the August 8, 2028 primary of each
    // established party and the November 7, 2028 general (Mo. Const. art. IV, sec. 17; RSMo 115.121).
    const presidential = [
      '2028-08-08 primary republican',
      '2028-08-08 primary democratic',
      '2028-08-08 primary libertarian',
      '2028-11-07 general',
    ];
    for (const [title] of EXECUTIVES) {
      if (title === 'Missouri State Auditor') {
        continue;
      }
      expect([...dates(title)].sort(), title).toEqual([...presidential].sort());
    }
    // The State Auditor: 2026, the August 4 primary and the November 3 general.
    expect([...dates('Missouri State Auditor')].sort()).toEqual(
      [
        '2026-08-04 primary republican',
        '2026-08-04 primary democratic',
        '2026-08-04 primary libertarian',
        '2026-11-03 general',
      ].sort(),
    );
    // Each board runs its trustees' election: no public contest.
    for (const [title] of TRUSTEES) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('the filing window opens and closes at the stated hours', () => {
    // RSMo 115.349: 2028 is a leap year, so the last Tuesday in February is February 29; the last
    // Tuesday in March is March 28. The closing hour is 5:00 p.m.
    expect(deadlines('Governor of Missouri', 'primary', 'republican')).toEqual([
      ['party_primary', '2028-02-29', '2028-03-28', '17:00'],
    ]);
    // 2026: the independent petition from November 6, 2024 to 5:00 p.m. on July 27, 2026; the
    // write-in declaration by 5:00 p.m. on October 23, 2026.
    expect(deadlines('Missouri State Auditor', 'general', null)).toEqual([
      ['independent', '2024-11-06', '2026-07-27', '17:00'],
      ['write_in', null, '2026-10-23', '17:00'],
    ]);
  });
});
