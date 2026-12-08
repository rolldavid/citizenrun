// New York's courts family (D-950): its fragment checked alone, merged with the fixture template's
// other sections, validated with the family's rules part and expanded over saved units (the state,
// Erie and Chautauqua counties of the Eighth Judicial District, New York city and the town of
// Amherst). Every expected value is written by hand from data/templates/ny/courts.yaml, the sections
// it cites (Judiciary Law §§ 140, 140-a, 179, 182 and 185; Town Law § 20), the saved units and the
// part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nyCourtsPart } from '@citizenrun/rules/states/ny/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ny', 'courts.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ny', 'courts');
const ERIE = 'census:170419';
const CHAUTAUQUA = 'census:170416';
const NEW_YORK_CITY = 'census:194805';
const AMHERST = 'census:131345';

/** New York's 62 counties by GEOID (the four boroughs with no TIGER county row in stage 1 among them). */
const COUNTY_GEOIDS = Array.from(
  { length: 62 },
  (_, i) => `36${String(2 * i + 1).padStart(3, '0')}`,
);

/** Judiciary Law § 140-a: the justices of each judicial district, First to Thirteenth. */
const JUSTICES_BY_DISTRICT = [38, 53, 17, 14, 19, 11, 20, 28, 34, 51, 44, 29, 9];

/** Judiciary Law § 182: the judges of each county court, by county name. */
const COUNTY_JUDGES: Readonly<Record<string, number>> = {
  Albany: 2, Allegany: 2, Broome: 2, Cattaraugus: 2, Cayuga: 1, Chautauqua: 1, Chemung: 2,
  Chenango: 1, Clinton: 1, Columbia: 2, Cortland: 2, Delaware: 1, Dutchess: 2, Erie: 5, Essex: 1,
  Franklin: 1, Fulton: 2, Genesee: 1, Greene: 2, Hamilton: 1, Herkimer: 1, Jefferson: 1, Lewis: 1,
  Livingston: 2, Madison: 2, Monroe: 6, Montgomery: 1, Nassau: 14, Niagara: 2, Oneida: 2,
  Onondaga: 3, Ontario: 2, Orange: 3, Orleans: 1, Oswego: 2, Otsego: 2, Putnam: 2, Rensselaer: 2,
  Rockland: 3, 'St. Lawrence': 1, Saratoga: 1, Schenectady: 1, Schoharie: 1, Schuyler: 1,
  Seneca: 1, Steuben: 2, Suffolk: 11, Sullivan: 2, Tioga: 1, Tompkins: 3, Ulster: 1, Warren: 1,
  Washington: 2, Wayne: 3, Westchester: 8, Wyoming: 2, Yates: 1,
}; // prettier-ignore

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'NY',
  holidays: (year) => ({ state: 'NY', year, holidays: federalHolidays(year) }),
  parts: [nyCourtsPart],
});

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature,
 * the federal block and the party committee), which the courts part does not export: a stand-in part
 * gives them no contest and no track, so the merged fragment validates with the part.
 */
function stubPart(fragment: FragmentTemplate, module: StateRules): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [
    ...legislature,
    federal.us_house,
    federal.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      module.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      module.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'NY',
    holidays: (year) => ({ state: 'NY', year, holidays: federalHolidays(year) }),
    parts: [nyCourtsPart, stubPart(fragment, PART_RULES)],
  });
  dir = await mkdtemp(join(tmpdir(), 'ny-courts-'));
  const templatePath = join(dir, 'ny.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: '2026-12-07',
    now: new Date('2026-12-07T12:00:00.000Z'),
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

/** The court offices of one jurisdiction: title, type, seats, district, placeholder. */
function courtOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => COURT_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder]);
}

function courtEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

function typeEntries(key: string) {
  return fragment.template.government_types
    .filter((t) => t.key === key)
    .flatMap((t) => t.offices)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

describe('New York courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'NY' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'NY',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // The fragment writes statewide entries, county sets, extension entries of the county, city and
    // township types and an empty calendar list; the fixture's other sections and the three types
    // were stubbed.
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:city',
        'government_types:county',
        'government_types:township',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
  });

  it('every schedule and track set of the fragment is the part own, and each is named', () => {
    const entries = courtEntries();
    // Thirteen Supreme Court districts, ten county-court entries, the separate surrogates, Orange's
    // Family Court, the two city surrogates and the town justices.
    expect(entries).toHaveLength(28);
    const named = new Set(entries.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named].sort()).toEqual(
      [...new Set([...nyCourtsPart.schedules, ...nyCourtsPart.trackSets])].sort(),
    );
    expect(new Set(entries.map((e) => e.office_type))).toEqual(new Set(['trial-judge']));
    // New York has no retention election and no elected appellate court.
    expect(entries.every((e) => e.retention === null)).toBe(true);
    expect(entries.every((e) => e.partisan?.value === true)).toBe(true);
    expect(entries.every((e) => e.wikidata_position === null)).toBe(true);
  });

  it('Supreme Court has no primary track', () => {
    const supreme = fragment.template.statewide.filter((e) => e.key.startsWith('supreme-court-'));
    expect(
      supreme.map((e) => [
        e.key,
        e.seats.count?.value,
        e.district?.county_union,
        e.schedule,
        e.track_set,
      ]),
    ).toEqual(
      JUSTICES_BY_DISTRICT.map((n, i) => [
        `supreme-court-jd-${String(i + 1)}`,
        n,
        `court-jd-${String(i + 1)}`,
        'ny_court_general',
        'ny_court_convention',
      ]),
    );
    expect(supreme.every((e) => e.term_years?.value === 14)).toBe(true);
    expect(supreme.map((e) => e.partisan?.citation)).toEqual(
      supreme.map(() => 'N.Y. Election Law § 6-106'),
    );
  });

  it('every county is in one judicial district', () => {
    const districts = fragment.template.county_sets.filter((s) => /^court-jd-\d+$/.test(s.id));
    expect(districts.map((s) => s.id)).toEqual(
      Array.from({ length: 13 }, (_, i) => `court-jd-${String(i + 1)}`),
    );
    const members = districts.flatMap((s) => s.counties);
    expect(members).toHaveLength(62);
    expect([...members].sort()).toEqual(COUNTY_GEOIDS);
    // The city's five districts are its five counties (Judiciary Law § 140).
    expect(
      ['court-jd-1', 'court-jd-2', 'court-jd-11', 'court-jd-12', 'court-jd-13'].map(
        (id) => districts.find((s) => s.id === id)?.counties,
      ),
    ).toEqual([['36061'], ['36047'], ['36081'], ['36005'], ['36085']]);
    expect(districts.find((s) => s.id === 'court-jd-8')?.counties).toEqual([
      '36029', '36013', '36009', '36073', '36063', '36037', '36003', '36121',
    ]); // prettier-ignore
  });

  it('a county takes its county court judges', () => {
    const entries = typeEntries('county').filter((e) => e.key.startsWith('county-court-'));
    const counts: Record<string, number> = {};
    for (const e of entries) {
      const names = /^\^\((.*)\) County\$$/.exec(e.applies_to?.name_pattern ?? '')?.[1] ?? '';
      for (const name of names.split('|')) {
        counts[name.replace('\\.', '.')] = e.seats.count?.value ?? 0;
      }
      expect(e.title).toBe('{jurisdiction} Court Judge');
      expect(e.term_years?.value).toBe(10);
    }
    expect(counts).toEqual(COUNTY_JUDGES);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(129);
  });

  it('each saved unit expands to its offices', () => {
    // The state: the Supreme Court of the captured counties' districts, the First (New York County,
    // 38 justices) and the Eighth (Erie and Chautauqua among its eight counties, 28 justices).
    expect(courtOffices('state:NY')).toEqual([
      [
        'Justice of the Supreme Court, Eighth Judicial District',
        'trial-judge',
        28,
        'county_union:NY:court-jd-8',
        false,
      ],
      [
        'Justice of the Supreme Court, First Judicial District',
        'trial-judge',
        38,
        'county_union:NY:court-jd-1',
        false,
      ],
    ]);
    // Erie: five county judges (§ 182); Chautauqua: one, and its separate surrogate (§ 185).
    expect(courtOffices(ERIE)).toEqual([
      ['Erie County Court Judge', 'trial-judge', 5, 'tiger:county:36029', false],
    ]);
    expect(courtOffices(CHAUTAUQUA)).toEqual([
      ['Chautauqua County Court Judge', 'trial-judge', 1, 'tiger:county:36013', false],
      ['Chautauqua County Surrogate', 'trial-judge', 1, 'tiger:county:36013', false],
    ]);
  });

  it('New York City takes its offices and the boroughs sit on their counties', () => {
    // The surrogates of New York and Kings counties, two each (§ 179), on the county whose voters
    // elect them (art. VI, § 12(b)): entries of the city's type on single-county unions.
    expect(courtOffices(NEW_YORK_CITY)).toEqual([
      ['Kings County Surrogate', 'trial-judge', 2, 'county_union:NY:court-kings-county', false],
      [
        'New York County Surrogate',
        'trial-judge',
        2,
        'county_union:NY:court-new-york-county',
        false,
      ],
    ]);
    expect(
      typeEntries('city').map((e) => [e.key, e.seats.count?.value, e.district?.county_union]),
    ).toEqual([
      ['surrogate-new-york-county', 2, 'court-new-york-county'],
      ['surrogate-kings-county', 2, 'court-kings-county'],
    ]);
  });

  it('a town takes its fixed officers', () => {
    // Town Law § 20(1): two town justices in every town, elected for four years (§ 24).
    expect(courtOffices(AMHERST)).toEqual([
      ['Town Justice of Amherst town', 'trial-judge', 2, 'tiger:cousub:3602902000', false],
    ]);
  });

  it('elections follow the schedules', () => {
    // The part gives the days of each year; no statute gives the year a judge's seat is up, and
    // every term is longer than the yearly schedule, so no year is guessed (D-923).
    for (const key of ['state:NY', ERIE, CHAUTAUQUA, NEW_YORK_CITY, AMHERST]) {
      for (const o of officesOf(run, key).filter((x) => COURT_TYPES.has(x.office_type_id))) {
        expect(electionsOf(run, o.slug), o.title).toEqual([]);
      }
    }
  });
});
