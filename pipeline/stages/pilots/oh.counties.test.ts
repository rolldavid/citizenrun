// Ohio's counties fragment, alone (D-950, D-951): checked as a fragment, compared with the entries
// it moved out of data/templates/oh.yaml, and expanded over the captured rows of Mercer County
// (39107, a statutory county), Summit County (39153) and Cuyahoga County (39035), the two charter
// counties, with the state's module composed with the counties part. Every expected value is
// written by hand from the fragment, the cited sections and charters, and the capture's listing
// rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ohRules } from '@citizenrun/rules/states/oh';
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { ohCountiesPart } from '@citizenrun/rules/states/oh/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, PowerEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const TEMPLATES = join(repoRoot(), 'data', 'templates');
const FRAGMENT = join(TEMPLATES, 'oh', 'counties.yaml');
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
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'oh', 'counties');

const MERCER_COUNTY = 'census:132376'; // population 42,648
const SUMMIT_COUNTY = 'census:132383';
const CUYAHOGA_COUNTY = 'census:172248';

const composed = composeStateRules({
  state: 'OH',
  holidays: (year) => ohBaseRules.holidays(year),
  base: ohBaseRules,
  parts: [ohCountiesPart],
});

/**
 * The sections fragmentTemplateForTest takes from the fixture template name the fixture's ids with
 * the state's prefix (oh_state_general, ...), which no Ohio module exports. A test-only part
 * declares those ids, and only those, with no contests, so the merged template validates while
 * every id of this fragment must be one the module or the counties part exports.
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
    ...(stubbed.includes('government_types')
      ? template.government_types
          .filter((type) => type.kind !== 'county')
          .flatMap((type) => type.offices)
      : []),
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
    state: 'OH',
    holidays: (year) => ohBaseRules.holidays(year),
    base: ohBaseRules,
    parts: [ohCountiesPart, stubs],
  });
}

/** This family's office keys: the entries it moved, then the ones it added. */
const MOVED_KEYS = [
  'county-commissioner',
  'county-auditor',
  'county-treasurer',
  'prosecuting-attorney',
  'sheriff',
  'county-recorder',
];
const CUYAHOGA_DISTRICT_KEYS = Array.from(
  { length: 11 },
  (_, i) => `cuyahoga-council-district-${String(i + 1)}`,
);
const ADDED_KEYS = [
  'clerk-of-courts',
  'county-engineer',
  'county-coroner',
  'cuyahoga-county-executive',
  ...CUYAHOGA_DISTRICT_KEYS,
  'summit-county-executive',
  'summit-council-at-large',
  'summit-council-district',
  'summit-fiscal-officer',
];
const COUNTY_KEYS = [...MOVED_KEYS, ...ADDED_KEYS];

/**
 * The fields this family completed on a moved entry, each null or empty in the single file: the
 * election years (body_size and stagger, from the Franklin County schedules of 2024 and 2026 and
 * Ohio Attorney General Opinion 2009-051), the county pay of R.C. 325.04, 325.06, 325.09 and 325.10, and
 * the qualifications of R.C. 309.02 and 311.01(B).
 */
const COMPLETED: Readonly<Record<string, readonly (keyof OfficeEntry)[]>> = {
  'county-commissioner': ['pay', 'eligibility'],
  'county-auditor': ['body_size', 'stagger', 'eligibility'],
  'county-treasurer': ['body_size', 'stagger', 'pay', 'eligibility'],
  'prosecuting-attorney': ['body_size', 'stagger', 'pay', 'eligibility', 'job_restrictions'],
  sheriff: ['body_size', 'stagger', 'eligibility', 'pay'],
  'county-recorder': ['body_size', 'stagger', 'pay', 'eligibility'],
};

/** The fields the statute pass filled on a moved entry, each empty in the single file (D-942). */
const STATUTE_PASS_FIELDS: readonly (keyof OfficeEntry)[] = ['powers'];

/**
 * The corrections: the charters keep the prosecuting attorney elected in both charter counties
 * (Cuyahoga art. IV, sec. 4.01; Summit sec. 4.01(1)) and the sheriff in Summit County.
 */
const CORRECTED: Readonly<Record<string, Partial<OfficeEntry>>> = {
  'prosecuting-attorney': { applies_to: null },
  sheriff: {
    applies_to: {
      name_pattern: '^(?!Cuyahoga County$).* County$',
      population_min: null,
      population_max: null,
    },
  },
};

let single: StateTemplate;
let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  single = asWritten(
    StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'oh.yaml')),
  );
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template, whole.stubbed);
  tmp = await mkdtemp(join(tmpdir(), 'oh-counties-'));
  const templatePath = join(tmp, 'oh.yaml');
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
  government_types: { key: string; offices: OfficeEntry[]; [field: string]: unknown }[];
};

function entries(types: FragmentShape['government_types']): Map<string, OfficeEntry> {
  return new Map(
    types
      .filter((t) => t.key === 'county')
      .flatMap((t) => t.offices.map((o) => [o.key, o] as const)),
  );
}

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** This family's offices of one county as [title, office type, seats, placeholder]. */
function familyOffices(key: string): [string, string, number, boolean][] {
  const slugs = new Set(
    run.expand.officeRefs
      .filter(
        (r) =>
          r.jurisdiction_key === key &&
          r.template_key !== null &&
          COUNTY_KEYS.includes(r.template_key),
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
    .sort(byTitle);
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

// R.C. 3501.01: the May primary of a gubernatorial year, the March primary of a presidential year.
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-05-05', 'primary', 'democratic'],
  ['2026-05-05', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const ELECTED_2028: [string, string, string | null][] = [
  ['2028-03-21', 'primary', 'democratic'],
  ['2028-03-21', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

describe('Ohio counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'OH' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'OH',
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
    // The county type's own fields, its offices aside.
    expect({ ...fragment.government_types.find((t) => t.key === 'county'), offices: [] }).toEqual({
      ...single.government_types.find((t) => t.key === 'county'),
      offices: [],
    });
    const before = entries(single.government_types);
    const after = entries(fragment.government_types);
    // The single file's county type holds exactly the moved entries.
    expect([...before.keys()]).toEqual(MOVED_KEYS);
    for (const key of MOVED_KEYS) {
      const old = before.get(key);
      const now = after.get(key);
      if (old === undefined || now === undefined) {
        throw new Error(`county.${key} is missing`);
      }
      const completed = [...(COMPLETED[key] ?? []), ...STATUTE_PASS_FIELDS];
      const corrected = CORRECTED[key] ?? {};
      for (const field of Object.keys(old) as (keyof OfficeEntry)[]) {
        if (completed.includes(field)) {
          // A completed field was null or empty in the single file.
          expect([null, []], `${key}.${field}`).toContainEqual(old[field]);
          continue;
        }
        if (field in corrected) {
          expect(now[field], `${key}.${field}`).toEqual(corrected[field]);
          continue;
        }
        expect(now[field], `${key}.${field}`).toEqual(old[field]);
      }
      // The statute pass adds a term start (O-D), a key the single file never wrote.
      expect(
        Object.keys(now)
          .filter((field) => field !== 'term_start')
          .sort(),
        key,
      ).toEqual(Object.keys(old).sort());
    }
    // The fragment's county type holds the moved entries, then the added ones, in that order.
    expect([...after.keys()]).toEqual(COUNTY_KEYS);
    // The completed qualifications, each from its office's own section.
    const kinds = (key: string) =>
      (after.get(key)?.eligibility ?? []).map((e) => [e.kind, e.citation]);
    const GUIDE_CIT = 'Ohio Secretary of State, 2027 Ohio Candidate Requirement Guide';
    expect(kinds('prosecuting-attorney')).toEqual([
      ['other', 'R.C. 309.02'],
      ['residency', GUIDE_CIT],
      ['registered_voter', GUIDE_CIT],
    ]);
    expect(kinds('sheriff')).toEqual([
      ['residency', 'R.C. 311.01(B)(2)'],
      ['other', 'R.C. 311.01(B)(4)'],
      ['registered_voter', GUIDE_CIT],
      [
        'other',
        'County Commissioners Association of Ohio, County Commissioner Handbook (R.C. 311.01(B))',
      ],
    ]);
    expect(kinds('county-engineer')).toEqual([
      ['other', 'R.C. 315.02'],
      ['residency', GUIDE_CIT],
      ['registered_voter', GUIDE_CIT],
    ]);
    expect(kinds('county-coroner')).toEqual([
      ['other', 'R.C. 313.02(A)(1)'],
      ['residency', GUIDE_CIT],
      ['registered_voter', GUIDE_CIT],
    ]);
    expect(after.get('prosecuting-attorney')?.job_restrictions.map((e) => e.kind)).toEqual([
      'outside_employment_ban',
    ]);
    // Summit's charter: electors of the county, residence for council (sec. 3.01.3), no other office.
    expect(kinds('summit-council-district')).toEqual([
      ['registered_voter', 'Summit County Charter sec. 3.01.1'],
      ['residency', 'Summit County Charter sec. 3.01.3'],
      ['residency', 'Summit County Charter sec. 3.01.3'],
    ]);
    expect(kinds('summit-county-executive')).toEqual([
      ['registered_voter', 'Summit County Charter sec. 2.01'],
      ['residency', GUIDE_CIT],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Mercer County, a statutory county: the nine elected officers of the Revised Code.
    expect(familyOffices(MERCER_COUNTY)).toEqual([
      ['Mercer County Auditor', 'county-clerk', 1, false],
      ['Mercer County Board of Commissioners', 'county-commission', 3, false],
      ['Mercer County Clerk of the Court of Common Pleas', 'county-row-other', 1, false],
      ['Mercer County Coroner', 'county-row-other', 1, false],
      ['Mercer County Engineer', 'county-row-other', 1, false],
      ['Mercer County Prosecuting Attorney', 'district-attorney', 1, false],
      ['Mercer County Recorder', 'county-row-other', 1, false],
      ['Mercer County Sheriff', 'sheriff', 1, false],
      ['Mercer County Treasurer', 'county-treasurer', 1, false],
    ]);
    // Summit County's charter: executive, three at-large and eight district members of council,
    // fiscal officer (sec. 4.01(2)), and the four officers sec. 4.01(1) keeps elected.
    const summitDistricts = Array.from({ length: 8 }, (_, i): [string, string, number, boolean] => [
      `Summit County Council, District ${String(i + 1)}`,
      'county-commission',
      1,
      false,
    ]);
    expect(familyOffices(SUMMIT_COUNTY)).toEqual(
      [
        ...summitDistricts,
        ['Summit County Clerk of the Court of Common Pleas', 'county-row-other', 1, false],
        ['Summit County Council, At Large', 'county-commission', 3, false],
        ['Summit County Engineer', 'county-row-other', 1, false],
        ['Summit County Executive', 'county-executive', 1, false],
        ['Summit County Fiscal Officer', 'county-treasurer', 1, false],
        ['Summit County Prosecuting Attorney', 'district-attorney', 1, false],
        ['Summit County Sheriff', 'sheriff', 1, false],
      ].sort(byTitle),
    );
    // Cuyahoga County's charter: executive, eleven district members of council and the
    // prosecuting attorney (art. IV, sec. 4.01); every other officer is appointed.
    const cuyahogaDistricts = Array.from(
      { length: 11 },
      (_, i): [string, string, number, boolean] => [
        `Cuyahoga County Council, District ${String(i + 1)}`,
        'county-commission',
        1,
        false,
      ],
    );
    expect(familyOffices(CUYAHOGA_COUNTY)).toEqual(
      [
        ...cuyahogaDistricts,
        ['Cuyahoga County Executive', 'county-executive', 1, false],
        ['Cuyahoga County Prosecuting Attorney', 'district-attorney', 1, false],
      ].sort(byTitle),
    );
    // No county of the capture takes a placeholder office.
    for (const key of [MERCER_COUNTY, SUMMIT_COUNTY, CUYAHOGA_COUNTY]) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });

  it('county officers are elected in their dated years', () => {
    // The auditor: Franklin County's 2026 schedule ("County Auditor (F.T.C. 3-8-2027)").
    expect(electionDates(MERCER_COUNTY, 'Mercer County Auditor')).toEqual([
      ...ELECTED_2026,
      ['2030-05-07', 'primary', 'democratic'],
      ['2030-05-07', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // The commissioners: R.C. 305.01's two groups, one seat in 2026 and two in 2028.
    expect(electionDates(MERCER_COUNTY, 'Mercer County Board of Commissioners')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // The other row officers: Franklin County's 2024 schedule, so 2028 in this window.
    for (const office of [
      'Treasurer',
      'Prosecuting Attorney',
      'Sheriff',
      'Recorder',
      'Clerk of the Court of Common Pleas',
      'Engineer',
      'Coroner',
    ]) {
      const title = `Mercer County ${office}`;
      expect(electionDates(MERCER_COUNTY, title), title).toEqual(ELECTED_2028);
    }
  });

  it('a charter county takes its charter offices', () => {
    // Summit: the executive re-elected in 2024, the fiscal officer from 2004, the districts from
    // 1992 (the counties part), all in 2028; the at-large members from 1990, so 2026.
    for (const title of [
      'Summit County Executive',
      'Summit County Fiscal Officer',
      'Summit County Council, District 1',
      'Summit County Council, District 8',
      'Summit County Sheriff',
    ]) {
      expect(electionDates(SUMMIT_COUNTY, title), title).toEqual(ELECTED_2028);
    }
    const elected2030 = [
      ['2030-05-07', 'primary', 'democratic'],
      ['2030-05-07', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(electionDates(SUMMIT_COUNTY, 'Summit County Council, At Large')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    // Cuyahoga: the executive from 2010 and the odd districts in 2026, the even districts and the
    // prosecuting attorney in 2028.
    for (const title of [
      'Cuyahoga County Executive',
      'Cuyahoga County Council, District 1',
      'Cuyahoga County Council, District 11',
    ]) {
      expect(electionDates(CUYAHOGA_COUNTY, title), title).toEqual([
        ...ELECTED_2026,
        ...elected2030,
      ]);
    }
    for (const title of [
      'Cuyahoga County Council, District 2',
      'Cuyahoga County Council, District 10',
      'Cuyahoga County Prosecuting Attorney',
    ]) {
      expect(electionDates(CUYAHOGA_COUNTY, title), title).toEqual(ELECTED_2028);
    }
    // A district seat sits on its own district, its parent's until a district layer exists.
    expect(officeByTitle(CUYAHOGA_COUNTY, 'Cuyahoga County Council, District 3').district_key).toBe(
      `parent_fallback:${CUYAHOGA_COUNTY}:district-3`,
    );
    // The base module's partisan tracks apply to the part's contests.
    const district = officeByTitle(SUMMIT_COUNTY, 'Summit County Council, District 1');
    const general = electionsOf(run, district.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, general?.source_key ?? '').map((t) => t.track)).toEqual([
      'independent',
      'write_in',
    ]);
  });

  it('uses county-paid base rates for regular terms and excludes the charter counties', () => {
    // Mercer County, class 1. CCAO Bulletin 2025-14, tables 1, 2, 4, 5, 9a and 10a.
    for (const [title, dollars] of [
      ['Treasurer', 60_943],
      ['Recorder', 58_234],
      ['Board of Commissioners', 59_917],
      ['Auditor', 78_412],
      ['Sheriff', 72_633],
      ['Clerk of the Court of Common Pleas', 60_943],
    ] as const) {
      const office = officeByTitle(MERCER_COUNTY, 'Mercer County ' + title);
      expect(office.pay_annual_cents, title).toBe(dollars * 100);
      for (const name of ['pay_kind', 'pay_amount_cents', 'pay_period', 'pay_annual_cents']) {
        const proof = office.field_meta[name];
        expect(proof?.rule_citation).toContain('Ohio county base 2026, regular terms only');
        expect(proof?.rule_citation).toContain('2020 Census 39107, class 1');
        expect(proof?.source_url).toBe(
          'https://codes.ohio.gov/ohio-revised-code/section-325.18/12-27-2018',
        );
      }
    }
    expect(officeByTitle(SUMMIT_COUNTY, 'Summit County Sheriff').pay_annual_cents).toBeNull();
    // Sections the module does not compute stay "not known yet"; a charter sets its own pay.
    expect(officeByTitle(MERCER_COUNTY, 'Mercer County Engineer').pay_annual_cents).toBeNull();
    expect(officeByTitle(SUMMIT_COUNTY, 'Summit County Executive').pay_annual_cents).toBeNull();
  });
});

// The statute pass on the merged template (D-942): the powers the Revised Code and the charters
// grant (PIPE-data-relevance, amendment A3) and the term starts they fix (O-D), expanded over the
// same captured counties with the state's composed module. Every expected value is written by hand
// from the cited sections.
describe('Ohio statute pass, county', () => {
  const TEMPLATE = join(TEMPLATES, 'oh');
  let statute: PilotRun;
  let merged: StateTemplate;

  beforeAll(async () => {
    statute = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: ohRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    merged = statute.template.template;
  }, 60_000);

  function countyEntry(key: string): OfficeEntry {
    const entry = merged.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (entry === undefined) {
      throw new Error(`county.${key} is missing`);
    }
    return entry;
  }

  type PowerRow = readonly [string, number, string | null, string | null];

  function byPower(a: PowerRow, b: PowerRow): number {
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  }

  function powerRows(jurisdictionKey: string, title: string): PowerRow[] {
    const found = officesOf(statute, jurisdictionKey).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    const slug = found[0].slug;
    return statute.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  function fromEntry(powers: readonly PowerEntry[]): PowerRow[] {
    return powers.map((p): PowerRow => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    const cases: [string, string, string, [string, number][]][] = [
      [
        MERCER_COUNTY,
        'Mercer County Board of Commissioners',
        'county-commissioner',
        [
          ['assessment-appeals', 2], // R.C. 5715.02: one member of the board of revision
          ['building-energy-codes', 2], // R.C. 307.37(B)(1)(a): within the state code
          ['local-transport-funding', 2], // R.C. 5535.01(B): the county roads
          ['police-jail-budget', 2], // R.C. 307.01(A): provides the jail
          ['property-tax-levy', 2], // R.C. 5705.03(A): within the statute's limits
          ['tax-abatements', 2], // R.C. 5709.63(B): with the township's or city's consent
          ['zoning-land-use', 3], // R.C. 303.02(A): the unincorporated territory
        ],
      ],
      [
        MERCER_COUNTY,
        'Mercer County Auditor',
        'county-auditor',
        [
          ['assessment-appeals', 2], // R.C. 5715.02
          ['property-assessment', 3], // R.C. 5713.01(A): the assessor of all real estate
        ],
      ],
      [
        MERCER_COUNTY,
        'Mercer County Treasurer',
        'county-treasurer',
        [
          ['assessment-appeals', 2], // R.C. 5715.02
          ['public-fund-investment', 2], // R.C. 135.35(A), under the committee's policies
        ],
      ],
      [
        MERCER_COUNTY,
        'Mercer County Prosecuting Attorney',
        'prosecuting-attorney',
        [['charging-decisions', 3]], // R.C. 309.08(A)
      ],
      [MERCER_COUNTY, 'Mercer County Sheriff', 'sheriff', [['jail-and-patrol', 3]]], // R.C. 341.01
      [
        MERCER_COUNTY,
        'Mercer County Engineer',
        'county-engineer',
        [['local-transport-funding', 2]], // R.C. 5543.01(A)(1)
      ],
      [
        SUMMIT_COUNTY,
        'Summit County Executive',
        'summit-county-executive',
        [
          ['assessment-appeals', 2], // charter sec. 2.03(4)
          ['police-jail-budget', 2], // sec. 2.03(8): proposes the budget the council adopts
          ['public-employee-bargaining', 2], // sec. 2.03(11): within the council's pay ranges
        ],
      ],
      [
        SUMMIT_COUNTY,
        'Summit County Council, District 1',
        'summit-council-district',
        [
          ['police-jail-budget', 2], // charter sec. 3.03(5): on the executive's proposal
          ['property-tax-levy', 2], // charter sec. 3.01.1
          ['public-employee-bargaining', 2], // sec. 3.03(10): the executive bargains
        ],
      ],
      [
        SUMMIT_COUNTY,
        'Summit County Council, At Large',
        'summit-council-at-large',
        [
          ['police-jail-budget', 2],
          ['property-tax-levy', 2],
          ['public-employee-bargaining', 2],
        ],
      ],
      [
        CUYAHOGA_COUNTY,
        'Cuyahoga County Council, District 3',
        'cuyahoga-council-district-3',
        [['property-tax-levy', 2]], // charter art. III as Opinion 2009-051 reads it
      ],
    ];
    for (const [jurisdiction, title, key, expected] of cases) {
      const rows = powerRows(jurisdiction, title);
      expect(
        rows.map(([power, relevance]) => [power, relevance]),
        title,
      ).toEqual(expected);
      // Each row carries its entry's quote and source in place of the national defaults.
      expect(rows, title).toEqual(fromEntry(countyEntry(key).powers));
      for (const [power, , quote, source] of rows) {
        expect(quote, `${title} ${power}`).not.toBeNull();
        expect(source, `${title} ${power}`).toMatch(
          /^https:\/\/(codes\.ohio\.gov\/ohio-revised-code\/section-|co\.summitoh\.net\/|ohioattorneygeneral\.gov\/)/,
        );
      }
    }
    // The sheriff's quote, as R.C. 341.01 reads.
    expect(powerRows(MERCER_COUNTY, 'Mercer County Sheriff')[0]?.[2]).toBe(
      'The sheriff shall have charge of the county jail and all persons confined therein.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Summit's fiscal officer consolidates county auditor and treasurer powers under Charter sec.
    // 4.01(2)(b).
    expect(countyEntry('summit-fiscal-officer').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['property-assessment', 3],
      ['public-fund-investment', 3],
    ]);
    expect(
      powerRows(SUMMIT_COUNTY, 'Summit County Fiscal Officer').map(([power, rel, quote]) => [
        power,
        rel,
        quote !== null,
      ]),
    ).toEqual([
      ['property-assessment', 3, true],
      ['public-fund-investment', 3, true],
    ]);
    // The county recorder carries its statutory powers under R.C. 317.05 and 317.13; Cuyahoga
    // County Executive carries quoted charter powers under Charter § 2.03.
    expect(powerRows(MERCER_COUNTY, 'Mercer County Recorder')).toEqual([
      [
        'public-employee-bargaining',
        1,
        "The county recorder may appoint deputies to aid in the performance of the county recorder's duties. Such an appointment or removal shall be in writing and filed with the county treasurer.",
        'https://codes.ohio.gov/ohio-revised-code/section-317.05',
      ],
      [
        'zoning-land-use',
        1,
        'the county recorder shall record in the official records, in legible handwriting, typewriting, or printing, or by any authorized photographic or electronic process, all deeds, mortgages, plats, or other instruments of writing that are required or authorized by the Revised Code to be recorded and that are presented to the county recorder for that purpose.',
        'https://codes.ohio.gov/ohio-revised-code/section-317.13',
      ],
    ]);
    expect(
      powerRows(CUYAHOGA_COUNTY, 'Cuyahoga County Executive').map(([power, rel, quote]) => [
        power,
        rel,
        quote !== null,
      ]),
    ).toEqual([
      ['assessment-appeals', 3, true],
      ['police-jail-budget', 2, true],
      ['property-tax-levy', 2, true],
      ['public-employee-bargaining', 3, true],
    ]);
    // The auditor's type defaults (election administration) are not carried: Ohio's boards of
    // elections run elections (R.C. 3501.11).
    expect(powerRows(MERCER_COUNTY, 'Mercer County Auditor').map(([power]) => power)).not.toContain(
      'election-administration',
    );
  });

  it('terms start as the law says', () => {
    type Rule = NonNullable<OfficeEntry['term_start']>['value'];
    const firstMonday = (month: number): Rule => ({
      month,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    });
    const january1: Rule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    // [key, rule, an election year, the term's first day]
    const cases: [string, Rule, number, string][] = [
      // R.C. 319.01, "the second Monday in March"; Franklin County's 2026 schedule: 3-8-2027.
      [
        'county-auditor',
        { month: 3, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
        2026,
        '2027-03-08',
      ],
      // R.C. 321.01; Franklin County's 2024 schedule: 9-1-2025.
      ['county-treasurer', firstMonday(9), 2024, '2025-09-01'],
      // R.C. 309.01, 311.01(A), 317.01, 2303.01, 315.01, 313.01(A); the 2024 schedule: 1-6-2025.
      ['prosecuting-attorney', firstMonday(1), 2024, '2025-01-06'],
      ['sheriff', firstMonday(1), 2024, '2025-01-06'],
      ['county-recorder', firstMonday(1), 2024, '2025-01-06'],
      ['clerk-of-courts', firstMonday(1), 2024, '2025-01-06'],
      ['county-engineer', firstMonday(1), 2024, '2025-01-06'],
      ['county-coroner', firstMonday(1), 2024, '2025-01-06'],
      // Summit County Charter secs. 2.01, 3.01.1 and 4.01(2)(c): January 1.
      ['summit-county-executive', january1, 2024, '2025-01-01'],
      ['summit-council-at-large', january1, 2026, '2027-01-01'],
      ['summit-council-district', january1, 2024, '2025-01-01'],
      ['summit-fiscal-officer', january1, 2024, '2025-01-01'],
    ];
    for (const [key, rule, year, first] of cases) {
      const termStart = countyEntry(key).term_start;
      expect(termStart?.value, key).toEqual(rule);
      expect(termStartDate(rule, year), key).toBe(first);
    }
    expect(countyEntry('sheriff').term_start?.citation).toBe('R.C. 311.01(A)');
    // R.C. 305.01 starts the commissioners' terms on January 1, 2, and 3 by seat.
    const commStart = countyEntry('county-commissioner').term_start;
    expect(commStart?.value).toEqual({
      kind: 'per_seat',
      seats: [
        { seat_label: 'Seat 1', start: { month: 1, day: 1, nth_weekday: null, year_offset: 1 } },
        { seat_label: 'Seat 2', start: { month: 1, day: 2, nth_weekday: null, year_offset: 1 } },
        { seat_label: 'Seat 3', start: { month: 1, day: 3, nth_weekday: null, year_offset: 1 } },
      ],
    });
    if (commStart) {
      expect(termStartDate(commStart.value, 2026, { seatLabel: 'Seat 1' })).toBe('2027-01-01');
      expect(termStartDate(commStart.value, 2026, { seatLabel: 'Seat 2' })).toBe('2027-01-02');
      expect(termStartDate(commStart.value, 2026, { seatLabel: 'Seat 3' })).toBe('2027-01-03');
    }
    // Cuyahoga County Charter 2.01, 3.02: Executive and Council begin on January 1.
    const jan1After = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    expect(countyEntry('cuyahoga-county-executive').term_start?.value).toEqual(jan1After);
    expect(countyEntry('cuyahoga-council-district-1').term_start?.value).toEqual(jan1After);
  });
});
