// Utah's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of Salt Lake and Daggett counties with the family's own rules part. Every expected
// value below is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { utRules } from '@citizenrun/rules/states/ut';
import { utSchoolsPart } from '@citizenrun/rules/states/ut/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ut', 'schools');
const MERGED = join(repoRoot(), 'data', 'templates', 'ut');
const XCODE = 'https://le.utah.gov/xcode/';
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const SALT_LAKE_CITY = 'census:211088'; // 03, Salt Lake City School District (Salt Lake)
const DAGGETT = 'census:135925'; // 03, Daggett School District (Daggett)
const STATE = 'state:UT';

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let rules: StateRules;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks.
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
  scratch = await mkdtemp(join(tmpdir(), 'ut-schools-'));
  const templatePath = join(scratch, 'ut.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'UT',
    holidays: (year) => ({ state: 'UT', year, holidays: federalHolidays(year) }),
    parts: [utSchoolsPart, stubbedSectionsPart(fragment.template, utSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function elections(title: string) {
  return electionsOf(run, officeTitled(title).slug).map((e) => [e.election_date, e.kind, e.party]);
}

describe('UT school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'UT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment validates with the part, which exports each id it names', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(fragment.text, {
      state: 'UT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    const own = templateOfficeEntries(fragment.template).filter(({ entry }) =>
      entry.schedule.startsWith('ut_school_'),
    );
    expect(new Set(own.map(({ entry }) => entry.schedule))).toEqual(
      new Set(utSchoolsPart.schedules),
    );
    expect(new Set(own.map(({ entry }) => entry.track_set))).toEqual(
      new Set(utSchoolsPart.trackSets),
    );
  });

  it('each saved unit expands to its offices', () => {
    // The board's size follows each district's student count (Utah Code 20A-14-202(1)) and no
    // official source gives it per district: the placeholder entry's office, one per district.
    for (const [key, title] of [
      [SALT_LAKE_CITY, 'Salt Lake City School District Board of Education'],
      [DAGGETT, 'Daggett School District Board of Education'],
    ] as const) {
      expect(
        officesOf(run, key).map((o) => [o.office_type_id, o.title, o.seats, o.placeholder]),
      ).toEqual([['school-board', title, 1, true]]);
    }
    const board = officeTitled('Salt Lake City School District Board of Education');
    expect(board.partisan).toBe(false);
    expect(board.term_years).toBeNull();
    expect(board.district_key).toBe('tiger:unsd:4900870');
  });

  it('the State Board of Education has one office per district', () => {
    const titles = officesOf(run, STATE)
      .filter((o) => o.office_type_id === 'state-education-board')
      .map((o) => o.title)
      .sort();
    const want = Array.from(
      { length: 15 },
      (_, i) => `State Board of Education, District ${String(i + 1)}`,
    ).sort();
    expect(titles).toEqual(want);
    const seven = officeTitled('State Board of Education, District 7');
    expect([seven.seats, seven.body_size, seven.term_years, seven.partisan]).toEqual([
      1,
      15,
      4,
      true,
    ]);
    expect(seven.district_key).toBe('parent_fallback:state:UT:district-7');
  });

  it('elections follow the schedules', () => {
    // Each regular primary (fourth Tuesday in June) and general (first Tuesday after the first
    // Monday in November) of the even years in the window: 2026 and 2028.
    expect(elections('Salt Lake City School District Board of Education')).toEqual([
      ['2026-06-23', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-06-27', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // District 1 is in the 2022 group (Utah Code 20A-14-103(1)(a)(i)): 2026; District 3 in the
    // 2024 group: 2028. Each party's primary, then the general.
    expect(elections('State Board of Education, District 1')).toEqual([
      ['2026-06-23', 'primary', 'democratic'],
      ['2026-06-23', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-06-25', 'primary', 'democratic'],
      ['2030-06-25', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    expect(elections('State Board of Education, District 3')).toEqual([
      ['2028-06-27', 'primary', 'democratic'],
      ['2028-06-27', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('the filing tracks are the part rules', () => {
    const board = electionsOf(
      run,
      officeTitled('Salt Lake City School District Board of Education').slug,
    );
    const primary2028 = board.find((e) => e.election_date === '2028-06-27');
    expect(primary2028).toBeDefined();
    // 2028: 1 January is a Saturday, so Monday the 3rd to Friday the 7th.
    expect(
      tracksOf(run, primary2028?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['nonpartisan', '2028-01-03', '2028-01-07']]);
  });
});

describe('Utah statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of Salt Lake (49035) and Daggett (49009) counties and the state.
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: utRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'ut'));
    entries = new Map(
      [...template.government_types.flatMap((g) => g.offices), ...template.statewide].map((o) => [
        o.key,
        o,
      ]),
    );
  }, 120_000);

  function mergedOffice(jurisdictionKey: string, title: string) {
    const office = officesOf(merged, jurisdictionKey).find((o) => o.title === title);
    expect(office, title).toBeDefined();
    return office;
  }

  function powerRows(slug: string | undefined) {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  function listed(key: string) {
    return (entries.get(key)?.powers ?? []).map((p) => [
      p.power,
      p.relevance,
      p.quote,
      p.source_url,
    ]);
  }

  it('statute powers carry their quotes', () => {
    // Utah Code 53E-3-401(2) for each of the fifteen State Board of Education seats: the board's
    // control is general, the funding rules the Legislature's, so the national default's 2 stands.
    const stateBoard = [
      [
        'state-education-policy',
        2,
        "The state board has general control and supervision of the state's public education system.",
        `${XCODE}Title53E/Chapter3/C53E-3-S401_2026050620260506.html`,
      ],
    ];
    for (let n = 1; n <= 15; n += 1) {
      expect(listed(`state-board-of-education-district-${String(n)}`), String(n)).toEqual(
        stateBoard,
      );
    }
    for (const n of [1, 7, 15]) {
      const office = mergedOffice(STATE, `State Board of Education, District ${String(n)}`);
      expect(powerRows(office?.slug)).toEqual(stateBoard);
    }
    // The budget (53G-7-303), tax increment (17C-5-204), levy (53F-8-302) and bargaining
    // (53G-11-207) sections for every local board of education.
    expect(listed('local-board-of-education').map((p) => [p[0], p[1], p[3]])).toEqual([
      ['school-governance', 3, `${XCODE}Title53G/Chapter7/C53G-7-S303_2025110620251206.html`],
      ['school-tax-abatements', 2, `${XCODE}Title17C/Chapter5/C17C-5-S204_2019051420190514.html`],
      ['property-tax-levy', 2, `${XCODE}Title53F/Chapter8/C53F-8-S302_2018050820180508.html`],
      [
        'public-employee-bargaining',
        2,
        `${XCODE}Title53G/Chapter11/C53G-11-S207_2019051420190514.html`,
      ],
    ]);
    expect(listed('local-board-of-education')[0]?.[2]).toBe(
      'For a school district, before June 30 of each year, a local school board shall adopt a budget and make appropriations for the next fiscal year.',
    );
    // The local board is a `placeholder: true` entry: its office in each district is a placeholder,
    // which carries no powers (PIPE-expand step 2), so the statute's list stays in the template.
    for (const [key, title] of [
      [SALT_LAKE_CITY, 'Salt Lake City School District Board of Education'],
      [DAGGETT, 'Daggett School District Board of Education'],
    ] as const) {
      const board = mergedOffice(key, title);
      expect(board?.placeholder).toBe(true);
      expect(powerRows(board?.slug)).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    const local = merged.template.template.government_types
      .find((g) => g.key === 'school-district')
      ?.offices.find((o) => o.key === 'local-board-of-education');
    // Utah Code 20A-14-203(2)(a): "four years, beginning on the first Monday in January after the
    // election".
    expect(local?.term_start?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    });
    expect(local?.term_start?.citation).toBe('Utah Code 20A-14-203(2)(a)');
    if (local?.term_start) {
      // 1 January 2027 is a Friday; 1 January 2029 is itself a Monday.
      expect(termStartDate(local.term_start.value, 2026)).toBe('2027-01-04');
      expect(termStartDate(local.term_start.value, 2028)).toBe('2029-01-01');
    }
    // No section read fixes the State Board of Education's day (20A-14-103, 20A-14-104.1,
    // 53E-3-201): no rule.
    for (const entry of merged.template.template.statewide.filter(
      (o) => o.office_type === 'state-education-board',
    )) {
      expect(entry.term_start, entry.key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // Utah Code 53G-4-204(1): each board pays its members by schedules it adopts itself, with no
    // statutory amount or maximum, so the entry keeps `{ local: true }` and no office has a figure.
    expect(entries.get('local-board-of-education')?.pay).toEqual({ local: true });
    for (const [key, title] of [
      [SALT_LAKE_CITY, 'Salt Lake City School District Board of Education'],
      [DAGGETT, 'Daggett School District Board of Education'],
      [STATE, 'State Board of Education, District 7'],
    ] as const) {
      const office = mergedOffice(key, title);
      expect(
        [
          office?.pay_kind,
          office?.pay_amount_cents,
          office?.pay_period,
          office?.pay_max_cents,
          office?.pay_max_period,
        ],
        title,
      ).toEqual([null, null, null, null, null]);
    }
    // The State Board's salary follows the Legislature's (53E-3-202(1), 36-2-3(4)): $301 per
    // authorized day per the 2026 Legislative Compensation Commission report.
    expect(entries.get('state-board-of-education-district-7')?.pay).toEqual({
      kind: 'per_meeting',
      amount_cents: 30100,
      period: 'meeting',
      source_url: 'https://le.utah.gov/interim/2026/pdf/00000488.pdf',
      quote:
        'Utah’s state legislators receive a daily salary of $301 per day for all authorized legislative days',
      citation:
        'Utah Code §§ 53E-3-202(1), 36-2-3(4) (State Board of Education members receive the same daily meeting salary as legislators); Utah Legislative Compensation Commission, 2026 report, pp. 7, 62',
    });
  });
});
