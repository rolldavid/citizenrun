// Pennsylvania's statewide family (D-950, D-951): its fragment checked alone, validated as a whole
// template and expanded over the saved state unit and stage 2's office refs with the family's rules
// part on Pennsylvania's legal holidays. Every expected value below is written by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. The test
// asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { paRules } from '@citizenrun/rules/states/pa';
import { paHolidays } from '@citizenrun/rules/states/pa/holidays';
import { paStatewidePart } from '@citizenrun/rules/states/pa/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'pa', 'statewide');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const STATE = 'state:PA';
const STATE_DISTRICT = 'tiger:state:42';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (a township
 * type and the party committee) that the part does not export, answered with no contest and no
 * track: no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['pa_local_odd', 'pa_state_general', 'pa_state_primary'],
  trackSets: ['pa_nonpartisan', 'pa_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'PA',
  holidays: paHolidays,
  parts: [paStatewidePart, stubSections],
});

let run: PilotRun;
let units: PilotUnits;
let dir: string;

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'pa-statewide-'));
  const templatePath = join(dir, 'pa.yaml');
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
    throw new Error(`no ${title}`);
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

async function ownFragment(): Promise<Record<string, unknown>> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml') as Record<string, unknown>;
}

describe('PA statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'PA' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const fragment = await fragmentTemplateForTest(FRAGMENT);
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'PA',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    for (const key of [
      'statewide',
      'legislature',
      'federal',
      'calendar_pages',
      'parties_with_primaries',
    ]) {
      expect(fragment.stubbed, key).not.toContain(key);
    }
  });

  it('the statewide offices of the constitution and the retirement code', async () => {
    const own = await ownFragment();
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    // Pa. Const. art. IV, §§ 1 to 4.1 and 18; 24 Pa.C.S. § 8501(a). The Secretary of the
    // Commonwealth, the utility commissioners and the department heads are appointed.
    expect(
      statewide.map((entry) => [
        entry.key,
        entry.office_type,
        entry.seats.count?.value,
        entry.term_years?.value,
        entry.term_limit_terms?.value ?? null,
        entry.stagger.map((group) => `${String(group.first)}+${String(group.every)}`).join(),
        entry.schedule,
        entry.track_set,
        entry.wikidata_position,
      ]),
    ).toEqual([
      ['governor', 'governor', 1, 4, 2, '2022+4', 'pa_primary_general', 'pa_partisan', null],
      [
        'lieutenant-governor',
        'statewide-executive-other',
        1,
        4,
        2,
        '2022+4',
        'pa_primary_general',
        'pa_partisan',
        null,
      ],
      [
        'attorney-general',
        'attorney-general',
        1,
        4,
        2,
        '2024+4',
        'pa_primary_general',
        'pa_partisan',
        null,
      ],
      [
        'auditor-general',
        'statewide-executive-other',
        1,
        4,
        2,
        '2024+4',
        'pa_primary_general',
        'pa_partisan',
        'Q7163652',
      ],
      [
        'state-treasurer',
        'state-treasurer',
        1,
        4,
        2,
        '2024+4',
        'pa_primary_general',
        'pa_partisan',
        'Q7164215',
      ],
      [
        'psers-professional-members',
        'pension-board',
        3,
        3,
        null,
        '',
        'pa_pension_board',
        'pa_pension_board',
        null,
      ],
      [
        'psers-annuitant-member',
        'pension-board',
        1,
        3,
        null,
        '',
        'pa_pension_board',
        'pa_pension_board',
        null,
      ],
      [
        'psers-nonprofessional-member',
        'pension-board',
        1,
        3,
        null,
        '',
        'pa_pension_board',
        'pa_pension_board',
        null,
      ],
    ]);
  });

  it('both chambers follow the constitution', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    // Art. II, § 3: four-year Senate and two-year House terms; Schedule No. 1, § 4: the
    // odd-numbered Senate districts were first elected for four years in 1876 (so in years
    // divisible by four), the even-numbered ones two years later.
    expect(
      legislature.map((chamber) => [
        chamber.office_type,
        chamber.term_years?.value,
        chamber.seats_per_district,
        chamber.district_groups.map(
          (group) =>
            `${group.group}:${String(group.districts)}:${String(group.first)}+${String(group.every)}`,
        ),
        chamber.eligibility.map((item) => `${item.kind} ${item.value}`)[0],
      ]),
    ).toEqual([
      ['state-senate', 4, null, ['A:odd:2024+4', 'B:even:2022+4'], 'min_age 25'],
      ['state-house', 2, null, ['A:all:2022+2'], 'min_age 21'],
    ]);
  });

  it('ids carry the family prefix and each is named by the fragment', async () => {
    const own = await ownFragment();
    const legislature = StateTemplateSchema.shape.legislature.parse(own['legislature']);
    const federal = StateTemplateSchema.shape.federal.parse(own['federal']);
    const statewide = StateTemplateSchema.shape.statewide.parse(own['statewide']);
    const entries = [...statewide, ...legislature, federal.us_house, federal.us_senate];
    expect(new Set(entries.map((e) => e.schedule))).toEqual(new Set(paStatewidePart.schedules));
    expect(new Set(entries.map((e) => e.track_set))).toEqual(new Set(paStatewidePart.trackSets));
    for (const id of [...paStatewidePart.schedules, ...paStatewidePart.trackSets]) {
      expect(id).toMatch(/^pa_/);
    }
  });

  it('each saved unit expands to its offices', () => {
    // The five executive offices of art. IV and the three PSERS entries of 24 Pa.C.S. § 8501(a),
    // each on the state's own district; the PSERS professional members are three seats.
    expect(
      officesOf(run, STATE).map((o) => [o.title, o.office_type_id, o.district_key, o.seats]),
    ).toEqual(
      [
        ['Attorney General of Pennsylvania', 'attorney-general', STATE_DISTRICT, 1],
        ['Auditor General of Pennsylvania', 'statewide-executive-other', STATE_DISTRICT, 1],
        ['Governor of Pennsylvania', 'governor', STATE_DISTRICT, 1],
        ['Lieutenant Governor of Pennsylvania', 'statewide-executive-other', STATE_DISTRICT, 1],
        [
          "Public School Employees' Retirement Board, member elected by the active nonprofessional members",
          'pension-board',
          STATE_DISTRICT,
          1,
        ],
        [
          "Public School Employees' Retirement Board, member elected by the annuitants and Class DC participants receiving distributions",
          'pension-board',
          STATE_DISTRICT,
          1,
        ],
        [
          "Public School Employees' Retirement Board, members elected by the active professional members",
          'pension-board',
          STATE_DISTRICT,
          3,
        ],
        ['State Treasurer of Pennsylvania', 'state-treasurer', STATE_DISTRICT, 1],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    // Art. IV, § 5: thirty years of age, a citizen and seven years an inhabitant; § 6: no member of
    // Congress or holder of another office may exercise it; the Attorney General also a member of
    // the bar (§ 4.1). No common item (eligibility_common is empty).
    expect(office('Governor of Pennsylvania').eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '30'],
      ['residency', 'an inhabitant of Pennsylvania for the seven years before the election'],
      [
        'outside_employment_ban',
        'no member of Congress or holder of another office under the United States or Pennsylvania may exercise the office, except an attorney-at-law or a member of the National Guard or a reserve component',
      ],
      ['other', 'a citizen of the United States'],
    ]);
    expect(office('Attorney General of Pennsylvania').eligibility?.map((e) => e.value)[3]).toBe(
      'a citizen of the United States and a member of the bar of the Supreme Court of Pennsylvania',
    );
    // Pennsylvania Office of the Budget Act 1995-51 salary schedule: $253,870.
    expect(office('Governor of Pennsylvania').pay_annual_cents).toBe(25_387_000);
    // Stage 2's offices: one per SLDU and SLDL district, and the congressional seats.
    const count = (type: string) =>
      units.knownRefs.filter((ref) => ref.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([50, 203, 17, 2]);
  });

  it('legislative offices take their chamber eligibility', () => {
    // Art. II, §§ 5, 6, 7 and 11: the residence in the state and in the district as two rows, the
    // state citizenship and the two disqualifications (D-942).
    const rest = [
      ['residency', 'an inhabitant of Pennsylvania for the four years before the election'],
      [
        'residency',
        'an inhabitant of the district for the year before the election, and a resident of the district during the term',
      ],
      [
        'outside_employment_ban',
        'no member of Congress or holder of a paid office under the United States or Pennsylvania may be a member, except an attorney-at-law or a member of the National Guard or a reserve component',
      ],
      ['other', 'a citizen of Pennsylvania for the four years before the election'],
      [
        'other',
        'not convicted of embezzlement of public moneys, bribery, perjury or another infamous crime',
      ],
      ['other', 'not expelled from either House for corruption'],
    ];
    expect(
      chamberEligibility(run.template, 'state-senate', 'state:PA|state-senate')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([['min_age', '25'], ...rest]);
    expect(
      chamberEligibility(run.template, 'state-house', 'state:PA|state-house')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([['min_age', '21'], ...rest]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 7 December 2026 to 1,095 days after it. The Governor
    // and the Lieutenant Governor are elected every four years from 2022 (art. IV, §§ 3 and 4), so
    // in 2026 only: the primary on the third Tuesday of May (19 May; § 603(a)), one per party with
    // a primary, and the general on 3 November. The row officers are elected every four years from
    // 2024, so in 2028 only (the presidential-year primary on the fourth Tuesday of April).
    for (const title of ['Governor of Pennsylvania', 'Lieutenant Governor of Pennsylvania']) {
      expect(dates(office(title).slug), title).toEqual([
        '2026-05-19 primary democratic',
        '2026-05-19 primary republican',
        '2026-11-03 general',
        '2030-05-21 primary democratic',
        '2030-05-21 primary republican',
        '2030-11-05 general',
      ]);
    }
    for (const title of [
      'Attorney General of Pennsylvania',
      'Auditor General of Pennsylvania',
      'State Treasurer of Pennsylvania',
    ]) {
      expect(
        electionsOf(run, office(title).slug).map((e) => [
          e.election_date.slice(0, 4),
          e.kind,
          e.party,
        ]),
        title,
      ).toEqual([
        ['2028', 'primary', 'democratic'],
        ['2028', 'primary', 'republican'],
        ['2028', 'general', null],
      ]);
    }
    // The PSERS seats are elected by the system's members, with no public contest.
    for (const o of officesOf(run, STATE).filter((x) => x.office_type_id === 'pension-board')) {
      expect(electionsOf(run, o.slug), o.title).toEqual([]);
    }
    // The saved stage 2 refs were built before Pennsylvania had a template, so they name no
    // schedule and get no election here; the merged template's stage 2 run gives them this
    // fragment's schedule.
    const chambers = units.knownRefs.filter((ref) => ref.office_type_id.startsWith('state-'));
    expect(chambers).toHaveLength(253);
    expect(chambers.every((ref) => ref.schedule === null)).toBe(true);
  });

  it("the Governor's 2026 tracks follow the petition and paper windows", () => {
    // 2026: the 13th Tuesday before 19 May is 17 February and the 10th is 10 March (5 p.m., § 908
    // and § 913(d)); the papers open on the 10th Wednesday, 11 March (§ 953(b)), and close on
    // 1 August, a Saturday, moved to Monday 3 August (1 Pa.C.S. § 1908).
    const elections = electionsOf(run, office('Governor of Pennsylvania').slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2026-02-17', '2026-03-10', '17:00']]);
    const general = elections.find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['independent', '2026-03-11', '2026-08-03']]);
  });
});

// The statute pass (D-941, D-942) on the merged template, the folder data/templates/pa/, with the
// registered module, over the same saved state unit. Every expected value is written by hand from
// the cited sections. The expansion writes an office's power rows in power id order.
const MERGED = join(repoRoot(), 'data', 'templates', 'pa');
const LI = 'https://www.legis.state.pa.us/WU01/LI/LI/';
const CONSTITUTION = `${LI}CT/HTM/00/00.HTM`;
const ADMINISTRATIVE_CODE = `${LI}US/HTM/1929/0/0175..HTM`;
const FISCAL_CODE = `${LI}US/HTM/1929/0/0176..HTM`;
const ATTORNEYS_ACT = `${LI}US/HTM/1980/0/0164..HTM`;
const PUC_301 = `${LI}CT/HTM/66/00.003.001.000..HTM`;
const SERS_5901 = `${LI}CT/HTM/71/00.059.001.000..HTM`;
const PSERS_8501 = `${LI}CT/HTM/24/00.085.001.000..HTM`;
const PSERS_8521 = `${LI}CT/HTM/24/00.085.021.000..HTM`;
const PSERS_TITLES = [
  "Public School Employees' Retirement Board, members elected by the active professional members",
  "Public School Employees' Retirement Board, member elected by the annuitants and Class DC participants receiving distributions",
  "Public School Employees' Retirement Board, member elected by the active nonprofessional members",
];
const THIRD_TUESDAY_OF_JANUARY_NEXT = {
  month: 1,
  day: null,
  nth_weekday: { n: 3, weekday: 'tue' },
  year_offset: 1,
};

describe('Pennsylvania statute pass, statewide', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: paRules,
      units: await loadPilotUnits(UNITS),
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

  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  function summary(title: string) {
    return powersOf(title).map((p) => [p.power_id, p.relevance, p.source_url]);
  }

  function mergedEntry(key: string) {
    const found = merged.template.template.statewide.filter((e) => e.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return only;
  }

  it('statute powers carry their quotes', () => {
    // Art. IV, § 15 (the veto) and § 8(a) (the Secretary of Education); the Governor appoints the
    // utility commissioners (66 Pa.C.S. § 301(a)), the department heads of Administrative Code
    // § 207.1(d)(1) and five of the State Employees' Retirement Board (71 Pa.C.S. § 5901(a)).
    expect(summary('Governor of Pennsylvania')).toEqual([
      ['election-administration', 1, ADMINISTRATIVE_CODE],
      ['insurance-rate-review', 1, ADMINISTRATIVE_CODE],
      ['labor-law-enforcement', 1, ADMINISTRATIVE_CODE],
      ['oil-gas-permits', 1, ADMINISTRATIVE_CODE],
      ['pension-investment', 1, SERS_5901],
      ['state-education-policy', 1, CONSTITUTION],
      ['state-land-leasing', 1, ADMINISTRATIVE_CODE],
      ['state-legislation', 2, CONSTITUTION],
      ['utility-rates', 1, PUC_301],
    ]);
    const governor = powersOf('Governor of Pennsylvania');
    expect(governor.find((p) => p.power_id === 'state-legislation')?.quote).toBe(
      'Every bill which shall have passed both Houses shall be presented to the Governor; if he approves he shall sign it, but if he shall not approve he shall return it with his objections to the House in which it shall have originated, which House shall enter the objections at large upon their journal, and proceed to re-consider it.',
    );
    expect(governor.find((p) => p.power_id === 'utility-rates')?.quote).toBe(
      'Thereafter, the commission shall consist of five members appointed by the Governor, by and with the advice and consent of a majority of the members of the Senate, for a term of five years.',
    );
    // Commonwealth Attorneys Act § 205(a): the cases the Attorney General may prosecute; the
    // district attorneys charge the rest. The labor-law default is not carried.
    expect(summary('Attorney General of Pennsylvania')).toEqual([
      ['charging-decisions', 2, ATTORNEYS_ACT],
    ]);
    expect(powersOf('Attorney General of Pennsylvania')[0]?.quote).toBe(
      'The Attorney General shall have the power to prosecute in any county criminal court the following cases:',
    );
    // The Fiscal Code § 301.2 (the investment policy) and 24 Pa.C.S. § 8501(a) (a member of the
    // PSERS board ex officio).
    expect(summary('State Treasurer of Pennsylvania')).toEqual([
      ['pension-investment', 2, PSERS_8501],
      ['public-fund-investment', 3, FISCAL_CODE],
    ]);
    expect(
      powersOf('State Treasurer of Pennsylvania').find(
        (p) => p.power_id === 'public-fund-investment',
      )?.quote,
    ).toMatch(/^The State Treasurer shall maintain an investment policy\./);
    // 24 Pa.C.S. § 8521(a): the board's members are the fund's trustees, with full power to invest.
    for (const title of PSERS_TITLES) {
      const rows = powersOf(title);
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        title,
      ).toEqual([['pension-investment', 3, PSERS_8521]]);
      expect(rows[0]?.quote, title).toBe(
        'The members of the board shall be the trustees of the fund. Regardless of any other provision of law governing the investments of funds under the control of an administrative board of the State government, the trustees shall have exclusive control and management of the said fund and full power to invest the same',
      );
    }
    // Pa. Const. art. II, § 1: the General Assembly holds the Commonwealth's legislative power.
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        chamber.office_type,
      ).toEqual([
        ['state-legislation', 2, CONSTITUTION, 'Pa. Const. art. II, § 1'],
        ['state-health-law', 2, CONSTITUTION, 'Pa. Const. art. II, § 1'],
      ]);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Lieutenant Governor (art. IV, § 4: President of the Senate tie-breaking vote) and the
    // Auditor General (art. VIII, § 10: state audit oversight) carry quoted constitutional powers.
    expect(summary('Lieutenant Governor of Pennsylvania')).toEqual([
      ['state-legislation', 1, CONSTITUTION],
    ]);
    expect(powersOf('Lieutenant Governor of Pennsylvania')[0]?.quote).toContain(
      'President of the Senate',
    );
    expect(summary('Auditor General of Pennsylvania')).toEqual([
      ['public-fund-investment', 2, CONSTITUTION],
    ]);
    expect(powersOf('Auditor General of Pennsylvania')[0]?.quote).not.toBeNull();
  });

  it("legislators carry the constitution's qualifications", () => {
    // Art. II, § 5 (age, four years in the state, one year in the district), § 6 (no paid office),
    // § 7 (no conviction of embezzlement, bribery, perjury or an infamous crime) and § 11 (no
    // member expelled for corruption). The constitution asks no qualified elector.
    const rest = [
      [
        'residency',
        'an inhabitant of Pennsylvania for the four years before the election',
        CONSTITUTION,
      ],
      [
        'residency',
        'an inhabitant of the district for the year before the election, and a resident of the district during the term',
        CONSTITUTION,
      ],
      [
        'outside_employment_ban',
        'no member of Congress or holder of a paid office under the United States or Pennsylvania may be a member, except an attorney-at-law or a member of the National Guard or a reserve component',
        CONSTITUTION,
      ],
      ['other', 'a citizen of Pennsylvania for the four years before the election', CONSTITUTION],
      [
        'other',
        'not convicted of embezzlement of public moneys, bribery, perjury or another infamous crime',
        CONSTITUTION,
      ],
      ['other', 'not expelled from either House for corruption', CONSTITUTION],
    ];
    for (const [type, age] of [
      ['state-senate', '25'],
      ['state-house', '21'],
    ] as const) {
      const items = chamberEligibility(merged.template, type, `state:PA|${type}`);
      expect(
        items?.map((e) => [e.kind, e.value, e.source_url]),
        type,
      ).toEqual([['min_age', age, CONSTITUTION], ...rest]);
    }
    expect(
      chamberEligibility(merged.template, 'state-senate', 'state:PA|state-senate')?.at(-1)?.quote,
    ).toBe('A member expelled for corruption shall not thereafter be eligible to either House');
  });

  it('terms start as the law says', () => {
    // Art. II, § 2: "Their term of service shall begin on the first day of December next after
    // their election." Art. IV, §§ 3, 4, 4.1 and 18: the executive officers' terms run from the
    // third Tuesday of January next ensuing the election.
    const { template } = merged.template;
    for (const chamber of template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        month: 12,
        day: 1,
        nth_weekday: null,
        year_offset: 0,
      });
      expect(chamber.term_start?.citation, chamber.office_type).toBe('Pa. Const. art. II, § 2');
      const rule = chamber.term_start ?? null;
      expect(rule === null ? null : termStartDate(rule.value, 2026), chamber.office_type).toBe(
        '2026-12-01',
      );
    }
    for (const [key, citation] of [
      ['governor', 'Pa. Const. art. IV, § 3'],
      ['lieutenant-governor', 'Pa. Const. art. IV, §§ 3 and 4'],
      ['attorney-general', 'Pa. Const. art. IV, § 4.1'],
      ['auditor-general', 'Pa. Const. art. IV, § 18'],
      ['state-treasurer', 'Pa. Const. art. IV, § 18'],
    ] as const) {
      const entry = mergedEntry(key);
      expect(entry.term_start?.value, key).toEqual(THIRD_TUESDAY_OF_JANUARY_NEXT);
      expect(entry.term_start?.citation, key).toBe(citation);
    }
    // The Governor elected in 2026 takes office on Tuesday 19 January 2027; the row officers
    // elected in 2028 on Tuesday 16 January 2029.
    const governor = mergedEntry('governor').term_start ?? null;
    expect(governor === null ? null : termStartDate(governor.value, 2026)).toBe('2027-01-19');
    const treasurer = mergedEntry('state-treasurer').term_start ?? null;
    expect(treasurer === null ? null : termStartDate(treasurer.value, 2028)).toBe('2029-01-16');
    // 24 Pa.C.S. § 8501(a) gives the PSERS members three-year terms and no start day.
    for (const key of [
      'psers-professional-members',
      'psers-annuitant-member',
      'psers-nonprofessional-member',
    ]) {
      expect(mergedEntry(key).term_start ?? null, key).toBeNull();
    }
  });

  it('the elected PSERS members serve without pay', () => {
    // 24 Pa.C.S. § 8501(d): "The members of the board who are members of the system or
    // participants in the plan shall serve without compensation."
    for (const title of PSERS_TITLES) {
      const o = mergedOffice(title);
      expect([o.pay_kind, o.pay_amount_cents, o.pay_period, o.pay_annual_cents], title).toEqual([
        'none',
        0,
        'year',
        0,
      ]);
    }
    expect(mergedEntry('psers-annuitant-member').pay).toEqual({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      source_url: PSERS_8501,
      quote:
        'The members of the board who are members of the system or participants in the plan shall serve without compensation.',
      citation: '24 Pa.C.S. § 8501(d)',
    });
    // Pennsylvania Office of the Budget Act 1995-51 salary schedule: $253,870.
    expect(mergedOffice('Governor of Pennsylvania').pay_annual_cents).toBe(25_387_000);
  });
});
