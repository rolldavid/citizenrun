// Illinois's statewide family (executive offices, statewide pension trustees, the General Assembly
// and the federal block) checked as its own fragment, before the state's folder has state.yaml.
// Every expected value below is written by hand from data/templates/il/statewide.yaml, the single
// file data/templates/il.yaml it was moved out of, and Illinois's rules module.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ilRules } from '@citizenrun/rules/states/il';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { ChamberEntry, OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'il', 'statewide.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'il',
  'single-file',
  'zz-il.yaml',
);
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'il', 'statewide');
const STATE = 'state:IL';

/** The fields this family filled where the single file left them empty. */
const COMPLETED = ['pay', 'eligibility', 'job_restrictions', 'roster_url', 'term_years'] as const;

/** The statewide entries the family added. */
const ADDED_KEYS = [
  'surs-participant-trustees',
  'surs-annuitant-trustees',
  'sers-participant-trustees',
  'sers-annuitant-trustees',
  'imrf-employee-trustees',
  'imrf-annuitant-trustee',
  'gars-annuitant-trustee',
  'ipopif-participant-trustees',
  'ipopif-beneficiary-trustees',
  'ifpif-participant-trustees',
  'ifpif-beneficiary-trustee',
];

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), declared with no contest and no track so the stubbed template validates; this family
 * asserts on none of their offices.
 */
const STUB_PART: StateRulesPart = {
  family: 'stub',
  schedules: ['il_state_primary'],
  trackSets: ['il_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
const rules: StateRules = composeStateRules({
  state: 'IL',
  holidays: (year) => ilRules.holidays(year),
  base: ilRules,
  parts: [STUB_PART],
});

let fragmentText: string;
let fragment: Partial<StateTemplate> & { statewide: OfficeEntry[]; legislature: ChamberEntry[] };
let single: StateTemplate;
let units: PilotUnits;
let run: PilotRun;
let tempDir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = parseYaml(fragmentText, 'statewide.yaml') as typeof fragment;
  single = asWritten(
    StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'il.yaml')),
  );
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tempDir = await mkdtemp(join(tmpdir(), 'il-statewide-'));
  const templatePath = join(tempDir, 'il.yaml');
  await writeFile(templatePath, whole.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

function isEmpty(value: unknown): boolean {
  return value === null || (Array.isArray(value) && value.length === 0);
}

/** The entry with the completed fields as the single file had them (a list keeps its old prefix). */
function asMoved(
  entry: Readonly<Record<string, unknown>> | undefined,
  before: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...entry };
  for (const field of COMPLETED) {
    if (!(field in before)) {
      continue;
    }
    const was = before[field];
    const now = out[field];
    if (isEmpty(was)) {
      out[field] = was;
    } else if (Array.isArray(was) && Array.isArray(now)) {
      out[field] = now.slice(0, was.length);
    }
  }
  return out;
}

describe('Illinois statewide family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(fragmentText, 'statewide', { officeTypeIds }, { state: 'IL' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the moved entries are unchanged', () => {
    expect(fragment.calendar_pages).toEqual(single.calendar_pages);
    expect(fragment.parties_with_primaries).toEqual(single.parties_with_primaries);
    expect(fragment.federal).toEqual(single.federal);
    expect(fragment.eligibility_common).toEqual(single.eligibility_common);

    // Every statewide entry of the single file, in its order, then the family's additions.
    expect(fragment.statewide.map((e) => e.key)).toEqual([
      ...single.statewide.map((e) => e.key),
      ...ADDED_KEYS,
    ]);
    single.statewide.forEach((before, i) => {
      expect(asMoved(fragment.statewide[i], before), before.key).toEqual(before);
    });
    expect(fragment.legislature.map((c) => c.office_type)).toEqual(
      single.legislature.map((c) => c.office_type),
    );
    single.legislature.forEach((before, i) => {
      expect(asMoved(fragment.legislature[i], before), before.office_type).toEqual(before);
    });
  });

  it('only empty fields were completed', () => {
    // The six executive offices gained pay and eligibility; the comptroller and the treasurer
    // their roster pages; the teachers' trustees their 4-year terms (40 ILCS 5/16-165).
    const filled = single.statewide.flatMap((before, i) => {
      const after = fragment.statewide[i] as unknown as Record<string, unknown>;
      return COMPLETED.filter(
        (field) => !isEmpty(after[field]) && isEmpty((before as Record<string, unknown>)[field]),
      ).map((field) => `${before.key}.${field}`);
    });
    expect(filled).toEqual([
      'governor.pay',
      'governor.eligibility',
      'lieutenant-governor.pay',
      'lieutenant-governor.eligibility',
      'attorney-general.pay',
      'attorney-general.eligibility',
      'secretary-of-state.pay',
      'secretary-of-state.eligibility',
      'comptroller.pay',
      'comptroller.eligibility',
      'comptroller.roster_url',
      'treasurer.pay',
      'treasurer.eligibility',
      'treasurer.roster_url',
      'trs-teacher-trustees.term_years',
      'trs-annuitant-trustees.term_years',
    ]);
    // Each chamber kept its three art. IV, sec. 2(c) items and gained art. XIII, sec. 1's bar,
    // the art. IV, sec. 2(e) restriction and the fiscal year 2027 base salary.
    for (const chamber of fragment.legislature) {
      expect(chamber.eligibility.map((e) => e.citation)).toEqual([
        'Ill. Const. art. IV, sec. 2(c)',
        'Ill. Const. art. IV, sec. 2(c)',
        'Ill. Const. art. IV, sec. 2(c)',
        'Ill. Const. art. XIII, sec. 1',
      ]);
      expect(chamber.job_restrictions.map((e) => [e.kind, e.citation])).toEqual([
        ['outside_employment_ban', 'Ill. Const. art. IV, sec. 2(e)'],
      ]);
      expect(chamber.pay).toMatchObject({ kind: 'salary', amount_cents: 10_145_000 });
    }
  });

  it('each saved unit expands to its offices', () => {
    // The state unit: six executive offices with the fiscal year 2027 salaries (P.A. 104-464,
    // art. 29, sec. 25) and the statewide pension systems' member-elected seats.
    const rows = officesOf(run, STATE)
      .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.pay_annual_cents] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    expect(rows).toEqual([
      ['Attorney General of Illinois', 'attorney-general', 1, 4, 21_880_000],
      [
        'General Assembly Retirement System Board of Trustees, annuitant trustee',
        'pension-board',
        1,
        4,
        null,
      ],
      ['Governor of Illinois', 'governor', 1, 4, 24_560_000],
      ['Illinois Comptroller', 'statewide-executive-other', 1, 4, 19_210_000],
      [
        "Illinois Firefighters' Pension Investment Fund Board of Trustees, beneficiary trustee",
        'pension-board',
        1,
        null,
        0,
      ],
      [
        "Illinois Firefighters' Pension Investment Fund Board of Trustees, participant trustees",
        'pension-board',
        3,
        null,
        0,
      ],
      [
        'Illinois Municipal Retirement Fund Board of Trustees, annuitant trustee',
        'pension-board',
        1,
        5,
        0,
      ],
      [
        'Illinois Municipal Retirement Fund Board of Trustees, employee trustees',
        'pension-board',
        3,
        5,
        0,
      ],
      [
        "Illinois Police Officers' Pension Investment Fund Board of Trustees, beneficiary trustees",
        'pension-board',
        2,
        null,
        0,
      ],
      [
        "Illinois Police Officers' Pension Investment Fund Board of Trustees, participant trustees",
        'pension-board',
        3,
        null,
        0,
      ],
      ['Illinois Secretary of State', 'secretary-of-state', 1, 4, 21_880_000],
      ['Illinois Treasurer', 'state-treasurer', 1, 4, 19_210_000],
      ['Lieutenant Governor of Illinois', 'statewide-executive-other', 1, 4, 19_210_000],
      [
        "State Employees' Retirement System Board of Trustees, annuitant trustees",
        'pension-board',
        2,
        5,
        0,
      ],
      [
        "State Employees' Retirement System Board of Trustees, participant trustees",
        'pension-board',
        4,
        5,
        0,
      ],
      [
        'State Universities Retirement System Board of Trustees, annuitant trustees',
        'pension-board',
        2,
        6,
        0,
      ],
      [
        'State Universities Retirement System Board of Trustees, participant trustees',
        'pension-board',
        4,
        6,
        0,
      ],
      [
        "Teachers' Retirement System Board of Trustees, annuitant trustees",
        'pension-board',
        2,
        4,
        null,
      ],
      [
        "Teachers' Retirement System Board of Trustees, teacher trustees",
        'pension-board',
        5,
        4,
        null,
      ],
    ]);
  });

  it('the executive offices are elected in 2026 and the trustees have no contest', () => {
    // Ill. Const. art. V, sec. 2: elected in 1978 and every four years: 2026 is in the window
    // (400 days back from 2026-11-16), 2030 is not (1,095 days ahead ends 2029-11-15). The general
    // primary is the third Tuesday in March (10 ILCS 5/2A-1.1), both established parties.
    const executive = officesOf(run, STATE).filter((o) => o.office_type_id !== 'pension-board');
    expect(executive).toHaveLength(6);
    for (const office of executive) {
      expect(electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
        ['2026-03-17', 'primary', 'democratic'],
        ['2026-03-17', 'primary', 'republican'],
        ['2026-11-03', 'general', null],
      ]);
    }
    const trustees = officesOf(run, STATE).filter((o) => o.office_type_id === 'pension-board');
    expect(trustees).toHaveLength(13);
    for (const office of trustees) {
      expect(electionsOf(run, office.slug)).toEqual([]);
    }
  });

  it('every legislative district of the capture is in one chamber group', () => {
    // The family's share of the full-state check: the Senate's three groups (10 ILCS 5/29C-5)
    // hold districts 1 to 59 once each, and the House entry covers all 118 districts.
    const numbers = (type: string) =>
      [
        ...new Set(
          units.knownRefs
            .filter((ref) => ref.office_type_id === type)
            .map((ref) => Number(ref.district_key.slice(-3))),
        ),
      ].sort((a, b) => a - b);
    const senate = numbers('state-senate');
    const house = numbers('state-house');
    expect(senate).toEqual(Array.from({ length: 59 }, (_, i) => i + 1));
    expect(house).toEqual(Array.from({ length: 118 }, (_, i) => i + 1));
    const [senateEntry, houseEntry] = fragment.legislature;
    const grouped = (senateEntry?.district_groups ?? []).flatMap((g) =>
      Array.isArray(g.districts) ? g.districts.map(Number) : [],
    );
    expect([...grouped].sort((a, b) => a - b)).toEqual(senate);
    expect(houseEntry?.district_groups.map((g) => g.districts)).toEqual(['all']);
  });
});
