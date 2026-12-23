// Florida's school and education boards fragment, alone (D-950): checked as a fragment and
// expanded over the captured rows of five units in Miami-Dade (12086), Orange (12095), Liberty
// (12077) and Monroe (12087) counties: the Dade County school district, whose nine residence areas
// the Supervisor of Elections' documents name and whose superintendent is appointed; Miami Dade
// College, whose trustees are appointed (Art. IX, s. 8(c)); the Orange County school district,
// whose own page sizes its board; the Liberty County school district, with an elected
// superintendent and a board on the placeholder entry; and the Monroe County school district, with
// an appointed superintendent and a board on the placeholder entry; with the schools part composed
// alone on the federal holiday list. Every expected value is written by hand from the fragment, the
// cited sections and the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { flRules } from '@citizenrun/rules/states/fl';
import {
  FL_SCHOOL_BOARD,
  FL_SCHOOL_SUPERINTENDENT,
  flSchoolsPart,
} from '@citizenrun/rules/states/fl/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import type { RelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'fl', 'schools');

const DADE = 'census:102102'; // the Dade County school district (03)
const MIAMI_DADE_COLLEGE = 'census:178607'; // a Florida College System institution (04)
const ORANGE = 'census:102110';
const LIBERTY = 'census:184786';
const MONROE = 'census:124396';

const SCHOOL_UNITS = [DADE, MIAMI_DADE_COLLEGE, ORANGE, LIBERTY, MONROE] as const;

const MIAMI_DADE_KEYS = Array.from(
  { length: 9 },
  (_, i) => `miami-dade-school-board-district-${String(i + 1)}`,
);

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  ...MIAMI_DADE_KEYS,
  'orange-school-board',
  'broward-school-board',
  'palm-beach-school-board',
  'pinellas-school-board',
  'hillsborough-school-board',
  'school-board',
  'superintendent-of-schools-a',
  'superintendent-of-schools-b',
]);

/** The 39 districts whose superintendent is elected, as EDR's Table 3 marks them. */
const ELECTED_SUPERINTENDENTS = [
  'Baker',
  'Bay',
  'Bradford',
  'Calhoun',
  'Citrus',
  'Clay',
  'Columbia',
  'DeSoto',
  'Dixie',
  'Franklin',
  'Gadsden',
  'Gilchrist',
  'Glades',
  'Gulf',
  'Hamilton',
  'Hardee',
  'Hendry',
  'Highlands',
  'Holmes',
  'Jackson',
  'Jefferson',
  'Lafayette',
  'Lee',
  'Leon',
  'Levy',
  'Liberty',
  'Madison',
  'Nassau',
  'Okaloosa',
  'Pasco',
  'Putnam',
  'Santa Rosa',
  'Sumter',
  'Suwannee',
  'Taylor',
  'Union',
  'Wakulla',
  'Walton',
  'Washington',
];

const federal = (year: number) => ({ state: 'FL', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids no Florida part
 * of this package exports. A test-only part declares those ids, and only those, with no contests,
 * so the merged template validates while every id of this fragment must be one the schools part
 * exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const own = new Set(flSchoolsPart.schedules);
  const ownTracks = new Set(flSchoolsPart.trackSets);
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter((id) => !own.has(id)),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter((id) => !ownTracks.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'FL', holidays: federal, parts: [flSchoolsPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'fl-schools-'));
  const templatePath = join(tmp, 'fl.yaml');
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

type Row = [string, string, number, boolean];

/** This family's offices of a unit as [title, office type, seats, placeholder], by title. */
function own(key: string): Row[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function schoolEntries(): readonly OfficeEntry[] {
  return template.government_types
    .filter((t) => t.kind === 'school_district')
    .flatMap((t) => t.offices);
}

function electionRows(slug: string): [string, string, string | null][] {
  return electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);
}

describe('Florida school and education boards fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'schools', { officeTypeIds }, { state: 'FL' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'FL',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const entries = schoolEntries();
    expect(entries.map((o) => o.key)).toEqual([
      ...MIAMI_DADE_KEYS,
      'orange-school-board',
      'broward-school-board',
      'palm-beach-school-board',
      'pinellas-school-board',
      'hillsborough-school-board',
      'school-board',
      'superintendent-of-schools-a',
      'superintendent-of-schools-b',
    ]);
    expect(template.statewide.filter((o) => OWN_KEYS.has(o.key))).toEqual([]);
    const ids = [FL_SCHOOL_BOARD, FL_SCHOOL_SUPERINTENDENT].sort();
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(ids);
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(ids);
    expect([...flSchoolsPart.schedules].sort()).toEqual(ids);
    expect([...flSchoolsPart.trackSets].sort()).toEqual(ids);
  });

  it('the school district types and the placeholder entry', () => {
    const types = template.government_types.filter((t) => t.kind === 'school_district');
    expect(types.map((t) => [t.key, t.school_levels, t.elected.value, t.offices.length])).toEqual([
      ['school-district', ['03 - ELEMENTARY AND SECONDARY'], true, 17],
      // Art. IX, s. 8(c): each college's trustees are appointed by the governor.
      ['florida-college', ['04 - POST-SECONDARY'], false, 0],
    ]);
    const entries = schoolEntries();
    // Art. IX, s. 4(a): five or more members and no default, so the board is the placeholder
    // entry of PIPE-expand step 2 for every district no cited entry sizes (D-772).
    expect(entries.filter((o) => o.placeholder === true).map((o) => o.key)).toEqual([
      'school-board',
    ]);
    // No other school-board entry applies beyond its named district.
    expect(
      [
        ...new Set(
          entries
            .filter((o) => o.office_type === 'school-board' && o.placeholder !== true)
            .map((o) => o.applies_to?.name_pattern),
        ),
      ].sort(),
    ).toEqual([
      '^Broward County School District$',
      '^Dade County School District$',
      '^Hillsborough County School District$',
      '^Orange County School District$',
      '^Palm Beach County School District$',
      '^Pinellas County School District$',
    ]);
    // Every board is on a nonpartisan ballot (Art. IX, s. 4(a)); superintendents on the party one.
    for (const o of entries) {
      expect(o.partisan?.value, o.key).toBe(o.office_type === 'school-superintendent');
    }
  });

  it('a school district elects its superintendent only where cited', () => {
    const patterns = schoolEntries()
      .filter((o) => o.office_type === 'school-superintendent')
      .map((o) => new RegExp(o.applies_to?.name_pattern ?? '^$'));
    for (const county of ELECTED_SUPERINTENDENTS) {
      const name = `${county} County School District`;
      expect(patterns.filter((p) => p.test(name)).length, name).toBe(1);
    }
    for (const name of [
      'Dade County School District',
      'Monroe County School District',
      'Orange County School District',
      'Broward County School District',
    ]) {
      expect(
        patterns.some((p) => p.test(name)),
        name,
      ).toBe(false);
    }
    expect(
      officesOf(run, LIBERTY)
        .filter((o) => o.office_type_id === 'school-superintendent')
        .map((o) => [o.title, o.seats, o.partisan, o.term_years]),
    ).toEqual([['Liberty County School District Superintendent of Schools', 1, true, 4]]);
    for (const key of [DADE, MONROE, ORANGE]) {
      expect(
        officesOf(run, key).filter((o) => o.office_type_id === 'school-superintendent'),
        key,
      ).toEqual([]);
    }
  });

  it('each saved unit expands to its offices', () => {
    // Miami-Dade: nine residence areas, one member each (s. 1001.362).
    expect(own(DADE)).toEqual(
      Array.from({ length: 9 }, (_, i): Row => [
        `Dade County School District Member, District ${String(i + 1)}`,
        'school-board',
        1,
        false,
      ]),
    );
    // Orange County's page: eight members.
    expect(own(ORANGE)).toEqual([
      ['Orange County School District School Board', 'school-board', 8, false],
    ]);
    expect(own(LIBERTY)).toEqual([
      ['Liberty County School District School Board', 'school-board', 1, true],
      [
        'Liberty County School District Superintendent of Schools',
        'school-superintendent',
        1,
        false,
      ],
    ]);
    expect(own(MONROE)).toEqual([
      ['Monroe County School District School Board', 'school-board', 1, true],
    ]);
    // The college's board is appointed: no office and no placeholder.
    expect(officesOf(run, MIAMI_DADE_COLLEGE)).toEqual([]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    for (const [key, title] of [
      [LIBERTY, 'Liberty County School District School Board'],
      [MONROE, 'Monroe County School District School Board'],
    ] as const) {
      const board = officeByTitle(key, title);
      expect(board.placeholder, title).toBe(true);
      expect(board.office_type_id).toBe('school-board');
      expect(board.seats).toBe(1);
      expect(board.seats_up_next).toBeNull();
      expect(board.partisan).toBe(false);
      expect(board.pay_annual_cents).toBeNull();
      expect(run.expand.officePowers.filter((p) => p.office_key === board.slug)).toEqual([]);
      // Step 8 gives the body its elections: every even year's primary and general.
      expect(electionRows(board.slug)).toEqual([
        ['2026-08-18', 'primary', null],
        ['2026-11-03', 'general', null],
        ['2028-08-22', 'primary', null],
        ['2028-11-07', 'general', null],
      ]);
    }
    // The cited districts keep their sourced counts and get no placeholder office for the board.
    const orange = officeByTitle(ORANGE, 'Orange County School District School Board');
    expect([orange.placeholder, orange.seats, orange.body_size, orange.partisan]).toEqual([
      false,
      8,
      8,
      false,
    ]);
    for (const key of [DADE, ORANGE]) {
      expect(officesOf(run, key).filter((o) => o.placeholder)).toEqual([]);
    }
  });

  it('a body elected in parts is up at every even year with its seats up not known', () => {
    const orange = officeByTitle(ORANGE, 'Orange County School District School Board');
    expect(orange.seats_up_next).toBeNull();
    expect(electionRows(orange.slug)).toEqual([
      ['2026-08-18', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-08-22', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('elections follow the schedules', () => {
    // Miami-Dade's odd areas in 2028 (2020 and 2024 before), its even areas in 2026; the window
    // runs from 400 days before 14 December 2026 to 1,095 days after it.
    const area1 = officeByTitle(DADE, 'Dade County School District Member, District 1');
    expect(electionRows(area1.slug)).toEqual([
      ['2028-08-22', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    const area2 = officeByTitle(DADE, 'Dade County School District Member, District 2');
    expect(electionRows(area2.slug)).toEqual([
      ['2026-08-18', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    // The 2026 primary: qualifying from noon Monday 8 June to noon Friday 12 June, petitions due
    // Monday 11 May (ss. 105.031(1), 105.035(4)(b)); the general takes the write-in candidates.
    const [primary, general] = electionsOf(run, area2.slug);
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_due,
      ]),
    ).toEqual([['nonpartisan', '2026-06-08', '2026-06-12', '12:00', '2026-05-11']]);
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['write_in', '2026-06-08', '2026-06-12']]);
    // An elected superintendent: 2028, the multiple of four in the window (s. 100.041(1)).
    const superintendent = officeByTitle(
      LIBERTY,
      'Liberty County School District Superintendent of Schools',
    );
    expect(electionRows(superintendent.slug)).toEqual([
      ['2028-08-22', 'primary', 'democratic'],
      ['2028-08-22', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it("Miami-Dade's members are paid the salary the Supervisor of Elections states", () => {
    for (let n = 1; n <= 9; n += 1) {
      const member = officeByTitle(
        DADE,
        `Dade County School District Member, District ${String(n)}`,
      );
      expect(member.pay_annual_cents).toBe(5501400);
      expect(member.term_years).toBe(4);
    }
  });

  it('resign-to-run is a cited restriction', () => {
    for (const o of schoolEntries()) {
      expect(
        o.job_restrictions.map((r) => [r.kind, r.citation]),
        o.key,
      ).toEqual([['resign_to_run', 's. 99.012(3)(a), F.S.']]);
    }
  });

  it('every school district of the listing has its offices', () => {
    // The family's share of the full-state check: every K-12 district has its board (a cited
    // entry or the placeholder entry's office), and a college has none (appointed).
    for (const key of SCHOOL_UNITS) {
      const count = officesOf(run, key).length;
      if (key === MIAMI_DADE_COLLEGE) {
        expect(count, key).toBe(0);
      } else {
        expect(count, key).toBeGreaterThan(0);
      }
    }
    expect(schoolEntries().find((o) => o.placeholder === true)?.applies_to).toBeNull();
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power is quoted from the Constitution or the Florida Statutes on the Senate's
// site; every expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'fl');
const STATE = 'state:FL';
const STATUTE = (section: string) => `https://www.flsenate.gov/Laws/Statutes/2025/${section}`;
const CONSTITUTION = 'https://www.flsenate.gov/Laws/Constitution';

type PowerRow = [string, number];

describe('Florida statute pass, school', () => {
  let merged: PilotRun;
  let defaults: RelevanceDefaults;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: flRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's entries of this family. */
  function mergedOwn(): OfficeEntry[] {
    return merged.template.template.government_types
      .filter((t) => t.kind === 'school_district')
      .flatMap((t) => t.offices);
  }

  function mergedEntry(key: string): OfficeEntry {
    const found = mergedOwn().find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no school entry ${key}`);
    }
    return found;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powersOf(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The board: operates, controls and supervises the schools and determines the school tax rate
  // within the limits the Constitution and the Legislature prescribe (Art. IX, s. 4(b)); its
  // personnel and their compensation, subject to chapter 1012's salary schedules and bargaining
  // (s. 1001.42(5)(a)); and the investment plan its district must follow, a school district being
  // a unit of local government (ss. 218.415, 218.403(11)).
  const BOARD: PowerRow[] = [
    ['school-governance', 3],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 2],
    ['public-fund-investment', 3],
  ];
  // The elected superintendent: the administration and management of the schools as the board's
  // executive officer (s. 1001.32(3)); the tax levy and the salary schedules only by recommending
  // them to the board (ss. 1001.51(11)(c), 1012.27(2)).
  const SUPERINTENDENT: PowerRow[] = [
    ['school-governance', 2],
    ['property-tax-levy', 1],
    ['public-employee-bargaining', 1],
  ];

  type PowerCase = [unit: string, title: string, key: string, powers: PowerRow[]];
  const CASES: PowerCase[] = [
    [
      DADE,
      'Dade County School District Member, District 3',
      'miami-dade-school-board-district-3',
      BOARD,
    ],
    [ORANGE, 'Orange County School District School Board', 'orange-school-board', BOARD],
    [
      LIBERTY,
      'Liberty County School District Superintendent of Schools',
      'superintendent-of-schools-b',
      SUPERINTENDENT,
    ],
  ];

  const byPower = (a: readonly unknown[], b: readonly unknown[]) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    for (const [unit, title, key, powers] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p): PowerRow => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
      for (const row of rows) {
        const url = row.source_url ?? '';
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
        expect(
          url === CONSTITUTION ||
            /^https:\/\/www\.flsenate\.gov\/Laws\/Statutes\/2025\/[0-9.]+$/.test(url),
          `${title} ${row.power_id} ${url}`,
        ).toBe(true);
      }
    }
    const cited = (key: string, id: string) => {
      const found = mergedEntry(key).powers.find((p) => p.power === id);
      return [found?.citation, found?.source_url];
    };
    expect(cited('orange-school-board', 'school-governance')).toEqual([
      'Art. IX, s. 4(b), Fla. Const.',
      CONSTITUTION,
    ]);
    expect(cited('orange-school-board', 'public-employee-bargaining')).toEqual([
      's. 1001.42(5)(a), F.S.',
      STATUTE('1001.42'),
    ]);
    expect(cited('miami-dade-school-board-district-9', 'public-fund-investment')).toEqual([
      's. 218.415, F.S. (a school district is a unit of local government, s. 218.403(11), F.S.)',
      STATUTE('218.415'),
    ]);
    expect(cited('superintendent-of-schools-a', 'school-governance')).toEqual([
      's. 1001.32(3), F.S.',
      STATUTE('1001.32'),
    ]);
    expect(cited('superintendent-of-schools-a', 'property-tax-levy')).toEqual([
      's. 1001.51(11)(c), F.S.',
      STATUTE('1001.51'),
    ]);
    expect(cited('superintendent-of-schools-a', 'public-employee-bargaining')).toEqual([
      's. 1012.27(2), F.S.',
      STATUTE('1012.27'),
    ]);
    expect(
      powersOf(LIBERTY, 'Liberty County School District Superintendent of Schools').find(
        (r) => r.power_id === 'school-governance',
      )?.quote,
    ).toBe(
      'Responsibility for the administration and management of the schools and for the supervision of instruction in the district shall be vested in the district school superintendent as the secretary and executive officer of the district school board, as provided by law.',
    );
    // The sections are general law for every district, so every board entry carries one list
    // (the placeholder entry's included) and both superintendent entries another.
    const board = mergedEntry('orange-school-board').powers;
    for (const entry of mergedOwn().filter((o) => o.office_type === 'school-board')) {
      expect(entry.powers, entry.key).toEqual(board);
    }
    expect(mergedEntry('superintendent-of-schools-b').powers).toEqual(
      mergedEntry('superintendent-of-schools-a').powers,
    );
    // The placeholder entry's office takes no power rows until its seats are known (PIPE-expand
    // step 2), though the entry's list stands ready.
    const placeholder = mergedOffice(MONROE, 'Monroe County School District School Board');
    expect(placeholder.placeholder).toBe(true);
    expect(merged.expand.officePowers.filter((p) => p.office_key === placeholder.slug)).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The board's list replaces its type's four defaults. Not carried: abatements that cut school
    // revenue, since an economic development exemption "applies only to taxes levied by the
    // respective unit of government granting the exemption" (s. 196.1995) and no section read lets
    // the school board grant or refuse one.
    const boardDefaults = defaults.get('school-board');
    expect([...(boardDefaults ?? new Map<string, number>())]).toEqual([
      ['school-governance', 3],
      ['school-tax-abatements', 2],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
    ]);
    const rows = powersOf(ORANGE, 'Orange County School District School Board');
    expect(rows.map((r) => r.power_id)).not.toContain('school-tax-abatements');
    const relevance = (id: string) => rows.find((r) => r.power_id === id)?.relevance;
    // Carried at the default's relevance, now quoted.
    for (const id of ['school-governance', 'property-tax-levy', 'public-employee-bargaining']) {
      expect(relevance(id), id).toBe(boardDefaults?.get(id));
    }
    // A power the statute grants that is not a default of the type.
    expect(boardDefaults?.has('public-fund-investment')).toBe(false);
    expect(relevance('public-fund-investment')).toBe(3);
    expect(rows.every((r) => r.quote !== null)).toBe(true);
    // The superintendent's type has no national default: its rows are the statute's alone.
    expect(defaults.get('school-superintendent')).toBeUndefined();
    expect(
      powersOf(LIBERTY, 'Liberty County School District Superintendent of Schools')
        .map((r): PowerRow => [r.power_id, r.relevance])
        .sort(byPower),
    ).toEqual([...SUPERINTENDENT].sort(byPower));
  });

  it('terms start as the law says', () => {
    // "The term of office of a school board member and of a superintendent of schools shall begin
    // on the second Tuesday following the general election in which such member or
    // superintendent is elected" (s. 100.041(3)(a)): a day the term-start shape (a fixed day, or
    // the nth weekday of a month) cannot hold, so no entry writes one and each office's term end
    // stays "not known yet".
    const own = mergedOwn();
    expect(own).toHaveLength(17);
    for (const entry of own) {
      expect(entry.term_start, entry.key).toBeNull();
    }
    // The nearest rule the shape holds, the third Tuesday of November, is the statute's day after
    // the 2026 general election (November 3, so November 17) and a week early after the 2022 one
    // (November 8, so November 22, the fourth Tuesday).
    const thirdTuesday = {
      month: 11,
      day: null,
      nth_weekday: { n: 3, weekday: 'tue' as const },
      year_offset: 0,
    };
    expect(termStartDate(thirdTuesday, 2026)).toBe('2026-11-17');
    expect(termStartDate(thirdTuesday, 2022)).toBe('2022-11-15');
  });

  it('school and district pay and ceilings', () => {
    // Miami-Dade's members: the salary the Supervisor of Elections states (s. 1001.395); no
    // statute states a maximum this template can hold, so the maximum columns stay null.
    const member = mergedOffice(DADE, 'Dade County School District Member, District 4');
    expect([
      member.pay_kind,
      member.pay_amount_cents,
      member.pay_period,
      member.pay_annual_cents,
      member.pay_max_cents,
      member.pay_max_period,
      member.pay_max_annual_cents,
    ]).toEqual(['salary', 5501400, 'year', 5501400, null, null, null]);
    // Every other board: s. 1001.395(3) makes the salary the formula amount or the district's
    // beginning salary for teachers with a bachelor's degree, whichever is less. No official
    // source read states that lesser figure for a district, and a figure computed by hand is never
    // written, so pay stays "not known yet".
    for (const [unit, title] of [
      [ORANGE, 'Orange County School District School Board'],
      [LIBERTY, 'Liberty County School District School Board'],
      [MONROE, 'Monroe County School District School Board'],
    ] as const) {
      const office = mergedOffice(unit, title);
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_annual_cents, office.pay_max_cents],
        title,
      ).toEqual([null, null, null, null]);
    }
    expect(mergedEntry('orange-school-board').pay).toBeNull();
    expect(mergedEntry('school-board').pay).toBeNull();
    // The elected superintendent's pay is the county pay formula (s. 1001.47) the module computes,
    // never a figure written in the template. For Liberty it is $152,716 a year, the figure the
    // Office of Economic and Demographic Research's Table 3 for fiscal year 2026-27 states for the
    // county's school superintendent; no maximum.
    expect(mergedEntry('superintendent-of-schools-b').pay).toEqual({ rule: 'county_pay' });
    const superintendent = mergedOffice(
      LIBERTY,
      'Liberty County School District Superintendent of Schools',
    );
    expect([superintendent.pay_annual_cents, superintendent.pay_max_cents]).toEqual([
      15271600,
      null,
    ]);
  });

  it('elected superintendents, regents and township officers', () => {
    // Art. IX, s. 5: a superintendent elected at the general election in each year that is a
    // multiple of four, unless the district has made the office appointive; Liberty's is elected.
    expect(
      officesOf(merged, LIBERTY)
        .filter((o) => o.office_type_id === 'school-superintendent')
        .map((o) => [o.title, o.office_type_id, o.seats, o.partisan, o.term_years]),
    ).toEqual([
      [
        'Liberty County School District Superintendent of Schools',
        'school-superintendent',
        1,
        true,
        4,
      ],
    ]);
    for (const unit of [DADE, ORANGE, MONROE]) {
      expect(
        officesOf(merged, unit).filter((o) => o.office_type_id === 'school-superintendent'),
        unit,
      ).toEqual([]);
    }
    // No regent, college trustee or state board member is elected: the Board of Governors and
    // each university's trustees are appointed (Art. IX, s. 7(c), (d)), as are the college
    // trustees (Art. IX, s. 8(c)) and the State Board of Education (Art. IX, s. 2).
    const whole = merged.template.template;
    const everyEntry = [
      ...whole.statewide,
      ...whole.government_types.flatMap((t) => t.offices),
      ...whole.special_districts.flatMap((b) => b.offices),
    ];
    for (const type of ['university-regent', 'community-college-board', 'state-education-board']) {
      expect(
        everyEntry.filter((o) => o.office_type === type).map((o) => o.key),
        type,
      ).toEqual([]);
      expect(
        officesOf(merged, STATE).filter((o) => o.office_type_id === type),
        type,
      ).toEqual([]);
    }
    expect(officesOf(merged, MIAMI_DADE_COLLEGE)).toEqual([]);
  });
});
