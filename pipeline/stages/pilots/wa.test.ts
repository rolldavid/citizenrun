// Washington's pilot expansion (PIPE-state-pilots, PIPE-state-unit item 1): the template expanded
// over the captured Thurston and Mason county units with the state's own rules module. Every
// expected value below is written by hand from the template, the capture and the published
// fixtures, never computed by the code under test.
import { join } from 'node:path';
import { waRules } from '@citizenrun/rules/states/wa';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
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
  'Mason County Housing Authority', // housing-authority: RCW 35.82.040
  'Thurston County Housing Authority', // housing-authority: RCW 35.82.040
  'Timberland Regional Library District', // library-district: RCW 27.12.190
];

/** Cities and code cities: no general entry fixes their councils, and none of them has its own. */
const CITY_PLACEHOLDERS = [
  'Lacey city',
  'Olympia city',
  'Rainier city',
  'Shelton city',
  'Tenino city',
  'Tumwater city',
  'Yelm city',
];

/**
 * Special districts with no block, no matching name pattern, or (hospital districts) a block with
 * no default board size.
 */
const SPECIAL_DISTRICT_PLACEHOLDERS = [
  'Association of Washington Cities Employee Benefit Trust Health Care',
  'Association of Washington Cities Risk Management Service Agency',
  'Capital Area Regional Public Facilities District',
  'Chambers Lake Drainage District 3',
  'Coalition for Clean Water',
  'Hopkins Drainage District 2',
  'Intercity Transit Authority',
  'Law Enforcement Record Management System',
  'Lott Alliance',
  'Mason County Public Hospital District 1',
  'Mason County Public Hospital District No 2',
  'Mason County Public Transportation Benefit Authority',
  'North Mason Regional Fire Authority',
  'Olympic Region Clean Air Agency',
  'Pacific Mountain Workforce Development Council',
  'South Thurston Fire & Ems',
  'Southeast Thurston Fire Authority',
  'Thurston 911 Communications (TCOMM911)',
  'Thurston County (scott Lake) Drainage District 11',
  'Thurston County Narcotics Task Force',
  'Thurston-mason Behavioral Health Organization',
  'Washington Counties Insurance Fund',
  'Washington Counties Risk Pool',
  'Washington State Transit Insurance Pool',
  'West Mason Fire',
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
      ['Mason County Prosecuting Attorney', 'district-attorney'],
      ['Mason County Sheriff', 'sheriff'],
      ['Mason County Treasurer', 'county-treasurer'],
    ]);
    for (const key of [THURSTON, MASON]) {
      expect(officesOf(run, key).every((o) => !o.placeholder && o.partisan === true)).toBe(true);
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
    for (const unit of census) {
      const offices = officesOf(run, unit.source_key);
      if (offices.length === 0) {
        none.push(unit.name);
      } else if (offices.some((o) => o.placeholder)) {
        expect(offices).toHaveLength(1);
        placeholders.push(unit.name);
      }
    }
    expect(none.sort()).toEqual(NOT_ELECTED);
    expect(placeholders.sort()).toEqual(
      [...CITY_PLACEHOLDERS, ...SPECIAL_DISTRICT_PLACEHOLDERS].sort(),
    );
    expect(placeholderCount(run, 'county')).toBe(0);
    expect(placeholderCount(run, 'city')).toBe(7);
    expect(placeholderCount(run, 'school_district')).toBe(0);
    expect(placeholderCount(run, 'special_district')).toBe(26);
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
      ['city-officer', 1],
      ['mayor', 1],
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
        expect(generals(office.slug), office.title).toEqual(['2026-11-03']);
      }
    }
    for (const office of officesOf(run, 'state:WA')) {
      expect(generals(office.slug), office.title).toEqual(['2028-11-07']);
    }
  });

  it('offices whose election years no source gives have no contest and are counted (D-923)', () => {
    // Written by hand from the template: four- and six-year terms on the two-year schedules with no
    // stagger group (RCW 29A.04.321, 29A.04.330 give the day, not the office's years), a port
    // commissioner with no stated term, and the public utility district commissioners.
    const unknown: Record<string, number> = {
      'county-commissioner': 3,
      'thurston-county-commissioner': 5,
      'school-director': 15,
      'fire-commissioner': 16,
      'water-sewer-commissioner': 5,
      'cemetery-commissioner': 3,
      'park-commissioner': 1,
      'town-council': 1,
      'town-mayor': 1,
      'town-treasurer': 1,
      'port-commissioner': 18,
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
    expect(run.expand.counts['election_years_unknown']).toBe(78);
    const [director] = officesByName('Olympia School District');
    expect(director?.title).toBe('Olympia School District Director');
    expect(electionsOf(run, director?.slug ?? '')).toEqual([]);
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
    const statewide = officesOf(run, 'state:WA');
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
});
