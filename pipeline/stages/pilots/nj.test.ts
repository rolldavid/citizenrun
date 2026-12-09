// New Jersey's template, the folder data/templates/nj/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the New Jersey rules module's schedules: the
// primary is held on the Tuesday next after the first Monday in June (N.J.S.A. 19:2-1; June 10 in
// 2025 alone, P.L.2024, c.107), the general election on the Tuesday next after the first Monday in
// November; a party candidate's petition is due by 4 p.m. on the 71st day before the primary
// (§ 19:23-14), a direct-nomination petition by 4 p.m. on the primary's day (§ 19:13-9); the annual
// school election is the third Tuesday in April, its petitions due on the 50th day before (§ 19:60-1,
// 19:60-7); the fire district election is the third Saturday in February, its petitions due 29 days
// before (N.J.S.A. 40A:14-72(a), 40A:14-71(a)). The window runs from 400 days before 8 December 2026
// (3 November 2025) to 1,095 days after it (7 December 2029). Stage 2 ran before the state had a
// template, so its refs carry no schedule; the statewide run gives four of them what stage 2 gives a
// ref from the template's legislature and federal entries, written by hand.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { njRules } from '@citizenrun/rules/states/nj';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nj');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nj');
/** Each family's saved units, by the folder that holds them. The courts family saved none. */
const CAPTURES = {
  statewide: 'statewide',
  counties: 'counties',
  municipal: 'municipal',
  schools: 'schools',
  'special-districts': join('special-districts', 'units'),
  party: 'party',
} as const;
type Capture = keyof typeof CAPTURES;

const STATE = 'state:NJ';
const STATE_DISTRICT = 'tiger:state:34';
const ESSEX = 'census:109037';
const BERGEN = 'census:170097';
const HUDSON = 'census:170102';
const WARREN = 'census:208755'; // a county whose board's size was not read
const NEWARK = 'census:130835'; // a city on the city default
const EAST_NEWARK = 'census:170177'; // a borough on the borough default
const KEARNY = 'census:170179'; // a town on the town default
const PRINCETON = 'census:170189'; // no kind word in its name: the placeholder entry
const WEEHAWKEN = 'census:170298'; // a township
const PATERSON = 'census:184046'; // a cited exception
const JERSEY_CITY = 'census:193734'; // a cited exception
const TRENTON_SCHOOLS = 'census:109097';
const FREEHOLD_REGIONAL = 'census:181340';
const MERCER_COLLEGE = 'census:121358'; // no type matches: step 3's placeholder
const WALL_FIRE = 'census:152402';
const TWO_RIVERS = 'census:130972'; // an unclassified special district
const FREEHOLD_SOIL = 'census:130969'; // appointed: no office
const BAYSHORE_SEWERAGE = 'census:130978'; // appointed: no office
const WESTERN_MONMOUTH_UA = 'census:130979'; // appointed: no office

/** What stage 2 gives a ref from the template (PIPE-known-bodies), by district, written by hand. */
const FROM_TEMPLATE: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Every Senate district: group A, every second year from 2023, no term of its own; the years
  // come from the nj_senate schedule (N.J. Const. art. IV, § II, ¶ 1).
  'tiger:sldu:34001': {
    schedule: 'nj_senate',
    track_set: 'nj_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2023 }],
    stagger_group: 'A',
    term_years: null,
  },
  // Every Assembly district: two members together, every odd year (art. IV, § II, ¶ 4).
  'tiger:sldl:34001': {
    schedule: 'nj_assembly',
    track_set: 'nj_partisan',
    partisan: true,
    stagger: [{ group: 'A', seats: 2, every: 2, first: 2023 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:3401': { schedule: 'nj_federal', track_set: 'nj_partisan', partisan: true },
};

type Row = [string, string, number, boolean, string];
type TrackRow = [string, string | null, string | null];
type ElectionRow = [string, string, string | null, TrackRow[]];

const runs = new Map<Capture, PilotRun>();
/** The saved units' jurisdiction keys, by capture. */
const savedUnits = new Map<Capture, ReadonlySet<string>>();
let statewideRefs: readonly OfficeRefRow[] = [];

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

function electionsOfSlug(run: PilotRun, slug: string): ElectionRow[] {
  return electionsOf(run, slug)
    .map((e): ElectionRow => [
      e.election_date,
      e.kind,
      e.party,
      tracksOf(run, e.source_key).map((t): TrackRow => [t.track, t.opens_on, t.closes_on]),
    ])
    .sort(byFirst);
}

/** Each election of the office with its tracks: kind, the opening day and the closing day. */
function elections(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  return electionsOfSlug(run, officeByTitle(run, jurisdictionKey, title).slug);
}

/** A partisan office's year: both parties' primaries and the general. */
function partisanYear(primary: string, general: string, petition: string): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic', [['party_primary', null, petition]]],
    [primary, 'primary', 'republican', [['party_primary', null, petition]]],
    [general, 'general', null, [['independent', null, primary]]],
  ];
}

// 2025: only the general of 4 November is in the window; its direct-nomination petitions were due
// on the primary's day, moved to 10 June by P.L.2024, c.107.
const G2025: ElectionRow[] = [
  ['2025-11-04', 'general', null, [['independent', null, '2025-06-10']]],
];
// 2026: the first Monday in June is the 1st, so the primary is 2 June; the 71st day before it is
// Monday 23 March; the general is 3 November.
const Y2026 = partisanYear('2026-06-02', '2026-11-03', '2026-03-23');
// 2027: the primary 8 June (first Monday the 7th), petitions Monday 29 March, the general 2 November.
const Y2027 = partisanYear('2027-06-08', '2027-11-02', '2027-03-29');
// 2028: the primary 6 June, petitions Monday 27 March, the general 7 November.
const Y2028 = partisanYear('2028-06-06', '2028-11-07', '2028-03-27');
// 2029: the primary 5 June, petitions Monday 26 March, the general 6 November.
const Y2029 = partisanYear('2029-06-05', '2029-11-06', '2029-03-26');

beforeAll(async () => {
  for (const [name, folder] of Object.entries(CAPTURES) as [Capture, string][]) {
    const loaded = await loadPilotUnits(join(FIXTURE, folder));
    savedUnits.set(name, new Set(loaded.jurisdictions.map((j) => j.source_key)));
    let units = loaded;
    if (name === 'statewide') {
      statewideRefs = loaded.knownRefs.map((ref) => {
        const own = FROM_TEMPLATE[ref.district_key];
        if (own !== undefined) {
          return { ...ref, ...own };
        }
        // The two U.S. Senate seats: class 2 elected in 2026, class 1 in 2024 and 2030.
        if (ref.office_type_id === 'us-senate') {
          return { ...ref, schedule: 'nj_federal', track_set: 'nj_partisan', partisan: true };
        }
        return ref;
      });
      units = { ...loaded, knownRefs: statewideRefs };
    }
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: njRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

function refSlug(districtKey: string, officeTypeId: string, first?: number): string {
  const found = statewideRefs.filter(
    (r) =>
      r.district_key === districtKey &&
      r.office_type_id === officeTypeId &&
      (first === undefined || r.stagger[0]?.first === first),
  );
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one ref on ${districtKey}, got ${String(found.length)}`);
  }
  return only.slug;
}

describe('New Jersey, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'NJ',
      officeTypeIds,
      powerIds,
      rules: njRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'NJ',
      'New Jersey',
      'nj',
    ]);
    expect(template.notes).toContain('nj_senate');
    expect(template.government_types.map((g) => [g.key, g.kind, g.offices.length])).toEqual([
      ['county', 'county', 20],
      ['city', 'city', 14],
      ['township', 'township', 1],
      ['school-district', 'school_district', 1],
    ]);
    // Both chambers on one group elected every second year from 2023: the Senate's years come from
    // the nj_senate schedule (its term is null), the Assembly's two members are elected together.
    expect(
      template.legislature.map((c) => [
        c.office_type,
        c.district_groups.map((g) => [g.group, g.districts, g.every, g.first]),
        c.term_years?.value ?? null,
      ]),
    ).toEqual([
      ['state-senate', [['A', 'all', 2, 2023]], null],
      ['state-house', [['A', 'all', 2, 2023]], 2],
    ]);
    const assembly = template.legislature.find((c) => c.office_type === 'state-house');
    expect([
      assembly?.seats_per_district?.count.value,
      assembly?.seats_per_district?.arrangement,
    ]).toEqual([2, 'together']);
    // Statewide: the Governor, the Lieutenant Governor and three retirement boards' member seats.
    expect(template.statewide.map((e) => [e.key, e.office_type])).toEqual([
      ['governor', 'governor'],
      ['lieutenant-governor', 'statewide-executive-other'],
      ['pers-member-trustees', 'pension-board'],
      ['tpaf-teacher-trustees', 'pension-board'],
      ['pfrs-member-trustees', 'pension-board'],
    ]);
    expect(template.county_pay).toBe('local');
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect([
      template.party_committee.selection.value,
      template.party_committee.unit,
      template.party_committee.parties,
      template.party_committee.offices.map((o) => [o.key, o.office_type, o.placeholder]),
    ]).toEqual([
      'primary_ballot',
      'precinct',
      ['democratic', 'republican'],
      [['county-committee-member', 'party-precinct-committee', true]],
    ]);
    // The bodies each unit sets with no default (08 section 5.6 rule 2): the county board's size,
    // the governing body of a municipality with no kind word in its name, the township committee.
    const placeholders = template.government_types.flatMap((g) =>
      g.offices.filter((o) => o.placeholder === true).map((o) => [g.key, o.key, o.office_type]),
    );
    expect(placeholders).toEqual([
      ['county', 'county-commission-placeholder', 'county-commission'],
      ['city', 'municipal-governing-body', 'city-council'],
      ['township', 'township-committee', 'township-board'],
    ]);
    // The fire districts are the only elected special-district block.
    expect(template.special_districts.map((s) => [s.key, s.elected.value])).toEqual([
      ['fire-district', true],
      ['utilities-authority', false],
      ['soil-conservation-district', false],
      ['sewerage-authority', false],
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('NJ')).toBe(njRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the Governor and Lieutenant Governor, and the retirement boards' member seats.
    expect(rows(capture('statewide'), STATE)).toEqual([
      ['Governor of New Jersey', 'governor', 1, false, STATE_DISTRICT],
      ['Lieutenant Governor of New Jersey', 'statewide-executive-other', 1, false, STATE_DISTRICT],
      [
        "Police and Firemen's Retirement System Board of Trustees, members elected by the members and retirees of the system",
        'pension-board',
        3,
        false,
        STATE_DISTRICT,
      ],
      [
        "Public Employees' Retirement System Board of Trustees, members elected by the members of the system",
        'pension-board',
        6,
        false,
        STATE_DISTRICT,
      ],
      [
        "Teachers' Pension and Annuity Fund Board of Trustees, teacher members elected by the members of the fund",
        'pension-board',
        3,
        false,
        STATE_DISTRICT,
      ],
    ]);

    // Counties: Bergen's seven commissioners at large and its county executive; Essex's five
    // commissioners by district and four at large, its executive and registrar of deeds; Hudson's
    // executive and registrar with the board's placeholder entry; Warren on the placeholder entry.
    // Every county elects its clerk, sheriff and surrogate (N.J. Const. art. VII, § II, ¶ 2).
    const row =
      (county: string, district: string) =>
      (title: string, type: string): Row => [`${county} County ${title}`, type, 1, false, district];
    const bergen = row('Bergen', 'tiger:county:34003');
    expect(rows(capture('counties'), BERGEN)).toEqual([
      [
        'Bergen County Board of County Commissioners',
        'county-commission',
        7,
        false,
        'tiger:county:34003',
      ],
      bergen('Clerk', 'county-clerk'),
      bergen('Executive', 'county-executive'),
      bergen('Sheriff', 'sheriff'),
      bergen('Surrogate', 'county-row-other'),
    ]);
    const essex = row('Essex', 'tiger:county:34013');
    expect(rows(capture('counties'), ESSEX)).toEqual([
      ...[1, 2, 3, 4, 5].map((n): Row => [
        'Essex County Board of County Commissioners',
        'county-commission',
        1,
        false,
        `parent_fallback:${ESSEX}:district-${String(n)}`,
      ]),
      [
        'Essex County Board of County Commissioners',
        'county-commission',
        4,
        false,
        'tiger:county:34013',
      ],
      essex('Clerk', 'county-clerk'),
      essex('Executive', 'county-executive'),
      essex('Registrar of Deeds', 'county-row-other'),
      essex('Sheriff', 'sheriff'),
      essex('Surrogate', 'county-row-other'),
    ]);
    const hudson = row('Hudson', 'tiger:county:34017');
    expect(rows(capture('counties'), HUDSON)).toEqual([
      [
        'Hudson County Board of County Commissioners',
        'county-commission',
        1,
        true,
        'tiger:county:34017',
      ],
      hudson('Clerk', 'county-clerk'),
      hudson('Executive', 'county-executive'),
      hudson('Registrar of Deeds', 'county-row-other'),
      hudson('Sheriff', 'sheriff'),
      hudson('Surrogate', 'county-row-other'),
    ]);
    const warren = row('Warren', 'tiger:county:34041');
    expect(rows(capture('counties'), WARREN)).toEqual([
      [
        'Warren County Board of County Commissioners',
        'county-commission',
        1,
        true,
        'tiger:county:34041',
      ],
      warren('Clerk', 'county-clerk'),
      warren('Sheriff', 'sheriff'),
      warren('Surrogate', 'county-row-other'),
    ]);

    // Municipal: a city on the city default (the mayor, one member at large and three members in
    // each of two wards), a borough (the mayor and six members at large), a town (the mayor and two
    // members in each of four wards), the two cited exceptions on their charters only, Princeton on
    // the governing-body placeholder entry and a township on the committee placeholder entry.
    expect(rows(capture('municipal'), NEWARK)).toEqual([
      ['Newark city Council Member at Large', 'city-council', 1, false, 'tiger:place:3451000'],
      ...[1, 2].map((n): Row => [
        `Newark city Council Member, Ward ${String(n)}`,
        'city-council',
        3,
        false,
        `parent_fallback:${NEWARK}:ward-${String(n)}`,
      ]),
      ['Newark city Mayor', 'mayor', 1, false, 'tiger:place:3451000'],
    ]);
    expect(rows(capture('municipal'), EAST_NEWARK)).toEqual([
      ['East Newark borough Council', 'city-council', 6, false, 'tiger:place:3419360'],
      ['East Newark borough Mayor', 'mayor', 1, false, 'tiger:place:3419360'],
    ]);
    expect(rows(capture('municipal'), KEARNY)).toEqual([
      ...[1, 2, 3, 4].map((n): Row => [
        `Kearny town Council Member, Ward ${String(n)}`,
        'city-council',
        2,
        false,
        `parent_fallback:${KEARNY}:ward-${String(n)}`,
      ]),
      ['Kearny town Mayor', 'mayor', 1, false, 'tiger:place:3436510'],
    ]);
    for (const [key, name, place, wards] of [
      [JERSEY_CITY, 'Jersey City city', 'tiger:place:3436000', ['a', 'b', 'c', 'd', 'e', 'f']],
      [PATERSON, 'Paterson city', 'tiger:place:3457000', ['1', '2', '3', '4', '5', '6']],
    ] as const) {
      expect(rows(capture('municipal'), key)).toEqual([
        [`${name} Council Member at Large`, 'city-council', 3, false, place],
        ...wards.map((w): Row => [
          `${name} Council Member, Ward ${w.toUpperCase()}`,
          'city-council',
          1,
          false,
          `parent_fallback:${key}:ward-${w}`,
        ]),
        [`${name} Mayor`, 'mayor', 1, false, place],
      ]);
    }
    expect(rows(capture('municipal'), PRINCETON)).toEqual([
      ['Princeton Governing Body', 'city-council', 1, true, 'tiger:place:3460900'],
    ]);
    expect(rows(capture('municipal'), WEEHAWKEN)).toEqual([
      [
        'Weehawken township Township Committee',
        'township-board',
        1,
        true,
        'tiger:cousub:3401777930',
      ],
    ]);

    // Schools: a board of nine on the elected-board default (N.J.S.A. 18A:12-11), and a county
    // college no type matches on step 3's placeholder.
    expect(rows(capture('schools'), TRENTON_SCHOOLS)).toEqual([
      [
        'Trenton City School District Board of Education',
        'school-board',
        9,
        false,
        'tiger:unsd:3416290',
      ],
    ]);
    expect(rows(capture('schools'), FREEHOLD_REGIONAL)).toEqual([
      [
        'Freehold Regional School District Board of Education',
        'school-board',
        9,
        false,
        'tiger:scsd:3405610',
      ],
    ]);
    expect(rows(capture('schools'), MERCER_COLLEGE)).toEqual([
      [
        'Mercer County Community College',
        'school-board',
        1,
        true,
        `parent_fallback:${MERCER_COLLEGE}:all`,
      ],
    ]);

    // Special districts: five fire commissioners (40A:14-70(a)); an unclassified authority on step
    // 3's placeholder; the appointed soil conservation district, sewerage authority and utilities
    // authority with no office.
    expect(rows(capture('special-districts'), WALL_FIRE)).toEqual([
      [
        'Wall Township Fire District 1 Board of Fire Commissioners',
        'fire-district-board',
        5,
        false,
        `county_approx:${WALL_FIRE}`,
      ],
    ]);
    expect(rows(capture('special-districts'), TWO_RIVERS)).toEqual([
      [
        'Two Rivers Water Reclamation Authority',
        'special-district-other',
        1,
        true,
        `county_approx:${TWO_RIVERS}`,
      ],
    ]);
    for (const key of [FREEHOLD_SOIL, BAYSHORE_SEWERAGE, WESTERN_MONMOUTH_UA]) {
      expect(savedUnits.get('special-districts')?.has(key), key).toBe(true);
      expect(rows(capture('special-districts'), key), key).toEqual([]);
    }

    // Party: the county committee members of each county and party, on the primary ballot
    // (N.J.S.A. 19:5-3), one placeholder office per county and party.
    for (const [county, name] of [
      ['34033', 'Salem'],
      ['34037', 'Sussex'],
    ] as const) {
      for (const party of ['democratic', 'republican'] as const) {
        const key = `party:NJ:${county}:${party}`;
        const label = party === 'democratic' ? 'Democratic' : 'Republican';
        expect(rows(capture('party'), key), key).toEqual([
          [
            `${name} County ${label} Party County Committee Member`,
            'party-precinct-committee',
            1,
            true,
            `county_approx:${key}`,
          ],
        ]);
        expect(officesOf(capture('party'), key)[0]?.party_selection).toBe('primary_ballot');
      }
    }
  });

  it('no judge office: New Jersey elects none', () => {
    for (const [name, run] of runs) {
      const types = new Set(run.expand.offices.map((o) => o.office_type_id));
      for (const type of ['state-appellate-judge', 'trial-judge', 'justice-of-the-peace']) {
        expect(types.has(type), `${name}: ${type}`).toBe(false);
      }
    }
  });

  it('elections follow the schedules', () => {
    // The Governor in 2025 and 2029 (art. XI, § III, ¶ 1); the Lieutenant Governor at the general
    // only, filing nothing; the retirement boards with no public contest.
    const statewide = capture('statewide');
    expect(elections(statewide, STATE, 'Governor of New Jersey')).toEqual([...G2025, ...Y2029]);
    expect(elections(statewide, STATE, 'Lieutenant Governor of New Jersey')).toEqual([
      ['2025-11-04', 'general', null, []],
      ['2029-11-06', 'general', null, []],
    ]);
    for (const o of officesOf(statewide, STATE).filter(
      (x) => x.office_type_id === 'pension-board',
    )) {
      expect(electionsOf(statewide, o.slug), o.title).toEqual([]);
    }
    // The Senate in 2027 only of the window: the Constitution's decade from 2021 elects every seat
    // in 2021 (two years), 2023 and 2027 (four years each), then 2031.
    expect(electionsOfSlug(statewide, refSlug('tiger:sldu:34001', 'state-senate'))).toEqual(Y2027);
    // The Assembly every odd year: the 2025 general, 2027 and 2029; none in 2026 or 2028.
    expect(electionsOfSlug(statewide, refSlug('tiger:sldl:34001', 'state-house'))).toEqual([
      ...G2025,
      ...Y2027,
      ...Y2029,
    ]);
    // The House every even year. The class 2 Senate seat in 2026, and, its next regular general
    // being beyond the window, that general too (D-940): 2 November 2032, the direct-nomination
    // petitions due on the primary's day, 8 June 2032. Class 1, next elected in 2030, gets only that
    // general: 5 November 2030, the petitions due on 4 June 2030.
    expect(electionsOfSlug(statewide, refSlug('tiger:cd:3401', 'us-house'))).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    expect(electionsOfSlug(statewide, refSlug(STATE_DISTRICT, 'us-senate', 2026))).toEqual([
      ...Y2026,
      ['2032-11-02', 'general', null, [['independent', null, '2032-06-08']]],
    ]);
    expect(electionsOfSlug(statewide, refSlug(STATE_DISTRICT, 'us-senate', 2024))).toEqual([
      ['2030-11-05', 'general', null, [['independent', null, '2030-06-04']]],
    ]);

    // Bergen's commissioners: staggered three-year terms, so some seats every year from the 2025
    // general on; the borough council and the township committee the same at the November general.
    const everyYear = [...G2025, ...Y2026, ...Y2027, ...Y2028, ...Y2029];
    expect(
      elections(capture('counties'), BERGEN, 'Bergen County Board of County Commissioners'),
    ).toEqual(everyYear);
    expect(elections(capture('municipal'), EAST_NEWARK, 'East Newark borough Council')).toEqual(
      everyYear,
    );
    expect(
      elections(capture('municipal'), WEEHAWKEN, 'Weehawken township Township Committee'),
    ).toEqual(everyYear);
    // The offices whose year no entry carries have no election (D-923): the county officers, the
    // executives, the mayors and the councils by ward.
    for (const title of [
      'Bergen County Clerk',
      'Bergen County Executive',
      'Bergen County Sheriff',
    ]) {
      expect(elections(capture('counties'), BERGEN, title), title).toEqual([]);
    }
    expect(elections(capture('municipal'), NEWARK, 'Newark city Mayor')).toEqual([]);

    // The annual school election, the third Tuesday in April, petitions on the 50th day before:
    // 21 April 2026 (2 March), 20 April 2027 (1 March), 18 April 2028 (28 February, a leap year)
    // and 17 April 2029 (26 February).
    expect(
      elections(
        capture('schools'),
        TRENTON_SCHOOLS,
        'Trenton City School District Board of Education',
      ),
    ).toEqual([
      ['2026-04-21', 'general', null, [['nonpartisan', null, '2026-03-02']]],
      ['2027-04-20', 'general', null, [['nonpartisan', null, '2027-03-01']]],
      ['2028-04-18', 'general', null, [['nonpartisan', null, '2028-02-28']]],
      ['2029-04-17', 'general', null, [['nonpartisan', null, '2029-02-26']]],
    ]);
    // The fire district election, the third Saturday in February, petitions 29 days before: 21
    // February 2026 (23 January), 20 February 2027 (22 January), 19 February 2028 (21 January) and
    // 17 February 2029 (19 January).
    expect(
      elections(
        capture('special-districts'),
        WALL_FIRE,
        'Wall Township Fire District 1 Board of Fire Commissioners',
      ),
    ).toEqual([
      ['2026-02-21', 'general', null, [['nonpartisan', null, '2026-01-23']]],
      ['2027-02-20', 'general', null, [['nonpartisan', null, '2027-01-22']]],
      ['2028-02-19', 'general', null, [['nonpartisan', null, '2028-01-21']]],
      ['2029-02-17', 'general', null, [['nonpartisan', null, '2029-01-19']]],
    ]);
    // A placeholder office has no election.
    for (const [run, key] of [
      [capture('schools'), MERCER_COLLEGE],
      [capture('special-districts'), TWO_RIVERS],
      [capture('municipal'), PRINCETON],
      [capture('counties'), WARREN],
    ] as const) {
      for (const office of officesOf(run, key).filter((o) => o.placeholder)) {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});
