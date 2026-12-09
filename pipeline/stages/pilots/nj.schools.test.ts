// New Jersey's school and education boards fragment (D-950, D-951): checked alone, merged into the
// fragment test template and expanded over seven saved school district units with the family's
// rules part on the federal holiday list. Every expected value below is written by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. Only this
// family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { njSchoolsPart } from '@citizenrun/rules/states/nj/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nj', 'schools.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nj', 'schools');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
/** The saved units: a level 01, 02, 03 and 06 district, a district the listing counts as dependent
 * on its city, a county college (04) and a county vocational school district (05). */
const HOWELL = 'census:109287';
const FREEHOLD_REGIONAL = 'census:181340';
const HAMILTON = 'census:117693';
const BASS_RIVER = 'census:117643';
const TRENTON = 'census:109097';
const MERCER_COLLEGE = 'census:121358';
const MERCER_VOCATIONAL = 'census:203429';

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set(['board-of-education']);

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

/** The part on the federal holiday list, with the fixture template's other ids stubbed. */
function rulesFor(template: FragmentTemplate['template']): StateRules {
  const offices = templateOfficeEntries(template).map(({ entry }) => entry);
  const all: { schedule: string; track_set: string }[] = [
    ...offices,
    ...template.legislature,
    ...Object.values(template.federal),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(all.map((o) => o.schedule))].filter(
      (id) => !njSchoolsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(all.map((o) => o.track_set))].filter(
      (id) => !njSchoolsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NJ',
    holidays: (year) => ({ state: 'NJ', year, holidays: federalHolidays(year) }),
    parts: [njSchoolsPart, stubs],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'nj-schools-'));
  const templatePath = join(dir, 'nj.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: rulesFor(fragment.template),
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function boardOf(key: string) {
  return officesOf(run, key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.district_key,
    o.placeholder,
    o.seats_up_next,
  ]);
}

const dates = (key: string): readonly string[] =>
  electionsOf(run, officesOf(run, key)[0]?.slug ?? '').map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

function ownEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((entry) => OWN_KEYS.has(entry.key));
}

describe('NJ school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'NJ' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const own = ownEntries();
    expect(own.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(own.map((entry) => entry.schedule))]).toEqual(njSchoolsPart.schedules);
    expect([...new Set(own.map((entry) => entry.track_set))]).toEqual(njSchoolsPart.trackSets);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.school_levels, type.offices.length]),
    ).toEqual([
      [
        'school-district',
        true,
        [
          '01 - ELEMENTARY ONLY',
          '02 - SECONDARY ONLY',
          '03 - ELEMENTARY AND SECONDARY',
          '06 - NON-OPERATING',
        ],
        1,
      ],
    ]);
  });

  it('a school board of the elected type: nine members, three-year terms, nonpartisan', () => {
    // N.J.S.A. 18A:12-11: nine members elected at annual school elections for terms of three
    // years; 19:60-1(b): no party designation on a school ballot.
    const [board] = ownEntries();
    expect(board?.office_type).toBe('school-board');
    expect(board?.applies_to).toBeNull();
    expect(board?.seats.arrangement).toBe('at_large');
    expect(board?.seats.count?.value).toBe(9);
    expect(board?.body_size?.value).toBe(9);
    expect(board?.term_years?.value).toBe(3);
    expect(board?.stagger).toEqual([]);
    expect(board?.elected_in_part?.value).toBe(true);
    expect(board?.partisan?.value).toBe(false);
    expect(board?.pay).toBeNull();
  });

  it('each saved unit expands to its offices', () => {
    // Every district of levels 01, 02, 03 and 06 gets one board of nine on its own district. The
    // board is elected in part at each annual election with no stated split, so the seats up next
    // are not known (D-993 item 1).
    expect(boardOf(HAMILTON)).toEqual([
      [
        'Hamilton Township School District Board of Education',
        'school-board',
        9,
        'tiger:unsd:3406540',
        false,
        null,
      ],
    ]);
    expect(boardOf(HOWELL)).toEqual([
      [
        'Howell Township School District Board of Education',
        'school-board',
        9,
        'tiger:elsd:3407560',
        false,
        null,
      ],
    ]);
    expect(boardOf(FREEHOLD_REGIONAL)).toEqual([
      [
        'Freehold Regional School District Board of Education',
        'school-board',
        9,
        'tiger:scsd:3405610',
        false,
        null,
      ],
    ]);
    expect(boardOf(BASS_RIVER)).toEqual([
      [
        'Bass River Township School District Board of Education',
        'school-board',
        9,
        'tiger:elsd:3401200',
        false,
        null,
      ],
    ]);
  });

  it('a district the listing counts as dependent stays on the default entry', () => {
    // Trenton is on the listing's dependent tab; no source read says its board is appointed, so it
    // keeps the elected board of the default entry.
    expect(boardOf(TRENTON)).toEqual([
      [
        'Trenton City School District Board of Education',
        'school-board',
        9,
        'tiger:unsd:3416290',
        false,
        null,
      ],
    ]);
  });

  it('a county college and a vocational school district get the unit placeholder', async () => {
    // Levels 04 and 05 match no government type of the fragment, so PIPE-expand step 3 gives each
    // one placeholder office titled with the unit's name, with no election.
    const saved = await loadPilotUnits(UNITS);
    const levels = new Map(
      saved.listing.map((row) => [`census:${row.pid6}`, row.school_level_description]),
    );
    expect(levels.get(MERCER_COLLEGE)).toBe('04 - POST-SECONDARY');
    expect(levels.get(MERCER_VOCATIONAL)).toBe('05 - SPECIAL OR VOCATIONAL EDUCATION');
    expect(boardOf(MERCER_COLLEGE)).toEqual([
      [
        'Mercer County Community College',
        'school-board',
        1,
        'parent_fallback:census:121358:all',
        true,
        null,
      ],
    ]);
    expect(boardOf(MERCER_VOCATIONAL)).toEqual([
      [
        'Mercer County Vocational Schools',
        'school-board',
        1,
        'parent_fallback:census:203429:all',
        true,
        null,
      ],
    ]);
    for (const key of [MERCER_COLLEGE, MERCER_VOCATIONAL]) {
      expect(dates(key), key).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // The third Tuesday in April of each year (19:60-1(a)): 2026 April 21, 2027 April 20, 2028
    // April 18, 2029 April 17; one nonpartisan general each year, no primary.
    expect(dates(HAMILTON)).toEqual([
      '2026-04-21 general',
      '2027-04-20 general',
      '2028-04-18 general',
      '2029-04-17 general',
    ]);
  });

  it('the 2027 petition is due on the 50th day before the election', () => {
    // 50 days before Tuesday, April 20, 2027 is Monday, March 1, at four p.m.; 25 signatures
    // (19:60-7 as amended by P.L.2025, c.20).
    const elections = electionsOf(run, officesOf(run, HAMILTON)[0]?.slug ?? '');
    const annual = elections.find((e) => e.election_date === '2027-04-20');
    expect(
      tracksOf(run, annual?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.signatures,
      ]),
    ).toEqual([['nonpartisan', null, '2027-03-01', 25]]);
  });
});
