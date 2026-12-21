// Kentucky's school and education boards fragment (D-950, D-951): checked alone and expanded over
// saved units of Boyle and Jefferson counties with the family's rules part. Every expected value
// below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { kyRules } from '@citizenrun/rules/states/ky';
import { kySchoolsPart } from '@citizenrun/rules/states/ky/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ky', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ky', 'schools');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

/** This family's office keys, in the fragment's order. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'county-board-of-education',
  'independent-board-of-education',
  'jefferson-county-board-of-education-division-1',
  'jefferson-county-board-of-education-division-2',
  'jefferson-county-board-of-education-division-3',
  'jefferson-county-board-of-education-division-4',
  'jefferson-county-board-of-education-division-5',
]);

const BOYLE = 'census:116666'; // Boyle County School District, unit type 5, level 03
const DANVILLE = 'census:116667'; // Danville Independent School District (Boyle), level 03
const JEFFERSON = 'census:179668'; // Jefferson County School District, the large school district
const ANCHORAGE = 'census:203224'; // Anchorage Independent School District (Jefferson), level 01

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;
let rules: StateRules;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, part: StateRulesPart): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !part.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !part.trackSets.includes(id)),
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
  scratch = await mkdtemp(join(tmpdir(), 'ky-schools-'));
  const templatePath = join(scratch, 'ky.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'KY',
    holidays: (year) => ({ state: 'KY', year, holidays: federalHolidays(year) }),
    parts: [kySchoolsPart, stubbedSectionsPart(fragment.template, kySchoolsPart)],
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

function electionDates(title: string): readonly (readonly [string, string, string | null])[] {
  return electionsOf(run, officeTitled(title).slug).map(
    (e) => [e.election_date, e.kind, e.party] as const,
  );
}

describe('KY school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'KY' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key)).toEqual([...OWN_KEYS]);
    expect([...new Set(entries.map((entry) => entry.schedule))]).toEqual(kySchoolsPart.schedules);
    expect([...new Set(entries.map((entry) => entry.track_set))]).toEqual(kySchoolsPart.trackSets);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.unit_type_codes, type.school_levels]),
    ).toEqual([['school-district', true, null, null]]);
  });

  it('each saved unit expands to its offices', () => {
    // A county district other than Jefferson's: five divisions (KRS 160.210(2)), one member each.
    expect(own(BOYLE)).toEqual([
      [
        'school-board',
        'Boyle County School District Board of Education Member, Division 1',
        1,
        false,
      ],
      [
        'school-board',
        'Boyle County School District Board of Education Member, Division 2',
        1,
        false,
      ],
      [
        'school-board',
        'Boyle County School District Board of Education Member, Division 3',
        1,
        false,
      ],
      [
        'school-board',
        'Boyle County School District Board of Education Member, Division 4',
        1,
        false,
      ],
      [
        'school-board',
        'Boyle County School District Board of Education Member, Division 5',
        1,
        false,
      ],
    ]);
    // An independent district: five members at large (KRS 160.160(2), 160.210(1)).
    expect(own(DANVILLE)).toEqual([
      ['school-board', 'Danville Independent School District Board of Education', 5, false],
    ]);
    // The large school district: the five divisions of KRS 160.211, one entry each.
    expect(own(JEFFERSON)).toEqual([
      [
        'school-board',
        'Jefferson County School District Board of Education Member, Division 1',
        1,
        false,
      ],
      [
        'school-board',
        'Jefferson County School District Board of Education Member, Division 2',
        1,
        false,
      ],
      [
        'school-board',
        'Jefferson County School District Board of Education Member, Division 3',
        1,
        false,
      ],
      [
        'school-board',
        'Jefferson County School District Board of Education Member, Division 4',
        1,
        false,
      ],
      [
        'school-board',
        'Jefferson County School District Board of Education Member, Division 5',
        1,
        false,
      ],
    ]);
    // An elementary-only independent district is a school district all the same (school_levels null).
    expect(own(ANCHORAGE)).toEqual([
      ['school-board', 'Anchorage Independent School District Board of Education', 5, false],
    ]);
    const office = officeTitled('Danville Independent School District Board of Education');
    // The nonpartisan ballot (KRS 160.250(1)), four-year terms (160.200(1)), five members
    // (160.160(2)); a per diem of $150 a meeting (160.280(1)) gives no annual figure.
    expect(office.partisan).toBe(false);
    expect(office.term_years).toBe(4);
    expect(office.body_size).toBe(5);
    expect(office.pay_annual_cents).toBeNull();
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 2026-12-14 (2025-11-09) to 1,095 days after
    // (2029-12-13): the November regular elections of 2026 and 2028 (KRS 160.200(1)).
    for (const title of [
      'Danville Independent School District Board of Education',
      'Anchorage Independent School District Board of Education',
    ]) {
      expect(electionDates(title), title).toEqual([
        ['2026-11-03', 'general', null],
        ['2028-11-07', 'general', null],
      ]);
    }
    // 2026 Ky. Acts ch. 154, sec. 17: all five Jefferson divisions in 2026; Divisions Four and
    // Five first for two years, so again in 2028.
    for (const n of [1, 2, 3]) {
      const title = `Jefferson County School District Board of Education Member, Division ${String(n)}`;
      expect(electionDates(title), title).toEqual([['2026-11-03', 'general', null]]);
    }
    for (const n of [4, 5]) {
      const title = `Jefferson County School District Board of Education Member, Division ${String(n)}`;
      expect(electionDates(title), title).toEqual([
        ['2026-11-03', 'general', null],
        ['2028-11-07', 'general', null],
      ]);
    }
    // A county division's years are its district's own: no result anchors one in the saved units.
    for (const n of [1, 2, 3, 4, 5]) {
      const title = `Boyle County School District Board of Education Member, Division ${String(n)}`;
      expect(electionDates(title), title).toEqual([]);
    }
  });

  it('the 2028 window comes from the part', () => {
    // The first Monday in November 2027 is November 1, so filing opens Wednesday November 3; the
    // first Monday in June 2028 is June 5, so petitions close at 4 p.m. on Tuesday June 6 with the
    // county clerk (KRS 118.365(2), (8)). 2028 is a presidential year: the first Tuesday in
    // September is the 5th, the Friday after the 8th, the Monday after that the 11th
    // (KRS 117.265(2), 118.215(1)(c)).
    const office = officeTitled('Danville Independent School District Board of Education');
    const election = electionsOf(run, office.slug).find((e) => e.election_date === '2028-11-07');
    expect(election).toBeDefined();
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === election?.source_key);
    expect(
      tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time, t.where_to_file]),
    ).toEqual([
      ['nonpartisan', '2027-11-03', '2028-06-06', '16:00', 'the county clerk'],
      ['write_in', '2027-11-03', '2028-09-11', '16:00', null],
    ]);
  });
});

// D-942: the statute pass on the merged folder with the registered module, over the same saved
// units. Every expected row is written by hand from the Kentucky Revised Statutes as the
// Legislative Research Commission publishes each section.
const MERGED = join(repoRoot(), 'data', 'templates', 'ky');
const KRS = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string, quote: string];

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** KRS 160.290(1): the board administers its schools, appoints the superintendent and fixes pay. */
const ADMINISTRATION =
  'Each board shall exercise generally all powers prescribed by law in the administration of its public school system, appoint the superintendent of schools, and fix the compensation of employees.';

/** Every board's list: the levy is within the limits of KRS 160.470. */
const BOARD_POWERS: readonly PowerRow[] = [
  [
    'property-tax-levy',
    2,
    `${KRS}57652`,
    "All school taxes shall be levied by the board of education of each school district. The tax-levying authority shall levy an ad valorem tax within the limits prescribed in KRS 160.470, which will obtain for the school district the amount of money needed as shown in the district's working budget submitted under KRS 160.461.",
  ],
  ['public-employee-bargaining', 2, `${KRS}3700`, ADMINISTRATION],
  ['school-governance', 3, `${KRS}3700`, ADMINISTRATION],
];

/** The school and education office types no Kentucky voter elects. */
const NOT_ELECTED: readonly string[] = [
  'community-college-board',
  'school-superintendent',
  'state-education-board',
  'university-regent',
];

/** One office of each kind of board: a county division, two independent districts, Jefferson's. */
const BOARDS: readonly string[] = [
  'Boyle County School District Board of Education Member, Division 3',
  'Danville Independent School District Board of Education',
  'Anchorage Independent School District Board of Education',
  'Jefferson County School District Board of Education Member, Division 5',
];

describe('Kentucky statute pass, school', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: kyRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntries(): OfficeEntry[] {
    return merged.template.template.government_types
      .filter((t) => t.kind === 'school_district')
      .flatMap((t) => t.offices)
      .filter((o) => OWN_KEYS.has(o.key));
  }

  function mergedOffice(title: string) {
    const found = merged.expand.offices.filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return office;
  }

  function mergedPowers(title: string): PowerRow[] {
    const slug = mergedOffice(title).slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? '', p.quote ?? '']),
    );
  }

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(MERGED);
    expect(text).toContain('KRS 160.460(1)');
    expect(mergedEntries().map((o) => o.key)).toEqual([...OWN_KEYS]);
  });

  it('statute powers carry their quotes', () => {
    // Every entry of the family carries the same three rows, each quoted from its section.
    for (const entry of mergedEntries()) {
      expect(
        byPower(entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.quote])),
        entry.key,
      ).toEqual(BOARD_POWERS);
      expect(
        entry.powers.map((p) => p.citation),
        entry.key,
      ).toEqual(['KRS 160.290(1)', 'KRS 160.460(1)', 'KRS 160.290(1)']);
    }
    for (const title of BOARDS) {
      expect(mergedPowers(title), title).toEqual(BOARD_POWERS);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    // Governance, the levy and the workers' pay are carried at the statute's relevance; the
    // abatement default is not, since no section of chapter 160 read grants the board a say on one.
    const defaults = (await loadRelevanceDefaults(repoRoot())).get('school-board');
    expect(defaults?.get('school-tax-abatements')).toBe(2);
    for (const title of BOARDS) {
      expect(
        mergedPowers(title).map((row) => row[0]),
        title,
      ).not.toContain('school-tax-abatements');
    }
  });

  it('terms start as the law says', () => {
    // KRS 160.200(2): the terms expire, so the new ones begin, on the first Monday in January
    // after the November election.
    for (const entry of mergedEntries()) {
      expect(entry.term_start, entry.key).toEqual({
        value: { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
        source_url: `${KRS}56916`,
        quote:
          'to fill the membership of the boards of education for the terms that will expire on the first Monday in January following',
        citation: 'KRS 160.200(2)',
      });
    }
  });

  it('school and district pay and ceilings', () => {
    // KRS 160.280(1): no salary, a per diem of $150 for each meeting day attended. Its yearly
    // ceiling of $6,000 belongs in the statute pay file, not the template, so it is not asserted.
    for (const title of BOARDS) {
      const office = mergedOffice(title);
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_annual_cents],
        title,
      ).toEqual(['per_meeting', 15000, 'meeting', null]);
    }
    for (const entry of mergedEntries()) {
      expect(entry.pay, entry.key).toEqual({
        kind: 'per_meeting',
        amount_cents: 15000,
        period: 'meeting',
        source_url: `${KRS}49406`,
        quote:
          'members of boards of education may receive, for each day a regular or special meeting is attended, a per diem of one hundred fifty dollars ($150) and their actual expenses',
        citation: 'KRS 160.280(1)',
      });
    }
  });

  it('no superintendent, regent or other school office of this family is elected', () => {
    // KRS 160.350(1) (the board appoints the superintendent), 156.029(1) (the Governor the state
    // board), 164.321 (the regents of the regional universities and of the community and technical
    // college system), 164.131 and 164.821 (the trustees of the two research universities).
    const types = new Set(
      templateOfficeEntries(merged.template.template).map(({ entry }) => entry.office_type),
    );
    expect(NOT_ELECTED.filter((type) => types.has(type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => NOT_ELECTED.includes(o.office_type_id))).toEqual([]);
  });
});
