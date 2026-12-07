// Colorado's statewide family (D-950, D-951): its fragment checked alone, validated with the
// family's rules part, and expanded over the saved state unit and stage 2's office refs. Every
// expected value is written by hand from the fragment, the saved units and the cited sections,
// never computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coHolidays } from '@citizenrun/rules/states/co/holidays';
import { coStatewidePart } from '@citizenrun/rules/states/co/statewide';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'co', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:CO';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['co_county_general', 'co_local_odd', 'co_state_primary'],
  trackSets: ['co_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'CO',
  holidays: coHolidays,
  parts: [coStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'co-statewide-'));
  const templatePath = join(dir, 'co.yaml');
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
  ['Governor of Colorado', 'governor'],
  ['Lieutenant Governor of Colorado', 'statewide-executive-other'],
  ['Colorado Secretary of State', 'secretary-of-state'],
  ['Colorado Attorney General', 'attorney-general'],
  ['Colorado State Treasurer', 'state-treasurer'],
] as const;

const TRUSTEES = [
  ['Colorado PERA Board of Trustees, State Division Trustee', 3],
  ['Colorado PERA Board of Trustees, School Division Trustee', 4],
  ['Colorado PERA Board of Trustees, Local Government Division Trustee', 1],
  ['Colorado PERA Board of Trustees, Judicial Division Trustee', 1],
  ['Colorado PERA Board of Trustees, Retiree Trustee', 2],
  ['Colorado PERA Board of Trustees, Denver Public Schools Division Trustee', 1],
] as const;

describe('CO statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'CO' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'CO',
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
      [...new Set([...coStatewidePart.schedules, ...coStatewidePart.trackSets])].sort(),
    );
  });

  it('the statewide entries are the five executive officers and the PERA trustees', () => {
    // Colo. Const. art. IV, sec. 1(1); C.R.S. 24-51-203(1)(b) to (f) and (h).
    expect(
      fragment.template.statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value ?? null,
        entry.schedule,
      ]),
    ).toEqual([
      ['governor', 'governor', 1, 'co_state_executive'],
      ['lieutenant-governor', 'statewide-executive-other', 1, 'co_state_executive'],
      ['secretary-of-state', 'secretary-of-state', 1, 'co_state_executive'],
      ['attorney-general', 'attorney-general', 1, 'co_state_executive'],
      ['state-treasurer', 'state-treasurer', 1, 'co_state_executive'],
      ['pera-trustee-state-division', 'pension-board', 3, 'co_pension_board'],
      ['pera-trustee-school-division', 'pension-board', 4, 'co_pension_board'],
      ['pera-trustee-local-government-division', 'pension-board', 1, 'co_pension_board'],
      ['pera-trustee-judicial-division', 'pension-board', 1, 'co_pension_board'],
      ['pera-trustee-retiree', 'pension-board', 2, 'co_pension_board'],
      ['pera-trustee-denver-public-schools', 'pension-board', 1, 'co_pension_board'],
    ]);
    // The twelve member-elected seats of the sixteen trustees.
    const trustees = fragment.template.statewide.filter((e) => e.office_type === 'pension-board');
    expect(trustees.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(12);
  });

  it('the senate groups name every district once', () => {
    // Colo. Const. art. V, sec. 45: 35 senators; the Secretary of State's 2026 offices up for
    // election list the four-year seats of group A.
    const senate = fragment.template.legislature.find((c) => c.office_type === 'state-senate');
    const groups = senate?.district_groups.map((g) => [g.group, g.districts, g.every, g.first]);
    expect(groups).toEqual([
      [
        'A',
        [
          '1',
          '3',
          '4',
          '7',
          '8',
          '9',
          '11',
          '15',
          '20',
          '22',
          '24',
          '25',
          '27',
          '30',
          '32',
          '34',
          '35',
        ],
        4,
        2026,
      ],
      [
        'B',
        [
          '2',
          '5',
          '6',
          '10',
          '12',
          '13',
          '14',
          '16',
          '17',
          '18',
          '19',
          '21',
          '23',
          '26',
          '28',
          '29',
          '31',
          '33',
        ],
        4,
        2024,
      ],
    ]);
    const all = (senate?.district_groups ?? []).flatMap((g) =>
      Array.isArray(g.districts) ? g.districts : [],
    );
    expect(all.map(Number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 35 }, (_, i) => i + 1),
    );
  });

  it('each saved unit expands to its offices', () => {
    // The five executive officers and the six member-elected PERA trustee entries, each on the
    // state's own district; nothing else of this family's lands on the state unit.
    expect(officesOf(run, STATE)).toHaveLength(11);
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect(
        [found.office_type_id, found.seats, found.district_key, found.partisan],
        title,
      ).toEqual([type, 1, 'tiger:state:08', true]);
    }
    for (const [title, seats] of TRUSTEES) {
      const found = office(title);
      expect(
        [found.office_type_id, found.seats, found.district_key, found.placeholder],
        title,
      ).toEqual(['pension-board', seats, 'tiger:state:08', false]);
    }
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // 35 senators (Colo. Const. art. V, sec. 45) and 65 representatives on the SLDU and SLDL
    // districts, eight members of Congress and two senators. The saved refs come from stage 2.
    const units = await loadPilotUnits(UNITS);
    const of = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type);
    expect([
      of('state-senate').length,
      of('state-house').length,
      of('us-house').length,
      of('us-senate').length,
    ]).toEqual([35, 65, 8, 2]);
    expect(
      of('state-senate')
        .map((r) => r.district_key)
        .sort(),
    ).toEqual(
      Array.from({ length: 35 }, (_, i) => `tiger:sldu:080${String(i + 1).padStart(2, '0')}`),
    );
  });

  it('elections follow the schedules', () => {
    // The window holds 2026 and not 2030. The four-year executive terms began in January 2023
    // (Colo. Const. art. IV, sec. 1(1)), so 2026 elects them: the primary on the last Tuesday in
    // June (30 June 2026, C.R.S. 1-4-101(1)) for each party of the 2026 primary list, and the
    // general on 3 November.
    for (const title of [
      'Governor of Colorado',
      'Colorado Secretary of State',
      'Colorado Attorney General',
      'Colorado State Treasurer',
    ]) {
      expect(dates(title), title).toEqual([
        '2026-06-30 primary democratic',
        '2026-06-30 primary libertarian',
        '2026-06-30 primary republican',
        '2026-06-30 primary unity',
        '2026-11-03 general',
      ]);
    }
    // The Lieutenant Governor is chosen by the governor candidate (1-4-502(3)(a)): the general only.
    expect(dates('Lieutenant Governor of Colorado')).toEqual(['2026-11-03 general']);
    // The PERA board sets its own elections (24-51-203(2)(a)): no contest.
    for (const [title] of TRUSTEES) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('the petition, write-in and unaffiliated deadlines are the 2026 calendar dates', () => {
    // The 2026 calendar: party petitions due 18 March; the write-in affidavit 67 days before the
    // primary (24 April) and 110 days before the general (16 July); unaffiliated petitions by
    // 5 p.m. on the 117th day before the general (9 July).
    expect(deadlines('Governor of Colorado', 'primary', 'republican')).toEqual([
      ['party_primary', '2026-03-18', null],
      ['write_in', '2026-04-24', null],
    ]);
    expect(deadlines('Governor of Colorado', 'general', null)).toEqual([
      ['independent', '2026-07-09', '17:00'],
      ['write_in', '2026-07-16', null],
    ]);
    expect(deadlines('Lieutenant Governor of Colorado', 'general', null)).toEqual([
      ['independent', '2026-07-09', '17:00'],
      ['write_in', '2026-07-16', null],
    ]);
  });
});
