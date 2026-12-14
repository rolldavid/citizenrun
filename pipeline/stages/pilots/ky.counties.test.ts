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
import {
  KY_COUNTY_PARTISAN,
  KY_COUNTY_QUADRENNIAL,
  kyCountiesPart,
} from '@citizenrun/rules/states/ky/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
function expectedOffices(county: string, commissioners: boolean): Row[] {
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
  if (commissioners) {
    for (let n = 1; n <= 3; n++) {
      rows.push([`${county} Commissioner, District ${String(n)}`, 'county-commission', 1, false]);
    }
  } else {
    rows.push([`${county} Magistrate`, 'county-commission', 1, true]);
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
      'magistrates',
      'county-clerk',
      'county-attorney',
      'sheriff',
      'jailer',
      'coroner',
      'surveyor',
      'property-valuation-administrator',
      'circuit-court-clerk',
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
      'magistrates',
    ]);
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set([KY_COUNTY_PARTISAN]));
    expect(kyCountiesPart.schedules).toEqual([KY_COUNTY_PARTISAN, KY_COUNTY_QUADRENNIAL]);
    expect(kyCountiesPart.trackSets).toEqual([KY_COUNTY_PARTISAN]);
    expect(whole.template.county_pay).toBe('mixed');
    // One placeholder entry, the magistrates'. None for the constables: they share
    // county-row-other with the jailer, coroner, surveyor and circuit court clerk, so PIPE-expand
    // step 2 would give no county a placeholder office for them.
    expect(offices.filter((o) => o.placeholder === true).map((o) => o.key)).toEqual([
      'magistrates',
    ]);
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(run, ADAIR_COUNTY)).toEqual(expectedOffices('Adair County', false));
    expect(unitOffices(run, KENTON_COUNTY)).toEqual(expectedOffices('Kenton County', true));
    expect(unitOffices(run, ROBERTSON_COUNTY)).toEqual(expectedOffices('Robertson County', false));
    expect(unitOffices(run, WARREN_COUNTY)).toEqual(expectedOffices('Warren County', false));
  });

  it('the consolidated governments carry their county officers', () => {
    // KRS 67C.121(2) keeps Jefferson County's elected county officers under the consolidated local
    // government; Fayette County's are kept under the urban county government. In both counties
    // the offices of jailer and sheriff are consolidated (Ky. Const. sec. 105, KRS 71.110), so
    // neither has a jailer; neither has a county judge/executive of this family: the mayor is the
    // municipal family's office.
    const officers = (county: string): Row[] =>
      (
        [
          [`${county} Attorney`, 'district-attorney', 1, false],
          [`${county} Circuit Court Clerk`, 'county-row-other', 1, false],
          [`${county} Clerk`, 'county-clerk', 1, false],
          [`${county} Coroner`, 'county-row-other', 1, false],
          [`${county} Property Valuation Administrator`, 'county-assessor', 1, false],
          [`${county} Sheriff`, 'sheriff', 1, false],
          [`${county} Surveyor`, 'county-row-other', 1, false],
        ] as Row[]
      ).sort(byTitle);
    expect(unitOffices(consolidated, LOUISVILLE_JEFFERSON)).toEqual(officers('Jefferson County'));
    expect(unitOffices(consolidated, LEXINGTON_FAYETTE)).toEqual(officers('Fayette County'));
    expect(electionDates(consolidated, LOUISVILLE_JEFFERSON, 'Jefferson County Sheriff')).toEqual(
      ELECTED_2026,
    );
  });

  it('magistrates sit on the fiscal court', () => {
    // P5 item 13: the magistrates are the fiscal court's members, office type county-commission.
    // The fragment gives one placeholder seat (P5 item 12): a county has from three to eight
    // magistrates' districts (Ky. Const. sec. 142), and no source read gives each county's number.
    for (const [key, county] of [
      [ADAIR_COUNTY, 'Adair County'],
      [ROBERTSON_COUNTY, 'Robertson County'],
      [WARREN_COUNTY, 'Warren County'],
    ] as const) {
      const fiscal = officesOf(run, key).filter((o) => o.office_type_id === 'county-commission');
      expect(
        fiscal.map((o) => [o.title, o.placeholder, o.body_size]),
        county,
      ).toEqual([[`${county} Magistrate`, true, null]]);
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
    // Elected in 2024 for six years (Ky. Const. sec. 97): no election in the window.
    expect(electionDates(run, STATE, "Commonwealth's Attorney, Eighth Judicial Circuit")).toEqual(
      [],
    );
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
    expect(electionDates(run, ADAIR_COUNTY, 'Adair County Magistrate')).toEqual(ELECTED_2026);
    expect(electionDates(run, KENTON_COUNTY, 'Kenton County Commissioner, District 2')).toEqual(
      ELECTED_2026,
    );
    // The circuit court clerk, elected in 2024 for six years: none in the window.
    expect(electionDates(run, WARREN_COUNTY, 'Warren County Circuit Court Clerk')).toEqual([]);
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
    ).toEqual([['independent', '2026-04-01', '2025-11-05', '2026-06-02', null]]);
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
