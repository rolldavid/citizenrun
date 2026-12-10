// West Virginia's school and education boards fragment (D-950, D-951): checked alone, and expanded
// over saved units of Kanawha and Wirt counties with the family's rules part. Every expected value
// below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { wvRules } from '@citizenrun/rules/states/wv';
import { wvSchoolsPart } from '@citizenrun/rules/states/wv/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wv', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wv', 'schools');
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set(['board-of-education']);

const KANAWHA = 'census:203861'; // 03, Kanawha County School District (54039)
const WIRT = 'census:115020'; // 03, Wirt County School District (54105)
const KANAWHA_TITLE = 'Kanawha County School District Board of Education';
const WIRT_TITLE = 'Wirt County School District Board of Education';

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, own: StateRulesPart): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !own.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !own.trackSets.includes(id)),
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
  scratch = await mkdtemp(join(tmpdir(), 'wv-schools-'));
  const templatePath = join(scratch, 'wv.yaml');
  await writeFile(templatePath, fragment.text);
  const rules = composeStateRules({
    state: 'WV',
    holidays: (year) => ({ state: 'WV', year, holidays: [] }),
    parts: [wvSchoolsPart, stubbedSectionsPart(fragment.template, wvSchoolsPart)],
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

describe('WV school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'WV' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("the part's ids are the ones the fragment names", async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of wvSchoolsPart.schedules) {
      expect(text.includes(`schedule: '${id}'`), id).toBe(true);
    }
    for (const id of wvSchoolsPart.trackSets) {
      expect(text.includes(`track_set: '${id}'`), id).toBe(true);
    }
    const named = templateOfficeEntries(fragment.template)
      .filter(({ entry }) => OWN_KEYS.has(entry.key))
      .map(({ entry }) => [entry.key, entry.office_type, entry.schedule, entry.track_set]);
    expect(named).toEqual([
      ['board-of-education', 'school-board', 'wv_school_board', 'wv_school_nonpartisan'],
    ]);
  });

  it('the school district type is elected, with no statewide entry of this family', () => {
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    const type = fragment.template.government_types.find((t) => t.key === 'school-district');
    expect(type?.elected.value).toBe(true);
    expect(type?.elected.citation).toBe('W. Va. Code § 18-5-1');
    expect(type?.school_levels).toEqual(['03 - ELEMENTARY AND SECONDARY']);
    // The State Board of Education, the State Superintendent and the boards of governors are
    // appointed (W. Va. Code 18-2-1, 18-3-1, 18B-2A-1): no statewide office of this family.
    const types = new Set(['state-education-board', 'school-superintendent', 'university-regent']);
    expect(
      templateOfficeEntries(fragment.template).filter(({ entry }) => types.has(entry.office_type)),
    ).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    // W. Va. Code 18-5-1: five members elected at large by the county's voters.
    expect(own(KANAWHA)).toEqual([['school-board', KANAWHA_TITLE, 5, false]]);
    expect(own(WIRT)).toEqual([['school-board', WIRT_TITLE, 5, false]]);
  });

  it('a board of education has its seats at large', () => {
    for (const [unit, title] of [
      [KANAWHA, KANAWHA_TITLE],
      [WIRT, WIRT_TITLE],
    ] as const) {
      const office = officeTitled(title);
      const district = units.districts.find((d) => d.source_key === office.district_key);
      // The board sits on the school district's own district, not on a ward or a fallback.
      expect(district?.jurisdiction_key, title).toBe(unit);
      expect(office.district_key.startsWith('parent_fallback:'), title).toBe(false);
      expect(office.body_size, title).toBe(5);
      expect(office.term_years, title).toBe(4);
      expect(office.partisan, title).toBe(false);
      expect(office.placeholder, title).toBe(false);
    }
  });

  it('a board elected in turn with no cited split is elected at each regular primary, seats up unknown', () => {
    // Each board elects some of its five members at every regular primary (W. Va. Code 18-5-1b),
    // with four-year terms, but the Code gives no county's split, so the entry has no stagger
    // group and is marked elected in part (D-993 item 1): each regular primary in the window is
    // the board's election, on the second Tuesday of May (12 May 2026, 9 May 2028; § 3-5-1), and
    // the seats up next read "not known yet".
    for (const title of [KANAWHA_TITLE, WIRT_TITLE]) {
      const office = officeTitled(title);
      const elections = electionsOf(run, office.slug);
      expect(
        elections.map((e) => [e.election_date, e.kind, e.party]),
        title,
      ).toEqual([
        ['2026-05-12', 'general', null],
        ['2028-05-09', 'general', null],
      ]);
      expect(office.seats_up_next, title).toBeNull();
      // The certificate of announcement from the second Monday in January to the last Saturday in
      // January (§ 3-5-7), and the write-in certificate by the 49th day before the election.
      expect(
        elections.map((e) =>
          tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on]),
        ),
        title,
      ).toEqual([
        [
          ['nonpartisan', '2026-01-12', '2026-01-31'],
          ['write_in', null, '2026-03-24'],
        ],
        [
          ['nonpartisan', '2028-01-10', '2028-01-29'],
          ['write_in', null, '2028-03-21'],
        ],
      ]);
    }
  });
});

describe('West Virginia statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units: the state and the Kanawha and Wirt county school districts.
  const MERGED = join(repoRoot(), 'data', 'templates', 'wv');
  const CODE = 'https://code.wvlegislature.gov/';
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: wvRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'wv'));
    entries = new Map(
      [
        ...template.government_types.flatMap((g) => g.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => [o.key, o]),
    );
  }, 120_000);

  function mergedOffice(title: string) {
    const found = merged.expand.offices.find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  /** The expansion keeps rows in source-key order; the cases compare them by power id. */
  function byPower(a: readonly unknown[], b: readonly unknown[]): number {
    return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
  }

  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    // The county board controls and manages the county's schools (18-5-13(a)), imposes the excess
    // levy its voters approve (11-8-16) and fixes teachers' salaries above the state minimums
    // (18A-4-5a(a)). Written by hand from the cited sections.
    const expected = [
      [
        'property-tax-levy',
        2,
        'If at least a majority of voters cast their ballot in favor of the additional levy, the county board of education may impose the additional levy:',
        `${CODE}11-8-16/`,
      ],
      [
        'public-employee-bargaining',
        2,
        'County boards of education in fixing the salaries of teachers shall use at least the state minimum salaries established under the provisions of this article. The board may establish salary schedules which shall be in excess of the state minimums fixed by this article',
        `${CODE}18A-4-5a/`,
      ],
      [
        'school-governance',
        3,
        'Subject to the provisions of this chapter and the rules of the state board, each county board may: (a) Control and manage all of the schools and school interests for all school activities and upon all school property owned or leased by the county, including:',
        `${CODE}18-5-13/`,
      ],
    ];
    expect(
      (entries.get('board-of-education')?.powers ?? [])
        .map((p) => [p.power, p.relevance, p.quote, p.source_url])
        .sort(byPower),
    ).toEqual(expected);
    expect(entries.get('board-of-education')?.powers.map((p) => p.citation)).toEqual([
      'W. Va. Code § 18-5-13(a)',
      'W. Va. Code § 11-8-16',
      'W. Va. Code § 18A-4-5a(a)',
    ]);
    // The entry's list replaces the type's defaults: no school-tax-abatements row, which no section
    // read gives a county board of education.
    expect(powersOf(KANAWHA_TITLE)).toEqual(expected);
    expect(powersOf(WIRT_TITLE)).toEqual(expected);
  });

  it('terms start as the law says', () => {
    // 18-5-1b: "The terms of such members shall begin on July 1, next following the primary
    // election at which they were elected."
    const julyFirst = { month: 7, day: 1, nth_weekday: null, year_offset: 0 };
    expect(entries.get('board-of-education')?.term_start?.value).toEqual(julyFirst);
    expect(entries.get('board-of-education')?.term_start?.source_url).toBe(`${CODE}18-5-1b/`);
    const normalised = merged.template.template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'board-of-education');
    expect(normalised?.term_start?.value).toEqual(julyFirst);
    if (normalised?.term_start) {
      // Elected at the primary of 12 May 2026, a member takes office on 1 July 2026.
      expect(termStartDate(normalised.term_start.value, 2026)).toBe('2026-07-01');
      expect(termStartDate(normalised.term_start.value, 2028)).toBe('2028-07-01');
    }
  });

  it('school and district pay and ceilings', () => {
    // 18-5-4(e): $260 per meeting attended, for at most 40 meetings a fiscal year. The template has
    // no maximum field (the statutory maximum is a statute pay file entry), so no office here has one.
    expect(entries.get('board-of-education')?.pay).toEqual({
      kind: 'per_meeting',
      amount_cents: 26000,
      period: 'meeting',
      source_url: `${CODE}18-5-4/`,
      quote:
        'Board members shall receive compensation at the rate of $260 per meeting attended, unless the Board votes to approve a lower rate, but they may not receive pay for more than 40 meetings in any one fiscal year.',
      citation: 'W. Va. Code § 18-5-4(e)',
    });
    for (const title of [KANAWHA_TITLE, WIRT_TITLE]) {
      const office = mergedOffice(title);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        title,
      ).toEqual(['per_meeting', 26000, 'meeting', null, null]);
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // The county superintendent is appointed by the board (18-4-1(a)), the State Superintendent by
    // the state board (18-3-1), the state board by the Governor (18-2-1), and the boards of
    // governors of the universities and community and technical colleges by the Governor
    // (18B-2A-1): no entry and no office of these types.
    const types = new Set([
      'school-superintendent',
      'university-regent',
      'community-college-board',
      'state-education-board',
    ]);
    expect([...entries.values()].filter((o) => types.has(o.office_type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => types.has(o.office_type_id))).toEqual([]);
  });
});
