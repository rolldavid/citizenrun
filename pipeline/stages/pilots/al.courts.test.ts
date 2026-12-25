// Alabama's courts family (D-950): its fragment checked alone, the appellate courts on the state, the
// circuit judges on the judicial circuits, and the district and probate judges on the counties,
// expanded over the captured county rows of Autauga (01001, the 19th circuit, one district judge),
// Bibb (01007, the 4th circuit, one district judge), Jefferson (01073, the 10th circuit, its
// district judges in the Bessemer and Birmingham divisions) and Madison (01089, the 23rd circuit,
// five district judges) and the state's own row with the family's part. Every expected value is
// written by hand from data/templates/al/courts.yaml, the Code of Alabama sections it cites and the
// published 2024 and 2026 election calendars the part's fixtures reproduce.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { alRules } from '@citizenrun/rules/states/al';
import { alCourtsPart } from '@citizenrun/rules/states/al/courts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

// The window runs from 400 days before (27 April 2024) to 1,095 days after (31 May 2028), so it
// holds the 2024 general, the 2026 primaries, runoffs and general, and the 2028 primaries (7 March)
// and runoffs (4 April), but not the 2024 primaries (5 March) and runoffs (16 April) or the 2028
// general (7 November).
const TODAY = '2025-06-01';
const NOW = new Date('2025-06-01T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'al', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'al', 'courts');

const AUTAUGA = 'census:100001';
const BIBB = 'census:183723';
const JEFFERSON = 'census:160527';
const MADISON = 'census:160531';
const STATE = 'state:AL';

const HOLIDAYS = (year: number) => ({ state: 'AL', year, holidays: federalHolidays(year) });

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the part
 * does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates and expands with the real part.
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

const MODULE: StateRules = composeStateRules({
  state: 'AL',
  holidays: HOLIDAYS,
  parts: [alCourtsPart],
});

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'AL',
    holidays: HOLIDAYS,
    parts: [alCourtsPart, stubPart(fragment, MODULE)],
  });
  scratch = await mkdtemp(join(tmpdir(), 'al-courts-'));
  const templatePath = join(scratch, 'al.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

/** The fragment's entries of this family's types. */
function familyEntries(): readonly OfficeEntry[] {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
}

const familyOffices = (unit: string) =>
  officesOf(run, unit)
    .filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

function officeSlug(jurisdiction: string, title: string): string {
  return only(officesOf(run, jurisdiction).filter((o) => o.title === title)).slug;
}

const datesOf = (jurisdiction: string, title: string) =>
  electionsOf(run, officeSlug(jurisdiction, title)).map((e) => [e.election_date, e.kind, e.party]);

/** Two parties' primaries and runoffs and the general, as the 2026 calendar dates them. */
const Y2026 = [
  ['2026-05-19', 'primary', 'democratic'],
  ['2026-05-19', 'primary', 'republican'],
  ['2026-06-16', 'primary_runoff', 'democratic'],
  ['2026-06-16', 'primary_runoff', 'republican'],
  ['2026-11-03', 'general', null],
];
/** The 2028 primaries and runoffs (the election cycle calendar: 3/7/2028 and 4/4/2028). */
const Y2028 = [
  ['2028-03-07', 'primary', 'democratic'],
  ['2028-03-07', 'primary', 'republican'],
  ['2028-04-04', 'primary_runoff', 'democratic'],
  ['2028-04-04', 'primary_runoff', 'republican'],
];
const GENERAL_2024 = ['2024-11-05', 'general', null];

describe('Alabama courts family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'courts', { officeTypeIds }, { state: 'AL' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'AL',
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

  it('ids carry the family prefix and each is named by the fragment', () => {
    const entries = familyEntries();
    for (const entry of entries) {
      expect(alCourtsPart.schedules).toContain(entry.schedule);
      expect(alCourtsPart.trackSets).toContain(entry.track_set);
    }
    for (const id of [...alCourtsPart.schedules, ...alCourtsPart.trackSets]) {
      expect(id.startsWith('al_court_')).toBe(true);
      expect(entries.some((e) => e.schedule === id || e.track_set === id)).toBe(true);
    }
    // The three appellate courts (the Supreme Court as its chief justice and its associate
    // justices), the 41 circuits, the district judges in seven entries and the probate judge.
    const count = (type: string) => entries.filter((e) => e.office_type === type).length;
    expect([count('state-appellate-judge'), count('trial-judge')]).toEqual([4, 49]);
    // Only the probate judge, a county office, files with the county party chairman.
    expect(entries.filter((e) => e.track_set === 'al_court_county').map((e) => e.key)).toEqual([
      'probate-judge',
    ]);
  });

  it('the appellate courts sit on the state', () => {
    expect(
      familyEntries()
        .filter((e) => e.office_type === 'state-appellate-judge')
        .map((e) => [
          e.key,
          e.seats.count?.value,
          e.body_size?.value,
          e.stagger.map((g) => [g.seats, g.first]),
          e.term_years?.value,
          e.partisan?.value,
        ]),
    ).toEqual([
      // The election cycle calendar: the chief justice in 2030; associate justices' places 7 and 8
      // in 2026, 5 and 6 in 2028, 1 to 4 in 2030; places 4 and 5 of each court of appeals in 2026
      // and places 1 to 3 in 2030.
      ['supreme-court-chief-justice', 1, 1, [[1, 2030]], 6, true],
      [
        'supreme-court-associate-justice',
        8,
        8,
        [
          [2, 2026],
          [2, 2028],
          [4, 2030],
        ],
        6,
        true,
      ],
      [
        'court-of-criminal-appeals-judge',
        5,
        5,
        [
          [2, 2026],
          [3, 2030],
        ],
        6,
        true,
      ],
      [
        'court-of-civil-appeals-judge',
        5,
        5,
        [
          [2, 2026],
          [3, 2030],
        ],
        6,
        true,
      ],
    ]);
  });

  it('circuit judges sit on their circuit county union', () => {
    const sets = fragment.template.county_sets;
    expect(sets.map((s) => s.id)).toEqual(
      Array.from({ length: 41 }, (_, i) => `court-circuit-${String(i + 1)}`),
    );
    // Every one of Alabama's 67 counties lies in exactly one circuit: the odd GEOIDs 01001 to 01133.
    expect(sets.flatMap((s) => s.counties).sort()).toEqual(
      Array.from({ length: 67 }, (_, i) => `01${String(2 * i + 1).padStart(3, '0')}`),
    );
    const byId = new Map(sets.map((s) => [s.id, s]));
    // § 12-11-2: the fourth circuit is Bibb, Dallas, Hale, Perry and Wilcox; the tenth Jefferson;
    // the nineteenth Autauga, Chilton and Elmore; the twenty-third Madison.
    expect(byId.get('court-circuit-4')?.counties).toEqual([
      '01007',
      '01047',
      '01065',
      '01105',
      '01131',
    ]);
    expect(byId.get('court-circuit-10')?.counties).toEqual(['01073']);
    expect(byId.get('court-circuit-19')?.counties).toEqual(['01001', '01021', '01051']);
    expect(byId.get('court-circuit-23')?.counties).toEqual(['01089']);
    // § 12-17-20: one judge in each circuit its subsection (b) names no number for; 154 in all.
    const circuits = familyEntries().filter((e) => e.key.startsWith('circuit-judge-circuit-'));
    expect(circuits).toHaveLength(41);
    expect(circuits.map((e) => e.district?.county_union)).toEqual(sets.map((s) => s.id));
    expect(circuits.reduce((sum, e) => sum + (e.seats.count?.value ?? 0), 0)).toBe(154);
    expect(
      circuits.filter((e) => e.seats.count?.value === 1).map((e) => e.key.split('-').pop()),
    ).toEqual(['2', '3', '17', '24', '34', '35', '36', '40', '41']);
    expect(
      run.expand.districts
        .filter((d) => d.source_key.startsWith('county_union:'))
        .map((d) => [d.source_key, d.jurisdiction_key, d.name]),
    ).toEqual([
      ['county_union:AL:court-circuit-10', 'state:AL', '10th Judicial Circuit'],
      ['county_union:AL:court-circuit-19', 'state:AL', '19th Judicial Circuit'],
      ['county_union:AL:court-circuit-23', 'state:AL', '23rd Judicial Circuit'],
      ['county_union:AL:court-circuit-4', 'state:AL', '4th Judicial Circuit'],
    ]);
  });

  it('district judges follow the county counts of the code', () => {
    const district = familyEntries().filter((e) => e.key.startsWith('district-judge'));
    expect(
      district.map((e) => [e.key, e.seats.count?.value, e.applies_to?.name_pattern ?? null]),
    ).toEqual([
      [
        'district-judge',
        1,
        '^(?!(Lee|Etowah|Russell|Talladega|Tuscaloosa|Walker|Houston|Dale|Marshall|Cullman|Chambers|Elmore|Limestone|St\\. Clair|DeKalb|Montgomery|Morgan|Calhoun|Baldwin|Shelby|Madison|Mobile|Jefferson) County)',
      ],
      [
        'district-judge-two-judges',
        2,
        '^(Lee|Etowah|Russell|Talladega|Tuscaloosa|Walker|Houston|Dale|Marshall|Cullman|Chambers|Elmore|Limestone|St\\. Clair|DeKalb) County$',
      ],
      ['district-judge-three-judges', 3, '^(Montgomery|Morgan|Calhoun|Baldwin|Shelby) County$'],
      ['district-judge-madison', 5, '^Madison County$'],
      ['district-judge-mobile', 6, '^Mobile County$'],
      ['district-judge-jefferson-bessemer', 3, '^Jefferson County$'],
      ['district-judge-jefferson-birmingham', 9, '^Jefferson County$'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    expect(familyOffices(STATE)).toEqual([
      [
        'Associate Justice of the Supreme Court of Alabama',
        'state-appellate-judge',
        8,
        6,
        true,
        'tiger:state:01',
      ],
      [
        'Chief Justice of the Supreme Court of Alabama',
        'state-appellate-judge',
        1,
        6,
        true,
        'tiger:state:01',
      ],
      [
        'Circuit Judge, 10th Judicial Circuit',
        'trial-judge',
        26,
        6,
        true,
        'county_union:AL:court-circuit-10',
      ],
      [
        'Circuit Judge, 19th Judicial Circuit',
        'trial-judge',
        5,
        6,
        true,
        'county_union:AL:court-circuit-19',
      ],
      [
        'Circuit Judge, 23rd Judicial Circuit',
        'trial-judge',
        9,
        6,
        true,
        'county_union:AL:court-circuit-23',
      ],
      [
        'Circuit Judge, 4th Judicial Circuit',
        'trial-judge',
        3,
        6,
        true,
        'county_union:AL:court-circuit-4',
      ],
      [
        'Judge of the Alabama Court of Civil Appeals',
        'state-appellate-judge',
        5,
        6,
        true,
        'tiger:state:01',
      ],
      [
        'Judge of the Alabama Court of Criminal Appeals',
        'state-appellate-judge',
        5,
        6,
        true,
        'tiger:state:01',
      ],
    ]);
    // Autauga and Bibb: one district judge each (§ 12-17-61's general rule) and the probate judge.
    expect(familyOffices(AUTAUGA)).toEqual([
      ['Autauga County District Judge', 'trial-judge', 1, 6, true, 'tiger:county:01001'],
      ['Autauga County Probate Judge', 'trial-judge', 1, 6, true, 'tiger:county:01001'],
    ]);
    expect(familyOffices(BIBB)).toEqual([
      ['Bibb County District Judge', 'trial-judge', 1, 6, true, 'tiger:county:01007'],
      ['Bibb County Probate Judge', 'trial-judge', 1, 6, true, 'tiger:county:01007'],
    ]);
    // Jefferson: three district judges in the Bessemer division and nine in the Birmingham division.
    expect(familyOffices(JEFFERSON)).toEqual([
      [
        'Jefferson County District Judge, Bessemer Division',
        'trial-judge',
        3,
        6,
        true,
        'tiger:county:01073',
      ],
      [
        'Jefferson County District Judge, Birmingham Division',
        'trial-judge',
        9,
        6,
        true,
        'tiger:county:01073',
      ],
      ['Jefferson County Probate Judge', 'trial-judge', 1, 6, true, 'tiger:county:01073'],
    ]);
    // Madison: five district judges.
    expect(familyOffices(MADISON)).toEqual([
      ['Madison County District Judge', 'trial-judge', 5, 6, true, 'tiger:county:01089'],
      ['Madison County Probate Judge', 'trial-judge', 1, 6, true, 'tiger:county:01089'],
    ]);
    // No placeholder office for a court.
    for (const unit of [STATE, AUTAUGA, BIBB, JEFFERSON, MADISON]) {
      expect(
        officesOf(run, unit).filter(
          (o) => o.placeholder && FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id),
        ),
      ).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // The associate justices' groups: 2030 less six (2024), 2026 and 2028.
    expect(datesOf(STATE, 'Associate Justice of the Supreme Court of Alabama')).toEqual([
      GENERAL_2024,
      ...Y2026,
      ...Y2028,
    ]);
    // The chief justice and the probate judges: 2030 less six (2024); none in 2026 or 2028.
    const cycle2030 = [
      ['2030-05-21', 'primary', 'democratic'],
      ['2030-05-21', 'primary', 'republican'],
      ['2030-06-18', 'primary_runoff', 'democratic'],
      ['2030-06-18', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(datesOf(STATE, 'Chief Justice of the Supreme Court of Alabama')).toEqual([
      GENERAL_2024,
      ...cycle2030,
    ]);
    expect(datesOf(JEFFERSON, 'Jefferson County Probate Judge')).toEqual([
      GENERAL_2024,
      ...cycle2030,
    ]);
    // The courts of appeals: 2026, and 2030 less six (2024).
    expect(datesOf(STATE, 'Judge of the Alabama Court of Civil Appeals')).toEqual([
      GENERAL_2024,
      ...Y2026,
    ]);
    expect(datesOf(STATE, 'Judge of the Alabama Court of Criminal Appeals')).toEqual([
      GENERAL_2024,
      ...Y2026,
    ]);
    // No read source gives the years of the circuit and district judgeships, which differ seat by
    // seat (the chart sends readers to the Administrative Office of Courts): no election.
    expect(datesOf(STATE, 'Circuit Judge, 10th Judicial Circuit')).toEqual([]);
    expect(datesOf(MADISON, 'Madison County District Judge')).toEqual([]);
  });

  it('judges qualify with the party or by petition, and a runoff takes no filing', () => {
    const rows = (jurisdiction: string, title: string, date: string) =>
      electionsOf(run, officeSlug(jurisdiction, title))
        .filter((e) => e.election_date === date)
        .flatMap((e) =>
          tracksOf(run, e.source_key).map((t) => [
            e.kind,
            e.party,
            t.track,
            t.closes_on,
            t.closes_time,
            t.where_to_file,
          ]),
        );
    const justice = 'Associate Justice of the Supreme Court of Alabama';
    // The 2026 calendar: the declaration by 5 PM on Friday, January 23, 2026, with the state party
    // chairman; the petition by 5 PM on the primary, with the Secretary of State.
    expect(rows(STATE, justice, '2026-05-19')).toEqual([
      ['primary', 'democratic', 'party_primary', '2026-01-23', '17:00', 'the state party chairman'],
      ['primary', 'republican', 'party_primary', '2026-01-23', '17:00', 'the state party chairman'],
    ]);
    expect(rows(STATE, justice, '2026-06-16')).toEqual([]);
    expect(rows(STATE, justice, '2026-11-03')).toEqual([
      ['general', null, 'independent', '2026-05-19', '17:00', 'the Secretary of State'],
    ]);
    // A probate judge's petition goes to the judge of probate: by 5 PM on the 2024 primary.
    expect(rows(JEFFERSON, 'Jefferson County Probate Judge', '2024-11-05')).toEqual([
      ['general', null, 'independent', '2024-03-05', '17:00', 'the judge of probate'],
    ]);
  });
});

const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'al');
const CODE = 'https://alison.legislature.state.al.us/code-of-alabama?section=';
const CONSTITUTION =
  'https://alison.legislature.state.al.us/files/pdf/lsa/proposed-constitution/2022-constitution-statewide.pdf';

type PowerRow = [string, number];

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Alabama statute pass, court', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: alRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged template's entries of this family's types. */
  function courtEntries(): readonly OfficeEntry[] {
    return templateOfficeEntries(merged.template.template)
      .map(({ entry }) => entry)
      .filter((e) => FAMILY_OFFICE_TYPES.courts.includes(e.office_type));
  }

  function mergedEntry(key: string): OfficeEntry {
    return only(courtEntries().filter((e) => e.key === key));
  }

  function mergedOffice(unit: string, title: string) {
    return only(officesOf(merged, unit).filter((o) => o.title === title));
  }

  function powersOf(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // Circuit courts: every felony prosecution (12-11-30(2)); district courts: every misdemeanor
  // prosecution (12-12-32(a)); both hear evictions within their jurisdictions (35-9A-461(b)).
  const TRIAL: PowerRow[] = [
    ['bail-and-sentencing', 3],
    ['housing-court', 2],
  ];
  // The judge of probate: the county's chief elections official (17-1-3(b)) and one of the three
  // members of the board that appoints the poll officials (17-8-1(a)).
  const PROBATE: PowerRow[] = [
    ['election-administration', 2],
    ['poll-worker-appointments', 2],
  ];

  const CASES: [unit: string, title: string, key: string, powers: PowerRow[]][] = [
    [STATE, 'Circuit Judge, 19th Judicial Circuit', 'circuit-judge-circuit-19', TRIAL],
    [STATE, 'Circuit Judge, 4th Judicial Circuit', 'circuit-judge-circuit-4', TRIAL],
    [STATE, 'Circuit Judge, 10th Judicial Circuit', 'circuit-judge-circuit-10', TRIAL],
    [AUTAUGA, 'Autauga County District Judge', 'district-judge', TRIAL],
    [MADISON, 'Madison County District Judge', 'district-judge-madison', TRIAL],
    [
      JEFFERSON,
      'Jefferson County District Judge, Bessemer Division',
      'district-judge-jefferson-bessemer',
      TRIAL,
    ],
    [JEFFERSON, 'Jefferson County Probate Judge', 'probate-judge', PROBATE],
  ];

  it('statute powers carry their quotes', () => {
    for (const [unit, title, key, powers] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
      for (const power of written.powers) {
        expect(power.source_url.startsWith(CODE), `${key} ${power.power}`).toBe(true);
      }
    }
    expect(
      powersOf(STATE, 'Circuit Judge, 10th Judicial Circuit')
        .map((r) => [r.power_id, r.quote, r.source_url])
        .sort(byPower),
    ).toEqual([
      [
        'bail-and-sentencing',
        'The circuit court shall have exclusive original jurisdiction of all felony prosecutions and of misdemeanor or ordinance violations which are lesser included offenses within a felony charge or which arise from the same incident as a felony charge',
        `${CODE}12-11-30`,
      ],
      [
        'housing-court',
        'District courts and circuit courts, according to their respective established jurisdictions, shall have jurisdiction over eviction actions',
        `${CODE}35-9A-461`,
      ],
    ]);
    expect(
      powersOf(MADISON, 'Madison County District Judge').find(
        (r) => r.power_id === 'bail-and-sentencing',
      )?.source_url,
    ).toBe(`${CODE}12-12-32`);
    // Every circuit and every district-judge entry of the fragment (the merged run keeps only the
    // circuits of its saved units) carries the same grants, quoted the same.
    const circuits = familyEntries().filter((e) => e.key.startsWith('circuit-judge-circuit-'));
    expect(circuits).toHaveLength(41);
    for (const circuit of circuits) {
      expect(circuit.powers, circuit.key).toEqual(mergedEntry('circuit-judge-circuit-19').powers);
    }
    const districts = familyEntries().filter((e) => e.key.startsWith('district-judge'));
    expect(districts).toHaveLength(7);
    for (const district of districts) {
      expect(district.powers, district.key).toEqual(mergedEntry('district-judge').powers);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The circuit and district judges' lists hold the type's two defaults, now with their quotes.
    expect([...(defaults.get('trial-judge') ?? [])].sort(byPower)).toEqual(TRIAL);
    // The judge of probate's list replaces them: the probate court has no criminal or eviction
    // jurisdiction (Const. 144), so neither default is carried.
    expect(
      powersOf(JEFFERSON, 'Jefferson County Probate Judge')
        .map((r) => [r.power_id, r.relevance])
        .sort(byPower),
    ).toEqual(PROBATE);
    // The appellate courts have no national default for their type, so they carry only the
    // constitutional jurisdiction rows written on their entries (Ala. Const. §§ 140, 141).
    expect(defaults.get('state-appellate-judge')).toBeUndefined();
    for (const key of ['supreme-court-chief-justice', 'supreme-court-associate-justice']) {
      expect(
        mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.citation, p.source_url]),
        key,
      ).toEqual([['bail-and-sentencing', 2, 'Ala. Const. § 140', CONSTITUTION]]);
    }
    expect(
      mergedEntry('court-of-criminal-appeals-judge').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
        p.source_url,
      ]),
    ).toEqual([['bail-and-sentencing', 3, 'Ala. Const. § 141(a)', CONSTITUTION]]);
    expect(
      mergedEntry('court-of-civil-appeals-judge').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
        p.source_url,
      ]),
    ).toEqual([['assessment-appeals', 2, 'Ala. Const. § 141(b)', CONSTITUTION]]);
    expect(
      powersOf(STATE, 'Chief Justice of the Supreme Court of Alabama').map((r) => [
        r.power_id,
        r.relevance,
        r.quote,
        r.source_url,
      ]),
    ).toEqual([
      [
        'bail-and-sentencing',
        2,
        'The supreme court shall be the highest court of the state and shall consist of one chief justice and such number of associate justices as may be prescribed by law. (b) The supreme court shall have original jurisdiction (1) of cases and controversies as provided by this Constitution, (2) to issue such remedial writs or orders as may be necessary to give it general supervision and control of courts of inferior jurisdiction, and (3) to answer questions of state law certified by a court of the United States. (c) The supreme court shall have such appellate jurisdiction as may be provided by law.',
        CONSTITUTION,
      ],
    ]);
    expect(
      powersOf(STATE, 'Judge of the Alabama Court of Criminal Appeals').map((r) => [
        r.power_id,
        r.relevance,
        r.quote,
        r.source_url,
      ]),
    ).toEqual([
      [
        'bail-and-sentencing',
        3,
        'The court of criminal appeals shall consist of such number of judges as may be provided by law and shall exercise appellate jurisdiction under such terms and conditions as shall be provided by law and by rules of the supreme court.',
        CONSTITUTION,
      ],
    ]);
  });

  it('trial courts sit on their county unions', () => {
    // Autauga (01001) lies in the 19th circuit, whose five judges the state's office holds.
    const set = only(
      merged.template.template.county_sets.filter((s) => s.id === 'court-circuit-19'),
    );
    expect(set.counties).toContain('01001');
    const office = mergedOffice(STATE, 'Circuit Judge, 19th Judicial Circuit');
    expect([office.office_type_id, office.seats, office.term_years, office.district_key]).toEqual([
      'trial-judge',
      5,
      6,
      'county_union:AL:court-circuit-19',
    ]);
    // Bibb (01007) lies in the 4th circuit.
    const fourth = only(
      merged.template.template.county_sets.filter((s) => s.id === 'court-circuit-4'),
    );
    expect(fourth.counties).toContain('01007');
    expect(mergedOffice(STATE, 'Circuit Judge, 4th Judicial Circuit').district_key).toBe(
      'county_union:AL:court-circuit-4',
    );
  });

  it('courts of one county are county offices', () => {
    expect(
      [
        mergedOffice(JEFFERSON, 'Jefferson County Probate Judge'),
        mergedOffice(MADISON, 'Madison County District Judge'),
      ].map((o) => [o.office_type_id, o.seats, o.district_key]),
    ).toEqual([
      ['trial-judge', 1, 'tiger:county:01073'],
      ['trial-judge', 5, 'tiger:county:01089'],
    ]);
  });

  it("judges carry the judicial article's qualifications", () => {
    for (const entry of familyEntries()) {
      // Const. 155: no one is elected to a judicial office after reaching seventy.
      const age = entry.eligibility.filter((e) => e.citation === 'Ala. Const. § 155');
      expect(
        age.map((e) => [e.kind, e.value, e.source_url]),
        entry.key,
      ).toEqual([['other', 'under the age of seventy when elected', CONSTITUTION]]);
      // Const. 147: no judge practises law; no judge but a probate judge seeks a nonjudicial
      // elective office or holds another office of public trust.
      expect(
        entry.job_restrictions.map((j) => [j.kind, j.citation]),
        entry.key,
      ).toEqual([
        [
          'outside_employment_ban',
          entry.key === 'probate-judge' ? 'Ala. Const. § 147(a)' : 'Ala. Const. § 147(a), (b)',
        ],
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Probate and district judges start on the first Monday after the second Tuesday in January
    // (Ala. Code 36-3-2: on or after January 14); appellate and circuit judges stay null.
    const firstMonAfterSecondTue = {
      kind: 'on_or_after',
      month: 1,
      from_day: 14,
      weekday: 'mon',
      year_offset: 1,
    };
    const datedKeys = new Set([
      'probate-judge',
      'district-judge',
      'district-judge-two-judges',
      'district-judge-three-judges',
      'district-judge-jefferson-bessemer',
      'district-judge-jefferson-birmingham',
      'district-judge-madison',
      'district-judge-mobile',
    ]);
    expect(familyEntries()).toHaveLength(53);
    for (const entry of familyEntries()) {
      if (datedKeys.has(entry.key)) {
        expect(entry.term_start?.value, entry.key).toEqual(firstMonAfterSecondTue);
        expect(entry.term_start?.citation, entry.key).toBe('Ala. Code 36-3-2');
      } else {
        expect(entry.term_start, entry.key).toBeNull();
      }
    }
  });

  it('no judge stands for retention', () => {
    // Const. 152: all judges are elected; no court holds a retention vote.
    for (const entry of familyEntries()) {
      expect(entry.retention, entry.key).toBeNull();
    }
    const slugs = [STATE, AUTAUGA, BIBB, JEFFERSON, MADISON].flatMap((u) =>
      officesOf(merged, u)
        .filter((o) => FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id))
        .map((o) => o.slug),
    );
    expect(slugs.length).toBeGreaterThan(0);
    for (const slug of slugs) {
      expect(
        electionsOf(merged, slug).filter((e) => e.kind === 'retention'),
        slug,
      ).toEqual([]);
    }
  });
});
