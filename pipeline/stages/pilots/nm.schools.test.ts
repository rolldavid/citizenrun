// New Mexico's school and education boards fragment (D-950): checked alone, and expanded over saved
// units of Bernalillo, Doña Ana, San Juan and Santa Fe counties with the family's rules part. Every
// expected value below is written by hand from the fragment, the saved units and the cited sections,
// never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { nmSchoolsPart } from '@citizenrun/rules/states/nm/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nm', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nm', 'schools');
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'local-school-board-1',
  'local-school-board-2',
  'local-school-board-districts-1',
  'local-school-board-districts-2',
  'albuquerque-board-of-education',
  'central-new-mexico-community-college-board',
  'new-mexico-junior-college-board',
  'san-juan-college-board',
  'luna-community-college-board',
]);

/** The Public Education Commission's ten seats: `statewide` entries on the commission's own roster (D-965). */
const PEC_KEYS: readonly string[] = [
  'public-education-commission-district-1',
  'public-education-commission-district-2',
  'public-education-commission-district-3',
  'public-education-commission-district-4',
  'public-education-commission-district-5',
  'public-education-commission-district-6',
  'public-education-commission-district-7',
  'public-education-commission-district-8',
  'public-education-commission-district-9',
  'public-education-commission-district-10',
];

const ALBUQUERQUE = 'census:109441'; // 03, Albuquerque Public Schools (Bernalillo)
const LAS_CRUCES = 'census:181435'; // 03, Las Cruces Public Schools (Doña Ana)
const HATCH = 'census:109449'; // 03, Hatch Valley Municipal Schools (Doña Ana)
const SAN_JUAN_COLLEGE = 'census:109455'; // 04, San Juan College (San Juan)
const SANTA_FE_CC = 'census:131190'; // 04, Santa Fe Community College (Santa Fe)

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
  scratch = await mkdtemp(join(tmpdir(), 'nm-schools-'));
  const templatePath = join(scratch, 'nm.yaml');
  await writeFile(templatePath, fragment.text);
  const rules = composeStateRules({
    state: 'NM',
    holidays: (year) => ({ state: 'NM', year, holidays: [] }),
    parts: [nmSchoolsPart, stubbedSectionsPart(fragment.template, nmSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** The template key of each expanded office, by slug. */
function templateKeyOf(slug: string): string | null {
  return run.expand.officeRefs.find((ref) => ref.slug === slug)?.template_key ?? null;
}

/** This family's offices of a unit, and its placeholder: [office type, title, seats, placeholder]. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKeyOf(o.slug);
      return k === null || OWN_KEYS.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function districtOffices(title: string, count: number, type: string) {
  return Array.from({ length: count }, (_, i) => [
    type,
    `${title}, District ${String(i + 1)}`,
    1,
    false,
  ]);
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

describe('NM school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'NM' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("the part's ids are the ones the fragment names", async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of nmSchoolsPart.schedules) {
      expect(text.includes(`schedule: '${id}'`), id).toBe(true);
    }
    for (const id of nmSchoolsPart.trackSets) {
      expect(text.includes(`track_set: '${id}'`), id).toBe(true);
    }
    const named = templateOfficeEntries(fragment.template).filter(({ entry }) =>
      OWN_KEYS.has(entry.key),
    );
    expect(
      fragment.template.statewide.map((entry) => [entry.key, entry.schedule, entry.track_set]),
    ).toEqual(PEC_KEYS.map((key) => [key, 'nm_school_pec', 'nm_school_pec_partisan']));
    expect(named.map(({ entry }) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    for (const { entry } of named) {
      expect([entry.schedule, entry.track_set], entry.key).toEqual([
        'nm_school_local_election',
        'nm_school_local_nonpartisan',
      ]);
    }
  });

  it('the school and college types are elected, and the commission is the only statewide entry', () => {
    const school = fragment.template.government_types.find((t) => t.key === 'school-district');
    expect(school?.elected.value).toBe(true);
    expect(school?.elected.citation).toBe('NMSA 1978, § 22-5-8(A)');
    expect(school?.school_levels).toEqual(['03 - ELEMENTARY AND SECONDARY']);
    const college = fragment.template.government_types.find((t) => t.key === 'community-college');
    expect(college?.elected.value).toBe(true);
    expect(college?.elected.citation).toBe('NMSA 1978, § 21-13-8(B)');
    expect(college?.school_levels).toEqual(['04 - POST-SECONDARY']);
    // The secretary of public education and the university regents are appointed (NMSA 1978,
    // 9-24-5, 21-3-4): no entry. The Public Education Commission's ten districts are the only
    // `state-education-board` entries, each with the commission's member list by district as its
    // roster and no Wikidata item.
    const types = new Set(['school-superintendent', 'university-regent']);
    expect(
      templateOfficeEntries(fragment.template).filter(({ entry }) => types.has(entry.office_type)),
    ).toEqual([]);
    expect(
      fragment.template.statewide.map((entry) => [
        entry.office_type,
        entry.seats.label_pattern,
        entry.wikidata_position,
        entry.roster_url,
      ]),
    ).toEqual(
      PEC_KEYS.map((_, i) => [
        'state-education-board',
        `District ${String(i + 1)}`,
        null,
        'https://webnew.ped.state.nm.us/bureaus/public-education-commission/pec-districts-and-charter-school-directory/',
      ]),
    );
  });

  it("the commission's districts are elected in their own years", () => {
    // 22-3B-2: ten members, one from each district; 22-3B-3(A): four-year terms; 1-8-33(C)(1): the
    // candidates are nominated in their party's primary.
    const pec = run.expand.offices
      .filter((o) => o.office_type_id === 'state-education-board')
      .map((o) => [o.title, o.seats, o.body_size, o.term_years, o.partisan] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    expect(pec).toEqual(
      [1, 10, 2, 3, 4, 5, 6, 7, 8, 9].map(
        (n) => [`Public Education Commission, District ${String(n)}`, 1, 10, 4, true] as const,
      ),
    );
    // The window runs from 400 days before 15 January 2026 to 1,095 days after it (14 January
    // 2029). District 2 is elected in 2022 and every fourth year (22-3B-3(C)): the 2 June 2026
    // primaries of the Democratic and Republican parties and the 3 November 2026 general. District
    // 1 in 2024 and every fourth year (22-3B-3(D)): 6 June and 7 November 2028.
    const dates = (n: number) =>
      electionsOf(run, officeTitled(`Public Education Commission, District ${String(n)}`).slug).map(
        (e) => [e.election_date, e.kind, e.party],
      );
    expect(dates(2)).toEqual([
      ['2026-06-02', 'primary', 'democratic'],
      ['2026-06-02', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(dates(1)).toEqual([
      ['2028-06-06', 'primary', 'democratic'],
      ['2028-06-06', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    // The filing days: the second Tuesday of March (1-8-26(B)), the third (1-8-36.1(C)), and the
    // twenty-third day after the primary (1-8-52(A), 1-8-66(A)).
    const elections = electionsOf(
      run,
      officeTitled('Public Education Commission, District 2').slug,
    );
    expect(
      elections
        .filter((e) => e.party !== 'republican')
        .map((e) => tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on])),
    ).toEqual([
      [
        ['party_primary', '2026-03-10', '2026-03-10'],
        ['write_in', '2026-03-17', '2026-03-17'],
      ],
      [
        ['independent', '2026-06-25', '2026-06-25'],
        ['write_in', '2026-06-25', '2026-06-25'],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // 22-5-3: Albuquerque's seven-member board, one member from each of seven districts.
    expect(own(ALBUQUERQUE)).toEqual(
      districtOffices('Albuquerque Public Schools Board of Education', 7, 'school-board'),
    );
    // 22-5-1, 22-5-1.1: five members from five single-member districts.
    expect(own(LAS_CRUCES)).toEqual(
      districtOffices('Las Cruces Public Schools Board of Education', 5, 'school-board'),
    );
    // 22-5-1: five members at large.
    expect(own(HATCH)).toEqual([
      ['school-board', 'Hatch Valley Municipal Schools Board of Education', 5, false],
    ]);
    // 21-13-8.1: seven members from single-member districts.
    expect(own(SAN_JUAN_COLLEGE)).toEqual(
      districtOffices('San Juan College Board', 7, 'community-college-board'),
    );
    // No district count read for Santa Fe Community College: the unit's placeholder (PIPE-expand
    // step 3), one seat, every act-on field null.
    expect(own(SANTA_FE_CC)).toEqual([['school-board', 'Santa Fe Community College', 1, true]]);
  });

  it('a board elected by districts sits on its own district fallbacks', () => {
    for (const [unit, title, size, term] of [
      [ALBUQUERQUE, 'Albuquerque Public Schools Board of Education', 7, 4],
      [LAS_CRUCES, 'Las Cruces Public Schools Board of Education', 5, 4],
      [SAN_JUAN_COLLEGE, 'San Juan College Board', 7, 6],
    ] as const) {
      const office = officeTitled(`${title}, District 2`);
      expect(office.district_key, title).toBe(`parent_fallback:${unit}:district-2`);
      expect(office.body_size, title).toBe(size);
      expect(office.term_years, title).toBe(term);
      expect(office.partisan, title).toBe(false);
      // No stagger group can be written for a by-district board, and the Act states no split of
      // the districts by year, so no election year is guessed (D-923).
      expect(electionsOf(run, office.slug), title).toEqual([]);
      expect(office.seats_up_next, title).toBeNull();
    }
  });

  it('an at-large board is elected at each regular local election, seats up unknown', () => {
    // 22-5-8(A): four-year terms from a regular local election, which is biennial (1-22-2(E)), and
    // 22-5-3.1(B) elects the members in parts: each regular local election in the window is the
    // board's (D-993 item 1), on the first Tuesday after the first Monday of November of an odd year
    // (1-22-3(A)): 4 November 2025 and 2 November 2027. The filing day is the seventieth day before
    // (1-22-7(A)) and the write-in day the sixty-third (1-22-8.1(C)).
    const office = officeTitled('Hatch Valley Municipal Schools Board of Education');
    expect(office.district_key).toBe('tiger:unsd:3501230');
    expect(office.body_size).toBe(5);
    expect(office.term_years).toBe(4);
    expect(office.partisan).toBe(false);
    expect(office.seats_up_next).toBeNull();
    const elections = electionsOf(run, office.slug);
    expect(elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
    ]);
    expect(
      elections.map((e) =>
        tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on]),
      ),
    ).toEqual([
      [
        ['nonpartisan', '2025-08-26', '2025-08-26'],
        ['write_in', '2025-09-02', '2025-09-02'],
      ],
      [
        ['nonpartisan', '2027-08-24', '2027-08-24'],
        ['write_in', '2027-08-31', '2027-08-31'],
      ],
    ]);
  });

  it('a college with no district count read gets its placeholder', () => {
    const [placeholder] = officesOf(run, SANTA_FE_CC);
    expect(placeholder?.placeholder).toBe(true);
    expect(placeholder?.seats).toBe(1);
    expect(placeholder?.body_size).toBeNull();
    expect(placeholder?.term_years).toBeNull();
    expect(placeholder?.partisan).toBeNull();
    expect(placeholder?.district_key).toBe('county_approx:census:131190');
    expect(electionsOf(run, placeholder?.slug ?? '')).toEqual([]);
  });
});
