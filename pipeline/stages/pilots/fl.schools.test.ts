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
import {
  FL_SCHOOL_BOARD,
  FL_SCHOOL_SUPERINTENDENT,
  flSchoolsPart,
} from '@citizenrun/rules/states/fl/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
      ['school-district', ['03 - ELEMENTARY AND SECONDARY'], true, 13],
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
    ).toEqual(['^Dade County School District$', '^Orange County School District$']);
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
