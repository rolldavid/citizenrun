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
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
  'states-attorney': ['eligibility'],
  recorder: ['body_size', 'stagger', 'pay'],
  'cook-county-board': ['schedule'],
};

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
      const completed = COMPLETED[key] ?? [];
      for (const field of Object.keys(before) as (keyof OfficeEntry)[]) {
        if (completed.includes(field)) {
          if (field !== 'schedule') {
            // A completed field was null or empty in the single file.
            expect([null, []], `${key}.${field}`).toContainEqual(before[field]);
          }
          continue;
        }
        expect(after[field], `${key}.${field}`).toEqual(before[field]);
      }
      expect(Object.keys(after).sort(), key).toEqual(Object.keys(before).sort());
    }
    // The fragment's county type holds the moved entries, then the added ones, in that order.
    expect([...entries(fragment.government_types, 'county').keys()]).toEqual(COUNTY_KEYS);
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
    // DeKalb County (population 101,335): the general offices, the recorder (60,000 or more), the
    // auditor (over 70,000 and under 3,000,000) and the county board's placeholder.
    expect(familyOffices(DEKALB_COUNTY, COUNTY_KEYS)).toEqual([
      ['DeKalb County Auditor', 'county-row-other', 1, false],
      ['DeKalb County Board', 'county-commission', 1, true],
      ['DeKalb County Clerk', 'county-clerk', 1, false],
      ['DeKalb County Clerk of the Circuit Court', 'county-row-other', 1, false],
      ['DeKalb County Recorder', 'county-row-other', 1, false],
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
    for (const title of [
      'DeKalb County Sheriff',
      'DeKalb County Clerk',
      'DeKalb County Treasurer',
    ]) {
      expect(electionDates(DEKALB_COUNTY, title), title).toEqual(ELECTED_2026);
    }
    for (const title of [
      'Cook County Assessor',
      'President of the Cook County Board of Commissioners',
    ]) {
      expect(electionDates(COOK_COUNTY, title), title).toEqual(ELECTED_2026);
    }
    // 1980 and every 4 years (2A-13, 2A-14, 2A-15, 2A-21): 2028.
    for (const title of [
      'DeKalb County Recorder',
      'DeKalb County Auditor',
      'DeKalb County Clerk of the Circuit Court',
      "DeKalb County State's Attorney",
    ]) {
      expect(electionDates(DEKALB_COUNTY, title), title).toEqual(ELECTED_2028);
    }
    // The county board sets its own size and terms: its placeholder has no election.
    expect(electionDates(DEKALB_COUNTY, 'DeKalb County Board')).toEqual([]);
  });

  it("Cook's by-district offices take their years from the counties part", () => {
    // 10 ILCS 5/2A-22: every commissioner district in 2026.
    for (const n of [1, 17]) {
      const title = `Cook County Board of Commissioners, District ${String(n)}`;
      expect(electionDates(COOK_COUNTY, title), title).toEqual(ELECTED_2026);
      expect(officeByTitle(COOK_COUNTY, title).district_key).toBe(
        `parent_fallback:${COOK_COUNTY}:${String(n)}`,
      );
    }
    // 35 ILCS 200/5-5(c): the first district in 2026, the second in 2026 and 2028, the third in 2028.
    expect(electionDates(COOK_COUNTY, 'Cook County Board of Review, District 1')).toEqual(
      ELECTED_2026,
    );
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
});
