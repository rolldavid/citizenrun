// Delaware's municipal family (D-950): the fragment `data/templates/de/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part, over saved units:
// Wilmington (on the state calendar), Dover, Middletown and Milford (charters cited), Newark (the
// most populous municipality whose charter is not read) and Arden village (governed by its town
// assembly). Every expected value below is written by hand from the fragment, its cited sections and
// the saved listing rows, never computed by the code under test. Only this family's offices are
// asserted.
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { deMunicipalPart } from '@citizenrun/rules/states/de/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'de', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'de', 'municipal');
const RULES_FIXTURES = join(
  repoRoot(),
  'packages',
  'rules',
  'src',
  '__fixtures__',
  'de',
  'municipal',
);
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');

const WILMINGTON = 'census:161529'; // population 73,176
const DOVER = 'census:207645'; // population 40,191
const NEWARK = 'census:101815'; // population 30,506; its charter is not on the state's charter site
const MIDDLETOWN = 'census:194930'; // population 25,686
const MILFORD = 'census:161538'; // population 14,079
const ARDEN = 'census:124149'; // population 437; a town assembly (15 Del. C. § 7501)

/** The ids the stubbed sections name, answered with no contest and no track. */
function stubSections(ids: { schedules: string[]; trackSets: string[] }): StateRulesPart {
  return {
    family: 'stubbed-sections',
    schedules: ids.schedules,
    trackSets: ids.trackSets,
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

/** Every schedule and track-set id the merged template names that this family's part does not. */
function stubbedIds(fragment: FragmentTemplate): { schedules: string[]; trackSets: string[] } {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const match of fragment.text.matchAll(/^\s*schedule: '?([a-z0-9_]+)'?$/gm)) {
    schedules.add(match[1] ?? '');
  }
  for (const match of fragment.text.matchAll(/^\s*track_set: '?([a-z0-9_]+)'?$/gm)) {
    trackSets.add(match[1] ?? '');
  }
  return {
    schedules: [...schedules].filter((id) => !deMunicipalPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !deMunicipalPart.trackSets.includes(id)),
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'DE',
    holidays: (year) => ({ state: 'DE', year, holidays: [] }),
    parts: [deMunicipalPart, stubSections(stubbedIds(fragment))],
  });
  dir = await mkdtemp(join(tmpdir(), 'de-municipal-'));
  const templatePath = join(dir, 'de.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  termYears: number | null,
  placeholder: boolean,
];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.term_years, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  expect(found, title).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${title}`);
  }
  return only;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

// Wilmington's elections in the window (400 days before 2026-12-15 to 1,095 after): 2028 only, the
// primary on the second Tuesday after the first Monday in September (September 12) and the general
// election on November 7 (Charter § 2-101; 15 Del. C. § 3101(3)).
const WILMINGTON_2028 = [
  '2028-09-12 primary democratic',
  '2028-09-12 primary republican',
  '2028-11-07 general',
];

describe('Delaware municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'DE' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the template validates', async () => {
    const reference = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(fragment.text, {
      state: 'DE',
      ...reference,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
    const own = parseYaml(await readFile(FRAGMENT, 'utf8'), 'municipal.yaml') as {
      government_types: { key: string; kind: string }[];
    };
    // One type: the listing holds no township in Delaware.
    expect(own.government_types.map((t) => [t.key, t.kind])).toEqual([['municipality', 'city']]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...deMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...deMunicipalPart.trackSets].sort(),
    );
  });

  it('Wilmington on the state calendar', () => {
    // Charter § 2-100: a president and four members at large and one member from each of eight
    // councilmanic districts, for four years; the mayor (four years) and the treasurer.
    expect(rows(WILMINGTON)).toEqual([
      ['City Council member at large, Wilmington city', 'city-council', 4, 4, false],
      ['City Council member, Wilmington city District 1', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 2', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 3', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 4', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 5', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 6', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 7', 'city-council', 1, 4, false],
      ['City Council member, Wilmington city District 8', 'city-council', 1, 4, false],
      ['City Treasurer, Wilmington city', 'city-officer', 1, null, false],
      ['Mayor, Wilmington city', 'mayor', 1, 4, false],
      ['President of City Council, Wilmington city', 'city-council', 1, 4, false],
    ]);
    for (const title of [
      'Mayor, Wilmington city',
      'City Treasurer, Wilmington city',
      'City Council member, Wilmington city District 3',
    ]) {
      expect(dates(officeTitled(WILMINGTON, title).slug), title).toEqual(WILMINGTON_2028);
    }
  });

  it('a Wilmington primary carries the party filing, a general the unaffiliated and write-in', () => {
    // 2028: notice by noon on the second Tuesday in July, July 11 (§ 3101(1)); the unaffiliated
    // declaration by September 1, a Friday (§ 3002(b)); the write-in by 4:30 p.m. on September 20,
    // a Wednesday (§ 3402(c)).
    const slug = officeTitled(WILMINGTON, 'Mayor, Wilmington city').slug;
    const primary = electionsOf(run, slug).find(
      (e) => e.kind === 'primary' && e.party === 'democratic',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['party_primary', '2028-07-11', '12:00']]);
    const general = electionsOf(run, slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['independent', '2028-09-01', '2028-09-01', null],
      ['write_in', null, '2028-09-20', '16:30'],
    ]);
  });

  it('a cited charter city takes its own entries', () => {
    // Dover Charter §§ 5 and 6: nine members, two from each of four election districts and one at
    // large, and the mayor, each for four years.
    expect(rows(DOVER)).toEqual([
      ['City Council member at large, Dover city', 'city-council', 1, 4, false],
      ['City Council member, Dover city District 1', 'city-council', 2, 4, false],
      ['City Council member, Dover city District 2', 'city-council', 2, 4, false],
      ['City Council member, Dover city District 3', 'city-council', 2, 4, false],
      ['City Council member, Dover city District 4', 'city-council', 2, 4, false],
      ['Mayor, Dover city', 'mayor', 1, 4, false],
    ]);
    // Milford Charter §§ 2.07(a) and 4.01: four wards of two members each, and the mayor, for three
    // years.
    expect(rows(MILFORD)).toEqual([
      ['City Council member, Milford city Ward 1', 'city-council', 2, 3, false],
      ['City Council member, Milford city Ward 2', 'city-council', 2, 3, false],
      ['City Council member, Milford city Ward 3', 'city-council', 2, 3, false],
      ['City Council member, Milford city Ward 4', 'city-council', 2, 3, false],
      ['Mayor, Milford city', 'mayor', 1, 3, false],
    ]);
    // Middletown Charter § 2: a mayor and six members, for two years.
    expect(rows(MIDDLETOWN).map((r) => [r[0], r[1], r[3], r[4]])).toEqual([
      ['Mayor, Middletown town', 'mayor', 2, false],
      ['Town Council member, Middletown town', 'city-council', 2, false],
    ]);
  });

  it('a charter city has no computed election', () => {
    // 15 Del. C. § 7550(h): each charter's date, left to the municipality's notices (D-330).
    expect(dates(officeTitled(DOVER, 'Mayor, Dover city').slug)).toEqual([]);
    expect(dates(officeTitled(MIDDLETOWN, 'Mayor, Middletown town').slug)).toEqual([]);
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // Newark's and Arden's charters are not written: PIPE-expand step 3 gives each one placeholder
    // office, every act-on value null, with no election.
    for (const key of [NEWARK, ARDEN]) {
      const offices = officesOf(run, key);
      expect(offices, key).toHaveLength(1);
      const [only] = offices;
      expect(only?.placeholder, key).toBe(true);
      expect(only?.filing_fee_cents, key).toBeNull();
      expect(only?.signatures_required, key).toBeNull();
      expect(dates(only?.slug ?? ''), key).toEqual([]);
    }
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check: every city unit of stage 1 either matches an
    // entry of the type or gets PIPE-expand step 3's placeholder, decided per unit; the type is
    // elected, so no unit is left without an office.
    const text = await readFile(join(FIXTURE, 'units.ndjson'), 'utf8');
    const units = text
      .split('\n')
      .filter((line) => line !== '')
      .map(
        (line) =>
          JSON.parse(line) as {
            key: string;
            kind: string;
            name: string;
            POPULATION: number | null;
          },
      );
    const type = fragment.template.government_types.find((t) => t.kind === 'city');
    expect(type?.elected.value).toBe(true);
    const offices = type?.offices ?? [];
    let cited = 0;
    let placeholder = 0;
    for (const unit of units) {
      expect(unit.kind, unit.key).toBe('city');
      if (
        offices.some((entry, j) =>
          appliesTo(entry, `offices.${String(j)}`, unit.name, unit.POPULATION),
        )
      ) {
        cited += 1;
      } else {
        placeholder += 1;
      }
    }
    expect({ units: units.length, cited, placeholder }).toEqual({
      units: 57,
      cited: 4,
      placeholder: 53,
    });
  });

  it('no computed date in a rules fixture', async () => {
    // The first 2028 window date of data/wave-dates.yaml is computed from statute.
    for (const name of [
      '2016-wilmington.fixtures.ts',
      '2020-wilmington.fixtures.ts',
      '2024-wilmington.fixtures.ts',
    ]) {
      const fixtureText = await readFile(join(RULES_FIXTURES, name), 'utf8');
      expect(fixtureText, name).not.toContain('2028-01-01');
      expect(fixtureText, name).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
