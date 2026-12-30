// Maine's template, the folder data/templates/me/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the Maine rules module's schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { meRules } from '@citizenrun/rules/states/me';
import { beforeAll, describe, expect, it } from 'vitest';
import { readStatutePayFile } from '../../pay/data-files.ts';
import type { StatutePayRow } from '../../pay/schema.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { officePay } from '../expand/pay.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'me');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'me');
const FAMILIES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Family = (typeof FAMILIES)[number];

const STATE = 'state:ME';
const STATE_DISTRICT = 'tiger:state:23';
const AROOSTOOK_COUNTY = 'census:105825';
const SOMERSET_COUNTY = 'census:105827';
const CUMBERLAND_COUNTY = 'census:166151';
const KENNEBEC_COUNTY = 'census:166153';
const YORK_COUNTY = 'census:127884';
const ROCKLAND_CITY = 'census:166165';
const APPLETON_TOWN = 'census:166239';
const MATINICUS_ISLE_PLANTATION = 'census:166242';
const SAD_11 = 'census:179722';
const RSU_02 = 'census:224164';
const WINTHROP_SCHOOLS = 'census:201871';
const REGION_4_VOCATIONAL = 'census:179732';
const CUMBERLAND_SWCD = 'census:206593';
const PORTLAND_HOUSING = 'census:149265';
const YARMOUTH_WATER = 'census:127986';
const BUSTINS_ISLAND = 'census:149269';
const CUMBERLAND_PARTY = 'party:ME:23005:republican';

type Row = [string, string, number, boolean, string];
type ElectionRow = [string, string, string | null];

const runs = new Map<Family, PilotRun>();

function family(name: Family): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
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

function districtRows(title: string, count: number, parent: string): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${title}, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
    `parent_fallback:${parent}:district-${String(i + 1)}`,
  ]);
}

/** One primary per party of the year's candidate's guide (21-A M.R.S. 339), then the general. */
function elected(primary: string, general: string): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'green_independent'],
    [primary, 'primary', 'libertarian'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// The window runs from 400 days before 1 December 2026 to 1,095 days after it: the 2026 and 2028
// elections. 2026: the 2nd Tuesday of June is the 9th and the general the 3rd of November; 2028:
// 13 June and 7 November, with the 2026 guide's four parties.
const ELECTED_2026 = elected('2026-06-09', '2026-11-03');
const ELECTED_2028 = elected('2028-06-13', '2028-11-07');

beforeAll(async () => {
  for (const name of FAMILIES) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: meRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 180_000);

describe('Maine, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'ME',
      officeTypeIds,
      powerIds,
      rules: meRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['ME', 'Maine', 'me']);
    // Me. Const. art. V, pt. 1, sec. 2: the Governor is the one statewide office voters elect; the
    // Secretary of State, the Treasurer and the Attorney General are chosen by the Legislature.
    expect(template.statewide.map((e) => [e.key, e.office_type])).toEqual([
      ['governor', 'governor'],
    ]);
    const types = new Set(
      [
        ...template.statewide,
        ...template.government_types.flatMap((t) => t.offices),
        ...template.legislature,
      ].map((e) => e.office_type),
    );
    for (const chosen of ['secretary-of-state', 'attorney-general', 'state-treasurer']) {
      expect(types.has(chosen), chosen).toBe(false);
    }
    // Me. Const. art. IV: both chambers on two-year terms.
    expect(
      template.legislature.map((c) => [c.office_type, c.schedule, c.term_years?.value ?? null]),
    ).toEqual([
      ['state-senate', 'me_primary_general', 2],
      ['state-house', 'me_primary_general', 2],
    ]);
    // The counties family's 87 entries and the courts family's 16 judges of probate on one type,
    // within its 120.
    const county = template.government_types.filter((t) => t.kind === 'county');
    expect(county.map((t) => t.offices.length)).toEqual([103]);
    expect(template.county_pay).toBe('local');
    expect([template.party_committee.selection.value, template.party_committee.unit]).toEqual([
      'caucus',
      'district',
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
    const exported = new Set([...meRules.schedules, ...meRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    // And each id the module exports is named by an entry of the template.
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
    // The registered module is the one composed here.
    expect(rulesFor('ME')).toBe(meRules);
  });

  it('statewide: the Governor in 2026', () => {
    const r = family('statewide');
    expect(rows(r, STATE)).toEqual([
      ['Governor of Maine', 'governor', 1, false, STATE_DISTRICT],
    ] as Row[]);
    expect(datesOf(r, STATE, 'Governor of Maine')).toEqual([
      ...ELECTED_2026,
      ['2030-06-11', 'primary', 'democratic'],
      ['2030-06-11', 'primary', 'green_independent'],
      ['2030-06-11', 'primary', 'libertarian'],
      ['2030-06-11', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // 2026: 15 March is a Sunday, so the primary petition is filed by Monday 16 March; the 70th
    // day before 9 June is Tuesday 31 March (21-A M.R.S. 335(8), 722-A(1), 6).
    const governor = officeByTitle(r, STATE, 'Governor of Maine');
    const primary = electionsOf(r, governor.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(r, primary?.source_key ?? '').map((t) => [t.track, t.petition_due, t.closes_on]),
    ).toEqual([
      ['party_primary', '2026-03-16', '2026-03-16'],
      ['write_in', null, '2026-03-31'],
    ]);
    // The registrar's 25 May is Memorial Day, so 26 May; the petition by Monday 1 June.
    const general = electionsOf(r, governor.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(r, general?.source_key ?? '').map((t) => [t.track, t.petition_due, t.closes_on]),
    ).toEqual([
      ['independent', '2026-05-26', '2026-06-01'],
      ['write_in', null, '2026-08-25'],
    ]);
  });

  it('county commissioners by district', () => {
    const r = family('counties');
    // Cumberland County: five districts (30-A M.R.S. 67(3)), its officers, its own prosecutorial
    // district and the judge of probate the courts family adds (Me. Const. art. VI, sec. 6).
    expect(rows(r, CUMBERLAND_COUNTY)).toEqual(
      [
        ...districtRows('Cumberland County Commissioner', 5, CUMBERLAND_COUNTY),
        [
          'Cumberland County Judge of Probate',
          'trial-judge',
          1,
          false,
          'tiger:county:23005',
        ] as Row,
        [
          'Cumberland County Register of Deeds',
          'county-row-other',
          1,
          false,
          'tiger:county:23005',
        ] as Row,
        [
          'Cumberland County Register of Probate',
          'county-row-other',
          1,
          false,
          'tiger:county:23005',
        ] as Row,
        ['Cumberland County Sheriff', 'sheriff', 1, false, 'tiger:county:23005'] as Row,
        ['Cumberland County Treasurer', 'county-treasurer', 1, false, 'tiger:county:23005'] as Row,
        [
          'District Attorney, Prosecutorial District 2',
          'district-attorney',
          1,
          false,
          'tiger:county:23005',
        ] as Row,
      ].sort(byTitle),
    );
    // Aroostook County: three districts, two registry districts, the nine-member finance committee
    // (30-A M.R.S. 739(1)) and the judge of probate: 3 + 9 + 2 + 5 officers.
    expect(rows(r, AROOSTOOK_COUNTY)).toHaveLength(19);
    // Somerset County: five non-partisan districts and no district attorney of its own.
    expect(
      rows(r, SOMERSET_COUNTY)
        .filter((row) => row[1] === 'county-commission')
        .map((row) => row[4]),
    ).toEqual(
      [1, 2, 3, 4, 5].map((n) => `parent_fallback:${SOMERSET_COUNTY}:district-${String(n)}`),
    );
    expect(rows(r, SOMERSET_COUNTY).filter((row) => row[1] === 'district-attorney')).toEqual([]);
    for (const key of [CUMBERLAND_COUNTY, AROOSTOOK_COUNTY, SOMERSET_COUNTY, KENNEBEC_COUNTY]) {
      expect(
        officesOf(r, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });

  it('district attorneys sit on their county unions', () => {
    const r = family('counties');
    // 30-A M.R.S. 254(4): one district attorney for Kennebec and Somerset Counties.
    expect(
      officeByTitle(r, KENNEBEC_COUNTY, 'District Attorney, Prosecutorial District 4').district_key,
    ).toBe('county_union:ME:me-prosecutorial-district-4');
    expect(r.expand.districts.map((d) => d.source_key)).toContain(
      'county_union:ME:me-prosecutorial-district-4',
    );
  });

  it('a town gets its select board and a plantation gets its assessors', () => {
    const r = family('municipal');
    // 30-A M.R.S. 2526(4)(A)(2): 3 when a town fixes no number; the moderator of 2524.
    expect(rows(r, APPLETON_TOWN).map((row) => [row[0], row[1], row[2], row[3]])).toEqual([
      ['Appleton town Moderator', 'township-officer', 1, false],
      ['Appleton town Select Board', 'township-board', 3, false],
    ]);
    // 30-A M.R.S. 7004: a clerk, 3 assessors, a treasurer and a collector of taxes, and the
    // moderator of its annual meeting.
    expect(
      rows(r, MATINICUS_ISLE_PLANTATION).map((row) => [row[0], row[1], row[2], row[3]]),
    ).toEqual([
      ['Matinicus Isle plantation Assessors', 'township-board', 3, false],
      ['Matinicus Isle plantation Clerk', 'township-officer', 1, false],
      ['Matinicus Isle plantation Collector of Taxes', 'township-officer', 1, false],
      ['Matinicus Isle plantation Moderator', 'township-officer', 1, false],
      ['Matinicus Isle plantation Treasurer', 'township-officer', 1, false],
    ]);
    // A city's council is its charter's: the typed placeholder office (5.6 rule 2).
    expect(rows(r, ROCKLAND_CITY).map((row) => [row[0], row[1], row[3]])).toEqual([
      ['Rockland city City Council', 'city-council', true],
    ]);
  });

  it('schools: each board sized by its own unit is a placeholder', () => {
    const r = family('schools');
    const view = (key: string) => rows(r, key).map((row) => [row[0], row[1], row[3]]);
    // 20-A M.R.S. 1251(1) and 1471(1) leave the boards' sizes to each unit (seat_count_known: false).
    expect(view(SAD_11)).toEqual([
      ['School Administrative District 11 Board of Directors', 'school-board', false],
    ]);
    expect(view(RSU_02)).toEqual([
      ['Regional School Unit 02 Board of Directors', 'school-board', false],
    ]);
    // 20-A M.R.S. 2302 and 2303: a town's committee of 3 the town may enlarge.
    expect(view(WINTHROP_SCHOOLS)).toEqual([['Winthrop School Committee', 'school-board', true]]);
    // 20-A M.R.S. 8452(5): the cooperative board is appointed.
    expect(officesOf(r, REGION_4_VOCATIONAL)).toEqual([]);
  });

  it('a charter district becomes a placeholder and an unclassified district gets one', () => {
    const r = family('special-districts');
    // 12 M.R.S. 101(1): three elected supervisors.
    expect(rows(r, CUMBERLAND_SWCD).map((row) => [row[1], row[2], row[3]])).toEqual([
      ['soil-water-conservation-board', 3, false],
    ]);
    // 30-A M.R.S. 4723(1)(A): housing commissioners are appointed.
    expect(officesOf(r, PORTLAND_HOUSING)).toEqual([]);
    // 35-A M.R.S. 6410: a water district's trustees are as its charter provides.
    expect(rows(r, YARMOUTH_WATER)).toEqual([
      [
        'Yarmouth Water District',
        'special-district-other',
        1,
        true,
        `county_approx:${YARMOUTH_WATER}`,
      ],
    ] as Row[]);
    // A village corporation on its classified governing board entry (seat_count_known: false).
    expect(rows(r, BUSTINS_ISLAND)).toEqual([
      [
        'Bustins Island Village Corporation Governing Board',
        'special-district-other',
        1,
        false,
        `county_approx:${BUSTINS_ISLAND}`,
      ],
    ] as Row[]);
  });

  it('elections follow the schedules', () => {
    const counties = family('counties');
    // 30-A M.R.S. 67(3): Cumberland's districts 3 to 5 in 2026, 1 and 2 in 2028.
    const elected2030 = [
      ['2030-06-11', 'primary', 'democratic'],
      ['2030-06-11', 'primary', 'green_independent'],
      ['2030-06-11', 'primary', 'libertarian'],
      ['2030-06-11', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(
      datesOf(counties, CUMBERLAND_COUNTY, 'Cumberland County Commissioner, District 3'),
    ).toEqual([...ELECTED_2026, ...elected2030]);
    expect(
      datesOf(counties, CUMBERLAND_COUNTY, 'Cumberland County Commissioner, District 1'),
    ).toEqual(ELECTED_2028);
    // Somerset's non-partisan districts: the general only (67(13): 3 to 5 in 2026).
    expect(datesOf(counties, SOMERSET_COUNTY, 'Somerset County Commissioner, District 4')).toEqual([
      ['2026-11-03', 'general', null],
      ['2030-11-05', 'general', null],
    ]);
    // No section read gives a sheriff's year: not known yet.
    expect(datesOf(counties, CUMBERLAND_COUNTY, 'Cumberland County Sheriff')).toEqual([]);
    // The judges of probate on the Secretary of State's cycle list: Cumberland 2026, York 2028,
    // Somerset 2028 on the general only.
    const courts = family('courts');
    expect(datesOf(courts, CUMBERLAND_COUNTY, 'Cumberland County Judge of Probate')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(datesOf(courts, YORK_COUNTY, 'York County Judge of Probate')).toEqual(ELECTED_2028);
    expect(datesOf(courts, SOMERSET_COUNTY, 'Somerset County Judge of Probate')).toEqual([
      ['2028-11-07', 'general', null],
    ]);
    // Town, school and district offices are elected on dates each sets (30-A M.R.S. 2528(3)(A),
    // 12 M.R.S. 101(1)): no election.
    const municipal = family('municipal');
    for (const key of [APPLETON_TOWN, MATINICUS_ISLE_PLANTATION, ROCKLAND_CITY]) {
      for (const office of officesOf(municipal, key)) {
        expect(electionsOf(municipal, office.slug), office.title).toEqual([]);
      }
    }
    for (const office of officesOf(family('schools'), SAD_11)) {
      expect(electionsOf(family('schools'), office.slug)).toEqual([]);
    }
    for (const office of officesOf(family('special-districts'), CUMBERLAND_SWCD)) {
      expect(electionsOf(family('special-districts'), office.slug)).toEqual([]);
    }
  });

  it('caucus parties get no election', () => {
    const r = family('party');
    const cumberland = r.expand.jurisdictions
      .filter((j) => j.source_key.startsWith('party:ME:23005:'))
      .map((j) => j.source_key)
      .sort();
    expect(cumberland).toEqual([
      'party:ME:23005:democratic',
      'party:ME:23005:green_independent',
      'party:ME:23005:libertarian',
      'party:ME:23005:republican',
    ]);
    // 21-A M.R.S. 321(2)(F): the state convention elects the county committee. 315: the members of
    // the party in a municipality determine how its committee is elected.
    const offices = officesOf(r, 'party:ME:23005:republican');
    expect(
      offices
        .map((o) => [o.title, o.office_type_id, o.party_selection])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    ).toEqual([
      [
        'Cumberland County Republican Party County Committee Member',
        'party-committee',
        'party_meeting',
      ],
      [
        'Cumberland County Republican Party Municipal Committee Member',
        'party-precinct-committee',
        null,
      ],
    ]);
    for (const office of offices) {
      expect(electionsOf(r, office.slug)).toEqual([]);
    }
  });

  it('every family run passes the expansion checks', () => {
    for (const [name, r] of runs) {
      expect(r.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual([]);
    }
  });
});

describe('Maine statute pass, merged', () => {
  // The seven families' fragments merged (D-950) and expanded with the composed module over each
  // family's saved units: one value each family's pass wrote, worked by hand from its fragment and
  // the cited sections of the Maine Revised Statutes and Constitution.
  const STATUTES = 'https://legislature.maine.gov/statutes/';
  const CONSTITUTION = 'https://legislature.maine.gov/doc/10674';
  const JANUARY_FIRST_NEXT_YEAR = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

  type PowerRow = [string, number, string | null];

  function powers(run: PilotRun, jurisdictionKey: string, title: string) {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  const ids = (found: ReturnType<typeof powers>): PowerRow[] =>
    found.map((p): PowerRow => [p.power_id, p.relevance, p.source_url]);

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

  it("statewide: the Governor's veto, appointments, and January term start", () => {
    const r = family('statewide');
    // Me. Const. art. IV, pt. 3, sec. 2; art. V, pt. 1, sec. 8; 4 M.R.S. 157; 35-A M.R.S. 105;
    // 24-A M.R.S. 201; 26 M.R.S. 1401-A and 979-A; 20-A M.R.S. 401; 5 M.R.S. 17102.
    expect(ids(powers(r, STATE, 'Governor of Maine'))).toEqual([
      ['bail-and-sentencing', 1, CONSTITUTION],
      ['housing-court', 1, `${STATUTES}4/title4sec157.html`],
      ['insurance-rate-review', 1, `${STATUTES}24-A/title24-Asec201.html`],
      ['labor-law-enforcement', 1, `${STATUTES}26/title26sec1401-A.html`],
      ['pension-investment', 1, `${STATUTES}5/title5sec17102.html`],
      ['public-employee-bargaining', 2, `${STATUTES}26/title26sec979-A.html`],
      ['state-education-policy', 1, `${STATUTES}20-A/title20-Asec401.html`],
      ['state-legislation', 2, CONSTITUTION],
      ['utility-rates', 1, `${STATUTES}35-A/title35-Asec105.html`],
    ]);
    // Me. Const. art. V, pt. 1, sec. 2: first Wednesday after the first Tuesday of January (on or
    // after January 2); elected in 2026, in office on 6 January 2027.
    const govStart = entry(r, 'governor').term_start;
    expect(govStart?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'wed',
      year_offset: 1,
    });
    expect(govStart?.source_url).toBe(CONSTITUTION);
    expect(govStart === null ? null : termStartDate(govStart.value, 2026)).toBe('2027-01-06');
  });

  it('counties: the sheriff directs the department and takes office on 1 January', () => {
    const r = family('counties');
    // 30-A M.R.S. 401(1): the type's one default, now quoted.
    expect(
      powers(r, CUMBERLAND_COUNTY, 'Cumberland County Sheriff').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([
      [
        'jail-and-patrol',
        3,
        `${STATUTES}30-A/title30-Asec401.html`,
        "The sheriff shall act as the chief county law enforcement officer and is responsible for administering and directing the sheriff's department as authorized by the county budget.",
      ],
    ]);
    // Me. Const. art. IX, sec. 10: elected 3 November 2026, in office from 1 January 2027.
    const start = entry(r, 'sheriff').term_start;
    expect(start?.value).toEqual(JANUARY_FIRST_NEXT_YEAR);
    expect(start?.source_url).toBe(CONSTITUTION);
    expect(start === null ? null : termStartDate(start.value, 2026)).toBe('2027-01-01');
    const commissioners = r.template.template.government_types
      .flatMap((g) => g.offices)
      .filter((o) => o.key.includes('-commissioner-district-'));
    expect(commissioners).toHaveLength(60);
    for (const commissioner of commissioners) {
      expect(commissioner.term_start?.value, commissioner.key).toEqual(JANUARY_FIRST_NEXT_YEAR);
      expect(commissioner.term_start?.citation, commissioner.key).toBe('30-A M.R.S. §63');
    }
  });

  it("municipal: a town's select board holds the municipal officers' powers", () => {
    const r = family('municipal');
    // 30-A M.R.S. 4301, 2671 and 5706; 36 M.R.S. 703 and 841; 23 M.R.S. 2701; 21-A M.R.S. 503-A
    // and 631-A. The township-board type has no national default.
    expect(ids(powers(r, APPLETON_TOWN, 'Appleton town Select Board'))).toEqual([
      ['assessment-appeals', 2, `${STATUTES}36/title36sec841.html`],
      ['election-administration', 2, `${STATUTES}21-A/title21-Asec631-A.html`],
      ['local-transport-funding', 2, `${STATUTES}23/title23sec2701.html`],
      ['police-jail-budget', 2, `${STATUTES}30-A/title30-Asec2671.html`],
      ['poll-worker-appointments', 3, `${STATUTES}21-A/title21-Asec503-A.html`],
      ['property-assessment', 2, `${STATUTES}36/title36sec703.html`],
      ['public-employee-bargaining', 2, `${STATUTES}30-A/title30-Asec2671.html`],
      ['public-fund-investment', 2, `${STATUTES}30-A/title30-Asec5706.html`],
      ['zoning-land-use', 2, `${STATUTES}30-A/title30-Asec4301.html`],
    ]);
    // 21-A M.R.S. 505: the clerk's compensation "as determined by the municipal officers".
    expect(entry(r, 'plantation-clerk').pay).toEqual({ local: true });
    expect(ids(powers(r, MATINICUS_ISLE_PLANTATION, 'Matinicus Isle plantation Clerk'))).toEqual([
      ['election-administration', 2, `${STATUTES}21-A/title21-Asec505.html`],
    ]);
  });

  it('schools: the SAD board elects the superintendent; its $25 a meeting cap waits on a board size', async () => {
    const r = family('schools');
    // 20-A M.R.S. 1051(2), 1310(1) and 13201(1).
    expect(
      entry(r, 'sad-board-of-directors').powers.map((p) => [p.power, p.relevance, p.source_url]),
    ).toEqual([
      ['school-governance', 3, `${STATUTES}20-A/title20-Asec1051.html`],
      ['property-tax-levy', 2, `${STATUTES}20-A/title20-Asec1310.html`],
      ['public-employee-bargaining', 2, `${STATUTES}20-A/title20-Asec13201.html`],
    ]);
    // Each unit sizes its own board (seat_count_known: false), so the statutory powers expand.
    const board = officeByTitle(r, SAD_11, 'School Administrative District 11 Board of Directors');
    expect(board.placeholder).toBe(false);
    expect(
      r.expand.officePowers
        .filter((p) => p.office_key === board.slug)
        .map((p) => [p.power_id, p.relevance, p.source_url]),
    ).toEqual([
      ['property-tax-levy', 2, `${STATUTES}20-A/title20-Asec1310.html`],
      ['public-employee-bargaining', 2, `${STATUTES}20-A/title20-Asec13201.html`],
      ['school-governance', 3, `${STATUTES}20-A/title20-Asec1051.html`],
    ]);
    // 20-A M.R.S. 1251(4) and 1471(3): the statute pay file's maxima, joined as stage 4 joins them.
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const file = await readStatutePayFile(
      join(repoRoot(), 'data', 'pay', 'statutes', 'me.yaml'),
      officeTypeIds,
    );
    expect(
      file.entries.map((e) => [e.key, e.pay, e.pay_max?.amount_cents, e.pay_max?.period]),
    ).toEqual([
      ['me-sad-directors', null, 2500, 'meeting'],
      ['me-rsu-directors', null, 2500, 'meeting'],
    ]);
    const statute: StatutePayRow[] = file.entries.map((row) => ({
      ...row,
      state: 'ME',
      grounded: {
        pay_max: { grounded: true, checked_at: NOW.toISOString(), reason: 'grounded' as const },
      },
    }));
    const joined = (key: string, unitName: string, title: string, placeholder: boolean) => {
      const office = officeByTitle(r, key, title);
      const pay = officePay({
        office: {
          source_key: office.slug,
          jurisdiction_key: key,
          jurisdiction_kind: 'school_district',
          special_district_function: null,
          unit_name: unitName,
          population: null,
          office_type_id: office.office_type_id,
          title,
          placeholder,
        },
        template: [],
        county: null,
        inputs: { register: [], statute },
        now: NOW,
      });
      return [
        pay.columns.pay_kind,
        pay.columns.pay_max_cents,
        pay.columns.pay_max_period,
        pay.meta['pay_max_cents']?.source_url ?? null,
      ];
    };
    const SAD_TITLE = 'School Administrative District 11 Board of Directors';
    const RSU_TITLE = 'Regional School Unit 02 Board of Directors';
    // As the placeholder it is today, the office takes no maximum.
    expect(joined(SAD_11, 'School Administrative District 11', SAD_TITLE, true)).toEqual([
      null,
      null,
      null,
      null,
    ]);
    // As an ordinary office (once a sourced board size makes it one), each unit takes its own
    // statute's maximum and no pay; a town's school committee takes neither.
    expect(joined(SAD_11, 'School Administrative District 11', SAD_TITLE, false)).toEqual([
      null,
      2500,
      'meeting',
      `${STATUTES}20-A/title20-Asec1251.html`,
    ]);
    expect(joined(RSU_02, 'Regional School Unit 02', RSU_TITLE, false)).toEqual([
      null,
      2500,
      'meeting',
      `${STATUTES}20-A/title20-Asec1471.html`,
    ]);
    expect(joined(WINTHROP_SCHOOLS, 'Winthrop', 'Winthrop School Committee', false)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('special districts: the supervisors conserve soil and water, at pay their board sets', () => {
    const r = family('special-districts');
    // 12 M.R.S. 6(6): the supervisors' comprehensive plans.
    expect(
      powers(
        r,
        CUMBERLAND_SWCD,
        'Cumberland County Soil and Water Conservation District Board of Supervisors',
      ).map((p) => [p.power_id, p.relevance, p.source_url, p.quote]),
    ).toEqual([
      [
        'soil-water-conservation',
        3,
        `${STATUTES}12/title12sec6.html`,
        'To develop comprehensive plans for the conservation of soil resources, for the control and prevention of soil erosion, and for flood prevention or the conservation, development, utilization and disposal of water within the district',
      ],
    ]);
    expect(entry(r, 'swcd-supervisors').pay).toEqual({ local: true });
  });

  it('courts: a judge of probate takes office on 1 January and carries statutory probate powers', () => {
    const r = family('courts');
    // 4 M.R.S. 301: "they enter upon the discharge of their duties on the first day of January
    // following their election"; Cumberland's judge is elected in 2026.
    const start = entry(r, 'cumberland-judge-of-probate').term_start;
    expect(start?.value).toEqual(JANUARY_FIRST_NEXT_YEAR);
    expect(start?.source_url).toBe(`${STATUTES}4/title4sec301.html`);
    expect(start === null ? null : termStartDate(start.value, 2026)).toBe('2027-01-01');
    // 4 M.R.S. § 201 (contempt authority) and § 252 (equity jurisdiction over estates, wills and
    // trusts) replace the trial-judge national defaults.
    expect(
      powers(r, CUMBERLAND_COUNTY, 'Cumberland County Judge of Probate').map((p) => [
        p.power_id,
        p.relevance,
        p.quote,
      ]),
    ).toEqual([
      [
        'bail-and-sentencing',
        1,
        'Courts of probate are courts of record. Each shall have an official seal, of which the register shall have the custody. They may issue any process necessary for the discharge of their official duties and punish for contempt of their authority.',
      ],
      [
        'public-fund-investment',
        1,
        'The courts of probate shall have jurisdiction in equity, concurrent with the Superior Court, of all cases and matters relating to the administration of the estates of deceased persons, to wills and to trusts which are created by will or other written instrument.',
      ],
    ]);
  });

  it('party: the committees keep their terms to the party and the caucus nomination rule', () => {
    const r = family('party');
    // 21-A M.R.S. 315 and 322(3): terms are the party's and its bylaws'.
    expect(
      r.template.template.party_committee.offices.map((o) => [o.key, o.term_start ?? null]),
    ).toEqual([
      ['municipal-committee-member', null],
      ['county-committee-member', null],
    ]);
    // 21-A M.R.S. 321(2)(F).
    const member = officeByTitle(
      r,
      CUMBERLAND_PARTY,
      'Cumberland County Republican Party County Committee Member',
    );
    expect(member.eligibility?.map((e) => [e.kind, e.source_url])).toEqual([
      ['other', `${STATUTES}21-A/title21-Asec321.html`],
    ]);
  });
});
