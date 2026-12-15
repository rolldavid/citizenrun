// Michigan's school and education boards fragment (D-950): checked alone and expanded over saved
// units of Wayne County with the family's rules part. Every expected value below is written by hand
// from the fragment, the saved units and the cited sections, never computed by the code under
// test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { miSchoolsPart } from '@citizenrun/rules/states/mi/schools';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mi', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mi', 'schools');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'detroit-community-district-board',
  'local-school-board-member',
  'community-college-trustees',
  'wayne-county-community-college-trustees',
  'state-board-of-education',
  'university-of-michigan-regents',
  'michigan-state-university-trustees',
  'wayne-state-university-governors',
]);

const DETROIT = 'census:248502'; // Detroit Public Schools Community District, level 03
const RIVER_ROUGE = 'census:106720'; // River Rouge School District, level 03
const SCHOOLCRAFT = 'census:180005'; // Schoolcraft Community College District, level 04
const WCCCD = 'census:180006'; // Wayne County Community College District, level 04
const QUALIFYING = 'census:138597'; // Detroit City School District, level 06 (non-operating)
const STATE = 'state:MI';

const DETROIT_BOARD = 'Detroit Public Schools Community District Board of Education';
const RIVER_ROUGE_BOARD = 'River Rouge School District Board of Education';
const SCHOOLCRAFT_BOARD = 'Schoolcraft Community College District Board of Trustees';
const STATE_BOARD = 'Member of the State Board of Education';
const UM_REGENTS = 'Regent of the University of Michigan';
const MSU_TRUSTEES = 'Trustee of Michigan State University';
const WSU_GOVERNORS = 'Governor of Wayne State University';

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
  scratch = await mkdtemp(join(tmpdir(), 'mi-schools-'));
  const templatePath = join(scratch, 'mi.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'MI',
    holidays: (year) => ({ state: 'MI', year, holidays: federalHolidays(year) }),
    parts: [miSchoolsPart, stubbedSectionsPart(fragment.template, miSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** This family's offices of a unit: [office type, title, seats, placeholder], by title. */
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
 * The general November elections in the window (400 days before 2026-12-14, so from 2025-11-09, to
 * 1,095 days after): November 3, 2026 and November 7, 2028 (the Tuesdays after the first Mondays,
 * 2 and 6 November; MCL 168.642c, 168.286, 168.286a).
 */
const GENERALS = [
  ['2026-11-03', 'general', null],
  ['2028-11-07', 'general', null],
] as const;

describe('MI school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'MI' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(entries.map((entry) => entry.schedule))].sort()).toEqual(
      [...miSchoolsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((entry) => entry.track_set))].sort()).toEqual(
      [...miSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('government_types:local-school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.unit_type_codes, type.school_levels]),
    ).toEqual([
      [
        'local-school-district',
        true,
        null,
        ['03 - ELEMENTARY AND SECONDARY', '01 - ELEMENTARY ONLY'],
      ],
      ['community-college-district', true, null, ['04 - POST-SECONDARY']],
      ['qualifying-school-district', false, null, ['06 - NON-OPERATING']],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // MCL 380.384(3): Detroit's community district elects 7 members; MCL 389.54(1): a community
    // college district 7 trustees; MCL 389.82(1): Wayne County's 9, one per trustee district.
    expect(own(DETROIT)).toEqual([['school-board', DETROIT_BOARD, 7, false]]);
    expect(own(SCHOOLCRAFT)).toEqual([['community-college-board', SCHOOLCRAFT_BOARD, 7, false]]);
    expect(own(WCCCD)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map(
        (n) =>
          [
            'community-college-board',
            `Wayne County Community College District Board of Trustees, Trustee District ${String(n)}`,
            1,
            false,
          ] as const,
      ),
    );
    // MCL 380.12b(11): the qualifying school district's board was dissolved.
    expect(own(QUALIFYING)).toEqual([]);
    expect(
      own(STATE).filter(
        ([type]) => type === 'state-education-board' || type === 'university-regent',
      ),
    ).toEqual([
      ['university-regent', WSU_GOVERNORS, 8, false],
      ['state-education-board', STATE_BOARD, 8, false],
      ['university-regent', UM_REGENTS, 8, false],
      ['university-regent', MSU_TRUSTEES, 8, false],
    ]);
    const detroit = officeTitled(DETROIT_BOARD);
    expect([
      detroit.body_size,
      detroit.term_years,
      detroit.partisan,
      detroit.seats_up_next,
    ]).toEqual([7, 4, false, null]);
    const schoolcraft = officeTitled(SCHOOLCRAFT_BOARD);
    expect([schoolcraft.body_size, schoolcraft.term_years, schoolcraft.partisan]).toEqual([
      7,
      6,
      false,
    ]);
  });

  it('a unit with no sourced count gets the placeholder entry office', () => {
    // River Rouge's board size is not known: the placeholder entry's office, with its schedule and
    // track set, seats 1 and every act-on field null; Detroit keeps its own entry and gets none.
    expect(own(RIVER_ROUGE)).toEqual([['school-board', RIVER_ROUGE_BOARD, 1, true]]);
    const office = officeTitled(RIVER_ROUGE_BOARD);
    expect([
      office.body_size,
      office.term_years,
      office.partisan,
      office.seats_up_next,
      office.pay_annual_cents,
    ]).toEqual([null, null, false, null, null]);
    expect(run.expand.officePowers.filter((p) => p.office_key === office.slug)).toEqual([]);
    expect(elections(RIVER_ROUGE_BOARD)).toEqual(GENERALS);
    expect(own(DETROIT).filter(([, , , placeholder]) => placeholder)).toEqual([]);
  });

  it('convention offices have only general elections', () => {
    // Two members at every general (MCL 168.286, 168.286a); the conventions nominate, so there is
    // no primary. The next general, 2028, elects group A (first 2020, every 8): 2 seats.
    for (const title of [STATE_BOARD, UM_REGENTS, MSU_TRUSTEES, WSU_GOVERNORS]) {
      expect(elections(title), title).toEqual(GENERALS);
      expect(officeTitled(title).seats_up_next, title).toBe(2);
      expect(officeTitled(title).partisan, title).toBe(true);
    }
  });

  it('elections follow the schedules', () => {
    for (const title of [DETROIT_BOARD, SCHOOLCRAFT_BOARD]) {
      expect(elections(title), title).toEqual(GENERALS);
    }
    // A trustee district's years come only from a result-derived cycle, and the saved units hold
    // no result (D-923).
    for (const n of [1, 9]) {
      expect(
        elections(
          `Wayne County Community College District Board of Trustees, Trustee District ${String(n)}`,
        ),
      ).toEqual([]);
    }
  });

  it('the 2028 filing comes from the part', () => {
    // The fifteenth Tuesday before November 7, 2028 is July 25 (105 days; MCL 168.303); write-ins by
    // the second Friday before, October 27 (MCL 168.737a). A qualifying petition is due on the 110th
    // day before, Thursday July 20 (MCL 168.590c).
    const tracksOf = (title: string) => {
      const election = electionsOf(run, officeTitled(title).slug).find(
        (e) => e.election_date === '2028-11-07',
      );
      expect(election, title).toBeDefined();
      return run.deadlines.tracks
        .filter((t) => t.election_key === election?.source_key)
        .map((t) => [t.track, t.closes_on, t.closes_time])
        .sort();
    };
    expect(tracksOf(RIVER_ROUGE_BOARD)).toEqual([
      ['nonpartisan', '2028-07-25', '16:00'],
      ['write_in', '2028-10-27', '16:00'],
    ]);
    expect(tracksOf(STATE_BOARD)).toEqual([
      ['independent', '2028-07-20', '16:00'],
      ['write_in', '2028-10-27', '16:00'],
    ]);
  });
});
