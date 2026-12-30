// Kentucky's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Adair County (21001, population 19,239), Kenton County (21117, 174,862),
// Robertson County (21201, 2,382) and Warren County (21227, 147,936), three counties whose fiscal
// court has magistrates and one whose fiscal court has commissioners, and of the two consolidated
// governments, Louisville/Jefferson County metro government and Lexington-Fayette urban county,
// whose county officers are extension entries of the city type. The counties part is composed
// alone on the federal holiday list. Every expected value is written by hand from the fragment, the
// cited sections and the captures' listing rows; only this family's offices are asserted. The
// Commonwealth's attorneys are statewide entries on the judicial circuits' county unions, so their
// offices sit on the state's own unit.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { kyRules } from '@citizenrun/rules/states/ky';
import {
  KY_COUNTY_PARTISAN,
  KY_COUNTY_QUADRENNIAL,
  kyCountiesPart,
} from '@citizenrun/rules/states/ky/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ky', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ky', 'counties');
/** The municipal family's city type, which the consolidated governments' extension entries name. */
const STUB_KINDS = { stubKinds: { municipality: 'city' } } as const;

const ADAIR_COUNTY = 'census:165733'; // population 19,239
const KENTON_COUNTY = 'census:190349'; // population 174,862: a fiscal court of commissioners
const ROBERTSON_COUNTY = 'census:185607'; // population 2,382
const WARREN_COUNTY = 'census:127567'; // population 147,936
const LOUISVILLE_JEFFERSON = 'census:165866'; // Louisville/Jefferson County metro government
const LEXINGTON_FAYETTE = 'census:165831'; // Lexington-Fayette urban county
const STATE = 'state:KY';
const COUNTIES = [ADAIR_COUNTY, KENTON_COUNTY, ROBERTSON_COUNTY, WARREN_COUNTY];

const federal = (year: number) => ({ state: 'KY', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Kentucky part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const own = new Set(['county', 'municipality']);
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide.filter((o) => o.office_type !== 'district-attorney'),
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => !own.has(t.key)).flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !kyCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !kyCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'KY', holidays: federal, parts: [kyCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let consolidated: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ky-counties-'));
  const templatePath = join(tmp, 'ky.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
  consolidated = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(join(FIXTURE, 'consolidated')),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean];

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function unitOffices(from: PilotRun, key: string): Row[] {
  return officesOf(from, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

/**
 * The offices every county elects, worked by hand from the fragment: the county judge/executive,
 * county clerk, county attorney, sheriff, jailer, coroner and surveyor (Ky. Const. sec. 99), the
 * property valuation administrator (KRS 132.370) and the circuit court clerk (sec. 97); and the
 * fiscal court, one magistrates' placeholder seat or three commissioners by district (KRS 67.040,
 * 67.060).
 */
function expectedOffices(county: string, commissioners: boolean, constables: number): Row[] {
  const rows: Row[] = [
    [`${county} Attorney`, 'district-attorney', 1, false],
    [`${county} Circuit Court Clerk`, 'county-row-other', 1, false],
    [`${county} Clerk`, 'county-clerk', 1, false],
    [`${county} Coroner`, 'county-row-other', 1, false],
    [`${county} Jailer`, 'county-row-other', 1, false],
    [`${county} Judge/Executive`, 'county-executive', 1, false],
    [`${county} Property Valuation Administrator`, 'county-assessor', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Surveyor`, 'county-row-other', 1, false],
  ];
  for (let n = 1; n <= constables; n++) {
    rows.push([`${county} Constable, District ${String(n)}`, 'county-row-other', 1, false]);
  }
  if (commissioners) {
    for (let n = 1; n <= 3; n++) {
      rows.push([`${county} Commissioner, District ${String(n)}`, 'county-commission', 1, false]);
      rows.push([
        `${county} Justice of the Peace, District ${String(n)}`,
        'county-row-other',
        1,
        false,
      ]);
    }
  } else {
    for (let n = 1; n <= constables; n++) {
      rows.push([`${county} Magistrate, District ${String(n)}`, 'county-commission', 1, false]);
    }
  }
  return rows.sort(byTitle);
}

function officeByTitle(from: PilotRun, key: string, title: string) {
  const found = officesOf(from, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(
  from: PilotRun,
  key: string,
  title: string,
): [string, string, string | null][] {
  return electionsOf(from, officeByTitle(from, key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

// KRS 118.025(3), (4): each party's primary on the first Tuesday after the third Monday in May and
// the general election on the first Tuesday after the first Monday in November. The window from
// 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to 2029-01-14) holds 2026
// and 2028; the county officers elected in 2022 serve four years (Ky. Const. sec. 99), so 2026 and
// then 2030; the circuit court clerks and Commonwealth's attorneys elected in 2024 serve six
// (sec. 97), so 2030, after the window.
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-05-19', 'primary', 'democratic'],
  ['2026-05-19', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];

describe('Kentucky counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'KY' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const result = validateTemplateText(whole.text, {
      state: 'KY',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const own = whole.template.government_types.filter(
      (t) => t.key === 'county' || t.key === 'municipality',
    );
    const county = own.filter((t) => t.key === 'county').flatMap((t) => t.offices);
    expect(county.map((o) => o.key)).toEqual([
      'county-judge-executive',
      'county-commissioners',
      'county-justice-of-the-peace',
      'magistrates-3',
      'magistrates-4',
      'magistrates-5',
      'magistrates-6',
      'magistrates-7',
      'magistrates-8',
      'simpson-magistrates',
      'mclean-magistrates',
      'county-clerk',
      'county-attorney',
      'sheriff',
      'jailer',
      'coroner',
      'surveyor',
      'property-valuation-administrator',
      'circuit-court-clerk',
      'constables-3',
      'constables-4',
      'constables-5',
      'constables-6',
      'constables-7',
      'constables-8',
      'daviess-constables',
      'mclean-constables',
      'simpson-constables',
    ]);
    const offices = [
      ...own.flatMap((t) => t.offices),
      ...whole.template.statewide.filter((o) => o.office_type === 'district-attorney'),
    ];
    expect(new Set(offices.map((o) => o.schedule))).toEqual(
      new Set([KY_COUNTY_PARTISAN, KY_COUNTY_QUADRENNIAL]),
    );
    expect(offices.filter((o) => o.schedule === KY_COUNTY_QUADRENNIAL).map((o) => o.key)).toEqual([
      'county-commissioners',
      'county-justice-of-the-peace',
      'magistrates-3',
      'magistrates-4',
      'magistrates-5',
      'magistrates-6',
      'magistrates-7',
      'magistrates-8',
      'simpson-magistrates',
      'mclean-magistrates',
      'constables-3',
      'constables-4',
      'constables-5',
      'constables-6',
      'constables-7',
      'constables-8',
      'daviess-constables',
      'mclean-constables',
      'simpson-constables',
      'jefferson-justice-of-the-peace',
      'fayette-county-commissioners',
      'fayette-justice-of-the-peace',
      'jefferson-constables',
      'fayette-constables',
    ]);
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set([KY_COUNTY_PARTISAN]));
    expect(kyCountiesPart.schedules).toEqual([KY_COUNTY_PARTISAN, KY_COUNTY_QUADRENNIAL]);
    expect(kyCountiesPart.trackSets).toEqual([KY_COUNTY_PARTISAN]);
    expect(whole.template.county_pay).toBe('mixed');
    // Every county's magistrate count is sourced from county entries; no placeholder remains.
    expect(offices.filter((o) => o.placeholder === true).map((o) => o.key)).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(run, ADAIR_COUNTY)).toEqual(expectedOffices('Adair County', false, 7));
    expect(unitOffices(run, KENTON_COUNTY)).toEqual(expectedOffices('Kenton County', true, 3));
    expect(unitOffices(run, ROBERTSON_COUNTY)).toEqual(
      expectedOffices('Robertson County', false, 5),
    );
    expect(unitOffices(run, WARREN_COUNTY)).toEqual(expectedOffices('Warren County', false, 6));
    expect(electionDates(run, ADAIR_COUNTY, 'Adair County Constable, District 1')).toEqual(
      ELECTED_2026,
    );
  });

  it('the consolidated governments carry their county officers', () => {
    // KRS 67C.121(2) and Ky. Const. secs. 99 & 142 keep Jefferson County's and Fayette County's
    // elected constitutional officers (including Judge/Executive, 3 Commissioners, 3 Justices
    // of the Peace, and 3 Constables) under their consolidated governments.
    const officers = (county: string, commissionerLabels: readonly string[]): Row[] =>
      (
        [
          [`${county} Attorney`, 'district-attorney', 1, false],
          [`${county} Circuit Court Clerk`, 'county-row-other', 1, false],
          [`${county} Clerk`, 'county-clerk', 1, false],
          ...commissionerLabels.map((label): Row => [
            `${county} Commissioner, ${label}`,
            'county-commission',
            1,
            false,
          ]),
          [`${county} Constable, District 1`, 'county-row-other', 1, false],
          [`${county} Constable, District 2`, 'county-row-other', 1, false],
          [`${county} Constable, District 3`, 'county-row-other', 1, false],
          [`${county} Coroner`, 'county-row-other', 1, false],
          [`${county} Judge/Executive`, 'county-executive', 1, false],
          [`${county} Justice of the Peace, District 1`, 'county-row-other', 1, false],
          [`${county} Justice of the Peace, District 2`, 'county-row-other', 1, false],
          [`${county} Justice of the Peace, District 3`, 'county-row-other', 1, false],
          [`${county} Property Valuation Administrator`, 'county-assessor', 1, false],
          [`${county} Sheriff`, 'sheriff', 1, false],
          [`${county} Surveyor`, 'county-row-other', 1, false],
        ] as Row[]
      ).sort(byTitle);
    expect(unitOffices(consolidated, LOUISVILLE_JEFFERSON)).toEqual(
      officers('Jefferson County', ['District A', 'District B', 'District C']),
    );
    expect(unitOffices(consolidated, LEXINGTON_FAYETTE)).toEqual(
      officers('Fayette County', ['District 1', 'District 2', 'District 3']),
    );
    expect(electionDates(consolidated, LOUISVILLE_JEFFERSON, 'Jefferson County Sheriff')).toEqual(
      ELECTED_2026,
    );
    expect(
      electionDates(consolidated, LOUISVILLE_JEFFERSON, 'Jefferson County Constable, District 1'),
    ).toEqual(ELECTED_2026);
    // Jefferson County Commissioners are staggered: District A on 2026, Districts B & C on 2028.
    expect(
      electionDates(
        consolidated,
        LOUISVILLE_JEFFERSON,
        'Jefferson County Commissioner, District A',
      ),
    ).toEqual(ELECTED_2026);
    expect(
      electionDates(
        consolidated,
        LOUISVILLE_JEFFERSON,
        'Jefferson County Commissioner, District B',
      ),
    ).toEqual([
      ['2028-05-16', 'primary', 'democratic'],
      ['2028-05-16', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('Pike County expands to six magistrates instead of three commissioners', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const baseUnits = await loadPilotUnits(FIXTURE);
    const pikeUnits = {
      ...baseUnits,
      jurisdictions: baseUnits.jurisdictions.map((u) =>
        u.source_key === ADAIR_COUNTY ? { ...u, name: 'Pike County' } : u,
      ),
    };
    const pikeRun = await runPilotExpansion({
      templatePath: join(tmp, 'ky.yaml'),
      rules: withStubbedIds(whole.template),
      units: pikeUnits,
      today: TODAY,
      now: NOW,
    });
    const fiscal = officesOf(pikeRun, ADAIR_COUNTY)
      .filter((o) => o.office_type_id === 'county-commission')
      .map((o) => [o.title, o.placeholder, o.body_size])
      .sort(byTitle);
    expect(fiscal).toEqual(
      [1, 2, 3, 4, 5, 6].map((n) => [`Pike County Magistrate, District ${String(n)}`, false, 6]),
    );
    expect(
      officesOf(pikeRun, ADAIR_COUNTY).filter((o) => o.title.includes('Commissioner')),
    ).toEqual([]);
  });

  it('magistrates sit on the fiscal court', () => {
    // P5 item 13: the magistrates are the fiscal court's members, office type county-commission.
    // The fragment gives one placeholder seat (P5 item 12): a county has from three to eight
    // magistrates' districts (Ky. Const. sec. 142), and no source read gives each county's number.
    for (const [key, county, count] of [
      [ADAIR_COUNTY, 'Adair County', 7],
      [ROBERTSON_COUNTY, 'Robertson County', 5],
      [WARREN_COUNTY, 'Warren County', 6],
    ] as const) {
      const fiscal = officesOf(run, key).filter((o) => o.office_type_id === 'county-commission');
      expect(
        fiscal.map((o) => [o.title, o.placeholder, o.body_size]),
        county,
      ).toEqual(
        Array.from({ length: count }, (_, i) => [
          `${county} Magistrate, District ${String(i + 1)}`,
          false,
          count,
        ]),
      );
    }
    // Kenton County elects three commissioners instead (KRS 67.060(1)), one for each district.
    const commissioners = officesOf(run, KENTON_COUNTY)
      .filter((o) => o.office_type_id === 'county-commission')
      .map((o) => [o.title, o.placeholder, o.body_size, o.district_key])
      .sort(byTitle);
    expect(commissioners).toEqual(
      [1, 2, 3].map((n) => [
        `Kenton County Commissioner, District ${String(n)}`,
        false,
        3,
        `parent_fallback:${KENTON_COUNTY}:district-${String(n)}`,
      ]),
    );
  });

  it("commonwealth's attorneys sit on their circuit's county union", async () => {
    const sets = (await fragmentTemplateForTest(FRAGMENT, STUB_KINDS)).template.county_sets;
    // KRS 23A.020: fifty-seven circuits; every county of the state in exactly one, Jefferson
    // (21111) and Fayette (21067) each a circuit of its own.
    expect(sets).toHaveLength(57);
    const all = sets.flatMap((set) => set.counties);
    expect(all).toHaveLength(120);
    expect(new Set(all).size).toBe(120);
    expect(sets.find((set) => set.id === 'ca-circuit-8')?.counties).toEqual(['21061', '21227']);
    // The run holds the four circuits of the saved counties: the Eighth (Edmonson and Warren), the
    // Sixteenth (Kenton), the Eighteenth (Harrison, Nicholas, Pendleton and Robertson) and the
    // Twenty-ninth (Adair and Casey).
    expect(run.template.template.county_sets.map((set) => set.id)).toEqual([
      'ca-circuit-8',
      'ca-circuit-16',
      'ca-circuit-18',
      'ca-circuit-29',
    ]);
    expect(
      officesOf(run, STATE)
        .filter((o) => o.office_type_id === 'district-attorney')
        .map((o) => [o.title, o.district_key, o.seats, o.placeholder])
        .sort(byTitle),
    ).toEqual([
      [
        "Commonwealth's Attorney, Eighteenth Judicial Circuit",
        'county_union:KY:ca-circuit-18',
        1,
        false,
      ],
      [
        "Commonwealth's Attorney, Eighth Judicial Circuit",
        'county_union:KY:ca-circuit-8',
        1,
        false,
      ],
      [
        "Commonwealth's Attorney, Sixteenth Judicial Circuit",
        'county_union:KY:ca-circuit-16',
        1,
        false,
      ],
      [
        "Commonwealth's Attorney, Twenty-ninth Judicial Circuit",
        'county_union:KY:ca-circuit-29',
        1,
        false,
      ],
    ]);
    // Elected in 2024 for six years (Ky. Const. sec. 97): next regular election is 2030.
    expect(electionDates(run, STATE, "Commonwealth's Attorney, Eighth Judicial Circuit")).toEqual([
      ['2030-05-21', 'primary', 'democratic'],
      ['2030-05-21', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // The county attorney is the county's own officer, on the county's unit.
    for (const key of COUNTIES) {
      expect(
        officesOf(run, key)
          .filter((o) => o.office_type_id === 'district-attorney')
          .map((o) => o.title),
      ).toHaveLength(1);
    }
  });

  it('elections follow the schedules', () => {
    for (const office of [
      'Judge/Executive',
      'Clerk',
      'Attorney',
      'Sheriff',
      'Jailer',
      'Coroner',
      'Surveyor',
      'Property Valuation Administrator',
    ]) {
      const title = `Warren County ${office}`;
      expect(electionDates(run, WARREN_COUNTY, title), title).toEqual(ELECTED_2026);
    }
    // The fiscal court's seats have no stagger group: their schedule keeps them to the same
    // four-year cycle (Ky. Const. sec. 99), so 2026 and not 2028.
    expect(electionDates(run, ADAIR_COUNTY, 'Adair County Magistrate, District 1')).toEqual(
      ELECTED_2026,
    );
    expect(electionDates(run, KENTON_COUNTY, 'Kenton County Commissioner, District 2')).toEqual(
      ELECTED_2026,
    );
    // The circuit court clerk, elected in 2024 for six years: none in the window.
    expect(electionDates(run, WARREN_COUNTY, 'Warren County Circuit Court Clerk')).toEqual([
      ['2030-05-21', 'primary', 'democratic'],
      ['2030-05-21', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
  });

  it('the party filing period and the independent statement', () => {
    const sheriff = officeByTitle(run, ROBERTSON_COUNTY, 'Robertson County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    // KRS 118.165(1): November 5, 2025 to 4 p.m. Friday January 9, 2026, with the $50 fee of
    // KRS 64.012(1)(v).
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.fee_cents,
      ]),
    ).toEqual([['party_primary', '2025-11-05', '2026-01-09', 5000]]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    // KRS 118.367(1) and 118.365(5): the statement by April 1 and the petition by June 2, 2026.
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.petition_opens,
        t.petition_due,
        t.fee_cents,
      ]),
    ).toEqual([['independent', '2026-04-01', '2025-11-05', '2026-06-02', 5000]]);
  });

  it('county pay gives no amount', () => {
    // KRS 64.5275's schedule turns on each county's population group and the officer's step, which
    // the units do not carry, and the other officers' pay is each county's.
    for (const key of COUNTIES) {
      const offices = officesOf(run, key);
      expect(
        offices.map((o) => o.pay_annual_cents),
        key,
      ).toEqual(offices.map(() => null));
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power is quoted from the Kentucky Revised Statutes as the Legislative Research
// Commission publishes each section; every expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ky');
const KRS = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';

type PowerRow = [string, number];

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Kentucky statute pass, county', () => {
  let merged: PilotRun;
  let mergedConsolidated: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: kyRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    mergedConsolidated = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: kyRules,
      units: await loadPilotUnits(join(FIXTURE, 'consolidated')),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged template's entry of this family with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = [
      ...merged.template.template.government_types
        .filter((t) => t.key === 'county' || t.key === 'municipality')
        .flatMap((t) => t.offices),
      ...merged.template.template.statewide,
    ].find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return found;
  }

  function powersOf(from: PilotRun, unit: string, title: string) {
    const slug = officeByTitle(from, unit, title).slug;
    return from.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The fiscal court's: the county ad valorem levy (KRS 68.090(1)), the county roads
  // (67.080(2)(b)), the incarceration of prisoners (67.080(2)(d)), the pay of every county officer
  // and employee (64.530(1)), and, among the functions of 67.083(3), planning and zoning under
  // chapter 100 and the public health facilities and services.
  const FISCAL_COURT: PowerRow[] = [
    ['property-tax-levy', 2],
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 3],
    ['zoning-land-use', 2],
    ['public-health-programs', 2],
  ];
  // The judge/executive presides over the fiscal court (KRS 67.040) and is the county's chief
  // executive: the levy and the roads from the fiscal court's sections, the proposed budget
  // (68.240(1)) and the county personnel, with the fiscal court's approval (67.710(7)).
  const JUDGE_EXECUTIVE: PowerRow[] = [
    ['property-tax-levy', 2],
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
  ];
  const SHERIFF: PowerRow[] = [
    ['jail-and-patrol', 2],
    ['election-administration', 2],
  ];

  type PowerCase = [
    run: () => PilotRun,
    unit: string,
    title: string,
    key: string,
    powers: PowerRow[],
  ];
  const CASES: PowerCase[] = [
    [
      () => merged,
      KENTON_COUNTY,
      'Kenton County Commissioner, District 1',
      'county-commissioners',
      FISCAL_COURT,
    ],
    [
      () => merged,
      WARREN_COUNTY,
      'Warren County Judge/Executive',
      'county-judge-executive',
      JUDGE_EXECUTIVE,
    ],
    // KRS 70.150(1) and the county board of elections of 117.035(1), (2)(a).
    [() => merged, WARREN_COUNTY, 'Warren County Sheriff', 'sheriff', SHERIFF],
    [
      () => merged,
      WARREN_COUNTY,
      'Warren County Clerk',
      'county-clerk',
      [['election-administration', 2]],
    ],
    // KRS 15.725(2): the District Court's prosecutions.
    [
      () => merged,
      ADAIR_COUNTY,
      'Adair County Attorney',
      'county-attorney',
      [['charging-decisions', 3]],
    ],
    // KRS 71.020: the custody of the jail.
    [() => merged, ROBERTSON_COUNTY, 'Robertson County Jailer', 'jailer', [['jail-and-patrol', 2]]],
    // KRS 132.420: the assessment, under the Department of Revenue's supervision.
    [
      () => merged,
      WARREN_COUNTY,
      'Warren County Property Valuation Administrator',
      'property-valuation-administrator',
      [['property-assessment', 2]],
    ],
    // KRS 15.725(1): the Circuit Court's prosecutions.
    [
      () => merged,
      STATE,
      "Commonwealth's Attorney, Eighth Judicial Circuit",
      'commonwealths-attorney-circuit-8',
      [['charging-decisions', 3]],
    ],
    // The consolidated governments' county officers carry their county counterparts' statutes.
    [
      () => mergedConsolidated,
      LOUISVILLE_JEFFERSON,
      'Jefferson County Sheriff',
      'jefferson-sheriff',
      SHERIFF,
    ],
    [
      () => mergedConsolidated,
      LEXINGTON_FAYETTE,
      'Fayette County Clerk',
      'fayette-county-clerk',
      [['election-administration', 2]],
    ],
    [
      () => mergedConsolidated,
      LOUISVILLE_JEFFERSON,
      'Jefferson County Property Valuation Administrator',
      'jefferson-property-valuation-administrator',
      [['property-assessment', 2]],
    ],
  ];

  it('statute powers carry their quotes', () => {
    for (const [from, unit, title, key, powers] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p): PowerRow => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(from(), unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
        expect(row.source_url?.startsWith(KRS), `${title} ${row.power_id}`).toBe(true);
      }
    }
    expect(
      powersOf(merged, ROBERTSON_COUNTY, 'Robertson County Jailer').map((r) => r.quote),
    ).toEqual([
      'Each jailer shall have the custody, rule and charge of the jail in his county and of all persons in the jail and shall keep the same himself or by his deputy or deputies.',
    ]);
    expect(mergedEntry('jailer').powers[0]?.citation).toBe('KRS 71.020');
    expect(mergedEntry('jailer').powers[0]?.source_url).toBe(`${KRS}24265`);
    // The sheriff and the clerk sit on one county board of elections and cite its one passage.
    expect(mergedEntry('sheriff').powers[1]).toEqual(mergedEntry('county-clerk').powers[0]);
    expect(mergedEntry('county-clerk').powers[0]?.citation).toBe('KRS 117.035(1), (2)(a)');
    // The magistrates and the commissioners are one fiscal court and carry one list.
    expect(mergedEntry('magistrates-7').powers).toEqual(mergedEntry('county-commissioners').powers);
    // Each consolidated government's officer carries the same statute as the county's own.
    for (const [county, own] of [
      ['county-clerk', ['jefferson-county-clerk', 'fayette-county-clerk']],
      ['county-attorney', ['jefferson-county-attorney', 'fayette-county-attorney']],
      ['sheriff', ['jefferson-sheriff', 'fayette-sheriff']],
      [
        'property-valuation-administrator',
        ['jefferson-property-valuation-administrator', 'fayette-property-valuation-administrator'],
      ],
    ] as const) {
      for (const key of own) {
        expect(mergedEntry(key).powers, key).toEqual(mergedEntry(county).powers);
      }
    }
    // Every Commonwealth's attorney of the fragment (the merged run keeps only the circuits of its
    // saved counties) carries the same grant, quoted the same.
    const attorneys = merged.template.template.statewide.filter((o) =>
      o.key.startsWith('commonwealths-attorney-circuit-'),
    );
    expect(attorneys.map((o) => o.key)).toEqual([
      'commonwealths-attorney-circuit-8',
      'commonwealths-attorney-circuit-16',
      'commonwealths-attorney-circuit-18',
      'commonwealths-attorney-circuit-29',
    ]);
    for (const attorney of attorneys) {
      expect(attorney.powers, attorney.key).toEqual(
        mergedEntry('commonwealths-attorney-circuit-8').powers,
      );
    }
    // Magistrates now expand their statutory fiscal-court power rows.
    expect(
      powersOf(merged, ADAIR_COUNTY, 'Adair County Magistrate, District 1').length,
    ).toBeGreaterThan(0);
  });

  it('every Commonwealth attorney of the fragment carries the same grant', async () => {
    const attorneys = (await fragmentTemplateForTest(FRAGMENT, STUB_KINDS)).template.statewide;
    expect(attorneys).toHaveLength(57);
    for (const attorney of attorneys) {
      expect(attorney.office_type, attorney.key).toBe('district-attorney');
      expect(attorney.powers, attorney.key).toEqual(
        mergedEntry('commonwealths-attorney-circuit-8').powers,
      );
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The fiscal court's list replaces its type's nine defaults. Not carried: building codes (the
    // department's mandatory Uniform State Building Code, KRS 198B.050(1)), abatements and local
    // wage standards (no section read grants them).
    const commission = powersOf(merged, KENTON_COUNTY, 'Kenton County Commissioner, District 1');
    const commissionDefaults = defaults.get('county-commission');
    for (const dropped of [
      'building-energy-codes',
      'tax-abatements',
      'local-wage-labor-standards',
    ]) {
      expect(commissionDefaults?.has(dropped), dropped).toBe(true);
      expect(
        commission.map((r) => r.power_id),
        dropped,
      ).not.toContain(dropped);
    }
    // Carried at the statute's relevance, not the default's.
    const relevance = (rows: typeof commission, id: string) =>
      rows.find((r) => r.power_id === id)?.relevance;
    expect(commissionDefaults?.get('zoning-land-use')).toBe(3);
    expect(relevance(commission, 'zoning-land-use')).toBe(2);
    expect(commissionDefaults?.get('public-employee-bargaining')).toBe(2);
    expect(relevance(commission, 'public-employee-bargaining')).toBe(3);
    const pva = powersOf(merged, WARREN_COUNTY, 'Warren County Property Valuation Administrator');
    expect(defaults.get('county-assessor')?.get('property-assessment')).toBe(3);
    expect(relevance(pva, 'property-assessment')).toBe(2);
    const sheriff = powersOf(merged, WARREN_COUNTY, 'Warren County Sheriff');
    expect(defaults.get('sheriff')?.get('jail-and-patrol')).toBe(3);
    expect(relevance(sheriff, 'jail-and-patrol')).toBe(2);
    // The clerk's statewide-rules default (the State Board's) is not carried.
    const clerk = powersOf(merged, WARREN_COUNTY, 'Warren County Clerk');
    expect(defaults.get('county-clerk')?.has('election-rules-enforcement')).toBe(true);
    expect(clerk.map((r) => r.power_id)).toEqual(['election-administration']);
    // The coroner, the surveyor and the circuit court clerk: no national default and no power of
    // the list in their sections, so no row.
    expect(defaults.get('county-row-other')).toBeUndefined();
    for (const [key, office] of [
      ['coroner', 'Coroner'],
      ['surveyor', 'Surveyor'],
      ['circuit-court-clerk', 'Circuit Court Clerk'],
    ] as const) {
      expect(mergedEntry(key).powers, key).toEqual([]);
      expect(powersOf(merged, ADAIR_COUNTY, `Adair County ${office}`), office).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // KRS 132.370(2): the property valuation administrator takes office on the first Monday in
    // December after the election, the year of the election.
    expect(mergedEntry('property-valuation-administrator').term_start).toEqual({
      value: { month: 12, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 0 },
      source_url: `${KRS}28264`,
      quote:
        'Property valuation administrators shall be elected in the year in which county elections are held and shall enter upon the discharge of the duties of their office on the first Monday in December after their election and continue in office for a period of four (4) years',
      citation: 'KRS 132.370(2)',
    });
    // Ky. Const. sec. 99: the county officers on the first Monday in January after the election;
    // sec. 97: the circuit court clerk and the Commonwealth's attorneys the same.
    const january = { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 };
    for (const key of [
      'county-judge-executive',
      'magistrates-7',
      'county-clerk',
      'county-attorney',
      'sheriff',
      'jailer',
      'coroner',
      'surveyor',
      'jefferson-sheriff',
    ]) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(january);
      expect(mergedEntry(key).term_start?.citation, key).toBe('Ky. Const. sec. 99');
    }
    for (const key of ['circuit-court-clerk', 'commonwealths-attorney-circuit-8']) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(january);
      expect(mergedEntry(key).term_start?.citation, key).toBe('Ky. Const. sec. 97');
    }
    // KRS 67.060(5): the commissioners the same, by their own section.
    expect(mergedEntry('county-commissioners').term_start?.citation).toBe('KRS 67.060(5)');
    expect(mergedEntry('county-commissioners').term_start?.value).toEqual(january);
  });
});
