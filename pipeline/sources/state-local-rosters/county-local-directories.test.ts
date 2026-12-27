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
  parseCountyLocalDirectory,
  parseCountyTermEnd,
  readCountyLocalDirectory,
} from './county-local-directories.ts';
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
    edition_date: '2026-12-11',
    last_election_date: null,
    effective_from: null,
    expected_kinds: ['city', 'school_district', 'special_district'],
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
  it('loads all 9 California county lists with unique keys and 1-line reader export', () => {
    const caEntries = countyLocalDirectories('CA');
    expect(caEntries).toHaveLength(9);
    expect(caEntries.map((e) => e.directory)).toEqual([...SOURCE_IDS]);
    expect(new Set(caEntries.map((e) => e.directory)).size).toBe(9);
    expect(COUNTY_LOCAL_DIRECTORY_KEYS.size).toBeGreaterThanOrEqual(9);
    for (const id of SOURCE_IDS) {
      expect(COUNTY_LOCAL_DIRECTORY_KEYS.has(id)).toBe(true);
    }

    const readers = countyLocalDirectoryReaders('CA');
    expect(readers).toHaveLength(9);
    expect(readers.map(([key]) => key)).toEqual([...SOURCE_IDS]);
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
        county_geoid: '06099',
        census_active: true,
      }),
      rowJurisdiction('census:101400', {
        state: 'CA',
        kind: 'city',
        name: 'Waterford city',
        parent_key: 'county:06099',
        county_geoid: '06099',
        census_active: true,
      }),
      // Unincorporated CDPs / post-office names present in the county (never cities with councils,
      // and must NEVER be accepted as person names).
      rowJurisdiction('census:101401', {
        state: 'CA',
        kind: 'county_subdivision',
        name: 'West Modesto',
        parent_key: 'county:06099',
        county_geoid: '06099',
        census_active: true,
      }),
      rowJurisdiction('census:101402', {
        state: 'CA',
        kind: 'county_subdivision',
        name: 'Crows Landing',
        parent_key: 'county:06099',
        county_geoid: '06099',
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
