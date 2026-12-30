// Illinois's counties fragment, alone (D-950, D-951): checked as a fragment, compared with the
// entries it moved out of data/templates/il.yaml, and expanded over the captured rows of Cook
// County (17031), DeKalb County (17037) and DeKalb township with the state's module composed with
// the counties part. Every expected value is written by hand from the fragment, the cited sections
// and the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ilRules } from '@citizenrun/rules/states/il';
import { ilBaseRules } from '@citizenrun/rules/states/il/base';
import { ilCountiesPart } from '@citizenrun/rules/states/il/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const TEMPLATES = join(repoRoot(), 'data', 'templates');
const FRAGMENT = join(TEMPLATES, 'il', 'counties.yaml');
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
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'il', 'counties');

const COOK_COUNTY = 'census:102545';
const DEKALB_COUNTY = 'census:124840';
const DEKALB_TOWNSHIP = 'census:162841';

const composed = composeStateRules({
  state: 'IL',
  holidays: (year) => ilRules.holidays(year),
  base: ilBaseRules,
  parts: [ilCountiesPart],
});

/**
 * The sections fragmentTemplateForTest takes from the fixture template name the fixture's ids with
 * the state's prefix (il_state_general, il_partisan, ...), which no Illinois module exports. A
 * test-only part declares those ids, and only those, with no contests, so the merged template
 * validates while every id of this fragment must be one the module or the counties part exports.
 */
function withStubbedIds(template: StateTemplate, stubbed: readonly string[]): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...(stubbed.includes('statewide') ? template.statewide : []),
    ...(stubbed.includes('legislature') ? template.legislature : []),
    ...(stubbed.includes('federal') ? Object.values(template.federal) : []),
    ...(stubbed.includes('special_districts')
      ? template.special_districts.flatMap((block) => block.offices)
      : []),
    ...(stubbed.includes('party_committee') ? template.party_committee.offices : []),
  ];
  const schedules = [...new Set(offices.map((o) => o.schedule))].filter(
    (id) => !composed.schedules.includes(id),
  );
  const trackSets = [...new Set(offices.map((o) => o.track_set))].filter(
    (id) => !composed.trackSets.includes(id),
  );
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules,
    trackSets,
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'IL',
    holidays: (year) => ilRules.holidays(year),
    base: ilBaseRules,
    parts: [ilCountiesPart, stubs],
  });
}

let rules: StateRules;

/** This family's office keys: the entries it moved and the ones it added. */
const MOVED_COUNTY_KEYS = [
  'sheriff',
  'county-clerk',
  'county-treasurer',
  'states-attorney',
  'recorder',
  'cook-county-board',
  'county-board',
];
const ADDED_COUNTY_KEYS = [
  'clerk-of-circuit-court',
  'county-auditor',
  'cook-board-president',
  'cook-county-assessor',
  'cook-board-of-review-1',
  'cook-board-of-review-2',
  'cook-board-of-review-3',
  'coroner',
];
const MOVED_TOWNSHIP_KEYS = ['township-assessor'];

/**
 * The fields this family completed on a moved entry, each null or empty in the single file: the
 * election years of 10 ILCS 5/2A-13, 2A-16, 2A-17 and 2A-19 (body_size and stagger), pay the
 * county board fixes (55 ILCS 5/4-6001, 4-6003), the eligibility of 55 ILCS 5/3-6001.5 and Ill.
 * Const. art. VI, sec. 19; and the one correction, the Cook board's schedule, whose years
 * 10 ILCS 5/2A-22 gives by template key.
 */
const COMPLETED: Readonly<Record<string, readonly (keyof OfficeEntry)[]>> = {
  sheriff: ['body_size', 'stagger', 'pay', 'eligibility'],
  'county-clerk': ['body_size', 'stagger', 'pay'],
  'county-treasurer': ['body_size', 'stagger', 'pay'],
  'states-attorney': ['eligibility', 'pay'],
  recorder: ['applies_to', 'body_size', 'stagger', 'pay'],
  'cook-county-board': ['schedule', 'pay'],
  'county-board': ['pay'],
  'township-assessor': ['applies_to', 'body_size', 'stagger', 'pay'],
};

/** The fields later passes fill on a moved entry, each empty or absent in the single file. */
const STATUTE_PASS_FIELDS: readonly (keyof OfficeEntry)[] = ['powers', 'term_start', 'eligibility'];

let single: StateTemplate;
let fragmentText: string;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  single = asWritten(
    StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'il.yaml')),
  );
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template, whole.stubbed);
  tmp = await mkdtemp(join(tmpdir(), 'il-counties-'));
  const templatePath = join(tmp, 'il.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type FragmentShape = {
  county_pay: unknown;
  calendar_pages: unknown;
  government_types: { key: string; offices: OfficeEntry[]; [field: string]: unknown }[];
};

function entries(
  types: FragmentShape['government_types'],
  typeKey: string,
): Map<string, OfficeEntry> {
  return new Map(
    types
      .filter((t) => t.key === typeKey)
      .flatMap((t) => t.offices.map((o) => [o.key, o] as const)),
  );
}

/** This family's offices of one jurisdiction as [title, office type, seats, placeholder]. */
function familyOffices(key: string, templateKeys: readonly string[]) {
  const slugs = new Set(
    run.expand.officeRefs
      .filter(
        (r) =>
          r.jurisdiction_key === key &&
          r.template_key !== null &&
          templateKeys.includes(r.template_key),
      )
      .map((r) => r.slug),
  );
  return officesOf(run, key)
    .filter((o) => slugs.has(o.slug))
    .map((o): [string, string, number, boolean] => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

const COUNTY_KEYS = [...MOVED_COUNTY_KEYS, ...ADDED_COUNTY_KEYS];
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-03-17', 'primary', 'democratic'],
  ['2026-03-17', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const ELECTED_2028: [string, string, string | null][] = [
  ['2028-03-21', 'primary', 'democratic'],
  ['2028-03-21', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

describe('Illinois counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'IL' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'IL',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the moved entries are unchanged', () => {
    const fragment = parseYaml(fragmentText, 'counties.yaml') as FragmentShape;
    expect(fragment.county_pay).toEqual(single.county_pay);
    expect(fragment.calendar_pages).toEqual(single.calendar_pages);
    // The county type's own fields, its offices aside.
    expect({ ...fragment.government_types.find((t) => t.key === 'county'), offices: [] }).toEqual({
      ...single.government_types.find((t) => t.key === 'county'),
      offices: [],
    });

    const moved = [
      ...MOVED_COUNTY_KEYS.map((key) => ['county', key] as const),
      ...MOVED_TOWNSHIP_KEYS.map((key) => ['township', key] as const),
    ];
    for (const [typeKey, key] of moved) {
      const before = entries(single.government_types, typeKey).get(key);
      const after = entries(fragment.government_types, typeKey).get(key);
      if (before === undefined || after === undefined) {
        throw new Error(`${typeKey}.${key} is missing`);
      }
      const completed = [...(COMPLETED[key] ?? []), ...STATUTE_PASS_FIELDS];
      for (const field of Object.keys(before) as (keyof OfficeEntry)[]) {
        if (completed.includes(field)) {
          if (field !== 'schedule' && field !== 'applies_to') {
            // A completed field was null or empty in the single file.
            expect([null, []], `${key}.${field}`).toContainEqual(before[field]);
          }
          continue;
        }
        expect(after[field], `${key}.${field}`).toEqual(before[field]);
      }
      // Fields added after the single-file split (term_start, elected_in_part) were not in `before`.
      const added = (field: string) =>
        (field === 'term_start' || field === 'elected_in_part') && !(field in before);
      expect(
        Object.keys(after)
          .filter((field) => !added(field))
          .sort(),
        key,
      ).toEqual(Object.keys(before).sort());
    }
    // The fragment's county type holds the moved entries, then the added ones, in that order.
    expect([...entries(fragment.government_types, 'county').keys()]).toEqual(COUNTY_KEYS);
    // Townships under 1,000 population cannot elect an individual assessor under 35 ILCS 200/2-5.
    expect([...entries(fragment.government_types, 'township').keys()]).toEqual(MOVED_TOWNSHIP_KEYS);
  });

  it('each saved unit expands to its offices', () => {
    // Cook County (population 5,182,617): the general county offices, the Cook-only offices, no
    // recorder (by name), no auditor (3,000,000 or more) and no placeholder board.
    const cookBoard = Array.from({ length: 17 }, (_, i): [string, string, number, boolean] => [
      `Cook County Board of Commissioners, District ${String(i + 1)}`,
      'county-commission',
      1,
      false,
    ]);
    const byTitle = (a: readonly unknown[], b: readonly unknown[]) =>
      String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
    expect(familyOffices(COOK_COUNTY, COUNTY_KEYS)).toEqual(
      [
        ...cookBoard,
        ['Cook County Assessor', 'county-assessor', 1, false],
        ['Cook County Board of Review, District 1', 'board-of-review', 1, false],
        ['Cook County Board of Review, District 2', 'board-of-review', 1, false],
        ['Cook County Board of Review, District 3', 'board-of-review', 1, false],
        ['Cook County Clerk', 'county-clerk', 1, false],
        ['Cook County Clerk of the Circuit Court', 'county-row-other', 1, false],
        ['Cook County Sheriff', 'sheriff', 1, false],
        ["Cook County State's Attorney", 'district-attorney', 1, false],
        ['Cook County Treasurer', 'county-treasurer', 1, false],
        ['President of the Cook County Board of Commissioners', 'county-executive', 1, false],
      ].sort(byTitle),
    );
    // DeKalb County (population 101,335): the general offices and the county board's placeholder;
    // DeKalb has no separate elected recorder or county auditor in the Illinois county officers book.
    expect(familyOffices(DEKALB_COUNTY, COUNTY_KEYS)).toEqual([
      ['DeKalb County Board', 'county-commission', 1, true],
      ['DeKalb County Clerk', 'county-clerk', 1, false],
      ['DeKalb County Clerk of the Circuit Court', 'county-row-other', 1, false],
      ['DeKalb County Coroner', 'county-row-other', 1, false],
      ['DeKalb County Sheriff', 'sheriff', 1, false],
      ["DeKalb County State's Attorney", 'district-attorney', 1, false],
      ['DeKalb County Treasurer', 'county-treasurer', 1, false],
    ]);
    // A township: its assessor, this family's extension of the township type.
    expect(familyOffices(DEKALB_TOWNSHIP, MOVED_TOWNSHIP_KEYS)).toEqual([
      ['DeKalb township Assessor', 'county-assessor', 1, false],
    ]);
    expect(officeByTitle(DEKALB_TOWNSHIP, 'DeKalb township Assessor').district_key).toBe(
      'tiger:cousub:1703719174',
    );
  });

  it('county officers are elected in the years of Article 2A', () => {
    // 1978 and every 4 years (2A-16, 2A-17, 2A-19, 2A-22; 1994 for the Cook assessor, 3-50): 2026.
    const elected2030 = [
      ['2030-03-19', 'primary', 'democratic'],
      ['2030-03-19', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    for (const title of [
      'DeKalb County Sheriff',
      'DeKalb County Clerk',
      'DeKalb County Treasurer',
    ]) {
      expect(electionDates(DEKALB_COUNTY, title), title).toEqual([...ELECTED_2026, ...elected2030]);
    }
    for (const title of [
      'Cook County Assessor',
      'President of the Cook County Board of Commissioners',
    ]) {
      expect(electionDates(COOK_COUNTY, title), title).toEqual([...ELECTED_2026, ...elected2030]);
    }
    // 1980 and every 4 years (2A-15, 2A-18, 2A-21): 2028.
    for (const title of [
      'DeKalb County Clerk of the Circuit Court',
      'DeKalb County Coroner',
      "DeKalb County State's Attorney",
    ]) {
      expect(electionDates(DEKALB_COUNTY, title), title).toEqual(ELECTED_2028);
    }
    // The county board sets its own size and terms: its placeholder has no election.
    expect(electionDates(DEKALB_COUNTY, 'DeKalb County Board')).toEqual([]);
  });

  it("Cook's by-district offices take their years from the counties part", () => {
    // 10 ILCS 5/2A-22: every commissioner district in 2026.
    const elected2030 = [
      ['2030-03-19', 'primary', 'democratic'],
      ['2030-03-19', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    for (const n of [1, 17]) {
      const title = `Cook County Board of Commissioners, District ${String(n)}`;
      expect(electionDates(COOK_COUNTY, title), title).toEqual([...ELECTED_2026, ...elected2030]);
      expect(officeByTitle(COOK_COUNTY, title).district_key).toBe(
        `parent_fallback:${COOK_COUNTY}:${String(n)}`,
      );
    }
    // 35 ILCS 200/5-5(c): the first district in 2026, the second in 2026 and 2028, the third in 2028.
    expect(electionDates(COOK_COUNTY, 'Cook County Board of Review, District 1')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(electionDates(COOK_COUNTY, 'Cook County Board of Review, District 2')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    expect(electionDates(COOK_COUNTY, 'Cook County Board of Review, District 3')).toEqual(
      ELECTED_2028,
    );
    // The base module's established-party tracks apply to the part's contests.
    const board = officeByTitle(COOK_COUNTY, 'Cook County Board of Commissioners, District 1');
    const general = electionsOf(run, board.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, general?.source_key ?? '').map((t) => t.track)).toEqual([
      'independent',
      'write_in',
    ]);
  });

  it('excludes counties without a separate elected recorder or auditor from those templates', () => {
    const fragment = parseYaml(fragmentText, 'counties.yaml') as FragmentShape;
    const countyEntries = entries(fragment.government_types, 'county');
    const recorder = countyEntries.get('recorder');
    const auditor = countyEntries.get('county-auditor');
    expect(recorder).toBeDefined();
    expect(auditor).toBeDefined();
    if (recorder === undefined || auditor === undefined) return;

    const noRecorder = [
      'Adams County',
      'Champaign County',
      'Cook County',
      'DeKalb County',
      'Kendall County',
      'Lake County',
      'Madison County',
      'McHenry County',
      'McLean County',
      'Peoria County',
      'Tazewell County',
      'Williamson County',
      'Winnebago County',
    ];
    for (const name of noRecorder) {
      expect(appliesTo(recorder, 'county.recorder', name, 150_000), name).toBe(false);
    }
    for (const name of ['DuPage County', 'Kane County', 'Will County', 'Sangamon County']) {
      expect(appliesTo(recorder, 'county.recorder', name, 150_000), name).toBe(true);
    }

    const noAuditor = ['DeKalb County', 'Kendall County', 'Lake County', 'Peoria County'];
    for (const name of noAuditor) {
      expect(appliesTo(auditor, 'county.county-auditor', name, 150_000), name).toBe(false);
    }
    for (const name of ['Champaign County', 'DuPage County', 'Kane County', 'Madison County']) {
      expect(appliesTo(auditor, 'county.county-auditor', name, 150_000), name).toBe(true);
    }
  });
});

const ILCS = 'https://ilga.gov/Documents/legislation/ilcs/documents/';
type PowerRow = [string, number, string];

/**
 * The county boards' statute powers, in the entries' order: 55 ILCS 5/5-12001, 5-1063, 5-1024,
 * 5-1106 and 5-25001; 35 ILCS 200/18-165; 605 ILCS 5/5-401.
 */
const COUNTY_BOARD_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, `${ILCS}005500050K5-12001.htm`],
  ['building-energy-codes', 2, `${ILCS}005500050K5-1063.htm`],
  ['property-tax-levy', 2, `${ILCS}005500050K5-1024.htm`],
  ['police-jail-budget', 2, `${ILCS}005500050K5-1106.htm`],
  ['public-health-programs', 2, `${ILCS}005500050K5-25001.htm`],
  ['tax-abatements', 2, `${ILCS}003502000K18-165.htm`],
  ['local-transport-funding', 2, `${ILCS}060500050K5-401.htm`],
];

const FIRST_MONDAY_OF_DECEMBER = {
  month: 12,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' as const },
  year_offset: 0,
};

describe('Illinois statute pass, county', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: join(TEMPLATES, 'il'),
      rules: ilRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function officeOf(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The merged template's entry behind one office of the run. */
  function entryOf(jurisdictionKey: string, title: string): OfficeEntry {
    const slug = officeOf(jurisdictionKey, title).slug;
    const ref = merged.expand.officeRefs.find((r) => r.slug === slug);
    const typeKey = jurisdictionKey === DEKALB_TOWNSHIP ? 'township' : 'county';
    const found = merged.template.template.government_types
      .filter((t) => t.key === typeKey)
      .flatMap((t) => t.offices)
      .find((o) => o.key === ref?.template_key);
    if (found === undefined) {
      throw new Error(`no entry behind ${title}`);
    }
    return found;
  }

  function powerRows(jurisdictionKey: string, title: string) {
    const slug = officeOf(jurisdictionKey, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  it('statute powers carry their quotes', () => {
    const expected: [string, string, readonly PowerRow[]][] = [
      [COOK_COUNTY, 'Cook County Sheriff', [['jail-and-patrol', 3, `${ILCS}005500050K3-6017.htm`]]],
      [
        COOK_COUNTY,
        "Cook County State's Attorney",
        [['charging-decisions', 3, `${ILCS}005500050K3-9005.htm`]],
      ],
      [
        COOK_COUNTY,
        'Cook County Clerk',
        [['election-administration', 2, `${ILCS}001000050K1-3.htm`]],
      ],
      [
        COOK_COUNTY,
        'Cook County Treasurer',
        [['public-fund-investment', 2, `${ILCS}005500050K3-10009.htm`]],
      ],
      [COOK_COUNTY, 'Cook County Board of Commissioners, District 1', COUNTY_BOARD_POWERS],
      [COOK_COUNTY, 'Cook County Board of Commissioners, District 17', COUNTY_BOARD_POWERS],
      [
        COOK_COUNTY,
        'President of the Cook County Board of Commissioners',
        [
          ['police-jail-budget', 2, `${ILCS}005500050K6-24004.htm`],
          ['public-health-programs', 2, `${ILCS}005500050K6-24004.htm`],
        ],
      ],
      [
        COOK_COUNTY,
        'Cook County Assessor',
        [['property-assessment', 3, `${ILCS}003502000K9-155.htm`]],
      ],
      ...[1, 2, 3].map((n): [string, string, readonly PowerRow[]] => [
        COOK_COUNTY,
        `Cook County Board of Review, District ${String(n)}`,
        [['assessment-appeals', 2, `${ILCS}003502000K16-95.htm`]],
      ]),
      [
        DEKALB_COUNTY,
        'DeKalb County Sheriff',
        [['jail-and-patrol', 3, `${ILCS}005500050K3-6017.htm`]],
      ],
      [
        DEKALB_TOWNSHIP,
        'DeKalb township Assessor',
        [['property-assessment', 2, `${ILCS}003502000K9-155.htm`]],
      ],
    ];
    // The expansion's rows come in power id order.
    const byPower = <T extends readonly unknown[]>(a: T, b: T) =>
      String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
    for (const [key, title, powers] of expected) {
      const rows = powerRows(key, title);
      expect(
        rows.map((r): PowerRow => [r.power_id, r.relevance, r.source_url ?? '']),
        title,
      ).toEqual([...powers].sort(byPower));
      // Each row carries its entry's own quote and page.
      expect(
        rows.map((r) => [r.power_id, r.quote, r.source_url]),
        title,
      ).toEqual(
        entryOf(key, title)
          .powers.map((p) => [p.power, p.quote, p.source_url])
          .sort(byPower),
      );
    }
    // The President shares the budget through the executive budget of 55 ILCS 5/6-24004.
    expect(
      powerRows(COOK_COUNTY, 'President of the Cook County Board of Commissioners')[0]?.quote,
    ).toBe(
      'The president shall submit to the committee on finance an executive budget as prepared by the budget director of the county and approved by the president. The executive budget shall provide the basis upon which the annual appropriation ordinance is prepared and enacted.',
    );
    // The county board placeholder carries the statute powers, with the county hospital of
    // 55 ILCS 5/5-1005(6); a placeholder office expands no power row (PIPE-expand step 2).
    expect(
      entryOf(DEKALB_COUNTY, 'DeKalb County Board').powers.map((p): PowerRow => [
        p.power,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([
      ...COUNTY_BOARD_POWERS,
      ['public-hospital-governance', 3, `${ILCS}005500050K5-1005.htm`],
    ]);
    expect(powerRows(DEKALB_COUNTY, 'DeKalb County Board')).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    // County row offices have no national defaults; each carries its cited statutory power.
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect(defaults.get('county-row-other')).toBeUndefined();
    const rowExpectations: readonly [string, string, number, string][] = [
      [
        'DeKalb County Clerk of the Circuit Court',
        'public-fund-investment',
        1,
        '705 ILCS 105/27.1b',
      ],
    ];
    for (const [title, power, relevance, citation] of rowExpectations) {
      expect(
        entryOf(DEKALB_COUNTY, title).powers.map((p) => [p.power, p.relevance, p.citation]),
        title,
      ).toEqual([[power, relevance, citation]]);
      expect(
        powerRows(DEKALB_COUNTY, title).map((r) => [r.power_id, r.relevance]),
        title,
      ).toEqual([[power, relevance]]);
    }
    // Recorder and county-auditor entries still carry their cited statutory powers for counties
    // that elect those offices.
    const countyEntries = merged.template.template.government_types
      .filter((t) => t.key === 'county')
      .flatMap((t) => t.offices);
    expect(
      countyEntries
        .find((o) => o.key === 'recorder')
        ?.powers.map((p) => [p.power, p.relevance, p.citation]),
    ).toEqual([['property-tax-levy', 1, '35 ILCS 200/31-15(a)']]);
    expect(
      countyEntries
        .find((o) => o.key === 'county-auditor')
        ?.powers.map((p) => [p.power, p.relevance, p.citation]),
    ).toEqual([['public-fund-investment', 2, '55 ILCS 5/3-1005(a)']]);
    // A default the statutes do not grant is not kept beside the statute rows: the clerk's
    // election-rules-enforcement, the board's wage standards and bargaining.
    expect([...(defaults.get('county-clerk')?.keys() ?? [])]).toContain(
      'election-rules-enforcement',
    );
    expect(powerRows(COOK_COUNTY, 'Cook County Clerk').map((r) => r.power_id)).toEqual([
      'election-administration',
    ]);
    const board = powerRows(COOK_COUNTY, 'Cook County Board of Commissioners, District 5');
    expect([...(defaults.get('county-commission')?.keys() ?? [])]).toEqual(
      expect.arrayContaining(['local-wage-labor-standards', 'public-employee-bargaining']),
    );
    expect(board.map((r) => r.power_id)).not.toContain('local-wage-labor-standards');
    expect(board.map((r) => r.power_id)).not.toContain('public-employee-bargaining');
    expect(board.every((r) => r.quote !== null)).toBe(true);
  });

  it('terms start as the law says', () => {
    const cases: [string, string, string][] = [
      [COOK_COUNTY, 'Cook County Board of Commissioners, District 1', '55 ILCS 5/2-6001'],
      [COOK_COUNTY, 'Cook County Assessor', '35 ILCS 200/3-50'],
      [COOK_COUNTY, 'Cook County Board of Review, District 2', '35 ILCS 200/5-5(c)'],
    ];
    for (const [key, title, citation] of cases) {
      const start = entryOf(key, title).term_start;
      expect(start?.value, title).toEqual(FIRST_MONDAY_OF_DECEMBER);
      expect(start?.citation, title).toBe(citation);
      // Elected at the 2026 general election, the holder's term begins on 7 December 2026.
      expect(termStartDate(start?.value ?? FIRST_MONDAY_OF_DECEMBER, 2026), title).toBe(
        '2026-12-07',
      );
    }
    // County row officers elected in November take office December 1 (2024 and 2026 Illinois
    // State Board of Elections Candidates Guides); non-Cook county boards and the Cook County
    // Board President take office the first Monday of December; township assessors take office
    // January 1 following election.
    const dec1 = { month: 12, day: 1, nth_weekday: null, year_offset: 0 };
    for (const title of [
      'DeKalb County Clerk',
      'DeKalb County Treasurer',
      'DeKalb County Sheriff',
      "DeKalb County State's Attorney",
      'DeKalb County Clerk of the Circuit Court',
    ]) {
      const start = entryOf(DEKALB_COUNTY, title).term_start;
      expect(start?.value, title).toEqual(dec1);
      expect(termStartDate(start?.value ?? dec1, 2026), title).toBe('2026-12-01');
    }
    expect(
      entryOf(COOK_COUNTY, 'President of the Cook County Board of Commissioners').term_start?.value,
    ).toEqual(FIRST_MONDAY_OF_DECEMBER);
    expect(entryOf(DEKALB_COUNTY, 'DeKalb County Board').term_start?.value).toEqual(
      FIRST_MONDAY_OF_DECEMBER,
    );
    expect(entryOf(DEKALB_TOWNSHIP, 'DeKalb township Assessor').term_start?.value).toEqual({
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
  });
});
