// Ohio's statewide family (D-950, D-951): its fragment checked alone, the entries it moved from
// the single file compared with that file, and the fragment expanded over the saved state unit and
// stage 2's office refs with the registered module. Every expected value below is written by hand
// from the fragment, the saved units and the cited sections, never computed by the code under test.
// The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ohRules } from '@citizenrun/rules/states/oh';
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, PowerEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import {
  OHIO_EXECUTIVE_STATUTE,
  OHIO_LEGISLATURE_STATUTE,
  OHIO_LSC_GUIDEBOOK,
} from '../../pay/ohio-statutory.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { statewideOffices } from '../expand/statewide.ts';
import { GROUNDED, UNGROUNDED, district, knownInput } from '../s02-known.fixtures.ts';
import { buildKnownBodies } from '../s02-known.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'oh',
  'single-file',
  'zz-oh.yaml',
);
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'oh', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'oh', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:OH';
const STATE_DISTRICT = 'tiger:state:39';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type and the party committee) that the module does not export, answered with no contest and no
 * track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['oh_local_odd', 'oh_state_primary'],
  trackSets: ['oh_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'OH',
  holidays: (year) => ohBaseRules.holidays(year),
  parts: [stubSections],
  base: ohBaseRules,
});

/** The member-elected trustee seats this fragment added, in order, with their seat counts. */
const PENSION_SEATS: readonly (readonly [string, string, number])[] = [
  [
    'opers-employee-members',
    'Public Employees Retirement Board, employee members elected by the employee members of the system',
    5,
  ],
  [
    'opers-retirant-members',
    'Public Employees Retirement Board, retirant members elected by the former members of the system',
    2,
  ],
  [
    'strs-contributing-members',
    'State Teachers Retirement Board, contributing members elected by the members of the system',
    2,
  ],
  [
    'strs-retired-teacher-member',
    'State Teachers Retirement Board, retired teacher member elected at the election for contributing members',
    1,
  ],
  [
    'sers-employee-members',
    'School Employees Retirement Board, employee members elected by the members of the system',
    4,
  ],
  [
    'sers-retirant-members',
    'School Employees Retirement Board, retirant members elected by the former members of the system',
    2,
  ],
  [
    'opf-police-members',
    'Ohio Police and Fire Pension Fund Board of Trustees, police officer members elected by police officers',
    2,
  ],
  [
    'opf-firefighter-members',
    'Ohio Police and Fire Pension Fund Board of Trustees, firefighter members elected by firefighters',
    2,
  ],
  [
    'opf-police-retirant-member',
    'Ohio Police and Fire Pension Fund Board of Trustees, police retirant member elected by the police retirants',
    1,
  ],
  [
    'opf-firefighter-retirant-member',
    'Ohio Police and Fire Pension Fund Board of Trustees, firefighter retirant member elected by the firefighter retirants',
    1,
  ],
  [
    'hprs-employee-members',
    'State Highway Patrol Retirement Board, employee-members elected by the contributing members',
    5,
  ],
  [
    'hprs-retirant-members',
    'State Highway Patrol Retirement Board, retirant members elected by the service and disability retirants',
    2,
  ],
];

let fragment: FragmentTemplate;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'oh-statewide-'));
  const templatePath = join(dir, 'oh.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units,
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

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

describe('OH statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'OH' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the module', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'OH',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.stubbed).not.toContain('eligibility_common');
  });

  it('the moved entries are unchanged', async () => {
    const single = StateTemplateSchema.parse(
      parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'oh.yaml'),
    );
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    // Every statewide entry of the single file, in its order, then the added trustee seats. The
    // Governor's job restriction and the executive officers' R.C. 141.01/141.011 salaries are
    // completed on the moved entries; the single file had none.
    // The statute pass's fields (powers and term_start, D-942) are checked by its own block below;
    // the single file had none.
    const moved = statewide.slice(0, single.statewide.length);
    expect(
      moved.map((entry) => ({
        ...entry,
        job_restrictions: [],
        pay: null,
        powers: [],
        term_start: null,
      })),
    ).toEqual(single.statewide);
    expect(single.statewide.every((entry) => entry.job_restrictions.length === 0)).toBe(true);
    expect(single.statewide.every((entry) => entry.pay === null)).toBe(true);
    expect(
      moved.map((entry) => [
        entry.key,
        entry.pay && 'amount_cents' in entry.pay ? entry.pay.amount_cents : null,
      ]),
    ).toEqual([
      ['governor', 18020300],
      ['lieutenant-governor', 13312100],
      ['secretary-of-state', 13312100],
      ['attorney-general', 13312100],
      ['treasurer-of-state', 13312100],
      ['auditor-of-state', 13312100],
    ]);
    expect(
      single.statewide.every((entry) => entry.powers.length === 0 && entry.term_start === null),
    ).toBe(true);
    expect(statewide.slice(single.statewide.length).map((entry) => entry.key)).toEqual(
      PENSION_SEATS.map(([key]) => key),
    );
    // The chambers are the single file's but for pay, next_pay, eligibility, job restrictions,
    // powers and term start, which the single file left null or empty and the template completed.
    expect(
      legislature.map((chamber) => {
        const rest = {
          ...chamber,
          pay: null,
          powers: [],
          eligibility: [],
          job_restrictions: [],
          term_start: null,
        };
        delete rest.next_pay;
        return rest;
      }),
    ).toEqual(single.legislature);
    expect(
      single.legislature.map((c) => [
        c.pay,
        c.eligibility.length,
        c.job_restrictions.length,
        c.term_start,
      ]),
    ).toEqual([
      [null, 0, 0, null],
      [null, 0, 0, null],
    ]);
    expect(own['federal']).toEqual(single.federal);
    expect(own['parties_with_primaries']).toEqual(single.parties_with_primaries);
    expect(own['calendar_pages']).toEqual(single.calendar_pages);
    expect(single.eligibility_common).toEqual([]);
  });

  it('the completed values are the cited ones', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const common = StateTemplateSchema.shape.eligibility_common.parse(own['eligibility_common']);
    // Ohio Const. art. XV, sec. 4 and art. V, sec. 1: every officer is an elector, a citizen of
    // eighteen years.
    expect(common.map((e) => [e.kind, e.value, e.citation])).toEqual([
      [
        'registered_voter',
        'has the qualifications of an elector of Ohio',
        'Ohio Const. art. XV, sec. 4',
      ],
      ['min_age', '18', 'Ohio Const. art. V, sec. 1'],
      ['other', 'United States citizen', 'Ohio Const. art. V, sec. 1'],
    ]);
    for (const chamber of legislature) {
      // The Legislative Service Commission's 2026 table: Member, $73,609 (R.C. 101.27).
      expect(chamber.pay).toMatchObject({
        kind: 'salary',
        amount_cents: 7_360_900,
        period: 'year',
      });
      // The family's residency row, then the constitution's other qualifications the statute pass
      // wrote on the chamber (D-942).
      expect(chamber.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['residency', 'Ohio Const. art. II, sec. 3'],
        ['registered_voter', 'Ohio Const. art. XV, sec. 4'],
        ['min_age', 'Ohio Const. art. V, sec. 1; art. XV, sec. 4'],
        ['other', 'Ohio Const. art. V, sec. 1; art. XV, sec. 4'],
        ['other', 'Ohio Const. art. II, sec. 5'],
      ]);
      expect(chamber.job_restrictions.map((e) => [e.kind, e.citation])).toEqual([
        ['outside_employment_ban', 'Ohio Const. art. II, sec. 4'],
      ]);
    }
  });

  it('each saved unit expands to its offices', () => {
    const titles = new Set([
      'Governor of Ohio',
      'Lieutenant Governor of Ohio',
      'Ohio Secretary of State',
      'Ohio Attorney General',
      'Ohio Treasurer of State',
      'Ohio Auditor of State',
      ...PENSION_SEATS.map(([, title]) => title),
    ]);
    const own = officesOf(run, STATE).filter((o) => titles.has(o.title));
    expect(own).toHaveLength(titles.size);
    for (const o of own) {
      expect(o.district_key, o.title).toBe(STATE_DISTRICT);
    }
    expect(office('Governor of Ohio').office_type_id).toBe('governor');
    expect(office('Ohio Auditor of State').office_type_id).toBe('statewide-executive-other');
    for (const [, title, seats] of PENSION_SEATS) {
      const seat = office(title);
      expect([seat.office_type_id, seat.seats], title).toEqual(['pension-board', seats]);
    }
    // Every officer is an elector (art. XV, sec. 4); the Governor alone also carries art. III,
    // sec. 14's bar on holding another office; a trustee seat carries the common items only.
    expect(office('Governor of Ohio').eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '18'],
      ['registered_voter', 'has the qualifications of an elector of Ohio'],
      [
        'outside_employment_ban',
        'no member of Congress or other person holding a state or federal office may execute the office of governor',
      ],
      ['other', 'United States citizen'],
    ]);
    expect(office(PENSION_SEATS[0]?.[1] ?? '').eligibility?.map((e) => e.kind)).toEqual([
      'min_age',
      'registered_voter',
      'other',
    ]);
    // The executive officers' 2026 salaries come from R.C. 141.01 and R.C. 141.011(A)(1)-(7):
    // Governor $180,203, other five statewide executive officers $133,121.
    expect(office('Governor of Ohio').pay_annual_cents).toBe(18020300);
    expect(office('Ohio Attorney General').pay_annual_cents).toBe(13312100);
  });

  it('steps General Assembly salaries through 2027 and 2028 under R.C. 101.27(B)(2)(h)-(i)', async () => {
    const districts = units.knownRefs
      .filter((ref) => ref.district_key.startsWith('tiger:sld'))
      .map((ref) => district('OH', ref.district_key, ref.slug));
    const input = await knownInput({
      state: 'OH',
      stateFips: '39',
      stateName: 'Ohio',
      districts,
    });
    for (const [today, mark, amount, source] of [
      ['2026-12-31', 'pay', 7_360_900, OHIO_LSC_GUIDEBOOK],
      ['2027-01-02', 'next_pay', 7_489_700, OHIO_LEGISLATURE_STATUTE],
      ['2027-12-31', 'next_pay', 7_489_700, OHIO_LEGISLATURE_STATUTE],
      ['2028-01-02', 'next_pay', 7_620_800, OHIO_LEGISLATURE_STATUTE],
      ['2028-12-31', 'next_pay', 7_620_800, OHIO_LEGISLATURE_STATUTE],
      ['2029-01-01', 'next_pay', null, undefined],
      ['2027-01-02', 'pay', null, undefined],
    ] as const) {
      const grounded = { ...run.template.grounded };
      for (const chamber of [0, 1]) {
        for (const field of ['pay', 'next_pay']) {
          grounded[`legislature.${String(chamber)}.${field}`] =
            field === mark ? GROUNDED : UNGROUNDED;
        }
      }
      const known = buildKnownBodies({
        ...input,
        today,
        now: new Date(today),
        template: { ...run.template, grounded },
      });
      expect(known.offices.filter((o) => o.office_type_id === 'state-house')).toHaveLength(99);
      expect(known.offices.filter((o) => o.office_type_id === 'state-senate')).toHaveLength(33);
      for (const legislator of known.offices) {
        expect(legislator.pay_annual_cents, today).toBe(amount);
        expect(legislator.field_meta['pay_annual_cents']?.source_url, today).toBe(source);
      }
      expect(known.officeRefs.every((r) => r.pay_annual_cents === null)).toBe(true);
    }
  });

  it('steps statewide executive salaries through 2027 and 2028 under R.C. 141.011(A)', async () => {
    const { relevanceDefaults } = await knownInput({});
    const rates2026 = [18_020_300, 13_312_100, 13_312_100, 13_312_100, 13_312_100, 13_312_100];
    const rates2027 = [18_335_700, 13_545_000, 13_545_000, 13_545_000, 13_545_000, 13_545_000];
    const rates2028 = [18_656_500, 13_782_100, 13_782_100, 13_782_100, 13_782_100, 13_782_100];
    const unknown = [null, null, null, null, null, null];
    for (const [today, isGrounded, amounts] of [
      ['2026-12-31', true, rates2026],
      ['2027-01-02', true, rates2027],
      ['2027-12-31', true, rates2027],
      ['2028-01-02', true, rates2028],
      ['2028-12-31', true, rates2028],
      ['2029-01-01', true, unknown],
      ['2027-01-02', false, unknown],
      ['2028-01-02', false, unknown],
    ] as const) {
      const grounded = { ...run.template.grounded };
      for (let i = 0; i < 6; i++) {
        grounded[`statewide.${String(i)}.pay`] = isGrounded ? GROUNDED : UNGROUNDED;
      }
      const { drafts } = statewideOffices({
        template: run.template.template,
        stateFips: '39',
        stateName: 'Ohio',
        statePopulation: null,
        ctx: {
          state: 'OH',
          out: { ...run.template, grounded },
          rules,
          today,
          now: new Date(today),
          relevanceDefaults,
          newestRetrievedOn: null,
          districtKeys: new Set(),
          unionPopulations: new Map(),
        },
      });
      const executives = drafts.filter(({ office: o }) => o.office_type_id !== 'pension-board');
      expect(
        executives.map(({ office: o }) => o.pay_annual_cents),
        `${today} grounded=${String(isGrounded)}`,
      ).toEqual(amounts);
      if (amounts[0] !== null) {
        expect(
          executives.every(
            ({ office: o }) =>
              o.field_meta['pay_annual_cents']?.source_url === OHIO_EXECUTIVE_STATUTE,
          ),
          today,
        ).toBe(true);
      }
      expect(executives.every(({ ref }) => ref.pay_annual_cents === null)).toBe(true);
    }
  });

  it('legislative offices take their chamber eligibility', () => {
    // The chambers' offices are stage 2's (PIPE-known-bodies); their eligibility comes from the
    // chamber entry this fragment completed, merged with the common items.
    for (const chamber of ['state-senate', 'state-house']) {
      expect(
        chamberEligibility(run.template, chamber, `state:OH|${chamber}`)?.map((e) => e.kind),
        chamber,
      ).toEqual([
        'min_age',
        'residency',
        'registered_voter',
        'outside_employment_ban',
        'other',
        'other',
      ]);
    }
    // The saved stage 2 refs the chambers apply to: 33 Senate and 99 House districts.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([count('state-senate'), count('state-house')]).toEqual([33, 99]);
  });

  it('elections follow the schedules', () => {
    // In the expansion window around today, 1 December 2026, the executive officers are
    // elected in 2026 (Ohio Const. art. III, sec. 2: four-year terms from 1959; stagger first 1990):
    // the primary of the first Tuesday after the first Monday in May, 5 May 2026, for the two major
    // parties (no minor party's primary in 2026), and the general of 3 November 2026.
    const exec2026 = [
      '2026-05-05 primary democratic',
      '2026-05-05 primary republican',
      '2026-11-03 general',
    ];
    const exec2030 = [
      '2030-05-07 primary democratic',
      '2030-05-07 primary republican',
      '2030-11-05 general',
    ];
    expect(dates('Governor of Ohio')).toEqual([...exec2026, ...exec2030]);
    expect(dates('Ohio Auditor of State')).toEqual([...exec2026, ...exec2030]);
    // The retirement boards conduct their own elections: no public election (D-330).
    for (const [, title] of PENSION_SEATS) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('pension trustees file nothing with an election official', async () => {
    // A seat elected only by a retirement system's members is not a public election: no contest,
    // no filing track, and no party label.
    const statewide = StateTemplateSchema.shape.statewide.parse((await ownFragment())['statewide']);
    const seats = statewide.filter((entry) => entry.office_type === 'pension-board');
    expect(seats.map((entry) => entry.key)).toEqual(PENSION_SEATS.map(([key]) => key));
    for (const seat of seats) {
      expect(
        [seat.schedule, seat.track_set, seat.partisan?.value ?? null, seat.term_years?.value],
        seat.key,
      ).toEqual(['oh_pension_board', 'oh_pension_board', false, 4]);
    }
    const slugs = new Set(PENSION_SEATS.map(([, title]) => office(title).slug));
    const elections = run.expand.elections.filter((e) => slugs.has(e.office_key));
    expect(elections).toEqual([]);
    expect(run.deadlines.tracks.filter((t) => slugs.has(t.election_key))).toEqual([]);
  });
});

// The statute pass (D-941, D-942) on the merged folder data/templates/oh, expanded with the
// registered module over this family's saved state unit. Every expected value is written by hand
// from the fragment's entries and the sections they quote.
describe('Ohio statute pass, statewide', () => {
  const ORC = 'https://codes.ohio.gov/ohio-revised-code/section-';
  const CONST = 'https://codes.ohio.gov/ohio-constitution/section-';
  const FOLDER = join(repoRoot(), 'data', 'templates', 'oh');

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ohRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  function slugOf(title: string): string {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return only.slug;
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
    expect(text).toContain('Ohio Const. art. II, sec. 34a');
  });

  it('statute powers carry their quotes', () => {
    // Ohio Const. art. II, sec. 16 (the veto), and the governor's appointments: the public
    // utilities commissioners (R.C. 4901.02), the state board of education (R.C. 3301.01), the
    // superintendent of insurance (R.C. 121.03) and a retirement board's investment expert
    // (R.C. 145.04).
    expect(powerRows('Governor of Ohio').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['insurance-rate-review', 1, `${ORC}121.03`],
      ['pension-investment', 1, `${ORC}145.04`],
      ['state-education-policy', 1, `${ORC}3301.01`],
      ['state-legislation', 2, `${CONST}2.16`],
      ['utility-rates', 1, `${ORC}4901.02`],
    ]);
    // R.C. 3501.04 (chief election officer) and R.C. 3501.05 (rules for the conduct of elections;
    // the members of the county boards of elections).
    expect(powerRows('Ohio Secretary of State').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['election-administration', 3, `${ORC}3501.04`],
      ['election-rules-enforcement', 2, `${ORC}3501.05`],
      ['poll-worker-appointments', 2, `${ORC}3501.05`],
    ]);
    // Ohio Const. art. II, sec. 34a (minimum wage actions) and the state board of deposit
    // (R.C. 135.12), on which the Attorney General, the Auditor and the Treasurer sit (R.C. 135.02).
    expect(powerRows('Ohio Attorney General').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['labor-law-enforcement', 2, `${CONST}2.34a`],
      ['public-fund-investment', 2, `${ORC}135.12`],
    ]);
    expect(powerRows('Ohio Auditor of State').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['public-fund-investment', 2, `${ORC}135.12`],
    ]);
    // R.C. 135.143 (the interim funds) and the Treasurer's investment designee on each board.
    expect(powerRows('Ohio Treasurer of State').map((r) => [r[0], r[1], r[2]])).toEqual([
      ['pension-investment', 1, `${ORC}145.04`],
      ['public-fund-investment', 3, `${ORC}135.143`],
    ]);
    // Each retirement board "shall have full power to invest the funds".
    for (const [key, section] of [
      ['opers-employee-members', '145.11'],
      ['opers-retirant-members', '145.11'],
      ['strs-contributing-members', '3307.15'],
      ['strs-retired-teacher-member', '3307.15'],
      ['sers-employee-members', '3309.15'],
      ['sers-retirant-members', '3309.15'],
      ['opf-police-members', '742.11'],
      ['opf-firefighter-members', '742.11'],
      ['opf-police-retirant-member', '742.11'],
      ['opf-firefighter-retirant-member', '742.11'],
      ['hprs-employee-members', '5505.06'],
      ['hprs-retirant-members', '5505.06'],
    ] as const) {
      expect(
        powerRows(entry(key).title).map((r) => [r[0], r[1], r[2]]),
        key,
      ).toEqual([['pension-investment', 3, `${ORC}${section}`]]);
    }
    // The rows come by power id; each carries its entry's quote and source.
    for (const key of [
      'governor',
      'secretary-of-state',
      'attorney-general',
      'treasurer-of-state',
      'auditor-of-state',
      'opers-employee-members',
      'hprs-retirant-members',
    ]) {
      expect(powerRows(entry(key).title), key).toEqual(asRows(entry(key).powers));
    }
    expect(
      powerRows('Ohio Treasurer of State').find((r) => r[0] === 'public-fund-investment')?.[3],
    ).toBe(
      'The treasurer of state may invest or execute transactions for any part or all of the interim funds of the state in the following classifications of obligations:',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Lieutenant Governor carries Ohio Const. art. III, § 15(B), (D) succession authority
    // (state-legislation, relevance 2). The chambers carry their quoted article II vesting powers.
    const ltGovPower = {
      power: 'state-legislation',
      relevance: 2,
      citation: 'Ohio Const. art. III, § 15(B), (D)',
      source_url:
        'https://lsc.ohio.gov/assets/organizations/legislative-service-commission/files/a-guidebook-for-ohio-legislators-2025.pdf',
      quote:
        '(B) When the governor is unable to discharge the duties of office by reason of disability, the lieutenant governor shall serve as governor until the governor’s disability terminates.',
    };
    expect(entry('lieutenant-governor').powers).toEqual([ltGovPower]);
    expect(powerRows('Lieutenant Governor of Ohio')).toEqual(asRows([ltGovPower]));
    expect(
      merged.template.template.legislature.map((c) => c.powers.map((p) => [p.power, p.citation])),
    ).toEqual([
      [
        ['state-legislation', 'Ohio Const. art. II, sec. 1'],
        ['state-health-law', 'Ohio Const. art. II, sec. 1'],
      ],
      [
        ['state-legislation', 'Ohio Const. art. II, sec. 1'],
        ['state-health-law', 'Ohio Const. art. II, sec. 1'],
      ],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    // Ohio Const. art. XV, sec. 4 and art. V, sec. 1 (an elector: a citizen of eighteen),
    // art. II, sec. 3 (a year in the district), art. II, sec. 4 (no other public office) and
    // art. II, sec. 5 (the embezzlement bar).
    for (const type of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(merged.template, type, `${STATE}|${type}`)?.map((e) => [
          e.kind,
          e.value,
        ]),
        type,
      ).toEqual([
        ['min_age', '18'],
        [
          'residency',
          'resident of the district for the one year before the election, unless absent on the public business of the United States or of Ohio',
        ],
        ['registered_voter', 'has the qualifications of an elector of Ohio'],
        [
          'outside_employment_ban',
          'may not hold any public office under the United States, Ohio or a political subdivision during the term unless the member resigns',
        ],
        ['other', 'United States citizen'],
        [
          'other',
          'not convicted of embezzlement of public funds, and holding no public money for disbursement that has not been accounted for and paid into the treasury',
        ],
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Ohio Const. art. III, sec. 2: four years from the second Monday of January. The 2026
    // winners take office on 11 January 2027.
    for (const key of [
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'treasurer-of-state',
      'auditor-of-state',
    ]) {
      const rule = entry(key).term_start;
      expect(rule?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'mon' },
        year_offset: 1,
      });
      expect([rule?.source_url, rule?.citation], key).toEqual([
        `${CONST}3.2`,
        'Ohio Const. art. III, sec. 2',
      ]);
      expect(rule === null ? null : termStartDate(rule.value, 2026), key).toBe('2027-01-11');
    }
    // Ohio Const. art. II, sec. 2: the first day of January after the election, both chambers.
    for (const chamber of merged.template.template.legislature) {
      const rule = chamber.term_start;
      expect(rule?.citation, chamber.office_type).toBe('Ohio Const. art. II, sec. 2');
      expect(rule === null ? null : termStartDate(rule.value, 2026), chamber.office_type).toBe(
        '2027-01-01',
      );
    }
    // The retirement systems' statutes: January 1 after an October election (OPERS, R.C. 145.05),
    // September 1 after a May election (STRS, R.C. 3307.06), July 1 after a March election (SERS,
    // R.C. 3309.06) and the first Monday in June after a May election (OP&F, R.C. 742.04). R.C.
    // 5505.041 gives HPRS terms the first day of August after an election whose date it leaves to
    // the board's rules, so the year is not known and HPRS has none.
    const starts = Object.fromEntries(
      merged.template.template.statewide
        .filter((e) => e.office_type === 'pension-board')
        .map((e) => [
          e.key,
          e.term_start === null ? null : termStartDate(e.term_start.value, 2026),
        ]),
    );
    expect(starts).toEqual({
      'opers-employee-members': '2027-01-01',
      'opers-retirant-members': '2027-01-01',
      'strs-contributing-members': '2026-09-01',
      'strs-retired-teacher-member': '2026-09-01',
      'sers-employee-members': '2026-07-01',
      'sers-retirant-members': '2026-07-01',
      'opf-police-members': '2026-06-01',
      'opf-firefighter-members': '2026-06-01',
      'opf-police-retirant-member': '2026-06-01',
      'opf-firefighter-retirant-member': '2026-06-01',
      'hprs-employee-members': null,
      'hprs-retirant-members': null,
    });
  });
});
