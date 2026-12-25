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
import { nyRules } from '@citizenrun/rules/states/ny';
import { nyCourtsPart } from '@citizenrun/rules/states/ny/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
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
    // Family Court, the two city surrogates and the town justices; since the statute pass also the
    // forty elected city court judgeships outside New York City (Uniform City Court Act § 2104).
    expect(entries).toHaveLength(68);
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
      typeEntries('city')
        .filter((e) => e.key.startsWith('surrogate-'))
        .map((e) => [e.key, e.seats.count?.value, e.district?.county_union]),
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

// The statute pass on the merged template (data/templates/ny, every family's fragment) with the
// registered module, over this family's saved units and the municipal family's (for Ithaca, a city
// with an elected city court). Every expected value is written by hand from the fragment and the
// sections it cites: Criminal Procedure Law §§ 530.20 and 530.40, Real Property Actions and
// Proceedings Law § 701(1), Real Property Tax Law § 702(1), Uniform City Court Act § 2104, Uniform
// Justice Court Act § 105, Town Law § 23(1) and the Constitution's article VI. New York has no
// retention election (art. VI, § 21(a): a vacancy is filled at a general election).
describe('New York statute pass, court', () => {
  const TEMPLATE_DIR = join(repoRoot(), 'data', 'templates', 'ny');
  const MUNICIPAL_UNITS = join(
    repoRoot(),
    'pipeline',
    'stages',
    'pilots',
    '__fixtures__',
    'ny',
    'municipal',
  );
  const LAWS = 'https://legislation.nysenate.gov/pdf/laws/';
  const ITHACA = 'census:208858';
  const ITHACA_PLACE = 'tiger:place:3638077';
  const STATE = 'state:NY';
  const EIGHTH = 'Justice of the Supreme Court, Eighth Judicial District';

  /** Uniform City Court Act § 2104(d), less every judgeship § 2104(e)(1) makes appointive. */
  const ELECTED_CITY_JUDGES: Readonly<Record<string, number>> = {
    Albany: 5, Amsterdam: 1, Auburn: 1, Batavia: 1, Beacon: 1, Binghamton: 3, Buffalo: 14,
    Canandaigua: 1, Corning: 1, Cortland: 1, Dunkirk: 1, Elmira: 2, Fulton: 1, 'Glens Falls': 1,
    Gloversville: 1, Ithaca: 2, Jamestown: 2, Kingston: 2, Lackawanna: 1, Lockport: 2,
    'Long Beach': 2, 'Mount Vernon': 3, 'Niagara Falls': 4, 'North Tonawanda': 1, Ogdensburg: 1,
    Olean: 1, Oneida: 1, Oswego: 1, Rochester: 10, Rome: 2, Schenectady: 4, Syracuse: 9,
    Tonawanda: 1, Troy: 2, Utica: 3, Watertown: 1, Yonkers: 7,
  }; // prettier-ignore
  /** § 2104(d): the elected part-time judges (every other part-time judge is appointed). */
  const ELECTED_PART_TIME: Readonly<Record<string, number>> = {
    Amsterdam: 1,
    'Glens Falls': 1,
    Troy: 1,
  };
  /** § 2104(e)(1): cities every one of whose city court judges is appointed. */
  const APPOINTED_ONLY = [
    'Cohoes',
    'Peekskill',
    'Plattsburgh',
    'Poughkeepsie',
    'Rye',
    'Sherrill',
    'White Plains',
  ];

  let courts: PilotRun;
  let municipal: PilotRun;

  beforeAll(async () => {
    const input = {
      templatePath: TEMPLATE_DIR,
      rules: nyRules,
      today: '2026-12-07',
      now: new Date('2026-12-07T12:00:00.000Z'),
    };
    courts = await runPilotExpansion({ ...input, units: await loadPilotUnits(UNITS) });
    municipal = await runPilotExpansion({ ...input, units: await loadPilotUnits(MUNICIPAL_UNITS) });
  }, 180_000);

  function office(target: PilotRun, key: string, title: string) {
    const found = officesOf(target, key).find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  function powers(target: PilotRun, key: string, title: string) {
    const slug = office(target, key, title).slug;
    return target.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote === null ? 'unquoted' : 'quoted',
      ]);
  }

  function merged(key: string) {
    const found = templateOfficeEntries(courts.template.template)
      .map(({ entry }) => entry)
      .find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function cityCourts() {
    return courts.template.template.government_types
      .filter((t) => t.key === 'city')
      .flatMap((t) => t.offices)
      .filter((e) => e.key.startsWith('city-court-'));
  }

  it('statute powers carry their quotes', () => {
    const superior = `${LAWS}CPL530.40`;
    const local = `${LAWS}CPL530.20`;
    const housing = `${LAWS}RPA701`;
    expect(powers(courts, STATE, EIGHTH)).toEqual([
      ['assessment-appeals', 2, `${LAWS}RPT702`, 'quoted'],
      ['bail-and-sentencing', 3, superior, 'quoted'],
    ]);
    expect(powers(courts, ERIE, 'Erie County Court Judge')).toEqual([
      ['bail-and-sentencing', 3, superior, 'quoted'],
      ['housing-court', 2, housing, 'quoted'],
    ]);
    expect(powers(courts, AMHERST, 'Town Justice of Amherst town')).toEqual([
      ['bail-and-sentencing', 3, local, 'quoted'],
      ['housing-court', 2, housing, 'quoted'],
    ]);
    expect(powers(municipal, ITHACA, 'City Court Judge of Ithaca city')).toEqual([
      ['bail-and-sentencing', 3, local, 'quoted'],
      ['housing-court', 2, housing, 'quoted'],
    ]);
    // Each row's quote is the entry's own, word for word.
    const slug = office(courts, STATE, EIGHTH).slug;
    expect(
      courts.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.quote]),
    ).toEqual([
      [
        'assessment-appeals',
        '1. A proceeding to review an assessment of real property under this article shall be brought at a special term of the supreme court in the judicial district in which the assessment to be reviewed was made.',
      ],
      [
        'bail-and-sentencing',
        'When a criminal action is pending in a superior court, such court, upon application of a defendant, must or may order recognizance or bail as follows:',
      ],
    ]);
    expect(merged('town-justice').powers.map((p) => [p.power, p.quote])).toEqual([
      [
        'bail-and-sentencing',
        'When a criminal action is pending in a local criminal court, such court, upon application of a defendant, shall proceed as follows:',
      ],
      [
        'housing-court',
        '1. A special proceeding to recover real property may be maintained in a county court, the court of a police justice of the village, a justice court, a court of civil jurisdiction in a city, or a district court.',
      ],
    ]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect([...(defaults.get('trial-judge') ?? new Map<string, number>())]).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    // The surrogates carry N.Y. Const. art. VI, § 12(d)'s estate and guardianship jurisdiction;
    // Orange's Family Court carries art. VI, § 13(b)(1)'s juvenile delinquency jurisdiction.
    const surrogatePower = {
      power: 'public-fund-investment',
      relevance: 1,
      citation: 'N.Y. Const. art. VI, § 12(d)',
      source_url: `${LAWS}CNSA6S12`,
      quote:
        "The surrogate's court shall have jurisdiction over all actions and proceedings relating to the affairs of decedents, probate of wills, administration of estates and actions and proceedings arising thereunder or pertaining thereto, guardianship of the property of minors",
    };
    for (const key of [
      'surrogate-separate-office',
      'surrogate-new-york-county',
      'surrogate-kings-county',
    ]) {
      expect(merged(key).powers, key).toEqual([surrogatePower]);
    }
    expect(
      merged('family-court-orange').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
        p.source_url,
      ]),
    ).toEqual([['bail-and-sentencing', 2, 'N.Y. Const. art. VI, § 13(b)(1)', `${LAWS}CNSA6S13/`]]);
    expect(powers(courts, CHAUTAUQUA, 'Chautauqua County Surrogate')).toEqual([
      ['public-fund-investment', 1, `${LAWS}CNSA6S12`, 'quoted'],
    ]);
    // The Supreme Court's list leaves out housing-court: § 701(1) names the county, village, town,
    // city and district courts, not the Supreme Court.
    expect(merged('supreme-court-jd-8').powers.map((p) => p.power)).toEqual([
      'assessment-appeals',
      'bail-and-sentencing',
    ]);
  });

  it('trial courts sit on their county unions', () => {
    // Erie (36029) is in the Eighth Judicial District (Judiciary Law § 140), 28 justices (§ 140-a).
    const set = courts.template.template.county_sets.find((s) => s.counties.includes('36029'));
    expect(set?.id).toBe('court-jd-8');
    const eighth = office(courts, STATE, EIGHTH);
    expect([
      eighth.office_type_id,
      eighth.seats,
      eighth.term_years,
      eighth.partisan,
      eighth.district_key,
    ]).toEqual(['trial-judge', 28, 14, true, 'county_union:NY:court-jd-8']);
  });

  it('courts of one county are county offices', () => {
    const rows = (target: PilotRun, key: string, title: string) => {
      const o = office(target, key, title);
      return [o.office_type_id, o.seats, o.term_years, o.district_key];
    };
    expect(rows(courts, ERIE, 'Erie County Court Judge')).toEqual([
      'trial-judge',
      5,
      10,
      'tiger:county:36029',
    ]);
    expect(rows(courts, CHAUTAUQUA, 'Chautauqua County Surrogate')).toEqual([
      'trial-judge',
      1,
      10,
      'tiger:county:36013',
    ]);
    // A city court sits on its city: Ithaca's two full-time judges, ten-year terms (§ 2104).
    expect(rows(municipal, ITHACA, 'City Court Judge of Ithaca city')).toEqual([
      'trial-judge',
      2,
      10,
      ITHACA_PLACE,
    ]);
    expect(
      officesOf(municipal, ITHACA)
        .filter((o) => o.office_type_id === 'trial-judge')
        .map((o) => o.title),
    ).toEqual(['City Court Judge of Ithaca city']);
  });

  it('city courts are the statute elected judgeships', () => {
    const full: Record<string, number> = {};
    const part: Record<string, number> = {};
    for (const e of cityCourts()) {
      const city = /^\^(.+) city\$$/.exec(e.applies_to?.name_pattern ?? '')?.[1] ?? '';
      const partTime = e.key.startsWith('city-court-part-time-');
      (partTime ? part : full)[city] = e.seats.count?.value ?? 0;
      expect([e.term_years?.value, e.seats.count?.citation], e.key).toEqual([
        partTime ? 6 : 10,
        'N.Y. Uniform City Court Act § 2104(d)',
      ]);
      expect(e.title, e.key).toBe(
        partTime
          ? 'Part-Time City Court Judge of {jurisdiction}'
          : 'City Court Judge of {jurisdiction}',
      );
      expect(
        [e.schedule, e.track_set, e.partisan?.value, e.term_start?.value ?? null],
        e.key,
      ).toEqual([
        'ny_court_primary_general',
        'ny_court_designating',
        true,
        e.term_start === null ? null : { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      ]);
      expect(e.seats.count?.quote, e.key).toContain(`${city}, `);
    }
    expect(full).toEqual(ELECTED_CITY_JUDGES);
    expect(part).toEqual(ELECTED_PART_TIME);
    const seats = [...Object.values(full), ...Object.values(part)].reduce((a, b) => a + b, 0);
    expect(seats).toBe(100);
    for (const city of APPOINTED_ONLY) {
      expect(full[city] ?? part[city], city).toBeUndefined();
    }
  });

  it('judges carry the statute qualifications', () => {
    const kinds = (key: string) =>
      merged(key).eligibility.map((r) => [r.kind, r.value, r.citation]);
    expect(kinds('city-court-ithaca')).toEqual([
      [
        'other',
        'admitted to practice law in New York for at least five years',
        'N.Y. Uniform City Court Act § 2104(b)(1)',
      ],
      ['residency', 'resident of the city', 'N.Y. Uniform City Court Act § 2104(b)(1)'],
    ]);
    // Ogdensburg's judges may live anywhere in St. Lawrence County (§ 2104(b)(1)).
    expect(kinds('city-court-ogdensburg')[1]).toEqual([
      'residency',
      'resident of St. Lawrence County',
      'N.Y. Uniform City Court Act § 2104(b)(1)',
    ]);
    // Only a full-time judge is barred from practising law (§ 2104(c)).
    expect(merged('city-court-troy').job_restrictions.map((r) => r.kind)).toEqual([
      'outside_employment_ban',
    ]);
    expect(merged('city-court-part-time-troy').job_restrictions).toEqual([]);
    expect(kinds('town-justice')).toEqual([
      ['registered_voter', 'elector of the town', 'N.Y. Town Law § 23(1)'],
      [
        'other',
        'a justice not admitted to practice law in New York completes the prescribed course of education and training before taking office',
        'N.Y. Uniform Justice Court Act § 105(a)',
      ],
      ['residency', 'resident of the town', 'N.Y. Public Officers Law § 3(1)'],
    ]);
    expect(merged('town-justice').job_restrictions.map((r) => r.citation)).toEqual([
      'N.Y. Uniform Justice Court Act § 105(c)',
      'N.Y. Uniform Justice Court Act § 105(d)',
    ]);
    // The expanded office carries the entry's rows.
    expect(
      (office(municipal, ITHACA, 'City Court Judge of Ithaca city').eligibility ?? []).map(
        (r) => r.kind,
      ),
    ).toEqual(expect.arrayContaining(['other', 'residency']));
  });

  it('terms start as the law says', () => {
    // Art. VI, §§ 6(c), 10(b), 12(c) and 17(d): the first day of January after the election.
    for (const [key, citation] of [
      ['supreme-court-jd-8', 'N.Y. Const. art. VI, § 6(c)'],
      ['county-court-five', 'N.Y. Const. art. VI, § 10(b)'],
      ['surrogate-separate-office', 'N.Y. Const. art. VI, § 12(c)'],
      ['town-justice', 'N.Y. Const. art. VI, § 17(d)'],
    ] as const) {
      const rule = merged(key).term_start;
      expect(rule?.citation, key).toBe(citation);
      expect(rule === null ? null : termStartDate(rule.value, 2027), key).toBe('2028-01-01');
    }
    // Public Officers Law § 4 sets 1 January as the default start for city and family courts where
    // not otherwise fixed by law.
    expect(merged('family-court-orange').term_start?.value).toEqual({
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
    expect(merged('family-court-orange').term_start?.citation).toBe('N.Y. Public Officers Law § 4');
    expect(
      cityCourts()
        .filter((e) => e.term_start !== null)
        .every((e) => e.term_start?.citation === 'N.Y. Public Officers Law § 4'),
    ).toBe(true);
  });

  it('no court has a retention election', () => {
    for (const e of templateOfficeEntries(courts.template.template).map(({ entry }) => entry)) {
      if (COURT_TYPES.has(e.office_type)) {
        expect(e.retention, e.key).toBeNull();
      }
    }
    for (const target of [courts, municipal]) {
      expect(target.expand.elections.filter((e) => e.kind === 'retention')).toEqual([]);
    }
  });
});
