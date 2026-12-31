// Ohio's school and education boards fragment (D-950, D-951): checked alone, its entries from the
// single file compared with that file, and expanded over saved units of Cuyahoga, Erie, Mercer and
// Ottawa counties with the state's own module. Every expected value below is written by hand from
// the fragment, the saved units and the cited sections, never computed by the code under test.
// Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ohRules } from '@citizenrun/rules/states/oh';
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { readStatutePayFile } from '../../pay/data-files.ts';
import type { StatutePayRow } from '../../pay/schema.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { GovernmentType, OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { officePay } from '../expand/pay.ts';
import type { DraftOfficeForPay } from '../expand/pay.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'oh', 'schools.yaml');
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
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'oh', 'schools');
const MERGED = join(repoRoot(), 'data', 'templates', 'oh');
const STATUTE_PAY = join(repoRoot(), 'data', 'pay', 'statutes', 'oh.yaml');
const ORC = 'https://codes.ohio.gov/ohio-revised-code/section-';
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'board-of-education',
  'city-board-of-education',
  'edison-local-board-of-education',
  'non-operating-board-of-education',
]);

const COLDWATER = 'census:182023'; // 03, Coldwater Exempted Village School District (Mercer)
const CELINA = 'census:203572'; // 03, Celina City School District (Mercer)
const EDISON = 'census:118084'; // 03, Edison Local (formerly Berlin-Milan) School District (Erie)
const MIDDLE_BASS = 'census:182046'; // 06, Middle Bass Local School District (Ottawa)
const POLARIS = 'census:181913'; // 05, Polaris Cc (Cuyahoga), a joint vocational school district
const TRI_C = 'census:181915'; // 04, Cuyahoga Community College (Cuyahoga)
const CLEVELAND = 'census:187019'; // 03, Cleveland Municipal School District (Cuyahoga)

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which Ohio's module does not export: answered with no contests and no tracks,
 * so the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRules): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !rules.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !rules.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'oh-schools-'));
  const templatePath = join(scratch, 'oh.yaml');
  await writeFile(templatePath, fragment.text);
  const rules = composeStateRules({
    state: 'OH',
    holidays: (year) => ohBaseRules.holidays(year),
    parts: [stubbedSectionsPart(fragment.template, ohBaseRules)],
    base: ohBaseRules,
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** This family's offices of a unit: [office type, title, seats, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

type FragmentTypes = {
  government_types: readonly (GovernmentType | { key: string; offices: OfficeEntry[] })[];
};

describe('OH school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'OH' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the moved entries are unchanged', async () => {
    const single = asWritten(
      StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'oh.yaml')),
    );
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as FragmentTypes;
    // The single file's only school type, with its two boards, moved here.
    const schoolKinds = single.government_types.filter((type) => type.kind === 'school_district');
    expect(schoolKinds.map((type) => type.key)).toEqual(['school-district']);
    const before = schoolKinds[0];
    const after = mine.government_types.find((type) => type.key === 'school-district') as
      GovernmentType | undefined;
    expect(before).toBeDefined();
    expect(after).toBeDefined();
    if (before === undefined || after === undefined) {
      return;
    }
    // Every value of the type but its offices is copied as it was.
    expect({ ...after, offices: [] }).toEqual({ ...before, offices: [] });
    expect(after.offices.slice(0, 2).map((o) => o.key)).toEqual(before.offices.map((o) => o.key));
    // Each moved board keeps every value the single file wrote; only the values the file left
    // empty are filled: partisan (R.C. 3505.04), pay set by the board (R.C. 3313.12) and, for the
    // five-member boards, residency (R.C. 3313.01); and the statute pass's powers and term start,
    // which the statute pass block checks.
    before.offices.forEach((office, i) => {
      const moved = after.offices[i];
      expect(office.partisan).toBeNull();
      expect(office.pay).toBeNull();
      expect(office.eligibility).toEqual([]);
      expect(office.powers).toEqual([]);
      expect(office.term_start).toBeUndefined();
      expect({
        ...moved,
        partisan: null,
        pay: null,
        eligibility: [],
        powers: [],
        placeholder: office.placeholder,
        seat_count_known: office.seat_count_known,
        elected_in_part: office.elected_in_part,
      }).toEqual({
        ...office,
        term_start: moved?.term_start,
      });
      expect(moved?.partisan?.value).toBe(false);
      expect(moved?.partisan?.citation).toBe('R.C. 3505.04');
      expect(moved?.pay).toMatchObject({ local: true, set_by: 'school_board' });
    });
    expect(after.offices[0]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['residency', 'R.C. 3313.01'],
    ]);
    expect(after.offices[1]?.eligibility.map((e) => [e.kind, e.citation])).toEqual([
      ['residency', 'Ohio Secretary of State, 2027 Ohio Candidate Requirement Guide'],
      ['registered_voter', 'Ohio Secretary of State, 2027 Ohio Candidate Requirement Guide'],
    ]);
    // No other entry of the single file has an office type of this family.
    const schoolTypes = new Set([
      'school-board',
      'community-college-board',
      'state-education-board',
      'school-superintendent',
      'university-regent',
    ]);
    expect(
      templateOfficeEntries(single)
        .filter(({ entry }) => schoolTypes.has(entry.office_type))
        .map(({ entry }) => entry.key),
    ).toEqual(['board-of-education', 'city-board-of-education']);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types.map((type) => [type.key, type.elected.value]),
    ).toEqual(
      expect.arrayContaining([
        ['school-district', true],
        ['non-operating-school-district', true],
        ['joint-vocational-school-district', false],
        ['community-college-district', false],
      ]),
    );
  });

  it('each saved unit expands to its offices', () => {
    // Local and exempted village boards: five members elected at large (R.C. 3313.01).
    expect(own(COLDWATER)).toEqual([
      ['school-board', 'Coldwater Exempted Village School District Board of Education', 5, false],
    ]);
    // A local district whose name carries its former name: its own entry, the same five members.
    expect(own(EDISON)).toEqual([
      [
        'school-board',
        'Edison Local (formerly Berlin-Milan) School District Board of Education',
        5,
        false,
      ],
    ]);
    // A non-operating local district still has its elected board of five (R.C. 3313.01).
    expect(own(MIDDLE_BASS)).toEqual([
      ['school-board', 'Middle Bass Local School District Board of Education', 5, false],
    ]);
    // A city board's size is a range by population (R.C. 3313.02): the board's placeholder.
    expect(own(CELINA)).toEqual([
      ['school-board', 'Celina City School District Board of Education', 1, false],
    ]);
    // Joint vocational boards are appointed by the member boards (R.C. 3311.19(C)(2)), community
    // college trustees by the county commissioners and the governor (R.C. 3354.05(A)): no office.
    expect(officesOf(run, POLARIS)).toEqual([]);
    expect(officesOf(run, TRI_C)).toEqual([]);
    // The municipal district matches no entry of its elected type: the unit's placeholder office
    // of PIPE-expand step 3 (its board is appointed by the mayor, R.C. 3311.71; family record).
    expect(own(CLEVELAND)).toEqual([
      ['school-board', 'Cleveland Municipal School District', 1, true],
    ]);
  });

  it('the boards are nonpartisan, paid as each board resolves, four-year terms', () => {
    const coldwater = officeTitled('Coldwater Exempted Village School District Board of Education');
    expect(coldwater.partisan).toBe(false);
    expect(coldwater.term_years).toBe(4);
    expect(coldwater.body_size).toBe(5);
    expect(coldwater.pay_annual_cents).toBeNull();
    const celina = officeTitled('Celina City School District Board of Education');
    expect(celina.partisan).toBe(false);
    expect(celina.term_years).toBeNull();
    expect(officeTitled('Cleveland Municipal School District').partisan).toBeNull();
  });

  it('elected school boards receive odd-year general elections while unscheduled appointed boards stay blank', () => {
    for (const title of [
      'Coldwater Exempted Village School District Board of Education',
      'Edison Local (formerly Berlin-Milan) School District Board of Education',
      'Middle Bass Local School District Board of Education',
    ]) {
      expect(
        electionsOf(run, officeTitled(title).slug).map((e) => e.election_date),
        title,
      ).toEqual(['2025-11-04', '2027-11-02', '2029-11-06']);
    }
    expect(electionsOf(run, officeTitled('Cleveland Municipal School District').slug)).toEqual([]);
  });

  it('the city board placeholder is elected at each odd-year general', () => {
    // The placeholder entry names `oh_school` and no term, so each odd-numbered year's general of
    // R.C. 3501.01(B) in the window: the first Tuesday after the first Monday in November of 2025,
    // 2027 and 2029.
    const celina = officeTitled('Celina City School District Board of Education');
    expect(electionsOf(run, celina.slug).map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
  });
});

describe('Ohio statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of Cuyahoga, Erie, Mercer and Ottawa counties.
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: ohRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'oh'));
    entries = new Map(
      [
        ...template.government_types.flatMap((g) => g.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => [o.key, o]),
    );
  }, 120_000);

  /** The expansion keeps rows in source-key order; the cases compare them by power id. */
  function byPower(a: readonly unknown[], b: readonly unknown[]): number {
    return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
  }

  function mergedOffice(title: string) {
    const found = merged.expand.offices.find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  function powersOf(title: string) {
    const office = mergedOffice(title);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  function listed(key: string) {
    return (entries.get(key)?.powers ?? [])
      .map((p) => [p.power, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  const BOARDS = [
    'Coldwater Exempted Village School District Board of Education',
    'Edison Local (formerly Berlin-Milan) School District Board of Education',
    'Middle Bass Local School District Board of Education',
  ] as const;

  it('statute powers carry their quotes', () => {
    // Management and control (R.C. 3313.47), the board's approval of a community reinvestment
    // area agreement (R.C. 3735.671(A)(1)), the levy above the ten-mill limitation that the
    // electors approve (R.C. 5705.21(A)) and the teachers' salary schedule (R.C. 3317.14), on every
    // elected board of the fragment.
    for (const key of OWN_KEYS) {
      expect(
        entries.get(key)?.powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual([
        ['school-governance', 3, `${ORC}3313.47`, 'R.C. 3313.47'],
        ['school-tax-abatements', 2, `${ORC}3735.671`, 'R.C. 3735.671(A)(1)'],
        ['property-tax-levy', 2, `${ORC}5705.21`, 'R.C. 5705.21(A)'],
        ['public-employee-bargaining', 2, `${ORC}3317.14`, 'R.C. 3317.14'],
        [
          'public-fund-investment',
          2,
          `${ORC}135.142`,
          'R.C. 135.142(A), two-thirds vote for eligible interim investments subject to statutory limits',
        ],
      ]);
    }
    expect(powersOf(BOARDS[0])).toEqual(listed('board-of-education'));
    expect(powersOf(BOARDS[1])).toEqual(listed('edison-local-board-of-education'));
    expect(powersOf(BOARDS[2])).toEqual(listed('non-operating-board-of-education'));
    expect(powersOf(BOARDS[0]).find((p) => p[0] === 'public-fund-investment')?.[2]).toContain(
      'by a two-thirds vote of its members, may authorize the treasurer',
    );
    expect(powersOf(BOARDS[0]).find((p) => p[0] === 'school-governance')?.[2]).toBe(
      'Each city, exempted village, or local board of education shall have the management and control of all of the public schools of whatever name or character that it operates in its respective district.',
    );
  });

  it('a placeholder office carries no power rows though its entry quotes the statute', () => {
    // PIPE-expand step 2: the city board's placeholder (R.C. 3313.02 gives only ranges) has no
    // powers until its seats are known; nor has the unit placeholder of the appointed Cleveland board.
    const celina = mergedOffice('Celina City School District Board of Education');
    expect(celina.placeholder).toBe(false);
    expect(celina.seat_count_known).toBe(false);
    expect(powersOf('Celina City School District Board of Education').length).toBeGreaterThan(0);
    expect(mergedOffice('Cleveland Municipal School District').placeholder).toBe(true);
    expect(powersOf('Cleveland Municipal School District')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // R.C. 3313.09: "The terms of office of members of each board of education shall begin on the
    // first day of January after their election".
    const rule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const termStarts = merged.template.template.government_types
      .filter((g) => g.kind === 'school_district')
      .flatMap((g) => g.offices.map((o) => [o.key, o.term_start?.value, o.term_start?.citation]));
    expect(termStarts).toEqual([
      ['board-of-education', rule, 'R.C. 3313.09'],
      ['city-board-of-education', rule, 'R.C. 3313.09'],
      ['edison-local-board-of-education', rule, 'R.C. 3313.09'],
      ['non-operating-board-of-education', rule, 'R.C. 3313.09'],
    ]);
    // A board elected at the odd-year general of 2025 takes office on 2026-01-01.
    expect(termStartDate(rule, 2025)).toBe('2026-01-01');
  });

  it('school pay and ceilings', async () => {
    // R.C. 3313.12(B) caps a member's pay ($125 a meeting attended, $5,000 a year) and leaves the
    // amount to the board's resolution: the template's pay stays local, so no pay and no ceiling
    // is stored as pay (D-317, O-C).
    expect(entries.get('board-of-education')?.pay).toMatchObject({
      local: true,
      set_by: 'school_board',
    });
    for (const title of BOARDS) {
      const office = mergedOffice(title);
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_annual_cents],
        title,
      ).toEqual([null, null, null, null]);
    }
    // The ceiling is the statute pay file's entry, joined to a board office as stage 4 joins it.
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const file = await readStatutePayFile(STATUTE_PAY, officeTypeIds);
    const statute: StatutePayRow[] = file.entries.map((entry) => ({
      ...entry,
      state: 'OH',
      grounded: {
        pay_max: { grounded: true, checked_at: NOW.toISOString(), reason: 'grounded' as const },
      },
    }));
    const draft = (unitName: string, placeholder: boolean): DraftOfficeForPay => ({
      source_key: `fixture:${unitName}`,
      jurisdiction_key: COLDWATER,
      jurisdiction_kind: 'school_district',
      special_district_function: null,
      unit_name: unitName,
      population: null,
      office_type_id: 'school-board',
      title: `${unitName} Board of Education`,
      placeholder,
    });
    const coldwater = officePay({
      office: draft('Coldwater Exempted Village School District', false),
      template: [],
      county: null,
      inputs: { register: [], statute },
      now: NOW,
    });
    expect([
      coldwater.columns.pay_kind,
      coldwater.columns.pay_max_cents,
      coldwater.columns.pay_max_period,
      coldwater.columns.pay_max_annual_cents,
    ]).toEqual([null, 12_500, 'meeting', 500_000]);
    expect(coldwater.meta['pay_max_cents']?.source_url).toBe(`${ORC}3313.12`);
    expect(coldwater.meta['pay_max_cents']?.quote).toContain(
      'such compensation shall not exceed one hundred twenty-five dollars per member for meetings attended.',
    );
    // A placeholder office (the city board) carries neither pay nor a maximum.
    const celina = officePay({
      office: draft('Celina City School District', true),
      template: [],
      county: null,
      inputs: { register: [], statute },
      now: NOW,
    });
    expect([celina.columns.pay_kind, celina.columns.pay_max_cents]).toEqual([null, null]);
  });

  it('Ohio elects 11 State Board of Education districts and no superintendent, regent or college trustee', () => {
    // Superintendents are appointed by their boards (R.C. 3319.01), the superintendent of public
    // instruction by the state board (Ohio Const. art. VI, sec. 4), university trustees by the
    // governor (R.C. 3335.02), and community college trustees by the commissioners and the
    // governor (R.C. 3354.05(A)). The State Board of Education has 11 elected districts and 8
    // governor-appointed members (R.C. 3301.01(A)); only the 11 elected districts are modeled.
    const notElected = new Set([
      'school-superintendent',
      'university-regent',
      'community-college-board',
    ]);
    expect([...entries.values()].filter((o) => notElected.has(o.office_type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => notElected.has(o.office_type_id))).toEqual([]);
    const sboe = merged.expand.offices.filter((o) => o.office_type_id === 'state-education-board');
    expect(sboe).toHaveLength(11);
    expect(
      sboe.every((o) => o.partisan === false && o.term_years === 4 && o.body_size === 19),
    ).toBe(true);
  });
});
