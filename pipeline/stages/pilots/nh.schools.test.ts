// New Hampshire's school and education boards fragment (D-950, D-951): checked alone, and expanded
// over saved units of Belknap, Grafton, Merrimack and Strafford counties with the family's rules part.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nhSchoolsPart } from '@citizenrun/rules/states/nh/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nh', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nh', 'schools');
const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');

const ALTON = 'census:181136'; // Alton School District (Belknap)
const GILFORD = 'census:210586'; // Gilford School District (Belknap)
const BARRINGTON = 'census:109030'; // Barrington School District (Strafford)
const BOW = 'census:212824'; // Bow School District (Merrimack)
const HANOVER = 'census:181162'; // Hanover School District (Grafton)
const OYSTER_RIVER = 'census:188409'; // Oyster River Cooperative School District (Strafford)
const SHAKER = 'census:130800'; // Shaker Regional School District (Belknap)
const MERRIMACK_VALLEY = 'census:188408'; // Merrimack Valley School District (Merrimack)
const LACONIA = 'census:186515'; // Laconia School District (Belknap)
const DOVER = 'census:117571'; // Dover School District (Strafford)
const CONCORD = 'census:181188'; // Concord School District (Merrimack)
const DRESDEN = 'census:181172'; // Dresden School District (Grafton)
const PASQUANEY = 'census:253002'; // Pasquaney School District (sau 108) (Grafton)

const REGULAR = [
  [ALTON, 'Alton'],
  [GILFORD, 'Gilford'],
  [BARRINGTON, 'Barrington'],
  [BOW, 'Bow'],
  [HANOVER, 'Hanover'],
] as const;

/** The second Tuesdays in March in the window of 400 days before and 1,095 days after TODAY. */
const MARCH = ['2026-03-10', '2027-03-09', '2028-03-14', '2029-03-13'];

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRules): StateRulesPart {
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

const holidays = (year: number) => ({ state: 'NH', year, holidays: federalHolidays(year) });

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'nh-schools-'));
  const templatePath = join(scratch, 'nh.yaml');
  await writeFile(templatePath, fragment.text);
  const own = composeStateRules({ state: 'NH', holidays, parts: [nhSchoolsPart] });
  const rules = composeStateRules({
    state: 'NH',
    holidays,
    parts: [nhSchoolsPart, stubbedSectionsPart(fragment.template, own)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** A unit's offices: [office type, title, seats, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  return officesOf(run, key)
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

type FragmentOffices = {
  government_types: readonly { key: string; offices: readonly OfficeEntry[] }[];
};

async function fragmentOffices(): Promise<readonly OfficeEntry[]> {
  const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as FragmentOffices;
  return mine.government_types.flatMap((type) => type.offices);
}

function dates(key: string): readonly (readonly [string, string, string | null])[] {
  const [office] = officesOf(run, key);
  return electionsOf(run, office?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]);
}

type SavedUnit = { readonly key: string; readonly kind: string; readonly name: string };

describe('NH school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'NH' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', async () => {
    const offices = await fragmentOffices();
    expect(new Set(offices.map((o) => o.schedule))).toEqual(new Set(nhSchoolsPart.schedules));
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set(nhSchoolsPart.trackSets));
    // Counted bodies: the default board of three (RSA 671:4) and Oyster River's seven (its Policy
    // BB); the boards that articles of agreement or charters size are placeholder entries.
    expect(
      offices.map((o) => [o.key, o.placeholder ?? false, o.seats.count?.value ?? null]),
    ).toEqual([
      ['school-board', false, 3],
      ['oyster-river-cooperative-school-board', false, 7],
      ['cooperative-school-board', true, null],
      ['city-school-board', true, null],
      ['interstate-school-board', true, null],
    ]);
  });

  it('no statewide education office is written', async () => {
    // The State Board of Education is appointed by the governor and council (RSA 21-N:10, III), the
    // commissioner by the governor (RSA 21-N:3, I), the trustees of the University System and the
    // Community College System are ex officio, appointed or alumni-elected (RSA 187-A:13, 188-F:4).
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as Record<
      string,
      unknown
    >;
    expect(Object.keys(mine).sort()).toEqual(['government_types', 'schema_version', 'state']);
  });

  it('each saved unit expands to its offices', () => {
    // A school district that is not a cooperative: three members (RSA 671:4).
    for (const [key, name] of REGULAR) {
      expect(own(key), name).toEqual([
        ['school-board', `${name} School District School Board`, 3, false],
      ]);
    }
    // Oyster River's seven voting members (its Policy BB).
    expect(own(OYSTER_RIVER)).toEqual([
      ['school-board', 'Oyster River Cooperative School District School Board', 7, false],
    ]);
    // Boards their articles of agreement or charters size: the entry's placeholder office.
    expect(own(SHAKER)).toEqual([
      ['school-board', 'Shaker Regional School District School Board', 1, true],
    ]);
    expect(own(MERRIMACK_VALLEY)).toEqual([
      ['school-board', 'Merrimack Valley School District School Board', 1, true],
    ]);
    expect(own(LACONIA)).toEqual([
      ['school-board', 'Laconia School District Board of Education', 1, true],
    ]);
    expect(own(DOVER)).toEqual([
      ['school-board', 'Dover School District Board of Education', 1, true],
    ]);
    expect(own(CONCORD)).toEqual([
      ['school-board', 'Concord School District Board of Education', 1, true],
    ]);
    expect(own(DRESDEN)).toEqual([['school-board', 'Dresden School District Board', 1, true]]);
    // A district no entry names: the unit's placeholder of PIPE-expand step 3.
    expect(own(PASQUANEY)).toEqual([
      ['school-board', 'Pasquaney School District (sau 108)', 1, true],
    ]);
  });

  it('a placeholder board carries no act-on value', () => {
    for (const key of [SHAKER, MERRIMACK_VALLEY, LACONIA, DOVER, CONCORD, DRESDEN, PASQUANEY]) {
      for (const office of officesOf(run, key)) {
        expect(office.placeholder, key).toBe(true);
        expect(office.body_size, key).toBeNull();
        expect(office.term_years, key).toBeNull();
        expect(office.partisan, key).toBeNull();
        expect(office.pay_annual_cents, key).toBeNull();
      }
    }
  });

  it('elections follow the schedules', () => {
    // The second Tuesday in March (RSA 669:1, I; 40:13, VII): every such day in the window.
    for (const [key] of REGULAR) {
      expect(dates(key), key).toEqual(MARCH.map((date) => [date, 'general', null]));
    }
    expect(dates(OYSTER_RIVER)).toEqual(MARCH.map((date) => [date, 'general', null]));
    // A cooperative's placeholder office keeps its entry's schedule (PIPE-expand step 2): the
    // default March election.
    for (const key of [SHAKER, MERRIMACK_VALLEY]) {
      expect(dates(key), key).toEqual(MARCH.map((date) => [date, 'general', null]));
    }
    // City and interstate districts elect on the date their charters, acts or articles set: no
    // election is computed (D-330). A unit no entry names has no election either.
    for (const key of [LACONIA, DOVER, CONCORD, DRESDEN, PASQUANEY]) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), key).toEqual([]);
      }
    }
  });

  it('a school district files declarations in the town filing period', () => {
    // 2027: the seventh Wednesday before Tuesday 9 March is 20 January and the period ends on
    // Friday 29 January, before 5 o'clock (RSA 671:19, 669:19, 652:20).
    const [office] = officesOf(run, ALTON);
    const election = electionsOf(run, office?.slug ?? '').find(
      (e) => e.election_date === '2027-03-09',
    );
    expect(election).toBeDefined();
    expect(
      tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2027-01-20', '2027-01-29', '17:00']]);
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check over every school district of stage 1 (the
    // compact fixture school-units.ndjson): each unit is named by exactly one entry, except the two
    // no entry can place, which take PIPE-expand step 3's placeholder office (family record).
    const text = await readFile(join(FIXTURE, 'school-units.ndjson'), 'utf8');
    const saved = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as SavedUnit);
    expect(saved).toHaveLength(177);
    const offices = await fragmentOffices();
    const counts = new Map<string, number>();
    const unplaced: string[] = [];
    for (const unit of saved) {
      expect(unit.kind).toBe('school_district');
      const applying = offices.filter((entry, j) =>
        appliesTo(entry, `offices.${String(j)}`, unit.name, null),
      );
      expect(applying.length, unit.name).toBeLessThanOrEqual(1);
      const [entry] = applying;
      if (entry === undefined) {
        unplaced.push(unit.name);
      } else {
        counts.set(entry.key, (counts.get(entry.key) ?? 0) + 1);
      }
    }
    expect(unplaced.sort()).toEqual([
      'Coos County School District',
      'Pasquaney School District (sau 108)',
    ]);
    expect(Object.fromEntries(counts)).toEqual({
      'school-board': 132,
      'oyster-river-cooperative-school-board': 1,
      'cooperative-school-board': 31,
      'city-school-board': 10,
      'interstate-school-board': 1,
    });
  });
});
