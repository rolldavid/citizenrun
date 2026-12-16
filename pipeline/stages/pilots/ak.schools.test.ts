// Alaska's school and education boards fragment (D-950, D-951): checked alone and expanded over eight
// saved school district units (two borough or city districts on the statute's default, one named
// city district, two regional educational attendance areas, the Anchorage School District with no
// cited entry, the state boarding school with no district, and Ilisagvik College) and the state
// unit, with the family's rules part. Every expected value below is written by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. Only this
// family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { akSchoolsPart } from '@citizenrun/rules/states/ak/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ak', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ak', 'schools');
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

/** The nineteen regional school boards, by the slug of their entry keys. */
const REGIONAL_SLUGS = [
  'lower-kuskokwim',
  'yukon-koyukuk',
  'lower-yukon',
  'bering-strait',
  'delta-greely',
  'chugach',
  'southwest-region',
  'yupiit',
  'copper-river',
  'alaska-gateway',
  'kashunamiut',
  'kuspuk',
  'annette-island',
  'iditarod-area',
  'yukon-flats',
  'southeast-island',
  'chatham',
  'pribilof',
  'aleutian-region',
];

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  ...REGIONAL_SLUGS.map((slug) => `regional-school-board-${slug}`),
  'school-board',
]);

const HAINES = 'census:115646'; // Haines Borough School District, a borough school district
const DILLINGHAM = 'census:207418'; // Dillingham City School District, a city school district
const NOME = 'census:115651'; // Nome School District, a city school district named without "City"
const LOWER_KUSKOKWIM = 'census:226328'; // REAA 4
const CHATHAM = 'census:225903'; // REAA 18
const ANCHORAGE = 'census:183691'; // Anchorage School District, over 5,000 in membership
const MT_EDGECUMBE = 'census:245784'; // Mount Edgecumbe High School Agency, the state boarding school
const ILISAGVIK = 'census:183696'; // Ilisagvik College, the one post-secondary unit

const HAINES_BOARD = 'Haines Borough School District School Board';
const DILLINGHAM_BOARD = 'Dillingham City School District School Board';
const NOME_BOARD = 'Nome School District School Board';
const LK_BOARD = 'Lower Kuskokwim School District Regional School Board';
const CHATHAM_BOARD = 'Chatham School District Regional School Board';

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
  scratch = await mkdtemp(join(tmpdir(), 'ak-schools-'));
  const templatePath = join(scratch, 'ak.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'AK',
    holidays: (year) => ({ state: 'AK', year, holidays: federalHolidays(year) }),
    parts: [akSchoolsPart, stubbedSectionsPart(fragment.template, akSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** This family's offices of a unit (and its placeholders): [office type, title, seats, placeholder]. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const);
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function elections(title: string): readonly (readonly [string, string, string | null])[] {
  return electionsOf(run, officeTitled(title).slug).map(
    (e) => [e.election_date, e.kind, e.party] as const,
  );
}

/**
 * The October elections in the window (400 days before 2026-12-15, so from 2025-11-10, to 1,095
 * days after, to 2029-12-14): the first Tuesday in October of 2026 to 2029. October 1 is a Thursday
 * in 2026 (so the 6th), a Friday in 2027 (the 5th), a Sunday in 2028 (the 3rd) and a Monday in 2029
 * (the 2nd). October 7, 2025 is before the window.
 */
const OCTOBER_ELECTIONS = [
  ['2026-10-06', 'general', null],
  ['2027-10-05', 'general', null],
  ['2028-10-03', 'general', null],
  ['2029-10-02', 'general', null],
] as const;

describe('AK school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'AK' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(entries.map((entry) => entry.schedule))].sort()).toEqual(
      [...akSchoolsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((entry) => entry.track_set))].sort()).toEqual(
      [...akSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.unit_type_codes, type.school_levels]),
    ).toEqual([
      ['school-district', true, null, ['03 - ELEMENTARY AND SECONDARY']],
      ['post-secondary', false, null, ['04 - POST-SECONDARY']],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Borough and city school districts of 5,000 or fewer in membership: five members
    // (AS 14.12.030(a)).
    expect(own(HAINES)).toEqual([['school-board', HAINES_BOARD, 5, false]]);
    expect(own(DILLINGHAM)).toEqual([['school-board', DILLINGHAM_BOARD, 5, false]]);
    expect(own(NOME)).toEqual([['school-board', NOME_BOARD, 5, false]]);
    // The regional boards the Division of Elections publishes: nine seats in REAA 4, five in REAA 18.
    expect(own(LOWER_KUSKOKWIM)).toEqual([['school-board', LK_BOARD, 9, false]]);
    expect(own(CHATHAM)).toEqual([['school-board', CHATHAM_BOARD, 5, false]]);
    const lk = officeTitled(LK_BOARD);
    expect([lk.body_size, lk.term_years, lk.partisan, lk.seats_up_next]).toEqual([
      9,
      3,
      null,
      null,
    ]);
    const haines = officeTitled(HAINES_BOARD);
    expect([haines.body_size, haines.term_years, haines.partisan]).toEqual([5, 3, null]);
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // Anchorage's board of seven, nine or 11 is set by ordinance (AS 14.12.030(b)) and no count was
    // read on an official host: no entry applies, so it gets PIPE-expand step 3's placeholder, with
    // no election.
    const offices = officesOf(run, ANCHORAGE);
    expect(offices.map((o) => [o.office_type_id, o.title, o.seats, o.placeholder])).toEqual([
      ['school-board', 'Anchorage School District', 1, true],
    ]);
    const [office] = offices;
    expect(office?.filing_fee_cents ?? null).toBeNull();
    expect(office?.where_to_file ?? null).toBeNull();
    expect(electionsOf(run, office?.slug ?? '')).toEqual([]);
  });

  it('a unit with no district of its own is left out', () => {
    // The state boarding school is operated by the department under the appointed board
    // (AS 14.16.010, 14.16.020); stage 1 gives it no district, so expansion leaves it out.
    expect(units.districts.some((d) => d.jurisdiction_key === MT_EDGECUMBE)).toBe(false);
    expect(officesOf(run, MT_EDGECUMBE)).toEqual([]);
  });

  it('an appointed board gets no office', () => {
    // Ilisagvik College's directors are appointed by the North Slope Borough Assembly.
    expect(officesOf(run, ILISAGVIK)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    for (const title of [HAINES_BOARD, DILLINGHAM_BOARD, NOME_BOARD, LK_BOARD, CHATHAM_BOARD]) {
      expect(elections(title), title).toEqual(OCTOBER_ELECTIONS);
    }
  });

  it('the regional filings come from the part and the borough filings from ordinance', () => {
    // 2027: August 1 is a Sunday, so the declaration is due Friday, August 6; the write-in letter
    // five days before October 5, Thursday, September 30; withdrawal 48 days before, August 18.
    const lk = officeTitled(LK_BOARD);
    const october = electionsOf(run, lk.slug).find((e) => e.election_date === '2027-10-05');
    expect(october).toBeDefined();
    expect(
      run.deadlines.tracks
        .filter((t) => t.election_key === october?.source_key)
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])
        .sort(),
    ).toEqual([
      ['nonpartisan', null, '2027-08-06', null],
      ['write_in', null, '2027-09-30', null],
    ]);
    const haines = officeTitled(HAINES_BOARD);
    const boroughOctober = electionsOf(run, haines.slug).find(
      (e) => e.election_date === '2027-10-05',
    );
    expect(boroughOctober).toBeDefined();
    expect(
      run.deadlines.tracks.filter((t) => t.election_key === boroughOctober?.source_key),
    ).toEqual([]);
  });
});
