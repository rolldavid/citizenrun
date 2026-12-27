import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { leagueFallback } from '../../stages/local/municipal-mayors.ts';
import { mergeRosterHolders, type RosterHolding } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { jurisdiction as rowJurisdiction } from '../../bundle/testing/rows.ts';
import {
  COUNTY_BOARD_MIN_COVERAGE,
  COUNTY_LOCAL_DIRECTORY_KEYS,
  SOURCE_IDS,
  classifyOfficeHeading,
  classifyUnitHeading,
  compareCountyDirectoryEditions,
  countyLocalDirectories,
  countyLocalDirectoryReaders,
  discoverEditionUrl,
  extractHtmlLines,
  nthWeekdayOfMonth,
  parseCountyBoardDistricts,
  parseCountyLocalDirectory,
  parseCountyTermEnd,
  readCountyLocalDirectory,
} from './county-local-directories.ts';
import { CountyLocalDirectoriesFileSchema } from '../../lib/data-files.ts';
import { directoryRow, holderName } from './types.ts';

function makeEntry(overrides: Partial<CountyLocalDirectoryEntry> = {}): CountyLocalDirectoryEntry {
  return {
    directory: 'ca-stanislaus-local-directory',
    state: 'CA',
    county: 'Stanislaus',
    county_geoid: '06099',
    publisher: 'Stanislaus County Clerk-Recorder & Registrar of Voters',
    landing_url: 'https://www.stanvote.gov/',
    edition_link: {
      href_pattern: 'pdf/elected-officials-list.*\\.pdf',
      text_pattern: 'Elected\\s+Officials',
      direct_url: 'https://www.stanvote.gov/pdf/elected-officials-list.pdf',
      pick: 'newest_year',
    },
    format: 'pdf',
    shape: 'block',
    term_date_order: 'after_name',
    skip_words: ['planning commission', 'zoning', 'appointed', 'superintendent', 'general manager'],
    expected_refresh_by: '2027-01-31',
    turnover_hold_on: null,
    edition_date: '2026-12-11',
    last_election_date: null,
    effective_from: null,
    expected_kinds: ['city', 'school_district', 'special_district'],
    county_board: null,
    column_split: false,
    name_order: 'first_last',
    notes: null,
    ...overrides,
  };
}

function makeHolding(
  officeKey: string,
  name: string,
  extra: Partial<RosterHolding> = {},
): RosterHolding {
  const parts = name.split(' ');
  const first = parts[0] ?? name;
  const last = parts.at(-1) ?? name;
  return {
    kind: 'directory',
    directory: 'ca-state-primary',
    officeKey,
    name,
    first,
    middle: null,
    last,
    suffix: null,
    seatLabel: null,
    since: null,
    termEnd: null,
    proof: {
      source_url: 'https://primary.ca.gov/board',
      quote: `${name}, Board Member`,
      confidence: 'medium',
      checked_at: '2026-12-20T06:00:00.000Z',
    },
    sinceProof: null,
    termEndProof: null,
    website: null,
    ...extra,
  };
}

describe('county-local-directories register and reader wiring', () => {
  it('loads all CA, WI, PA, and NJ county lists with unique keys and 1-line reader export', () => {
    const allEntries = countyLocalDirectories();
    const caEntries = countyLocalDirectories('CA');
    const wiEntries = countyLocalDirectories('WI');
    const paEntries = countyLocalDirectories('PA');
    const njEntries = countyLocalDirectories('NJ');
    expect(CountyLocalDirectoriesFileSchema.safeParse(allEntries).success).toBe(true);
    expect(allEntries).toHaveLength(62);
    expect(caEntries).toHaveLength(9);
    expect(wiEntries).toHaveLength(31);
    expect(paEntries).toHaveLength(14);
    expect(njEntries).toHaveLength(8);
    expect(allEntries.map((e) => e.directory)).toEqual([...SOURCE_IDS]);
    expect(caEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('ca-')),
    );
    expect(wiEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('wi-')),
    );
    expect(paEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('pa-')),
    );
    expect(njEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('nj-')),
    );
    expect(new Set(allEntries.map((e) => e.directory)).size).toBe(62);
    expect(COUNTY_LOCAL_DIRECTORY_KEYS.size).toBe(62);
    for (const id of SOURCE_IDS) {
      expect(COUNTY_LOCAL_DIRECTORY_KEYS.has(id)).toBe(true);
    }

    const caReaders = countyLocalDirectoryReaders('CA');
    expect(caReaders).toHaveLength(9);
    expect(caReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('ca-')));

    const wiReaders = countyLocalDirectoryReaders('WI');
    expect(wiReaders).toHaveLength(31);
    expect(wiReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('wi-')));

    const paReaders = countyLocalDirectoryReaders('PA');
    expect(paReaders).toHaveLength(14);
    expect(paReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('pa-')));

    const njReaders = countyLocalDirectoryReaders('NJ');
    expect(njReaders).toHaveLength(8);
    expect(njReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('nj-')));
    expect(wiEntries.every((e) => e.turnover_hold_on === '2027-04-20')).toBe(true);
    expect(wiEntries.every((e) => e.expected_refresh_by === '2027-07-31')).toBe(true);
    expect(wiEntries.filter((e) => e.county_board !== null)).toHaveLength(22);
    expect(countyLocalDirectoryReaders('ZZ')).toEqual([]);
  });
});

describe('CDR-15 leagueFallback configurable directory keys', () => {
  it('keeps a 5-seat board at 5 names (sized and unsized) when a county list adds a different name', () => {
    const board = 'ca-gratton-school-board';
    const primaryFive = [
      makeHolding(board, 'Alice Carter'),
      makeHolding(board, 'Brian Lopez'),
      makeHolding(board, 'Clara Nguyen'),
      makeHolding(board, 'David Patel'),
      makeHolding(board, 'Elena Rivera'),
    ];
    const countyExtra = makeHolding(board, 'Frankie Extra', {
      directory: 'ca-stanislaus-local-directory',
      proof: {
        source_url: 'https://www.stanvote.gov/pdf/elected-officials-list.pdf',
        quote: 'Gratton School District | Board Member | Frankie Extra',
        confidence: 'medium',
        checked_at: '2026-12-25T06:00:00.000Z',
      },
    });

    const filtered = leagueFallback(
      [...primaryFive, countyExtra],
      [],
      [],
      COUNTY_LOCAL_DIRECTORY_KEYS,
    );
    expect(filtered).toHaveLength(5);
    expect(filtered.map((h) => h.name)).not.toContain('Frankie Extra');

    // Without leagueFallback, a newer second list with one extra name wipes the 5-seat board
    // in mergeRosterHolders down to just that 1 name instead of keeping the 5 sitting members.
    const mergedUnfilteredNewer = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[board, 5]]),
      derived: [],
      holdings: [...primaryFive, countyExtra],
    });
    expect(mergedUnfilteredNewer.officeholders).toHaveLength(1);

    // With leagueFallback, the 5-seat board stays at all 5 primary names!
    const mergedSized = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[board, 5]]),
      derived: [],
      holdings: filtered,
    });
    expect(mergedSized.officeholders).toHaveLength(5);
    expect(mergedSized.people.map((p) => p.name)).not.toContain('Frankie Extra');
  });

  it('keeps a 5-seat board at 5 names when a second fallback county list covers the same uncovered board with 1 extra name', () => {
    const board = 'ca-shared-district-board';
    const listA = ['Alice One', 'Bob Two', 'Cara Three', 'Dan Four', 'Eva Five'].map((name) =>
      makeHolding(board, name, {
        directory: 'ca-stanislaus-local-directory',
        proof: {
          source_url: 'https://www.stanvote.gov/pdf/elected-officials-list.pdf',
          quote: name,
          confidence: 'medium',
          checked_at: '2026-12-25T06:00:00.000Z',
        },
      }),
    );
    const listB = [
      makeHolding(board, 'Zed Extra', {
        directory: 'ca-madera-local-directory',
        proof: {
          source_url:
            'https://votemadera.com/candidate-campaign-information/elected-officials-list/',
          quote: 'Zed Extra',
          confidence: 'medium',
          checked_at: '2026-12-25T06:00:00.000Z',
        },
      }),
    ];

    const filtered = leagueFallback([...listA, ...listB], [], [], COUNTY_LOCAL_DIRECTORY_KEYS);
    expect(filtered).toHaveLength(5);
    expect(filtered.every((h) => h.directory === 'ca-stanislaus-local-directory')).toBe(true);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[board, 5]]),
      derived: [],
      holdings: filtered,
    });
    expect(merged.officeholders).toHaveLength(5);
  });

  it('allows county lists to fill uncovered offices while respecting active holders and vacancies', () => {
    const uncovered = 'ca-denair-fire-board';
    const coveredByHolder = 'ca-modesto-mayor';
    const coveredByVacancy = 'ca-ceres-council';

    const holdings = [
      makeHolding(uncovered, 'Grace Alvarez', { directory: 'ca-stanislaus-local-directory' }),
      makeHolding(coveredByHolder, 'Henry Other', { directory: 'ca-stanislaus-local-directory' }),
      makeHolding(coveredByVacancy, 'Iris Vacant', { directory: 'ca-stanislaus-local-directory' }),
    ];

    const filtered = leagueFallback(
      holdings,
      [{ office_key: coveredByHolder, until: null }],
      [{ office_key: coveredByVacancy }],
      COUNTY_LOCAL_DIRECTORY_KEYS,
    );
    expect(filtered.map((h) => h.officeKey)).toEqual([uncovered]);
  });
});

describe('CDM-14 place-name refusal, board closing, and Town Board Chair', () => {
  it('Stanislaus test: reads 0 places as persons, classifies Waterford as city, and parses Gratton School District', () => {
    const entry = makeEntry();
    const units = [
      rowJurisdiction('census:101333', {
        state: 'CA',
        kind: 'school_district',
        name: 'Gratton Elementary School District',
        parent_key: 'county:06099',
        census_active: true,
      }),
      rowJurisdiction('census:101400', {
        state: 'CA',
        kind: 'city',
        name: 'Waterford city',
        parent_key: 'county:06099',
        census_active: true,
      }),
      // Unincorporated CDPs / post-office names present in the county (never cities with councils,
      // and must NEVER be accepted as person names).
      rowJurisdiction('census:101401', {
        state: 'CA',
        kind: 'township',
        name: 'West Modesto',
        parent_key: 'county:06099',
        census_active: true,
      }),
      rowJurisdiction('census:101402', {
        state: 'CA',
        kind: 'township',
        name: 'Crows Landing',
        parent_key: 'county:06099',
        census_active: true,
      }),
    ];

    const lines = [
      'Stanislaus County Elected Officials List',
      'Updated: December 11, 2026',
      'Gratton Elementary School District',
      'Board Member',
      'Alice Brooks 2030',
      'Carlos Diaz 2030',
      'Diane Foster 2030',
      'Edward Gomez 2028',
      'Fiona Hayes 2028',
      'West Modesto',
      'Crows Landing',
      'Superintendent: (Appointed)',
      'Marcus Superintendent',
      'City of Waterford',
      'Mayor',
      'Nora Bennett 2028',
      'City Council',
      'Owen Ramirez 2028',
      'Priya Shah 2030',
      'Planning Commission',
      'Quinn Planner',
    ];

    const result = parseCountyLocalDirectory({
      entry,
      lines,
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
      units,
    });

    expect(result.diagnostics.guardFailed).toBe(false);
    // 0 places read as persons!
    expect(result.diagnostics.refusedPlaceNames).toContain('West Modesto');
    expect(result.diagnostics.refusedPlaceNames).toContain('Crows Landing');
    const names = result.rows.map((r) => r.holder?.full);
    expect(names).not.toContain('West Modesto');
    expect(names).not.toContain('Crows Landing');
    expect(names).not.toContain('Marcus Superintendent');
    expect(names).not.toContain('Quinn Planner');

    // Waterford MUST be classified as a city, never as a water special district.
    expect(classifyUnitHeading('City of Waterford')).toEqual({
      kind: 'unit',
      name: 'Waterford',
      unitKind: 'city',
    });
    const waterfordRows = result.rows.filter((r) => r.unit.name === 'Waterford');
    expect(waterfordRows).toHaveLength(3);
    expect(waterfordRows.every((r) => r.unit.kind === 'city')).toBe(true);

    // Gratton School District has 5 members with statutory CA December dates.
    const grattonRows = result.rows.filter((r) => r.unit.kind === 'school_district');
    expect(grattonRows).toHaveLength(5);
    expect(grattonRows.map((r) => r.termEnd)).toEqual([
      '2030-12-13',
      '2030-12-13',
      '2030-12-13',
      '2028-12-08',
      '2028-12-08',
    ]);
  });

  it('closes a board section immediately at every new office title heading and recognizes Town Board Chair', () => {
    expect(classifyOfficeHeading('Town Board Chair', 'town')).toEqual({
      kind: 'elected',
      officeTitle: 'Town Board Chair',
      bodyName: 'Town Board',
      seat: null,
      role: 'Chair',
    });
    expect(classifyOfficeHeading('CLERK: (Appointed)', 'town')).toEqual({
      kind: 'closed',
      reason: 'CLERK: (Appointed)',
    });

    const wiEntry = makeEntry({
      directory: 'wi-columbia-local-directory',
      state: 'WI',
      county: 'Columbia',
      county_geoid: '55021',
      expected_kinds: ['town', 'village', 'city'],
      edition_date: '2026-06-15',
      term_date_order: 'none',
    });

    const lines = [
      'Town of Arlington',
      'Town Board Chair: Hannah Jensen',
      'Supervisors',
      'Robert Miller',
      'Susan Nelson',
      'New Lisbon',
      'Port Edwards',
      'Balsam Lake',
      'CLERK: (Appointed)',
      'Paula Appointed',
      'Treasurer (Appointed)',
      'Victor Appointed',
    ];

    const result = parseCountyLocalDirectory({
      entry: wiEntry,
      lines,
      sourceUrl: 'https://www.co.columbia.wi.us/Directory.pdf',
      readOn: '2026-12-26',
      extraPlaceNames: ['New Lisbon', 'Port Edwards', 'Balsam Lake'],
    });

    expect(result.diagnostics.guardFailed).toBe(false);
    expect(result.diagnostics.refusedPlaceNames).toEqual([
      'New Lisbon',
      'Port Edwards',
      'Balsam Lake',
    ]);
    expect(result.rows.map((r) => [r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Town Board Chair', 'Chair', 'Hannah Jensen'],
      ['Supervisor', null, 'Robert Miller'],
      ['Supervisor', null, 'Susan Nelson'],
    ]);
  });
});

describe('CDM-09 pre-election edition refusal and MM/YYYY term ends', () => {
  it('parses MM/YYYY (11/2024) as term end and drops expired rows cleanly', () => {
    expect(parseCountyTermEnd('11/2024')).toBe('2024-11');
    expect(parseCountyTermEnd('Term ends 11/2024')).toBe('2024-11');
    expect(parseCountyTermEnd('04/2027')).toBe('2027-04');
    expect(nthWeekdayOfMonth(2026, 12, 5, 1)).toBe('2026-12-04');
    expect(nthWeekdayOfMonth(2026, 12, 5, 2)).toBe('2026-12-11');

    const entry = makeEntry({
      directory: 'ca-butte-local-directory',
      county: 'Butte',
      county_geoid: '06007',
      edition_date: '2025',
      last_election_date: null,
    });
    const lines = [
      'Feather River Recreation and Park District',
      'Directors',
      'Grace Old 11/2024',
      'Henry Expired 2026',
      'Isabel Active 2028',
      'Oroville Union High School District',
      'Board Member',
      'Jack ExpiredSchool 2026',
      'Kelly ActiveSchool 2028',
    ];
    const parsed = parseCountyLocalDirectory({
      entry,
      lines,
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
    });

    expect(parsed.diagnostics.expiredTermRows).toBe(3);
    expect(parsed.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Isabel Active', '2028-12-01'],
      ['Kelly ActiveSchool', '2028-12-08'],
    ]);
  });

  it('refuses a directory edition older than the office last election (Benzie MI pattern)', () => {
    const benzieEntry = makeEntry({
      directory: 'mi-benzie-local-directory',
      state: 'MI',
      county: 'Benzie',
      county_geoid: '26019',
      edition_date: null,
      last_election_date: '2024-11-05',
      expected_kinds: ['township', 'city', 'village'],
    });
    const lines = [
      'Benzie County Municipal Directory',
      'Revised: 04/18/2024',
      'Almira Township',
      'Supervisor: Mark Stale 11/2024',
      'Clerk: Mary Old',
    ];

    const parsed = parseCountyLocalDirectory({
      entry: benzieEntry,
      lines,
      sourceUrl: 'https://benzieco.gov/Directory.pdf',
      readOn: '2026-12-26',
    });

    expect(parsed.diagnostics.editionDate).toBe('2024-04-18');
    expect(parsed.diagnostics.refusedPreElectionEdition).toBe(true);
    expect(parsed.diagnostics.guardFailed).toBe(true);
    expect(parsed.rows).toHaveLength(0);
  });

  it('holds a future edition until its effective_from date arrives', () => {
    const warrenEntry = makeEntry({
      directory: 'ny-warren-local-directory',
      state: 'NY',
      county: 'Warren',
      county_geoid: '36113',
      edition_date: '2027-01-01',
      effective_from: '2027-01-01',
      expected_kinds: ['town', 'city'],
    });
    const lines = ['Town of Bolton', 'Supervisor: Ronald Future 2029'];

    const held = parseCountyLocalDirectory({
      entry: warrenEntry,
      lines,
      sourceUrl: 'https://warrencountyny.gov/2027.pdf',
      readOn: '2026-12-26',
    });
    expect(held.diagnostics.heldFutureEdition).toBe(true);
    expect(held.diagnostics.guardFailed).toBe(true);
    expect(held.rows).toHaveLength(0);

    const active = parseCountyLocalDirectory({
      entry: warrenEntry,
      lines,
      sourceUrl: 'https://warrencountyny.gov/2027.pdf',
      readOn: '2027-01-02',
    });
    expect(active.diagnostics.heldFutureEdition).toBe(false);
    expect(active.rows).toHaveLength(1);
  });
});

describe('Beaver list fault guard & CDR-16 fail-closed alarms', () => {
  it('detects ALL 7 known Beaver faulty places, rejects hired firms, excludes pension plans, and fails closed', () => {
    const beaverEntry = makeEntry({
      directory: 'pa-beaver-local-directory',
      state: 'PA',
      county: 'Beaver',
      county_geoid: '42007',
      shape: 'place_blocks',
      expected_kinds: ['borough', 'township', 'city', 'school_district'],
      edition_date: '2026-03-31',
    });

    const expectedPlaces = [
      { name: 'Ohioville', kind: 'borough' as const },
      { name: 'Patterson Heights', kind: 'borough' as const },
      { name: 'South Heights', kind: 'borough' as const },
      { name: 'Vanport', kind: 'township' as const },
      { name: 'Bridgewater', kind: 'borough' as const },
      { name: 'Brighton', kind: 'township' as const },
      { name: 'Independence', kind: 'township' as const },
      { name: 'Industry', kind: 'borough' as const },
      { name: 'Shippingport', kind: 'borough' as const },
      // Pension plan & authority in Census list MUST NOT cause false alarms.
      { name: 'Beaver County Police Pension Plan', kind: 'borough' as const },
      { name: 'Beaver Municipal Authority', kind: 'borough' as const },
    ];

    // Simulate Beaver PDF faults:
    // 1-2. Patterson Heights & Vanport headings aren't parsed as separate blocks (their names land under Ohioville & South Heights)
    // 3-7. Bridgewater, Brighton, Independence, Industry, Shippingport stand in text but yield 0 rows
    // Plus hired auditing & tax firms (Berkheimer, Keystone Collections Group, Maher Duessel CPA).
    const lines = [
      'Borough of Ohioville',
      'Council Members',
      'Robert Adams (R) 2027',
      'Laura Baker (D) 2029',
      'Patterson Heights - see borough office',
      'Auditors',
      'Maher Duessel CPA',
      'Tax Collector',
      'Berkheimer Associates',
      'Borough of South Heights',
      'Council Members',
      'Thomas Clark (R) 2027',
      'Vanport - merged listing',
      'Tax Collector',
      'Keystone Collections Group',
      'Borough of Bridgewater',
      'Planning Commission',
      'Ignored Planner',
      'Township of Brighton',
      'Municipal Authority',
      'Ignored Authority Member',
      'Township of Independence',
      'Zoning Board',
      'Ignored Zoning Member',
      'Borough of Industry',
      'Sewer Authority',
      'Ignored Sewer Member',
      'Borough of Shippingport',
      'Solicitor: Appointed Counsel',
      'Beaver County Police Pension Plan',
      'Beaver Municipal Authority',
    ];

    const parsed = parseCountyLocalDirectory({
      entry: beaverEntry,
      lines,
      sourceUrl: 'https://www.beavercountypa.gov/2026-Final-Beaver-County-Government-Directory.pdf',
      readOn: '2026-12-26',
      expectedPlaces,
    });

    // Fail closed!
    expect(parsed.diagnostics.guardFailed).toBe(true);
    expect(parsed.rows).toHaveLength(0);

    // All 7 faulty Beaver places caught, and NO pension plan or municipal authority false alarm!
    const missingNames = parsed.diagnostics.missingPlacesInText.map((m) => m.place);
    expect(missingNames).toEqual([
      'Patterson Heights',
      'Vanport',
      'Bridgewater',
      'Brighton',
      'Independence',
      'Industry',
      'Shippingport',
    ]);

    // Preceding neighbour identified for the two absorbed places!
    const patterson = parsed.diagnostics.missingPlacesInText.find(
      (m) => m.place === 'Patterson Heights',
    );
    expect(patterson?.precedingUnit).toBe('Ohioville');
    const vanport = parsed.diagnostics.missingPlacesInText.find((m) => m.place === 'Vanport');
    expect(vanport?.precedingUnit).toBe('South Heights');

    // Hired firms rejected!
    expect(parsed.diagnostics.rejectedFirms).toEqual([
      'Maher Duessel CPA',
      'Berkheimer Associates',
      'Keystone Collections Group',
    ]);
  });

  it('fails closed when a body exceeds its seat limit', () => {
    const entry = makeEntry();
    const lines = [
      'Gratton Elementary School District',
      'Board Member',
      'Alice One 2028',
      'Bob Two 2028',
      'Cara Three 2028',
      'Dan Four 2030',
      'Eva Five 2030',
      'Frank Six 2030',
    ];

    const parsed = parseCountyLocalDirectory({
      entry,
      lines,
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
      seatLimits: new Map([['gratton|board member', 5]]),
    });

    expect(parsed.diagnostics.guardFailed).toBe(true);
    expect(parsed.rows).toHaveLength(0);
    expect(parsed.diagnostics.overSeatBodies).toEqual([
      {
        unitName: 'Gratton Elementary School District',
        unitKind: 'school_district',
        officeTitle: 'Board Member',
        count: 6,
        maxSeats: 5,
      },
    ]);
  });
});

describe('CDR-10 edition link discovery, body-by-body comparison, and networked read', () => {
  it('picks the newest edition link by year and date rather than the first link on the page', () => {
    const html = `
      <html><body>
        <a href="/pdf/2024-elected-officials-list.pdf">2024 Elected Officials</a>
        <a href="/pdf/2026-05-01-elected-officials-list.pdf">May 2026 Elected Officials</a>
        <a href="/pdf/2026-12-11-elected-officials-list.pdf">December 2026 Elected Officials</a>
        <a href="/pdf/2025-elected-officials-list.pdf">2025 Elected Officials</a>
      </body></html>
    `;
    const discovered = discoverEditionUrl(html, 'https://www.stanvote.gov/', {
      href_pattern: 'pdf/.*elected-officials-list.*\\.pdf',
      text_pattern: 'Elected\\s+Officials',
      direct_url: 'https://www.stanvote.gov/pdf/elected-officials-list.pdf',
      pick: 'newest_year',
    });
    expect(discovered).toEqual({
      url: 'https://www.stanvote.gov/pdf/2026-12-11-elected-officials-list.pdf',
      year: 2026,
      date: '2026-12-11',
    });

    const missing = discoverEditionUrl(
      '<html><body><a href="/about">About</a></body></html>',
      'https://www.stanvote.gov/',
      {
        href_pattern: 'pdf/.*elected-officials-list.*\\.pdf',
        text_pattern: null,
        direct_url: 'https://www.stanvote.gov/pdf/elected-officials-list.pdf',
        pick: 'newest_year',
      },
    );
    expect(missing).toBeNull();
  });

  it('retains a single missing body on its own during edition-by-body comparison', () => {
    const row = (unitName: string, fullName: string, readOn: string) =>
      directoryRow({
        directory: 'ca-stanislaus-local-directory',
        unit: { state: 'CA', name: unitName, kind: 'school_district', county: 'Stanislaus' },
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        holder: holderName(fullName),
        sourceUrl: 'https://www.stanvote.gov/pdf/elected-officials-list.pdf',
        quote: `${unitName} | Board Member | ${fullName}`,
        readOn,
      });

    const previous = [
      row('Gratton Elementary School District', 'Alice Brooks', '2026-12-11'),
      row('Gratton Elementary School District', 'Carlos Diaz', '2026-12-11'),
      row('Salida Union School District', 'Elena Torres', '2026-12-11'),
    ];
    // Salida is missing in the new edition while Gratton updated.
    const current = [
      row('Gratton Elementary School District', 'Alice Brooks', '2026-12-26'),
      row('Gratton Elementary School District', 'Diane Foster', '2026-12-26'),
    ];

    const diff = compareCountyDirectoryEditions(previous, current);
    expect(diff.retainedBodies).toEqual(['CA|stanislaus|school_district|salida|school board']);
    expect(diff.merged.map((r) => r.holder?.full)).toEqual([
      'Alice Brooks',
      'Diane Foster',
      'Elena Torres',
    ]);
  });

  it('reads an HTML county directory transiently, strips all contact details, and fails closed on missing places', async () => {
    const sanMateo = countyLocalDirectories('CA').find(
      (e) => e.directory === 'ca-san-mateo-school-directory',
    );
    if (!sanMateo) throw new Error('missing San Mateo school directory');

    const html = Buffer.from(`
      <html><body>
        <h2>La Honda-Pescadero Unified School District</h2>
        <h3>Governing Board Member</h3>
        <p>Alice Wilson - 2028 | 123 Main St, Pescadero CA 94060 | 650-555-0199 | alice@home.example</p>
        <p>Brian Young - 2030 (650) 555-0188</p>
      </body></html>
    `);

    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        const verdict = await consume(Readable.from([html]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: html.length,
        });
        return {
          kind: 'streamed',
          bytes: html.length,
          finalUrl: req.url,
          status: 200,
          aborted: verdict === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00.000Z') });

    const ok = await readCountyLocalDirectory(ctx, sanMateo);
    expect(ok.kind).toBe('ok');
    if (ok.kind !== 'ok') return;
    expect(ok.counts.droppedContact).toBe(0);
    expect(ok.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['La Honda-Pescadero Unified School District', 'Alice Wilson', '2028-12-08'],
      ['La Honda-Pescadero Unified School District', 'Brian Young', '2030-12-13'],
    ]);
    const serialized = JSON.stringify(ok);
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('650-555-0199');
    expect(serialized).not.toContain('alice@home.example');
    expect(extractHtmlLines('<div><p>Line One</p><p>Line Two</p></div>')).toEqual([
      'Line One',
      'Line Two',
    ]);
  });
});

describe('Wisconsin 31 county directories, town board guards, turnover hold, and county board districts', () => {
  it('Columbia County parses all 21 town chairs cleanly with zero place names and zero PII', () => {
    const columbia = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-columbia-local-directory',
    );
    if (!columbia) throw new Error('missing Columbia WI entry');

    const towns = [
      'Arlington',
      'Caledonia',
      'Columbus',
      'Courtland',
      'Dekorra',
      'Fort Winnebago',
      'Fountain Prairie',
      'Hampden',
      'Leeds',
      'Lewiston',
      'Lodi',
      'Lowville',
      'Marcellon',
      'Newport',
      'Otsego',
      'Pacific',
      'Randolph',
      'Scott',
      'Springvale',
      'West Point',
      'Wyocena',
    ];

    const lines: string[] = ['Columbia County Official Directory', 'Updated: December 3, 2026'];
    towns.forEach((town, idx) => {
      const tag = String.fromCharCode(65 + (idx % 20));
      lines.push(
        `Town of ${town}`,
        `Town Board Chair: Alice ${tag}anderson 123 Oak Rd, Poynette WI 53955 (608) 555-01${String(idx).padStart(2, '0')} alice@example.com`,
        `Supervisor: Brian ${tag}baker`,
        `Supervisor: Carla ${tag}clark`,
        'CLERK: (Appointed)',
        `Paula ${tag}appointed`,
      );
    });

    const parsed = parseCountyLocalDirectory({
      entry: { ...columbia, county_board: null },
      lines,
      sourceUrl: columbia.edition_link.direct_url,
      readOn: '2026-12-26',
    });

    expect(parsed.diagnostics.guardFailed).toBe(false);
    const chairs = parsed.rows.filter((r) => r.officeTitle === 'Town Board Chair');
    expect(chairs).toHaveLength(21);
    expect(chairs.every((r) => r.role === 'Chair' && r.bodyName === 'Town Board')).toBe(true);
    expect(parsed.rows).toHaveLength(63);
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('123 Oak Rd');
    expect(serialized).not.toContain('555-01');
    expect(serialized).not.toContain('alice@example.com');
    expect(serialized).not.toContain('appointed');
  });

  it('enforces the WI <= 5 combined town board guard (Chair + Supervisors)', () => {
    const waukesha = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-waukesha-local-directory',
    );
    if (!waukesha) throw new Error('missing Waukesha WI entry');

    const fiveMemberLines = [
      'Town of Brookfield',
      'Town Board Chair: Alice One',
      'Supervisors',
      'Brian Two',
      'Carla Three',
      'David Four',
      'Elena Five',
    ];
    const okFive = parseCountyLocalDirectory({
      entry: { ...waukesha, county_board: null },
      lines: fiveMemberLines,
      sourceUrl: waukesha.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(okFive.diagnostics.guardFailed).toBe(false);
    expect(okFive.diagnostics.overSeatBodies).toEqual([]);
    expect(okFive.rows).toHaveLength(5);

    // 1 Chair + 5 Supervisors = 6 members -> violates Wis. Stat. 60.21(1) cap of 5 and fails closed!
    const sixMemberLines = [...fiveMemberLines, 'Frank Six'];
    const failSix = parseCountyLocalDirectory({
      entry: { ...waukesha, county_board: null },
      lines: sixMemberLines,
      sourceUrl: waukesha.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(failSix.diagnostics.guardFailed).toBe(true);
    expect(failSix.rows).toHaveLength(0);
    expect(failSix.diagnostics.overSeatBodies).toEqual([
      {
        unitName: 'Brookfield',
        unitKind: 'town',
        officeTitle: 'Town Board',
        count: 6,
        maxSeats: 5,
      },
    ]);
  });

  it('supports Shape B (Name - Office / Name, Office) as in Calumet County WI', () => {
    const calumet = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-calumet-local-directory',
    );
    if (!calumet) throw new Error('missing Calumet WI entry');

    const lines = [
      'City of Chilton',
      'Thomas Meyer - Mayor',
      'Rachel Weber, Alderperson',
      'Samuel Grant - Clerk (Appointed)',
      'Town of Harrison',
      'Kevin Schulz - Town Board Chair',
      'Laura Becker - Supervisor',
      'Martin Vogel - Supervisor',
    ];
    const parsed = parseCountyLocalDirectory({
      entry: { ...calumet, county_board: null },
      lines,
      sourceUrl: calumet.edition_link.direct_url,
      readOn: '2026-12-26',
    });

    expect(parsed.diagnostics.guardFailed).toBe(false);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Chilton', 'Mayor', 'Thomas Meyer'],
      ['Chilton', 'Alderperson', 'Rachel Weber'],
      ['Harrison', 'Town Board Chair', 'Kevin Schulz'],
      ['Harrison', 'Supervisor', 'Laura Becker'],
      ['Harrison', 'Supervisor', 'Martin Vogel'],
    ]);
  });

  it('enforces the April 20, 2027 turnover hold on WI municipal rows while keeping April 2028 county supervisors and clearing on new editions', () => {
    const grant = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-grant-local-directory',
    );
    if (!grant) throw new Error('missing Grant WI entry');

    const makeBoardLines = (count: number) => [
      'Grant County Board of Supervisors',
      ...Array.from(
        { length: count },
        (_, i) => `District ${String(i + 1)}: Supervisor${String.fromCharCode(65 + i)} Person`,
      ),
    ];

    const lines2026 = [
      'Grant County Directory',
      'Updated: December 10, 2026',
      ...makeBoardLines(17),
      'Town of Boscobel',
      'Town Board Chair: Alice Boscobel',
      'Supervisor: Brian Boscobel',
      'Supervisor: Carla Boscobel',
    ];

    // On 2027-04-19 (day before turnover): municipal + county board rows all active!
    const beforeHold = parseCountyLocalDirectory({
      entry: grant,
      lines: lines2026,
      sourceUrl: grant.edition_link.direct_url,
      readOn: '2027-04-19',
    });
    expect(beforeHold.diagnostics.turnoverHoldActive).toBe(false);
    expect(beforeHold.diagnostics.heldTurnoverRows).toBe(0);
    expect(beforeHold.rows.filter((r) => r.unit.kind === 'town')).toHaveLength(3);
    expect(beforeHold.rows.filter((r) => r.unit.kind === 'county')).toHaveLength(17);

    // On 2027-04-20 (turnover day): 2026 municipal rows HELD (0 emitted), April 2028 county supervisors kept!
    const onHold = parseCountyLocalDirectory({
      entry: grant,
      lines: lines2026,
      sourceUrl: grant.edition_link.direct_url,
      readOn: '2027-04-20',
    });
    expect(onHold.diagnostics.turnoverHoldActive).toBe(true);
    expect(onHold.diagnostics.heldTurnoverRows).toBe(3);
    expect(onHold.rows.filter((r) => r.unit.kind === 'town')).toHaveLength(0);
    expect(onHold.rows.filter((r) => r.unit.kind === 'county')).toHaveLength(17);

    // When the post-election May 2027 edition publishes: hold clears automatically!
    const lines2027 = [
      'Grant County Directory',
      'Updated: May 18, 2027',
      ...makeBoardLines(17),
      'Town of Boscobel',
      'Town Board Chair: Alice Boscobel',
      'Supervisor: Brian Boscobel',
      'Supervisor: Carla Boscobel',
    ];
    const afterRefresh = parseCountyLocalDirectory({
      entry: grant,
      lines: lines2027,
      sourceUrl: grant.edition_link.direct_url,
      readOn: '2027-05-20',
    });
    expect(afterRefresh.diagnostics.editionDate).toBe('2027-05-18');
    expect(afterRefresh.diagnostics.turnoverHoldActive).toBe(false);
    expect(afterRefresh.diagnostics.heldTurnoverRows).toBe(0);
    expect(afterRefresh.rows.filter((r) => r.unit.kind === 'town')).toHaveLength(3);
    expect(afterRefresh.rows.filter((r) => r.unit.kind === 'county')).toHaveLength(17);
  });

  it('parses county board district pages and enforces the exact >=80% district coverage guard and place-name refusal', () => {
    expect(COUNTY_BOARD_MIN_COVERAGE).toBe(0.8);
    const waukesha = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-waukesha-local-directory',
    );
    const ashland = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-ashland-local-directory',
    );
    if (!waukesha || !ashland) throw new Error('missing Waukesha or Ashland WI entry');

    const firstNames = [
      'Alice',
      'Brian',
      'Carla',
      'David',
      'Elena',
      'Frank',
      'Grace',
      'Henry',
      'Irene',
      'Jacob',
      'Karen',
      'Lucas',
      'Maria',
      'Nathan',
      'Olivia',
      'Peter',
      'Quinn',
      'Rachel',
      'Samuel',
      'Tessa',
      'Ulysses',
      'Valerie',
      'Walter',
      'Xander',
      'Yvonne',
    ];
    const lastNames = [
      'Adams',
      'Baker',
      'Clark',
      'Dixon',
      'Evans',
      'Foster',
      'Grant',
      'Hayes',
      'Irwin',
      'Jones',
      'Klein',
      'Lopez',
      'Meyer',
      'Nolan',
      'Olson',
      'Perry',
      'Quirk',
      'Reed',
      'Stone',
      'Terry',
      'Upton',
      'Vance',
      'Walsh',
      'Young',
      'Zeller',
    ];

    const personName = (i: number): string =>
      `${firstNames[i] ?? 'Alex'} ${lastNames[i] ?? 'Smith'}`;

    // Exact 80% boundary: 20 of 25 districts -> ACCEPTED!
    const lines20of25 = [
      'Waukesha County Board of Supervisors',
      ...Array.from(
        { length: 20 },
        (_, i) =>
          `District ${String(i + 1)}: ${personName(i)}${i === 0 ? ' (Chair)' : ''} | 456 Main St, Waukesha WI 53188 (262) 555-0100`,
      ),
    ];
    const ok80 = parseCountyBoardDistricts({
      entry: waukesha,
      lines: lines20of25,
      expectedDistricts: 25,
      termEnd: '2028-04',
      editionDate: '2026',
      sourceUrl: waukesha.edition_link.direct_url,
      readOn: '2026-12-26',
      placeNames: new Set(['waukesha', 'brookfield']),
    });
    expect(ok80.diagnostics).toEqual({
      expectedDistricts: 25,
      capturedDistricts: 20,
      coverage: 0.8,
      accepted: true,
    });
    expect(ok80.rows).toHaveLength(20);
    expect(ok80.rows[0]?.seat).toBe('District 1');
    expect(ok80.rows[0]?.role).toBe('Chair');
    expect(ok80.rows[0]?.holder?.full).toBe('Alice Adams');
    expect(ok80.rows[0]?.termEnd).toBe('2028-04');
    expect(JSON.stringify(ok80.rows)).not.toContain('456 Main St');
    expect(JSON.stringify(ok80.rows)).not.toContain('262');

    // Just below 80%: 19 of 25 districts (76%) -> REJECTED!
    const lines19of25 = [
      'Waukesha County Board of Supervisors',
      ...Array.from({ length: 19 }, (_, i) => `District ${String(i + 1)}: ${personName(i)}`),
    ];
    const reject76 = parseCountyBoardDistricts({
      entry: waukesha,
      lines: lines19of25,
      expectedDistricts: 25,
      termEnd: '2028-04',
      editionDate: '2026',
      sourceUrl: waukesha.edition_link.direct_url,
      readOn: '2026-12-26',
      placeNames: new Set(['waukesha']),
    });
    expect(reject76.diagnostics).toEqual({
      expectedDistricts: 25,
      capturedDistricts: 19,
      coverage: 0.76,
      accepted: false,
    });
    expect(reject76.rows).toHaveLength(0);

    // Place-name refusal inside county board district list (Ashland: La Pointe refused, 18/21 = 85.7% accepted!)
    const ashlandDiag = { refusedPlaceNames: [] as string[], rejectedFirms: [] as string[] };
    const ashlandLines = [
      'Ashland County Board of Supervisors',
      ...Array.from(
        { length: 18 },
        (_, i) => `${String(i + 1)}. ${personName(i)} - Town of Ashland`,
      ),
      '19. La Pointe',
      '20. Vacant',
      '21. Town of Chippewa',
      'Town of Marengo',
      'Town Board Chair: Aaron Marengo',
      'Supervisor: Beth Marengo',
      'Supervisor: Carl Marengo',
    ];
    const ashlandBoard = parseCountyBoardDistricts({
      entry: ashland,
      lines: ashlandLines,
      expectedDistricts: 21,
      termEnd: '2028-04',
      editionDate: '2026',
      sourceUrl: ashland.edition_link.direct_url,
      readOn: '2026-12-26',
      placeNames: new Set(['ashland', 'la pointe', 'chippewa', 'marengo']),
      diagnosticsMut: ashlandDiag,
    });
    expect(ashlandBoard.diagnostics.accepted).toBe(true);
    expect(ashlandBoard.diagnostics.capturedDistricts).toBe(18);
    expect(ashlandBoard.rows).toHaveLength(18);
    expect(ashlandDiag.refusedPlaceNames).toContain('La Pointe');
    expect(ashlandBoard.rows.map((r) => r.holder?.full)).not.toContain('La Pointe');

    // Early-stopped county board (<80%) drops county board rows WITHOUT poisoning valid municipal rows!
    const partialBoardWithMuni = parseCountyLocalDirectory({
      entry: { ...waukesha, county_board: { expected_districts: 25, term_end: '2028-04' } },
      lines: [
        'Waukesha County Board of Supervisors',
        ...Array.from({ length: 8 }, (_, i) => `District ${String(i + 1)}: ${personName(i)}`),
        'Town of Eagle',
        'Town Board Chair: Alice Eagle',
        'Supervisor: Brian Eagle',
        'Supervisor: Carla Eagle',
      ],
      sourceUrl: waukesha.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(partialBoardWithMuni.diagnostics.guardFailed).toBe(false);
    expect(partialBoardWithMuni.diagnostics.countyBoard?.accepted).toBe(false);
    expect(partialBoardWithMuni.diagnostics.countyBoard?.capturedDistricts).toBe(8);
    expect(partialBoardWithMuni.rows.filter((r) => r.unit.kind === 'county')).toHaveLength(0);
    expect(partialBoardWithMuni.rows.filter((r) => r.unit.kind === 'town')).toHaveLength(3);
  });
});
