// Idaho's template, the folder data/templates/id/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the Idaho rules module's
// schedules: the primary is the third Tuesday in May (34-601), the general the Tuesday after the
// first Monday in November, and Title 34's windows count back from them.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { idRules } from '@citizenrun/rules/states/id';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'id');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'id');
/** Each family's saved units, by the folder that holds them. */
const CAPTURES = {
  statewide: 'statewide',
  counties: 'counties',
  municipal: 'municipal',
  schools: 'schools',
  'special-districts': join('special-districts', 'units'),
  courts: 'courts',
  party: 'party',
} as const;
type Capture = keyof typeof CAPTURES;

const STATE = 'state:ID';
const STATE_DISTRICT = 'tiger:state:16';
const ADA_COUNTY = 'census:162014';
const EAGLE = 'census:102376'; // no ordinance read: the council's placeholder entry
const MELBA_SCHOOLS = 'census:116132';
const WESTERN_IDAHO_COLLEGE = 'census:221412';
const WHITNEY_FIRE = 'census:102412';
const EAGLE_SEWER = 'census:144988';
const IRRIGATION = 'census:144979'; // landowners vote (43-111): no public office
const LATERAL_DISTRICT = 'census:137861'; // no block classifies it

type Row = [string, string, number, boolean, string];
type TrackRow = [string, string | null, string | null];
type ElectionRow = [string, string, string | null, TrackRow[]];

const runs = new Map<Capture, PilotRun>();

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byFirst(a: readonly unknown[], b: readonly unknown[]): number {
  const left = JSON.stringify(a);
  const right = JSON.stringify(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byFirst);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

/** Each election of the office with its tracks: kind, the opening day and the closing day. */
function elections(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [
    e.election_date,
    e.kind,
    e.party,
    tracksOf(run, e.source_key).map((t): TrackRow => [t.track, t.opens_on, t.closes_on]),
  ]);
}

beforeAll(async () => {
  for (const [name, folder] of Object.entries(CAPTURES) as [Capture, string][]) {
    const units = await loadPilotUnits(join(FIXTURE, folder));
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: idRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

describe('Idaho, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'ID',
      officeTypeIds,
      powerIds,
      rules: idRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['ID', 'Idaho', 'id']);
    expect(template.government_types.map((g) => [g.key, g.kind])).toEqual([
      ['county', 'county'],
      ['city', 'city'],
      ['elementary-school-district', 'school_district'],
      ['school-district', 'school_district'],
      ['community-college-district', 'school_district'],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // The House's two seats per district are positions the statute letters (5.6 rule 6).
    const house = template.legislature.find((c) => c.office_type === 'state-house');
    expect(house?.seats_per_district?.count.value).toBe(2);
    expect(house?.seats_per_district?.arrangement).toBe('positions');
    expect(house?.seats_per_district?.position_label_pattern).toBe('Position {letter}');
    // Every statewide entry on a county union names no Wikidata position (validator rule 6).
    const onUnions = template.statewide.filter((e) => e.district !== null);
    expect(onUnions.length).toBeGreaterThan(0);
    for (const entry of onUnions) {
      expect(entry.wikidata_position, entry.key).toBeNull();
    }
    expect(template.county_pay).toBe('local');
    expect(template.party_committee.offices.map((o) => o.office_type)).toEqual([
      'party-precinct-committee',
      'party-committee',
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('ID')).toBe(idRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the Governor on the state.
    const governor = officeByTitle(capture('statewide'), STATE, 'Governor of Idaho');
    expect([governor.office_type_id, governor.seats, governor.district_key]).toEqual([
      'governor',
      1,
      STATE_DISTRICT,
    ]);

    // Counties: Ada County's three commissioner districts, six countywide officers (31-2001),
    // and the courts family's magistrate judges.
    const ada = 'tiger:county:16001';
    expect(rows(capture('counties'), ADA_COUNTY)).toEqual([
      ['Ada County Assessor', 'county-assessor', 1, false, ada],
      ['Ada County Clerk of the District Court', 'county-clerk', 1, false, ada],
      [
        'Ada County Commissioner, District 1',
        'county-commission',
        1,
        false,
        `parent_fallback:${ADA_COUNTY}:district-1`,
      ],
      [
        'Ada County Commissioner, District 2',
        'county-commission',
        1,
        false,
        `parent_fallback:${ADA_COUNTY}:district-2`,
      ],
      [
        'Ada County Commissioner, District 3',
        'county-commission',
        1,
        false,
        `parent_fallback:${ADA_COUNTY}:district-3`,
      ],
      ['Ada County Coroner', 'county-row-other', 1, false, ada],
      ['Ada County Magistrate Judge', 'trial-judge', 21, false, ada],
      ['Ada County Prosecuting Attorney', 'district-attorney', 1, false, ada],
      ['Ada County Sheriff', 'sheriff', 1, false, ada],
      ['Ada County Treasurer', 'county-treasurer', 1, false, ada],
    ]);

    // Municipal: Eagle's mayor and the council's placeholder office (no count read for it).
    expect(rows(capture('municipal'), EAGLE)).toEqual([
      ['Eagle city Council', 'city-council', 1, false, 'tiger:place:1623410'],
      ['Eagle city Mayor', 'mayor', 1, false, 'tiger:place:1623410'],
    ]);

    // Schools: Melba's five trustee zones; the College of Western Idaho's five trustees.
    expect(rows(capture('schools'), MELBA_SCHOOLS)).toEqual(
      [1, 2, 3, 4, 5].map((n): Row => [
        `Melba Joint School District 136 Board of Trustees, Zone ${String(n)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${MELBA_SCHOOLS}:zone-${String(n)}`,
      ]),
    );
    expect(rows(capture('schools'), WESTERN_IDAHO_COLLEGE)).toEqual([
      [
        'College of Western Idaho Board of Trustees',
        'community-college-board',
        5,
        false,
        `county_approx:${WESTERN_IDAHO_COLLEGE}`,
      ],
    ]);

    // Special districts: a fire protection district's three commissioners (31-1410), a sewer
    // district's five directors (42-3207), no office for an irrigation district, and a
    // placeholder for a district no block classifies.
    const districts = capture('special-districts');
    expect(rows(districts, WHITNEY_FIRE)).toEqual([
      [
        'Whitney Fire Protection District Board of Commissioners',
        'fire-district-board',
        3,
        false,
        `county_approx:${WHITNEY_FIRE}`,
      ],
    ]);
    expect(rows(districts, EAGLE_SEWER)).toEqual([
      [
        'Eagle Sewer District Board of Directors',
        'water-district-board',
        5,
        false,
        `county_approx:${EAGLE_SEWER}`,
      ],
    ]);
    expect(rows(districts, IRRIGATION)).toEqual([]);
    expect(rows(districts, LATERAL_DISTRICT)).toEqual([]);

    // Party: one precinct committeeman's office per county and party (34-624), Lewis County's
    // in the Pacific zone.
    for (const [party, label] of [
      ['constitution', 'Constitution'],
      ['democratic', 'Democratic'],
      ['libertarian', 'Libertarian'],
      ['republican', 'Republican'],
    ] as const) {
      const key = `party:ID:16061:${party}`;
      expect(rows(capture('party'), key)).toEqual([
        [
          `Lewis County ${label} Party County Chair`,
          'party-committee',
          1,
          false,
          `county_approx:${key}`,
        ],
        [
          `Lewis County ${label} Party Precinct Committeeman`,
          'party-precinct-committee',
          1,
          false,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('district judges sit on their county union', () => {
    const judge = officeByTitle(
      capture('courts'),
      STATE,
      'Idaho District Judge, Fourth Judicial District',
    );
    expect([judge.office_type_id, judge.seats, judge.placeholder, judge.district_key]).toEqual([
      'trial-judge',
      13,
      false,
      'county_union:ID:court-district-4',
    ]);
  });

  it('elections follow the schedules', () => {
    // The Governor: the 2026 primary on May 19, filed from the thirteenth Monday (February 23) to
    // the twelfth Friday (February 27) before it (34-704(2)), the write-in by the eleventh Friday,
    // March 6 (34-702A(2)).
    const governor = elections(capture('statewide'), STATE, 'Governor of Idaho');
    expect(governor[0]).toEqual([
      '2026-05-19',
      'primary',
      'constitution',
      [
        ['party_primary', '2026-02-23', '2026-02-27'],
        ['write_in', null, '2026-03-06'],
      ],
    ]);
    // A county office: the twelfth Monday (March 2) to the tenth Friday (March 13) before the 2026
    // primary (34-704(3)), the write-in by the ninth Friday, March 20 (34-702A).
    expect(elections(capture('counties'), ADA_COUNTY, 'Ada County Treasurer')[0]).toEqual([
      '2026-05-19',
      'primary',
      'democratic',
      [
        ['party_primary', '2026-03-02', '2026-03-13'],
        ['write_in', null, '2026-03-20'],
      ],
    ]);
    // The sheriff is elected in 2028 (34-618), the third Tuesday in May, May 16.
    expect(elections(capture('counties'), ADA_COUNTY, 'Ada County Sheriff')[0]?.[0]).toBe(
      '2028-05-16',
    );
    // A city council in the odd-year November election, November 4, 2025: from the twelfth Monday
    // (August 18) to the tenth Friday (August 29), the write-in by the ninth Friday (September 5).
    expect(elections(capture('municipal'), EAGLE, 'Eagle city Council')[0]).toEqual([
      '2025-11-04',
      'general',
      null,
      [
        ['nonpartisan', '2025-08-18', '2025-08-29'],
        ['write_in', null, '2025-09-05'],
      ],
    ]);
    // A May board: the third Tuesday in May of odd years, May 18, 2027, from March 1 to March 12.
    expect(
      elections(
        capture('special-districts'),
        EAGLE_SEWER,
        'Eagle Sewer District Board of Directors',
      )[0],
    ).toEqual([
      '2027-05-18',
      'general',
      null,
      [
        ['nonpartisan', '2027-03-01', '2027-03-12'],
        ['write_in', null, '2027-03-19'],
      ],
    ]);
    // District judges at the 2026 primary, nonpartisan, filed with the Secretary of State in the
    // 34-704 window.
    expect(
      elections(capture('courts'), STATE, 'Idaho District Judge, Fourth Judicial District')[0],
    ).toEqual(['2026-05-19', 'primary', null, [['nonpartisan', '2026-02-23', '2026-02-27']]]);
    // Precinct committeemen on their party's 2026 primary ballot (34-624, 34-704(3)).
    expect(
      elections(
        capture('party'),
        'party:ID:16061:democratic',
        'Lewis County Democratic Party Precinct Committeeman',
      )[0],
    ).toEqual([
      '2026-05-19',
      'primary',
      'democratic',
      [
        ['party_primary', '2026-03-02', '2026-03-13'],
        ['write_in', null, '2026-03-20'],
      ],
    ]);
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

// The statute pass (D-942, D-950) on the merged folder: one value each family wrote in its fragment,
// read on the merged expansion over that family's saved units. Every expected value is written by
// hand from the fragments and the cited sections.
describe('Idaho statute pass, merged', () => {
  const LAW = 'https://legislature.idaho.gov/statutesrules';
  const FIRST_MONDAY_NEXT_JANUARY = {
    month: 1,
    day: null,
    nth_weekday: { n: 1, weekday: 'mon' },
    year_offset: 1,
  };

  type PowerRow = [string, number, string | null];

  /** The office's power rows as `[power, relevance, source]`, by power id. */
  function powersOf(run: PilotRun, slug: string): PowerRow[] {
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url])
      .sort(byFirst);
  }

  function quoteOf(run: PilotRun, slug: string, power: string): string | null | undefined {
    return run.expand.officePowers.find((p) => p.office_key === slug && p.power_id === power)
      ?.quote;
  }

  /** The template output's entry of that key, wherever the fragment put it. */
  function entryOf(run: PilotRun, key: string) {
    const { template } = run.template;
    return [
      ...template.government_types.flatMap((g) => g.offices),
      ...template.statewide,
      ...template.special_districts.flatMap((b) => b.offices),
    ].find((e) => e.key === key);
  }

  it("statewide: the Governor's powers", () => {
    // Const. art. IV, sec. 10 and art. IX, sec. 7; 33-102(1), 59-1304(1), 61-201, 47-314(1),
    // 41-202(2): the veto, the land board seat, and the appointments of the boards that decide.
    const run = capture('statewide');
    const governor = officeByTitle(run, STATE, 'Governor of Idaho');
    expect(powersOf(run, governor.slug)).toEqual([
      ['insurance-rate-review', 1, `${LAW}/idstat/Title41/T41CH2/SECT41-202/`],
      ['oil-gas-permits', 1, `${LAW}/idstat/Title47/T47CH3/SECT47-314/`],
      ['pension-investment', 1, `${LAW}/idstat/Title59/T59CH13/SECT59-1304/`],
      ['state-education-policy', 1, `${LAW}/idstat/Title33/T33CH1/SECT33-102/`],
      ['state-land-leasing', 2, `${LAW}/idconst/ArtIX/Sect7/`],
      ['state-legislation', 2, `${LAW}/idconst/ArtIV/Sect10/`],
      ['utility-rates', 1, `${LAW}/idstat/Title61/T61CH2/SECT61-201/`],
    ]);
    expect(quoteOf(run, governor.slug, 'utility-rates')).toBe(
      'The commission shall be comprised of three (3) members appointed by the governor, with the approval of the senate.',
    );
  });

  it("counties: Ada County's sheriff and prosecuting attorney", () => {
    // 31-2202(6) and 31-2604(2).
    const run = capture('counties');
    const sheriff = officeByTitle(run, ADA_COUNTY, 'Ada County Sheriff');
    expect(powersOf(run, sheriff.slug)).toEqual([
      ['jail-and-patrol', 3, `${LAW}/idstat/Title31/T31CH22/SECT31-2202/`],
    ]);
    expect(quoteOf(run, sheriff.slug, 'jail-and-patrol')).toBe(
      'Take charge of and keep the county jail and the prisoners therein.',
    );
    const prosecutor = officeByTitle(run, ADA_COUNTY, 'Ada County Prosecuting Attorney');
    expect(powersOf(run, prosecutor.slug)).toEqual([
      ['charging-decisions', 3, `${LAW}/idstat/Title31/T31CH26/SECT31-2604/`],
    ]);
  });

  it("municipal: Eagle's mayor, and no rows on the council's placeholder", () => {
    // 50-611: the mayor's veto of an ordinance (zoning and the appropriation are ordinances).
    const run = capture('municipal');
    const mayor = officeByTitle(run, EAGLE, 'Eagle city Mayor');
    expect(powersOf(run, mayor.slug)).toEqual([
      ['police-jail-budget', 2, `${LAW}/idstat/Title50/T50CH6/SECT50-611/`],
      ['zoning-land-use', 2, `${LAW}/idstat/Title50/T50CH6/SECT50-611/`],
    ]);
    const council = officeByTitle(run, EAGLE, 'Eagle city Council');
    expect(powersOf(run, council.slug).map((r) => [r[0], r[1]])).toEqual([
      ['building-energy-codes', 2],
      ['local-transport-funding', 2],
      ['police-jail-budget', 2],
      ['property-tax-levy', 3],
      ['public-health-programs', 2],
      ['public-hospital-governance', 2],
      ['public-power-governance', 2],
      ['transit-service-fares', 2],
      ['utility-rates', 2],
      ['zoning-land-use', 3],
    ]);
  });

  it("schools: a Melba trustee's powers, term start and pay", () => {
    // 33-701, 33-801, 33-802, 33-1271(1); the term from noon on January 1 (33-501(1)); no compensation
    // (33-507(1)).
    const run = capture('schools');
    const trustee = officeByTitle(
      run,
      MELBA_SCHOOLS,
      'Melba Joint School District 136 Board of Trustees, Zone 1',
    );
    expect(powersOf(run, trustee.slug)).toEqual([
      ['property-tax-levy', 2, `${LAW}/idstat/Title33/T33CH8/SECT33-802/`],
      ['public-employee-bargaining', 2, `${LAW}/idstat/Title33/T33CH12/SECT33-1271/`],
      ['public-fund-investment', 2, `${LAW}/idstat/Title33/T33CH7/SECT33-701/`],
      ['school-governance', 3, `${LAW}/idstat/Title33/T33CH8/SECT33-801/`],
    ]);
    expect([
      trustee.pay_kind,
      trustee.pay_amount_cents,
      trustee.pay_period,
      trustee.pay_max_cents,
    ]).toEqual(['none', 0, 'year', null]);
    const entry = entryOf(run, 'school-board');
    expect([entry?.term_start?.value, entry?.term_start?.citation]).toEqual([
      { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      'Idaho Code § 33-501(1)',
    ]);
  });

  it("special districts: a fire protection district's commissioners", () => {
    // 31-1417(3) and (7); the term from the second Monday of January (31-1409(1)).
    const run = capture('special-districts');
    const board = officeByTitle(
      run,
      WHITNEY_FIRE,
      'Whitney Fire Protection District Board of Commissioners',
    );
    const section = `${LAW}/idstat/Title31/T31CH14/SECT31-1417/`;
    expect(powersOf(run, board.slug)).toEqual([
      ['property-tax-levy', 3, section],
      ['public-employee-bargaining', 3, section],
    ]);
    expect(quoteOf(run, board.slug, 'public-employee-bargaining')).toBe(
      '(7) To set compensation and benefit levels for employees, commissioners, contractors and agents.',
    );
    const entry = entryOf(run, 'fire-protection-district-commissioners');
    expect([entry?.term_start?.value, entry?.term_start?.citation]).toEqual([
      { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
      'Idaho Code § 31-1409(1)',
    ]);
  });

  it("courts: the Fourth District's judges", () => {
    // Const. art. V, sec. 20 and 6-305; the term from the first Monday in January (1-702).
    const run = capture('courts');
    const judges = officeByTitle(run, STATE, 'Idaho District Judge, Fourth Judicial District');
    expect(powersOf(run, judges.slug)).toEqual([
      ['bail-and-sentencing', 3, `${LAW}/idconst/ArtV/Sect20/`],
      ['housing-court', 2, `${LAW}/idstat/Title6/T6CH3/SECT6-305/`],
    ]);
    const entry = entryOf(run, 'district-judge-4');
    expect([entry?.term_start?.value, entry?.term_start?.citation]).toEqual([
      FIRST_MONDAY_NEXT_JANUARY,
      'Idaho Code § 1-702',
    ]);
  });

  it("party: a precinct committeeman's term start is not known yet", () => {
    // 34-624(1) starts the term on the eighth day after the primary, which no term-start rule
    // states in every year: the fragment writes none.
    const run = capture('party');
    const [entry] = run.template.template.party_committee.offices;
    expect([entry?.office_type, entry?.term_start]).toEqual(['party-precinct-committee', null]);
    const office = officeByTitle(
      run,
      'party:ID:16061:democratic',
      'Lewis County Democratic Party Precinct Committeeman',
    );
    // The committee selects its county chair under § 34-502. No verified
    // appointment duty is carried forward from the generic precinct type.
    expect(powersOf(run, office.slug)).toEqual([
      [
        'party-nominations',
        3,
        'https://legislature.idaho.gov/statutesrules/idstat/Title34/T34CH5/SECT34-502/',
      ],
    ]);
  });
});
