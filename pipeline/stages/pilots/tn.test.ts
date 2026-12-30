// Tennessee's template, the folder data/templates/tn/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units and the three metropolitan governments. Every expected value below is
// written by hand from the fragments,
// the captures' listing rows, the cited sections and the published calendars.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { tnRules } from '@citizenrun/rules/states/tn';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

// The window runs from 400 days before 15 January 2026 (11 December 2024) to 1,095 days after it
// (14 January 2029).
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'tn');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tn');
const CAPTURES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
  'metro',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:TN';
const HAMILTON_COUNTY = 'census:175675';
const PICKETT_COUNTY = 'census:175693';
const SHELBY_COUNTY = 'census:175697';
const BARTLETT = 'census:134919';
const MEMPHIS = 'census:175826';
const ARLINGTON = 'census:209522';
const SHELBY_SCHOOLS = 'census:202587';
const HUNTINGDON_SCHOOLS = 'census:182830';
const TUCKALEECHEE_UTILITY = 'census:156842';
const MARYVILLE_HOUSING = 'census:205419';
const INDIAN_CREEK_WATERSHED = 'census:134961';
const BLOUNT_SOIL = 'census:156841';
const DAVIDSON_DEMOCRATIC = 'party:TN:47037:democratic';
const NASHVILLE_DAVIDSON = 'census:175728';
const LYNCHBURG_MOORE = 'census:175805';
const HARTSVILLE_TROUSDALE = 'census:175834';

type Row = [string, string, number, boolean];
type ElectionRow = [string, string, string | null];

/**
 * What stage 2 gives a ref from the statewide fragment (PIPE-known-bodies), written by hand: stage
 * 2 ran before the state had a template, so its refs carry no schedule.
 */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Senate district 29 is odd: group A, elected 2022 and every four years.
  'tiger:sldu:47029': {
    schedule: 'tn_senate',
    track_set: 'tn_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // Senate district 30 is even: group B, elected 2024 and every four years.
  'tiger:sldu:47030': {
    schedule: 'tn_senate',
    track_set: 'tn_partisan',
    partisan: true,
    stagger: [{ group: 'B', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'B',
    term_years: 4,
  },
  'tiger:sldl:47083': {
    schedule: 'tn_state_federal',
    track_set: 'tn_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2022 }],
    stagger_group: 'A',
    term_years: 2,
  },
};

const runs = new Map<Capture, { units: PilotUnits; run: PilotRun }>();

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found.run;
}

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [e.election_date, e.kind, e.party]);
}

function refDates(name: Capture, districtKey: string): ElectionRow[] {
  const run = capture(name);
  const found = (runs.get(name)?.units.knownRefs ?? []).filter(
    (r) => r.district_key === districtKey,
  );
  expect(found).toHaveLength(1);
  return electionsOf(run, found[0]?.slug ?? '').map((e): ElectionRow => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

/** Each election of the office with its tracks: kind, opening day, closing day and hour. */
function tracksByElection(run: PilotRun, jurisdictionKey: string, title: string) {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
  ]);
}

function both(primary: string, general: string): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// 2026: the county primary on the first Tuesday in May (2-13-203(e)(3)), the August election on
// the first Thursday (art. VII, sec. 5); 2028: the county primary with the presidential
// preference primary on the first Tuesday in March (2-13-205).
const COUNTY_2026 = both('2026-05-05', '2026-08-06');
const COUNTY_2028 = both('2028-03-07', '2028-08-03');
// The state and federal primaries on the first Thursday in August, the general in November.
const STATE_2026 = both('2026-08-06', '2026-11-03');
const STATE_2028 = both('2028-08-03', '2028-11-07');

/** The officers of art. VII, sec. 1 and the circuit court clerk of art. VI, sec. 13 in a county. */
function countyOfficers(county: string): Row[] {
  return [
    [`${county} Assessor of Property`, 'county-assessor', 1, false],
    [`${county} Circuit Court Clerk`, 'county-row-other', 1, false],
    [`${county} Clerk`, 'county-clerk', 1, false],
    [`${county} Mayor`, 'county-executive', 1, false],
    [`${county} Register of Deeds`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Trustee`, 'county-treasurer', 1, false],
  ];
}

beforeAll(async () => {
  for (const name of CAPTURES) {
    const saved = await loadPilotUnits(join(FIXTURE, name));
    const units: PilotUnits =
      name === 'statewide'
        ? {
            ...saved,
            knownRefs: saved.knownRefs.map((ref) => ({
              ...ref,
              ...(FROM_FRAGMENT[ref.district_key] ?? {}),
            })),
          }
        : saved;
    runs.set(name, {
      units,
      run: await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: tnRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    });
  }
}, 240_000);

describe('Tennessee, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'TN',
      officeTypeIds,
      powerIds,
      rules: tnRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'TN',
      'Tennessee',
      'tn',
    ]);
    // The Governor is the only executive officer the voters elect (art. III, sec. 2); the
    // Secretary of State, Treasurer and Comptroller are chosen by the General Assembly and the
    // Attorney General by the Supreme Court (art. III, sec. 17; art. VII, sec. 3; art. VI, sec. 5).
    // The appellate courts' judges stand in a retention election by the voters of the state (art.
    // VI, sec. 3).
    expect(template.statewide.filter((e) => e.district === null).map((e) => e.key)).toEqual([
      'governor',
      'supreme-court-justice',
      'court-of-appeals-judge',
      'court-of-criminal-appeals-judge',
    ]);
    // On the judicial districts: a district attorney general in each (art. VI, sec. 5) and the 4th
    // district's public defender (Jefferson County's 2022 list).
    expect(
      template.statewide
        .filter((e) => e.district !== null)
        .map((e) => [e.key, e.district?.county_union]),
    ).toEqual([
      ...Array.from({ length: 32 }, (_, i) => [
        `district-attorney-general-${String(i + 1)}`,
        `court-judicial-district-${String(i + 1)}`,
      ]),
      ['district-public-defender-4', 'court-judicial-district-4'],
    ]);
    expect(
      template.legislature.map((c) => [
        c.office_type,
        c.schedule,
        c.track_set,
        c.district_groups.map((g) => [g.group, g.every, g.first]),
      ]),
    ).toEqual([
      [
        'state-senate',
        'tn_senate',
        'tn_partisan',
        [
          ['A', 4, 2022],
          ['B', 4, 2024],
        ],
      ],
      ['state-house', 'tn_state_federal', 'tn_partisan', [['A', 2, 2022]]],
    ]);
    // The county type: the counties family's 19 entries and the courts family's 8 Shelby County
    // courts; the municipal type's 18 (including general-law mayor-aldermanic mayors) and the
    // counties family's 6 metropolitan county officers; the school district type's 2.
    expect(template.government_types.map((t) => [t.key, t.kind, t.offices.length])).toEqual([
      ['county', 'county', 27],
      ['municipality', 'city', 24],
      ['school-district', 'school_district', 2],
    ]);
    // One placeholder commission entry, with no count (contract gap 5).
    const placeholders = template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.placeholder === true)
      .map((o) => [o.key, o.office_type, o.seats.count, o.body_size]);
    expect(placeholders).toContainEqual([
      'county-commission-placeholder',
      'county-commission',
      null,
      null,
    ]);
    expect(template.county_pay).toBe('local');
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect([template.party_committee.unit, template.party_committee.parties]).toEqual([
      'district',
      ['democratic', 'republican'],
    ]);
    // The 32 judicial districts of the Comptroller's map, as county unions.
    expect(template.county_sets.map((s) => s.id)).toEqual(
      Array.from({ length: 32 }, (_, i) => `court-judicial-district-${String(i + 1)}`),
    );
    // Every special-district block is appointed or landowner-elected.
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['watershed-district', false],
      ['soil-and-water-conservation-district', false],
      ['soil-and-water-conservation-district-other-function', false],
      ['railroad-authority', false],
      ['utility-district', false],
      ['airport-authority', false],
    ]);
    const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
      entries.flatMap((e) => [e.schedule, e.track_set]);
    const named = new Set([
      ...ids(template.government_types.flatMap((t) => t.offices)),
      ...ids(template.statewide),
      ...ids(template.legislature),
      ...ids(Object.values(template.federal)),
      ...ids(template.special_districts.flatMap((b) => b.offices)),
      ...ids(template.party_committee.offices),
    ]);
    const exported = new Set([...tnRules.schedules, ...tnRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
    // The registered module is the one composed here.
    expect(rulesFor('TN')).toBe(tnRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the Governor on the state's district.
    const governor = officeByTitle(capture('statewide'), STATE, 'Governor of Tennessee');
    expect([governor.office_type_id, governor.seats, governor.district_key]).toEqual([
      'governor',
      1,
      'tiger:state:47',
    ]);
    // Counties: a small county with the placeholder commission.
    expect(rows(capture('counties'), PICKETT_COUNTY)).toEqual(
      [
        ...countyOfficers('Pickett County'),
        ['Pickett County Commission', 'county-commission', 1, true] as Row,
      ].sort(byTitle),
    );
    // Municipal: Bartlett's mayor and six aldermen (the Shelby County Election Commission's lists).
    expect(rows(capture('municipal'), BARTLETT)).toEqual([
      ['Bartlett city Board of Aldermen', 'city-council', 6, false],
      ['Bartlett city Mayor', 'mayor', 1, false],
    ]);
    // Schools: the Shelby County board's nine districts.
    expect(rows(capture('schools'), SHELBY_SCHOOLS)).toEqual(
      Array.from({ length: 9 }, (_, i): Row => [
        `Shelby County Board of Education Member, District ${String(i + 1)}`,
        'school-board',
        1,
        false,
      ]),
    );
    // Special districts: utility districts are appointed or customer-elected (T.C.A. § 7-82-307),
    // so they take no public office.
    expect(rows(capture('special-districts'), TUCKALEECHEE_UTILITY)).toEqual([]);
    // Courts: Shelby County's courts on the county, beside its county offices.
    const courts = officesOf(capture('courts'), SHELBY_COUNTY)
      .filter((o) => o.office_type_id === 'trial-judge')
      .map((o) => [o.title, o.seats, o.district_key])
      .sort(byTitle);
    expect(courts).toEqual([
      ['Shelby County Chancery Court Chancellor', 3, 'tiger:county:47157'],
      ['Shelby County Circuit Court Judge', 8, 'tiger:county:47157'],
      ['Shelby County Criminal Court Judge', 9, 'tiger:county:47157'],
      ['Shelby County Environmental Court Judge', 1, 'tiger:county:47157'],
      ['Shelby County General Sessions Civil Court Judge', 6, 'tiger:county:47157'],
      ['Shelby County General Sessions Criminal Court Judge', 8, 'tiger:county:47157'],
      ['Shelby County Juvenile Court Judge', 1, 'tiger:county:47157'],
      ['Shelby County Probate Court Judge', 2, 'tiger:county:47157'],
    ]);
    // Party: Davidson County's Democratic Party, the committeeman and committeewoman.
    expect(
      officesOf(capture('party'), DAVIDSON_DEMOCRATIC)
        .map((o) => [o.title, o.office_type_id, o.seats, o.party_selection])
        .sort(byTitle),
    ).toEqual([
      // Tenn. Code Ann. § 2-13-204(b)(2) names the chairs, not how they are chosen.
      ['Davidson County Democratic Party County Chair', 'party-committee', 1, null],
      [
        'Davidson County Democratic Party State Executive Committeeman',
        'party-committee',
        1,
        'primary_ballot',
      ],
      [
        'Davidson County Democratic Party State Executive Committeewoman',
        'party-committee',
        1,
        'primary_ballot',
      ],
    ]);
  });

  it('expands every government type', () => {
    // Shelby County: its 13 commission districts, the officers, its own court clerks and the
    // courts family's courts.
    const shelby = rows(capture('courts'), SHELBY_COUNTY);
    expect(shelby.filter((r) => r[1] === 'county-commission')).toHaveLength(13);
    expect(shelby.filter((r) => r[1] === 'trial-judge')).toHaveLength(8);
    expect(shelby).toHaveLength(13 + 7 + 4 + 8);
    // Memphis: no charter read, so the placeholder governing body and placeholder mayor.
    expect(rows(capture('municipal'), MEMPHIS)).toEqual([
      ['Memphis city Governing Body', 'city-council', 1, true],
      ['Memphis city Mayor', 'mayor', 1, true],
    ]);
    // A special school district on the board placeholder.
    expect(rows(capture('schools'), HUNTINGDON_SCHOOLS)).toEqual([
      ['Huntingdon Special School District Board of Education', 'school-board', 1, true],
    ]);
  });

  it('county commissions by the cited apportionment', () => {
    const r = capture('counties');
    const shelby13 = officeByTitle(r, SHELBY_COUNTY, 'Shelby County Commission, District 13');
    expect([shelby13.district_key, shelby13.body_size, shelby13.term_years]).toEqual([
      `parent_fallback:${SHELBY_COUNTY}:district-13`,
      13,
      4,
    ]);
    const hamilton = rows(r, HAMILTON_COUNTY).filter((row) => row[1] === 'county-commission');
    expect(hamilton).toHaveLength(11);
    expect(
      officeByTitle(r, HAMILTON_COUNTY, 'Hamilton County Commission, District 1').body_size,
    ).toBe(11);
    // 5-5-102(e)(2): 1978 and every four years, so 2026 in the window.
    expect(datesOf(r, HAMILTON_COUNTY, 'Hamilton County Commission, District 11')).toEqual(
      COUNTY_2026,
    );
  });

  it('a county with no sourced apportionment gets the placeholder commission', () => {
    const r = capture('counties');
    const commission = officesOf(r, PICKETT_COUNTY).filter(
      (o) => o.office_type_id === 'county-commission',
    );
    expect(commission).toHaveLength(1);
    const [office] = commission;
    expect(office).toMatchObject({
      title: 'Pickett County Commission',
      placeholder: true,
      seats: 1,
      body_size: null,
      pay_annual_cents: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
    });
    expect(r.expand.officePowers.filter((p) => p.office_key === office?.slug)).toEqual([]);
    expect(datesOf(r, PICKETT_COUNTY, 'Pickett County Commission')).toEqual(COUNTY_2026);
  });

  it('a school board seat is nonpartisan', () => {
    const r = capture('schools');
    const title = 'Shelby County Board of Education Member, District 1';
    expect(officeByTitle(r, SHELBY_SCHOOLS, title).partisan).toBe(false);
    // The August county general only, with the nonpartisan petition: issued sixty days before the
    // deadline (9 January 2026), due at noon on Tuesday 10 March 2026.
    expect(tracksByElection(r, SHELBY_SCHOOLS, title)).toEqual([
      ['2026-08-06', 'general', null, [['nonpartisan', '2026-01-09', '2026-03-10', '12:00']]],
    ]);
  });

  it('a utility district follows its selection rule', () => {
    // 7-82-307: appointment or a customers' election, not a public ballot: no office.
    const r = capture('special-districts');
    expect(officesOf(r, TUCKALEECHEE_UTILITY)).toEqual([]);
    // An appointed watershed board and a landowner-elected soil conservation board get no office.
    expect(officesOf(r, INDIAN_CREEK_WATERSHED)).toEqual([]);
    expect(officesOf(r, BLOUNT_SOIL)).toEqual([]);
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(rows(capture('special-districts'), MARYVILLE_HOUSING)).toEqual([
      ['Maryville Housing Authority', 'special-district-other', 1, true],
    ]);
  });

  it('judicial districts sit on their county unions', async () => {
    // Shelby County is District 30 alone.
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'TN',
      officeTypeIds,
      powerIds,
      rules: tnRules,
      isFixture: false,
    });
    const sets = result.ok ? result.template.county_sets : [];
    expect(sets.find((s) => s.id === 'court-judicial-district-30')?.counties).toEqual(['47157']);
    expect(sets.find((s) => s.id === 'court-judicial-district-13')?.counties).toEqual([
      '47027',
      '47035',
      '47041',
      '47133',
      '47137',
      '47141',
      '47185',
    ]);
    // Every one of the 95 counties in exactly one district.
    const all = sets.flatMap((s) => s.counties);
    expect([all.length, new Set(all).size]).toEqual([95, 95]);
    // The district attorneys general on the districts of the courts capture's counties (Shelby, 30;
    // Pickett, 13), on the state; the 30th elected in 2022 and 2030, both outside the window.
    const r = capture('courts');
    const onUnions = r.expand.offices.filter((o) => o.district_key.startsWith('county_union:'));
    expect(
      onUnions
        .map((o) => [o.title, o.office_type_id, o.jurisdiction_key, o.district_key, o.term_years])
        .sort(byTitle),
    ).toEqual([
      [
        'District Attorney General, Judicial District 13',
        'district-attorney',
        STATE,
        'county_union:TN:court-judicial-district-13',
        8,
      ],
      [
        'District Attorney General, Judicial District 30',
        'district-attorney',
        STATE,
        'county_union:TN:court-judicial-district-30',
        8,
      ],
    ]);
    for (const office of onUnions) {
      if (office.title === 'District Attorney General, Judicial District 30') {
        expect(
          electionsOf(r, office.slug).map((e) => [e.election_date, e.kind, e.party]),
          office.title,
        ).toEqual([
          ['2030-05-07', 'primary', 'democratic'],
          ['2030-05-07', 'primary', 'republican'],
          ['2030-08-01', 'general', null],
        ]);
      } else {
        expect(electionsOf(r, office.slug), office.title).toEqual([]);
      }
    }
  });

  it('the metropolitan governments keep the county officers', () => {
    const r = capture('metro');
    for (const [key, name] of [
      [NASHVILLE_DAVIDSON, 'Nashville-Davidson metropolitan government'],
      [LYNCHBURG_MOORE, 'Lynchburg, Moore County metropolitan government'],
      [HARTSVILLE_TROUSDALE, 'Hartsville/Trousdale County'],
    ] as const) {
      // The municipal family's placeholder governing body and placeholder mayor (no charter read)
      // and the six officers every county elects but the county executive and legislative body (art. VII, sec. 1).
      expect(rows(r, key), name).toEqual(
        [
          [`${name} Governing Body`, 'city-council', 1, true] as Row,
          [`${name} Mayor`, 'mayor', 1, true] as Row,
          ...countyOfficers(name).filter((row) => row[1] !== 'county-executive'),
        ].sort(byTitle),
      );
      expect(datesOf(r, key, `${name} Sheriff`), name).toEqual(COUNTY_2026);
      expect(datesOf(r, key, `${name} Assessor of Property`), name).toEqual(COUNTY_2028);
    }
    // Nashville-Davidson keeps its 40 sitting council members (via verified-board-sizes.yaml)
    // until term end and emits no contest for 40 seats pending restructuring under T.C.A. 7-1-113.
    expect(
      datesOf(r, NASHVILLE_DAVIDSON, 'Nashville-Davidson metropolitan government Governing Body'),
    ).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The Governor: 2022 and every four years (art. III, sec. 4).
    const statewide = capture('statewide');
    expect(datesOf(statewide, STATE, 'Governor of Tennessee')).toEqual(STATE_2026);
    // Senate district 29 (odd) in 2026, 30 (even) in 2028; the House every even year.
    expect(refDates('statewide', 'tiger:sldu:47029')).toEqual(STATE_2026);
    expect(refDates('statewide', 'tiger:sldu:47030')).toEqual(STATE_2028);
    expect(refDates('statewide', 'tiger:sldl:47083')).toEqual([...STATE_2026, ...STATE_2028]);
    // County officers in 2026, the assessor of property in 2028.
    const counties = capture('counties');
    expect(datesOf(counties, PICKETT_COUNTY, 'Pickett County Sheriff')).toEqual(COUNTY_2026);
    expect(datesOf(counties, PICKETT_COUNTY, 'Pickett County Assessor of Property')).toEqual(
      COUNTY_2028,
    );
    // Shelby's general sessions court clerk, elected in August 2024: 2028.
    expect(datesOf(counties, SHELBY_COUNTY, 'Shelby County General Sessions Court Clerk')).toEqual(
      COUNTY_2028,
    );
    // The county primary's qualifying deadline: the third Thursday in February before a May
    // primary (19 February 2026), the second Thursday in December before a March one (9 December
    // 2027); write-in fifty days before the August election (17 June 2026).
    expect(tracksByElection(counties, PICKETT_COUNTY, 'Pickett County Sheriff')).toEqual([
      ['2026-05-05', 'primary', 'democratic', [['party_primary', null, '2026-02-19', '12:00']]],
      ['2026-05-05', 'primary', 'republican', [['party_primary', null, '2026-02-19', '12:00']]],
      [
        '2026-08-06',
        'general',
        null,
        [
          ['independent', null, '2026-02-19', '12:00'],
          ['write_in', null, '2026-06-17', '12:00'],
        ],
      ],
    ]);
    expect(
      tracksByElection(counties, PICKETT_COUNTY, 'Pickett County Assessor of Property')[0]?.[3],
    ).toEqual([['party_primary', null, '2027-12-09', '12:00']]);
    // Arlington's aldermen on the August election, petitions due on the second Tuesday in March.
    expect(
      tracksByElection(capture('municipal'), ARLINGTON, 'Arlington town Board of Aldermen'),
    ).toEqual([
      [
        '2026-08-06',
        'general',
        null,
        [
          ['nonpartisan', null, '2026-03-10', '12:00'],
          ['write_in', null, '2026-06-17', '12:00'],
        ],
      ],
      [
        '2028-08-03',
        'general',
        null,
        [
          ['nonpartisan', null, '2028-03-14', '12:00'],
          ['write_in', null, '2028-06-14', '12:00'],
        ],
      ],
    ]);
    // Bartlett's mayor on the November general of 2026 (the Shelby County list).
    expect(datesOf(capture('municipal'), BARTLETT, 'Bartlett city Mayor')).toEqual([
      ['2026-11-03', 'general', null],
    ]);
    // The state executive committee on the August primary of the Governor's year.
    const party = capture('party');
    expect(
      datesOf(
        party,
        DAVIDSON_DEMOCRATIC,
        'Davidson County Democratic Party State Executive Committeeman',
      ),
    ).toEqual([['2026-08-06', 'primary', 'democratic']]);
    // Shelby County's courts: only the published 2022 calendar gives a date, outside the window.
    for (const office of officesOf(capture('courts'), SHELBY_COUNTY).filter(
      (o) => o.office_type_id === 'trial-judge',
    )) {
      expect(electionsOf(capture('courts'), office.slug), office.title).toEqual([]);
    }
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, { run }] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

describe('Tennessee statute pass, merged', () => {
  // The seven families' fragments merged (D-950) and expanded with the composed module over each
  // family's saved units: one value each family's pass wrote, worked by hand from its fragment and
  // the cited sections. The special-district family wrote nothing to its fragment (no special
  // district elects its board), so it has no case here.
  const CODE_BILL = (year: number, volume = 1) =>
    `https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/${String(year)}/TNCodeBill_Volume${String(volume)}_${String(year)}.pdf`;
  const LEG_MANUAL =
    'https://www.capitol.tn.gov/Archives/House/104GA/Publications/LegManual/appendix%20V.pdf';
  const RELEASE_76 = (title: string) =>
    `https://unicourt.github.io/cic-code-tn/transforms/tn/octn/r76/gov.tn.tca.title.${title}.html`;
  const BARTLETT_CHARTER =
    'https://www.mtas.tennessee.edu/sites/default/files/private/charters/bartlett_cht.pdf';
  const HAMILTON_GUIDE =
    'https://elect.hamiltontn.gov/CandidateInfo/QualificationsforElectedOfficesinTN.aspx';
  const GERMANTOWN = 'census:175825';

  type PowerRow = [string, number, string | null, boolean];

  /** The office's power rows: id, relevance, source and whether a quote is carried, by power id. */
  function powers(run: PilotRun, jurisdictionKey: string, title: string): PowerRow[] {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url, p.quote !== null])
      .sort(byTitle);
  }

  function entry(run: PilotRun, key: string) {
    const { template } = run.template;
    const found = [
      ...template.government_types.flatMap((t) => t.offices),
      ...template.statewide,
      ...template.special_districts.flatMap((b) => b.offices),
    ].find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function startIn(run: PilotRun, key: string, electionYear: number): string | null {
    const start = entry(run, key).term_start;
    return start === null ? null : termStartDate(start.value, electionYear);
  }

  it("statewide: the Governor signs bills and names the education board; the chambers' art. II rows", () => {
    const r = capture('statewide');
    // Art. III, sec. 18 and 49-1-301(a)(3)(A)(iii).
    expect(powers(r, STATE, 'Governor of Tennessee')).toEqual([
      ['state-education-policy', 1, CODE_BILL(2023), true],
      ['state-legislation', 2, LEG_MANUAL, true],
    ]);
    // Tenn. Code Ann. § 8-1-101: first Saturday following January 14 (on or after January 15);
    // elected in 2026, in office on 16 January 2027.
    expect(entry(r, 'governor').term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 15,
      weekday: 'sat',
      year_offset: 1,
    });
    expect(entry(r, 'governor').term_start?.citation).toBe('Tenn. Code Ann. § 8-1-101');
    expect(startIn(r, 'governor', 2026)).toBe('2027-01-16');
    // Art. II, secs. 5a and 6a (a qualified voter of the district) and sec. 26 with sec. 10 (no
    // other office), added to each chamber.
    for (const chamber of ['state-senate', 'state-house'] as const) {
      const rows = chamberEligibility(r.template, chamber, `state:TN|${chamber}`) ?? [];
      expect(
        rows.filter((e) => e.kind === 'registered_voter').map((e) => e.source_url),
        chamber,
      ).toEqual([LEG_MANUAL]);
      expect(
        rows.filter((e) => e.kind === 'outside_employment_ban').map((e) => e.source_url),
        chamber,
      ).toEqual([LEG_MANUAL, LEG_MANUAL]);
    }
  });

  it("counties: the sheriff conveys prisoners; the trustee invests idle funds; the commission's September start", () => {
    const r = capture('counties');
    // 41-4-121(a)(1), the type's one default, now quoted.
    expect(powers(r, PICKETT_COUNTY, 'Pickett County Sheriff')).toEqual([
      ['jail-and-patrol', 3, CODE_BILL(2023), true],
    ]);
    // 5-8-301(c)(2), the type's investment power, now quoted.
    expect(powers(r, PICKETT_COUNTY, 'Pickett County Trustee')).toEqual([
      ['public-fund-investment', 2, CODE_BILL(2025), true],
    ]);
    // 5-5-102(g): a commission elected on 6 August 2026 begins on 1 September 2026.
    expect(startIn(r, 'hamilton-county-commission', 2026)).toBe('2026-09-01');
    expect(entry(r, 'hamilton-county-commission').term_start?.citation).toBe(
      'Tenn. Code Ann. 5-5-102(g)',
    );
  });

  it("municipal: Bartlett's board levies the tax; Germantown's mayor carries general-law powers", () => {
    const r = capture('municipal');
    // Bartlett Charter art. II, sec. 2(1) with art. III, sec. 8.
    expect(
      powers(r, BARTLETT, 'Bartlett city Board of Aldermen').find(
        ([id]) => id === 'property-tax-levy',
      ),
    ).toEqual(['property-tax-levy', 3, BARTLETT_CHARTER, true]);
    // Germantown is a private-act charter city: Mayor-Aldermanic Title 6 quotes are omitted while
    // both powers remain unquoted.
    expect(powers(r, GERMANTOWN, 'Germantown city Mayor')).toEqual([
      ['police-jail-budget', 2, null, false],
      ['public-employee-bargaining', 2, null, false],
    ]);
    // Millington Charter sec. 4.02: aldermen elected on 3 November 2026 take office on 1 January
    // 2027.
    expect(startIn(r, 'millington-aldermen', 2026)).toBe('2027-01-01');
  });

  it('schools: the county board manages its schools; its own pay; the September start', () => {
    const r = capture('schools');
    // 49-2-203(a)(2) and (a)(1), on each of the nine districts.
    expect(
      powers(r, SHELBY_SCHOOLS, 'Shelby County Board of Education Member, District 4'),
    ).toEqual([
      ['public-employee-bargaining', 2, CODE_BILL(2025, 2), true],
      ['school-governance', 3, CODE_BILL(2025, 2), true],
    ]);
    // 49-2-202(d): pay within the board's budget under a cap no statute states as a figure.
    expect(entry(r, 'shelby-county-board-of-education').pay).toEqual({ local: true });
    const member = officeByTitle(
      r,
      SHELBY_SCHOOLS,
      'Shelby County Board of Education Member, District 4',
    );
    expect([member.pay_kind, member.pay_max_cents, member.pay_max_period]).toEqual([
      null,
      null,
      null,
    ]);
    // Art. VII, sec. 5: elected on 6 August 2026, in office on 1 September 2026.
    expect(startIn(r, 'shelby-county-board-of-education', 2026)).toBe('2026-09-01');
  });

  it('courts: the circuit court sentences and hears evictions; the attorneys general prosecute; retention by majority', () => {
    const r = capture('courts');
    // 40-35-203(a) and 29-18-108.
    expect(powers(r, SHELBY_COUNTY, 'Shelby County Circuit Court Judge')).toEqual([
      ['bail-and-sentencing', 3, RELEASE_76('40'), true],
      ['housing-court', 2, RELEASE_76('29'), true],
    ]);
    // Title 16 concurrent civil jurisdiction gives the chancery court its cited housing-court row.
    expect(powers(r, SHELBY_COUNTY, 'Shelby County Chancery Court Chancellor')).toEqual([
      ['housing-court', 2, RELEASE_76('16'), true],
    ]);
    // 8-7-103(1), on the 13th district's union.
    expect(powers(r, STATE, 'District Attorney General, Judicial District 13')).toEqual([
      ['charging-decisions', 3, RELEASE_76('08'), true],
    ]);
    // Art. VII, sec. 5: elected on 6 August 2030, in office on 1 September 2030.
    expect(startIn(r, 'district-attorney-general-30', 2030)).toBe('2030-09-01');
    // 17-4-106(b)(1) and (c)(1): no party designation; retained by a majority voting to retain.
    const justice = entry(r, 'supreme-court-justice');
    expect([
      justice.partisan?.value,
      justice.retention?.threshold_pct.value,
      justice.retention?.comparison,
    ]).toEqual([false, 50, 'more_than']);
  });

  it("party: the committee members carry 8-18-101's citizenship beside 2-13-103's row", () => {
    const r = capture('party');
    const member = officeByTitle(
      r,
      DAVIDSON_DEMOCRATIC,
      'Davidson County Democratic Party State Executive Committeewoman',
    );
    expect(
      (member.eligibility ?? []).filter((e) => e.kind === 'other').map((e) => e.source_url),
    ).toEqual([
      'https://elect.hamiltontn.gov/Portals/12/Candidate/12%20Qualifications%20for%20Office%20Updated%202017.pdf',
      HAMILTON_GUIDE,
    ]);
    // No read source fixes when a committee member's term begins.
    expect(r.template.template.party_committee.offices.map((o) => [o.key, o.term_start])).toEqual([
      ['state-executive-committeeman', null],
      ['state-executive-committeewoman', null],
      ['county-chair', null],
    ]);
  });
});
