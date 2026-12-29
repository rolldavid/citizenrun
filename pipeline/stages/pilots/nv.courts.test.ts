// Nevada's courts family (D-950): its fragment checked alone and validated, merged with the
// fixture template's other sections, against the family's rules part, and expanded over the
// captured units of Clark County (32003, the Eighth Judicial District), Esmeralda County (32009,
// with Nye the Fifth) and Boulder City. Every expected value is written by hand from
// data/templates/nv/courts.yaml and the sections it cites.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nvRules } from '@citizenrun/rules/states/nv';
import { nvCourtsPart } from '@citizenrun/rules/states/nv/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nv', 'courts');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nv', 'courts.yaml');

/** Nevada's 16 counties and Carson City by GEOID. */
const COUNTY_GEOIDS = [
  '32001', '32003', '32005', '32007', '32009', '32011', '32013', '32015', '32017', '32019',
  '32021', '32023', '32027', '32029', '32031', '32033', '32510',
]; // prettier-ignore

/** NRS 3.010: the counties of each judicial district. */
const DISTRICT_COUNTIES: Readonly<Record<number, readonly string[]>> = {
  1: ['32510', '32029'],
  2: ['32031'],
  3: ['32019'],
  4: ['32007'],
  5: ['32009', '32023'],
  6: ['32013'],
  7: ['32011', '32033', '32017'],
  8: ['32003'],
  9: ['32005'],
  10: ['32001'],
  11: ['32015', '32021', '32027'],
};

const ORDINALS = [
  'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth', 'Eleventh',
]; // prettier-ignore
const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
/** The Second Judicial District's family court departments (Washoe County's 2026 ballot). */
const WASHOE_FAMILY = [2, 5, 11, 12, 13, 14, 16];

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'NV',
  holidays: (year) => ({ state: 'NV', year, holidays: federalHolidays(year) }),
  parts: [nvCourtsPart],
});

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the courts
 * part does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates with the part.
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

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'NV',
    holidays: (year) => ({ state: 'NV', year, holidays: federalHolidays(year) }),
    parts: [nvCourtsPart, stubPart(fragment, PART_RULES)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'nv-courts-'));
  const templatePath = join(tmp, 'nv.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : 1;
}

function courtOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => COURT_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byTitle);
}

function officeByTitle(title: string) {
  const [office] = officesOf(run, 'state:NV').filter((o) => o.title === title);
  if (office === undefined) {
    throw new Error(`no office ${title}`);
  }
  return office;
}

function datesOf(title: string) {
  return electionsOf(run, officeByTitle(title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    ...tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
  ]);
}

function courtEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

describe('Nevada courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'NV' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'NV',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:city',
        'government_types:county',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
  });

  it('ids carry the family prefix, and every schedule and track set of the fragment is the part own', () => {
    const entries = courtEntries();
    // Seven justices, three appeals judges, 83 district entries, the justice of the peace, the
    // five charter municipal judge entries, and the fallback municipal judge.
    expect(entries).toHaveLength(100);
    const named = new Set(entries.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named].sort()).toEqual(
      [...new Set([...nvCourtsPart.schedules, ...nvCourtsPart.trackSets])].sort(),
    );
    expect([...named].every((id) => id.startsWith('nv_court_'))).toBe(true);
  });

  it('the Supreme Court and the Court of Appeals, by seat, voted on statewide', () => {
    const appellate = fragment.template.statewide.filter(
      (e) => e.office_type === 'state-appellate-judge',
    );
    expect(appellate.map((e) => [e.key, e.title, e.seats.count?.value, e.schedule])).toEqual([
      ...['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((seat) => [
        `supreme-court-seat-${seat.toLowerCase()}`,
        `Justice of the Nevada Supreme Court, Seat ${seat}`,
        1,
        'nv_court_supreme',
      ]),
      ...[1, 2, 3].map((dept) => [
        `court-of-appeals-department-${String(dept)}`,
        `Nevada Court of Appeals Judge, Department ${String(dept)}`,
        1,
        'nv_court_appeals',
      ]),
    ]);
    // No Wikidata position item exists for either court: each names the official roster (D-965).
    expect(
      appellate.every(
        (e) =>
          e.district === null &&
          e.wikidata_position === null &&
          e.roster_url?.startsWith('https://www.clarkcountynv.gov/') === true &&
          e.term_years?.value === 6,
      ),
    ).toBe(true);
  });

  it('district judges sit on their judicial districts, one office per department where a source names them', () => {
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => [s.id, s.counties])).toEqual(
      Object.entries(DISTRICT_COUNTIES).map(([n, counties]) => [`court-district-${n}`, counties]),
    );
    expect([...sets.flatMap((s) => s.counties)].sort()).toEqual(COUNTY_GEOIDS);
    const judges = fragment.template.statewide.filter((e) => e.office_type === 'trial-judge');
    expect(judges).toHaveLength(83);
    const of = (n: number) =>
      judges
        .filter((e) => e.district?.county_union === `court-district-${String(n)}`)
        .map((e) => [e.key, e.title, e.seats.count?.value]);
    expect(of(8)).toEqual([
      ...Array.from({ length: 32 }, (_, i) => [
        `district-court-judge-8-department-${String(i + 1)}`,
        `Nevada District Court Judge, Eighth Judicial District, Department ${String(i + 1)}`,
        1,
      ]),
      ...LETTERS.map((letter) => [
        `district-court-judge-8-family-department-${letter.toLowerCase()}`,
        `Nevada District Court Judge, Eighth Judicial District, Family Division, Department ${letter}`,
        1,
      ]),
    ]);
    expect(of(2)).toEqual(
      Array.from({ length: 16 }, (_, i) => [
        `district-court-judge-2-department-${String(i + 1)}`,
        `Nevada District Court Judge, Second Judicial District, ${WASHOE_FAMILY.includes(i + 1) ? 'Family Division, ' : ''}Department ${String(i + 1)}`,
        1,
      ]),
    );
    // NRS 3.011 to 3.0197: the other districts' judges, one entry each with the count.
    const counted: [number, string, number][] = [
      [1, 'district-court-judges-1', 2],
      [3, 'district-court-judges-3', 2],
      [4, 'district-court-judges-4', 3],
      [5, 'district-court-judges-5', 2],
      [6, 'district-court-judge-6', 1],
      [7, 'district-court-judges-7', 2],
      [9, 'district-court-judges-9', 2],
      [10, 'district-court-judge-10', 1],
      [11, 'district-court-judge-11', 1],
    ];
    for (const [n, key, count] of counted) {
      expect(of(n)).toEqual([
        [key, `Nevada District Court Judge, ${ORDINALS[n - 1] ?? ''} Judicial District`, count],
      ]);
    }
    expect(
      judges.every(
        (e) =>
          e.term_years?.value === 6 &&
          e.schedule === 'nv_court_district' &&
          e.wikidata_position === null,
      ),
    ).toBe(true);
    // Every judicial office is nonpartisan (NRS 293.195(1)).
    expect(courtEntries().every((e) => e.partisan?.value === false)).toBe(true);
  });

  it('a justice of the peace and a municipal judge are the entries of a body each unit sets', () => {
    const offices = (key: string) =>
      fragment.template.government_types.find((t) => t.key === key)?.offices ?? [];
    const jp = offices('county').find((o) => o.key === 'justice-of-the-peace');
    expect(jp).toMatchObject({
      office_type: 'justice-of-the-peace',
      applies_to: null,
      title: '{jurisdiction} Justice of the Peace',
      seats: { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      schedule: 'nv_court_jp',
      track_set: 'nv_court_judicial',
      placeholder: true,
    });
    expect(jp?.term_years?.value).toBe(6);
    const municipal = offices('city').find((o) => o.key === 'municipal-judge');
    expect(municipal).toMatchObject({
      office_type: 'trial-judge',
      applies_to: {
        name_pattern: '^(?!(Carlin|Henderson|Las Vegas|North Las Vegas|Reno|Sparks) city$).*$',
        population_min: null,
        population_max: null,
      },
      title: '{jurisdiction} Municipal Judge',
      seats: { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      term_years: null,
      schedule: 'nv_court_municipal',
      track_set: 'nv_court_municipal_filing',
      placeholder: true,
    });
    expect(
      offices('city')
        .filter((o) => o.key.endsWith('-municipal-judge'))
        .map((o) => [o.key, o.seats.count?.value ?? null, o.term_years?.value ?? null]),
    ).toEqual([
      ['henderson-municipal-judge', 3, 6],
      ['las-vegas-municipal-judge', 6, 6],
      ['north-las-vegas-municipal-judge', null, 6],
      ['reno-municipal-judge', null, 6],
      ['sparks-municipal-judge', 2, 6],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // The two courts on the state's district; the Eighth district's departments on Clark County
    // and the Fifth's two judges on the union of its captured county; one placeholder justice of
    // the peace on each county and one placeholder municipal judge on the city.
    const state = (title: string) => [title, 'state-appellate-judge', 1, false, 'tiger:state:32'];
    const eighth = (title: string) => [
      title,
      'trial-judge',
      1,
      false,
      'county_union:NV:court-district-8',
    ];
    expect(courtOffices('state:NV')).toEqual(
      [
        ...['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((s) =>
          state(`Justice of the Nevada Supreme Court, Seat ${s}`),
        ),
        ...[1, 2, 3].map((d) => state(`Nevada Court of Appeals Judge, Department ${String(d)}`)),
        ...Array.from({ length: 32 }, (_, i) =>
          eighth(
            `Nevada District Court Judge, Eighth Judicial District, Department ${String(i + 1)}`,
          ),
        ),
        ...LETTERS.map((l) =>
          eighth(
            `Nevada District Court Judge, Eighth Judicial District, Family Division, Department ${l}`,
          ),
        ),
        [
          'Nevada District Court Judge, Fifth Judicial District',
          'trial-judge',
          2,
          false,
          'county_union:NV:court-district-5',
        ],
      ].sort(byTitle),
    );
    expect(courtOffices('census:169979')).toEqual([
      ['Clark County Justice of the Peace', 'justice-of-the-peace', 1, true, 'tiger:county:32003'],
    ]);
    expect(courtOffices('census:130689')).toEqual([
      [
        'Esmeralda County Justice of the Peace',
        'justice-of-the-peace',
        1,
        true,
        'tiger:county:32009',
      ],
    ]);
    expect(courtOffices('census:130691')).toEqual([
      ['Boulder City Municipal Judge', 'trial-judge', 1, true, 'tiger:place:3206500'],
    ]);
  });

  it('elections follow the cited years', () => {
    // Seats B and D and every department of the Eighth district were up in 2026: the nonpartisan
    // primary on 9 June (NRS 293.175(1)) with the declaration from the first Monday in January to
    // 5 p.m. on the second Friday after it (NRS 293.177(1)(a)), and the general on 3 November with
    // no filing (no write-in vote is counted, NRS 293.270(2)).
    const elected2026 = [
      ['2026-06-09', 'primary', null, ['nonpartisan', '2026-01-05', '2026-01-16', '17:00']],
      ['2026-11-03', 'general', null],
    ];
    const elected2032 = [
      ['2032-06-08', 'primary', null, ['nonpartisan', '2032-01-05', '2032-01-16', '17:00']],
      ['2032-11-02', 'general', null],
    ];
    expect(datesOf('Justice of the Nevada Supreme Court, Seat B')).toEqual([
      ...elected2026,
      ...elected2032,
    ]);
    expect(datesOf('Justice of the Nevada Supreme Court, Seat D')).toEqual([
      ...elected2026,
      ...elected2032,
    ]);
    expect(datesOf('Nevada District Court Judge, Eighth Judicial District, Department 32')).toEqual(
      [...elected2026, ...elected2032],
    );
    expect(
      datesOf(
        'Nevada District Court Judge, Eighth Judicial District, Family Division, Department Z',
      ),
    ).toEqual([...elected2026, ...elected2032]);
    // Seats C, F and G were elected in 2024 for six years: next regular election is 2030.
    expect(datesOf('Justice of the Nevada Supreme Court, Seat C')).toEqual([
      ['2030-06-11', 'primary', null, ['nonpartisan', '2030-01-07', '2030-01-18', '17:00']],
      ['2030-11-05', 'general', null],
    ]);
    // Seats A and E and the Court of Appeals, elected in 2022, are next up six years later.
    for (const title of [
      'Justice of the Nevada Supreme Court, Seat A',
      'Nevada Court of Appeals Judge, Department 3',
    ]) {
      const dates = electionsOf(run, officeByTitle(title).slug).map((e) => [
        e.election_date.slice(0, 4),
        e.kind,
      ]);
      expect(dates).toEqual([
        [String(2022 + 6), 'primary'],
        [String(2022 + 6), 'general'],
      ]);
    }
    // A district whose departments no source read dates has no contest (D-923).
    expect(datesOf('Nevada District Court Judge, Fifth Judicial District')).toEqual([]);
    const placeholders = [
      ...officesOf(run, 'census:169979'),
      ...officesOf(run, 'census:130689'),
      ...officesOf(run, 'census:130691'),
    ].filter((o) => COURT_TYPES.has(o.office_type_id));
    expect(placeholders.flatMap((o) => electionsOf(run, o.slug))).toEqual([]);
  });
});

// The statute pass on the merged template (data/templates/nv/), expanded with the composed module
// over the same saved units. Every expected value is written by hand from NRS 4.370, 5.050, 40.253,
// 176.063 and 178.488, the term sections the wave cited, and data/relevance-defaults.yaml.
describe('Nevada statute pass, court', () => {
  const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nv');
  const STATE_KEY = 'state:NV';
  const CLARK = 'census:169979';
  const ESMERALDA = 'census:130689';
  const BOULDER_CITY = 'census:130691';
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: nvRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function office(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) {
      throw new Error(`no office ${title}`);
    }
    return only;
  }

  function powersOf(jurisdictionKey: string, title: string) {
    const slug = office(jurisdictionKey, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  }

  function courtEntriesOf(): OfficeEntry[] {
    const template = merged.template.template;
    return [...template.statewide, ...template.government_types.flatMap((t) => t.offices)].filter(
      (e) => COURT_TYPES.has(e.office_type),
    );
  }

  function entry(key: string): OfficeEntry {
    const found = courtEntriesOf().find((e) => e.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  const NRS = 'https://www.leg.state.nv.us/NRS/NRS-';
  const APPEAL_BAIL =
    'bail may be allowed by the district court or any judge thereof, by the Court of Appeals or any judge thereof or by the Supreme Court or a justice thereof.';
  const DISTRICT_SENTENCE =
    'If a district court imposes a fine, administrative assessment or fee upon a defendant who pleads guilty or guilty but mentally ill or is found guilty or guilty but mentally ill of a felony or gross misdemeanor, the district court judge shall advise the defendant at the time of sentencing that:';
  const EVICTION =
    'may apply by affidavit of complaint for eviction to the justice court of the township in which the dwelling, apartment, mobile home or recreational vehicle are located or to the district court of the county in which the dwelling, apartment, mobile home or recreational vehicle are located, whichever has jurisdiction over the matter.';
  const JUSTICE_CRIMES =
    'Justice courts have jurisdiction of all misdemeanors and no other criminal offenses except as otherwise provided by specific statute.';
  const MUNICIPAL_CRIMES =
    'the municipal courts have jurisdiction of all misdemeanors committed in violation of the ordinances of their respective cities.';

  it('statute powers carry their quotes', () => {
    // NRS 178.488(3): bail pending appeal is shared by the district court and both appellate courts.
    for (const title of [
      'Justice of the Nevada Supreme Court, Seat A',
      'Nevada Court of Appeals Judge, Department 2',
    ]) {
      expect(powersOf(STATE_KEY, title), title).toEqual([
        ['bail-and-sentencing', 2, APPEAL_BAIL, `${NRS}178.html`],
      ]);
    }
    // A district judge sentences in felony and gross misdemeanor cases (NRS 176.063); an eviction
    // goes to the justice court or the district court, whichever has jurisdiction (NRS 40.253(5)(a)).
    const district = [
      ['bail-and-sentencing', 3, DISTRICT_SENTENCE, `${NRS}176.html`],
      ['housing-court', 2, EVICTION, `${NRS}040.html`],
    ];
    expect(
      powersOf(
        STATE_KEY,
        'Nevada District Court Judge, Eighth Judicial District, Family Division, Department A',
      ),
    ).toEqual(district);
    expect(powersOf(STATE_KEY, 'Nevada District Court Judge, Fifth Judicial District')).toEqual(
      district,
    );
    // The justice of the peace (NRS 4.370(3), NRS 40.253(5)(a)) and the municipal judge (NRS
    // 5.050(2)) carry their quoted lists on their entries; a placeholder office has no powers
    // (PIPE-expand step 2), so neither placeholder office gets a row.
    expect(
      entry('justice-of-the-peace').powers.map((p) => [p.power, p.relevance, p.quote]),
    ).toEqual([
      ['bail-and-sentencing', 3, JUSTICE_CRIMES],
      ['housing-court', 2, EVICTION],
    ]);
    expect(entry('municipal-judge').powers.map((p) => [p.power, p.relevance, p.quote])).toEqual([
      ['bail-and-sentencing', 3, MUNICIPAL_CRIMES],
    ]);
    expect(powersOf(CLARK, 'Clark County Justice of the Peace')).toEqual([]);
    expect(powersOf(BOULDER_CITY, 'Boulder City Municipal Judge')).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // trial-judge defaults to bail-and-sentencing 3 and housing-court 2 at low with no quote
    // (data/relevance-defaults.yaml); every district entry's quoted list replaces them.
    const slug = office(
      STATE_KEY,
      'Nevada District Court Judge, Eighth Judicial District, Department 32',
    ).slug;
    const rows = merged.expand.officePowers.filter((p) => p.office_key === slug);
    expect(rows.map((p) => p.power_id).sort()).toEqual(['bail-and-sentencing', 'housing-court']);
    expect(rows.every((p) => p.quote !== null && p.source_url !== null)).toBe(true);
    // Every court entry of the family has a quoted list, so no court office keeps a bare default;
    // NRS 5.050 gives a municipal court no eviction case, so its list leaves housing-court out.
    const courts = courtEntries();
    expect(courts).toHaveLength(100);
    expect(courts.every((e) => e.powers.length > 0)).toBe(true);
    const statewideCourts = officesOf(merged, STATE_KEY).filter((o) =>
      COURT_TYPES.has(o.office_type_id),
    );
    const slugs = new Set(statewideCourts.map((o) => o.slug));
    expect(
      merged.expand.officePowers.filter((p) => slugs.has(p.office_key) && p.quote === null),
    ).toEqual([]);
  });

  it('trial courts sit on their county unions', () => {
    const fifth = office(STATE_KEY, 'Nevada District Court Judge, Fifth Judicial District');
    expect([
      fifth.office_type_id,
      fifth.seats,
      fifth.term_years,
      fifth.partisan,
      fifth.district_key,
    ]).toEqual(['trial-judge', 2, 6, false, 'county_union:NV:court-district-5']);
    // Esmeralda County, a saved unit, is one of the Fifth's two counties (NRS 3.010); the
    // expansion keeps only the set's saved members.
    expect(
      fragment.template.county_sets.find((s) => s.id === 'court-district-5')?.counties,
    ).toEqual(['32009', '32023']);
    expect(
      merged.template.template.county_sets
        .filter((s) => s.counties.includes('32009'))
        .map((s) => s.id),
    ).toEqual(['court-district-5']);
    expect(officesOf(merged, ESMERALDA).some((o) => o.office_type_id === 'trial-judge')).toBe(
      false,
    );
    const eighth = office(
      STATE_KEY,
      'Nevada District Court Judge, Eighth Judicial District, Department 1',
    );
    expect([eighth.seats, eighth.term_years, eighth.district_key]).toEqual([
      1,
      6,
      'county_union:NV:court-district-8',
    ]);
  });

  it('courts of one county are county offices', () => {
    // The justices of the peace are the county's own court: a placeholder on each county, since
    // NRS 4.020(1) sets each township's number; a placeholder office has no act-on value
    // (PIPE-expand step 2), so its term stays on the entry (NRS 4.025(1)).
    const jp = office(CLARK, 'Clark County Justice of the Peace');
    expect([jp.office_type_id, jp.partisan, jp.placeholder, jp.district_key]).toEqual([
      'justice-of-the-peace',
      false,
      true,
      'tiger:county:32003',
    ]);
    expect(entry('justice-of-the-peace').term_years?.value).toBe(6);
  });

  it('terms start as the law says', () => {
    const firstMondayAfter = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    const cases: [string, string, string][] = [
      ['supreme-court-seat-b', 'NRS 2.030(1)', `${NRS}002.html`],
      ['court-of-appeals-department-1', 'NRS 2A.030', `${NRS}002A.html`],
      [
        'district-court-judge-8-department-1',
        'Nev. Const. art. 6, sec. 5',
        'https://www.leg.state.nv.us/Const/NvConst.html',
      ],
      ['justice-of-the-peace', 'NRS 4.025(1)', `${NRS}004.html`],
    ];
    for (const [key, citation, url] of cases) {
      const rule = entry(key).term_start;
      if (rule === null) {
        throw new Error(`no term start on ${key}`);
      }
      expect([rule.value, rule.citation, rule.source_url], key).toEqual([
        firstMondayAfter,
        citation,
        url,
      ]);
      // Elected at the 2026 general, each term begins on Monday 4 January 2027.
      expect(termStartDate(rule.value, 2026), key).toBe('2027-01-04');
    }
    // NRS 5.020(1): a municipal judge's term is the one the city's charter or ordinance fixes.
    expect(entry('municipal-judge').term_start ?? null).toBeNull();
  });
});
