// Nebraska's statewide family (D-950, D-951): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected value
// is written by hand from the fragment, the saved units and the cited sections, never computed by
// the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { neHolidays } from '@citizenrun/rules/states/ne/holidays';
import { neStatewidePart } from '@citizenrun/rules/states/ne/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ne', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ne', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:NE';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ne_county_general', 'ne_local_odd', 'ne_state_primary'],
  trackSets: ['ne_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'NE',
  holidays: neHolidays,
  parts: [neStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ne-statewide-'));
  const templatePath = join(dir, 'ne.yaml');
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

const EXECUTIVES = [
  ['Governor of Nebraska', 'governor'],
  ['Lieutenant Governor of Nebraska', 'statewide-executive-other'],
  ['Nebraska Secretary of State', 'secretary-of-state'],
  ['Nebraska Attorney General', 'attorney-general'],
  ['Nebraska State Treasurer', 'state-treasurer'],
  ['Nebraska Auditor of Public Accounts', 'statewide-executive-other'],
] as const;

const commissioner = (n: number) => `Public Service Commissioner, District ${String(n)}`;

/** The 2026 statewide primary of each recognized party (32-401; the 2026 list) and the general. */
const PARTISAN_2026 = [
  '2026-05-12 primary democratic',
  '2026-05-12 primary legal_marijuana_now',
  '2026-05-12 primary libertarian',
  '2026-05-12 primary republican',
  '2026-11-03 general',
];

describe('NE statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'NE' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'NE',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
    ]);
  });

  it("every id of the part is named by the fragment, and every id it names is the part's", async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml');
    const text = JSON.stringify(own);
    const named = new Set(
      [...text.matchAll(/"(?:schedule|track_set)":"([a-z0-9_]+)"/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...neStatewidePart.schedules, ...neStatewidePart.trackSets].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        type,
        1,
        'tiger:state:31',
      ]);
    }
    // The commission's districts have no loaded layer: each is a fallback on the state.
    for (const n of [1, 2, 3, 4, 5]) {
      const found = office(commissioner(n));
      expect([found.office_type_id, found.seats, found.district_key]).toEqual([
        'utility-commission',
        1,
        `parent_fallback:${STATE}:public-service-commission-district-${String(n)}`,
      ]);
    }
    expect(office('Governor of Nebraska').partisan).toBe(true);
  });

  it('stage 2 holds one chamber of 49 members and the federal offices', async () => {
    // Neb. Const. art. III, sec. 1: "a Legislature consisting of one chamber"; 32-508: "forty-nine
    // legislative districts". The saved refs come from stage 2, before the template was written.
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([49, 0, 3, 2]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-27 to 2029-11-30. The executive officers in 1994 and each four
    // years (32-506, 32-507); the Lieutenant Governor at the general only (32-619.01).
    for (const [title] of EXECUTIVES) {
      expect(dates(title), title).toEqual(
        title === 'Lieutenant Governor of Nebraska' ? ['2026-11-03 general'] : PARTISAN_2026,
      );
    }
    // 32-509(2): district two in 1996 and each six years; four and five in 1992 (the next in the
    // window is the following cycle's); one and three in 1994 (none in the window).
    expect(dates(commissioner(2))).toEqual(PARTISAN_2026);
    for (const n of [4, 5]) {
      const years = dates(commissioner(n)).map((d) => d.slice(0, 4));
      expect(years).toHaveLength(5);
      expect(new Set(years)).toEqual(new Set(['2028']));
    }
    expect(dates(commissioner(1))).toEqual([]);
    expect(dates(commissioner(3))).toEqual([]);
  });

  it('incumbents and others have separate deadlines', () => {
    const governor = office('Governor of Nebraska');
    const primary = electionsOf(run, governor.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    const tracks = run.deadlines.tracks
      .filter((t) => t.election_key === primary?.source_key)
      .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    // The 2026 calendar: filing from 5 January; incumbents by 17 February, others by 2 March, at 5 PM.
    expect(tracks).toEqual([
      ['incumbent', '2026-01-05', '2026-02-17', '17:00'],
      ['party_primary', '2026-01-05', '2026-03-02', '17:00'],
      ['write_in', '2026-01-05', '2026-05-01', '17:00'],
    ]);
  });

  it('the running mate files nothing', () => {
    const lieutenant = office('Lieutenant Governor of Nebraska');
    const keys = new Set(electionsOf(run, lieutenant.slug).map((e) => e.source_key));
    expect(run.deadlines.tracks.filter((t) => keys.has(t.election_key))).toEqual([]);
  });
});
