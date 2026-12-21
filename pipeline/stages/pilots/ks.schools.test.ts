// Kansas's school and education boards fragment (D-950, D-951): checked alone and expanded over five
// saved school district units (Wyandotte, Leavenworth, Shawnee and Butler counties) and the state
// unit with the family's rules part. Every expected value below is written by hand from the fragment,
// the saved units and the cited sections, never computed by the code under test. Only this family's
// offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ksSchoolsPart } from '@citizenrun/rules/states/ks/schools';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ks', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ks', 'schools');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

const STATE_BOARD_KEYS = Array.from(
  { length: 10 },
  (_, i) => `state-board-of-education-district-${String(i + 1)}`,
);

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'board-of-education',
  'community-college-board-of-trustees-kansas-city',
  'community-college-board-of-trustees',
  ...STATE_BOARD_KEYS,
]);

const KCK_USD = 'census:213286'; // Kansas City Unified School District 500, level 03
const FORT_LEAVENWORTH = 'census:203196'; // Fort Leavenworth Unified School District 207, level 03
const KCKCC = 'census:105315'; // Kansas City Community College District, level 04
const BUTLER = 'census:210341'; // Butler County Community College, level 04
const WASHBURN = 'census:179627'; // Washburn University of Topeka, level 04
const STATE = 'state:KS';

const KCK_BOARD = 'Kansas City Unified School District 500 Board of Education';
const KCKCC_BOARD = 'Kansas City Community College District Board of Trustees';
const BUTLER_BOARD = 'Butler County Community College Board of Trustees';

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
  scratch = await mkdtemp(join(tmpdir(), 'ks-schools-'));
  const templatePath = join(scratch, 'ks.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'KS',
    holidays: (year) => ({ state: 'KS', year, holidays: federalHolidays(year) }),
    parts: [ksSchoolsPart, stubbedSectionsPart(fragment.template, ksSchoolsPart)],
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

function elections(title: string): readonly (readonly [string, string, string | null])[] {
  return electionsOf(run, officeTitled(title).slug).map(
    (e) => [e.election_date, e.kind, e.party] as const,
  );
}

/**
 * The school and community college elections in the window (400 days before 2026-12-14, so from
 * 2025-11-09, to 1,095 days after, to 2029-12-13): the first Tuesday in August and the Tuesday after
 * the first Monday in November of 2027 and 2029 (K.S.A. 25-2010, 71-1413). August 2027: 3; November
 * 2027: Monday 1, so Tuesday 2. August 2029: 7 (August 1 is a Wednesday); November 2029: Monday 5,
 * so Tuesday 6. The November 4, 2025 general is before the window.
 */
const LOCAL_ELECTIONS = [
  ['2027-08-03', 'primary', null],
  ['2027-11-02', 'general', null],
  ['2029-08-07', 'primary', null],
  ['2029-11-06', 'general', null],
] as const;

describe('KS school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'KS' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(entries.map((entry) => entry.schedule))].sort()).toEqual(
      [...ksSchoolsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((entry) => entry.track_set))].sort()).toEqual(
      [...ksSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('government_types:unified-school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.unit_type_codes, type.school_levels]),
    ).toEqual([
      [
        'unified-school-district',
        true,
        null,
        ['01 - ELEMENTARY ONLY', '03 - ELEMENTARY AND SECONDARY'],
      ],
      ['community-college-district', true, null, ['04 - POST-SECONDARY']],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // A unified school district's board has seven members (K.S.A. 72-1072).
    expect(own(KCK_USD)).toEqual([['school-board', KCK_BOARD, 7, false]]);
    // Kansas City Kansas Community College has seven trustees (its handbook, under a seven member
    // plan), Butler County Community College the statute's six (K.S.A. 71-1403(b)).
    expect(own(KCKCC)).toEqual([['community-college-board', KCKCC_BOARD, 7, false]]);
    expect(own(BUTLER)).toEqual([['community-college-board', BUTLER_BOARD, 6, false]]);
    const kck = officeTitled(KCK_BOARD);
    expect([kck.body_size, kck.term_years, kck.partisan, kck.seats_up_next]).toEqual([
      7,
      4,
      false,
      null,
    ]);
    const butler = officeTitled(BUTLER_BOARD);
    expect([butler.body_size, butler.term_years, butler.partisan]).toEqual([6, 4, false]);
  });

  it('keeps governance and adds each school board’s own levy, staff pay and investment powers', () => {
    for (const title of [KCK_BOARD, KCKCC_BOARD, BUTLER_BOARD]) {
      const slug = officeTitled(title).slug;
      const powers = run.expand.officePowers.filter((p) => p.office_key === slug);
      expect(powers.map((p) => p.power_id).sort()).toEqual([
        'property-tax-levy',
        'public-employee-bargaining',
        'public-fund-investment',
        'school-governance',
      ]);
      const district = title === KCK_BOARD;
      expect(powers.find((p) => p.power_id === 'property-tax-levy')?.quote).toContain(
        district
          ? 'not to exceed the statutorily prescribed mill rate'
          : 'community college maintenance and operation',
      );
      expect(powers.find((p) => p.power_id === 'public-employee-bargaining')?.quote).toContain(
        district
          ? 'compensation fixed by the board'
          : 'fix their compensation and terms of employment',
      );
      expect(powers.find((p) => p.power_id === 'public-fund-investment')?.quote).toContain(
        'the investment of which is not subject to or regulated by any other statute',
      );
    }
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // Fort Leavenworth's board is appointed (K.S.A. 72-1210(a)) and Washburn University's regents
    // are appointed (K.S.A. 13-13a04): no entry applies, so each gets PIPE-expand step 3's
    // placeholder, with no election.
    for (const [key, title] of [
      [FORT_LEAVENWORTH, 'Fort Leavenworth Unified School District 207'],
      [WASHBURN, 'Washburn University of Topeka'],
    ] as const) {
      const offices = officesOf(run, key);
      expect(
        offices.map((o) => [o.office_type_id, o.title, o.seats, o.placeholder]),
        key,
      ).toEqual([['school-board', title, 1, true]]);
      const [office] = offices;
      expect(run.expand.officePowers.filter((p) => p.office_key === office?.slug)).toEqual([]);
      expect(office?.filing_fee_cents ?? null).toBeNull();
      expect(office?.where_to_file ?? null).toBeNull();
      expect(electionsOf(run, office?.slug ?? '')).toEqual([]);
    }
  });

  it('the State Board of Education members follow the Texas pattern', () => {
    // Ten offices, one a member district (Kan. Const. art. 6, § 3(a)), each on its district's
    // parent fallback of the state.
    const boards = own(STATE).filter(([type]) => type === 'state-education-board');
    // Sorted by title, so District 10 follows District 1.
    expect(boards.map(([, title, seats, placeholder]) => [title, seats, placeholder])).toEqual(
      [1, 10, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [
        `State Board of Education, District ${String(n)}`,
        1,
        false,
      ]),
    );
    const seven = officeTitled('State Board of Education, District 7');
    expect(seven.district_key).toBe('parent_fallback:state:KS:district-7');
    expect([seven.body_size, seven.term_years, seven.partisan]).toEqual([10, 4, true]);
  });

  it('elections follow the schedules', () => {
    for (const title of [KCK_BOARD, KCKCC_BOARD, BUTLER_BOARD]) {
      expect(elections(title), title).toEqual(LOCAL_ELECTIONS);
    }
    // Odd positions in 2026 (1970 + 4k): August 4 (August 1 is a Saturday) and November 3.
    expect(elections('State Board of Education, District 1')).toEqual([
      ['2026-08-04', 'primary', 'democratic'],
      ['2026-08-04', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    // Even positions in 2028 (1972 + 4k): August 1 (a Tuesday) and November 7 (Monday the 6th).
    expect(elections('State Board of Education, District 10')).toEqual([
      ['2028-08-01', 'primary', 'democratic'],
      ['2028-08-01', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('the 2027 and 2028 filings come from the part', () => {
    // June 1, 2027 is a Tuesday: the school board deadline stays, at noon (K.S.A. 25-21a03(b)).
    const board = officeTitled(KCK_BOARD);
    const primary = electionsOf(run, board.slug).find((e) => e.election_date === '2027-08-03');
    expect(primary).toBeDefined();
    expect(
      run.deadlines.tracks
        .filter((t) => t.election_key === primary?.source_key)
        .map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
    ).toEqual([['nonpartisan', null, '2027-06-01', '12:00']]);
    // June 1, 2028 is a Thursday; the write-in affidavit is due the fourth Monday before Tuesday
    // August 1: July 31, 24, 17, 10, so July 10 (K.S.A. 25-305(g)).
    const member = officeTitled('State Board of Education, District 2');
    const party = electionsOf(run, member.slug).find(
      (e) => e.election_date === '2028-08-01' && e.party === 'republican',
    );
    expect(
      run.deadlines.tracks
        .filter((t) => t.election_key === party?.source_key)
        .map((t) => [t.track, t.closes_on, t.closes_time])
        .sort(),
    ).toEqual([
      ['party_primary', '2028-06-01', '12:00'],
      ['write_in', '2028-07-10', '12:00'],
    ]);
  });
});
