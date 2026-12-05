// Maine's template, the folder data/templates/me/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the Maine rules module's schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { meRules } from '@citizenrun/rules/states/me';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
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
    expect(datesOf(r, STATE, 'Governor of Maine')).toEqual(ELECTED_2026);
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
    // 20-A M.R.S. 1251(1) and 1471(1) leave the boards' sizes to each unit.
    expect(view(SAD_11)).toEqual([
      ['School Administrative District 11 Board of Directors', 'school-board', true],
    ]);
    expect(view(RSU_02)).toEqual([
      ['Regional School Unit 02 Board of Directors', 'school-board', true],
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
    // A village corporation no block classifies.
    expect(rows(r, BUSTINS_ISLAND)).toEqual([
      [
        'Bustins Island Village Corporation',
        'special-district-other',
        1,
        true,
        `county_approx:${BUSTINS_ISLAND}`,
      ],
    ] as Row[]);
  });

  it('elections follow the schedules', () => {
    const counties = family('counties');
    // 30-A M.R.S. 67(3): Cumberland's districts 3 to 5 in 2026, 1 and 2 in 2028.
    expect(
      datesOf(counties, CUMBERLAND_COUNTY, 'Cumberland County Commissioner, District 3'),
    ).toEqual(ELECTED_2026);
    expect(
      datesOf(counties, CUMBERLAND_COUNTY, 'Cumberland County Commissioner, District 1'),
    ).toEqual(ELECTED_2028);
    // Somerset's non-partisan districts: the general only (67(13): 3 to 5 in 2026).
    expect(datesOf(counties, SOMERSET_COUNTY, 'Somerset County Commissioner, District 4')).toEqual([
      ['2026-11-03', 'general', null],
    ]);
    // No section read gives a sheriff's year: not known yet.
    expect(datesOf(counties, CUMBERLAND_COUNTY, 'Cumberland County Sheriff')).toEqual([]);
    // The judges of probate on the Secretary of State's cycle list: Cumberland 2026, York 2028,
    // Somerset 2028 on the general only.
    const courts = family('courts');
    expect(datesOf(courts, CUMBERLAND_COUNTY, 'Cumberland County Judge of Probate')).toEqual(
      ELECTED_2026,
    );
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
    // 21-A M.R.S. 311(5) and 321(2)(F): the municipal committees chosen at caucus and the county
    // committee from their nominees.
    const offices = officesOf(r, 'party:ME:23005:republican');
    expect(
      offices
        .map((o) => [o.title, o.office_type_id, o.party_selection])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    ).toEqual([
      ['Cumberland County Republican Party County Committee Member', 'party-committee', 'caucus'],
      [
        'Cumberland County Republican Party Municipal Committee Member',
        'party-precinct-committee',
        'caucus',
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
