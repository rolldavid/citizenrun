// New Mexico's courts family (D-950): its fragment checked alone, merged with the fixture
// template's other sections, validated with the family's rules part and expanded over saved units:
// three counties (Bernalillo, the Second Judicial District and the Metropolitan Court; Lea, of the
// Fifth, with magistrates elected by division; Los Alamos, of the First, with its municipal judge)
// and six municipalities (Albuquerque, which has no municipal court; Los Ranchos de Albuquerque,
// Corrales, Rio Rancho, Bernalillo and Cuba, one of each municipal judge entry kind). Every expected
// value is written by hand from data/templates/nm/courts.yaml, the sections it cites (NMSA 1978,
// §§ 1-26-5, 1-26-6, 34-6-1 to 34-6-16, 34-8A-8, 35-1-2 to 35-1-35, 35-14-1, 35-14-4), the saved
// units and the part.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { HolidayCalendar, StateRules, StateRulesPart } from '@citizenrun/rules';
import { nmCourtsPart } from '@citizenrun/rules/states/nm/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nm', 'courts.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nm', 'courts');
const BERNALILLO = 'census:208788';
const LEA = 'census:193756';
const LOS_ALAMOS = 'census:170369';
const ALBUQUERQUE = 'census:170378';
const LOS_RANCHOS = 'census:170379';
const RIO_RANCHO = 'census:170404';
const CUBA = 'census:190925';
const BERNALILLO_TOWN = 'census:202185';
const CORRALES = 'census:208797';

/** New Mexico's 33 counties by GEOID; Bernalillo has no magistrate district (§ 35-1-2). */
const COUNTY_GEOIDS = [
  '35001', '35003', '35005', '35006', '35007', '35009', '35011', '35013', '35015', '35017',
  '35019', '35021', '35023', '35025', '35027', '35028', '35029', '35031', '35033', '35035',
  '35037', '35039', '35041', '35043', '35045', '35047', '35049', '35051', '35053', '35055',
  '35057', '35059', '35061',
]; // prettier-ignore

/** §§ 34-6-4 to 34-6-16: the district judges of the First to the Thirteenth Judicial District. */
const JUDGES_BY_DISTRICT = [11, 31, 9, 3, 12, 4, 3, 3, 5, 1, 8, 5, 9];

/** §§ 35-1-5 to 35-1-35: the magistrates of each county's district, by county name. */
const MAGISTRATES: Readonly<Record<string, number>> = {
  Catron: 1, Chaves: 2, Cibola: 2, Colfax: 2, Curry: 2, 'De Baca': 1, 'Doña Ana': 7, Eddy: 3,
  Grant: 2, Guadalupe: 1, Harding: 1, Hidalgo: 1, Lea: 4, Lincoln: 2, 'Los Alamos': 1, Luna: 1,
  McKinley: 3, Mora: 1, Otero: 2, Quay: 1, 'Rio Arriba': 2, Roosevelt: 1, Sandoval: 3,
  'San Juan': 6, 'San Miguel': 2, 'Santa Fe': 4, Sierra: 1, Socorro: 1, Taos: 2, Torrance: 1,
  Union: 1, Valencia: 3,
}; // prettier-ignore

/** The federal holidays, with none for a year the list does not serve, as the family's rules test runs it. */
function federalOrNone(year: number): HolidayCalendar {
  try {
    return { state: 'NM', year, holidays: federalHolidays(year) };
  } catch (error) {
    if (error instanceof RangeError) {
      return { state: 'NM', year, holidays: [] };
    }
    throw error;
  }
}

const PART_RULES: StateRules = composeStateRules({
  state: 'NM',
  holidays: federalOrNone,
  parts: [nmCourtsPart],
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
  fragment = await fragmentTemplateForTest(FRAGMENT, { stubKinds: { municipality: 'city' } });
  rules = composeStateRules({
    state: 'NM',
    holidays: federalOrNone,
    parts: [nmCourtsPart, stubPart(fragment, PART_RULES)],
  });
  dir = await mkdtemp(join(tmpdir(), 'nm-courts-'));
  const templatePath = join(dir, 'nm.yaml');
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

/** The court offices of one jurisdiction: title, type, seats, district, placeholder. */
function courtOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder]);
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

function officeTitled(key: string, title: string) {
  const office = officesOf(run, key).find((o) => o.title === title);
  if (office === undefined) {
    throw new Error(`no office ${title} in ${key}`);
  }
  return office;
}

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

function courtEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => COURT_TYPES.has(e.office_type));
}

function countyEntries() {
  return fragment.template.government_types
    .filter((t) => t.key === 'county')
    .flatMap((t) => t.offices);
}

function statewide(key: string) {
  const entry = fragment.template.statewide.find((e) => e.key === key);
  if (entry === undefined) {
    throw new Error(`no statewide entry ${key}`);
  }
  return entry;
}

function countyEntry(key: string) {
  const entry = countyEntries().find((e) => e.key === key);
  if (entry === undefined) {
    throw new Error(`no county entry ${key}`);
  }
  return entry;
}

describe('New Mexico courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'NM' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'NM',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    expect([...fragment.stubbed].sort()).toEqual(
      [
        'calendar_pages',
        'county_pay',
        'eligibility_common',
        'federal',
        'government_types:county',
        'government_types:municipality',
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
  });

  it('every schedule and track set of the fragment is the part own, and each is named', () => {
    const entries = courtEntries();
    // Two appellate courts, thirteen district courts, the Metropolitan Court, thirty-two
    // magistrate districts, the probate judge, Los Alamos County's municipal judge and the
    // twenty-three municipal judge entries of the municipality type.
    expect(entries).toHaveLength(73);
    const named = new Set(entries.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named].sort()).toEqual(
      [...new Set([...nmCourtsPart.schedules, ...nmCourtsPart.trackSets])].sort(),
    );
    expect([...new Set(entries.map((e) => e.office_type))].sort()).toEqual([
      'state-appellate-judge',
      'trial-judge',
    ]);
  });

  it('the appellate courts and their seats', () => {
    const view = (key: string) => {
      const e = statewide(key);
      return [
        e.title,
        e.seats.count?.value,
        e.term_years?.value,
        e.schedule,
        e.district,
        e.wikidata_position,
        e.roster_url,
        e.elected_in_part?.citation,
      ];
    };
    expect(view('supreme-court')).toEqual([
      'Justice of the New Mexico Supreme Court',
      5,
      8,
      'nm_court_judicial',
      null,
      null,
      'https://supremecourt.nmcourts.gov/about-this-court/supreme-court-justices/',
      'NMSA 1978, § 1-26-3(B)',
    ]);
    expect(view('court-of-appeals')).toEqual([
      'Judge of the New Mexico Court of Appeals',
      10,
      8,
      'nm_court_judicial',
      null,
      null,
      'https://coa.nmcourts.gov/about/judges/',
      'NMSA 1978, § 1-26-4(B)',
    ]);
  });

  it('district judges sit on their county union', () => {
    const sets = fragment.template.county_sets;
    const multi = [1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
    expect(sets.map((s) => s.id)).toEqual(multi.map((n) => `court-district-${String(n)}`));
    // The two one-county districts (Bernalillo, Doña Ana) are county entries (§ 34-6-1(B), (C)).
    const members = [...sets.flatMap((s) => s.counties), '35001', '35013'];
    expect(members).toHaveLength(33);
    expect([...members].sort()).toEqual(COUNTY_GEOIDS);
    expect(sets.find((s) => s.id === 'court-district-7')?.counties).toEqual([
      '35053',
      '35057',
      '35051',
      '35003',
    ]);
    const unions = fragment.template.statewide.filter((e) => e.key.startsWith('district-court-'));
    expect(
      unions.map((e) => [
        e.key,
        e.seats.count?.value,
        e.district?.county_union,
        e.wikidata_position,
      ]),
    ).toEqual(
      multi.map((n) => [
        `district-court-${String(n)}`,
        JUDGES_BY_DISTRICT[n - 1],
        `court-district-${String(n)}`,
        null,
      ]),
    );
    expect(statewide('district-court-7').title).toBe(
      'Judge of the Seventh Judicial District Court',
    );
    // § 1-26-5(B): divisions 1, 4, 7 … expire in 2026, 2, 5, 8 … in 2028, 3, 6, 9 … in 2024.
    expect(statewide('district-court-1').stagger).toEqual([
      { group: 'A', seats: 4, every: 6, first: 2026 },
      { group: 'B', seats: 4, every: 6, first: 2028 },
      { group: 'C', seats: 3, every: 6, first: 2024 },
    ]);
    expect(statewide('district-court-10').stagger).toEqual([
      { group: 'A', seats: 1, every: 6, first: 2026 },
    ]);
    const second = countyEntry('district-court-2');
    expect([second.applies_to?.name_pattern, second.seats.count?.value]).toEqual([
      '^Bernalillo County$',
      31,
    ]);
    expect(second.stagger.map((g) => g.seats)).toEqual([11, 10, 10]);
    expect(countyEntry('district-court-3').applies_to?.name_pattern).toBe('^Doña Ana County$');
    expect(JUDGES_BY_DISTRICT.reduce((a, b) => a + b, 0)).toBe(104);
  });

  it('the metropolitan court is Bernalillo County’s alone', () => {
    const metro = countyEntry('metropolitan-court');
    expect([
      metro.applies_to?.name_pattern,
      metro.seats.count?.value,
      metro.term_years?.value,
      metro.stagger,
    ]).toEqual([
      '^Bernalillo County$',
      19,
      4,
      [
        { group: 'A', seats: 10, every: 4, first: 2024 },
        { group: 'B', seats: 9, every: 4, first: 2026 },
      ],
    ]);
    expect(courtOffices(LEA).map((o) => o[0])).not.toContain(
      'Judge of the Bernalillo County Metropolitan Court',
    );
  });

  it('every county but Bernalillo has its magistrates', () => {
    const entries = countyEntries().filter((e) => e.key.startsWith('magistrate-court-'));
    expect(entries).toHaveLength(32);
    const counts = Object.fromEntries(
      entries.map((e) => [
        /^\^(.+) County\$$/.exec(e.applies_to?.name_pattern ?? '')?.[1] ?? e.key,
        e.seats.count?.value ?? e.seats.district_count?.value,
      ]),
    );
    expect(counts).toEqual(MAGISTRATES);
    expect(Object.values(MAGISTRATES).reduce((a, b) => a + b, 0)).toBe(67);
    // Lea and San Juan elect each magistrate by division (§§ 35-1-16(B), 35-1-27(B)).
    expect(
      entries.filter((e) => e.seats.arrangement === 'by_district').map((e) => [e.key, e.title]),
    ).toEqual([
      ['magistrate-court-lea', '{jurisdiction} Magistrate Judge, {label}'],
      ['magistrate-court-san-juan', '{jurisdiction} Magistrate Judge, {label}'],
    ]);
    expect(courtOffices(BERNALILLO).some((o) => String(o[0]).includes('Magistrate'))).toBe(false);
  });

  it('retention belongs to the judges of courts of record', () => {
    const entries = courtEntries();
    const retained = entries.filter((e) => e.retention !== null).map((e) => e.key);
    expect(retained).toHaveLength(16);
    expect(retained.some((k) => k.startsWith('magistrate-court-') || k === 'probate-judge')).toBe(
      false,
    );
    for (const e of entries.filter((x) => x.retention !== null)) {
      expect([e.retention?.threshold_pct.value, e.retention?.comparison]).toEqual([57, 'at_least']);
      expect(e.retention?.threshold_pct.citation).toBe('N.M. Const. art. VI, § 33(A)');
    }
    // Every judge is nominated at a party primary, but a municipality's, elected at a nonpartisan
    // regular local or municipal officer election (§§ 1-22-3(B), 1-22-3.1(E)(1)).
    const municipal = new Set(
      fragment.template.government_types
        .filter((t) => t.key === 'municipality')
        .flatMap((t) => t.offices.map((e) => e.key)),
    );
    expect(municipal.size).toBe(23);
    for (const e of entries) {
      expect(e.partisan?.value, e.key).toBe(!municipal.has(e.key));
    }
  });

  it('municipal judges: one per municipality, by its election, none in Albuquerque or Tijeras', () => {
    const municipal = fragment.template.government_types
      .filter((t) => t.key === 'municipality')
      .flatMap((t) => t.offices);
    expect(municipal).toHaveLength(23);
    expect(municipal.every((e) => e.office_type === 'trial-judge')).toBe(true);
    // A fixed entry holds one judge in a municipality under 30,000 (§ 35-14-4(B)); its placeholder
    // twin, on the same names, serves a larger one, whose governing body sets the count.
    const fixed = municipal.filter((e) => e.placeholder !== true);
    const placeholders = municipal.filter((e) => e.placeholder === true);
    expect([fixed.length, placeholders.length]).toEqual([11, 12]);
    for (const e of fixed) {
      expect([e.seats.count?.value, e.applies_to?.population_max, e.term_years?.value]).toEqual([
        1, 29999, 4,
      ]);
      expect(e.seats.count?.citation).toBe('NMSA 1978, § 35-14-4(B)');
      expect(e.partisan?.value).toBe(false);
    }
    const named = (entries: typeof municipal) =>
      entries
        .flatMap(
          (e) => /^\^\((.+)\)\$$/.exec(e.applies_to?.name_pattern ?? '')?.[1]?.split('|') ?? [],
        )
        .sort();
    // Every municipality of the listing but Albuquerque (more than 5,000 people) and Tijeras (fewer
    // than 2,500) in Bernalillo County (§ 35-14-1(A)) is named once by each kind; Las Cruces, whose
    // court has several judges elected in turn, only by a placeholder.
    expect(named(fixed)).toHaveLength(102);
    expect(named(placeholders)).toHaveLength(103);
    expect(new Set(named(placeholders)).size).toBe(103);
    expect(named(placeholders).filter((n) => !named(fixed).includes(n))).toEqual([
      'Las Cruces city',
    ]);
    for (const name of ['Albuquerque city', 'Tijeras village']) {
      expect(named(placeholders)).not.toContain(name);
    }
    for (const e of municipal) {
      expect(e.applies_to?.name_pattern?.length ?? 0).toBeLessThanOrEqual(200);
    }
    const losAlamos = countyEntry('municipal-judge-los-alamos');
    expect([
      losAlamos.applies_to?.name_pattern,
      losAlamos.schedule,
      losAlamos.partisan?.value,
    ]).toEqual(['^Los Alamos County$', 'nm_court_county_municipal', true]);
  });

  it('each saved unit expands to its offices', () => {
    // The state: the two appellate courts (§§ 34-2-1, 34-5-1: 5 and 10) on the state's district,
    // and the district courts of the captured multi-county districts on their county unions
    // (§ 34-6-1: the Fifth holds Lea, the First Los Alamos; §§ 34-6-8, 34-6-4: 12 and 11 judges).
    // The harness keeps only the captured counties' sets.
    expect(courtOffices('state:NM')).toEqual([
      ['Judge of the New Mexico Court of Appeals', 'state-appellate-judge', 10, 'tiger:state:35', false],
      ['Justice of the New Mexico Supreme Court', 'state-appellate-judge', 5, 'tiger:state:35', false],
      ['Judge of the Fifth Judicial District Court', 'trial-judge', 12, 'county_union:NM:court-district-5', false],
      ['Judge of the First Judicial District Court', 'trial-judge', 11, 'county_union:NM:court-district-1', false],
    ]); // prettier-ignore
    // Bernalillo: the Second Judicial District (31), its probate judge and the Metropolitan Court
    // (19); no magistrate district (§ 35-1-2).
    expect(courtOffices(BERNALILLO)).toEqual([
      ['Judge of the Second Judicial District Court', 'trial-judge', 31, 'tiger:county:35001', false],
      ['Bernalillo County Probate Judge', 'trial-judge', 1, 'tiger:county:35001', false],
      ['Judge of the Bernalillo County Metropolitan Court', 'trial-judge', 19, 'tiger:county:35001', false],
    ]); // prettier-ignore
    // Lea: four magistrates, each elected by its division (§ 35-1-16), on the county's fallback
    // districts, and its probate judge.
    expect(courtOffices(LEA)).toEqual([
      ...[1, 2, 3, 4].map((n) => [
        `Lea County Magistrate Judge, Division ${String(n)}`,
        'trial-judge',
        1,
        `parent_fallback:census:193756:division-${String(n)}`,
        false,
      ]),
      ['Lea County Probate Judge', 'trial-judge', 1, 'tiger:county:35025', false],
    ]);
    // Los Alamos, an H class county: its magistrate (§ 35-1-15), its municipal judge
    // (§§ 35-14-1(A), 35-14-4) and its probate judge.
    expect(courtOffices(LOS_ALAMOS)).toEqual([
      ['Los Alamos County Magistrate Judge', 'trial-judge', 1, 'tiger:county:35028', false],
      ['Los Alamos County Municipal Judge', 'trial-judge', 1, 'tiger:county:35028', false],
      ['Los Alamos County Probate Judge', 'trial-judge', 1, 'tiger:county:35028', false],
    ]);
    // The municipalities: one judge each under 30,000 people; Rio Rancho's (more than 30,000) is
    // its entry's placeholder; Albuquerque has no municipal court (§ 35-14-1(A)).
    expect(courtOffices(ALBUQUERQUE)).toEqual([]);
    const judge = (key: string, name: string, place: string, placeholder: boolean) => {
      expect(courtOffices(key)).toEqual([
        [`${name} Municipal Judge`, 'trial-judge', 1, `tiger:place:${place}`, placeholder],
      ]);
    };
    judge(LOS_RANCHOS, 'Los Ranchos de Albuquerque village', '3543930', false);
    judge(CORRALES, 'Corrales village', '3517960', false);
    judge(RIO_RANCHO, 'Rio Rancho city', '3563460', true);
    judge(BERNALILLO_TOWN, 'Bernalillo town', '3506970', false);
    judge(CUBA, 'Cuba village', '3519150', false);
  });

  it('the saved units take the elections of their schedules', () => {
    // The window runs from 2 November 2025 to 6 December 2029. nm_court_judicial: each party's
    // primary (the Democratic and Republican Parties from 2026), the general election and the
    // retention question of 2026 and 2028.
    const judicial = [
      '2026-06-02 primary democratic',
      '2026-06-02 primary republican',
      '2026-11-03 general',
      '2026-11-03 retention',
      '2028-06-06 primary democratic',
      '2028-06-06 primary republican',
      '2028-11-07 general',
      '2028-11-07 retention',
    ];
    for (const title of [
      'Judge of the New Mexico Court of Appeals',
      'Justice of the New Mexico Supreme Court',
      'Judge of the Fifth Judicial District Court',
      'Judge of the First Judicial District Court',
    ]) {
      expect(dates(officeTitled('state:NM', title).slug), title).toEqual(judicial);
    }
    expect(
      dates(officeTitled(BERNALILLO, 'Judge of the Bernalillo County Metropolitan Court').slug),
    ).toEqual(judicial);
    // Magistrates, probate judges and Los Alamos's municipal judge: 2026 only, the governor's year
    // in the window.
    const county = [
      '2026-06-02 primary democratic',
      '2026-06-02 primary republican',
      '2026-11-03 general',
    ];
    for (const title of [
      'Los Alamos County Magistrate Judge',
      'Los Alamos County Municipal Judge',
      'Los Alamos County Probate Judge',
    ]) {
      expect(dates(officeTitled(LOS_ALAMOS, title).slug), title).toEqual(county);
    }
    expect(dates(officeTitled(LEA, 'Lea County Probate Judge').slug)).toEqual(county);
    // The district courts' 2028 seats follow § 1-26-5(B): divisions 2, 5, 8 … (the Fifth: 2, 5, 8,
    // 11; the First: 2, 5, 8, 11; the Second: 2, 5 … 29); the Metropolitan Court's, § 1-26-6(B): the
    // odd divisions 1 to 19. The appellate courts state no split (§§ 1-26-3(B), 1-26-4(B)).
    const next = (key: string, title: string) => officeTitled(key, title).seats_up_next;
    expect([
      next('state:NM', 'Judge of the Fifth Judicial District Court'),
      next('state:NM', 'Judge of the First Judicial District Court'),
      next(BERNALILLO, 'Judge of the Second Judicial District Court'),
      next(BERNALILLO, 'Judge of the Bernalillo County Metropolitan Court'),
      next('state:NM', 'Justice of the New Mexico Supreme Court'),
    ]).toEqual([4, 4, 10, 10, null]);
    // Municipal judges: Los Ranchos at the regular local elections of 2025 and 2029, Corrales at
    // 2027's (the 2025 and 2023 proclamations), Rio Rancho at the municipal officer election of
    // 2026 (the 2026 proclamation); Bernalillo and Cuba, on no proclamation read, at none.
    const muni = (key: string, name: string) =>
      dates(officeTitled(key, `${name} Municipal Judge`).slug);
    expect(muni(LOS_RANCHOS, 'Los Ranchos de Albuquerque village')).toEqual([
      '2025-11-04 general',
      '2029-11-06 general',
    ]);
    expect(muni(CORRALES, 'Corrales village')).toEqual(['2027-11-02 general']);
    expect(muni(RIO_RANCHO, 'Rio Rancho city')).toEqual(['2026-03-03 general']);
    expect(muni(BERNALILLO_TOWN, 'Bernalillo town')).toEqual([]);
    expect(muni(CUBA, 'Cuba village')).toEqual([]);
    // The 2026 primary of Los Alamos's magistrate: the declaration and petition on the second
    // Tuesday of March, the write-in declaration on the third (§§ 1-8-26(B), 1-8-36.1(C)).
    const primary = electionsOf(
      run,
      officeTitled(LOS_ALAMOS, 'Los Alamos County Magistrate Judge').slug,
    ).find((e) => e.kind === 'primary' && e.party === 'democratic');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['party_primary', '2026-03-10', '2026-03-10'],
      ['write_in', '2026-03-17', '2026-03-17'],
    ]);
    // Corrales's 2027 election: the declaration on the seventieth day before it and the write-in
    // declaration on the sixty-third (§§ 1-22-7(A), 1-22-8.1(C)).
    const local = electionsOf(
      run,
      officeTitled(CORRALES, 'Corrales village Municipal Judge').slug,
    )[0];
    expect(
      tracksOf(run, local?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['nonpartisan', '2027-08-24', '2027-08-24'],
      ['write_in', '2027-08-31', '2027-08-31'],
    ]);
  });
});
