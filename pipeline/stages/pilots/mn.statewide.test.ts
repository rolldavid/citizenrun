// Minnesota's statewide family (D-950, D-951): its fragment checked alone, then merged with the
// fixture sections and expanded over the saved state unit and stage 2's office refs with the
// family's rules part. Every expected value below is written by hand from the fragment, the saved
// units and the cited sections, never computed by the code under test. The test asserts only on
// this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mnRules } from '@citizenrun/rules/states/mn';
import { mnHolidays } from '@citizenrun/rules/states/mn/holidays';
import { mnStatewidePart } from '@citizenrun/rules/states/mn/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mn', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mn', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:MN';
const STATE_DISTRICT = 'tiger:state:27';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its party
 * committee), declared with no contest and no track so the stubbed template validates; this family
 * asserts on none of their offices.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['mn_state_primary'],
  trackSets: ['mn_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'MN',
  holidays: mnHolidays,
  parts: [mnStatewidePart, stubSections],
});

/** The executive offices of Minn. Const. art. V, sec. 1, with their office types. */
const EXECUTIVES: readonly (readonly [string, string])[] = [
  ['Governor of Minnesota', 'governor'],
  ['Lieutenant Governor of Minnesota', 'statewide-executive-other'],
  ['Minnesota Secretary of State', 'secretary-of-state'],
  ['Minnesota Attorney General', 'attorney-general'],
  ['Minnesota State Auditor', 'statewide-executive-other'],
];

/** The member-elected trustee seats, with their seat counts (353.03, 352.03, 354.06). */
const PENSION_SEATS: readonly (readonly [string, string, number])[] = [
  [
    'pera-member-trustees',
    'Public Employees Retirement Association Board of Trustees, trustees elected by the membership of the association',
    5,
  ],
  [
    'msrs-state-employee-directors',
    'Minnesota State Retirement System Board of Directors, state employees elected by the members of the general state employees retirement plan',
    4,
  ],
  [
    'msrs-state-patrol-director',
    'Minnesota State Retirement System Board of Directors, State Patrol member elected by the members of that plan',
    1,
  ],
  [
    'msrs-correctional-director',
    'Minnesota State Retirement System Board of Directors, correctional plan member elected by the members of that plan',
    1,
  ],
  [
    'msrs-retired-director',
    'Minnesota State Retirement System Board of Directors, retired employee elected by disabled and retired employees',
    1,
  ],
  [
    'tra-member-trustees',
    'Teachers Retirement Association Board of Trustees, members elected by the members of the association',
    4,
  ],
  [
    'tra-retiree-trustee',
    'Teachers Retirement Association Board of Trustees, retiree elected by the retirees of the association',
    1,
  ],
];

let fragment: FragmentTemplate;
let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'mn-statewide-'));
  const templatePath = join(dir, 'mn.yaml');
  await writeFile(templatePath, fragment.text);
  units = await loadPilotUnits(UNITS);
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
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

describe('MN statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'MN' })).toEqual({ ok: true });
  });

  it('the merged fragment validates with the part', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MN',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => `${error.path} ${error.message}`)).toEqual(
      [],
    );
    for (const key of ['statewide', 'legislature', 'federal', 'eligibility_common']) {
      expect(fragment.stubbed).not.toContain(key);
    }
  });

  it('every id of the part is named by the fragment', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const named = new Set(
      [...text.matchAll(/^\s+(?:schedule|track_set): '([a-z0-9_]+)'$/gm)].map((m) => m[1]),
    );
    const exported = [...mnStatewidePart.schedules, ...mnStatewidePart.trackSets];
    for (const id of exported) {
      expect(id).toMatch(/^mn_/);
      expect(named.has(id), id).toBe(true);
    }
    expect([...named].filter((id) => id === undefined || !exported.includes(id))).toEqual([]);
  });

  it('the values are the cited ones', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const common = StateTemplateSchema.shape.eligibility_common.parse(own['eligibility_common']);
    // Minn. Const. art. VII, sec. 6: an eligible voter of 21 who has lived 30 days in the district.
    expect(common.map((e) => [e.kind, e.value, e.citation])).toEqual([
      ['registered_voter', 'entitled to vote in Minnesota', 'Minn. Const. art. VII, sec. 6'],
      ['min_age', '21', 'Minn. Const. art. VII, sec. 6'],
      [
        'residency',
        'resided in the district for the 30 days before the election',
        'Minn. Const. art. VII, sec. 6',
      ],
    ]);
    // PIPE-template-schema: the Senate's years come from mn_senate, so its term is null and
    // its one group is elected in every even year the module gives; the House every two years.
    expect(
      legislature.map((c) => [
        c.office_type,
        c.schedule,
        c.term_years?.value ?? null,
        c.district_groups,
        c.seats_per_district,
      ]),
    ).toEqual([
      [
        'state-senate',
        'mn_senate',
        null,
        [{ group: 'A', districts: 'all', every: 2, first: 2020 }],
        null,
      ],
      [
        'state-house',
        'mn_state_primary_general',
        2,
        [{ group: 'A', districts: 'all', every: 2, first: 2020 }],
        null,
      ],
    ]);
    for (const chamber of legislature) {
      // The Legislative Salary Council's 2025 report: $51,750 from July 1, 2025.
      expect(chamber.pay).toMatchObject({
        kind: 'salary',
        amount_cents: 5_175_000,
        period: 'year',
      });
      expect(chamber.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['registered_voter', 'Minn. Const. art. IV, sec. 6'],
        ['residency', 'Minn. Const. art. IV, sec. 6'],
      ]);
      expect(chamber.job_restrictions.map((e) => [e.kind, e.citation])).toEqual([
        ['outside_employment_ban', 'Minn. Const. art. IV, sec. 5'],
      ]);
    }
    expect(own['parties_with_primaries']).toEqual(['democratic_farmer_labor', 'republican']);
    // No elected treasurer: art. V, sec. 1 names none (amended November 3, 1998).
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    expect(statewide.some((entry) => entry.office_type === 'state-treasurer')).toBe(false);
    expect(statewide.find((entry) => entry.key === 'state-auditor')?.wikidata_position).toBe(
      'Q6868457',
    );
  });

  it('each saved unit expands to its offices', () => {
    const titles = new Set([
      ...EXECUTIVES.map(([title]) => title),
      ...PENSION_SEATS.map(([, title]) => title),
    ]);
    const own = officesOf(run, STATE).filter((o) => titles.has(o.title));
    expect(own).toHaveLength(titles.size);
    for (const o of own) {
      expect(o.district_key, o.title).toBe(STATE_DISTRICT);
    }
    for (const [title, type] of EXECUTIVES) {
      expect([office(title).office_type_id, office(title).seats], title).toEqual([type, 1]);
    }
    for (const [, title, seats] of PENSION_SEATS) {
      const seat = office(title);
      expect([seat.office_type_id, seat.seats], title).toEqual(['pension-board', seats]);
    }
    // The Governor's own qualifications (art. V, sec. 2) replace the common age and residency; the
    // common voter item stays. A trustee seat carries the common items only.
    expect(office('Governor of Minnesota').eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '25'],
      ['residency', 'a bona fide resident of Minnesota for the one year before the election'],
      ['registered_voter', 'entitled to vote in Minnesota'],
      ['other', 'United States citizen'],
    ]);
    expect(office(PENSION_SEATS[0]?.[1] ?? '').eligibility?.map((e) => e.kind)).toEqual([
      'min_age',
      'residency',
      'registered_voter',
    ]);
    // Minnesota State Compensation Council Report (March 31, 2025), Minn. Stat. § 15A.082:
    // the Governor's salary effective July 1, 2026 is $200,000/year.
    expect(office('Governor of Minnesota').pay_annual_cents).toBe(20000000);
  });

  it('legislative offices take their chamber eligibility', () => {
    for (const chamber of ['state-senate', 'state-house']) {
      expect(
        chamberEligibility(run.template, chamber, `state:MN|${chamber}`)?.map((e) => e.kind),
        chamber,
      ).toEqual(['min_age', 'residency', 'registered_voter', 'outside_employment_ban']);
    }
    // The saved stage 2 refs the chambers apply to: 67 Senate and 134 lettered House districts.
    const refs = (type: string) => units.knownRefs.filter((ref) => ref.office_type_id === type);
    expect([refs('state-senate').length, refs('state-house').length]).toEqual([67, 134]);
    expect(refs('state-house').map((ref) => ref.district_key)).toContain('tiger:sldl:2701A');
  });

  it('elections follow the schedules', () => {
    // Around today, 1 December 2026, the executive officers are elected in 2026 (four-year terms,
    // art. V, secs. 2 and 4; the next in 2030 is outside the window): the state primary of the
    // second Tuesday in August, 11 August 2026, for the two major parties the 2026 calendar names,
    // and the general of 3 November 2026 (Minn. Stat. 204D.03).
    const exec2026 = [
      '2026-08-11 primary democratic_farmer_labor',
      '2026-08-11 primary republican',
      '2026-11-03 general',
    ];
    for (const [title] of EXECUTIVES) {
      expect(dates(title), title).toEqual([
        ...exec2026,
        '2030-08-13 primary democratic_farmer_labor',
        '2030-08-13 primary republican',
        '2030-11-05 general',
      ]);
    }
    // The retirement systems conduct their own elections: no public election (D-330).
    for (const [, title] of PENSION_SEATS) {
      expect(dates(title), title).toEqual([]);
    }
  });

  it('pension trustees file nothing with an election official', async () => {
    const statewide = StateTemplateSchema.shape.statewide.parse((await ownFragment())['statewide']);
    const seats = statewide.filter((entry) => entry.office_type === 'pension-board');
    expect(seats.map((entry) => entry.key)).toEqual(PENSION_SEATS.map(([key]) => key));
    for (const seat of seats) {
      expect(
        [seat.schedule, seat.track_set, seat.partisan?.value ?? null, seat.term_years?.value],
        seat.key,
      ).toEqual(['mn_pension_board', 'mn_pension_board', false, 4]);
    }
    const slugs = new Set(PENSION_SEATS.map(([, title]) => office(title).slug));
    expect(run.expand.elections.filter((e) => slugs.has(e.office_key))).toEqual([]);
  });

  it('the executive officers file in the 2026 window', () => {
    // Minn. Stat. 204B.09, subd. 1(a): the 84th to the 70th day before 11 August 2026.
    const governor = office('Governor of Minnesota').slug;
    const primary = run.expand.elections.find(
      (e) => e.office_key === governor && e.kind === 'primary' && e.party === 'republican',
    );
    expect(primary).toBeDefined();
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === primary?.source_key);
    expect(tracks.map((t) => [t.track, t.opens_on, t.closes_on])).toEqual([
      ['party_primary', '2026-05-19', '2026-06-02'],
    ]);
  });
});

describe('Minnesota statute pass, statewide', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'mn');
  const REVISOR = 'https://www.revisor.mn.gov/';
  let merged: PilotRun;

  beforeAll(async () => {
    // The merged folder, read as the pipeline reads it.
    expect((await readTemplateFile(MERGED)).length).toBeGreaterThan(0);
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: mnRules,
      units,
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedOffice(title: string) {
    const found = officesOf(merged, STATE).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no office ${title}`);
    }
    return only;
  }

  function entry(key: string) {
    const found = merged.template.template.statewide.find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no statewide entry ${key}`);
    }
    return found;
  }

  // The State Board of Investment (Minn. Const. art. XI, sec. 8; Minn. Stat. 11A.23, subd. 2) and
  // the Executive Council's mineral leases (Minn. Stat. 9.011, subd. 1; 93.25, subd. 2).
  const BOARDS: readonly (readonly [string, number])[] = [
    ['public-fund-investment', 2],
    ['pension-investment', 2],
    ['state-land-leasing', 2],
  ];
  const POWERS: readonly (readonly [string, string, readonly (readonly [string, number])[]])[] = [
    [
      'governor',
      'Governor of Minnesota',
      [
        ['state-legislation', 2],
        ['utility-rates', 1],
        ...BOARDS,
        // The commissioners the governor appoints (Minn. Stat. 45.012, 175.001, 127A.05).
        ['insurance-rate-review', 1],
        ['labor-law-enforcement', 1],
        ['state-education-policy', 1],
      ],
    ],
    ['lieutenant-governor', 'Lieutenant Governor of Minnesota', [['state-land-leasing', 2]]],
    [
      'secretary-of-state',
      'Minnesota Secretary of State',
      [['election-administration', 3], ['election-rules-enforcement', 2], ...BOARDS],
    ],
    [
      'attorney-general',
      'Minnesota Attorney General',
      [['labor-law-enforcement', 2], ['charging-decisions', 2], ...BOARDS],
    ],
    ['state-auditor', 'Minnesota State Auditor', BOARDS],
  ];

  it('statute powers carry their quotes', () => {
    for (const [key, title, expected] of POWERS) {
      const slug = mergedOffice(title).slug;
      // The expansion's rows come ordered by power id.
      const rows = merged.expand.officePowers.filter((p) => p.office_key === slug);
      expect(
        rows.map((p) => [p.power_id, p.relevance]),
        key,
      ).toEqual([...expected].sort(([a], [b]) => a.localeCompare(b)));
      const written = new Map(entry(key).powers.map((p) => [p.power, p]));
      expect(written.size, key).toBe(expected.length);
      for (const row of rows) {
        expect([row.quote, row.source_url], `${key} ${row.power_id}`).toEqual([
          written.get(row.power_id)?.quote,
          written.get(row.power_id)?.source_url,
        ]);
      }
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${key} ${row.power_id}`).toBeGreaterThan(0);
        expect(row.source_url ?? '', `${key} ${row.power_id}`).toMatch(REVISOR);
      }
    }
    const governor = merged.expand.officePowers.find(
      (p) =>
        p.office_key === mergedOffice('Governor of Minnesota').slug &&
        p.power_id === 'state-legislation',
    );
    expect(governor?.quote).toBe(
      'If he approves a bill, he shall sign it, deposit it in the office of the secretary of state and notify the house in which it originated of that fact. If he vetoes a bill, he shall return it with his objections to the house in which it originated.',
    );
    expect(governor?.source_url).toBe('https://www.revisor.mn.gov/constitution/');
    expect(entry('secretary-of-state').powers[0]?.citation).toBe('Minn. Stat. 201.022, subd. 1');
  });

  it('pension boards and legislative chambers carry their statutory powers', () => {
    // PERA (Minn. Stat. 353.06), MSRS (352.061) and TRA (354.07, subd. 4) certify funds to the
    // State Board of Investment for investment (relevance 2).
    const pensionCitations: Readonly<Record<string, [string, string]>> = {
      'pera-member-trustees': [
        'https://www.revisor.mn.gov/statutes/cite/353.06',
        'Minn. Stat. 353.06',
      ],
      'msrs-state-employee-directors': [
        'https://www.revisor.mn.gov/statutes/cite/352.061',
        'Minn. Stat. 352.061',
      ],
      'msrs-state-patrol-director': [
        'https://www.revisor.mn.gov/statutes/cite/352.061',
        'Minn. Stat. 352.061',
      ],
      'msrs-correctional-director': [
        'https://www.revisor.mn.gov/statutes/cite/352.061',
        'Minn. Stat. 352.061',
      ],
      'msrs-retired-director': [
        'https://www.revisor.mn.gov/statutes/cite/352.061',
        'Minn. Stat. 352.061',
      ],
      'tra-member-trustees': [
        'https://www.revisor.mn.gov/statutes/cite/354.07',
        'Minn. Stat. 354.07, subd. 4',
      ],
      'tra-retiree-trustee': [
        'https://www.revisor.mn.gov/statutes/cite/354.07',
        'Minn. Stat. 354.07, subd. 4',
      ],
    };
    for (const [key, title] of PENSION_SEATS) {
      const [url, citation] = pensionCitations[key] ?? ['', ''];
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual([['pension-investment', 2, url, citation]]);
      const office = mergedOffice(title);
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === office.slug)
          .map((p) => [p.power_id, p.relevance, p.source_url]),
        key,
      ).toEqual([['pension-investment', 2, url]]);
    }
    // Minn. Const. art. IV, sec. 1: both chambers hold Minnesota's legislative power.
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        chamber.office_type,
      ).toEqual([
        [
          'state-legislation',
          2,
          'https://www.revisor.mn.gov/constitution/',
          'Minn. Const. art. IV, sec. 1',
        ],
        [
          'state-health-law',
          2,
          'https://www.revisor.mn.gov/constitution/',
          'Minn. Const. art. IV, sec. 1',
        ],
      ]);
    }
  });

  it("legislators carry the constitution's qualifications", () => {
    for (const chamber of ['state-senate', 'state-house']) {
      expect(
        chamberEligibility(merged.template, chamber, `state:MN|${chamber}`)?.map((e) => [
          e.kind,
          e.value,
        ]),
        chamber,
      ).toEqual([
        // Minn. Const. art. VII, sec. 6, the age every elective office has.
        ['min_age', '21'],
        // Art. IV, sec. 6.
        [
          'residency',
          'resided one year in Minnesota and six months in the district immediately before the election',
        ],
        ['registered_voter', 'a qualified voter of Minnesota'],
        // Art. IV, sec. 5.
        [
          'outside_employment_ban',
          'may hold no other office under the United States or Minnesota, except postmaster or notary public',
        ],
      ]);
    }
  });

  it('terms start as the law says', () => {
    const firstMonday = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    // Minn. Const. art. VII, sec. 7: the official year begins, and every term ends, on the first
    // Monday in January.
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual(firstMonday);
      expect(chamber.term_start?.citation, chamber.office_type).toBe(
        'Minn. Const. art. VII, sec. 7',
      );
    }
    // Minn. Stat. 204D.02, subd. 2: the first Monday in January of the odd-numbered year after the
    // election, for the five executive officers.
    for (const [key] of POWERS) {
      expect(entry(key).term_start?.value, key).toEqual(firstMonday);
      expect(entry(key).term_start?.citation, key).toBe('Minn. Stat. 204D.02, subd. 2');
    }
    const governor = entry('governor').term_start;
    if (governor === null) {
      throw new Error('no term start');
    }
    // Elected 3 November 2026; 1 January 2027 is a Friday.
    expect(termStartDate(governor.value, 2026)).toBe('2027-01-04');
    // Minn. Stat. 354.06, subd. 1: the first of July after an election completed by June 1 of the
    // odd-numbered year.
    for (const key of ['tra-member-trustees', 'tra-retiree-trustee']) {
      expect(entry(key).term_start?.value, key).toEqual({
        month: 7,
        day: 1,
        nth_weekday: null,
        year_offset: 0,
      });
    }
    // No statute read fixes the day the other trustees' terms begin.
    for (const key of [
      'pera-member-trustees',
      'msrs-state-employee-directors',
      'msrs-state-patrol-director',
      'msrs-correctional-director',
      'msrs-retired-director',
    ]) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });

  it('the PERA and TRA trustees serve without pay', () => {
    // Minn. Stat. 353.03, subd. 2 and 354.06, subd. 4: "without compensation".
    const unpaid: readonly (readonly [string, string])[] = [
      ['pera-member-trustees', 'Minn. Stat. 353.03, subd. 2'],
      ['tra-member-trustees', 'Minn. Stat. 354.06, subd. 4'],
      ['tra-retiree-trustee', 'Minn. Stat. 354.06, subd. 4'],
    ];
    for (const [key, citation] of unpaid) {
      expect(entry(key).pay, key).toMatchObject({
        kind: 'none',
        amount_cents: 0,
        period: 'year',
        citation,
      });
      const title = PENSION_SEATS.find(([seat]) => seat === key)?.[1] ?? '';
      const office = mergedOffice(title);
      expect([office.pay_kind, office.pay_amount_cents, office.pay_period], key).toEqual([
        'none',
        0,
        'year',
      ]);
    }
    // Minn. Stat. § 15.0575, subd. 3(a) (cross-referenced by Minn. Stat. § 352.03, subd. 1a):
    // MSRS directors may be paid $55 per meeting day spent on board activities.
    const msrsPay = {
      kind: 'per_meeting',
      amount_cents: 5500,
      period: 'meeting',
      source_url: 'https://www.revisor.mn.gov/statutes/cite/15.0575',
      quote:
        "Members of the boards may be compensated at the rate of $55 a day spent on board activities, when authorized by the board, plus expenses in the same manner and amount as authorized by the commissioner's plan adopted under section 43A.18, subdivision 2.",
      citation:
        'Minn. Stat. § 15.0575, subd. 3(a) (cross-referenced by Minn. Stat. § 352.03, subd. 1a)',
    };
    const msrs = mergedOffice(PENSION_SEATS[1]?.[1] ?? '');
    expect(entry('msrs-state-employee-directors').pay).toEqual(msrsPay);
    expect([msrs.pay_kind, msrs.pay_amount_cents, msrs.pay_period]).toEqual([
      'per_meeting',
      5500,
      'meeting',
    ]);
  });
});
