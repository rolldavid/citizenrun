// Wisconsin's school and education boards fragment (D-950, D-951): checked alone and expanded over
// saved units of Milwaukee, Walworth and Waukesha counties with the family's rules part. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wiSchoolsPart } from '@citizenrun/rules/states/wi/schools';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wi', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wi', 'schools');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

/** This family's office keys, in the fragment's order. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'milwaukee-board-of-school-directors-at-large',
  'milwaukee-board-of-school-directors-districts',
  'school-board',
  'state-superintendent-of-public-instruction',
]);

const STONE_BANK = 'census:115465'; // Stone Bank School District (Waukesha), level 01
const ARROWHEAD = 'census:115464'; // Arrowhead Union High School District (Waukesha), level 02
const NICOLET = 'census:211166'; // Nicolet Union High School District (Milwaukee), level 02
const WAUKESHA = 'census:183610'; // Waukesha School District, level 03
const MILWAUKEE = 'census:203883'; // Milwaukee Public School District, level 03 (ch. 119)
const WCTC = 'census:136947'; // Waukesha Technical College District, level 04
const WALWORTH_CDEB = 'census:115037'; // Walworth County Children With Disabilities Education Board
const STATE = 'state:WI';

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
  scratch = await mkdtemp(join(tmpdir(), 'wi-schools-'));
  const templatePath = join(scratch, 'wi.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'WI',
    holidays: (year) => ({ state: 'WI', year, holidays: federalHolidays(year) }),
    parts: [wiSchoolsPart, stubbedSectionsPart(fragment.template, wiSchoolsPart)],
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

function electionDates(title: string): readonly (readonly [string, string, string | null])[] {
  return electionsOf(run, officeTitled(title).slug).map(
    (e) => [e.election_date, e.kind, e.party] as const,
  );
}

describe('WI school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'WI' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key)).toEqual([...OWN_KEYS]);
    expect([...new Set(entries.map((entry) => entry.schedule))].sort()).toEqual(
      [...wiSchoolsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((entry) => entry.track_set))]).toEqual(wiSchoolsPart.trackSets);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('statewide');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.school_levels]),
    ).toEqual([
      [
        'school-district',
        true,
        ['01 - ELEMENTARY ONLY', '02 - SECONDARY ONLY', '03 - ELEMENTARY AND SECONDARY'],
      ],
      ['technical-college-district', false, ['04 - POST-SECONDARY']],
      [
        'children-with-disabilities-education-board',
        false,
        ['05 - SPECIAL OR VOCATIONAL EDUCATION'],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // A common, union high or unified board sets its own size (120.01, 120.41): the placeholder
    // entry gives one office with no seat count.
    expect(own(STONE_BANK)).toEqual([
      ['school-board', 'Stone Bank School District School Board', 1, true],
    ]);
    expect(own(ARROWHEAD)).toEqual([
      ['school-board', 'Arrowhead Union High School District School Board', 1, true],
    ]);
    expect(own(NICOLET)).toEqual([
      ['school-board', 'Nicolet Union High School District School Board', 1, true],
    ]);
    expect(own(WAUKESHA)).toEqual([
      ['school-board', 'Waukesha School District School Board', 1, true],
    ]);
    // Milwaukee: one member at large and eight from election districts (119.08(1)(a)); no
    // placeholder beside them.
    expect(own(MILWAUKEE)).toEqual([
      ['school-board', 'Milwaukee School District Board of School Directors, At Large', 1, false],
      ...[1, 2, 3, 4, 5, 6, 7, 8].map(
        (n) =>
          [
            'school-board',
            `Milwaukee School District Board of School Directors, District ${String(n)}`,
            1,
            false,
          ] as const,
      ),
    ]);
    // Appointed boards: a technical college district (38.10(1)) and a county children with
    // disabilities education board (115.817(3)(a)) have no office and no placeholder.
    expect(own(WCTC)).toEqual([]);
    expect(own(WALWORTH_CDEB)).toEqual([]);
    // The State Superintendent, elected statewide (Wis. Const. art. X, sec. 1).
    expect(own(STATE)).toEqual([
      ['state-education-board', 'State Superintendent of Public Instruction', 1, false],
    ]);
    const atLarge = officeTitled('Milwaukee School District Board of School Directors, At Large');
    expect(atLarge.term_years).toBe(4);
    expect(atLarge.body_size).toBe(9);
    expect(atLarge.partisan).toBeNull();
    const superintendent = officeTitled('State Superintendent of Public Instruction');
    expect(superintendent.term_years).toBe(4);
    expect(superintendent.partisan).toBe(false);
    const board = officeTitled('Waukesha School District School Board');
    expect(board.term_years).toBeNull();
    expect(board.body_size).toBeNull();
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 2026-12-14 (2025-11-09) to 1,095 days after
    // (2029-12-13): the spring elections of 2026 to 2029, the first Tuesday in April (5.02(21)).
    for (const title of [
      'Stone Bank School District School Board',
      'Nicolet Union High School District School Board',
      'Waukesha School District School Board',
    ]) {
      expect(electionDates(title), title).toEqual([
        ['2026-04-07', 'general', null],
        ['2027-04-06', 'general', null],
        ['2028-04-04', 'general', null],
        ['2029-04-03', 'general', null],
      ]);
    }
    // 1917 and every fourth year (8.25(4)(a)): 2025 is before the window, 2029 in it.
    expect(electionDates('State Superintendent of Public Instruction')).toEqual([
      ['2029-04-03', 'general', null],
    ]);
    // Four-year terms elected at a yearly spring election, with no source for which seats are up
    // which year (D-923): no election.
    expect(electionDates('Milwaukee School District Board of School Directors, At Large')).toEqual(
      [],
    );
    expect(
      electionDates('Milwaukee School District Board of School Directors, District 1'),
    ).toEqual([]);
  });

  it('the 2027 window comes from the part', () => {
    // Nomination papers from December 1, 2026; the first Tuesday in January 2027 is the 5th, at
    // 5 p.m., with the school district clerk (8.10(2)(a), 120.06(6)(b)2.).
    const office = officeTitled('Nicolet Union High School District School Board');
    const election = electionsOf(run, office.slug).find((e) => e.election_date === '2027-04-06');
    expect(election).toBeDefined();
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === election?.source_key);
    expect(
      tracks.map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.petition_opens,
        t.petition_due,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'nonpartisan',
        null,
        '2027-01-05',
        '17:00',
        '2026-12-01',
        '2027-01-05',
        'the school district clerk',
      ],
    ]);
  });
});
