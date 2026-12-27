// Idaho's courts family (D-950): its fragment checked alone and validated, merged with the fixture
// template's other sections, against the family's rules part, and expanded over the captured county
// units of Ada (16001, the 4th judicial district) and Clark (16033, the 7th). Every expected value
// is written by hand from data/templates/id/courts.yaml and the sections it cites.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { idRules } from '@citizenrun/rules/states/id';
import { idCourtsPart } from '@citizenrun/rules/states/id/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'id', 'courts');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'id', 'courts.yaml');

/** Idaho's 44 counties by GEOID, each a county government of the Census listing. */
const COUNTY_GEOIDS = [
  '16001', '16003', '16005', '16007', '16009', '16011', '16013', '16015', '16017', '16019',
  '16021', '16023', '16025', '16027', '16029', '16031', '16033', '16035', '16037', '16039',
  '16041', '16043', '16045', '16047', '16049', '16051', '16053', '16055', '16057', '16059',
  '16061', '16063', '16065', '16067', '16069', '16071', '16073', '16075', '16077', '16079',
  '16081', '16083', '16085', '16087',
]; // prettier-ignore

/** Idaho Code 1-802 to 1-808: each judicial district's counties and district judges. */
const DISTRICTS: readonly { counties: number; judges: number; title: string }[] = [
  { counties: 5, judges: 8, title: 'First' },
  { counties: 5, judges: 4, title: 'Second' },
  { counties: 6, judges: 8, title: 'Third' },
  { counties: 4, judges: 13, title: 'Fourth' },
  { counties: 8, judges: 7, title: 'Fifth' },
  { counties: 6, judges: 4, title: 'Sixth' },
  { counties: 10, judges: 7, title: 'Seventh' },
];

/** The part with the federal holidays, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'ID',
  holidays: (year) => ({ state: 'ID', year, holidays: federalHolidays(year) }),
  parts: [idCourtsPart],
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
    state: 'ID',
    holidays: (year) => ({ state: 'ID', year, holidays: federalHolidays(year) }),
    parts: [idCourtsPart, stubPart(fragment, PART_RULES)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'id-courts-'));
  const templatePath = join(tmp, 'id.yaml');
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

function courtOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => COURT_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
}

function datesOf(title: string) {
  const [office] = officesOf(run, 'state:ID').filter((o) => o.title === title);
  if (office === undefined) {
    throw new Error(`no office ${title}`);
  }
  return electionsOf(run, office.slug).map((e) => [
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

describe('Idaho courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'ID' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'ID',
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
        'legislature',
        'parties_with_primaries',
        'party_committee',
        'special_districts',
      ].sort(),
    );
  });

  it('every schedule and track set of the fragment is the part own, and each is named', () => {
    const entries = courtEntries();
    // The supreme court, the court of appeals, seven district courts and the magistrates.
    // The government type's entries come first.
    expect(entries.map((e) => e.key)).toEqual([
      'magistrate-judge',
      'magistrate-judge-2',
      'magistrate-judge-3',
      'magistrate-judge-4',
      'magistrate-judge-5',
      'magistrate-judge-9',
      'magistrate-judge-11',
      'magistrate-judge-21',
      'supreme-court-justice',
      'court-of-appeals-judge',
      ...DISTRICTS.map((_, i) => `district-judge-${String(i + 1)}`),
    ]);
    const named = new Set(entries.flatMap((e) => [e.schedule, e.track_set]));
    expect([...named].sort()).toEqual(
      [...new Set([...idCourtsPart.schedules, ...idCourtsPart.trackSets])].sort(),
    );
    // Every judge stands on the single nonpartisan judicial ballot (Idaho Code 34-905, 1-2220).
    expect(entries.every((e) => e.partisan?.value === false)).toBe(true);
  });

  it('the appellate courts are elected statewide, part of each body at every even-year primary', () => {
    const appellate = fragment.template.statewide.filter(
      (e) => e.office_type === 'state-appellate-judge',
    );
    expect(
      appellate.map((e) => [
        e.key,
        e.seats.count?.value,
        e.term_years?.value,
        e.elected_in_part?.citation,
        e.district,
        e.wikidata_position,
        e.roster_url,
      ]),
    ).toEqual([
      [
        'supreme-court-justice',
        5,
        6,
        'Idaho Code § 34-615(1)',
        null,
        null,
        'https://isc.idaho.gov/about-the-courts/sc-justices',
      ],
      [
        'court-of-appeals-judge',
        4,
        6,
        'Idaho Code § 1-2404(4)(f)',
        null,
        null,
        'https://isc.idaho.gov/about-the-courts/ica-judges',
      ],
    ]);
  });

  it('district judges sit on their county unions', () => {
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => [s.id, s.counties.length])).toEqual(
      DISTRICTS.map((d, i) => [`court-district-${String(i + 1)}`, d.counties]),
    );
    const members = sets.flatMap((s) => s.counties);
    expect([...members].sort()).toEqual(COUNTY_GEOIDS);
    expect(sets.find((s) => s.id === 'court-district-4')?.counties).toEqual([
      '16085',
      '16015',
      '16001',
      '16039',
    ]);
    const judges = fragment.template.statewide.filter((e) => e.office_type === 'trial-judge');
    expect(
      judges.map((e) => [e.key, e.title, e.seats.count?.value, e.district?.county_union]),
    ).toEqual(
      DISTRICTS.map((d, i) => [
        `district-judge-${String(i + 1)}`,
        `Idaho District Judge, ${d.title} Judicial District`,
        d.judges,
        `court-district-${String(i + 1)}`,
      ]),
    );
    expect(
      judges.every(
        (e) =>
          e.term_years?.value === 4 &&
          e.schedule === 'id_court_district' &&
          e.wikidata_position === null &&
          e.elected_in_part === undefined,
      ),
    ).toBe(true);
  });

  it('a magistrate is the county type entry of a body each county sets, standing for retention', () => {
    const county = fragment.template.government_types.find((t) => t.key === 'county');
    const magistrate = county?.offices.find((o) => o.key === 'magistrate-judge');
    expect(magistrate).toMatchObject({
      office_type: 'trial-judge',
      title: '{jurisdiction} Magistrate Judge',
      seats: { arrangement: 'at_large', district_count: null, label_pattern: null },
      stagger: [],
      schedule: 'id_court_magistrate',
      track_set: 'id_court_magistrate',
    });
    expect(magistrate?.seats.count?.value).toBe(1);
    expect(magistrate?.body_size?.value).toBe(1);
    expect(magistrate?.placeholder).toBeUndefined();
    const adaMagistrate = county?.offices.find((o) => o.key === 'magistrate-judge-21');
    expect(adaMagistrate?.seats.count?.value).toBe(21);
    expect(adaMagistrate?.placeholder).toBeUndefined();
    expect(magistrate?.term_years?.value).toBe(4);
    expect(magistrate?.term_start?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    });
    expect([magistrate?.retention?.threshold_pct.value, magistrate?.retention?.comparison]).toEqual(
      [50, 'more_than'],
    );
  });

  it('each saved unit expands to its offices', () => {
    // The appellate courts on the state's district; the district courts of the captured counties on
    // their unions (the 4th narrowed to Ada, the 7th to Clark); verified magistrate seat counts on
    // each county (Ada 21, Clark 1).
    expect(courtOffices('state:ID')).toEqual([
      [
        'Idaho District Judge, Fourth Judicial District',
        'trial-judge',
        13,
        false,
        'county_union:ID:court-district-4',
      ],
      [
        'Idaho District Judge, Seventh Judicial District',
        'trial-judge',
        7,
        false,
        'county_union:ID:court-district-7',
      ],
      ['Judge of the Idaho Court of Appeals', 'state-appellate-judge', 4, false, 'tiger:state:16'],
      ['Justice of the Idaho Supreme Court', 'state-appellate-judge', 5, false, 'tiger:state:16'],
    ]);
    expect(courtOffices('census:162014')).toEqual([
      ['Ada County Magistrate Judge', 'trial-judge', 21, false, 'tiger:county:16001'],
    ]);
    expect(courtOffices('census:102366')).toEqual([
      ['Clark County Magistrate Judge', 'trial-judge', 1, false, 'tiger:county:16033'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-02 to 2029-12-06. The 2026 judicial nominating election is the
    // primary of 19 May (34-601(1)), its declaration from the thirteenth Monday to the twelfth
    // Friday before it (34-704(2)); the general of 3 November takes the primary's two highest when
    // no one had a majority (34-1217), with no paper filed for it.
    const elected2026 = [
      ['2026-05-19', 'primary', null, ['nonpartisan', '2026-02-23', '2026-02-27', '17:00']],
      ['2026-11-03', 'general', null],
    ];
    const primary2030 = [
      '2030-05-21',
      'primary',
      null,
      ['nonpartisan', '2030-02-25', '2030-03-01', '17:00'],
    ];
    expect(datesOf('Idaho District Judge, Fourth Judicial District')).toEqual([
      ...elected2026,
      primary2030,
      ['2030-11-05', 'general', null],
    ]);
    expect(datesOf('Idaho District Judge, Seventh Judicial District')).toEqual([
      ...elected2026,
      primary2030,
      ['2030-11-05', 'general', null],
    ]);
    // Part of each appellate body is elected at every even-year primary: 2026 and 2028.
    for (const title of [
      'Justice of the Idaho Supreme Court',
      'Judge of the Idaho Court of Appeals',
    ]) {
      const dates = datesOf(title);
      expect(dates.slice(0, 2)).toEqual(elected2026);
      expect(dates.slice(2).map((e) => [e[0], e[1]])).toEqual([
        ['2028-05-16', 'primary'],
        ['2028-11-07', 'general'],
      ]);
    }
    // A magistrate's retention year is its own: the placeholder has no election.
    const placeholders = [...officesOf(run, 'census:162014'), ...officesOf(run, 'census:102366')];
    expect(placeholders.flatMap((o) => electionsOf(run, o.slug))).toEqual([]);
  });
});

describe('Idaho statute pass, court', () => {
  // The merged template (data/templates/id/) with the registered module, over the family's capture
  // of Ada (the 4th judicial district) and Clark (the 7th).
  const TEMPLATE_DIR = join(repoRoot(), 'data', 'templates', 'id');
  const LAW = 'https://legislature.idaho.gov/statutesrules';
  const ADA = 'census:162014';
  const CLARK = 'census:102366';
  const STATE = 'state:ID';
  const DISTRICT_CRIMINAL = {
    power_id: 'bail-and-sentencing',
    relevance: 3,
    quote:
      'The district court shall have original jurisdiction in all cases, both at law and in equity, and such appellate jurisdiction as may be conferred by law.',
    source_url: `${LAW}/idconst/ArtV/Sect20/`,
  };
  const DISTRICT_EVICTIONS = {
    power_id: 'housing-court',
    relevance: 2,
    quote:
      'The district court of the county in which the property, or some part of it, is situated, has jurisdiction of proceedings under this chapter.',
    source_url: `${LAW}/idstat/Title6/T6CH3/SECT6-305/`,
  };
  const MAGISTRATE_BAIL = {
    power_id: 'bail-and-sentencing',
    relevance: 2,
    quote:
      '(d) Proceedings for the preliminary examination to determine probable cause, commitment prior to trial or the release on bail of persons charged with criminal offenses.',
    source_url: `${LAW}/idstat/Title1/T1CH22/SECT1-2208/`,
  };
  const MAGISTRATE_EVICTIONS = {
    power_id: 'housing-court',
    relevance: 2,
    quote: '(b) Proceedings in forcible entry, forcible detainer, and unlawful detainer;',
    source_url: `${LAW}/idstat/Title1/T1CH22/SECT1-2208/`,
  };
  const FIRST_MONDAY_OF_JANUARY_AFTER = {
    month: 1,
    day: null,
    nth_weekday: { n: 1, weekday: 'mon' },
    year_offset: 1,
  };

  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(TEMPLATE_DIR)));
    merged = await runPilotExpansion({
      templatePath: TEMPLATE_DIR,
      rules: idRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function office(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  function powersOf(jurisdictionKey: string, title: string) {
    const slug = office(jurisdictionKey, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => ({
        power_id: p.power_id,
        relevance: p.relevance,
        quote: p.quote,
        source_url: p.source_url,
      }));
  }

  function courtEntriesOf(t: StateTemplate) {
    return templateOfficeEntries(t)
      .map(({ entry }) => entry)
      .filter((e) => COURT_TYPES.has(e.office_type));
  }

  it('statute powers carry their quotes', () => {
    // Idaho Const. art. V, sec. 20 gives the district court every case; 6-305 the eviction
    // proceedings, which 1-2208(1)(b) lets the district assign to its magistrates.
    for (const title of [
      'Idaho District Judge, Fourth Judicial District',
      'Idaho District Judge, Seventh Judicial District',
    ]) {
      expect(powersOf(STATE, title), title).toEqual([DISTRICT_CRIMINAL, DISTRICT_EVICTIONS]);
    }
    const district = template.statewide.filter((e) => e.office_type === 'trial-judge');
    expect(district).toHaveLength(7);
    for (const entry of district) {
      expect(
        entry.powers.map((p) => [p.power, p.relevance, p.citation]),
        entry.key,
      ).toEqual([
        ['bail-and-sentencing', 3, 'Idaho Const. art. V, sec. 20'],
        ['housing-court', 2, 'Idaho Code § 6-305'],
      ]);
    }
    // A magistrate holds both by the district's assignment (1-2208): one of several, so 2. The
    // entry is a `placeholder: true` body each county sets, whose office carries no powers
    // (PIPE-expand step 2), so the quotes stay on the entry.
    const county = template.government_types.find((t) => t.key === 'county');
    const magistrate = county?.offices.find((o) => o.key === 'magistrate-judge');
    expect(
      magistrate?.powers.map((p) => ({
        power_id: p.power,
        relevance: p.relevance,
        quote: p.quote,
        source_url: p.source_url,
      })),
    ).toEqual([MAGISTRATE_BAIL, MAGISTRATE_EVICTIONS]);
    expect(magistrate?.powers.map((p) => p.citation)).toEqual([
      'Idaho Code § 1-2208(3)(d)',
      'Idaho Code § 1-2208(1)(b)',
    ]);
    expect(powersOf(ADA, 'Ada County Magistrate Judge')).toEqual([
      MAGISTRATE_BAIL,
      MAGISTRATE_EVICTIONS,
    ]);
    expect(powersOf(CLARK, 'Clark County Magistrate Judge')).toEqual([
      MAGISTRATE_BAIL,
      MAGISTRATE_EVICTIONS,
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Both appellate courts carry appellate review under Idaho Const. art. V, § 9 and Idaho Code
    // § 1-2406.
    expect(powersOf(STATE, 'Justice of the Idaho Supreme Court').map((p) => p.power_id)).toEqual([
      'bail-and-sentencing',
    ]);
    expect(powersOf(STATE, 'Judge of the Idaho Court of Appeals').map((p) => p.power_id)).toEqual([
      'bail-and-sentencing',
    ]);
    expect(
      template.statewide
        .filter((e) => e.office_type === 'state-appellate-judge')
        .map((e) => [e.key, e.powers.map((p) => p.power)]),
    ).toEqual([
      ['supreme-court-justice', ['bail-and-sentencing']],
      ['court-of-appeals-judge', ['bail-and-sentencing']],
    ]);
  });

  it('trial courts sit on their county unions', () => {
    // 1-805: the Fourth Judicial District is Valley, Boise, Ada and Elmore, with 13 district judges;
    // the judicial branch's list of districts gives the same four counties.
    const fourth = office(STATE, 'Idaho District Judge, Fourth Judicial District');
    expect([fourth.office_type_id, fourth.seats, fourth.term_years, fourth.district_key]).toEqual([
      'trial-judge',
      13,
      4,
      'county_union:ID:court-district-4',
    ]);
    expect(template.county_sets.find((s) => s.id === 'court-district-4')?.counties).toContain(
      '16001',
    );
    // 1-808: Clark County lies in the Seventh, with seven district judges.
    const seventh = office(STATE, 'Idaho District Judge, Seventh Judicial District');
    expect([seventh.seats, seventh.term_years, seventh.district_key]).toEqual([
      7,
      4,
      'county_union:ID:court-district-7',
    ]);
    expect(template.county_sets.find((s) => s.id === 'court-district-7')?.counties).toContain(
      '16033',
    );
    for (const key of ['county_union:ID:court-district-4', 'county_union:ID:court-district-7']) {
      expect(
        merged.expand.districts.some((d) => d.source_key === key),
        key,
      ).toBe(true);
    }
  });

  it('courts of one county are county offices', () => {
    // A magistrate stands for retention by the voters of the county for which he is appointed
    // (1-2220): the county type's entry, one placeholder office on each county's district.
    for (const [unit, title, district] of [
      [ADA, 'Ada County Magistrate Judge', 'tiger:county:16001'],
      [CLARK, 'Clark County Magistrate Judge', 'tiger:county:16033'],
    ] as const) {
      const magistrate = office(unit, title);
      expect([magistrate.office_type_id, magistrate.placeholder, magistrate.district_key]).toEqual([
        'trial-judge',
        false,
        district,
      ]);
    }
    // No court office sits on a county but the magistrates.
    expect(
      officesOf(merged, ADA)
        .filter((o) => COURT_TYPES.has(o.office_type_id))
        .map((o) => o.title),
    ).toEqual(['Ada County Magistrate Judge']);
    const county = template.government_types.find((t) => t.key === 'county');
    const entry = county?.offices.find((o) => o.key === 'magistrate-judge');
    expect([entry?.retention?.threshold_pct.value, entry?.retention?.comparison]).toEqual([
      50,
      'more_than',
    ]);
  });

  it('terms start as the law says', () => {
    const courts = courtEntriesOf(template);
    const startOf = (key: string) => {
      const entry = courts.find((e) => e.key === key);
      return [entry?.term_start?.value ?? null, entry?.term_start?.citation ?? null];
    };
    // 1-702: an appointed district judge holds office "until the first Monday in January following
    // the next judicial nominating election for district judges".
    for (let n = 1; n <= 7; n++) {
      expect(startOf(`district-judge-${String(n)}`), String(n)).toEqual([
        FIRST_MONDAY_OF_JANUARY_AFTER,
        'Idaho Code § 1-702',
      ]);
    }
    // 1-2404(4)(a): the court of appeals' terms run from the first Monday of January.
    expect(startOf('court-of-appeals-judge')).toEqual([
      FIRST_MONDAY_OF_JANUARY_AFTER,
      'Idaho Code § 1-2404(4)(a)',
    ]);
    // 1-2207(1): a magistrate's term begins on the second Monday of January of the odd year after.
    expect(startOf('magistrate-judge')).toEqual([
      { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
      'Idaho Code § 1-2207(1)',
    ]);
    // No section read fixes the day a justice's term begins: not known yet.
    expect(startOf('supreme-court-justice')).toEqual([null, null]);
  });

  it('a justice holds no other state office during the term', () => {
    const justice = template.statewide.find((e) => e.key === 'supreme-court-justice');
    expect(justice?.job_restrictions.map((r) => [r.kind, r.citation])).toEqual([
      ['outside_employment_ban', 'Idaho Const. art. V, sec. 7'],
    ]);
  });

  it('a magistrate meets the qualifications of 1-2206', () => {
    const county = template.government_types.find((t) => t.key === 'county');
    const entry = county?.offices.find((o) => o.key === 'magistrate-judge');
    expect(entry?.eligibility.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '30'],
      ['registered_voter', 'an elector (registered voter) of Idaho'],
      [
        'residency',
        'resident of the county for which the magistrate is appointed, throughout the term',
      ],
      [
        'residency',
        'legal resident of Idaho for at least two continuous years immediately before the appointment',
      ],
      ['other', 'citizen of the United States'],
      [
        'other',
        'in good standing as an active or judicial member of the Idaho state bar for at least two continuous years before the appointment',
      ],
      [
        'other',
        'licensed to practise law or holding a judicial office for at least five continuous years before the appointment',
      ],
    ]);
    expect(new Set(entry?.eligibility.map((e) => e.source_url))).toEqual(
      new Set([`${LAW}/idstat/Title1/T1CH22/SECT1-2206/`]),
    );
  });
});
