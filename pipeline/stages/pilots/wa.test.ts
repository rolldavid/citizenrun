// Washington's pilot expansion (PIPE-state-pilots, PIPE-state-unit item 1): the template expanded
// over the captured Thurston and Mason county units with the state's own rules module. Every
// expected value below is written by hand from the template, the capture and the published
// fixtures, never computed by the code under test.
import { join } from 'node:path';
import { waRules } from '@citizenrun/rules/states/wa';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import {
  applyVerifiedBoardSizes,
  loadVerifiedBoardSizes,
  verifiedBoardSizesForState,
} from '../expand/board-sizes.ts';
import { buildKnownBodies } from '../s02-known.ts';
import type { KnownOutput } from '../s02-known.ts';
import { district, fixtureLegislator, knownInput } from '../s02-known.fixtures.ts';
import { positionOfSlug } from '../s07-results-map.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TEMPLATE = join(repoRoot(), 'data', 'templates', 'wa.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wa');
const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');

const THURSTON = 'census:176805';
const MASON = 'census:114608';

let units: PilotUnits;
let run: PilotRun;

beforeAll(async () => {
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: TEMPLATE,
    rules: waRules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 120_000);

/** [title, office type] of every office of a jurisdiction, by title. */
function titles(key: string): readonly (readonly [string, string])[] {
  return officesOf(run, key)
    .map((o) => [o.title, o.office_type_id] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officesByName(name: string) {
  const unit = units.jurisdictions.find((j) => j.name === name);
  if (unit === undefined) {
    throw new Error(`no captured unit named ${name}`);
  }
  return officesOf(run, unit.source_key);
}

/** The captured units whose block is appointed (`elected: false`): no office and no placeholder. */
const NOT_ELECTED = [
  'Association of Washington Cities Risk Management Service Agency', // appointed-special-district
  'Capital Area Regional Public Facilities District', // appointed-special-district
  'Chambers Lake Drainage District 3', // landowner-elected drainage district
  'Coalition for Clean Water', // appointed-special-district
  'Hopkins Drainage District 2', // landowner-elected drainage district
  'Law Enforcement Record Management System', // appointed-special-district
  'Mason County Housing Authority', // housing-authority: RCW 35.82.040
  'Olympic Region Clean Air Agency', // appointed-special-district
  'Pacific Mountain Workforce Development Council', // appointed-special-district
  'Thurston County (scott Lake) Drainage District 11', // landowner-elected drainage district
  'Thurston County Housing Authority', // housing-authority: RCW 35.82.040
  'Thurston-mason Behavioral Health Organization', // appointed-special-district
  'Timberland Regional Library District', // library-district: RCW 27.12.190
  'Washington Counties Insurance Fund', // appointed-special-district
  'Washington Counties Risk Pool', // appointed-special-district
  'Washington State Transit Insurance Pool', // appointed-special-district
];

/** Code cities under 5,000 inhabitants: RCW 35A.12.010 / 35A.13.010 allow either five or seven councilmembers. */
const CITY_PLACEHOLDERS = ['Rainier city', 'Tenino city'];

/**
 * Special districts with no block, no matching name pattern, or (hospital districts) a block with
 * no default board size.
 */
const SPECIAL_DISTRICT_PLACEHOLDERS = [
  'Association of Washington Cities Employee Benefit Trust Health Care',
  'Intercity Transit Authority',
  'Lott Alliance',
  'Mason County Public Transportation Benefit Authority',
  'Southeast Thurston Fire Authority',
  'Thurston 911 Communications (TCOMM911)',
  'Thurston County Narcotics Task Force',
  'West Thurston Regional Fire Protection Authority',
];

describe('WA pilot expansion', () => {
  it("the template validates with the state's module", async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'WA',
      officeTypeIds,
      powerIds,
      rules: waRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((error) => error.path)).toEqual([]);
  });

  it("the worked example's offices come out", () => {
    expect(titles(THURSTON)).toEqual([
      ['Thurston County Assessor', 'county-assessor'],
      ['Thurston County Auditor', 'county-row-other'],
      ['Thurston County Clerk', 'county-clerk'],
      ['Thurston County Commissioner, District 1', 'county-commission'],
      ['Thurston County Commissioner, District 2', 'county-commission'],
      ['Thurston County Commissioner, District 3', 'county-commission'],
      ['Thurston County Commissioner, District 4', 'county-commission'],
      ['Thurston County Commissioner, District 5', 'county-commission'],
      ['Thurston County District Court Judge', 'trial-judge'],
      ['Thurston County Prosecuting Attorney', 'district-attorney'],
      ['Thurston County Sheriff', 'sheriff'],
      ['Thurston County Treasurer', 'county-treasurer'],
    ]);
    // Mason County (69,632 people) must elect its coroner; Thurston County (302,912) may replace
    // the office with a medical examiner (RCW 36.16.030), so it has none here.
    expect(titles(MASON)).toEqual([
      ['Mason County Assessor', 'county-assessor'],
      ['Mason County Auditor', 'county-row-other'],
      ['Mason County Clerk', 'county-clerk'],
      ['Mason County Commissioner, District 1', 'county-commission'],
      ['Mason County Commissioner, District 2', 'county-commission'],
      ['Mason County Commissioner, District 3', 'county-commission'],
      ['Mason County Coroner', 'county-row-other'],
      ['Mason County District Court Judge', 'trial-judge'],
      ['Mason County Prosecuting Attorney', 'district-attorney'],
      ['Mason County Sheriff', 'sheriff'],
      ['Mason County Treasurer', 'county-treasurer'],
    ]);
    // The county officers are partisan (RCW 29A.04.110(3)); the district court is the county
    // type's placeholder entry, nonpartisan (RCW 29A.52.231).
    for (const key of [THURSTON, MASON]) {
      const offices = officesOf(run, key);
      expect(
        offices
          .filter((o) => o.office_type_id !== 'trial-judge')
          .every((o) => !o.placeholder && o.partisan === true),
      ).toBe(true);
      expect(
        offices
          .filter((o) => o.office_type_id === 'trial-judge')
          .map((o) => [o.placeholder, o.partisan, o.seats]),
      ).toEqual([[true, false, 1]]);
    }
  });

  it('public utility districts get commissioners', () => {
    // Mason County's two and Thurston County's one, named from the capture (function names 99, 92
    // and 91, each named a public utility district). Three commissioner districts each (RCW
    // 54.12.010). No district's election year is cited, so no commissioner has a contest: the
    // office stands and its next election is not known yet.
    for (const name of [
      'Mason County Public Utility District 1',
      'Mason County Public Utility District 3',
      'Thurston County Public Utility District 1',
    ]) {
      const offices = officesByName(name);
      expect(offices.map((o) => [o.office_type_id, o.title, o.seats, o.placeholder])).toEqual(
        [1, 2, 3].map((n) => [
          'public-power-board',
          `${name} Commissioner, District ${String(n)}`,
          1,
          false,
        ]),
      );
      for (const office of offices) {
        expect(electionsOf(run, office.slug)).toEqual([]);
      }
    }
  });

  it('every active unit of an elected type is an office holder or a placeholder', () => {
    const census = units.jurisdictions.filter((j) => j.source_key.startsWith('census:'));
    expect(census.every((j) => j.census_active === true)).toBe(true);
    const placeholders: string[] = [];
    const none: string[] = [];
    const courtPlaceholders: string[] = [];
    const cityPlaceholders: string[] = [];
    for (const unit of census) {
      const offices = officesOf(run, unit.source_key);
      if (offices.length === 0) {
        none.push(unit.name);
      } else if (unit.kind === 'county') {
        // A county's own offices stand beside its district court placeholder (RCW 3.34.010 and
        // 3.34.020: each county sets its number of district judges above the statute's least).
        courtPlaceholders.push(...offices.filter((o) => o.placeholder).map((o) => o.title));
      } else if (unit.kind === 'city' && offices.some((o) => o.placeholder)) {
        if (offices.every((o) => o.placeholder)) {
          cityPlaceholders.push(unit.name);
        }
      } else if (offices.some((o) => o.placeholder)) {
        expect(offices).toHaveLength(1);
        placeholders.push(unit.name);
      }
    }
    expect(none.sort()).toEqual(NOT_ELECTED);
    expect(cityPlaceholders.sort()).toEqual([...CITY_PLACEHOLDERS].sort());
    expect(placeholders.sort()).toEqual([...SPECIAL_DISTRICT_PLACEHOLDERS].sort());
    expect(courtPlaceholders.sort()).toEqual([
      'Mason County District Court Judge',
      'Thurston County District Court Judge',
    ]);
    expect(placeholderCount(run, 'county')).toBe(2);
    expect(placeholderCount(run, 'city')).toBe(7);
    expect(placeholderCount(run, 'school_district')).toBe(0);
    expect(placeholderCount(run, 'special_district')).toBe(8);
    // The fire, water-sewer, port, park and cemetery blocks place their districts by function and name.
    expect(
      officesByName('Mason County Fire Protection District 5').map((o) => [o.title, o.seats]),
    ).toEqual([['Mason County Fire Protection District 5 Commissioner', 3]]);
    expect(
      officesByName('Hartstene Pointe Water-sewer District').map((o) => o.office_type_id),
    ).toEqual(['water-district-board']);
    expect(officesByName('Port of Grapeview').map((o) => o.title)).toEqual([
      'Port of Grapeview Commissioner, District 1',
      'Port of Grapeview Commissioner, District 2',
      'Port of Grapeview Commissioner, District 3',
    ]);
    expect(officesByName('Tanglewilde Park and Recreation District 1').map((o) => o.seats)).toEqual(
      [5],
    );
    expect(
      officesByName('Bucoda town')
        .map((o) => [o.office_type_id, o.seats])
        .sort(),
    ).toEqual([
      ['city-council', 5],
      ['mayor', 1],
    ]);
    for (const name of ['Lacey city', 'Shelton city']) {
      expect(
        officesByName(name)
          .map((o) => [o.office_type_id, o.seats, o.placeholder])
          .sort(),
        name,
      ).toEqual([['city-council', 7, false]]);
    }
    for (const name of ['Tumwater city', 'Yelm city']) {
      expect(
        officesByName(name)
          .map((o) => [o.office_type_id, o.seats, o.placeholder])
          .sort(),
        name,
      ).toEqual([
        ['city-council', 7, false],
        ['mayor', 1, true],
      ]);
    }
    // Olympia elects one municipal court judge on the odd-year judicial cycle (2025, 2029).
    expect(
      officesByName('Olympia city')
        .map((o) => [o.office_type_id, o.seats, o.placeholder])
        .sort(),
    ).toEqual([
      ['city-council', 7, false],
      ['mayor', 1, true],
      ['trial-judge', 1, false],
    ]);
  });

  it('the 2026 county contests carry the published filing week', () => {
    const sheriff = officesOf(run, THURSTON).find((o) => o.title === 'Thurston County Sheriff');
    const general = electionsOf(run, sheriff?.slug ?? '').find(
      (e) => e.election_date === '2026-11-03' && e.kind === 'general',
    );
    expect(general).toBeDefined();
    // packages/rules/src/__fixtures__/wa/2026-general.fixtures.ts: "Monday, May 04, 2026 Official
    // Candidate Filing Week opens … Friday, May 08, 2026 Final day for all candidates to file for
    // office". The 5 p.m. close is RCW 29A.24.050's.
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2026-05-04', '2026-05-08', '17:00']]);
  });

  it('a four-year county or state officer is elected only in its stagger group years (D-923)', () => {
    // The template's groups: the county officers from 2022 and the statewide officers from 2024,
    // every four years. The window runs from 2025-10-12 to 2029-11-15.
    const generals = (slug: string) =>
      electionsOf(run, slug)
        .filter((e) => e.kind === 'general')
        .map((e) => e.election_date);
    for (const key of [THURSTON, MASON]) {
      for (const office of officesOf(run, key).filter(
        (o) => o.office_type_id !== 'county-commission',
      )) {
        expect(generals(office.slug), office.title).toEqual(['2026-11-03', '2030-11-05']);
      }
    }
    for (const office of officesOf(run, 'state:WA')) {
      expect(generals(office.slug), office.title).toEqual(['2028-11-07']);
    }
  });

  it('offices whose election years no source gives have no contest and are counted (D-923)', () => {
    // Written by hand from the template: four- and six-year terms on the two-year schedules with no
    // stagger group and not elected in part, a port commissioner with no stated term, and the
    // public utility district commissioners. School, fire, water/sewer, cemetery, park, code-city
    // and town boards elect part of the board every odd year (`elected_in_part: true`).
    const unknown: Record<string, number> = {
      'county-commissioner': 3,
      'thurston-county-commissioner': 5,
      'town-mayor': 1,
      'municipal-council': 2,
      'municipal-mayor': 5,
      'port-commissioner': 15,
      'port-commissioner-five-district': 5,
      'pud-commissioner': 9,
    };
    const byKey: Record<string, number> = {};
    for (const ref of run.expand.officeRefs) {
      const office = run.expand.offices.find((o) => o.slug === ref.slug);
      const key = ref.template_key ?? '';
      if (key in unknown) {
        byKey[key] = (byKey[key] ?? 0) + 1;
        expect(electionsOf(run, ref.slug), office?.title).toEqual([]);
        expect(office?.seats_up_next, office?.title).toBeNull();
      } else if (ref.schedule !== null) {
        expect(electionsOf(run, ref.slug).length, office?.title).toBeGreaterThan(0);
      }
    }
    expect(byKey).toEqual(unknown);
    expect(run.expand.counts['election_years_unknown']).toBe(45);
    const [director] = officesByName('Olympia School District');
    expect(director?.title).toBe('Olympia School District Director');
    expect(
      electionsOf(run, director?.slug ?? '')
        .filter((e) => e.kind === 'general')
        .map((e) => e.election_date),
    ).toEqual(['2025-11-04', '2027-11-02', '2029-11-06']);
  });

  it('precinct committee officers stand on the even-year primary', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key)
      .sort();
    expect(parties).toEqual([
      'party:WA:53045:democratic',
      'party:WA:53045:republican',
      'party:WA:53067:democratic',
      'party:WA:53067:republican',
    ]);
    for (const key of parties) {
      const party = key.split(':')[3];
      const offices = officesOf(run, key);
      expect(offices.map((o) => [o.office_type_id, o.party_selection])).toEqual([
        ['party-precinct-committee', 'primary_ballot'],
      ]);
      // The first Tuesday of August 2028 (RCW 29A.04.311, RCW 29A.80.051).
      const primary = electionsOf(run, offices[0]?.slug ?? '').find(
        (e) => e.election_date === '2028-08-01',
      );
      expect(primary).toMatchObject({ kind: 'primary', party });
    }
  });

  it('no party-primary track anywhere', () => {
    expect(run.deadlines.tracks.length).toBeGreaterThan(0);
    expect(run.deadlines.tracks.filter((t) => t.track !== 'nonpartisan')).toEqual([]);
  });

  it('the rules are plausible', () => {
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
    expect(run.deadlines.counts['ref_missing'] ?? 0).toBe(0);
  });
});

/**
 * Stage 2's legislative offices over the captured state's SLDU and SLDL districts (the districts of
 * the captured office refs), with the template the pilot run validated and one Open States
 * representative of district 1.
 */
async function knownLegislature(): Promise<KnownOutput> {
  const districts = new Map(
    units.knownRefs
      .filter((ref) => /^tiger:sld[ul]:53\d{3}$/.test(ref.district_key))
      .map((ref) => [
        ref.district_key,
        district('WA', ref.district_key, ref.district_key, ref.population),
      ]),
  );
  return buildKnownBodies(
    await knownInput({
      state: 'WA',
      stateFips: '53',
      stateName: 'Washington',
      today: TODAY,
      now: NOW,
      districts: [...districts.values()],
      template: run.template,
      rules: waRules,
      openStates: [fixtureLegislator('wa-h1', 'lower', '1')],
    }),
  );
}

// Written by hand from the record of the pay sources read for this template: the Citizens'
// Commission's schedule (Wash. Const. art. XXVIII, sec. 1), the Current Salary column.
const COMMISSION_SCHEDULE = 'https://salaries.wa.gov/salary';
const STATEWIDE_PAY: Readonly<Record<string, number>> = {
  Governor: 23_427_500,
  'Lieutenant Governor': 13_432_100,
  'Secretary of State': 15_768_000,
  'Attorney General': 22_161_400,
};
const LEGISLATOR_PAY = 7_249_400;

describe('WA legislature and statewide offices', () => {
  let known: KnownOutput;

  beforeAll(async () => {
    known = await knownLegislature();
  }, 60_000);

  it('the House is two positions per district', () => {
    const house = known.offices.filter((o) => o.office_type_id === 'state-house');
    expect(house).toHaveLength(98);
    expect(new Set(house.map((o) => o.district_key)).size).toBe(49);
    for (const office of house) {
      expect(office.slug, office.title).toMatch(/-position-[12]$/);
      expect(office.seats, office.title).toBe(1);
      const label = Number(office.district_key.slice('tiger:sldl:53'.length));
      const position = positionOfSlug(office.slug);
      expect(office.title).toBe(
        `State Representative, District ${String(label)}, Position ${String(position)}`,
      );
    }
    expect(
      house
        .filter((o) => o.district_key === 'tiger:sldl:53001')
        .map((o) => [o.title, positionOfSlug(o.slug)])
        .sort(),
    ).toEqual([
      ['State Representative, District 1, Position 1', 1],
      ['State Representative, District 1, Position 2', 2],
    ]);
    // Open States names no position, so its representative holds none of them (PIPE-known-bodies).
    expect(known.counts.holder_position_unknown).toBe(1);
    expect(known.officeholders.filter((h) => h.person_key.startsWith('openstates:'))).toEqual([]);
    const senate = known.offices.filter((o) => o.office_type_id === 'state-senate');
    expect(senate).toHaveLength(49);
    expect(senate.every((o) => o.seats === 1 && positionOfSlug(o.slug) === null)).toBe(true);
  });

  it('statute pay where the record has it', () => {
    for (const office of known.offices) {
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_annual_cents],
        office.title,
      ).toEqual(['salary', LEGISLATOR_PAY, 'year', LEGISLATOR_PAY]);
      expect(office.field_meta['pay_annual_cents']?.source_url).toBe(COMMISSION_SCHEDULE);
    }
    // Superior court judges sit in the state's jurisdiction on their county unions; RCW 43.03.012(3)(d)
    // sets their annual salary at $244,631 effective July 1, 2026.
    const courts = officesOf(run, 'state:WA').filter((o) => o.office_type_id === 'trial-judge');
    expect(courts.length).toBeGreaterThan(0);
    for (const office of courts) {
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_annual_cents],
        office.title,
      ).toEqual(['salary', 24463100, 'year', 24463100]);
      expect(office.field_meta['pay_annual_cents']?.source_url, office.title).toBe(
        'https://app.leg.wa.gov/RCW/default.aspx?cite=43.03.012',
      );
      expect(office.field_meta['pay_annual_cents']?.rule_citation, office.title).toBe(
        'RCW 43.03.012(3)(d)',
      );
    }
    const statewide = officesOf(run, 'state:WA').filter((o) => o.office_type_id !== 'trial-judge');
    expect(statewide.map((o) => o.title).sort()).toEqual(Object.keys(STATEWIDE_PAY).sort());
    for (const office of statewide) {
      const amount = STATEWIDE_PAY[office.title];
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_annual_cents],
        office.title,
      ).toEqual(['salary', amount, 'year', amount]);
      expect(office.field_meta['pay_annual_cents']?.source_url).toBe(COMMISSION_SCHEDULE);
      expect(office.field_meta['pay_annual_cents']?.rule_citation).toMatch(
        /^Wash\. Citizens' Commission on Salaries for Elected Officials, salary schedule, Current Salary column/,
      );
    }
    // County offices are paid as each county sets (RCW 36.17.020): no figure.
    for (const office of officesOf(run, THURSTON)) {
      expect(office.pay_kind, office.title).toBeNull();
    }
  });

  it('chambers carry constitutional eligibility', () => {
    // Wash. Const. art. II, sec. 7: "No person shall be eligible to the legislature who shall not
    // be a citizen of the United States and a qualified voter in the district for which he is
    // chosen." It states no age or residence term beyond that.
    expect(known.offices.length).toBe(147);
    for (const office of known.offices) {
      // The job restriction of art. II, sec. 14 travels with them.
      expect(
        (office.eligibility ?? []).map((item) => [item.kind, item.value]).sort(),
        office.title,
      ).toEqual([
        ['other', 'United States citizen'],
        [
          'outside_employment_ban',
          'a member of Congress or a holder of a civil or military office under the United States or another power is not eligible to the legislature',
        ],
        ['registered_voter', 'qualified voter in the district'],
      ]);
      for (const item of office.eligibility ?? []) {
        expect([item.source_url, item.quote === null], item.kind).toEqual([
          'https://leg.wa.gov/media/o3fg0ey1/washington-state-constitution.pdf',
          false,
        ]);
      }
    }
  });
});

/** The whole template, validated with the state's module (the pilot run narrows its county sets). */
async function fullTemplate(): Promise<StateTemplate> {
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
    state: 'WA',
    officeTypeIds,
    powerIds,
    rules: waRules,
    isFixture: false,
  });
  if (!result.ok) {
    throw new Error('the template does not validate');
  }
  return result.template;
}

/**
 * The powers each core office carries from its statute or the constitution, written by hand from
 * the record of the sections read: entry key (a chamber by its office type) to power ids, in order.
 */
const STATUTE_POWERS: Readonly<Record<string, readonly string[]>> = {
  governor: ['state-legislation'], // Const. art. III, sec. 12
  'lieutenant-governor': ['state-legislation'], // Const. art. III, sec. 16
  'secretary-of-state': ['election-administration', 'election-rules-enforcement'], // RCW 29A.04.230, 29A.04.611
  'attorney-general': ['charging-decisions'], // RCW 43.10.030(4)
  'state-senate': ['state-legislation', 'state-education-policy'], // Const. art. II, sec. 1; art. IX, sec. 2
  'state-house': ['state-legislation', 'state-education-policy'],
  'county-commissioner': [
    'property-tax-levy',
    'zoning-land-use',
    'building-energy-codes',
    'police-jail-budget',
  ], // RCW 36.32.120, 35.63.080, 36.40.080
  'county-commissioner-five': [
    'property-tax-levy',
    'zoning-land-use',
    'building-energy-codes',
    'police-jail-budget',
  ],
  'thurston-county-commissioner': [
    'property-tax-levy',
    'zoning-land-use',
    'building-energy-codes',
    'police-jail-budget',
  ],
  'county-assessor': ['property-assessment'], // RCW 84.41.030
  'county-auditor': ['election-administration'], // RCW 29A.04.216
  'county-clerk': ['public-fund-investment'], // RCW 36.48.090
  'county-coroner': ['jail-and-patrol', 'public-health-programs'], // RCW 36.24.010, 36.24.020
  'county-prosecuting-attorney': ['charging-decisions'], // RCW 36.27.020
  'county-sheriff': ['jail-and-patrol'], // RCW 36.28.010
  'county-treasurer': ['public-fund-investment'], // RCW 36.29.020
  'district-court-judge': ['bail-and-sentencing'],
  'king-county-district-court-judge': ['bail-and-sentencing'],
  'snohomish-county-district-court-judge': ['bail-and-sentencing'],
  'pierce-county-district-court-judge': ['bail-and-sentencing'],
  'clark-county-district-court-judge': ['bail-and-sentencing'],
  'clallam-county-district-court-judge': ['bail-and-sentencing'],
  'whatcom-county-district-court-judge': ['bail-and-sentencing'],
  'san-juan-county-district-court-judge': ['bail-and-sentencing'],
  'seattle-municipal-judge': ['bail-and-sentencing'],
  'tacoma-municipal-judge': ['bail-and-sentencing'],
  'spokane-municipal-judge': ['bail-and-sentencing'],
  'municipal-judge-two-seat': ['bail-and-sentencing'],
  'municipal-judge-one-seat': ['bail-and-sentencing'],
  'town-mayor': ['police-jail-budget', 'public-employee-bargaining'], // RCW 35.27.240, 35.27.070
  'town-council': ['property-tax-levy', 'zoning-land-use'], // RCW 35.27.370, 35.63.080
  'town-treasurer': ['public-fund-investment'], // RCW 35.27.170
  'spokane-council-president': ['property-tax-levy', 'local-transport-funding', 'zoning-land-use'], // RCW 35.22.280, 35.63.080
  'spokane-mayor': [
    'zoning-land-use',
    'property-tax-levy',
    'local-transport-funding',
    'police-jail-budget',
  ],
  'spokane-council-position-1': ['property-tax-levy', 'local-transport-funding', 'zoning-land-use'],
  'spokane-council-position-2': ['property-tax-levy', 'local-transport-funding', 'zoning-land-use'],
  'tacoma-mayor': ['property-tax-levy', 'local-transport-funding', 'zoning-land-use'],
  'tacoma-council-at-large': ['property-tax-levy', 'local-transport-funding', 'zoning-land-use'],
  'tacoma-council-district': ['property-tax-levy', 'local-transport-funding', 'zoning-land-use'],
  'code-city-council': ['property-tax-levy', 'zoning-land-use'], // RCW 35A.33.135, 35A.63.100
  'first-class-city-council': ['property-tax-levy', 'local-transport-funding', 'zoning-land-use'], // RCW 35.22.280, 35.63.080
  'municipal-council': ['zoning-land-use'], // RCW 35.63.080
  'school-director': ['school-governance'], // RCW 28A.400.010
  'seattle-school-director': ['school-governance'],
  'pud-commissioner': ['public-power-governance'], // RCW 54.24.080
  'pud-commissioner-at-large': ['public-power-governance'], // RCW 54.24.080
  'fire-commissioner': ['property-tax-levy'], // RCW 52.16.130
  'water-sewer-commissioner': ['water-supply-rates'], // RCW 57.08.081
  'conservation-supervisor': ['soil-water-conservation'], // RCW 89.08.220
  'port-commissioner': ['property-tax-levy'], // RCW 53.36.020
  'port-commissioner-five-position': ['property-tax-levy'], // RCW 53.36.020
  'port-commissioner-five-district': ['property-tax-levy'], // RCW 53.36.020
  'park-commissioner': ['property-tax-levy'], // RCW 36.69.140
  'cemetery-commissioner': ['property-tax-levy'], // RCW 68.52.290
  'charter-county-assessor': ['property-assessment'], // RCW 84.40.040
  'charter-county-auditor': ['election-administration'], // RCW 29A.04.216
  'charter-county-clerk': ['public-fund-investment'], // RCW 36.23.030
  'charter-county-prosecuting-attorney': ['charging-decisions'], // RCW 36.27.020
  'charter-county-prosecuting-attorney-partisan': ['charging-decisions'], // RCW 36.27.020
  'charter-county-sheriff': ['jail-and-patrol'], // RCW 36.28.010
  'charter-county-treasurer': ['public-fund-investment'], // RCW 36.29.020
  'pierce-county-assessor-treasurer': ['property-assessment', 'public-fund-investment'],
};

/** Every superior court judicial district: key suffix, member county GEOIDs and judges (RCW 2.08.061 to 2.08.065). */
const SUPERIOR_COURTS: readonly (readonly [string, readonly string[], number])[] = [
  ['king', ['53033'], 58],
  ['spokane', ['53063'], 13],
  ['pierce', ['53053'], 24],
  ['chelan', ['53007'], 4],
  ['douglas', ['53017'], 1],
  ['clark', ['53011'], 12],
  ['grays-harbor', ['53027'], 3],
  ['kitsap', ['53035'], 8],
  ['kittitas', ['53037'], 2],
  ['lewis', ['53041'], 3],
  ['lincoln', ['53043'], 1],
  ['skagit', ['53057'], 5],
  ['walla-walla', ['53071'], 2],
  ['whitman', ['53075'], 1],
  ['yakima', ['53077'], 9],
  ['adams', ['53001'], 1],
  ['whatcom', ['53073'], 5],
  ['benton-franklin', ['53005', '53021'], 7],
  ['clallam', ['53009'], 3],
  ['jefferson', ['53031'], 1],
  ['snohomish', ['53061'], 17],
  ['asotin-columbia-garfield', ['53003', '53013', '53023'], 1],
  ['cowlitz', ['53015'], 5],
  ['klickitat-skamania', ['53039', '53059'], 1],
  ['grant', ['53025'], 3],
  ['okanogan', ['53047'], 2],
  ['mason', ['53045'], 3],
  ['thurston', ['53067'], 9],
  ['pacific-wahkiakum', ['53049', '53069'], 1],
  ['ferry-pend-oreille-stevens', ['53019', '53051', '53065'], 3],
  ['san-juan', ['53055'], 1],
  ['island', ['53029'], 2],
];

const STATUTE_HOSTS: ReadonlySet<string> = new Set(['app.leg.wa.gov', 'leg.wa.gov']);

describe('WA statute powers and trial courts', () => {
  let template: StateTemplate;

  beforeAll(async () => {
    template = await fullTemplate();
  });

  it('statute powers carry quotes', () => {
    const entries = [
      ...template.government_types.flatMap((t) => t.offices.map((o) => [o.key, o] as const)),
      ...template.special_districts.flatMap((b) => b.offices.map((o) => [o.key, o] as const)),
      ...template.statewide.map((o) => [o.key, o] as const),
      ...template.legislature.map((c) => [c.office_type, c] as const),
    ];
    const found: Record<string, readonly string[]> = {};
    for (const [key, entry] of entries) {
      if (key.startsWith('superior-court-')) {
        continue;
      }
      if (entry.powers.length > 0) {
        found[key] = entry.powers.map((p) => p.power);
      }
      for (const power of entry.powers) {
        expect(power.quote.trim(), `${key} ${power.power}`).not.toBe('');
        expect(power.citation.trim(), `${key} ${power.power}`).not.toBe('');
        expect(STATUTE_HOSTS.has(new URL(power.source_url).hostname), power.source_url).toBe(true);
      }
    }
    expect(found).toEqual(STATUTE_POWERS);
    // The expanded offices carry the quoted rows, not the national defaults.
    const rows = (title: string) => {
      const office = officesOf(run, THURSTON).find((o) => o.title === title);
      return run.expand.officePowers
        .filter((p) => p.office_key === office?.slug)
        .map((p) => [p.power_id, p.relevance, p.source_url, p.quote === null]);
    };
    expect(rows('Thurston County Sheriff')).toEqual([
      ['jail-and-patrol', 3, 'https://app.leg.wa.gov/RCW/default.aspx?cite=36.28.010', false],
    ]);
    expect(rows('Thurston County Prosecuting Attorney')).toEqual([
      ['charging-decisions', 3, 'https://app.leg.wa.gov/RCW/default.aspx?cite=36.27.020', false],
    ]);
  });

  it('trial courts are offices on their districts', () => {
    // All 39 counties in exactly one judicial district, including King County's 58 seats (RCW 2.08.061).
    const sets = template.county_sets.filter((s) => s.id.startsWith('wa-superior-court-'));
    expect(sets.map((s) => [s.id, s.counties])).toEqual(
      SUPERIOR_COURTS.map(([id, counties]) => [`wa-superior-court-${id}`, counties]),
    );
    const counties = sets.flatMap((s) => s.counties);
    expect(new Set(counties).size).toBe(counties.length);
    expect(counties).toHaveLength(39);
    expect(counties).toContain('53033');
    const courts = template.statewide.filter((e) => e.office_type === 'trial-judge');
    expect(
      courts.map((e) => [
        e.key,
        e.district?.county_union,
        e.body_size?.value,
        e.schedule,
        e.track_set,
        e.partisan?.value,
        e.term_years?.value,
      ]),
    ).toEqual(
      SUPERIOR_COURTS.map(([id, , judges]) => [
        `superior-court-${id}`,
        `wa-superior-court-${id}`,
        judges,
        'wa_superior_court',
        'wa_filing_week',
        false,
        4,
      ]),
    );
    // One office per numbered position where a court has more than one judge.
    for (const entry of courts) {
      const judges = entry.body_size?.value ?? 0;
      expect(
        judges === 1
          ? [entry.seats.arrangement, entry.seats.count?.value]
          : [entry.seats.arrangement, entry.seats.district_count?.value],
        entry.key,
      ).toEqual([judges === 1 ? 'at_large' : 'by_district', judges]);
    }
    expect(SUPERIOR_COURTS.reduce((sum, [, , judges]) => sum + judges, 0)).toBe(211);

    // The capture's two courts: Thurston County's nine positions and Mason County's three.
    const expanded = officesOf(run, 'state:WA').filter((o) => o.office_type_id === 'trial-judge');
    const expected = [
      ...[1, 2, 3].map((n) => ['Mason County', 'mason', n] as const),
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ['Thurston County', 'thurston', n] as const),
    ];
    expect(
      expanded
        .map((o) => [o.title, o.seats, o.placeholder, o.district_key])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'en', { numeric: true })),
    ).toEqual(
      expected.map(([name, id, n]) => [
        `Superior Court Judge, ${name}, Position ${String(n)}`,
        1,
        false,
        `parent_fallback:state:WA:${id}-county-position-${String(n)}`,
      ]),
    );
    for (const [, id, n] of expected) {
      const key = `parent_fallback:state:WA:${id}-county-position-${String(n)}`;
      expect(run.expand.districtFallbacks.filter((f) => f.district_key === key)).toEqual([]);
      expect(run.expand.districts.find((d) => d.source_key === key)?.geometry_quality).toBe(
        'exact',
      );
    }
    // RCW 2.08.060: elected in November 1952 and every four years after, so 2028 in the window.
    for (const office of expanded) {
      const elections = electionsOf(run, office.slug);
      expect(
        elections.map((e) => [e.election_date, e.kind]),
        office.title,
      ).toEqual([
        ['2028-08-01', 'primary'],
        ['2028-11-07', 'general'],
      ]);
      const general = elections.find((e) => e.kind === 'general');
      expect(
        tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.where_to_file]),
        office.title,
      ).toEqual([['nonpartisan', 'the secretary of state']]);
    }
  });

  it("district courts are each county's placeholder on the RCW 3.34.050 cycle", () => {
    for (const key of [THURSTON, MASON]) {
      const [court] = officesOf(run, key).filter((o) => o.office_type_id === 'trial-judge');
      const elections = electionsOf(run, court?.slug ?? '');
      expect(
        elections.map((e) => [e.election_date, e.kind]),
        court?.title,
      ).toEqual([
        ['2026-08-04', 'primary'],
        ['2026-11-03', 'general'],
        ['2030-08-06', 'primary'],
        ['2030-11-05', 'general'],
      ]);
      const general = elections.find((e) => e.kind === 'general');
      expect(
        tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.where_to_file]),
      ).toEqual([['nonpartisan', 'the county auditor']]);
    }
    // Every county the template does not leave to its charter takes the placeholder.
    const entry = template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === 'district-court-judge');
    expect([entry?.placeholder, entry?.schedule, entry?.applies_to?.name_pattern]).toEqual([
      true,
      'wa_district_court',
      '^(?!(King|Pierce|Snohomish|Whatcom|Clark|San Juan|Clallam) County$)',
    ]);
  });

  it('expands charter-county district judges using ballot counts, elected municipal judges, and Tacoma civil service seats', async () => {
    const mkCounty = (pid6: string, name: string, fipsCounty: string, pop: number) => ({
      jurisdiction: {
        source_key: `census:${pid6}`,
        kind: 'county' as const,
        name,
        state: 'WA',
        census_id: pid6,
        parent_key: null,
        population: pop,
        website: null,
        timezone: 'America/Los_Angeles',
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
      district: {
        source_key: `tiger:county:53${fipsCounty}`,
        jurisdiction_key: `census:${pid6}`,
        level: 'county' as const,
        name,
        population: pop,
        population_18: null,
        lean: null,
        lean_basis: null,
        geom_hash: '0'.repeat(64),
        geometry_quality: 'exact' as const,
        field_meta: {},
      },
      listing: {
        tab: 'General Purpose' as const,
        pid6,
        unit_name: name.toUpperCase(),
        unit_type: '1 - COUNTY',
        title: null,
        city: null,
        state: 'WA',
        zip: null,
        web_address: null,
        political_code_description: null,
        population: pop,
        population_source_year: 2024,
        fips_state: '53',
        fips_county: fipsCounty,
        fips_place: null,
        county_area_name: name,
        active: true,
        function_name: null,
        school_enrollment: null,
        enrollment_year: null,
        school_level_description: null,
        parent_pid6: null,
        parent_unit_name: null,
      },
    });
    const mkCity = (pid6: string, name: string, fipsPlace: string, pop: number) => ({
      jurisdiction: {
        source_key: `census:${pid6}`,
        kind: 'city' as const,
        name,
        state: 'WA',
        census_id: pid6,
        parent_key: null,
        population: pop,
        website: null,
        timezone: 'America/Los_Angeles',
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
      district: {
        source_key: `tiger:place:53${fipsPlace}`,
        jurisdiction_key: `census:${pid6}`,
        level: 'local' as const,
        name,
        population: pop,
        population_18: null,
        lean: null,
        lean_basis: null,
        geom_hash: '0'.repeat(64),
        geometry_quality: 'exact' as const,
        field_meta: {},
      },
      listing: {
        tab: 'General Purpose' as const,
        pid6,
        unit_name: name.toUpperCase(),
        unit_type: '2 - MUNICIPAL',
        title: null,
        city: null,
        state: 'WA',
        zip: null,
        web_address: null,
        political_code_description: null,
        population: pop,
        population_source_year: 2024,
        fips_state: '53',
        fips_county: '033',
        fips_place: fipsPlace,
        county_area_name: 'King',
        active: true,
        function_name: null,
        school_enrollment: null,
        enrollment_year: null,
        school_level_description: null,
        parent_pid6: null,
        parent_unit_name: null,
      },
    });

    const extras = [
      mkCounty('990033', 'King County', '033', 2_300_000),
      mkCounty('990061', 'Snohomish County', '061', 850_000),
      mkCounty('990053', 'Pierce County', '053', 930_000),
      mkCounty('990011', 'Clark County', '011', 520_000),
      mkCounty('990009', 'Clallam County', '009', 78_000),
      mkCounty('990073', 'Whatcom County', '073', 230_000),
      mkCounty('990055', 'San Juan County', '055', 18_000),
      mkCity('991001', 'Seattle city', '63000', 750_000),
      mkCity('991002', 'Tacoma city', '70000', 220_000),
      mkCity('991003', 'Spokane city', '67000', 230_000),
      mkCity('991004', 'Bellingham city', '05280', 95_000),
      mkCity('991005', 'Kirkland city', '35940', 93_000),
    ];
    const sampleCountyGeom = units.geometry.find((g) => g.source_key === 'tiger:county:53067');
    if (sampleCountyGeom === undefined) throw new Error('expected Thurston County geometry');
    const extraGeoms = extras.map((e) => ({
      ...sampleCountyGeom,
      source_key: e.district.source_key,
    }));
    const expanded = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: waRules,
      units: {
        ...units,
        jurisdictions: [...units.jurisdictions, ...extras.map((e) => e.jurisdiction)],
        districts: [...units.districts, ...extras.map((e) => e.district)],
        geometry: [...units.geometry, ...extraGeoms],
        listing: [...units.listing, ...extras.map((e) => e.listing)],
      },
      today: TODAY,
      now: NOW,
    });

    const judgeSeats = (unitKey: string) =>
      officesOf(expanded, unitKey)
        .filter((o) => o.office_type_id === 'trial-judge' && !o.placeholder)
        .reduce((sum, o) => sum + o.seats, 0);

    // Ballot counts (King 25 not 26; Pierce 8 not 11; Snohomish 9; Clark 6; Clallam 2; Whatcom 2; San Juan 1 = 53).
    expect(judgeSeats('census:990033')).toBe(25);
    expect(judgeSeats('census:990061')).toBe(9);
    expect(judgeSeats('census:990053')).toBe(8);
    expect(judgeSeats('census:990011')).toBe(6);
    expect(judgeSeats('census:990009')).toBe(2);
    expect(judgeSeats('census:990073')).toBe(2);
    expect(judgeSeats('census:990055')).toBe(1);

    // Elected municipal judges: Seattle 7 (2026/2030), Tacoma 3 (2026/2030), Spokane 3 (2025/2029),
    // Bellingham 2 (2025/2029), Kirkland 1 (2025/2029).
    expect(judgeSeats('census:991001')).toBe(7);
    expect(judgeSeats('census:991002')).toBe(3);
    expect(judgeSeats('census:991003')).toBe(3);
    expect(judgeSeats('census:991004')).toBe(2);
    expect(judgeSeats('census:991005')).toBe(1);

    const seattleJudge1 = officesOf(expanded, 'census:991001').find(
      (o) => o.office_type_id === 'trial-judge' && o.title.endsWith('Position 1'),
    );
    expect(
      electionsOf(expanded, seattleJudge1?.slug ?? '')
        .filter((e) => e.kind === 'general')
        .map((e) => e.election_date),
    ).toEqual(['2026-11-03', '2030-11-05']);

    // Tacoma's 3 elected civil service board seats.
    const tacomaCivilService = officesOf(expanded, 'census:991002').filter(
      (o) => o.office_type_id === 'city-officer' && o.title.includes('Civil Service Board'),
    );
    expect(tacomaCivilService.map((o) => [o.title, o.seats, o.placeholder])).toEqual([
      ['Tacoma city Civil Service Board Member', 3, false],
    ]);
  });

  it('holds Wahkiakum diking and Grays River districts without seats under RCW 85.38 while leaving Lexington Flood Control Zone District separate', async () => {
    const template = await fullTemplate();
    const block = template.special_districts.find((b) => b.key === 'diking-flood-elected-district');
    expect(block?.elected.value).toBe(false);
    expect(block?.offices).toEqual([]);
    expect(block?.classifier.extra_unit_keys).toEqual(['census:136324', 'census:136325']);
    expect(block?.classifier.name_patterns.some((p) => /lexington/i.test(p))).toBe(false);

    const sampleJurisdiction = units.jurisdictions.find((j) => j.kind === 'special_district');
    const sampleDistrict = units.districts.find((d) => d.level === 'special');
    const sampleListing = units.listing.find((l) => l.tab === 'Special District');
    if (
      sampleJurisdiction === undefined ||
      sampleDistrict === undefined ||
      sampleListing === undefined
    ) {
      throw new Error('expected captured special district fixture rows');
    }

    const mkSpecial = (id: string, name: string, functionName: string) => ({
      jurisdiction: {
        ...sampleJurisdiction,
        source_key: `census:${id}`,
        name,
        parent_key: 'census:wa-state',
        geoid: null,
        fips: null,
        census_id: id,
        population: null,
        website: null,
        attributes: {
          census_id: id,
          unit_type_code: '4',
          function_code: functionName.split(' ')[0] ?? '51',
          function_name: functionName,
          census_county_fips: '53069',
          census_county_name: 'Wahkiakum',
          census_active: true,
        },
      },
      district: {
        ...sampleDistrict,
        source_key: `county_approx:census:${id}`,
        jurisdiction_key: `census:${id}`,
        name,
        geometry_quality: 'exact' as const,
      },
      listing: {
        ...sampleListing,
        pid6: id,
        unit_name: name,
        function_name: functionName,
      },
    });

    const extras = [
      mkSpecial('136324', 'Grays River Habitat Enhancement District', '63 - FLOOD CONTROL'),
      mkSpecial('136325', 'Wahkiakum County Consolidated Diking District 1', '51 - DRAINAGE'),
    ];
    const sampleCountyGeom = units.geometry.find((g) => g.source_key === 'tiger:county:53067');
    if (sampleCountyGeom === undefined) throw new Error('expected Thurston County geometry');
    const extraGeoms = extras.map((e) => ({
      ...sampleCountyGeom,
      source_key: e.district.source_key,
    }));
    const expanded = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: waRules,
      units: {
        ...units,
        jurisdictions: [...units.jurisdictions, ...extras.map((e) => e.jurisdiction)],
        districts: [...units.districts, ...extras.map((e) => e.district)],
        geometry: [...units.geometry, ...extraGeoms],
        listing: [...units.listing, ...extras.map((e) => e.listing)],
      },
      today: TODAY,
      now: NOW,
    });

    for (const key of ['census:136324', 'census:136325']) {
      expect(officesOf(expanded, key), key).toEqual([]);
      expect(
        expanded.expand.elections.filter((e) =>
          officesOf(expanded, key).some((o) => o.slug === e.office_key),
        ),
        key,
      ).toEqual([]);
    }
  });

  it('gives offices to all 33 verified elected WA special districts (including North County RFA = 7 seats) and marks the 85 appointed boards non-elected', async () => {
    const template = await fullTemplate();
    const appointedBlock = template.special_districts.find(
      (b) => b.key === 'appointed-special-district',
    );
    expect(appointedBlock?.elected.value).toBe(false);
    expect(appointedBlock?.offices).toEqual([]);
    expect(appointedBlock?.classifier.unit_keys?.length).toBe(85);

    const sampleJurisdiction = units.jurisdictions.find((j) => j.kind === 'special_district');
    const sampleDistrict = units.districts.find((d) => d.level === 'special');
    const sampleListing = units.listing.find((l) => l.tab === 'Special District');
    if (
      sampleJurisdiction === undefined ||
      sampleDistrict === undefined ||
      sampleListing === undefined
    ) {
      throw new Error('expected captured special district fixture rows');
    }

    const mkSpecial = (id: string, name: string, functionName: string) => ({
      jurisdiction: {
        ...sampleJurisdiction,
        source_key: `census:${id}`,
        name,
        parent_key: 'census:wa-state',
        geoid: null,
        fips: null,
        census_id: id,
        population: null,
        website: null,
        attributes: {
          census_id: id,
          unit_type_code: '4',
          function_code: functionName.split(' ')[0] ?? '99',
          function_name: functionName,
          census_county_fips: '53067',
          census_county_name: 'Thurston',
          census_active: true,
        },
      },
      district: {
        ...sampleDistrict,
        source_key: `county_approx:census:${id}`,
        jurisdiction_key: `census:${id}`,
        name,
        geometry_quality: 'exact' as const,
      },
      listing: {
        ...sampleListing,
        pid6: id,
        unit_name: name,
        function_name: functionName,
      },
    });

    const extras = [
      mkSpecial('136182', 'Grant County Airport District 1', '01 - AIR TRANSPORTATION'),
      mkSpecial('235965', 'North County Regional Fire Authority', '24 - LOCAL FIRE PROTECTION'),
      mkSpecial('251244', 'South Beach Regional Fire Authority', '24 - LOCAL FIRE PROTECTION'),
      mkSpecial('136169', 'Douglas County Public Hospital District 2', '32 - HEALTH'),
      mkSpecial('159047', 'Port of Centralia', '41 - INDUSTRIAL DEVELOPMENT'),
      mkSpecial('159295', 'Wahkiakum County Port District 1', '61 - PARKS AND RECREATION'),
      mkSpecial('202783', 'Tacoma Metropolitan Park District', '61 - PARKS AND RECREATION'),
      mkSpecial('158983', 'Northshore Utility District', '99 - OTHER MULTI-FUNCTION DISTRICTS'),
      mkSpecial(
        '114809',
        'Stevens County Public Utility District 1',
        '98 - SEWERAGE AND WATER SUPPLY',
      ),
      mkSpecial('159250', 'Spokane Airport Board', '01 - AIR TRANSPORTATION'),
      mkSpecial('205622', 'Spokane Transit Authority', '94 - PUBLIC MASS TRANSIT UTILITY'),
    ];
    const sampleCountyGeom = units.geometry.find((g) => g.source_key === 'tiger:county:53067');
    if (sampleCountyGeom === undefined) throw new Error('expected Thurston County geometry');
    const extraGeoms = extras.map((e) => ({
      ...sampleCountyGeom,
      source_key: e.district.source_key,
    }));
    const expanded = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: waRules,
      units: {
        ...units,
        jurisdictions: [...units.jurisdictions, ...extras.map((e) => e.jurisdiction)],
        districts: [...units.districts, ...extras.map((e) => e.district)],
        geometry: [...units.geometry, ...extraGeoms],
        listing: [...units.listing, ...extras.map((e) => e.listing)],
      },
      today: TODAY,
      now: NOW,
    });

    const boardSized = applyVerifiedBoardSizes({
      offices: expanded.expand.offices,
      officeRefs: expanded.expand.officeRefs,
      officePowers: expanded.expand.officePowers,
      data: verifiedBoardSizesForState(await loadVerifiedBoardSizes(repoRoot()), 'WA'),
      checkedAt: NOW.toISOString(),
      today: TODAY,
    });

    const totalSeats = (key: string) =>
      boardSized.offices
        .filter((o) => o.jurisdiction_key === key && !o.placeholder)
        .reduce((sum, o) => sum + o.seats, 0);

    expect(totalSeats('census:136182')).toBe(3);
    expect(totalSeats('census:235965')).toBe(7);
    expect(totalSeats('census:251244')).toBe(5);
    expect(totalSeats('census:136169')).toBe(3);
    expect(totalSeats('census:159047')).toBe(3);
    expect(totalSeats('census:159295')).toBe(3);
    expect(totalSeats('census:202783')).toBe(5);
    expect(totalSeats('census:158983')).toBe(5);
    expect(totalSeats('census:114809')).toBe(3);
    expect(boardSized.offices.filter((o) => o.jurisdiction_key === 'census:159250')).toEqual([]);
    expect(boardSized.offices.filter((o) => o.jurisdiction_key === 'census:205622')).toEqual([]);
  });
});
