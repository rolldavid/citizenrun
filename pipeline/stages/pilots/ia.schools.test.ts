// Iowa's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of counties 19013, 19083, 19113 and 19153 with the family's rules part. Every
// expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { iaSchoolsPart } from '@citizenrun/rules/states/ia/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ia', 'schools');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'school-board',
  'dmacc-board-of-directors',
  'kirkwood-board-of-trustees',
  'community-college-board-placeholder',
]);

const NORTH_LINN = 'census:104614'; // 03, North Linn Community School District (Linn)
const ALDEN = 'census:179419'; // 01, Alden Community School District (Hardin), elementary only
const DMACC = 'census:126839'; // 04, Des Moines Area Community College (Polk)
const KIRKWOOD = 'census:179443'; // 04, Kirkwood Community College (Linn)
const HAWKEYE = 'census:179370'; // 04, Hawkeye Community College (Black Hawk)

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRulesPart): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !rules.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !rules.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

function composed(template: StateTemplate): StateRules {
  return composeStateRules({
    state: 'IA',
    holidays: (year) => ({ state: 'IA', year, holidays: federalHolidays(year) }),
    parts: [iaSchoolsPart, stubbedSectionsPart(template, iaSchoolsPart)],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'ia-schools-'));
  const templatePath = join(scratch, 'ia.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composed(fragment.template),
    units,
    today: TODAY,
    now: NOW,
  });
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

function districtSeats(
  name: string,
  body: string,
): readonly (readonly [string, string, number, boolean])[] {
  return Array.from(
    { length: 9 },
    (_, i) =>
      ['community-college-board', `${name} ${body}, District ${String(i + 1)}`, 1, false] as const,
  );
}

describe('IA school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'IA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as {
      government_types: readonly { offices: readonly { schedule: string; track_set: string }[] }[];
    };
    const offices = mine.government_types.flatMap((type) => type.offices);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...iaSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...iaSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types.map((type) => [type.key, type.elected.value]),
    ).toEqual(
      expect.arrayContaining([
        ['school-district', true],
        ['merged-area', true],
      ]),
    );
  });

  it('a school district gets its board', () => {
    // The general-law board of five directors (277.23(1)), elementary-only districts included.
    expect(own(NORTH_LINN)).toEqual([
      ['school-board', 'North Linn Community School District Board of Directors', 5, false],
    ]);
    expect(own(ALDEN)).toEqual([
      ['school-board', 'Alden Community School District Board of Directors', 5, false],
    ]);
    const board = officeTitled('North Linn Community School District Board of Directors');
    expect(board.partisan).toBe(false);
    expect(board.term_years).toBe(4);
    expect(board.body_size).toBe(5);
    expect(board.pay_annual_cents).toBe(0);
  });

  it('a community college with its own districts', () => {
    // Nine director districts each (the colleges' own board pages), one director each (260C.11).
    expect(own(DMACC)).toEqual(
      districtSeats('Des Moines Area Community College', 'Board of Directors'),
    );
    expect(own(KIRKWOOD)).toEqual(districtSeats('Kirkwood Community College', 'Board of Trustees'));
    // The director districts are not a layer of the capture: each seat sits on a parent fallback.
    const seat = officeTitled('Des Moines Area Community College Board of Directors, District 4');
    expect(seat.district_key).toBe(`parent_fallback:${DMACC}:district-4`);
    expect(seat.term_years).toBe(4);
    expect(seat.body_size).toBe(9);
  });

  it('a community college no source sizes gets the placeholder board', () => {
    expect(own(HAWKEYE)).toEqual([
      ['community-college-board', 'Hawkeye Community College Board of Directors', 1, true],
    ]);
    const board = officeTitled('Hawkeye Community College Board of Directors');
    expect(board.body_size).toBeNull();
    expect(board.term_years).toBeNull();
    expect(board.partisan).toBe(false);
  });

  it('elections follow the schedules', () => {
    // The at-large board is elected in part at each regular school election (277.1; D-993 item
    // 1): 4 November 2025, 2 November 2027 and 6 November 2029, seats up not known.
    const board = officeTitled('North Linn Community School District Board of Directors');
    const elections = electionsOf(run, board.slug);
    expect(elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    // Each takes nomination papers from the 71st to 5 p.m. on the 47th day before it.
    const filing = elections.map((e) =>
      tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
    );
    expect(filing).toEqual([
      [['nonpartisan', '2025-08-25', '2025-09-18', '17:00']],
      [['nonpartisan', '2027-08-23', '2027-09-16', '17:00']],
      [['nonpartisan', '2029-08-27', '2029-09-20', '17:00']],
    ]);
    // A by-district board with no cited cycle per district is elected in no contest (D-923).
    expect(
      electionsOf(
        run,
        officeTitled('Kirkwood Community College Board of Trustees, District 1').slug,
      ),
    ).toEqual([]);
  });
});
