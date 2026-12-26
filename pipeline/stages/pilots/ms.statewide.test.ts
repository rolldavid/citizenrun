// Mississippi's statewide family (D-950, D-951): its fragment checked alone, validated with the
// family's rules part, and expanded over the saved state unit and stage 2's office refs. Every
// expected value is written by hand from the fragment, the saved units and the cited sections, never
// computed by the code under test. The test asserts only on this family's offices.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { msRules } from '@citizenrun/rules/states/ms';
import { msHolidays } from '@citizenrun/rules/states/ms/holidays';
import { msStatewidePart } from '@citizenrun/rules/states/ms/statewide';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ms', 'statewide.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ms', 'statewide');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const STATE = 'state:MS';

/**
 * The ids of the sections `fragmentTemplateForTest` takes from the fixture template (its
 * government types, special districts and party committee), answered with no contest and no track:
 * no assertion reads them.
 */
const stubSections: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ms_county_general', 'ms_local_odd', 'ms_state_primary'],
  trackSets: ['ms_nonpartisan', 'ms_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

const rules: StateRules = composeStateRules({
  state: 'MS',
  holidays: msHolidays,
  parts: [msStatewidePart, stubSections],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ms-statewide-'));
  const templatePath = join(dir, 'ms.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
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

const EXECUTIVES = [
  ['Governor of Mississippi', 'governor'],
  ['Lieutenant Governor of Mississippi', 'statewide-executive-other'],
  ['Mississippi Secretary of State', 'secretary-of-state'],
  ['Mississippi Attorney General', 'attorney-general'],
  ['Mississippi State Treasurer', 'state-treasurer'],
  ['Mississippi State Auditor', 'statewide-executive-other'],
  ['Mississippi Commissioner of Agriculture and Commerce', 'statewide-executive-other'],
  ['Mississippi Commissioner of Insurance', 'insurance-commissioner'],
] as const;

const DISTRICTS = ['Northern', 'Central', 'Southern'] as const;
const commission = (body: 'Public Service' | 'Transportation', district: string) =>
  `${body} Commissioner, ${district} District`;

/**
 * The 2027 cycle inside the window (to 2029-11-30): the first and second primaries of each party
 * (23-15-191; the Register's Democratic and Republican primaries), the general and the general
 * runoff (Const. sec. 140, 23-15-193(2) as amended by Laws 2025, HB 291), in the harness's order.
 */
const CYCLE_2027 = [
  '2027-08-03 primary democratic',
  '2027-08-03 primary republican',
  '2027-08-31 primary_runoff democratic',
  '2027-08-31 primary_runoff republican',
  '2027-11-02 general',
  '2027-11-30 general_runoff',
];

describe('MS statewide family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'statewide', reference, { state: 'MS' })).toEqual({ ok: true });
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'MS',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    expect(fragment.stubbed).not.toContain('statewide');
    expect(fragment.stubbed).not.toContain('legislature');
    expect(fragment.template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
  });

  it("every id of the part is named by the fragment, and every id it names is the part's", async () => {
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'statewide.yaml');
    const text = JSON.stringify(own);
    const named = new Set(
      [...text.matchAll(/"(?:schedule|track_set)":"([a-z0-9_]+)"/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...new Set([...msStatewidePart.schedules, ...msStatewidePart.trackSets])].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    for (const [title, type] of EXECUTIVES) {
      const found = office(title);
      expect([found.office_type_id, found.seats, found.district_key], title).toEqual([
        type,
        1,
        'tiger:state:28',
      ]);
    }
    expect(office('Governor of Mississippi').partisan).toBe(true);
  });

  it('appellate seats by district', () => {
    // The commissioners are elected from the three Supreme Court districts; with no loaded layer
    // each district is a fallback on the state keyed by its label ('Northern District'), so both
    // commissions of one district share it.
    for (const district of DISTRICTS) {
      const key = `parent_fallback:${STATE}:${district.toLowerCase()}-district`;
      const psc = office(commission('Public Service', district));
      expect([psc.office_type_id, psc.seats, psc.district_key]).toEqual([
        'utility-commission',
        1,
        key,
      ]);
      const mtc = office(commission('Transportation', district));
      expect([mtc.office_type_id, mtc.seats, mtc.district_key]).toEqual([
        'statewide-executive-other',
        1,
        key,
      ]);
    }
  });

  it('the retirement system trustees are one office of eight seats', () => {
    const trustees = office(
      "Public Employees' Retirement System Board of Trustees, members elected by the members of the system",
    );
    expect([trustees.office_type_id, trustees.seats, trustees.partisan]).toEqual([
      'pension-board',
      8,
      null,
    ]);
    // The system's board sets its own election dates: no election is generated.
    expect(electionsOf(run, trustees.slug)).toEqual([]);
  });

  it('stage 2 holds both chambers and the federal offices', async () => {
    // Miss. Const. art. 4, secs. 33 to 35: a Senate and a House of Representatives; the saved refs
    // come from stage 2 (52 Senate and 122 House districts, four congressional districts).
    const units = await loadPilotUnits(UNITS);
    const count = (type: string) => units.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([52, 122, 4, 2]);
  });

  it('elections follow the schedules', () => {
    for (const [title] of EXECUTIVES) {
      expect(dates(title), title).toEqual(CYCLE_2027);
    }
    for (const district of DISTRICTS) {
      expect(dates(commission('Public Service', district))).toEqual(CYCLE_2027);
      expect(dates(commission('Transportation', district))).toEqual(CYCLE_2027);
    }
  });

  it('the 2027 qualifying window follows the state calendar and code', () => {
    const governor = office('Governor of Mississippi');
    const primary = electionsOf(run, governor.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    const tracks = run.deadlines.tracks
      .filter((t) => t.election_key === primary?.source_key)
      .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    // The state calendar opens qualifying January 4. Section 23-15-299 sets the deadline.
    expect(tracks).toEqual([['party_primary', '2027-01-04', '2027-02-01', '17:00']]);
    const runoff = electionsOf(run, governor.slug).find((e) => e.kind === 'general_runoff');
    expect(run.deadlines.tracks.filter((t) => t.election_key === runoff?.source_key)).toEqual([]);
  });
});

/** An office's statute powers by hand: its title, its entry key and each power id with its relevance. */
type StatutePowers = readonly [string, string, readonly (readonly [string, number])[]];

const STATUTE_POWERS: readonly StatutePowers[] = [
  // Const. art. 4, sec. 72 (the veto); 23-15-211 (the State Board of Election Commissioners).
  [
    'Governor of Mississippi',
    'governor',
    [
      ['state-legislation', 2],
      ['election-administration', 2],
    ],
  ],
  // Const. art. 5, sec. 129: president of the Senate, with the casting vote.
  ['Lieutenant Governor of Mississippi', 'lieutenant-governor', [['state-legislation', 2]]],
  // 23-15-211; 23-15-815(a): the forms and rules of the campaign finance article.
  [
    'Mississippi Secretary of State',
    'secretary-of-state',
    [
      ['election-administration', 2],
      ['election-rules-enforcement', 2],
    ],
  ],
  ['Mississippi Attorney General', 'attorney-general', [['election-administration', 2]]],
  // 27-105-33 (the state's excess funds); 25-11-15(2)(a) (a trustee of the retirement system).
  [
    'Mississippi State Treasurer',
    'state-treasurer',
    [
      ['public-fund-investment', 3],
      ['pension-investment', 2],
    ],
  ],
  // 77-3-5 (retail rates); 77-3-11(2) (certificates for generating and transmitting equipment).
  [
    'Public Service Commissioner, Central District',
    'public-service-commissioner-central-district',
    [
      ['utility-rates', 3],
      ['utility-resource-plans', 3],
    ],
  ],
  // 25-11-121(4): the board sells and disposes of the system's investments.
  [
    "Public Employees' Retirement System Board of Trustees, members elected by the members of the system",
    'pers-board-elected-trustees',
    [['pension-investment', 3]],
  ],
];

describe('Mississippi statute pass, statewide', () => {
  // The merged template (every family's fragment) with the registered module, over this family's
  // saved state unit. Power ids and relevances are written by hand from the cited sections; each
  // row's quote and source are the template entry's own.
  let merged: PilotRun;
  let mergedDir: string;

  beforeAll(async () => {
    mergedDir = await mkdtemp(join(tmpdir(), 'ms-statute-statewide-'));
    const templatePath = join(mergedDir, 'ms.yaml');
    await writeFile(
      templatePath,
      await readTemplateFile(join(repoRoot(), 'data', 'templates', 'ms')),
    );
    merged = await runPilotExpansion({
      templatePath,
      rules: msRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  afterAll(async () => {
    await rm(mergedDir, { recursive: true, force: true });
  });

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

  function powerRows(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  it('statute powers carry their quotes', () => {
    for (const [title, key, powers] of STATUTE_POWERS) {
      const own = entry(key).powers;
      expect(
        own.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      // The expansion writes an office's rows in source-key order, by power id.
      expect(powerRows(title), title).toEqual(
        own
          .map((p) => [p.power, p.relevance, p.quote, p.source_url])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      );
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The Commissioner of Insurance reviews and holds hearings on insurance rate filings.
    expect(entry('commissioner-of-insurance').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['insurance-rate-review', 3],
    ]);
    expect(
      powerRows('Mississippi Commissioner of Insurance').map(([id, rel, quote]) => [
        id,
        rel,
        quote !== null,
      ]),
    ).toEqual([['insurance-rate-review', 3, true]]);
    // The Attorney General's default (labor-law-enforcement) is not carried: the entry's list
    // replaces it.
    expect(powerRows('Mississippi Attorney General').map((row) => row[0])).toEqual([
      'election-administration',
    ]);
    // The State Auditor carries public-fund-investment (§ 7-7-211(a)) and the Transportation
    // Commissioners carry local-transport-funding (§ 65-1-8(1)(a)), both quoted.
    expect(
      powerRows('Mississippi State Auditor').map(([id, rel, quote, url]) => [
        id,
        rel,
        quote !== null,
        url,
      ]),
    ).toEqual([
      [
        'public-fund-investment',
        2,
        true,
        'https://billstatus.ls.state.ms.us/documents/2026/html/HB/1000-1099/HB1010IN.htm',
      ],
    ]);
    expect(
      powerRows('Transportation Commissioner, Northern District').map(([id, rel, quote, url]) => [
        id,
        rel,
        quote !== null,
        url,
      ]),
    ).toEqual([
      [
        'local-transport-funding',
        3,
        true,
        'https://billstatus.ls.state.ms.us/documents/2026/html/HB/1000-1099/HB1049PS.htm',
      ],
    ]);
  });

  it("legislators carry the constitution's qualifications", () => {
    const ban =
      'may not hold an office in the executive or judicial department: accepting one vacates the seat';
    expect(
      chamberEligibility(merged.template, 'state-senate', 'state:MS|state-senate')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '25'],
      ['residency', 'actual resident of the district for the two years before the election'],
      ['registered_voter', 'qualified elector of Mississippi for four years'],
      ['outside_employment_ban', ban],
    ]);
    expect(
      chamberEligibility(merged.template, 'state-house', 'state:MS|state-house')?.map((e) => [
        e.kind,
        e.value,
      ]),
    ).toEqual([
      ['min_age', '21'],
      [
        'residency',
        'resident citizen of Mississippi for four years and of the district for two years, immediately before the election',
      ],
      ['registered_voter', 'qualified elector of Mississippi'],
      ['outside_employment_ban', ban],
    ]);
    for (const chamber of merged.template.template.legislature) {
      expect(
        chamber.job_restrictions.map((r) => r.citation),
        chamber.office_type,
      ).toEqual(['Miss. Const. art. 1, sec. 2']);
    }
  });

  it('terms start as the law says', () => {
    // 7-1-1 (the Governor: the Tuesday next after the first day of the legislative session) and
    // 25-1-3 (other state officers: the Thursday next after it) count from the session's first
    // day, the Tuesday after the first Monday of January (Const. art. 4, sec. 36). No fixed day and
    // no nth weekday of January states either, so no chamber or statewide entry carries a term
    // start.
    for (const chamber of merged.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        kind: 'on_or_after',
        month: 1,
        from_day: 2,
        weekday: 'tue',
        year_offset: 1,
      });
      expect(
        chamber.term_start ? termStartDate(chamber.term_start.value, 2027) : null,
        chamber.office_type,
      ).toBe('2028-01-04');
    }
    for (const key of [
      'governor',
      'secretary-of-state',
      'public-service-commissioner-central-district',
    ]) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });
});
