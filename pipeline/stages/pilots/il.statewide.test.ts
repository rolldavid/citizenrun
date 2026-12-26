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
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type {
  ChamberEntry,
  OfficeEntry,
  PowerEntry,
  StateTemplate,
} from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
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
const FOLDER = join(repoRoot(), 'data', 'templates', 'il');

/** The fields this family filled where the single file left them empty. */
const COMPLETED = ['pay', 'eligibility', 'job_restrictions', 'roster_url', 'term_years'] as const;

/** The fields the statute pass writes (D-942), checked by its own block below. */
const STATUTE_PASS = ['powers', 'term_start'] as const;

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
  // The statute pass's fields as the single file had them, and absent where it had none.
  const pass: readonly string[] = STATUTE_PASS;
  for (const field of pass) {
    if (field in before) {
      out[field] = before[field];
    }
  }
  return Object.fromEntries(
    Object.entries(out).filter(([key]) => key in before || !pass.includes(key)),
  );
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
      'trs-teacher-trustees.pay',
      'trs-teacher-trustees.term_years',
      'trs-annuitant-trustees.pay',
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
        0,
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
        0,
      ],
      ["Teachers' Retirement System Board of Trustees, teacher trustees", 'pension-board', 5, 4, 0],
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
        ['2030-03-19', 'primary', 'democratic'],
        ['2030-03-19', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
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

// The statute pass (D-941, D-942) on the merged folder data/templates/il, expanded with the
// registered module over this family's saved state unit. Every expected value is written by hand
// from the fragment's entries and the sections they quote.
describe('Illinois statute pass, statewide', () => {
  const ILCS = 'https://ilga.gov/Documents/legislation/ilcs/documents/';
  const CON4 = 'https://ilga.gov/commission/lrb/con4.htm';
  const CON5 = 'https://ilga.gov/commission/lrb/con5.htm';
  const ISBI = `${ILCS}004000050K22A-109.htm`;

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ilRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function slugOf(title: string): string {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return office.slug;
  }

  function powerRows(title: string): (readonly [string, number, string | null, string | null])[] {
    const slug = slugOf(title);
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const);
  }

  /** An entry's powers as rows, in the expansion's order (by power id). */
  const asRows = (powers: readonly PowerEntry[]) =>
    powers
      .map((p) => [p.power, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(FOLDER);
    expect(text).toContain('Ill. Const. art. V, sec. 18');
  });

  it('statute powers carry their quotes', () => {
    // Ill. Const. art. IV, sec. 9(b) (the veto), 220 ILCS 5/2-101 (the Commerce Commission),
    // 10 ILCS 5/1A-3 (the State Board of Elections), 105 ILCS 5/1A-1 (the State Board of
    // Education) and 40 ILCS 5/22A-109 (the State Board of Investment).
    expect(powerRows('Governor of Illinois').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['election-administration', 1, `${ILCS}001000050K1A-3.htm`],
      ['pension-investment', 1, ISBI],
      ['state-education-policy', 1, `${ILCS}010500050K1A-1.htm`],
      ['state-legislation', 2, CON4],
      ['utility-rates', 1, `${ILCS}022000050K2-101.htm`],
    ]);
    // 15 ILCS 205/6.3(b) (the Worker Protection Unit) and 15 ILCS 205/4.
    expect(powerRows('Attorney General of Illinois').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['charging-decisions', 2, `${ILCS}001502050K4.htm`],
      ['election-rules-enforcement', 2, `${ILCS}001502050K4.htm`],
      ['labor-law-enforcement', 2, `${ILCS}001502050K6.3.htm`],
    ]);
    // The State Board of Elections, not the Secretary of State, runs Illinois elections; the
    // Secretary shares automatic voter registration with it (10 ILCS 5/1A-16.1(a)).
    expect(powerRows('Illinois Secretary of State').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['election-administration', 2, `${ILCS}001000050K1A-16.1.htm`],
    ]);
    // Ill. Const. art. V, sec. 18, and the Treasurer's and the Comptroller's seats on the State
    // Board of Investment.
    expect(powerRows('Illinois Treasurer').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['pension-investment', 2, ISBI],
      ['public-fund-investment', 3, CON5],
    ]);
    expect(powerRows('Illinois Comptroller').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['pension-investment', 2, ISBI],
    ]);
    // The rows come by power id; each carries its entry's quote and source.
    for (const [title, key] of [
      ['Governor of Illinois', 'governor'],
      ['Attorney General of Illinois', 'attorney-general'],
      ['Illinois Secretary of State', 'secretary-of-state'],
      ['Illinois Treasurer', 'treasurer'],
      ['Illinois Comptroller', 'comptroller'],
    ] as const) {
      expect(powerRows(title), key).toEqual(asRows(entry(key).powers));
    }
    expect(
      powerRows('Illinois Treasurer').find((r) => r[0] === 'public-fund-investment')?.[3],
    ).toBe(
      'The Treasurer, in accordance with law, shall be responsible for the safekeeping and investment of monies and securities deposited with him, and for their disbursement upon order of the Comptroller.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // SURS directly invests its reserves (40 ILCS 5/15-167), replacing the unquoted national
    // default with a quoted statutory power; SERS invests through ISBI and keeps the default.
    // The Lieutenant Governor's duties (art. V, sec. 14) name no power id, and
    // statewide-executive-other has no default, so that office has no rows.
    const surs = slugOf(
      'State Universities Retirement System Board of Trustees, participant trustees',
    );
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === surs)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url, p.confidence]),
    ).toEqual([
      [
        'pension-investment',
        3,
        'To invest the funds of the system, subject to the requirements and restrictions set forth in Sections 1A-108.5, 1-109, 1-109.1, 1-109.2, 1-110, 1-111, 1-114, 1-115, and 15-158.2(d) of this Code',
        'https://ilga.gov/Documents/legislation/ilcs/documents/004000050K15-167.htm',
        'low',
      ],
    ]);
    const sers = slugOf(
      "State Employees' Retirement System Board of Trustees, participant trustees",
    );
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === sers)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url, p.confidence]),
    ).toEqual([
      [
        'pension-investment',
        3,
        "To establish rules and regulations and formulate policy for proper operation of the system and the transaction of its business; to prescribe rules for the determination of the value of maintenance, board, lodging, laundry, and other allowances to employees in lieu of money; to maintain a separate account on each member's contribution, and submit a statement of account to each member annually.",
        'https://ilga.gov/Documents/legislation/ilcs/documents/004000050K14-135.03.htm',
        'low',
      ],
    ]);
    expect(entry('lieutenant-governor').powers).toEqual([
      {
        power: 'state-legislation',
        relevance: 1,
        citation: 'Ill. Const. art. V, § 14',
        source_url: 'https://ilga.gov/commission/lrb/con5.htm',
        quote:
          'The Lieutenant Governor shall perform the duties and exercise the powers in the Executive Branch that may be delegated to him by the Governor and that may be prescribed by law.',
      },
    ]);
    expect(powerRows('Lieutenant Governor of Illinois')).toEqual([
      [
        'state-legislation',
        1,
        'https://ilga.gov/commission/lrb/con5.htm',
        'The Lieutenant Governor shall perform the duties and exercise the powers in the Executive Branch that may be delegated to him by the Governor and that may be prescribed by law.',
      ],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Ill. Const. art. IV, sec. 2(c) (citizenship, age 21, two years in the district), art. XIII,
    // sec. 1 (the felony bar) and art. IV, sec. 2(e) (no other public pay while attending).
    for (const type of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
          e.kind,
          e.value,
        ]),
        type,
      ).toEqual([
        ['min_age', '21'],
        [
          'residency',
          'resident of the district for the two years preceding election or appointment',
        ],
        [
          'outside_employment_ban',
          'no pay as a public officer or employee of another government for time attending the General Assembly',
        ],
        ['other', 'United States citizen'],
        [
          'other',
          'not convicted of a felony, bribery, perjury or other infamous crime, unless eligibility is restored by law',
        ],
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Ill. Const. art. V, sec. 2: the second Monday of January after the election. The 2026
    // winners take office on 11 January 2027.
    for (const key of [
      'governor',
      'lieutenant-governor',
      'attorney-general',
      'secretary-of-state',
      'comptroller',
      'treasurer',
    ]) {
      const rule = entry(key).term_start;
      expect(rule?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'mon' },
        year_offset: 1,
      });
      expect(rule?.citation, key).toBe('Ill. Const. art. V, sec. 2');
      expect(rule === null ? null : termStartDate(rule.value, 2026), key).toBe('2027-01-11');
    }
    // The Pension Code's trustee terms: July 15 after a May election (TRS, SURS, SERS), January 1
    // of the next year (IMRF) and the February 1 after a January election (GARS). The two
    // investment funds' sections state no term, so they have none.
    const starts = Object.fromEntries(
      merged.template.template.statewide
        .filter((e) => e.office_type === 'pension-board')
        .map((e) => [
          e.key,
          e.term_start === null ? null : termStartDate(e.term_start.value, 2027),
        ]),
    );
    expect(starts).toEqual({
      'trs-teacher-trustees': '2027-07-15',
      'trs-annuitant-trustees': '2027-07-15',
      'surs-participant-trustees': '2027-07-15',
      'surs-annuitant-trustees': '2027-07-15',
      'sers-participant-trustees': '2027-07-15',
      'sers-annuitant-trustees': '2027-07-15',
      'imrf-employee-trustees': '2028-01-01',
      'imrf-annuitant-trustee': '2028-01-01',
      'gars-annuitant-trustee': '2027-02-01',
      'ipopif-participant-trustees': null,
      'ipopif-beneficiary-trustees': null,
      'ifpif-participant-trustees': null,
      'ifpif-beneficiary-trustee': null,
    });
    // Ill. Const. art. IV, sec. 5(a): the General Assembly convenes on the second Wednesday of January.
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'wed' },
        year_offset: 1,
      });
      expect(
        chamber.term_start ? termStartDate(chamber.term_start.value, 2026) : null,
        chamber.office_type,
      ).toBe('2027-01-13');
    }
  });
});
