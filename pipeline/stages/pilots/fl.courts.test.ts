// Florida's courts fragment, alone (D-950): checked as a fragment and expanded over the captured rows
// of Leon County (12073) and Liberty County (12077), both of the Second Judicial Circuit and the
// First Appellate District, Miami-Dade County (12086, the Eleventh Circuit and the Third District),
// and Duval County's district (12031, the Fourth Circuit and the Fifth District), which the state's
// own row holds, with the courts part composed alone on the federal holiday list. Every expected
// value is written by hand from the fragment, the cited sections and the Division of Elections'
// calendars; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  FL_COURT_CIRCUIT,
  FL_COURT_COUNTY,
  FL_COURT_RETENTION,
  FL_COURT_TRIAL,
  flCourtsPart,
} from '@citizenrun/rules/states/fl/courts';
import { flRules } from '@citizenrun/rules/states/fl';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'courts.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'fl', 'courts');

const STATE = 'state:FL';
const LEON_COUNTY = 'census:189803';
const LIBERTY_COUNTY = 'census:161557';
const MIAMI_DADE_COUNTY = 'census:207649';
const STATUTES = 'https://www.flsenate.gov/Laws/Statutes/2026/';

/** s. 26.031: the circuit judges of each circuit. */
const CIRCUIT_JUDGES = [
  26, 17, 7, 37, 34, 45, 29, 14, 48, 30, 83, 24, 45, 14, 37, 4, 58, 26, 20, 32,
] as const;
/** s. 35.06: the judges of each district court of appeal. */
const DCA_JUDGES = [13, 15, 10, 12, 12, 11] as const;

const federal = (year: number) => ({ state: 'FL', year, holidays: federalHolidays(year) });

/** The part alone, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'FL',
  holidays: federal,
  parts: [flCourtsPart],
});

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template, which the courts
 * part does not export: a stand-in part gives them no contest and no track, so the merged fragment
 * validates while every id of this fragment must be one the courts part exports.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const { legislature, federal: congress } = fragment.template;
  const entries = [
    ...legislature,
    congress.us_house,
    congress.us_senate,
    ...templateOfficeEntries(fragment.template).map(({ entry }) => entry),
  ];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      PART_RULES.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      PART_RULES.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

const COURT_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES.courts);

let fragmentText: string;
let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'FL',
    holidays: federal,
    parts: [flCourtsPart, stubPart(fragment)],
  });
  tmp = await mkdtemp(join(tmpdir(), 'fl-courts-'));
  const templatePath = join(tmp, 'fl.yaml');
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
  await rm(tmp, { recursive: true, force: true });
});

function courtOffices(key: string) {
  return officesOf(run, key).filter((o) => COURT_TYPES.has(o.office_type_id));
}

function courtOffice(key: string, title: string) {
  const found = courtOffices(key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, courtOffice(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

const JUSTICE = 'Justice of the Supreme Court of Florida';
const dca = (ordinal: string) => `Judge of the District Court of Appeal, ${ordinal} District`;
const circuit = (n: number) => `Circuit Judge, Judicial Circuit ${String(n)}`;
const county = (name: string) => `County Court Judge, ${name} County`;

// s. 100.061 and s. 100.031: the primary of 18 August 2026 and the general of 3 November 2026;
// those of 22 August and 7 November 2028. The window from 400 days before 14 December 2026 to
// 1,095 days after it holds 2026 and 2028.
const TRIAL: [string, string, string | null][] = [
  ['2026-08-18', 'primary', null],
  ['2026-11-03', 'general', null],
  ['2028-08-22', 'primary', null],
  ['2028-11-07', 'general', null],
];
const RETENTION: [string, string, string | null][] = [
  ['2026-11-03', 'retention', null],
  ['2028-11-07', 'retention', null],
];

describe('Florida courts fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'courts', { officeTypeIds }, { state: 'FL' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(fragment.text, {
      state: 'FL',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((e) => COURT_TYPES.has(e.office_type));
    // The Supreme Court, six district courts, 20 circuits, Duval County and 66 other counties.
    expect(entries).toHaveLength(94);
    expect([...new Set(entries.map((e) => e.schedule))].sort()).toEqual(
      [...flCourtsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((e) => e.track_set))].sort()).toEqual(
      [...flCourtsPart.trackSets].sort(),
    );
    expect(flCourtsPart.schedules).toEqual([FL_COURT_RETENTION, FL_COURT_TRIAL]);
    expect(flCourtsPart.trackSets).toEqual([FL_COURT_RETENTION, FL_COURT_CIRCUIT, FL_COURT_COUNTY]);
    expect(fragment.stubbed).not.toContain('statewide');
    // Every judicial office is nonpartisan (s. 105.011(2)); only the appellate courts have a
    // retention threshold, a majority (Art. V, s. 10(a)).
    expect(entries.map((e) => e.partisan?.value)).toEqual(entries.map(() => false));
    for (const e of entries) {
      const retained = e.schedule === FL_COURT_RETENTION;
      expect(e.office_type, e.key).toBe(retained ? 'state-appellate-judge' : 'trial-judge');
      expect(e.retention === null, e.key).toBe(!retained);
      if (e.retention !== null) {
        expect([e.retention.threshold_pct.value, e.retention.comparison]).toEqual([
          50,
          'more_than',
        ]);
      }
      expect(e.term_years?.value, e.key).toBe(6);
    }
  });

  it('the courts sit on their county unions', () => {
    const sets = new Map(fragment.template.county_sets.map((s) => [s.id, s.counties]));
    // s. 26.021: the 20 circuits partition the 67 counties.
    const circuits = Array.from({ length: 20 }, (_, i) =>
      sets.get(`court-circuit-${String(i + 1)}`),
    );
    expect(circuits.map((c) => c?.length)).toEqual([
      4, 6, 7, 3, 5, 2, 4, 6, 2, 3, 1, 3, 1, 6, 1, 1, 1, 2, 4, 5,
    ]);
    const members = circuits.flatMap((c) => c ?? []);
    expect(new Set(members).size).toBe(67);
    expect(sets.get('court-circuit-2')).toEqual([
      '12037',
      '12039',
      '12065',
      '12073',
      '12077',
      '12129',
    ]);
    expect(sets.get('court-circuit-11')).toEqual(['12086']);
    // ss. 35.02 to 35.044: the six appellate districts, each a union of whole circuits (the First:
    // circuits 1, 2, 3, 8 and 14, 4 + 6 + 7 + 6 + 6 counties).
    const districts = Array.from({ length: 6 }, (_, i) => sets.get(`court-dca-${String(i + 1)}`));
    expect(districts.map((d) => d?.length)).toEqual([29, 6, 2, 6, 14, 10]);
    expect(new Set(districts.flatMap((d) => d ?? [])).size).toBe(67);
    expect(sets.get('court-county-duval')).toEqual(['12031']);
    // Each court's seats from s. 26.031 and s. 35.06.
    const statewide = new Map(fragment.template.statewide.map((e) => [e.key, e]));
    CIRCUIT_JUDGES.forEach((count, i) => {
      const entry = statewide.get(`circuit-judge-circuit-${String(i + 1)}`);
      expect(entry?.seats.count?.value).toBe(count);
      expect(entry?.district?.county_union).toBe(`court-circuit-${String(i + 1)}`);
    });
    DCA_JUDGES.forEach((count, i) => {
      const entry = statewide.get(`district-court-of-appeal-judge-district-${String(i + 1)}`);
      expect(entry?.seats.count?.value).toBe(count);
      expect(entry?.district?.county_union).toBe(`court-dca-${String(i + 1)}`);
    });
    expect(statewide.get('supreme-court-justice')?.seats.count?.value).toBe(7);
  });

  it('each saved unit expands to its offices', () => {
    // The capture narrows the template to the Second, Fourth and Eleventh circuits, the First, Third
    // and Fifth districts and Duval County's union: eight offices on the state's row.
    const state = courtOffices(STATE).map((o) => [
      o.title,
      o.office_type_id,
      o.seats,
      o.term_years,
      o.partisan,
      o.placeholder,
      o.district_key,
    ]);
    expect(state).toEqual(
      expect.arrayContaining([
        [JUSTICE, 'state-appellate-judge', 7, 6, false, false, 'tiger:state:12'],
        [dca('First'), 'state-appellate-judge', 13, 6, false, false, 'county_union:FL:court-dca-1'],
        [dca('Third'), 'state-appellate-judge', 10, 6, false, false, 'county_union:FL:court-dca-3'],
        [dca('Fifth'), 'state-appellate-judge', 12, 6, false, false, 'county_union:FL:court-dca-5'],
        [circuit(2), 'trial-judge', 17, 6, false, false, 'county_union:FL:court-circuit-2'],
        [circuit(4), 'trial-judge', 37, 6, false, false, 'county_union:FL:court-circuit-4'],
        [circuit(11), 'trial-judge', 83, 6, false, false, 'county_union:FL:court-circuit-11'],
        [county('Duval'), 'trial-judge', 17, 6, false, false, 'county_union:FL:court-county-duval'],
      ]),
    );
    expect(state).toHaveLength(8);
    // s. 34.022: each county's own court, on the county.
    const onCounty = (key: string) =>
      courtOffices(key).map((o) => [o.title, o.office_type_id, o.seats, o.placeholder]);
    expect(onCounty(LEON_COUNTY)).toEqual([[county('Leon'), 'trial-judge', 5, false]]);
    expect(onCounty(LIBERTY_COUNTY)).toEqual([[county('Liberty'), 'trial-judge', 1, false]]);
    expect(onCounty(MIAMI_DADE_COUNTY)).toEqual([[county('Miami-Dade'), 'trial-judge', 47, false]]);
    expect(courtOffice(LEON_COUNTY, county('Leon')).district_key).toBe('tiger:county:12073');
    // The annual rate is per judge, even where one office covers multiple seats.
    for (const [key, title, cents] of [
      [STATE, JUSTICE, 26_413_600],
      [STATE, dca('First'), 22_331_800],
      [STATE, dca('Third'), 22_331_800],
      [STATE, dca('Fifth'), 22_331_800],
      [STATE, circuit(2), 20_083_600],
      [STATE, circuit(4), 20_083_600],
      [STATE, circuit(11), 20_083_600],
      [STATE, county('Duval'), 18_975_500],
      [LEON_COUNTY, county('Leon'), 18_975_500],
      [LIBERTY_COUNTY, county('Liberty'), 18_975_500],
      [MIAMI_DADE_COUNTY, county('Miami-Dade'), 18_975_500],
    ] as const) {
      const judge = courtOffice(key, title);
      expect(
        run.expand.officeRefs.find((ref) => ref.slug === judge.slug)?.pay_annual_cents,
      ).toBeNull();
      expect(judge, title).toMatchObject({
        pay_kind: 'salary',
        pay_period: 'year',
        pay_amount_cents: cents,
        pay_annual_cents: cents,
        field_meta: {
          pay_annual_cents: {
            source_url: 'https://www.flsenate.gov/Session/Bill/2026E/5001E/BillText/er/HTML',
          },
        },
      });
    }
  });

  it('circuit judges sit on their circuits', () => {
    expect(courtOffice(STATE, circuit(2)).district_key).toBe('county_union:FL:court-circuit-2');
    expect(
      courtOffices(STATE).filter((o) =>
        o.district_key.startsWith('county_union:FL:court-circuit-'),
      ),
    ).toHaveLength(3);
  });

  it('elections follow the schedules', () => {
    // A court of three or more judges is elected in part at every even-year election (D-993 item
    // 1), with its seats up not known: retention for the appellate courts, the nonpartisan primary
    // and the general for the trial courts.
    expect(electionDates(STATE, JUSTICE)).toEqual(RETENTION);
    expect(electionDates(STATE, dca('Third'))).toEqual(RETENTION);
    expect(electionDates(STATE, circuit(2))).toEqual(TRIAL);
    expect(electionDates(STATE, county('Duval'))).toEqual(TRIAL);
    expect(electionDates(LEON_COUNTY, county('Leon'))).toEqual(TRIAL);
    expect(electionDates(MIAMI_DADE_COUNTY, county('Miami-Dade'))).toEqual(TRIAL);
    expect(courtOffice(STATE, circuit(2)).seats_up_next).toBeNull();
    // Liberty County's one judge has a six-year term and no year a source anchors (D-923).
    expect(electionDates(LIBERTY_COUNTY, county('Liberty'))).toEqual([]);
  });

  it('the trial courts qualify in the judicial period, and a retention question takes no filing', () => {
    const tracks = (key: string, title: string) =>
      electionsOf(run, courtOffice(key, title).slug).flatMap((e) =>
        tracksOf(run, e.source_key).map((t) => [
          e.election_date,
          t.track,
          t.opens_on,
          t.closes_on,
          t.closes_time,
          t.petition_due,
          t.where_to_file,
        ]),
      );
    // s. 105.031(1): noon of the 120th day to noon of the 116th day before the primary; the
    // petition before noon of the 28th day before qualifying opens (s. 105.035(4)). The write-in
    // candidate qualifies in the same period, for the general election ballot (s. 105.041(4)).
    const division = 'The Division of Elections of the Department of State';
    expect(tracks(STATE, circuit(2))).toEqual([
      ['2026-08-18', 'nonpartisan', '2026-04-20', '2026-04-24', '12:00', '2026-03-23', division],
      ['2026-11-03', 'write_in', '2026-04-20', '2026-04-24', '12:00', null, division],
      ['2028-08-22', 'nonpartisan', '2028-04-24', '2028-04-28', '12:00', '2028-03-27', division],
      ['2028-11-07', 'write_in', '2028-04-24', '2028-04-28', '12:00', null, division],
    ]);
    const supervisor = "The county's supervisor of elections";
    expect(tracks(LEON_COUNTY, county('Leon')).slice(0, 2)).toEqual([
      ['2026-08-18', 'nonpartisan', '2026-04-20', '2026-04-24', '12:00', '2026-03-23', supervisor],
      ['2026-11-03', 'write_in', '2026-04-20', '2026-04-24', '12:00', null, supervisor],
    ]);
    expect(tracks(STATE, JUSTICE)).toEqual([]);
    expect(tracks(STATE, dca('First'))).toEqual([]);
  });

  it('resign-to-run is a cited restriction', () => {
    // s. 99.012(3)(a) covers an officer who qualifies for a circuit or county court; a justice or
    // appellate judge stands only for retention in the office held.
    const trial = [
      courtOffice(STATE, circuit(2)),
      courtOffice(STATE, county('Duval')),
      courtOffice(LEON_COUNTY, county('Leon')),
    ];
    for (const office of trial) {
      expect(
        (office.eligibility ?? [])
          .filter((r) => r.kind === 'resign_to_run')
          .map((r) => r.source_url),
        office.title,
      ).toEqual([`${STATUTES}99.012`]);
    }
    expect(
      (courtOffice(STATE, JUSTICE).eligibility ?? []).filter((r) => r.kind === 'resign_to_run'),
    ).toEqual([]);
    for (const office of [...trial, courtOffice(STATE, JUSTICE)]) {
      expect(
        (office.eligibility ?? []).filter((r) => r.kind === 'outside_employment_ban').length,
        office.title,
      ).toBe(1);
    }
  });
});

// The statute pass of the courts family, on the merged template (every fragment of
// data/templates/fl) with the state's composed rules, over the same saved units. Every power is
// quoted from the Constitution or the Florida Statutes as the Senate publishes them; every expected
// value is written by hand from those sections.
describe('Florida statute pass, court', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'fl');
  const CONSTITUTION = 'https://www.flsenate.gov/Laws/Constitution';

  type PowerRow = [power: string, relevance: number];

  const byPower = (a: readonly unknown[], b: readonly unknown[]): number =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  // Art. V, s. 3(b)(1): appeals of death sentences; s. 350.128(1): review of the Public Service
  // Commission's electric, gas and telephone rate orders. Both shared with the body that decides.
  const SUPREME_COURT: PowerRow[] = [
    ['bail-and-sentencing', 2],
    ['utility-rates', 2],
  ];
  // s. 26.012(2)(d): felonies; s. 34.011(2): possession cases above the county court's limit;
  // s. 194.171(1): property-tax cases, which a value adjustment board also hears.
  const CIRCUIT_COURT: PowerRow[] = [
    ['bail-and-sentencing', 3],
    ['housing-court', 2],
    ['assessment-appeals', 2],
  ];
  // s. 34.01(1)(a): misdemeanors; s. 34.011(2): exclusive jurisdiction of possession cases.
  const COUNTY_COURT: PowerRow[] = [
    ['bail-and-sentencing', 3],
    ['housing-court', 3],
  ];

  let template: StateTemplate;
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(await readTemplateFile(FOLDER), {
      state: 'FL',
      officeTypeIds,
      powerIds,
      rules: flRules,
      isFixture: false,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.map((e) => `${e.path} ${e.message}`).join('; '));
    }
    template = validated.template;
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: flRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's entries of this family's types (the run keeps only its units' courts). */
  function familyEntries(): readonly OfficeEntry[] {
    return templateOfficeEntries(template)
      .map(({ entry }) => entry)
      .filter((e) => COURT_TYPES.has(e.office_type));
  }

  function mergedEntry(key: string): OfficeEntry {
    const found = familyEntries().filter((e) => e.key === key);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one court entry ${key}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powersOf(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  it('statute powers carry their quotes', () => {
    const cases: [unit: string, title: string, key: string, powers: PowerRow[]][] = [
      [STATE, JUSTICE, 'supreme-court-justice', SUPREME_COURT],
      [STATE, circuit(2), 'circuit-judge-circuit-2', CIRCUIT_COURT],
      [STATE, circuit(11), 'circuit-judge-circuit-11', CIRCUIT_COURT],
      [STATE, county('Duval'), 'county-court-judge-duval', COUNTY_COURT],
      [LEON_COUNTY, county('Leon'), 'county-court-judge-leon', COUNTY_COURT],
      [LIBERTY_COUNTY, county('Liberty'), 'county-court-judge-liberty', COUNTY_COURT],
    ];
    for (const [unit, title, key, powers] of cases) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      expect(
        powersOf(unit, title)
          .map((r) => [r.power_id, r.relevance, r.quote, r.source_url])
          .sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
    }
    expect(
      powersOf(STATE, JUSTICE)
        .map((r) => [r.power_id, r.source_url, r.quote])
        .sort(byPower),
    ).toEqual([
      [
        'bail-and-sentencing',
        CONSTITUTION,
        'Shall hear appeals from final judgments of trial courts imposing the death penalty',
      ],
      [
        'utility-rates',
        `${STATUTES}350.128`,
        'the Supreme Court shall, upon petition, review any action of the commission relating to rates or service of utilities providing electric, gas, or telephone service.',
      ],
    ]);
    expect(
      powersOf(MIAMI_DADE_COUNTY, county('Miami-Dade'))
        .map((r) => [r.power_id, r.relevance, r.source_url, r.quote])
        .sort(byPower),
    ).toEqual([
      [
        'bail-and-sentencing',
        3,
        `${STATUTES}34.01`,
        '(1) County courts shall have original jurisdiction: (a) In all misdemeanor cases not cognizable by the circuit courts.',
      ],
      [
        'housing-court',
        3,
        `${STATUTES}34.011`,
        '(2) The county court shall have exclusive jurisdiction of proceedings relating to the right of possession of real property and to the forcible or unlawful detention of lands and tenements',
      ],
    ]);
    expect(
      powersOf(STATE, circuit(4))
        .map((r) => [r.power_id, r.source_url, r.quote])
        .sort(byPower),
    ).toEqual([
      [
        'assessment-appeals',
        `${STATUTES}194.171`,
        '(1) The circuit courts have original jurisdiction at law of all matters relating to property taxation.',
      ],
      [
        'bail-and-sentencing',
        `${STATUTES}26.012`,
        expect.stringContaining(
          '(d) Of all felonies and of all misdemeanors arising out of the same circumstances as a felony which is also charged;',
        ),
      ],
      [
        'housing-court',
        `${STATUTES}34.011`,
        'except that the circuit court also has jurisdiction if the amount in controversy exceeds the jurisdictional limits of the county court or the circuit court otherwise has jurisdiction as provided in s. 26.012',
      ],
    ]);
    // Every court of a kind carries the same grants, quoted the same.
    const groups: [match: (e: OfficeEntry) => boolean, count: number, first: string][] = [
      [
        (e) => e.key.startsWith('district-court-of-appeal-'),
        6,
        'district-court-of-appeal-judge-district-1',
      ],
      [(e) => e.key.startsWith('circuit-judge-circuit-'), 20, 'circuit-judge-circuit-1'],
      [(e) => e.key.startsWith('county-court-judge-'), 67, 'county-court-judge-duval'],
    ];
    for (const [match, count, first] of groups) {
      const entries = familyEntries().filter(match);
      expect(entries, first).toHaveLength(count);
      for (const entry of entries) {
        expect(entry.powers, entry.key).toEqual(mergedEntry(first).powers);
      }
    }
    // The Supreme Court, 6 district courts of appeal, 20 circuits and 67 county courts.
    expect(familyEntries().filter((e) => e.powers.length > 0)).toHaveLength(94);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // A trial judge's two defaults are both quoted; the county court's housing jurisdiction is
    // exclusive (s. 34.011(2)), so it rises to 3, and the circuit court's stays 2.
    expect([...(defaults.get('trial-judge') ?? [])].sort(byPower)).toEqual([
      ['bail-and-sentencing', 3],
      ['housing-court', 2],
    ]);
    // The district courts of appeal hear appeals of right from the trial courts (Art. V, s.
    // 4(b)(1)), grounded at relevance 2; the type has no national default.
    expect(defaults.get('state-appellate-judge')).toBeUndefined();
    const dcaPower = {
      power: 'bail-and-sentencing',
      relevance: 2,
      source_url: `${CONSTITUTION}#A5S04`,
      quote:
        'District courts of appeal shall have jurisdiction to hear appeals, that may be taken as a matter of right, from final judgments or orders of trial courts, including those entered on review of administrative action, not directly appealable to the supreme court or a circuit court.',
      citation: 'Art. V, s. 4(b)(1), Fla. Const.',
    };
    const appeal = familyEntries().filter((e) => e.key.startsWith('district-court-of-appeal-'));
    expect(appeal).toHaveLength(6);
    for (const entry of appeal) {
      expect(entry.powers, entry.key).toEqual([dcaPower]);
    }
    for (const ordinal of ['First', 'Third', 'Fifth']) {
      expect(
        powersOf(STATE, dca(ordinal)).map((r) => [r.power_id, r.relevance, r.source_url, r.quote]),
        ordinal,
      ).toEqual([[dcaPower.power, dcaPower.relevance, dcaPower.source_url, dcaPower.quote]]);
    }
  });

  it('trial courts sit on their county unions', () => {
    // Leon County (12073) lies in the Second Circuit (s. 26.021(2)); Miami-Dade County (12086) is
    // the Eleventh alone (s. 26.021(11)).
    const sets = template.county_sets;
    expect(sets.find((s) => s.id === 'court-circuit-2')?.counties).toContain('12073');
    expect(sets.find((s) => s.id === 'court-circuit-11')?.counties).toEqual(['12086']);
    const view = (title: string) => {
      const o = mergedOffice(STATE, title);
      return [o.office_type_id, o.seats, o.term_years, o.partisan, o.district_key];
    };
    expect(view(circuit(2))).toEqual([
      'trial-judge',
      17,
      6,
      false,
      'county_union:FL:court-circuit-2',
    ]);
    expect(view(circuit(11))).toEqual([
      'trial-judge',
      83,
      6,
      false,
      'county_union:FL:court-circuit-11',
    ]);
    expect(
      merged.expand.districts
        .filter((d) => d.source_key === 'county_union:FL:court-circuit-2')
        .map((d) => d.geometry_quality),
    ).toEqual(['exact']);
  });

  it('courts of one county are county offices', () => {
    // Art. V, s. 6(a): a county court in each county; s. 34.022 gives each its judges.
    const view = (unit: string, title: string) => {
      const o = mergedOffice(unit, title);
      return [o.office_type_id, o.seats, o.term_years, o.district_key];
    };
    expect(view(LEON_COUNTY, county('Leon'))).toEqual(['trial-judge', 5, 6, 'tiger:county:12073']);
    expect(view(LIBERTY_COUNTY, county('Liberty'))).toEqual([
      'trial-judge',
      1,
      6,
      'tiger:county:12077',
    ]);
    expect(view(MIAMI_DADE_COUNTY, county('Miami-Dade'))).toEqual([
      'trial-judge',
      47,
      6,
      'tiger:county:12086',
    ]);
  });

  it('terms start as the law says', () => {
    // Art. V, s. 10(a): a retained judge's term "shall commence on the first Tuesday after the
    // first Monday in January following the general election", and s. 100.041(1) begins the terms
    // of state offices on the same day. The nearest rule the schema allows, the first Tuesday of
    // January, gives that day after the 2026 election (5 January 2027) but not after the 2046
    // election (1 January 2047 is a Tuesday; the term begins on the 8th). So no court entry has one.
    const firstTuesday = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'tue' as const },
      year_offset: 1,
    };
    expect(termStartDate(firstTuesday, 2026)).toBe('2027-01-05');
    expect(termStartDate(firstTuesday, 2046)).toBe('2047-01-01');
    expect(familyEntries()).toHaveLength(94);
    for (const entry of familyEntries()) {
      expect(entry.term_start, entry.key).toBeNull();
    }
  });
});
