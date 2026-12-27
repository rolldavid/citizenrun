// North Carolina's template expanded in process over the captured rows of Durham County (37063) and
// Orange County (37135) with the state's own rules module (PIPE-state-unit). Every expected value
// below is written by hand from data/templates/nc.yaml, the capture's listing rows and the published
// fixtures of the rules package.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ncRules } from '@citizenrun/rules/states/nc';
import { beforeAll, describe, expect, it } from 'vitest';
import { readYamlFile } from '../../lib/yaml.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { ChamberEntry, OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nc.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nc');

const DURHAM_COUNTY = 'census:171094';
const ORANGE_COUNTY = 'census:194511';
const PARTIES = ['democratic', 'green', 'libertarian', 'republican'];

let units: PilotUnits;
let run: PilotRun;
let template: StateTemplate;

beforeAll(async () => {
  template = await readYamlFile(TEMPLATE, StateTemplateSchema);
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: TEMPLATE,
    rules: ncRules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 60_000);

function titlesAndTypes(jurisdictionKey: string): [string, string, boolean][] {
  return officesOf(run, jurisdictionKey)
    .map((o): [string, string, boolean] => [o.title, o.office_type_id, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('North Carolina pilot expansion', () => {
  it('the template validates with the state’s module', async () => {
    const text = await readFile(TEMPLATE, 'utf8');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'NC',
      officeTypeIds,
      powerIds,
      rules: ncRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual([]);
  });

  it('Durham and Orange counties get their offices', () => {
    // The county type's general entries (sheriff, register of deeds, clerk of superior court) and
    // the board of commissioners entry written for Durham County only.
    expect(titlesAndTypes(DURHAM_COUNTY)).toEqual([
      ['Durham County Board of Commissioners', 'county-commission', false],
      ['Durham County Clerk of Superior Court', 'county-row-other', false],
      ['Durham County Register of Deeds', 'county-row-other', false],
      ['Durham County Sheriff', 'sheriff', false],
    ]);
    expect(titlesAndTypes(ORANGE_COUNTY)).toEqual([
      ['Orange County Board of Commissioners', 'county-commission', true],
      ['Orange County Clerk of Superior Court', 'county-row-other', false],
      ['Orange County Register of Deeds', 'county-row-other', false],
      ['Orange County Sheriff', 'sheriff', false],
    ]);
  });

  it('every active unit of an elected type is an office holder or a placeholder', () => {
    // The capture's thirteen census units. No listing row of the two counties is inactive.
    // Placeholders: the four municipalities (no charter entry is written for them), the three
    // elementary and secondary school units (no local act is written), and Orange County's board
    // of commissioners placeholder entry beside its three modeled constitutional county offices.
    const expected: Record<
      string,
      'offices' | 'offices_with_placeholder' | 'placeholder' | 'none'
    > = {
      'census:171094': 'offices', // Durham County
      'census:194511': 'offices_with_placeholder', // Orange County
      'census:208963': 'placeholder', // Durham city
      'census:171254': 'placeholder', // Carrboro town
      'census:211806': 'placeholder', // Chapel Hill town
      'census:212214': 'placeholder', // Hillsborough town
      'census:183767': 'placeholder', // Durham Public Schools
      'census:110014': 'placeholder', // Orange County Schools
      'census:202295': 'placeholder', // Chapel Hill-Carrboro Schools
      'census:121593': 'none', // Durham Technical Community College
      'census:110146': 'none', // Durham City Housing Authority
      'census:205092': 'none', // Orange Water and Sewer Authority
      'census:245154': 'none', // Alliance Health
    };
    const census = units.jurisdictions.filter((j) => j.source_key.startsWith('census:'));
    expect(census.map((j) => j.source_key).sort()).toEqual(Object.keys(expected).sort());
    expect(units.listing.filter((row) => !row.active)).toEqual([]);
    for (const [key, outcome] of Object.entries(expected)) {
      const offices = officesOf(run, key);
      if (outcome === 'none') {
        expect(offices, key).toEqual([]);
      } else if (outcome === 'placeholder') {
        expect(
          offices.map((o) => o.placeholder),
          key,
        ).toEqual([true]);
      } else if (outcome === 'offices_with_placeholder') {
        expect(
          offices.filter((o) => o.placeholder).map((o) => o.office_type_id),
          key,
        ).toEqual(['county-commission']);
        expect(offices.filter((o) => !o.placeholder).length, key).toBeGreaterThan(0);
      } else {
        expect(offices.length, key).toBeGreaterThan(0);
        expect(
          offices.every((o) => !o.placeholder),
          key,
        ).toBe(true);
      }
    }
    expect(placeholderCount(run, 'city')).toBe(4);
    expect(placeholderCount(run, 'school_district')).toBe(3);
    expect(placeholderCount(run, 'special_district')).toBe(0);
    expect(placeholderCount(run, 'county')).toBe(1);
    expect(placeholderCount(run)).toBe(8);
  });

  it('special districts are placed by function', () => {
    // The three special districts of the two counties. Their functions, from the listing:
    // 50 (housing), 98 (sewerage and water supply, matched by the authority pattern) and 32 (health);
    // each block they match is elected: false, so none gets an office. No unit of the two counties
    // has function 88, the elected soil and water block, and none is left unplaced.
    const functions = Object.fromEntries(
      units.listing
        .filter((row) => row.tab === 'Special District')
        .map((row) => [row.pid6, row.function_name]),
    );
    expect(functions).toEqual({
      '110146': '50 - HOUSING AND COMMUNITY DEVELOPMENT',
      '205092': '98 - SEWERAGE AND WATER SUPPLY',
      '245154': '32 - HEALTH',
    });
    for (const pid6 of Object.keys(functions)) {
      expect(officesOf(run, `census:${pid6}`), pid6).toEqual([]);
    }
    expect(run.expand.offices.filter((o) => o.office_type_id === 'special-district-other')).toEqual(
      [],
    );
  });

  it('the 2026 contests of a county office carry the published dates', () => {
    const sheriff = officesOf(run, DURHAM_COUNTY).find((o) => o.office_type_id === 'sheriff');
    expect(sheriff).toBeDefined();
    const elections = electionsOf(run, sheriff?.slug ?? '');
    // packages/rules/src/__fixtures__/nc/2026-primary.fixtures.ts: the primary on Tuesday, March 3,
    // 2026, and filing from noon on Monday, December 1, 2025 to noon on Friday, December 19, 2025.
    const primaries = elections.filter(
      (e) => e.kind === 'primary' && e.election_date === '2026-03-03',
    );
    expect(primaries.map((e) => e.party)).toEqual(PARTIES);
    for (const primary of primaries) {
      const tracks = tracksOf(run, primary.source_key);
      expect(
        tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
        primary.party ?? 'null',
      ).toEqual([['party_primary', '2025-12-01', '2025-12-19', '12:00']]);
    }
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2026-11-03');
    expect(general).toBeDefined();
  });

  it('partisan offices get a party-primary and an independent track', () => {
    // Trial judges are partisan too; their contests are tested below.
    const partisan = run.expand.officeRefs.filter(
      (ref) =>
        ref.partisan === true &&
        ref.schedule !== 'nc_no_public_election' &&
        ref.office_type_id !== 'trial-judge',
    );
    // Three row offices of each county, both county boards, the two prosecutorial districts
    // touching Durham and Orange counties, and the ten Council of State offices.
    expect(partisan.length).toBe(20);
    // The row offices and district attorneys are elected on the 2022/2026/2030 cycle: the next
    // contest after 2026 is in 2030, past the window, and the clerk and the register have no cited
    // year, so no contest at all.
    const rowOffices: ReadonlySet<string | null> = new Set([
      'sheriff',
      'clerk-of-superior-court',
      'register-of-deeds',
      'district-attorney-prosecutorial-district-16',
      'district-attorney-prosecutorial-district-18',
    ]);
    for (const ref of partisan.filter((r) => rowOffices.has(r.template_key))) {
      const elections = electionsOf(run, ref.slug);
      if (ref.template_key === 'sheriff') {
        expect(
          elections.filter((e) => e.election_date >= TODAY).map((e) => [e.election_date, e.kind]),
          ref.slug,
        ).toEqual([
          ['2030-03-05', 'primary'],
          ['2030-03-05', 'primary'],
          ['2030-03-05', 'primary'],
          ['2030-03-05', 'primary'],
          ['2030-05-14', 'primary_runoff'],
          ['2030-05-14', 'primary_runoff'],
          ['2030-05-14', 'primary_runoff'],
          ['2030-05-14', 'primary_runoff'],
          ['2030-11-05', 'general'],
        ]);
      } else {
        expect(
          elections.filter((e) => e.election_date >= TODAY),
          ref.slug,
        ).toEqual([]);
        if (!ref.template_key?.startsWith('district-attorney-prosecutorial-district-')) {
          expect(elections, ref.slug).toEqual([]);
        }
      }
    }
    expect(partisan.filter((r) => rowOffices.has(r.template_key)).length).toBe(8);
    for (const ref of partisan.filter((r) => !rowOffices.has(r.template_key))) {
      const elections = electionsOf(run, ref.slug);
      const nextGeneral = elections.find((e) => e.kind === 'general' && e.election_date >= TODAY);
      expect(nextGeneral, ref.slug).toBeDefined();
      expect(
        tracksOf(run, nextGeneral?.source_key ?? '').map((t) => t.track),
        ref.slug,
      ).toContain('independent');
      const primaries = elections.filter((e) => e.kind === 'primary');
      expect(primaries.length, ref.slug).toBeGreaterThan(0);
      for (const primary of primaries) {
        expect(
          tracksOf(run, primary.source_key).map((t) => t.track),
          primary.source_key,
        ).toEqual(['party_primary']);
      }
    }
  });

  it('party committees per county and party', () => {
    // selection party_meeting (G.S. 163-99): one jurisdiction per county and party, each with the
    // county executive committee office, its party_selection set, and no election.
    const keys = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key)
      .sort();
    expect(keys).toEqual(
      ['37063', '37135'].flatMap((geoid) => PARTIES.map((party) => `party:NC:${geoid}:${party}`)),
    );
    for (const key of keys) {
      const offices = officesOf(run, key);
      expect(
        offices.map((o) => [o.office_type_id, o.party_selection]),
        key,
      ).toEqual([['party-committee', 'party_meeting']]);
      expect(electionsOf(run, offices[0]?.slug ?? ''), key).toEqual([]);
    }
  });

  it('statute pay where the record has it', () => {
    // S.L. 2026-41 (the Current Operations Appropriations Act of 2026), sec. 41.4: the Governor's
    // salary as it rewrites G.S. 147-11(a), and the Council of State's annual salaries from July 1,
    // 2026, in cents.
    const actUrl =
      'https://www.ncleg.gov/EnactedLegislation/SessionLaws/HTML/2025-2026/SL2026-41.html';
    const expected: Record<string, number | null> = {
      governor: 20_916_500,
      'lieutenant-governor': 17_343_600,
      'secretary-of-state': 17_343_600,
      auditor: 17_343_600,
      treasurer: 17_343_600,
      'superintendent-of-public-instruction': 17_343_600,
      'attorney-general': 17_343_600,
      'commissioner-of-agriculture': 17_343_600,
      'commissioner-of-labor': 17_343_600,
      'commissioner-of-insurance': 17_343_600,
    };
    // Trial judges and district attorneys stand on county unions in the state's jurisdiction; their
    // pay is not set in the Council of State table.
    const statewide = run.expand.officeRefs.filter(
      (ref) =>
        ref.jurisdiction_key === 'state:NC' &&
        ref.origin === 's04-expand' &&
        ref.office_type_id !== 'trial-judge' &&
        ref.office_type_id !== 'district-attorney',
    );
    expect(statewide.map((ref) => ref.template_key).sort()).toEqual(Object.keys(expected).sort());
    for (const ref of statewide) {
      const office = run.expand.offices.find((o) => o.slug === ref.slug);
      const cents = expected[ref.template_key ?? ''];
      expect(office, ref.slug).toBeDefined();
      if (office === undefined || cents === undefined) continue;
      if (cents === null) {
        expect(office.pay_kind, ref.slug).toBeNull();
        continue;
      }
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_annual_cents],
        ref.slug,
      ).toEqual(['salary', cents, 'year', cents]);
      expect(office.field_meta['pay_annual_cents']?.source_url, ref.slug).toBe(actUrl);
    }
  });

  it('the rules are plausible', () => {
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
    expect(run.deadlines.counts['ref_missing']).toBe(0);
  });
});

/** Every office entry of the template with its key, wherever it is written. */
function entries(): Map<string, OfficeEntry> {
  return new Map(
    [
      ...template.statewide,
      ...template.government_types.flatMap((type) => type.offices),
      ...template.special_districts.flatMap((block) => block.offices),
    ].map((entry) => [entry.key, entry]),
  );
}

function chamber(officeType: 'state-senate' | 'state-house'): ChamberEntry {
  const found = template.legislature.find((c) => c.office_type === officeType);
  if (found === undefined) {
    throw new Error(`no ${officeType} entry`);
  }
  return found;
}

const NCLEG = /^https:\/\/www\.ncleg\.gov\//;
const COUNCIL_POWERS = [
  'zoning-land-use',
  'property-tax-levy',
  'public-employee-bargaining',
  'tax-abatements',
];

describe('North Carolina statute powers, eligibility and trial courts', () => {
  it('statute powers carry quotes', () => {
    // The record's core offices whose powers a General Statute, the Constitution or a charter
    // grants, each with its power ids in the order written.
    const expected: Record<string, readonly string[]> = {
      governor: ['state-legislation', 'utility-rates', 'state-education-policy'],
      'lieutenant-governor': ['state-legislation', 'state-education-policy'],
      'secretary-of-state': ['election-rules-enforcement', 'state-land-leasing'],
      treasurer: ['public-fund-investment', 'state-education-policy', 'utility-rates'],
      auditor: ['poll-worker-appointments'],
      'superintendent-of-public-instruction': ['state-education-policy'],
      'attorney-general': ['charging-decisions'],
      'commissioner-of-agriculture': ['soil-water-conservation'],
      'commissioner-of-labor': ['labor-law-enforcement'],
      'commissioner-of-insurance': ['insurance-rate-review'],
      'durham-county-board-of-commissioners': [
        'zoning-land-use',
        'property-tax-levy',
        'police-jail-budget',
        'public-health-programs',
        'public-employee-bargaining',
        'tax-abatements',
      ],
      sheriff: ['jail-and-patrol'],
      'register-of-deeds': ['property-tax-levy'],
      'clerk-of-superior-court': ['housing-court'],
      'charlotte-mayor': ['zoning-land-use', 'property-tax-levy'],
      'charlotte-city-council-at-large': COUNCIL_POWERS,
      'charlotte-city-council-district': COUNCIL_POWERS,
      'raleigh-mayor': ['zoning-land-use', 'property-tax-levy'],
      'raleigh-city-council-at-large': COUNCIL_POWERS,
      'raleigh-city-council-district-a': COUNCIL_POWERS,
      'raleigh-city-council-district-b': COUNCIL_POWERS,
      'raleigh-city-council-district-c': COUNCIL_POWERS,
      'raleigh-city-council-district-d': COUNCIL_POWERS,
      'raleigh-city-council-district-e': COUNCIL_POWERS,
      'soil-water-supervisor': ['soil-water-conservation'],
    };
    const byKey = entries();
    for (const [key, powers] of Object.entries(expected)) {
      const entry = byKey.get(key);
      expect(entry, key).toBeDefined();
      expect(
        entry?.powers.map((p) => p.power),
        key,
      ).toEqual(powers);
      for (const power of entry?.powers ?? []) {
        expect(power.quote.trim().length, `${key} ${power.power}`).toBeGreaterThan(0);
        expect(power.source_url, `${key} ${power.power}`).toMatch(NCLEG);
        expect(power.citation, `${key} ${power.power}`).not.toBe('');
      }
    }
    for (const officeType of ['state-senate', 'state-house'] as const) {
      expect(
        chamber(officeType).powers.map((p) => [p.power, p.relevance, p.citation]),
        officeType,
      ).toEqual([
        ['state-legislation', 2, 'N.C. Const. art. II, sec. 1'],
        ['state-health-law', 2, 'N.C. Const. art. II, sec. 1'],
      ]);
    }
    // The expansion carries an entry's powers with their quotes in place of the national defaults.
    const sheriff = officesOf(run, DURHAM_COUNTY).find((o) => o.office_type_id === 'sheriff');
    const powers = run.expand.officePowers.filter((p) => p.office_key === sheriff?.slug);
    expect(powers.map((p) => [p.power_id, p.relevance, p.source_url])).toEqual([
      [
        'jail-and-patrol',
        3,
        'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_162/GS_162-22.html',
      ],
    ]);
    expect(powers[0]?.quote).toBe(
      'The sheriff shall have the care and custody of the jail in his county; and shall be, or appoint, the keeper thereof.',
    );
  });

  it('chambers carry constitutional eligibility', () => {
    const items = (officeType: 'state-senate' | 'state-house'): [string, string, string][] =>
      chamber(officeType).eligibility.map((e): [string, string, string] => [
        e.kind,
        e.value,
        e.citation,
      ]);
    // N.C. Const. art. II, sec. 6: 25 years, a qualified voter of the State, two years in the
    // State and one in the district.
    expect(items('state-senate')).toEqual(
      expect.arrayContaining([
        ['min_age', '25', 'N.C. Const. art. II, sec. 6'],
        [
          'residency',
          'resident of North Carolina for two years and of the district for one year before the election',
          'N.C. Const. art. II, sec. 6',
        ],
        ['registered_voter', 'qualified voter of the State', 'N.C. Const. art. II, sec. 6'],
      ]),
    );
    // N.C. Const. art. II, sec. 7: a qualified voter of the State and one year in the district;
    // art. VI, sec. 6 gives the age of 21 for every office the people elect.
    expect(items('state-house')).toEqual(
      expect.arrayContaining([
        ['min_age', '21', 'N.C. Const. art. VI, sec. 6'],
        [
          'residency',
          'resident of the district for one year before the election',
          'N.C. Const. art. II, sec. 7',
        ],
        ['registered_voter', 'qualified voter of the State', 'N.C. Const. art. II, sec. 7'],
      ]),
    );
    for (const officeType of ['state-senate', 'state-house'] as const) {
      for (const item of chamber(officeType).eligibility) {
        expect(item.quote.trim().length, `${officeType} ${item.kind}`).toBeGreaterThan(0);
        expect(item.source_url, `${officeType} ${item.kind}`).toMatch(NCLEG);
      }
    }
  });

  it('trial courts are offices on their districts', () => {
    // All 73 superior court districts (103 seats, G.S. 7A-41(a)) and all 47 district court
    // districts (289 seats, G.S. 7A-133(a)) are modeled with one numbered seat office per contest:
    // 79 whole-county districts sit on their county unions and 41 precinct-split districts sit on
    // the state unit (parent_fallback) because sub-county precinct lines are not yet mapped.
    const courts = template.statewide.filter((e) => e.office_type === 'trial-judge');
    const superior = courts.filter((e) => e.key.startsWith('superior-court-district-'));
    const district = courts.filter((e) => e.key.startsWith('district-court-district-'));
    expect([superior.length, district.length, courts.length]).toEqual([73, 47, 120]);
    const superiorSeats = superior.reduce(
      (sum, e) => sum + (e.seats.district_count?.value ?? 0),
      0,
    );
    const districtSeats = district.reduce(
      (sum, e) => sum + (e.seats.district_count?.value ?? 0),
      0,
    );
    expect([superiorSeats, districtSeats, superiorSeats + districtSeats]).toEqual([103, 289, 392]);
    const wholeCounty = courts.filter((e) => e.district !== null);
    const precinctSplit = courts.filter((e) => e.district === null);
    expect([wholeCounty.length, precinctSplit.length]).toEqual([79, 41]);
    expect(precinctSplit.reduce((sum, e) => sum + (e.seats.district_count?.value ?? 0), 0)).toBe(
      64,
    );
    const sets = new Map(template.county_sets.map((set) => [set.id, set]));
    expect(template.county_sets.length).toBe(82);
    const prosecutors = template.statewide.filter((e) => e.office_type === 'district-attorney');
    expect(prosecutors).toHaveLength(43);
    const prosecutorByKey = new Map(prosecutors.map((entry) => [entry.key, entry]));
    const coveredCounties = new Map<string, string[]>();
    for (const entry of prosecutors) {
      const unionId = entry.district?.county_union ?? '';
      expect(sets.has(unionId), entry.key).toBe(true);
      for (const county of sets.get(unionId)?.counties ?? []) {
        coveredCounties.set(county, [...(coveredCounties.get(county) ?? []), entry.key]);
      }
    }
    // Effective January 1, 2027 (G.S. 7A-60(a1)): all 43 prosecutorial districts partition all 100
    // North Carolina counties once each; Catawba (37035) forms Prosecutorial District 19, while
    // Burke (37023) and Caldwell (37027) remain in Prosecutorial District 36.
    expect(coveredCounties.size).toBe(100);
    expect([...coveredCounties.entries()].filter(([, owners]) => owners.length > 1)).toEqual([]);
    expect(prosecutorByKey.get('district-attorney-prosecutorial-district-19')?.district).toEqual({
      county_union: 'prosecutorial-district-19',
    });
    expect(sets.get('prosecutorial-district-19')?.counties).toEqual(['37035']);
    expect(prosecutorByKey.get('district-attorney-prosecutorial-district-36')?.district).toEqual({
      county_union: 'prosecutorial-district-36',
    });
    expect(sets.get('prosecutorial-district-36')?.counties).toEqual(['37023', '37027']);
    // District Court District 36 keeps all three counties (Burke, Caldwell, Catawba) unchanged.
    expect(courts.find((entry) => entry.key === 'district-court-district-36')?.district).toEqual({
      county_union: 'district-court-district-36',
    });
    expect(sets.get('district-court-district-36')?.counties).toEqual(['37023', '37027', '37035']);
    for (const entry of courts) {
      if (entry.district !== null) {
        expect(entry.district.county_union, entry.key).toBe(entry.key);
        const set = sets.get(entry.key);
        expect(set, entry.key).toBeDefined();
        expect(
          set?.counties.every((geoid) => /^37\d{3}$/.test(geoid)),
          entry.key,
        ).toBe(true);
      }
      expect(entry.seats.arrangement, entry.key).toBe('by_district');
      expect(entry.seats.count, entry.key).toBeNull();
      expect(entry.seats.district_count?.value, entry.key).toBe(entry.body_size?.value);
      expect(entry.seats.label_pattern, entry.key).toMatch(/Seat \{n\}$/);
      expect(entry.term_start?.value, entry.key).toEqual({
        month: 1,
        day: 1,
        nth_weekday: null,
        year_offset: 1,
      });
      expect(entry.schedule, entry.key).toBe('nc_trial_court');
      expect(entry.track_set, entry.key).toBe('nc_partisan');
      expect(entry.partisan?.value, entry.key).toBe(true);
      expect(entry.wikidata_position, entry.key).toBeNull();
      expect(entry.roster_url, entry.key).toBe('https://www.nccourts.gov/judicial-directory');
    }
    expect(superior.every((e) => e.term_years?.value === 8)).toBe(true);
    expect(district.every((e) => e.term_years?.value === 4)).toBe(true);
    // Seats as the tables give them: Mecklenburg's district court has 21 judges, Gaston's superior
    // court 3, and all 41 precinct-split districts carry their statutory seat counts.
    const byKey = entries();
    expect(byKey.get('district-court-district-26')?.seats.district_count?.value).toBe(21);
    expect(sets.get('district-court-district-26')?.counties).toEqual(['37119']);
    expect(byKey.get('superior-court-district-38')?.seats.district_count?.value).toBe(3);
    expect(sets.get('district-court-district-21')?.counties).toEqual(['37007', '37153', '37165']);
    for (const [key, seats] of [
      ['superior-court-district-6a', 1],
      ['superior-court-district-10a', 1],
      ['superior-court-district-14c', 2],
      ['superior-court-district-16a', 1],
      ['superior-court-district-16b', 3],
      ['superior-court-district-26h', 1],
      ['superior-court-district-31a', 2],
      ['district-court-district-10a', 3],
      ['district-court-district-10d', 5],
      ['district-court-district-11a', 5],
      ['district-court-district-11b', 2],
    ] as const) {
      expect(byKey.get(key)?.district, key).toBeNull();
      expect(byKey.get(key)?.seats.district_count?.value, key).toBe(seats);
    }

    // The capture holds Durham and Orange counties: the harness keeps the 3 whole-county sets
    // touching them (7 + 5 + 2 = 14 seats) plus all 41 precinct-split districts (64 seats) = 78
    // single-seat numbered trial-judge offices.
    const judges = run.expand.offices.filter((o) => o.office_type_id === 'trial-judge');
    expect(judges.length).toBe(78);
    expect(judges.every((o) => o.seats === 1 && o.jurisdiction_key === 'state:NC')).toBe(true);
    const judgeTitles = new Set(judges.map((o) => o.title));
    for (const expectedTitle of [
      'District Court Judge, District Court District 16, Seat 1',
      'District Court Judge, District Court District 16, Seat 7',
      'District Court Judge, District Court District 18, Seat 1',
      'District Court Judge, District Court District 18, Seat 5',
      'Superior Court Judge, Superior Court District 18, Seat 1',
      'Superior Court Judge, Superior Court District 18, Seat 2',
      'Superior Court Judge, Superior Court District 16A, Seat 1',
      'Superior Court Judge, Superior Court District 16B, Seat 3',
      'District Court Judge, District Court District 10D, Seat 5',
      'District Court Judge, District Court District 11A, Seat 5',
    ]) {
      expect(judgeTitles.has(expectedTitle), expectedTitle).toBe(true);
    }
    const unions = run.expand.districts
      .filter((d) => d.source_key.startsWith('county_union:NC:'))
      .map((d) => d.source_key)
      .sort();
    expect(unions).toEqual([
      'county_union:NC:district-court-district-16',
      'county_union:NC:district-court-district-18',
      'county_union:NC:superior-court-district-18',
    ]);
    // No statute names the years of these districts' seats (D-923): no election.
    for (const judge of judges) {
      expect(electionsOf(run, judge.slug), judge.slug).toEqual([]);
    }
  });

  it('models Wake and Mecklenburg nine-seat boards, preserves Guilford placeholder, and splits sanitary districts from soil-water', () => {
    const byKey = entries();

    // Wake County: 2 staggered at-large seats (1 up 2028, 1 up 2030) + 7 single-member districts = 9 seats.
    const wakeAtLarge = byKey.get('wake-county-board-of-commissioners-at-large');
    expect(wakeAtLarge?.seats.count?.value).toBe(2);
    expect(wakeAtLarge?.stagger).toEqual([
      { group: 'A', seats: 1, every: 4, first: 2026 },
      { group: 'B', seats: 1, every: 4, first: 2028 },
    ]);
    let wakeDistrictSeats = 0;
    for (let n = 1; n <= 7; n += 1) {
      const dist = byKey.get(`wake-county-board-of-commissioners-district-${String(n)}`);
      expect(dist?.seats.district_count?.value, `Wake District ${String(n)}`).toBe(1);
      expect(dist?.body_size?.value, `Wake District ${String(n)}`).toBe(9);
      expect(dist?.term_years?.value, `Wake District ${String(n)}`).toBe(4);
      wakeDistrictSeats += dist?.seats.district_count?.value ?? 0;
    }
    expect((wakeAtLarge?.seats.count?.value ?? 0) + wakeDistrictSeats).toBe(9);

    // Mecklenburg County: 3 at-large seats + 6 district seats = 9 seats, two-year terms.
    const meckAtLarge = byKey.get('mecklenburg-county-board-of-commissioners-at-large');
    const meckDistrict = byKey.get('mecklenburg-county-board-of-commissioners-district');
    expect(meckAtLarge?.seats.count?.value).toBe(3);
    expect(meckDistrict?.seats.district_count?.value).toBe(6);
    expect(
      (meckAtLarge?.seats.count?.value ?? 0) + (meckDistrict?.seats.district_count?.value ?? 0),
    ).toBe(9);
    expect(meckAtLarge?.term_years?.value).toBe(2);
    expect(meckDistrict?.term_years?.value).toBe(2);

    // County commissioner placeholder carries the G.S. 153A-26 first Monday in December term start.
    const countyPlaceholder = byKey.get('county-board-of-commissioners');
    expect(countyPlaceholder?.term_start?.value).toEqual({
      month: 12,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 0,
    });

    // Sanitary districts use the dedicated odd-year schedule and July municipal filing while
    // soil and water conservation districts keep nc_soil_water.
    const sanitaryBlock = template.special_districts.find((b) => b.key === 'sanitary-district');
    expect(sanitaryBlock?.classifier.unit_keys).toContain('census:110129');
    expect(sanitaryBlock?.classifier.unit_keys).toContain('census:205088');
    expect(sanitaryBlock?.classifier.unit_keys).toContain('census:110137');
    const sanitaryOffice = byKey.get('sanitary-district-board');
    expect(sanitaryOffice?.schedule).toBe('nc_sanitary_district');
    expect(sanitaryOffice?.track_set).toBe('nc_municipal');
    expect(sanitaryOffice?.term_start?.value).toEqual({
      month: 12,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 0,
    });
    const soilWaterOffice = byKey.get('soil-water-supervisor');
    expect(soilWaterOffice?.schedule).toBe('nc_soil_water');
    expect(soilWaterOffice?.track_set).toBe('nc_soil_water');
  });
});
