// New Mexico's statewide family (D-950): its fragment checked alone, validated with the family's
// rules part, and expanded over the saved state unit and stage 2's office refs. Every expected
// value is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nmHolidays } from '@citizenrun/rules/states/nm/holidays';
import { nmStatewidePart } from '@citizenrun/rules/states/nm/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nm', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nm', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:NM';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types and party committee) that this family's part does not export, answered with no
 * contest and no track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['nm_county_general', 'nm_local_odd', 'nm_state_primary'],
  trackSets: ['nm_nonpartisan', 'nm_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'NM',
  holidays: nmHolidays,
  parts: [nmStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'nm-statewide-'));
  const templatePath = join(dir, 'nm.yaml');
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
    .map((t) => [t.track, t.closes_on, t.closes_time])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

const EXECUTIVES = [
  ['Governor of New Mexico', 'governor', 16_971_400],
  ['Lieutenant Governor of New Mexico', 'statewide-executive-other', 14_471_400],
  ['New Mexico Secretary of State', 'secretary-of-state', 14_471_400],
  ['New Mexico Attorney General', 'attorney-general', 15_471_400],
  ['New Mexico State Auditor', 'statewide-executive-other', 14_471_400],
  ['New Mexico State Treasurer', 'state-treasurer', 14_471_400],
  ['New Mexico Commissioner of Public Lands', 'oil-gas-land-commission', 14_971_400],
] as const;

const TRUSTEES = [
  ['New Mexico PERA Retirement Board, State Coverage Plan Member', 4],
  ['New Mexico PERA Retirement Board, Municipal Coverage Plan Member', 4],
  ['New Mexico PERA Retirement Board, Retired Member', 2],
] as const;

describe('NM statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'NM' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'NM',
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
      [...new Set([...nmStatewidePart.schedules, ...nmStatewidePart.trackSets])].sort(),
    );
  });

  it('the statewide entries are the seven executive officers and the PERA elected members', () => {
    // N.M. Const. art. V, sec. 1; NMSA 1978, § 10-11-130(B)(3) to (5). The Public Regulation
    // Commission is appointed from 2023 (art. XI, sec. 1(B)) and has no entry.
    expect(
      fragment.template.statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value ?? null,
        entry.schedule,
        entry.wikidata_position,
      ]),
    ).toEqual([
      ['governor', 'governor', 1, 'nm_state_executive', null],
      ['lieutenant-governor', 'statewide-executive-other', 1, 'nm_state_executive', null],
      ['secretary-of-state', 'secretary-of-state', 1, 'nm_state_executive', null],
      ['attorney-general', 'attorney-general', 1, 'nm_state_executive', null],
      ['state-auditor', 'statewide-executive-other', 1, 'nm_state_executive', 'Q17090708'],
      ['state-treasurer', 'state-treasurer', 1, 'nm_state_executive', 'Q17090715'],
      [
        'commissioner-of-public-lands',
        'oil-gas-land-commission',
        1,
        'nm_state_executive',
        'Q17090701',
      ],
      ['pera-board-state-coverage-plan-members', 'pension-board', 4, 'nm_pension_board', null],
      ['pera-board-municipal-coverage-plan-members', 'pension-board', 4, 'nm_pension_board', null],
      ['pera-board-retired-members', 'pension-board', 2, 'nm_pension_board', null],
    ]);
    expect(fragment.template.statewide.some((e) => e.office_type === 'utility-commission')).toBe(
      false,
    );
  });

  it("the legislature's pay is not a stated amount", () => {
    // N.M. Const. art. IV, sec. 10 as amended in 2026: compensation "as provided by law" equal to
    // the state's median household income, from the fifty-ninth legislature; no amount is stated,
    // and a per diem is not pay.
    expect(fragment.template.legislature.map((chamber) => chamber.pay)).toEqual([null, null]);
  });

  it('the legislature elects the senate every four years and the house every two', () => {
    expect(
      fragment.template.legislature.map((chamber) => [
        chamber.office_type,
        chamber.district_groups,
        chamber.term_years?.value ?? null,
        chamber.seats_per_district,
      ]),
    ).toEqual([
      ['state-senate', [{ group: 'A', districts: 'all', every: 4, first: 2024 }], 4, null],
      ['state-house', [{ group: 'A', districts: 'all', every: 2, first: 2026 }], 2, null],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The seven executive offices and the three PERA entries, each on the state's own district.
    expect(officesOf(run, STATE)).toHaveLength(10);
    for (const [title, type, pay] of EXECUTIVES) {
      const found = office(title);
      expect(
        [
          found.office_type_id,
          found.seats,
          found.district_key,
          found.partisan,
          found.pay_annual_cents,
        ],
        title,
      ).toEqual([type, 1, 'tiger:state:35', true, pay]);
    }
    for (const [title, seats] of TRUSTEES) {
      const found = office(title);
      expect(
        [found.office_type_id, found.seats, found.district_key, found.placeholder],
        title,
      ).toEqual(['pension-board', seats, 'tiger:state:35', false]);
    }
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 42 senators and 70 representatives from single-member districts (N.M. Const. art. IV,
    // sec. 3(B), (C)), three members of Congress and two senators. The saved refs come from stage 2.
    const units = await loadPilotUnits(UNITS);
    const of = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type);
    expect([
      of('state-senate').length,
      of('state-house').length,
      of('us-house').length,
      of('us-senate').length,
    ]).toEqual([42, 70, 3, 2]);
    expect(
      of('state-senate')
        .map((r) => r.district_key)
        .sort(),
    ).toEqual(
      Array.from({ length: 42 }, (_, i) => `tiger:sldu:350${String(i + 1).padStart(2, '0')}`),
    );
  });

  it('elections follow the schedules', () => {
    // The window holds 2026 and not 2030. The executive offices are elected in 2026 (the 2026
    // proclamation): the primary on the first Tuesday after the first Monday in June (2 June 2026,
    // NMSA 1978, § 1-8-11) for the Democratic and Republican parties, and the general on 3
    // November (N.M. Const. art. XX, sec. 6).
    for (const [title] of EXECUTIVES) {
      expect(dates(title), title).toEqual([
        '2026-06-02 primary democratic',
        '2026-06-02 primary republican',
        '2026-11-03 general',
      ]);
    }
    // The retirement board's rules conduct its elections (10-11-130(C)): no contest.
    for (const [title] of TRUSTEES) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('the filing days are the 2026 calendar dates', () => {
    // The 2026 proclamation: statewide declarations on Tuesday 3 February, write-ins on Tuesday 17
    // March; the candidate guide: independents and general write-ins on Thursday 25 June; each
    // between 9:00 a.m. and 5:00 p.m.
    expect(deadlines('Governor of New Mexico', 'primary', 'republican')).toEqual([
      ['party_primary', '2026-02-03', '17:00'],
      ['write_in', '2026-03-17', '17:00'],
    ]);
    expect(deadlines('New Mexico State Auditor', 'general', null)).toEqual([
      ['independent', '2026-06-25', '17:00'],
      ['write_in', '2026-06-25', '17:00'],
    ]);
  });
});
