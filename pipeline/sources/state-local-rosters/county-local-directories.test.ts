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
  NY_SUPREME_COURT_BY_DIRECTORY,
  SOURCE_IDS,
  areUnitKindsCompatibleForMatch,
  classifyOfficeHeading,
  classifyUnitHeading,
  compareCountyDirectoryEditions,
  countyDirectoryUnitAliases,
  countyLocalDirectories,
  countyLocalDirectoryReaders,
  discoverEditionUrl,
  evaluateCountyDirectoryRefreshSchedule,
  excelSerialToIso,
  extractCsvLines,
  extractHtmlLines,
  extractPdfTextLines,
  isOfficeTitleAsPersonName,
  isPlaceOrJurisdictionName,
  matchCountyBodyToCensusUnit,
  normalizePrintedBodyName,
  nthWeekdayOfMonth,
  overlayCertifiedWinners,
  MT_PRAIRIE_MIN_EXPECTED_ROWS,
  parseBeaverheadAcclamationMinutes,
  parseMtDanielsCountyBoardsHtml,
  parseMtPrairieElectedOfficialsHtml,
  parseCaOimr011Lines,
  parseCaOimr011Pages,
  parseCountyBoardDistricts,
  parseCountyLocalDirectory,
  parseCountyTermEnd,
  parseNySupremeCourtJustices,
  parseOrDp012aLines,
  parseOrDp012aPages,
  parseWasecaDirectoryPages,
  parseWiManitowocTreasurersPages,
  readCountyLocalDirectory,
  reconcileNySupremeCourtBench,
  resolveCountyBodyAlias,
} from './county-local-directories.ts';
import type { PdfLine } from './batch23-shared.ts';
import { createLogger } from '@citizenrun/shared';
import { CountyLocalDirectoriesFileSchema } from '../../lib/data-files.ts';
import {
  directoryRow,
  holderName,
  isNonPersonDirectoryPhrase,
  rowCarriesContact,
} from './types.ts';
import { parsePaButlerReferenceGuideLines } from './pa-county-directories.ts';
import { parseMedinaCountyPdfPages } from './oh-local-directories.ts';
import { parseIaBiStatePages } from './ia-bistate-directories.ts';
import { parseNyChautauquaPdfPages, parseNyLivingstonPdfPages } from './ny-county-books.ts';
import {
  normalizeOttawaMiLigatures,
  parseMiOttawaBookPages,
  parseWiOutagamieBookPages,
} from './mi-wi-extra-books.ts';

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
    voter_report_kind: null,
    term_date_order: 'after_name',
    term_end_day: null,
    skip_words: ['planning commission', 'zoning', 'appointed', 'superintendent', 'general manager'],
    expected_refresh_by: '2027-01-31',
    turnover_hold_on: null,
    edition_date: '2026-12-11',
    last_election_date: null,
    effective_from: null,
    expected_kinds: ['city', 'school_district', 'special_district'],
    county_board: null,
    column_split: false,
    title_after_name: false,
    name_order: 'first_last',
    max_bytes: null,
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
  it('loads all 588 county lists across 33 states with unique keys and 1-line reader export', () => {
    const allEntries = countyLocalDirectories();
    const caEntries = countyLocalDirectories('CA');
    const wiEntries = countyLocalDirectories('WI');
    const nyEntries = countyLocalDirectories('NY');
    const waEntries = countyLocalDirectories('WA');
    const txEntries = countyLocalDirectories('TX');
    const orEntries = countyLocalDirectories('OR');
    const miEntries = countyLocalDirectories('MI');
    const ilEntries = countyLocalDirectories('IL');
    const mnEntries = countyLocalDirectories('MN');
    const ndEntries = countyLocalDirectories('ND');
    const sdEntries = countyLocalDirectories('SD');
    const ksEntries = countyLocalDirectories('KS');
    const paEntries = countyLocalDirectories('PA');
    const njEntries = countyLocalDirectories('NJ');
    const ohEntries = countyLocalDirectories('OH');
    const moEntries = countyLocalDirectories('MO');
    expect(CountyLocalDirectoriesFileSchema.safeParse(allEntries).success).toBe(true);
    expect(allEntries).toHaveLength(600);
    expect(caEntries).toHaveLength(18);
    expect(wiEntries).toHaveLength(63);
    expect(nyEntries).toHaveLength(35);
    expect(miEntries).toHaveLength(32);
    expect(ilEntries).toHaveLength(64);
    expect(mnEntries).toHaveLength(55);
    expect(ndEntries).toHaveLength(25);
    expect(sdEntries).toHaveLength(18);
    expect(ksEntries).toHaveLength(41);
    expect(paEntries).toHaveLength(26);
    expect(njEntries).toHaveLength(9);
    expect(ohEntries).toHaveLength(36);
    expect(moEntries).toHaveLength(21);
    expect(countyLocalDirectories('IA')).toHaveLength(2);
    expect(waEntries).toHaveLength(6);
    expect(txEntries).toHaveLength(11);
    expect(orEntries).toHaveLength(4);
    expect(countyLocalDirectories('GA')).toHaveLength(17);
    expect(countyLocalDirectories('MT')).toHaveLength(8);
    expect(countyLocalDirectories('SC')).toHaveLength(5);
    expect(countyLocalDirectories('VA')).toHaveLength(4);
    expect(countyLocalDirectories('WY')).toHaveLength(13);
    expect(countyLocalDirectories('AZ')).toHaveLength(1);
    expect(countyLocalDirectories('ID')).toHaveLength(5);
    expect(countyLocalDirectories('DE')).toHaveLength(1);
    expect(countyLocalDirectories('MD')).toHaveLength(2);
    expect(countyLocalDirectories('WV')).toHaveLength(11);
    expect(countyLocalDirectories('AL')).toHaveLength(3);
    expect(countyLocalDirectories('AR')).toHaveLength(3);
    expect(countyLocalDirectories('KY')).toHaveLength(5);
    expect(countyLocalDirectories('LA')).toHaveLength(1);
    expect(countyLocalDirectories('MS')).toHaveLength(1);
    expect(countyLocalDirectories('TN')).toHaveLength(23);
    expect(countyLocalDirectories('PA')).toHaveLength(26);
    expect(countyLocalDirectories('NJ')).toHaveLength(9);
    expect(allEntries.map((e) => e.directory)).toEqual([...SOURCE_IDS]);
    expect(caEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('ca-')),
    );
    expect(wiEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('wi-')),
    );
    expect(nyEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('ny-')),
    );
    expect(miEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('mi-')),
    );
    expect(ilEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('il-')),
    );
    expect(mnEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('mn-')),
    );
    expect(paEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('pa-')),
    );
    expect(njEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('nj-')),
    );
    expect(waEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('wa-')),
    );
    expect(txEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('tx-')),
    );
    expect(ohEntries.map((e) => e.directory)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('oh-')),
    );
    expect(new Set(allEntries.map((e) => e.directory)).size).toBe(600);
    expect(COUNTY_LOCAL_DIRECTORY_KEYS.size).toBe(600);
    for (const id of SOURCE_IDS) {
      expect(COUNTY_LOCAL_DIRECTORY_KEYS.has(id)).toBe(true);
    }

    const caReaders = countyLocalDirectoryReaders('CA');
    expect(caReaders).toHaveLength(18);
    expect(caReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('ca-')));

    const wiReaders = countyLocalDirectoryReaders('WI');
    expect(wiReaders).toHaveLength(63);
    expect(wiReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('wi-')));
    const paReaders = countyLocalDirectoryReaders('PA');
    expect(paReaders).toHaveLength(26);
    expect(paReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('pa-')));

    const njReaders = countyLocalDirectoryReaders('NJ');
    expect(njReaders).toHaveLength(9);
    expect(njReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('nj-')));
    const wiMunicipalBooks = wiEntries.filter((e) => !e.directory.endsWith('-county-board'));
    expect(wiMunicipalBooks).toHaveLength(46);
    expect(wiMunicipalBooks.every((e) => e.turnover_hold_on === '2027-04-20')).toBe(true);
    expect(wiMunicipalBooks.every((e) => e.expected_refresh_by === '2027-07-31')).toBe(true);
    expect(wiEntries.filter((e) => e.county_board !== null)).toHaveLength(48);

    const miReaders = countyLocalDirectoryReaders('MI');
    expect(miReaders).toHaveLength(32);
    expect(miReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('mi-')));

    const ilReaders = countyLocalDirectoryReaders('IL');
    expect(ilReaders).toHaveLength(64);
    expect(ilReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('il-')));

    const mnReaders = countyLocalDirectoryReaders('MN');
    expect(mnReaders).toHaveLength(55);
    expect(mnReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('mn-')));

    const nyReaders = countyLocalDirectoryReaders('NY');
    expect(nyReaders).toHaveLength(35);
    expect(nyReaders.map(([key]) => key)).toEqual(SOURCE_IDS.filter((id) => id.startsWith('ny-')));
    expect(nyEntries.every((e) => e.county_geoid.startsWith('36'))).toBe(true);
    expect(nyEntries.filter((e) => e.directory === 'ny-warren-local-directory')).toHaveLength(1);
    expect(nyEntries.filter((e) => e.effective_from === '2027-01-01').map((e) => e.county)).toEqual(
      ['Clinton', 'Warren', 'Wayne'],
    );
    expect(nyEntries.filter((e) => e.column_split).map((e) => e.county)).toEqual([
      'Broome',
      'Delaware',
      'Essex',
      'Oswego',
    ]);
    expect(countyLocalDirectoryReaders('WA')).toHaveLength(6);
    expect(countyLocalDirectoryReaders('TX')).toHaveLength(11);
    expect(countyLocalDirectoryReaders('OR')).toHaveLength(4);
    expect(countyLocalDirectoryReaders('ID')).toHaveLength(5);
    expect(countyLocalDirectoryReaders('WY').map(([key]) => key)).toEqual([
      'wy-audit-special-district-budgets',
      'wy-uinta-local-directory',
      'wy-weston-local-directory',
      'wy-carbon-local-directory',
      'wy-park-local-directory',
      'wy-crook-local-directory',
      'wy-platte-local-directory',
      'wy-teton-local-directory',
      'wy-albany-local-directory',
      'wy-sheridan-local-directory',
      'wy-converse-local-directory',
      'wy-johnson-local-directory',
      'wy-niobrara-local-directory',
    ]);
    expect(countyLocalDirectoryReaders('ND')).toHaveLength(25);
    expect(countyLocalDirectoryReaders('SD')).toHaveLength(18);
    expect(countyLocalDirectoryReaders('KS')).toHaveLength(41);
    expect(countyLocalDirectoryReaders('OH')).toHaveLength(36);
    expect(countyLocalDirectoryReaders('IA')).toHaveLength(2);
    expect(countyLocalDirectoryReaders('MO')).toHaveLength(21);
    expect(countyLocalDirectoryReaders('FL')).toHaveLength(31);
    expect(countyLocalDirectoryReaders('FL').map(([key]) => key)).toEqual(
      SOURCE_IDS.filter((id) => id.startsWith('fl-')),
    );
    expect(countyLocalDirectoryReaders('DE')).toHaveLength(1);
    expect(countyLocalDirectoryReaders('MD')).toHaveLength(2);
    expect(countyLocalDirectoryReaders('SC')).toHaveLength(5);
    expect(countyLocalDirectoryReaders('VA')).toHaveLength(4);
    expect(countyLocalDirectoryReaders('WV')).toHaveLength(11);
    expect(countyLocalDirectoryReaders('AL')).toHaveLength(3);
    expect(countyLocalDirectoryReaders('AR')).toHaveLength(3);
    expect(countyLocalDirectoryReaders('GA')).toHaveLength(17);
    expect(countyLocalDirectoryReaders('KY')).toHaveLength(5);
    expect(countyLocalDirectoryReaders('LA')).toHaveLength(1);
    expect(countyLocalDirectoryReaders('MS')).toHaveLength(1);
    expect(countyLocalDirectoryReaders('TN')).toHaveLength(23);
    expect(countyLocalDirectoryReaders('PA')).toHaveLength(26);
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

    // Missing places raise alarms without emptying valid places by default; strict mode fails closed.
    expect(parsed.diagnostics.guardFailed).toBe(false);
    expect(parsed.rows.length).toBeGreaterThan(0);

    const strictParsed = parseCountyLocalDirectory({
      entry: beaverEntry,
      lines,
      sourceUrl: 'https://www.beavercountypa.gov/2026-Final-Beaver-County-Government-Directory.pdf',
      readOn: '2026-12-26',
      expectedPlaces,
      failOnMissingPlaces: true,
    });
    expect(strictParsed.diagnostics.guardFailed).toBe(true);
    expect(strictParsed.rows).toHaveLength(0);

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

describe('New York 22 county directories: two-column PDF split, 2027 holds, Cayuga expiry, and zero PII', () => {
  it('splits two-column PDFs cleanly left-then-right without interleaving (Broome, Essex, Delaware)', () => {
    const broome = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-broome-local-directory',
    );
    const delaware = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-delaware-local-directory',
    );
    const essex = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-essex-local-directory',
    );
    if (!broome || !delaware || !essex) throw new Error('missing Broome/Delaware/Essex NY entries');

    // Broome-style two-column page with full-width header, asymmetric label/value pairs in each
    // column, plus a single-column trailing page that must NOT be split in half.
    const broomePage1: PdfLine[] = [
      [{ str: 'Broome County 2026 Municipal Officials Directory', x: 140, y: 740, width: 340 }],
      [
        { str: 'Town of Chenango', x: 36, y: 700, width: 120 },
        { str: 'Town of Conklin', x: 320, y: 700, width: 110 },
      ],
      [
        { str: 'Supervisor:', x: 36, y: 680, width: 65 },
        { str: 'Alice Brooks', x: 140, y: 680, width: 85 },
        { str: 'Supervisor:', x: 320, y: 680, width: 65 },
        { str: 'Daniel Carter', x: 425, y: 680, width: 90 },
      ],
      [
        { str: 'Councilman:', x: 36, y: 660, width: 70 },
        { str: 'Brian Ellis', x: 140, y: 660, width: 75 },
        { str: 'Town Clerk:', x: 320, y: 660, width: 65 },
        { str: 'Elena Foster', x: 425, y: 660, width: 85 },
      ],
      [
        { str: 'Highway Superintendent:', x: 36, y: 640, width: 120 },
        { str: 'Clara Grant', x: 165, y: 640, width: 80 },
        { str: 'Town Justice:', x: 320, y: 640, width: 75 },
        { str: 'Frank Hayes', x: 425, y: 640, width: 80 },
      ],
    ];
    const broomePage2: PdfLine[] = [
      [{ str: 'Village of Endicott', x: 36, y: 700, width: 120 }],
      [
        { str: 'Mayor:', x: 36, y: 680, width: 45 },
        { str: 'Grace Howard', x: 110, y: 680, width: 90 },
      ],
    ];

    const broomeLines = extractPdfTextLines([broomePage1, broomePage2], broome.column_split);
    expect(broomeLines).toEqual([
      'Broome County 2026 Municipal Officials Directory',
      'Town of Chenango',
      'Supervisor: Alice Brooks',
      'Councilman: Brian Ellis',
      'Highway Superintendent: Clara Grant',
      'Town of Conklin',
      'Supervisor: Daniel Carter',
      'Town Clerk: Elena Foster',
      'Town Justice: Frank Hayes',
      'Village of Endicott',
      'Mayor: Grace Howard',
    ]);

    const broomeParsed = parseCountyLocalDirectory({
      entry: broome,
      lines: broomeLines,
      sourceUrl: broome.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(broomeParsed.diagnostics.guardFailed).toBe(false);
    expect(broomeParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Chenango', 'Supervisor', 'Alice Brooks'],
      ['Chenango', 'Councilmember', 'Brian Ellis'],
      ['Chenango', 'Highway Superintendent', 'Clara Grant'],
      ['Conklin', 'Supervisor', 'Daniel Carter'],
      ['Conklin', 'Clerk', 'Elena Foster'],
      ['Conklin', 'Town Justice', 'Frank Hayes'],
      ['Endicott', 'Mayor', 'Grace Howard'],
    ]);

    // Delaware-style two-column PDF with (H) home and (B) business phone markers stripped cleanly.
    const delawarePage: PdfLine[] = [
      [
        { str: 'Town of Andes', x: 40, y: 700, width: 95 },
        { str: 'Town of Bovina', x: 320, y: 700, width: 100 },
      ],
      [
        { str: 'Supervisor: Henry Irving (H) 845-555-0101', x: 40, y: 680, width: 220 },
        { str: 'Supervisor: Irene Jacobs (B) 607-555-0102', x: 320, y: 680, width: 220 },
      ],
      [
        { str: 'Town Clerk: Jacob Kelly (H) 845-555-0103', x: 40, y: 660, width: 220 },
        { str: 'Supt. of Highways: Karen Lewis', x: 320, y: 660, width: 200 },
      ],
    ];
    const delawareLines = extractPdfTextLines([delawarePage], delaware.column_split);
    const delawareParsed = parseCountyLocalDirectory({
      entry: delaware,
      lines: delawareLines,
      sourceUrl: delaware.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(delawareParsed.diagnostics.guardFailed).toBe(false);
    expect(delawareParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Andes', 'Supervisor', 'Henry Irving'],
      ['Andes', 'Clerk', 'Jacob Kelly'],
      ['Bovina', 'Supervisor', 'Irene Jacobs'],
      ['Bovina', 'Highway Superintendent', 'Karen Lewis'],
    ]);
    expect(JSON.stringify(delawareParsed.rows)).not.toContain('555-010');
    expect(JSON.stringify(delawareParsed.rows)).not.toContain('(H)');
    expect(JSON.stringify(delawareParsed.rows)).not.toContain('(B)');

    // Essex-style two-column PDF (minimal width=0 items across two columns).
    const essexPage: PdfLine[] = [
      [
        { str: 'Town of Jay', x: 40, y: 700, width: 0 },
        { str: 'Town of Keene', x: 330, y: 700, width: 0 },
      ],
      [
        { str: 'Supervisor: Liam Morris', x: 40, y: 680, width: 0 },
        { str: 'Supervisor: Maya Nolan', x: 330, y: 680, width: 0 },
      ],
      [
        { str: 'Town Board: Nora Owens', x: 40, y: 660, width: 0 },
        { str: 'Village Justice: Owen Parker', x: 330, y: 660, width: 0 },
      ],
    ];
    const essexLines = extractPdfTextLines([essexPage], essex.column_split);
    const essexParsed = parseCountyLocalDirectory({
      entry: essex,
      lines: essexLines,
      sourceUrl: essex.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(essexParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Jay', 'Supervisor', 'Liam Morris'],
      ['Jay', 'Councilmember', 'Nora Owens'],
      ['Keene', 'Supervisor', 'Maya Nolan'],
      ['Keene', 'Village Justice', 'Owen Parker'],
    ]);
  });

  it('holds Clinton and Warren 2027 editions until 2027-01-01 and activates them on/after 2027-01-01', async () => {
    const clinton = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-clinton-local-directory',
    );
    const warren = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-warren-local-directory',
    );
    if (!clinton || !warren) throw new Error('missing Clinton/Warren NY entries');

    expect(clinton.effective_from).toBe('2027-01-01');
    expect(warren.effective_from).toBe('2027-01-01');

    const clintonLines = [
      'Town of Beekmantown | Supervisor | Paula Quinn | 2029 | R',
      'Town of Beekmantown | Town Clerk | Robert Shaw | 2029 | D',
    ];
    const warrenLines = [
      'Town of Bolton | Supervisor | Sarah Taylor | 2029 | R',
      'Town of Bolton | Town Justice | Thomas Upton | 2030 | R',
    ];

    // Before 2027-01-01: both emit 0 rows with heldFutureEdition=true.
    for (const day of ['2026-12-27', '2026-12-31']) {
      const heldClinton = parseCountyLocalDirectory({
        entry: clinton,
        lines: clintonLines,
        sourceUrl: clinton.edition_link.direct_url,
        readOn: day,
      });
      expect(heldClinton.diagnostics.heldFutureEdition).toBe(true);
      expect(heldClinton.rows).toHaveLength(0);

      const heldWarren = parseCountyLocalDirectory({
        entry: warren,
        lines: warrenLines,
        sourceUrl: warren.edition_link.direct_url,
        readOn: day,
      });
      expect(heldWarren.diagnostics.heldFutureEdition).toBe(true);
      expect(heldWarren.rows).toHaveLength(0);
    }

    // On 2027-01-01 and after: both activate cleanly!
    const activeClinton = parseCountyLocalDirectory({
      entry: clinton,
      lines: clintonLines,
      sourceUrl: clinton.edition_link.direct_url,
      readOn: '2027-01-01',
    });
    expect(activeClinton.diagnostics.heldFutureEdition).toBe(false);
    expect(activeClinton.diagnostics.guardFailed).toBe(false);
    expect(
      activeClinton.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Beekmantown', 'Supervisor', 'Paula Quinn', '2029'],
      ['Beekmantown', 'Clerk', 'Robert Shaw', '2029'],
    ]);

    const activeWarren = parseCountyLocalDirectory({
      entry: warren,
      lines: warrenLines,
      sourceUrl: warren.edition_link.direct_url,
      readOn: '2027-01-01',
    });
    expect(activeWarren.diagnostics.heldFutureEdition).toBe(false);
    expect(activeWarren.diagnostics.guardFailed).toBe(false);
    expect(
      activeWarren.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Bolton', 'Supervisor', 'Sarah Taylor', '2029'],
      ['Bolton', 'Town Justice', 'Thomas Upton', '2030'],
    ]);

    // Networked readCountyLocalDirectory short-circuits with `deferred` and 0 network calls before 2027-01-01,
    // and reads HTML cleanly on 2027-01-01.
    let fetchCount = 0;
    const html = Buffer.from(`
      <html><body><table>
        <tr><td>Town of Beekmantown</td><td>Supervisor</td><td>Paula Quinn</td><td>2029</td><td>R</td></tr>
        <tr><td>Town of Beekmantown</td><td>Town Clerk</td><td>Robert Shaw</td><td>2029</td><td>D</td></tr>
      </table></body></html>
    `);
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        fetchCount += 1;
        await consume(Readable.from([html]), {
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
          aborted: false,
        };
      },
    };

    const preCtx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-31T23:00:00.000Z') });
    const deferredClinton = await readCountyLocalDirectory(preCtx, clinton);
    const deferredWarren = await readCountyLocalDirectory(preCtx, warren);
    expect(deferredClinton).toEqual({ kind: 'deferred', directory: 'ny-clinton-local-directory' });
    expect(deferredWarren).toEqual({ kind: 'deferred', directory: 'ny-warren-local-directory' });
    expect(fetchCount).toBe(0);

    const postCtx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-01T12:00:00.000Z') });
    const liveClinton = await readCountyLocalDirectory(postCtx, clinton);
    expect(liveClinton.kind).toBe('ok');
    expect(fetchCount).toBe(1);
    if (liveClinton.kind === 'ok') {
      expect(liveClinton.rows).toHaveLength(2);
    }
  });

  it('Cayuga County April 2026 book seats 2026 terms through Dec 31, drops <= 2026-12-31 on 2027-01-01, and keeps post-New-Year terms', () => {
    const cayuga = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-cayuga-local-directory',
    );
    if (!cayuga) throw new Error('missing Cayuga NY entry');
    expect(cayuga.edition_date).toBe('2026-04-15');

    const lines = [
      'Cayuga County 2026 Directory of Officials',
      'Revised: April 15, 2026',
      'Town of Aurelius',
      'Supervisor: Alan Expiring 2026 | 1241 West Genesee Rd, Auburn NY 13021 | 315-555-0100',
      'Town Clerk: Betty Expiring 2026 | clerk@aurelius.example',
      'Councilman',
      'Charles Running 2027',
      'Diane Running 2028',
      'Town Justice: Edward Longterm 2029',
      'Highway Superintendent: Frank Expiring 2026',
      'Town of Brutus',
      'Supervisor: Grace Continuing 2028',
      'Town Clerk: Hannah Hired (Appt)',
      'Councilperson',
      'Ivan Continuing 2027',
      'Vacant 2027',
      'Highway Superintendent: Jack Hired (Appt)',
      'Town of Ledyard',
      'Tax Collector: Kelly Expiring 12/31/2026',
      'Town of Venice',
      'Supervisor: Liam Expiring 2026',
      'Town Clerk: Mona Typo 20256',
      'Councilman: Nora Continuing 2028',
    ];

    // On 2026-12-27 (before New Year): all 11 valid elected non-vacant seats (including 2026 terms)
    // seat; appointed heads, Vacant, and malformed year typo `20256` are excluded, and zero PII appears.
    const dec27 = parseCountyLocalDirectory({
      entry: cayuga,
      lines,
      sourceUrl: cayuga.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(dec27.diagnostics.guardFailed).toBe(false);
    expect(dec27.diagnostics.expiredTermRows).toBe(0);
    expect(dec27.rows).toHaveLength(11);
    expect(dec27.unreadLines).toContain('Venice | Clerk | Mona Typo 20256');
    expect(dec27.rows.map((r) => r.holder?.full)).not.toContain('Hannah Hired');
    expect(dec27.rows.map((r) => r.holder?.full)).not.toContain('Jack Hired');
    expect(JSON.stringify(dec27.rows)).not.toContain('1241 West Genesee');
    expect(JSON.stringify(dec27.rows)).not.toContain('315-555-0100');
    expect(JSON.stringify(dec27.rows)).not.toContain('clerk@aurelius.example');

    // On 2027-01-01 (New Year turnover): ALL 5 seats with printed termEnd <= 2026-12-31 are NOT seated,
    // while ALL 6 seats running past New Year (2027/2028/2029) seat cleanly!
    const jan01 = parseCountyLocalDirectory({
      entry: cayuga,
      lines,
      sourceUrl: cayuga.edition_link.direct_url,
      readOn: '2027-01-01',
    });
    expect(jan01.diagnostics.guardFailed).toBe(false);
    expect(jan01.diagnostics.expiredTermRows).toBe(5);
    expect(jan01.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Aurelius', 'Councilmember', 'Charles Running', '2027'],
      ['Aurelius', 'Councilmember', 'Diane Running', '2028'],
      ['Aurelius', 'Town Justice', 'Edward Longterm', '2029'],
      ['Brutus', 'Supervisor', 'Grace Continuing', '2028'],
      ['Brutus', 'Councilmember', 'Ivan Continuing', '2027'],
      ['Venice', 'Councilmember', 'Nora Continuing', '2028'],
    ]);
    // Verify NONE of the 5 expiring 2026 rows leaked through!
    for (const expired of [
      'Alan Expiring',
      'Betty Expiring',
      'Frank Expiring',
      'Kelly Expiring',
      'Liam Expiring',
    ]) {
      expect(jan01.rows.map((r) => r.holder?.full)).not.toContain(expired);
    }
  });

  it('handles NY dot-leaders, Lewis staff cards, deputy closing, voter-ID/PII stripping, and Erie Excel serial dates', () => {
    const stLawrence = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-st-lawrence-local-directory',
    );
    const lewis = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-lewis-local-directory',
    );
    const onondaga = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-onondaga-local-directory',
    );
    const herkimer = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-herkimer-local-directory',
    );
    const steuben = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-steuben-local-directory',
    );
    if (!stLawrence || !lewis || !onondaga || !herkimer || !steuben) {
      throw new Error('missing NY entries');
    }

    // 1. St. Lawrence dot-leader lines + appointed assessor closing.
    const slParsed = parseCountyLocalDirectory({
      entry: stLawrence,
      lines: [
        'Town of Canton',
        'Supervisor ...................... Mary Adams (D)',
        'Town Clerk / Tax Collector ...... Heidi Baker (R)',
        'Assessor ........................ Appointed Person',
        'Town Justice .................... Peter Clark (R)',
      ],
      sourceUrl: stLawrence.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(slParsed.rows.map((r) => [r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Supervisor', 'Mary Adams', 'Democratic'],
      ['Clerk', 'Heidi Baker', 'Republican'],
      ['Town Justice', 'Peter Clark', 'Republican'],
    ]);

    // 2. Lewis category-after-name (`staff_cards`).
    const lewisParsed = parseCountyLocalDirectory({
      entry: lewis,
      lines: [
        'Town of Lowville',
        'Rachel Davis',
        'Supervisor',
        'Samuel Evans',
        'Town Clerk',
        'Terry Ignored',
        'Deputy Town Clerk',
      ],
      sourceUrl: lewis.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(lewisParsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Supervisor', 'Rachel Davis'],
      ['Clerk', 'Samuel Evans'],
    ]);

    // 3. Onondaga voter number & home address stripping + Supreme Court / Acting Justice refusal.
    const onondagaParsed = parseCountyLocalDirectory({
      entry: onondaga,
      lines: [
        'Town of Camillus | Supervisor | Victor Fisher Voter ID: 98765432 45 Maple Ave, Camillus NY 13031 | 2027 | R',
        'Town of Camillus | Supreme Court Justice | Wendy StateJudge | 2030 | D',
        'Town of Camillus | Acting Town Justice | Xavier Acting | 2028 | R',
        'Town of Camillus | Town Justice | Yvette LocalJudge NY00456789 | 2029 | D',
      ],
      sourceUrl: onondaga.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(onondagaParsed.rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Supervisor', 'Victor Fisher', '2027'],
      ['Town Justice', 'Yvette LocalJudge', '2029'],
    ]);
    expect(JSON.stringify(onondagaParsed.rows)).not.toContain('98765432');
    expect(JSON.stringify(onondagaParsed.rows)).not.toContain('NY00456789');
    expect(JSON.stringify(onondagaParsed.rows)).not.toContain('45 Maple Ave');

    // 4. Herkimer Deputy Supervisor immediately closes the section.
    const herkimerParsed = parseCountyLocalDirectory({
      entry: herkimer,
      lines: [
        'Town of Frankfort',
        'Supervisor',
        'Zachary Miller',
        'Deputy Supervisor',
        'Aaron Deputy',
        'Highway Supt.',
        'Brenda Road',
      ],
      sourceUrl: herkimer.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(herkimerParsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Supervisor', 'Zachary Miller'],
      ['Highway Superintendent', 'Brenda Road'],
    ]);

    // 5. Steuben expired 2025 term never seats on 2026-12-27.
    const steubenParsed = parseCountyLocalDirectory({
      entry: steuben,
      lines: [
        'Town of Avoca',
        'Supervisor: Old Holder 12/31/2025',
        'Councilmember: Current Holder 12/31/2027',
      ],
      sourceUrl: steuben.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(steubenParsed.diagnostics.expiredTermRows).toBe(1);
    expect(steubenParsed.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Current Holder', '2027-12-31'],
    ]);

    // 6. Erie Excel serial date conversion.
    expect(excelSerialToIso(46387)).toBe('2026-12-31');
    expect(excelSerialToIso(46752)).toBe('2027-12-31');
    expect(excelSerialToIso(123)).toBeNull();
  });
});

describe('voter-system reports (Oregon DP-012(A) and California OIMR011)', () => {
  it('parses Oregon DP-012(A) by x-coordinate columns, maps printed dates strictly to termStart (never termEnd), drops all PII, and prevents Curry mayor misattribution', () => {
    const umatilla = countyLocalDirectories('OR').find(
      (e) => e.directory === 'or-umatilla-local-directory',
    );
    if (!umatilla) throw new Error('missing Umatilla OR entry');
    expect(umatilla.voter_report_kind).toBe('or_dp012a');

    const row = (y: number, cols: readonly [number, string][]): PdfLine =>
      cols.map(([x, str]) => ({ str, x, y, width: Math.max(str.length * 5, 20) }));

    const page: PdfLine[] = [
      row(780, [[20, 'OCVR Report DP-012(A) Board Member Report Run Date: 05/28/2026']]),
      row(760, [
        [20, 'Voter ID'],
        [95, 'Name'],
        [230, 'Mailing Address'],
        [400, 'Phone'],
        [500, 'Start Date'],
        [590, 'Status'],
        [650, 'Assignment'],
      ]),
      row(735, [[20, 'District: Echo Fire District']]),
      row(720, [[20, 'Director, Position 5']]),
      row(705, [
        [20, '10492831'],
        [95, 'HARRIS, KELVIN'],
        [230, '742 Evergreen Terrace, Echo OR 97826'],
        [400, '541-555-0199'],
        [500, '07/01/2025'],
        [590, 'A'],
        [650, 'Elected'],
      ]),
      row(685, [[20, 'District: City of Ukiah']]),
      row(670, [[20, 'Council, Position 4']]),
      row(655, [
        [20, '20481922'],
        [95, 'PARKER, JORDAN A'],
        [230, 'PO Box 404, Ukiah OR 97880'],
        [400, '(541) 555-0144'],
        [500, '01/15/2026'],
        [590, 'A'],
        [650, 'Appointed'],
      ]),
      // Inactive historical row must be skipped.
      row(640, [
        [20, '30918273'],
        [95, 'FORMER, INACTIVE'],
        [230, '12 Old Rd, Ukiah OR 97880'],
        [400, '541-555-0188'],
        [500, '01/01/2021'],
        [590, 'I'],
        [650, 'Elected'],
      ]),
      // Vacant position increments positionsCount and vacantPositions without emitting a holder.
      row(620, [[20, 'Council, Position 5']]),
      row(605, [
        [20, '00000000'],
        [95, 'Vacant'],
        [230, ''],
        [400, ''],
        [500, ''],
        [590, ''],
        [650, ''],
      ]),
      // Curry report guard: a city mayor printed right after a fire district heading must attach to the city, never the fire district!
      row(585, [[20, 'Pistol River Rural Fire Protection District']]),
      row(570, [[20, 'City of Brookings, Mayor']]),
      row(555, [
        [20, '40918274'],
        [95, 'NELSON, GAIL'],
        [230, '898 Elk Dr, Brookings OR 97415'],
        [400, '541-555-0123'],
        [500, '01/06/2025'],
        [590, 'A'],
        [650, 'Elected'],
      ]),
      // Future term start later than readOn waits.
      row(535, [[20, 'Council, Position 1']]),
      row(520, [
        [20, '50918275'],
        [95, 'FUTURE, WINNER'],
        [230, '100 Main St, Brookings OR 97415'],
        [400, '541-555-0177'],
        [500, '01/01/2027'],
        [590, 'A'],
        [650, 'Elected'],
      ]),
    ];

    const parsed = parseOrDp012aPages({
      entry: umatilla,
      pages: [page],
      sourceUrl: umatilla.edition_link.direct_url,
      readOn: '2026-12-26',
    });

    expect(parsed.diagnostics.guardFailed).toBe(false);
    expect(parsed.diagnostics.reportKind).toBe('or_dp012a');
    expect(parsed.diagnostics.positionsCount).toBe(5);
    expect(parsed.diagnostics.vacantPositions).toBe(2);
    expect(parsed.diagnostics.futureTermStartRows).toBe(1);
    expect(parsed.diagnostics.droppedPiiTokens).toBeGreaterThan(0);

    expect(
      parsed.rows.map((r) => ({
        unit: r.unit.name,
        kind: r.unit.kind,
        office: r.officeTitle,
        seat: r.seat,
        holder: r.holder?.full,
        selection: r.selection,
        termStart: r.termStart,
        termEnd: r.termEnd,
      })),
    ).toEqual([
      {
        unit: 'Echo Fire District',
        kind: 'special_district',
        office: 'Director',
        seat: 'Position 5',
        holder: 'Kelvin Harris',
        selection: 'elected',
        termStart: '2025-07-01',
        termEnd: null,
      },
      {
        unit: 'Ukiah',
        kind: 'city',
        office: 'Councilmember',
        seat: 'Position 4',
        holder: 'Jordan A Parker',
        selection: 'appointed',
        termStart: '2026-01-15',
        termEnd: null,
      },
      {
        unit: 'Brookings',
        kind: 'city',
        office: 'Mayor',
        seat: null,
        holder: 'Gail Nelson',
        selection: 'elected',
        termStart: '2025-01-06',
        termEnd: null,
      },
    ]);

    // CRITICAL OR TRAP: every DP-012(A) row must have termEnd === null and termStart populated.
    expect(parsed.rows.every((r) => r.termEnd === null && r.termStart !== null)).toBe(true);

    // CRITICAL PII GUARD: zero voter IDs, street addresses, PO boxes, or phone numbers anywhere in output!
    const serialized = JSON.stringify(parsed.rows);
    for (const secret of [
      '10492831',
      '20481922',
      '40918274',
      '742 Evergreen',
      'PO Box 404',
      '898 Elk Dr',
      '541-555-0199',
      '541-555-0144',
      '541-555-0123',
    ]) {
      expect(serialized).not.toContain(secret);
    }

    // Also verify pipe-delimited line parser parity and pre-election edition refusal.
    const lineParsed = parseOrDp012aLines({
      entry: umatilla,
      lines: [
        'OCVR Report DP-012(A) Run Date: 05/28/2026',
        'Voter ID | Name | Mailing Address | Phone | Start Date | Status | Assignment',
        'Umatilla River Water Control District, 2',
        'Director, Position 3',
        '66123456 | TURNER, JANET | 210 River Rd, Hermiston OR 97838 | 541-555-0111 | 07/01/2025 | A | Elected',
      ],
      sourceUrl: umatilla.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(lineParsed.rows).toHaveLength(1);
    expect(lineParsed.rows[0]?.termStart).toBe('2025-07-01');
    expect(lineParsed.rows[0]?.termEnd).toBeNull();
    expect(JSON.stringify(lineParsed.rows)).not.toContain('66123456');
    expect(JSON.stringify(lineParsed.rows)).not.toContain('210 River Rd');
    expect(JSON.stringify(lineParsed.rows)).not.toContain('541-555-0111');

    const staleReport = parseOrDp012aLines({
      entry: { ...umatilla, edition_date: '2025-03-19', last_election_date: '2025-05-20' },
      lines: ['OCVR Report DP-012(A) Run Date: 03/19/2025'],
      sourceUrl: umatilla.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(staleReport.diagnostics.refusedPreElectionEdition).toBe(true);
    expect(staleReport.diagnostics.guardFailed).toBe(true);
    expect(staleReport.rows).toEqual([]);
  });

  it('parses California OIMR011 by x-coordinate columns, drops all PII, excludes state/judicial/MAC offices, and filters December 2026 expired terms', () => {
    const ventura = countyLocalDirectories('CA').find(
      (e) => e.directory === 'ca-ventura-local-directory',
    );
    if (!ventura) throw new Error('missing Ventura CA entry');
    expect(ventura.voter_report_kind).toBe('ca_oimr011');

    const row = (y: number, cols: readonly [number, string][]): PdfLine =>
      cols.map(([x, str]) => ({ str, x, y, width: Math.max(str.length * 5, 20) }));

    const page: PdfLine[] = [
      row(780, [[20, 'OIMR011 Incumbent List by Office ID Report Date: 12/09/2026']]),
      row(760, [
        [20, 'Voter ID'],
        [95, 'Incumbent'],
        [220, 'Residence Address'],
        [370, 'Phone'],
        [455, 'Start Date'],
        [540, 'End Date'],
        [625, 'How Seated'],
      ]),
      // Non-local state/judicial/MAC sections must be skipped completely.
      row(735, [[20, '0101 - Member of the State Assembly, District 38']]),
      row(720, [
        [20, '9100001'],
        [95, 'STATE, LAWMAKER'],
        [220, '10 Capitol Mall, Sacramento CA 95814'],
        [370, '805-555-0101'],
        [455, '12/02/2024'],
        [540, '12/07/2028'],
        [625, 'Elected'],
      ]),
      row(700, [[20, '0102 - Justice of the Court of Appeal, Second Appellate District']]),
      row(685, [
        [20, '9100002'],
        [95, 'APPEAL, JUDGE'],
        [220, '200 E Santa Clara St, Ventura CA 93001'],
        [370, '805-555-0102'],
        [455, '01/02/2023'],
        [540, '01/02/2035'],
        [625, 'Elected'],
      ]),
      row(665, [[20, '0103 - Oak Park Municipal Advisory Council (MAC)']]),
      row(650, [
        [20, '9100003'],
        [95, 'ADVISORY, MEMBER'],
        [220, '500 Kanan Rd, Oak Park CA 91377'],
        [370, '805-555-0103'],
        [455, '12/06/2024'],
        [540, '12/08/2028'],
        [625, 'Elected'],
      ]),
      // Local special district: one expired on Dec 4 2026, one current to Dec 1 2028.
      row(625, [[20, '0412 - Ojai Valley Sanitary District']]),
      row(610, [[20, 'For Director, Division 3']]),
      row(595, [
        [20, '9200010'],
        [95, 'MORGAN, LAURA R'],
        [220, '1072 Tico Rd, Ojai CA 93023'],
        [370, '(805) 555-0190'],
        [455, '12/06/2024'],
        [540, '12/01/2028'],
        [625, 'Elected'],
      ]),
      row(580, [
        [20, '9200011'],
        [95, 'OUTGOING, SPECIAL'],
        [220, '204 Signal St, Ojai CA 93023'],
        [370, '805-555-0191'],
        [455, '12/02/2022'],
        [540, '12/04/2026'],
        [625, 'Elected'],
      ]),
      // Local school district: one expired on Dec 11 2026, one current Appointed in Lieu to Dec 8 2028.
      row(555, [[20, '0501 - Simi Valley Unified School District']]),
      row(540, [[20, 'For Governing Board Member, Trustee Area B']]),
      row(525, [
        [20, '9300020'],
        [95, 'JENSEN, KAREN'],
        [220, '101 W Cochran St, Simi Valley CA 93065'],
        [370, '805-555-0155'],
        [455, '12/13/2024'],
        [540, '12/08/2028'],
        [625, 'Appointed in Lieu'],
      ]),
      row(510, [
        [20, '9300021'],
        [95, 'OUTGOING, SCHOOL'],
        [220, '875 E Cochran St, Simi Valley CA 93065'],
        [370, '805-555-0156'],
        [455, '12/09/2022'],
        [540, '12/11/2026'],
        [625, 'Elected'],
      ]),
      // Harbor district with Appointed commissioner.
      row(485, [[20, '0610 - Oxnard Harbor District']]),
      row(470, [[20, 'For Harbor Commissioner']]),
      row(455, [
        [20, '9400030'],
        [95, 'REYES, MARCO A'],
        [220, '333 Ponoma St, Port Hueneme CA 93041'],
        [370, '805-555-0177'],
        [455, '01/15/2025'],
        [540, '12/03/2027'],
        [625, 'Appointed'],
      ]),
    ];

    const parsed = parseCaOimr011Pages({
      entry: ventura,
      pages: [page],
      sourceUrl: ventura.edition_link.direct_url,
      readOn: '2026-12-26',
    });

    expect(parsed.diagnostics.guardFailed).toBe(false);
    expect(parsed.diagnostics.reportKind).toBe('ca_oimr011');
    expect(parsed.diagnostics.expiredTermRows).toBe(2);
    expect(parsed.diagnostics.skippedNonLocalRows).toBeGreaterThanOrEqual(3);
    expect(parsed.diagnostics.droppedPiiTokens).toBeGreaterThan(0);

    expect(
      parsed.rows.map((r) => ({
        unit: r.unit.name,
        kind: r.unit.kind,
        office: r.officeTitle,
        seat: r.seat,
        holder: r.holder?.full,
        selection: r.selection,
        termStart: r.termStart,
        termEnd: r.termEnd,
      })),
    ).toEqual([
      {
        unit: 'Ojai Valley Sanitary District',
        kind: 'special_district',
        office: 'Director',
        seat: 'Division 3',
        holder: 'Laura R Morgan',
        selection: 'elected',
        termStart: '2024-12-06',
        termEnd: '2028-12-01',
      },
      {
        unit: 'Simi Valley Unified School District',
        kind: 'school_district',
        office: 'Board Member',
        seat: 'Trustee Area B',
        holder: 'Karen Jensen',
        selection: 'elected',
        termStart: '2024-12-13',
        termEnd: '2028-12-08',
      },
      {
        unit: 'Oxnard Harbor District',
        kind: 'special_district',
        office: 'Commissioner',
        seat: null,
        holder: 'Marco A Reyes',
        selection: 'appointed',
        termStart: '2025-01-15',
        termEnd: '2027-12-03',
      },
    ]);

    // CRITICAL PII GUARD: zero voter IDs, residence addresses, or phone numbers anywhere in output!
    const serialized = JSON.stringify(parsed.rows);
    for (const secret of [
      '9200010',
      '9300020',
      '9400030',
      '1072 Tico Rd',
      '101 W Cochran',
      '333 Ponoma St',
      '805-555-0190',
      '805-555-0155',
      '805-555-0177',
    ]) {
      expect(serialized).not.toContain(secret);
    }

    // Pipe-delimited line helper parity.
    const lineParsed = parseCaOimr011Lines({
      entry: ventura,
      lines: [
        'OIMR011 Incumbent List by Office ID Report Date: 12/09/2026',
        'Voter ID | Incumbent | Residence Address | Phone | Start Date | End Date | How Seated',
        'Ojai Water Conservation District (Landowner)',
        'For Director',
        '9500040 | FLORES, JUAN P | 150 Maricopa Hwy, Ojai CA 93023 | 805-555-0166 | 12/05/2025 | 12/07/2029 | Elected',
      ],
      sourceUrl: ventura.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(lineParsed.rows).toHaveLength(1);
    expect(lineParsed.rows[0]?.termStart).toBe('2025-12-05');
    expect(lineParsed.rows[0]?.termEnd).toBe('2029-12-07');
    expect(JSON.stringify(lineParsed.rows)).not.toContain('9500040');
    expect(JSON.stringify(lineParsed.rows)).not.toContain('150 Maricopa');
  });
});

describe('Washington county lists including Skagit dike and drainage districts', () => {
  it('parses Skagit dike and drainage commissioners with full last-day ISO term ends', () => {
    const skagitDdi = countyLocalDirectories('WA').find(
      (e) => e.directory === 'wa-skagit-dike-drainage-directory',
    );
    if (!skagitDdi) throw new Error('missing Skagit dike & drainage entry');

    const lines = [
      'Skagit County Dike and Drainage District Elected Officials',
      'Dike District No. 1',
      'Commissioner Position 1: Alice Miller 2029',
      'Commissioner Position 2: Brian Nelson 2031',
      'Commissioner Position 3: Carla Olsen 2027',
      'Drainage District No. 14',
      'Commissioner Position 1: David Peterson 2029',
      'Commissioner Position 2: Elena Quinn 2031',
      'Commissioner Position 3: Frank Roberts 2027',
      'Consolidated Diking District No. 22',
      'Commissioner Position 1: Grace Stevens 2031',
      'Dike and Drainage Improvement District No. 5',
      'Commissioner Position 1: Henry Taylor 2029',
    ];

    const parsed = parseCountyLocalDirectory({
      entry: skagitDdi,
      lines,
      sourceUrl: skagitDdi.edition_link.direct_url,
      readOn: '2026-12-26',
    });

    expect(parsed.diagnostics.guardFailed).toBe(false);
    expect(parsed.rows).toHaveLength(8);
    expect(parsed.rows.every((r) => r.unit.kind === 'special_district')).toBe(true);
    expect(parsed.rows.every((r) => r.officeTitle === 'Commissioner')).toBe(true);
    expect(parsed.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Dike District No. 1', 'Position 1', 'Alice Miller', '2029-12-31'],
      ['Dike District No. 1', 'Position 2', 'Brian Nelson', '2031-12-31'],
      ['Dike District No. 1', 'Position 3', 'Carla Olsen', '2027-12-31'],
      ['Drainage District No. 14', 'Position 1', 'David Peterson', '2029-12-31'],
      ['Drainage District No. 14', 'Position 2', 'Elena Quinn', '2031-12-31'],
      ['Drainage District No. 14', 'Position 3', 'Frank Roberts', '2027-12-31'],
      ['Consolidated Diking District No. 22', 'Position 1', 'Grace Stevens', '2031-12-31'],
      ['Dike and Drainage Improvement District No. 5', 'Position 1', 'Henry Taylor', '2029-12-31'],
    ]);
  });

  it('handles San Juan next-election-above-office, Cowlitz term positions, and Skagit hospital street address refusal', () => {
    const sanJuan = countyLocalDirectories('WA').find(
      (e) => e.directory === 'wa-san-juan-local-directory',
    );
    const skagit = countyLocalDirectories('WA').find(
      (e) => e.directory === 'wa-skagit-local-directory',
    );
    if (!sanJuan || !skagit) throw new Error('missing WA entries');

    const sjParsed = parseCountyLocalDirectory({
      entry: sanJuan,
      lines: ['Port of Lopez', 'Next Election: 2027', 'Commissioner No. 1', 'Karen Adams'],
      sourceUrl: sanJuan.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(sjParsed.rows).toHaveLength(1);
    expect(sjParsed.rows[0]?.unit.name).toBe('Port of Lopez');
    expect(sjParsed.rows[0]?.termEnd).toBe('2027-12-31');

    const skagitParsed = parseCountyLocalDirectory({
      entry: skagit,
      lines: [
        'Public Hospital District No. 1',
        '1415 E Kincaid St, Mount Vernon, WA 98274',
        'Commissioner Position 1: Linda Brooks 2029',
        '300 Hospital Parkway, Sedro-Woolley, WA 98284',
        'Commissioner Position 2: Martin Clark 2031',
      ],
      sourceUrl: skagit.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(skagitParsed.rows).toHaveLength(2);
    expect(skagitParsed.rows.every((r) => r.unit.name === 'Public Hospital District No. 1')).toBe(
      true,
    );
    expect(JSON.stringify(skagitParsed.rows)).not.toContain('1415 E Kincaid');
    expect(JSON.stringify(skagitParsed.rows)).not.toContain('300 Hospital Parkway');
  });
});

describe('Texas county lists: 57 dual-listed cities keep their mayor and bare years resolve to May', () => {
  it('preserves all 57 primary Texas city mayors when county directories overlap with conflicting names, while seating uncovered special districts', () => {
    const txDirs = countyLocalDirectories('TX').map((e) => e.directory);
    expect(txDirs).toHaveLength(11);

    const primaryMayors: RosterHolding[] = [];
    const countyMayors: RosterHolding[] = [];

    for (let i = 1; i <= 57; i++) {
      const officeKey = `tx-city-${String(i).padStart(2, '0')}-mayor`;
      const primaryName = `Primary Mayor${String(i).padStart(2, '0')}`;
      // In 5 of the 57 cities the county directory prints a different mayor name.
      const countyName = i <= 5 ? `County Alternate${String(i).padStart(2, '0')}` : primaryName;
      const countyDir = txDirs[(i - 1) % txDirs.length] ?? 'tx-atascosa-local-directory';

      primaryMayors.push(
        makeHolding(officeKey, primaryName, {
          directory: 'tx-tml',
          proof: {
            source_url: 'https://directory.tml.org/profile/city',
            quote: `Mayor: ${primaryName}`,
            confidence: 'medium',
            checked_at: '2026-12-20T06:00:00.000Z',
          },
        }),
      );
      countyMayors.push(
        makeHolding(officeKey, countyName, {
          directory: countyDir,
          proof: {
            source_url: 'https://county.tx.gov/officials.pdf',
            quote: `Mayor: ${countyName}`,
            confidence: 'medium',
            checked_at: '2026-12-25T06:00:00.000Z',
          },
        }),
      );
    }

    // Uncovered Texas hospital district board fills cleanly from Brazoria county list.
    const uncoveredHospital = makeHolding('tx-sweeny-hospital-board', 'Dana Turner', {
      directory: 'tx-brazoria-local-directory',
    });

    const filtered = leagueFallback(
      [...primaryMayors, ...countyMayors, uncoveredHospital],
      [],
      [],
      COUNTY_LOCAL_DIRECTORY_KEYS,
    );

    const seats = new Map<string, number>();
    for (let i = 1; i <= 57; i++) seats.set(`tx-city-${String(i).padStart(2, '0')}-mayor`, 1);
    seats.set('tx-sweeny-hospital-board', 5);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats,
      derived: [],
      holdings: filtered,
    });

    // ALL 57 Texas cities keep their primary mayor (0 mayors wiped despite 5 differing names) + uncovered hospital seats!
    const mayorHoldings = merged.officeholders.filter((h) => h.office_key.endsWith('-mayor'));
    expect(mayorHoldings).toHaveLength(57);
    for (let i = 1; i <= 57; i++) {
      expect(merged.people.map((p) => p.name)).toContain(
        `Primary Mayor${String(i).padStart(2, '0')}`,
      );
    }
    expect(merged.people.map((p) => p.name)).toContain('Dana Turner');
  });

  it('parses Brazoria last-name-first MUD boards and Ellis May bare-year term ends', () => {
    const brazoria = countyLocalDirectories('TX').find(
      (e) => e.directory === 'tx-brazoria-local-directory',
    );
    const ellis = countyLocalDirectories('TX').find(
      (e) => e.directory === 'tx-ellis-local-directory',
    );
    if (!brazoria || !ellis) throw new Error('missing TX entries');

    const brazoriaParsed = parseCountyLocalDirectory({
      entry: brazoria,
      lines: [
        'Brazoria County MUD No. 17 Board of Commissioner s | Asst Vice President | Johnson, Arthur',
        'Sweeny Hospital District | Director | Turner, Dana',
      ],
      sourceUrl: brazoria.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(
      brazoriaParsed.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.role,
        r.holder?.full,
      ]),
    ).toEqual([
      [
        'Brazoria County MUD No. 17',
        'special_district',
        'Director',
        'Assistant Vice President',
        'Arthur Johnson',
      ],
      ['Sweeny Hospital District', 'special_district', 'Director', null, 'Dana Turner'],
    ]);

    const ellisParsed = parseCountyLocalDirectory({
      entry: ellis,
      lines: ['MIDLOTHIAN ISD | PLACE 1 AT-LARGE VOTE FOR 1 | Parker, Ryan | 2027'],
      sourceUrl: ellis.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(ellisParsed.rows).toHaveLength(1);
    expect(ellisParsed.rows[0]?.unit.kind).toBe('school_district');
    expect(ellisParsed.rows[0]?.termEnd).toBe('2027-05-31');
  });
});

describe('county-scoped printed-body-name to Census unit alias table', () => {
  it('resolves aliases by county and unit kind while blocking school/water-to-town namesake collisions', () => {
    expect(countyDirectoryUnitAliases().length).toBeGreaterThanOrEqual(45);
    expect(normalizePrintedBodyName('Milton-Freewater Unified School District, 5R', 'OR')).toBe(
      'milton-freewater unified school district',
    );
    expect(normalizePrintedBodyName('Lakeview Point MUD', 'TX')).toBe(
      'lakeview point municipal utility district',
    );
    expect(normalizePrintedBodyName('Fire Protection District 09', 'WA')).toBe(
      'fire protection district 9',
    );

    // Same county (Umatilla OR 41059): Echo Fire District vs City of Echo resolve to separate Census units!
    const echoFire = resolveCountyBodyAlias({
      state: 'OR',
      countyGeoid: '41059',
      printedName: 'Echo Fire District',
      unitKind: 'special_district',
    });
    const echoCity = resolveCountyBodyAlias({
      state: 'OR',
      countyGeoid: '41059',
      printedName: 'City of Echo',
      unitKind: 'city',
    });
    expect(echoFire?.census_unit_key).toBe('census:111770');
    expect(echoCity?.census_unit_key).toBe('census:209210');

    // Namesake isolation: querying a town/city kind can NEVER match a school or special district alias!
    expect(
      resolveCountyBodyAlias({
        state: 'OR',
        countyGeoid: '41059',
        printedName: 'Echo Fire District',
        unitKind: 'town',
      }),
    ).toBeNull();
    expect(
      resolveCountyBodyAlias({
        state: 'TX',
        countyGeoid: '48139',
        printedName: 'MIDLOTHIAN ISD',
        unitKind: 'city',
      }),
    ).toBeNull();
    expect(
      resolveCountyBodyAlias({
        state: 'OR',
        countyGeoid: '41059',
        printedName: 'Milton-Freewater Water Control District',
        unitKind: 'city',
      }),
    ).toBeNull();

    // Cross-county isolation: Skagit WA (53057) alias never resolves in Clallam WA (53009).
    expect(
      resolveCountyBodyAlias({
        state: 'WA',
        countyGeoid: '53009',
        printedName: 'Fire Protection District 09',
        unitKind: 'special_district',
      }),
    ).toBeNull();
    expect(
      resolveCountyBodyAlias({
        state: 'WA',
        countyGeoid: '53057',
        printedName: 'Fire Protection District 09',
        unitKind: 'special_district',
      })?.census_unit_key,
    ).toBe('census:159181');

    // End-to-end matchCountyBodyToCensusUnit never joins a water/school district to a same-named town in Census units.
    expect(areUnitKindsCompatibleForMatch('school_district', 'town')).toBe(false);
    expect(areUnitKindsCompatibleForMatch('special_district', 'city')).toBe(false);
    expect(areUnitKindsCompatibleForMatch('special_district', 'special_district')).toBe(true);

    const townWaterford = rowJurisdiction('census:999100', {
      state: 'CA',
      kind: 'city',
      name: 'Waterford',
      parent_key: 'county:06099',
      census_active: true,
    });
    expect(
      matchCountyBodyToCensusUnit(
        {
          state: 'CA',
          countyGeoid: '06099',
          printedName: 'Waterford',
          unitKind: 'special_district',
        },
        [townWaterford],
      ),
    ).toBeNull();
    expect(
      matchCountyBodyToCensusUnit(
        {
          state: 'CA',
          countyGeoid: '06099',
          printedName: 'City of Waterford',
          unitKind: 'city',
        },
        [townWaterford],
      ),
    ).toEqual({
      censusUnitKey: 'census:999100',
      censusName: 'Waterford',
      matchedBy: 'census',
    });
  });
});

describe('New York Monroe, Niagara, Tioga, Warren pre-2027 hold, and January refresh cadence', () => {
  it('skips Monroe banner heading, parses Tioga/Niagara, holds Warren until 2027-01-01, and schedules Jan/Dec weekly reads', () => {
    const monroe = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-monroe-local-directory',
    );
    const tioga = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-tioga-local-directory',
    );
    const warren = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-warren-local-directory',
    );
    if (!monroe || !tioga || !warren) throw new Error('missing NY entries');

    expect(warren.effective_from).toBe('2027-01-01');
    expect(
      evaluateCountyDirectoryRefreshSchedule({
        today: '2026-12-27',
        lastReadOn: null,
        effectiveFrom: warren.effective_from,
      }),
    ).toEqual({
      shouldRead: false,
      reason: 'deferred_effective_from',
      nextScheduledReadOn: '2027-01-01',
    });
    expect(
      evaluateCountyDirectoryRefreshSchedule({
        today: '2027-01-06',
        lastReadOn: '2027-01-01',
        effectiveFrom: warren.effective_from,
      }).reason,
    ).toBe('january_turnover_round');

    const monroeParsed = parseCountyLocalDirectory({
      entry: monroe,
      lines: [
        'Offices and office holders | Supervisor | Ignored HeaderName | 2027 | R',
        'Village of Churchville | Village Trustee | Diane Foster | 2027 | R',
      ],
      sourceUrl: monroe.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(monroeParsed.rows).toHaveLength(1);
    expect(monroeParsed.rows[0]?.unit.name).toBe('Churchville');
    expect(monroeParsed.rows[0]?.termEnd).toBe('2027-04-06');

    const tiogaParsed = parseCountyLocalDirectory({
      entry: tioga,
      lines: ['Newark Valley Town Offices | Superintendent of Highways | Samuel Taylor | 2028 | R'],
      sourceUrl: tioga.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(tiogaParsed.rows).toHaveLength(1);
    expect(tiogaParsed.rows[0]?.unit.name).toBe('Newark Valley');
    expect(tiogaParsed.rows[0]?.officeTitle).toBe('Highway Superintendent');
    expect(tiogaParsed.rows[0]?.termEnd).toBe('2028-12-31');
  });
});

describe('New York eight additional county directories (Cortland, Seneca, Otsego, Franklin, Fulton, Wayne, Jefferson councils, Cattaraugus text edition)', () => {
  it('parses Cortland, Seneca, Otsego, and Franklin with zero PII, bracketed parties, justice blocks, and appointed closing', () => {
    const ny = countyLocalDirectories('NY');
    const cortland = ny.find((e) => e.directory === 'ny-cortland-local-directory');
    const seneca = ny.find((e) => e.directory === 'ny-seneca-local-directory');
    const otsego = ny.find((e) => e.directory === 'ny-otsego-local-directory');
    const franklin = ny.find((e) => e.directory === 'ny-franklin-local-directory');
    if (!cortland || !seneca || !otsego || !franklin) {
      throw new Error('missing Cortland, Seneca, Otsego, or Franklin NY entries');
    }

    // 1. Cortland: office line, then name + party + first-elected year + term end year; home addresses below.
    const cortlandLines = [
      'Cortland County 2026 Elected Officials',
      'Town of Cortlandville',
      'Supervisor',
      'Gregory Leach R 2018 2027',
      '4121 Terrace Rd, Cortland NY 13045',
      '607-555-0110',
      'Town Clerk',
      'Kristin Rocco-Petrella (D) 2020 2026',
      'PO Box 188, McGraw NY 13101',
      'Town Justice',
      'Thomas Miller (R) 2019 2029',
      'Village of Homer',
      'Mayor',
      'Harold McCabe R 2022 2028',
    ];
    const cortlandDec = parseCountyLocalDirectory({
      entry: cortland,
      lines: cortlandLines,
      sourceUrl: cortland.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(cortlandDec.diagnostics.guardFailed).toBe(false);
    expect(
      cortlandDec.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.party,
        r.termEnd,
      ]),
    ).toEqual([
      ['town', 'Cortlandville', 'Supervisor', 'Gregory Leach', 'Republican', '2027-12-31'],
      ['town', 'Cortlandville', 'Clerk', 'Kristin Rocco-Petrella', 'Democratic', '2026-12-31'],
      ['town', 'Cortlandville', 'Town Justice', 'Thomas Miller', 'Republican', '2029-12-31'],
      ['village', 'Homer', 'Mayor', 'Harold McCabe', 'Republican', '2028-04-06'],
    ]);
    expect(cortlandDec.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(cortlandDec.rows)).not.toContain('4121 Terrace');
    expect(JSON.stringify(cortlandDec.rows)).not.toContain('PO Box 188');

    // On 2027-01-01, Cortland's 2026-12-31 seat expires cleanly while 2027/2028/2029 continue.
    const cortlandJan = parseCountyLocalDirectory({
      entry: cortland,
      lines: cortlandLines,
      sourceUrl: cortland.edition_link.direct_url,
      readOn: '2027-01-01',
    });
    expect(cortlandJan.diagnostics.expiredTermRows).toBe(1);
    expect(cortlandJan.rows.map((r) => r.holder?.full)).toEqual([
      'Gregory Leach',
      'Thomas Miller',
      'Harold McCabe',
    ]);

    // 2. Seneca: dotted leader lines + multi-line councilmembers on their own lines, no term ends printed.
    const senecaParsed = parseCountyLocalDirectory({
      entry: seneca,
      lines: [
        'Town of Fayette',
        'Supervisor ...................... Jeffrey Trout 1439 Yellow Tavern Rd, Waterloo NY 13165',
        'Town Clerk ...................... Nancy Murray clerk@fayette.example 315-555-0192',
        'Councilmembers',
        'Thomas Murray RD 2 Box 45, Waterloo NY 13165',
        'Keith Tidball 2110 County Route 121, Seneca Falls NY 13148',
        'Village of Waterloo',
        'Mayor ........................... Walter Bennett (R)',
      ],
      sourceUrl: seneca.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(senecaParsed.diagnostics.guardFailed).toBe(false);
    expect(
      senecaParsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['town', 'Fayette', 'Supervisor', 'Jeffrey Trout'],
      ['town', 'Fayette', 'Clerk', 'Nancy Murray'],
      ['town', 'Fayette', 'Councilmember', 'Thomas Murray'],
      ['town', 'Fayette', 'Councilmember', 'Keith Tidball'],
      ['village', 'Waterloo', 'Mayor', 'Walter Bennett'],
    ]);
    expect(senecaParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(senecaParsed.rows)).not.toContain('Yellow Tavern');
    expect(JSON.stringify(senecaParsed.rows)).not.toContain('RD 2 Box 45');
    expect(JSON.stringify(senecaParsed.rows)).not.toContain('clerk@fayette.example');

    // 3. Otsego: HTML blocks, same-name town vs village, justices, Health Officer closing, cut phones dropped.
    const otsegoHtml = `
      <html><body>
        <h3>Town of Morris</h3>
        <p>Supervisor: Peter DeGroot 142 State Route 23, Morris NY 13808 (607) 555-0140</p>
        <p>Town Justices</p>
        <p>Evelyn Harper harper@otsego.example</p>
        <p>607-555-</p>
        <p>Health Officer</p>
        <p>Dr. Staff Physician</p>
        <h3>Village of Morris</h3>
        <p>Mayor: Rachel Lindholm</p>
        <p>Trustee: Nathan Cole</p>
      </body></html>
    `;
    const otsegoParsed = parseCountyLocalDirectory({
      entry: otsego,
      lines: extractHtmlLines(otsegoHtml),
      sourceUrl: otsego.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(otsegoParsed.diagnostics.guardFailed).toBe(false);
    expect(
      otsegoParsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['town', 'Morris', 'Supervisor', 'Peter DeGroot'],
      ['town', 'Morris', 'Town Justice', 'Evelyn Harper'],
      ['village', 'Morris', 'Mayor', 'Rachel Lindholm'],
      ['village', 'Morris', 'Trustee', 'Nathan Cole'],
    ]);
    expect(otsegoParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(otsegoParsed.unreadLines).toEqual([]);
    expect(JSON.stringify(otsegoParsed.rows)).not.toContain('State Route 23');
    expect(JSON.stringify(otsegoParsed.rows)).not.toContain('607-555');

    // 4. Franklin: PDF office-and-name lines + TOWN JUSTICE / TOWN JUSTICES block with bracketed party [R]/[D].
    const franklinParsed = parseCountyLocalDirectory({
      entry: franklin,
      lines: [
        'Franklin County 2026 Directory',
        'Town of Malone',
        'Supervisor: Andrea Stewart [R] 27 Airport Rd, Malone NY 12953 518-555-0181',
        'TOWN JUSTICES',
        'David Martin [R] 2027',
        'Laura Brooks [D] 2029',
        'Village of Malone',
        'Mayor: Joseph Riccio [D] 343 West Main St, Malone NY 12953',
      ],
      sourceUrl: franklin.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(franklinParsed.diagnostics.guardFailed).toBe(false);
    expect(
      franklinParsed.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.party,
        r.termEnd,
      ]),
    ).toEqual([
      ['town', 'Malone', 'Supervisor', 'Andrea Stewart', 'Republican', null],
      ['town', 'Malone', 'Town Justice', 'David Martin', 'Republican', '2027-12-31'],
      ['town', 'Malone', 'Town Justice', 'Laura Brooks', 'Democratic', '2029-12-31'],
      ['village', 'Malone', 'Mayor', 'Joseph Riccio', 'Democratic', null],
    ]);
    expect(franklinParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(franklinParsed.rows)).not.toContain('Airport Rd');
  });

  it('parses Fulton 6-column HTML table and holds Wayne 2027 edition until 2027-01-01', async () => {
    const ny = countyLocalDirectories('NY');
    const fulton = ny.find((e) => e.directory === 'ny-fulton-local-directory');
    const wayne = ny.find((e) => e.directory === 'ny-wayne-local-directory');
    if (!fulton || !wayne) throw new Error('missing Fulton or Wayne NY entries');

    // Fulton: 6-column HTML table (Municipality | Title | Name | Party | Term | Term Up)
    const fultonHtml = `
      <html><body><table>
        <tr><th>Municipality</th><th>Title</th><th>Name</th><th>Party</th><th>Term</th><th>Term Up</th></tr>
        <tr><td>Town of Broadalbin</td><td>Supervisor</td><td>Sheila Perry</td><td>R</td><td>4 yrs</td><td>12/31/2027</td></tr>
        <tr><td>Village of Broadalbin</td><td>Mayor</td><td>Lawrence Cornell</td><td>R</td><td>4 yrs</td><td>2028</td></tr>
        <tr><td>City of Johnstown</td><td>Mayor</td><td>Amy Praught</td><td>R</td><td>4 yrs</td><td>12/31/2029</td></tr>
        <tr><td>Town of Johnstown</td><td>Councilman</td><td>Walter Lane</td><td>R</td><td>4 yrs</td><td>12/31/2026</td></tr>
        <tr><td>Town of Mayfield</td><td>Town Justice</td><td>Michael Grant</td><td>D</td><td>4 yrs</td><td>12/31/2028</td></tr>
      </table></body></html>
    `;
    const fultonLines = extractHtmlLines(fultonHtml);
    const fultonDec = parseCountyLocalDirectory({
      entry: fulton,
      lines: fultonLines,
      sourceUrl: fulton.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(fultonDec.diagnostics.guardFailed).toBe(false);
    expect(
      fultonDec.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.party,
        r.termEnd,
      ]),
    ).toEqual([
      ['town', 'Broadalbin', 'Supervisor', 'Sheila Perry', 'Republican', '2027-12-31'],
      ['village', 'Broadalbin', 'Mayor', 'Lawrence Cornell', 'Republican', '2028-04-06'],
      ['city', 'Johnstown', 'Mayor', 'Amy Praught', 'Republican', '2029-12-31'],
      ['town', 'Johnstown', 'Councilmember', 'Walter Lane', 'Republican', '2026-12-31'],
      ['town', 'Mayfield', 'Town Justice', 'Michael Grant', 'Democratic', '2028-12-31'],
    ]);
    expect(fultonDec.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // On 2027-01-01, Town of Johnstown's 2026-12-31 councilman expires cleanly.
    const fultonJan = parseCountyLocalDirectory({
      entry: fulton,
      lines: fultonLines,
      sourceUrl: fulton.edition_link.direct_url,
      readOn: '2027-01-01',
    });
    expect(fultonJan.diagnostics.expiredTermRows).toBe(1);
    expect(fultonJan.rows.map((r) => r.holder?.full)).not.toContain('Walter Lane');

    // Wayne: 2027 edition held until 2027-01-01 (both parse-time and network readCountyLocalDirectory).
    expect(wayne.effective_from).toBe('2027-01-01');
    const wayneLines = [
      'Town of Palmyra | Supervisor | Kenneth Miller 1180 Canandaigua Rd, Palmyra NY 14522 | 2029 | R',
      'Village of Palmyra | Mayor | Richard Husk | 2028 | R',
      'Town of Sodus | Town Justice | Carol Bennett | 2029 | D',
    ];
    const wayneHeld = parseCountyLocalDirectory({
      entry: wayne,
      lines: wayneLines,
      sourceUrl: wayne.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(wayneHeld.diagnostics.heldFutureEdition).toBe(true);
    expect(wayneHeld.rows).toHaveLength(0);

    const bucket = createMemoryBucket();
    const preCtx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2026-12-31T23:00:00.000Z'),
    });
    expect(await readCountyLocalDirectory(preCtx, wayne)).toEqual({
      kind: 'deferred',
      directory: 'ny-wayne-local-directory',
    });

    const wayneActive = parseCountyLocalDirectory({
      entry: wayne,
      lines: wayneLines,
      sourceUrl: wayne.edition_link.direct_url,
      readOn: '2027-01-01',
    });
    expect(wayneActive.diagnostics.heldFutureEdition).toBe(false);
    expect(wayneActive.diagnostics.guardFailed).toBe(false);
    expect(
      wayneActive.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['town', 'Palmyra', 'Supervisor', 'Kenneth Miller', '2029-12-31'],
      ['village', 'Palmyra', 'Mayor', 'Richard Husk', '2028-04-06'],
      ['town', 'Sodus', 'Town Justice', 'Carol Bennett', '2029-12-31'],
    ]);
    expect(wayneActive.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(wayneActive.rows)).not.toContain('Canandaigua Rd');
  });

  it('splits Jefferson County cleanly across its two county pages (towns vs city/village councils) with zero duplication', () => {
    const ny = countyLocalDirectories('NY');
    const jeffersonTowns = ny.find((e) => e.directory === 'ny-jefferson-local-directory');
    const jeffersonCouncils = ny.find((e) => e.directory === 'ny-jefferson-councils-directory');
    if (!jeffersonTowns || !jeffersonCouncils) {
      throw new Error('missing Jefferson NY entries');
    }
    expect(jeffersonTowns.expected_kinds).toEqual(['town']);
    expect(jeffersonCouncils.expected_kinds).toEqual(['city', 'village']);

    const jeffersonUnits = [
      rowJurisdiction('census:170424', {
        state: 'NY',
        kind: 'township',
        name: 'Wilna',
        parent_key: 'county:36045',
        census_active: true,
      }),
      rowJurisdiction('census:170425', {
        state: 'NY',
        kind: 'township',
        name: 'Adams',
        parent_key: 'county:36045',
        census_active: true,
      }),
      rowJurisdiction('census:170426', {
        state: 'NY',
        kind: 'city',
        name: 'Adams village',
        parent_key: 'county:36045',
        census_active: true,
      }),
      rowJurisdiction('census:170427', {
        state: 'NY',
        kind: 'city',
        name: 'Carthage village',
        parent_key: 'county:36045',
        census_active: true,
      }),
      rowJurisdiction('census:170428', {
        state: 'NY',
        kind: 'city',
        name: 'Watertown',
        parent_key: 'county:36045',
        census_active: true,
      }),
    ];

    // Both pages list overlapping towns AND city/village councils (including place-inside-office-cell rows).
    const sharedHtml = `
      <html><body><table>
        <tr><td>Wilna - Councilperson</td><td>Brenda Foster 120 S Main St, Carthage NY 13619</td><td>2027</td><td>R</td></tr>
        <tr><td>Town of Adams</td><td>Supervisor</td><td>Ronald Taylor</td><td>2027</td><td>R</td></tr>
        <tr><td>Village of Carthage - Trustee</td><td>Douglas Bennett</td><td>2028</td><td>R</td></tr>
        <tr><td>Village of Adams</td><td>Mayor</td><td>Patricia Evans</td><td>2028</td><td>D</td></tr>
        <tr><td>City of Watertown</td><td>Councilmember</td><td>Sarah Pierce</td><td>2029</td><td>D</td></tr>
      </table></body></html>
    `;
    const sharedLines = extractHtmlLines(sharedHtml);

    const townsParsed = parseCountyLocalDirectory({
      entry: jeffersonTowns,
      lines: sharedLines,
      sourceUrl: jeffersonTowns.edition_link.direct_url,
      readOn: '2026-12-27',
      units: jeffersonUnits,
    });
    const councilsParsed = parseCountyLocalDirectory({
      entry: jeffersonCouncils,
      lines: sharedLines,
      sourceUrl: jeffersonCouncils.edition_link.direct_url,
      readOn: '2026-12-27',
      units: jeffersonUnits,
    });

    expect(townsParsed.diagnostics.guardFailed).toBe(false);
    expect(councilsParsed.diagnostics.guardFailed).toBe(false);

    // Page 1 (/departments/elections/elected-officials) emits ONLY towns (never city/village).
    expect(
      townsParsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['town', 'Wilna', 'Councilmember', 'Brenda Foster'],
      ['town', 'Adams', 'Supervisor', 'Ronald Taylor'],
    ]);
    expect(townsParsed.rows.every((r) => r.unit.kind === 'town')).toBe(true);

    // Page 2 (/elected-officials) emits ONLY city and village councils (never towns).
    expect(
      councilsParsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['village', 'Carthage', 'Trustee', 'Douglas Bennett'],
      ['village', 'Adams', 'Mayor', 'Patricia Evans'],
      ['city', 'Watertown', 'Councilmember', 'Sarah Pierce'],
    ]);
    expect(
      councilsParsed.rows.every((r) => r.unit.kind === 'city' || r.unit.kind === 'village'),
    ).toBe(true);

    // Combined across both pages: zero duplicated rows and zero PII.
    const combined = [...townsParsed.rows, ...councilsParsed.rows];
    const dedupKeys = combined.map(
      (r) => `${r.unit.kind ?? ''}|${r.unit.name}|${r.officeTitle ?? ''}|${r.holder?.full ?? ''}`,
    );
    expect(new Set(dedupKeys).size).toBe(combined.length);
    expect(combined.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Cattaraugus County April 15, 2026 text edition with all 37 town justices, vacancy skipping, dog warden closing, and strict PII stripping', () => {
    const cattaraugus = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-cattaraugus-local-directory',
    );
    if (!cattaraugus) throw new Error('missing Cattaraugus NY entry');
    expect(cattaraugus.edition_date).toBe('2026-04-15');
    expect(cattaraugus.edition_link.direct_url).toBe(
      'https://www.cattco.gov/sites/default/files/downloads/county-directory-20260415.pdf',
    );

    const towns32 = [
      'Allegany',
      'Ashford',
      'Carrollton',
      'Coldspring',
      'Conewango',
      'Dayton',
      'East Otto',
      'Ellicottville',
      'Farmersville',
      'Franklinville',
      'Freedom',
      'Great Valley',
      'Hinsdale',
      'Humphrey',
      'Ischua',
      'Leon',
      'Little Valley',
      'Lyndon',
      'Machias',
      'Mansfield',
      'Napoli',
      'New Albion',
      'Olean',
      'Otto',
      'Perrysburg',
      'Persia',
      'Portville',
      'Randolph',
      'Red House',
      'Salamanca',
      'South Valley',
      'Yorkshire',
    ] as const;
    const twoJusticeTowns = new Set([
      'Allegany',
      'Ellicottville',
      'Franklinville',
      'Olean',
      'Portville',
      'Yorkshire',
    ]);
    const surnames = [
      'Abbott',
      'Barker',
      'Collins',
      'Dalton',
      'Ellis',
      'Fowler',
      'Graham',
      'Hollis',
      'Irwin',
      'Jensen',
      'Keller',
      'Lawson',
      'Madden',
      'Nelson',
      'Owens',
      'Parker',
      'Quincy',
      'Rogers',
      'Sutton',
      'Turner',
      'Upton',
      'Vaughn',
      'Walker',
      'Young',
      'Zimmer',
      'Alvarez',
      'Bennett',
      'Carter',
      'Dawson',
      'Foster',
      'Gibson',
      'Hunter',
    ] as const;

    const lines: string[] = ['Cattaraugus County 2026 Directory - Revised April 15, 2026'];
    towns32.forEach((town, idx) => {
      const last = surnames[idx] ?? 'Smith';
      const num = String(100 + idx);
      const cr = String(10 + idx);
      const idxStr = String(idx);
      const poBox = String(200 + idx);
      const rdBox = String(10 + idx);
      const srNum = String(400 + idx);
      const mainNum = String(500 + idx);
      lines.push(`Town of ${town}`);
      lines.push(
        `Supervisor: Robert ${last} ${num} County Route ${cr}, ${town} NY 14755 716-555-${String(1000 + idx)} sup${idxStr}@catt.example`,
      );
      lines.push(`Councilman: Claire ${last} PO Box ${poBox}, ${town} NY 14755`);
      if (idx === 0) {
        lines.push('Dog Warden: Ignored AnimalOfficer 42 Kennel Ln, Allegany NY 14706');
      }
      if (town === 'Leon') {
        // Leon has 1 explicit Vacant justice slot (skipped, not seated).
        lines.push('Town Justice: Vacant');
      } else if (twoJusticeTowns.has(town)) {
        lines.push(`Town Justices`);
        lines.push(`Arthur ${last} RD 1 Box ${rdBox}, ${town} NY 14755 (716) 555-0199`);
        lines.push(
          `Evelyn ${last} ${srNum} State Route 16, ${town} NY 14755 judge${idxStr}@gmail.com`,
        );
      } else {
        lines.push(`Town Justice: Daniel ${last} ${mainNum} Main St, ${town} NY 14755`);
      }
    });
    // Add a village to verify village mayor + trustee parsing alongside the 32 towns.
    lines.push('Village of Ellicottville');
    lines.push('Mayor: John Burrell 1 Washington St, Ellicottville NY 14731');
    lines.push('Trustee: Caitlin Croft');

    const parsed = parseCountyLocalDirectory({
      entry: cattaraugus,
      lines,
      sourceUrl: cattaraugus.edition_link.direct_url,
      readOn: '2026-12-27',
    });

    expect(parsed.diagnostics.guardFailed).toBe(false);
    const townJustices = parsed.rows.filter((r) => r.officeTitle === 'Town Justice');
    // 6 two-justice towns (12) + 25 single-justice towns (25) = 37 justices; Leon's Vacant is skipped.
    expect(townJustices).toHaveLength(37);
    expect(townJustices.some((r) => r.unit.name === 'Leon')).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full === 'Ignored AnimalOfficer')).toBe(false);
    expect(
      parsed.rows.filter((r) => r.unit.kind === 'village' && r.unit.name === 'Ellicottville'),
    ).toHaveLength(2);

    // Strict zero-PII verification across every emitted row and unread line.
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('County Route');
    expect(serialized).not.toContain('State Route');
    expect(serialized).not.toContain('PO Box');
    expect(serialized).not.toContain('RD 1 Box');
    expect(serialized).not.toContain('716-555');
    expect(serialized).not.toContain('@catt.example');
    expect(serialized).not.toContain('@gmail.com');
    expect(parsed.unreadLines).toEqual([]);
  });

  it('overlays 2025/2026 certified election winners cleanly over county directory editions without letting stale holders overwrite newer winners', () => {
    const cattaraugus = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-cattaraugus-local-directory',
    );
    const seneca = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-seneca-local-directory',
    );
    if (!cattaraugus || !seneca) throw new Error('missing Cattaraugus or Seneca NY entries');

    const dirParsed = parseCountyLocalDirectory({
      entry: cattaraugus,
      lines: [
        'Town of Allegany',
        'Supervisor: Stale PreElection',
        'Town Justice: Continuing Judge',
        'Town Justice: Outgoing Judge',
        'Highway Superintendent: Uncontested RoadBoss',
      ],
      sourceUrl: cattaraugus.edition_link.direct_url,
      readOn: '2026-12-27',
    });

    const winner2025 = holderName('Winner TwentyFive');
    const winner2026 = holderName('Winner TwentySix');
    if (!winner2025 || !winner2026) throw new Error('invalid fixture holder names');

    const certifiedWinners = [
      {
        directory: 'ny-cattaraugus-canvass-2025',
        unit: { state: 'NY', name: 'Allegany', kind: 'town' as const, county: 'Cattaraugus' },
        officeTitle: 'Supervisor',
        holder: winner2025,
        party: 'Republican',
        electionDate: '2025-11-04',
        termStart: '2026-01-01',
        termEnd: '2029-12-31',
        sourceUrl:
          'https://www.cattco.gov/sites/default/files/2025-11/2025-General-Election-Certification-Report.pdf',
        quote: 'Town of Allegany Supervisor: Winner TwentyFive (certified 2025-11-04)',
        readOn: '2026-12-27',
      },
      {
        directory: 'ny-cattaraugus-canvass-2026',
        unit: { state: 'NY', name: 'Allegany', kind: 'town' as const, county: 'Cattaraugus' },
        officeTitle: 'Town Justice',
        holder: winner2026,
        party: 'Democratic',
        electionDate: '2026-11-03',
        termStart: '2027-01-01',
        termEnd: '2030-12-31',
        maxSeats: 2,
        sourceUrl:
          'https://www.cattco.gov/sites/default/files/2026-11/2026-General-Election-Certification-Report.pdf',
        quote: 'Town of Allegany Town Justice: Winner TwentySix (certified 2026-11-03)',
        readOn: '2026-12-27',
      },
    ];

    // On 2026-12-27: 2025 certified winner supersedes stale Supervisor, while 2026 winner (termStart 2027-01-01) is deferred.
    const decOverlay = overlayCertifiedWinners(dirParsed.rows, certifiedWinners, '2026-12-27');
    expect(decOverlay.deferredFutureWinners).toBe(1);
    expect(decOverlay.replacedDirectoryRows).toBe(1);
    expect(decOverlay.rows.map((r) => [r.officeTitle, r.holder?.full, r.directory])).toEqual([
      ['Supervisor', 'Winner TwentyFive', 'ny-cattaraugus-canvass-2025'],
      ['Town Justice', 'Continuing Judge', 'ny-cattaraugus-local-directory'],
      ['Town Justice', 'Outgoing Judge', 'ny-cattaraugus-local-directory'],
      ['Highway Superintendent', 'Uncontested RoadBoss', 'ny-cattaraugus-local-directory'],
    ]);

    // On 2027-01-01: 2026 certified Town Justice winner activates, keeps seat count at 2 (dropping stale pre-election row),
    // and uncontested Highway Superintendent stays intact!
    const janOverlay = overlayCertifiedWinners(dirParsed.rows, certifiedWinners, '2027-01-01');
    expect(janOverlay.deferredFutureWinners).toBe(0);
    expect(janOverlay.rows.filter((r) => r.officeTitle === 'Town Justice')).toHaveLength(2);
    expect(janOverlay.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Supervisor', 'Winner TwentyFive'],
      ['Town Justice', 'Winner TwentySix'],
      ['Town Justice', 'Continuing Judge'],
      ['Highway Superintendent', 'Uncontested RoadBoss'],
    ]);
    expect(janOverlay.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // Stage 9 fallback guard: none of the 8 new NY county directories may overwrite an already-seated certified winner.
    const seatedOffice = 'ny-fayette-town-supervisor';
    const staleCountyDir = makeHolding(seatedOffice, 'Stale DirectoryHolder', {
      directory: seneca.directory,
      proof: {
        source_url: seneca.edition_link.direct_url,
        quote: 'Fayette | Supervisor | Stale DirectoryHolder',
        confidence: 'medium',
        checked_at: '2026-12-27T06:00:00.000Z',
      },
    });
    const fallbackResult = leagueFallback(
      [staleCountyDir],
      [{ office_key: seatedOffice, until: null }],
      [],
      COUNTY_LOCAL_DIRECTORY_KEYS,
    );
    expect(fallbackResult).toHaveLength(0);
  });
});

describe('Midwest county directory profiles (Michigan, Illinois, Minnesota, and restored lists)', () => {
  it('parses Illinois yearbooks with elected township assessors, Highway Commissioners, contracted assessor exclusion, and Vermilion place-name refusal', () => {
    const vermilion = countyLocalDirectories('IL').find(
      (e) => e.directory === 'il-vermilion-local-directory',
    );
    const tazewell = countyLocalDirectories('IL').find(
      (e) => e.directory === 'il-tazewell-local-directory',
    );
    if (!vermilion || !tazewell) throw new Error('missing IL entries');

    const vermilionUnits = [
      rowJurisdiction('census:162001', {
        state: 'IL',
        kind: 'township',
        name: 'Elwood Township',
        parent_key: 'county:17183',
        census_active: true,
      }),
      rowJurisdiction('census:162002', {
        state: 'IL',
        kind: 'city',
        name: 'Ridge Farm',
        parent_key: 'county:17183',
        census_active: true,
      }),
    ];

    const parsed = parseCountyLocalDirectory({
      entry: vermilion,
      lines: [
        'Elwood Township',
        'Supervisor: Claire Brooks 217-555-0110',
        'Clerk: David Morales 120 N Main St, Ridge Farm IL 61870',
        'Assessor: Nora Patel',
        'Highway Commissioner: Samuel Reed',
        'Trustees:',
        'Hannah Diaz',
        'Ridge Farm',
        'Victor Alvarez',
        'Contracted Assessor: Ignored Contractor',
        'City of Ridge Farm',
        'Mayor: Grace Kim',
      ],
      sourceUrl: vermilion.edition_link.direct_url,
      readOn: '2026-12-26',
      units: vermilionUnits,
    });

    expect(parsed.diagnostics.guardFailed).toBe(false);
    expect(parsed.diagnostics.refusedPlaceNames).toContain('Ridge Farm');
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Elwood', 'Supervisor', 'Claire Brooks'],
      ['Elwood', 'Clerk', 'David Morales'],
      ['Elwood', 'Assessor', 'Nora Patel'],
      ['Elwood', 'Highway Commissioner', 'Samuel Reed'],
      ['Elwood', 'Trustee', 'Hannah Diaz'],
      ['Elwood', 'Trustee', 'Victor Alvarez'],
      ['Ridge Farm', 'Mayor', 'Grace Kim'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // Tazewell IL two-column trustee list splits columns cleanly and carries 40 MB stream ceiling.
    expect(tazewell.column_split).toBe(true);
    expect(tazewell.max_bytes).toBe(40_000_000);
    const tazewellPage: PdfLine[] = [
      [
        { str: 'Morton Township', x: 36, y: 740, width: 110 },
        { str: 'Tremont Township', x: 330, y: 740, width: 115 },
      ],
      [
        { str: 'Supervisor: Morgan Hale', x: 36, y: 720, width: 140 },
        { str: 'Supervisor: Riley Park', x: 330, y: 720, width: 135 },
      ],
      [
        { str: 'Assessor: Elena Alvarez', x: 36, y: 700, width: 140 },
        { str: 'Highway Commissioner: Marcus Chen', x: 330, y: 700, width: 190 },
      ],
    ];
    const tazewellParsed = parseCountyLocalDirectory({
      entry: tazewell,
      lines: extractPdfTextLines([tazewellPage], tazewell.column_split),
      sourceUrl: tazewell.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(tazewellParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Morton', 'Supervisor', 'Morgan Hale'],
      ['Morton', 'Assessor', 'Elena Alvarez'],
      ['Tremont', 'Supervisor', 'Riley Park'],
      ['Tremont', 'Highway Commissioner', 'Marcus Chen'],
    ]);
  });

  it('enforces Minnesota township 2027-03-09 terms, city 2027-01-04 post-handover rule, Wabasha term expiration, Hubbard staff cards, Pine place refusal, and Pennington matrix tables', () => {
    const anoka = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-anoka-local-directory',
    );
    const martin = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-martin-local-directory',
    );
    const hubbard = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-hubbard-local-directory',
    );
    const pine = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-pine-local-directory',
    );
    const wabasha = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-wabasha-local-directory',
    );
    const pennington = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-pennington-local-directory',
    );
    if (!anoka || !martin || !hubbard || !pine || !wabasha || !pennington) {
      throw new Error('missing MN entries');
    }

    // 1. Pre-2027 MN edition (Anoka 2026-07-15): townships parse, pre-handover cities are held!
    const anokaParsed = parseCountyLocalDirectory({
      entry: anoka,
      lines: [
        'Linwood Township',
        'Chair: Owen Carter 2028',
        'Clerk: Clara Nguyen 2027',
        'City of Andover',
        'Mayor: Stale CityMayor 2026',
        'City Council: Stale CouncilMember',
      ],
      sourceUrl: anoka.edition_link.direct_url,
      readOn: '2027-01-10',
    });
    expect(anokaParsed.diagnostics.guardFailed).toBe(false);
    expect(anokaParsed.rows.map((r) => [r.unit.name, r.unit.kind, r.holder?.full])).toEqual([
      ['Linwood', 'township', 'Owen Carter'],
      ['Linwood', 'township', 'Clara Nguyen'],
    ]);

    // After MN township elections (2027-03-09): continuing 2028 supervisor survives while 2027 clerk expires.
    const anokaAfterMarch = parseCountyLocalDirectory({
      entry: anoka,
      lines: ['Linwood Township', 'Chair: Owen Carter 2028', 'Clerk: Clara Nguyen 2027'],
      sourceUrl: anoka.edition_link.direct_url,
      readOn: '2027-03-10',
    });
    expect(anokaAfterMarch.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Town Board Chair', 'Owen Carter'],
    ]);

    // 2. Martin County 2027 edition: before 2027-01-04 holds 2027 city rows; on/after 2027-01-04 admits 2027 cities!
    const martinLines = [
      'Silver Lake Township',
      'Supervisor: Samuel Reed',
      'City of Fairmont',
      'Mayor: Grace Kim',
    ];
    const martinPreHandover = parseCountyLocalDirectory({
      entry: martin,
      lines: martinLines,
      sourceUrl: martin.edition_link.direct_url,
      readOn: '2026-12-27',
    });
    expect(martinPreHandover.rows.map((r) => [r.unit.name, r.unit.kind])).toEqual([
      ['Silver Lake', 'township'],
    ]);
    const martinPostHandover = parseCountyLocalDirectory({
      entry: martin,
      lines: martinLines,
      sourceUrl: martin.edition_link.direct_url,
      readOn: '2027-01-05',
    });
    expect(martinPostHandover.rows.map((r) => [r.unit.name, r.unit.kind, r.holder?.full])).toEqual([
      ['Silver Lake', 'township', 'Samuel Reed'],
      ['Fairmont', 'city', 'Grace Kim'],
    ]);

    // 3. Hubbard staff_cards (name above title) + Pine place-name refusal (Sturgeon Lake) + Wabasha expired terms.
    const hubbardParsed = parseCountyLocalDirectory({
      entry: hubbard,
      lines: ['Straight River Township', 'Nora Patel', 'Treasurer', 'Marcus Chen', 'Clerk'],
      sourceUrl: hubbard.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(hubbardParsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Treasurer', 'Nora Patel'],
      ['Clerk', 'Marcus Chen'],
    ]);

    const pineParsed = parseCountyLocalDirectory({
      entry: pine,
      lines: ['Windemere Township', 'Supervisor: Hannah Diaz', 'Supervisor: Sturgeon Lake'],
      sourceUrl: pine.edition_link.direct_url,
      readOn: '2026-12-26',
      extraPlaceNames: ['Sturgeon Lake'],
    });
    expect(pineParsed.diagnostics.refusedPlaceNames).toContain('Sturgeon Lake');
    expect(pineParsed.rows.map((r) => r.holder?.full)).toEqual(['Hannah Diaz']);

    const wabashaParsed = parseCountyLocalDirectory({
      entry: wabasha,
      lines: ['Elgin Township', 'Supervisor: Expired Holder 2026', 'Clerk: Current Holder 2028'],
      sourceUrl: wabasha.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(wabashaParsed.diagnostics.expiredTermRows).toBe(1);
    expect(wabashaParsed.rows.map((r) => r.holder?.full)).toEqual(['Current Holder']);

    // 4. Pennington County MN one-place-per-row matrix table PDF.
    const penningtonUnits = [
      rowJurisdiction('census:168001', {
        state: 'MN',
        kind: 'township',
        name: 'Numedal Township',
        parent_key: 'county:27113',
        census_active: true,
      }),
    ];
    const penningtonPage: PdfLine[] = [
      [
        { str: 'Township', x: 24, y: 740, width: 55 },
        { str: 'Chair', x: 140, y: 740, width: 35 },
        { str: 'Supervisor', x: 250, y: 740, width: 60 },
        { str: 'Clerk', x: 370, y: 740, width: 35 },
        { str: 'Treasurer', x: 480, y: 740, width: 55 },
      ],
      [
        { str: 'Numedal', x: 24, y: 716, width: 50 },
        { str: 'Morgan Hale', x: 140, y: 716, width: 70 },
        { str: 'Riley Park', x: 250, y: 716, width: 65 },
        { str: 'Victor Alvarez', x: 370, y: 716, width: 80 },
        { str: 'Elena Brooks', x: 480, y: 716, width: 75 },
      ],
    ];
    const penningtonParsed = parseCountyLocalDirectory({
      entry: pennington,
      lines: extractPdfTextLines([penningtonPage], false, true),
      sourceUrl: pennington.edition_link.direct_url,
      readOn: '2026-12-26',
      units: penningtonUnits,
    });
    expect(penningtonParsed.diagnostics.guardFailed).toBe(false);
    expect(penningtonParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Numedal Township', 'Town Board Chair', 'Morgan Hale'],
      ['Numedal Township', 'Supervisor', 'Riley Park'],
      ['Numedal Township', 'Clerk', 'Victor Alvarez'],
      ['Numedal Township', 'Treasurer', 'Elena Brooks'],
    ]);
  });

  it('enforces Minnesota 2027 city handover, excludes appointed city clerks (Crow Wing), caps cities at 5 seats, and parses Jackson CSV and Itasca split-name sheets', () => {
    const crowWing = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-crow-wing-cities-directory',
    );
    const jackson = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-jackson-local-directory',
    );
    const itascaCities = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-itasca-cities-directory',
    );
    if (!crowWing || !jackson || !itascaCities) {
      throw new Error('missing MN directory entries');
    }

    // 1. Crow Wing 2026 city list is deferred before 2027-01-05 and refused even after 2027-01-05.
    const crowWingPre = parseCountyLocalDirectory({
      entry: crowWing,
      lines: ['City of Baxter', 'Mayor: Alice Carter', 'Council Member: Brian Lopez'],
      sourceUrl: crowWing.edition_link.direct_url,
      readOn: '2027-01-04',
    });
    expect(crowWingPre.diagnostics.heldFutureEdition).toBe(true);
    expect(crowWingPre.rows).toHaveLength(0);

    const crowWing2026AfterHandover = parseCountyLocalDirectory({
      entry: crowWing,
      lines: ['City of Baxter', 'Mayor: Alice Carter', 'Council Member: Brian Lopez'],
      sourceUrl: crowWing.edition_link.direct_url,
      readOn: '2027-01-10',
    });
    expect(crowWing2026AfterHandover.diagnostics.refusedPreElectionEdition).toBe(true);
    expect(crowWing2026AfterHandover.rows).toHaveLength(0);

    // 2. Post-2027-01-04 Crow Wing edition admits mayor + 4 council (5 seats) and excludes clerks!
    const crowWing2027Entry = { ...crowWing, edition_date: '2027-01-15' };
    const crowWing2027 = parseCountyLocalDirectory({
      entry: crowWing2027Entry,
      lines: [
        'City of Nisswa',
        'Mayor: Alice Carter',
        'Council Member: Brian Lopez',
        'Council Member: Clara Nguyen',
        'Council Member: David Patel',
        'Council Member: Elena Rivera',
        'City Clerk: Appointed ClerkName',
        'Clerk-Treasurer: Appointed ClerkTreas',
        'City Administrator: Appointed AdminName',
      ],
      sourceUrl: crowWing.edition_link.direct_url,
      readOn: '2027-01-20',
    });
    expect(crowWing2027.diagnostics.guardFailed).toBe(false);
    expect(crowWing2027.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Mayor', 'Alice Carter'],
      ['Councilmember', 'Brian Lopez'],
      ['Councilmember', 'Clara Nguyen'],
      ['Councilmember', 'David Patel'],
      ['Councilmember', 'Elena Rivera'],
    ]);

    // 3. Over-seat Minnesota city (mayor + 5 council = 6 > 5) fails closed!
    const crowWingOverSeat = parseCountyLocalDirectory({
      entry: crowWing2027Entry,
      lines: [
        'City of Nisswa',
        'Mayor: Alice Carter',
        'Council Member: Brian Lopez',
        'Council Member: Clara Nguyen',
        'Council Member: David Patel',
        'Council Member: Elena Rivera',
        'Council Member: Frank Extra',
      ],
      sourceUrl: crowWing.edition_link.direct_url,
      readOn: '2027-01-20',
    });
    expect(crowWingOverSeat.diagnostics.guardFailed).toBe(true);
    expect(crowWingOverSeat.diagnostics.overSeatBodies).toHaveLength(1);
    expect(crowWingOverSeat.rows).toHaveLength(0);

    // 4. Jackson CSV drops contact columns, strips appointed rows, parses townships now, and holds pre-2027 cities.
    const csvLines = extractCsvLines(
      [
        'Unit,Office,First Name,Last Name,Term End,Address,Phone,Email,Appointed',
        'Alba Township,Chair,Owen,Carter,2028,100 Main St,507-555-0101,owen@example.invalid,No',
        'Alba Township,Clerk,Hannah,Brooks,2027,200 Oak Rd,507-555-0102,hannah@example.invalid,No',
        'Alba Township,Treasurer,Skipped,Appointed,2027,300 Pine St,507-555-0103,skip@example.invalid,Yes',
        'City of Heron Lake,Mayor,Stale,CityMayor,2026,400 Elm St,507-555-0104,mayor@example.invalid,No',
      ].join('\n'),
    );
    expect(csvLines.every((l) => !/Main St|507-555|example\.invalid/iu.test(l))).toBe(true);
    const jacksonParsed = parseCountyLocalDirectory({
      entry: jackson,
      lines: csvLines,
      sourceUrl: jackson.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(jacksonParsed.diagnostics.guardFailed).toBe(false);
    expect(jacksonParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(jacksonParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Alba', 'Town Board Chair', 'Owen Carter'],
      ['Alba', 'Clerk', 'Hannah Brooks'],
    ]);

    // 5. Itasca Cities split First/Last name sheet parses mayor + council after 2027 handover while excluding clerks.
    const itascaLines = extractCsvLines(
      [
        'City,Title,First Name,Last Name,Address,Phone,Term',
        'City of Cohasset,Mayor,Grace,Kim,123 River Rd,218-555-0150,2028',
        'City of Cohasset,Council Member,Devon,Reid,456 Lake Dr,218-555-0151,2030',
        'City of Cohasset,City Clerk,Ignored,Clerk,789 Pine Ave,218-555-0152,2028',
      ].join('\n'),
    );
    const itasca2027 = parseCountyLocalDirectory({
      entry: { ...itascaCities, edition_date: '2027-01-15' },
      lines: itascaLines,
      sourceUrl: itascaCities.edition_link.direct_url,
      readOn: '2027-01-20',
    });
    expect(itasca2027.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Cohasset', 'Mayor', 'Grace Kim'],
      ['Cohasset', 'Councilmember', 'Devon Reid'],
    ]);

    // 6. Verify no duplicate entries for counties handled separately via dedicated ArcGIS readers (Goodhue).
    const mnCounties = new Set(countyLocalDirectories('MN').map((e) => e.county));
    expect(mnCounties.has('Goodhue')).toBe(false);
  });

  it('registers the complete Langlade WI URL with closing parenthesis and enforces WI turnover holds', () => {
    const langlade = countyLocalDirectories('WI').find(
      (e) => e.directory === 'wi-langlade-local-directory',
    );
    if (!langlade) throw new Error('missing Langlade WI entry');
    expect(langlade.landing_url).toBe(
      'https://www.co.langlade.wi.us/i/f/files/county%20clerk/Phone/2026-2027%20COUNTY%20DIRECTORY%20as%20of%209-1-2026%20(002).pdf',
    );
    expect(langlade.turnover_hold_on).toBe('2027-04-20');

    const parsed = parseCountyLocalDirectory({
      entry: langlade,
      lines: [
        'Town of Ackley',
        'Town Board Chair: Claire Brooks 715-555-0190',
        'Supervisor: Samuel Reed',
        'Clerk: Nora Patel',
      ],
      sourceUrl: langlade.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Ackley', 'Town Board Chair', 'Claire Brooks'],
      ['Ackley', 'Supervisor', 'Samuel Reed'],
      ['Ackley', 'Clerk', 'Nora Patel'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('pairs name-above-title rows without shifting titles, treats Mayor Pro-Tem/Vice-Mayor as council, excludes managers, and separates special districts', () => {
    const dewitt = countyLocalDirectories('TX').find(
      (e) => e.directory === 'tx-dewitt-local-directory',
    );
    if (!dewitt) throw new Error('missing tx-dewitt-local-directory');
    expect(dewitt.title_after_name).toBe(true);

    const parsed = parseCountyLocalDirectory({
      entry: dewitt,
      lines: [
        'City of Riverbend',
        '▲',
        'Board of Directors:',
        'Jordan Vale',
        'Mayor',
        '555-010-1001',
        'Avery Stone',
        'Councilman At Large',
        'Casey Brooks',
        'Vice-Mayor',
        'Taylor Quinn',
        'City Manager',
        'Morgan Reid',
        'Finance Director',
        'City of Riverbend',
        'Board of Directors:',
        'Jordan Vale | Mayor | 555-010-1001',
        'Avery Stone | Councilman At Large | 555-010-1002',
        'Taylor Quinn | City Manager | 555-010-1003',
        'City of Oakridge',
        'Board of Directors:',
        'Robin Mercer',
        'Mayor Pro-Tem - Place 3',
        'Dana Ellis',
        'Mayor - Place 1',
        'Jamie Hart',
        'Mayor Pro Tempore',
        'Drew Foster',
        'City Manager',
        'Meadow Valley Groundwater Conservation District',
        'Board of Directors:',
        'Rowan Price',
        'Pct 2, President',
        'Quinn Alvarez',
        'At-Large, Vice President',
        'Skyler Park',
        'Pct 3, Secretary/Treasurer',
        'Devon Cruz',
        'Pct 1, Director',
        'Elliot Cho',
        'Pct 4, Director',
        'Meadow Medical District',
        'Board of Directors:',
        'Harper Kim',
        'Board Chairman',
        'Sage Patel',
        'Board Member',
        'Cedar Watershed',
        '(This information is provided by Sample County Tax Assessor-Collector)',
        'Board of Directors:',
        'Blake Diaz',
        'President',
      ],
      sourceUrl: dewitt.edition_link.direct_url,
      readOn: '2026-12-28',
    });

    expect(parsed.diagnostics.guardFailed).toBe(false);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.seat, r.holder?.full]),
    ).toEqual([
      ['Riverbend', 'Mayor', null, null, 'Jordan Vale'],
      ['Riverbend', 'Councilmember', null, 'At Large', 'Avery Stone'],
      ['Riverbend', 'Councilmember', 'Vice Mayor', null, 'Casey Brooks'],
      ['Oakridge', 'Councilmember', 'Mayor Pro Tem', 'Place 3', 'Robin Mercer'],
      ['Oakridge', 'Mayor', null, 'Place 1', 'Dana Ellis'],
      ['Oakridge', 'Councilmember', 'Mayor Pro Tempore', null, 'Jamie Hart'],
      [
        'Meadow Valley Groundwater Conservation District',
        'Director',
        'President',
        'Pct 2',
        'Rowan Price',
      ],
      [
        'Meadow Valley Groundwater Conservation District',
        'Director',
        'Vice President',
        'At-Large',
        'Quinn Alvarez',
      ],
      [
        'Meadow Valley Groundwater Conservation District',
        'Director',
        'Secretary/Treasurer',
        'Pct 3',
        'Skyler Park',
      ],
      ['Meadow Valley Groundwater Conservation District', 'Director', null, 'Pct 1', 'Devon Cruz'],
      ['Meadow Valley Groundwater Conservation District', 'Director', null, 'Pct 4', 'Elliot Cho'],
      ['Meadow Medical District', 'Director', 'Chairman', null, 'Harper Kim'],
      ['Meadow Medical District', 'Director', null, null, 'Sage Patel'],
      ['Cedar Watershed', 'Director', 'President', null, 'Blake Diaz'],
    ]);
  });

  it('parses Waseca County MN sectioned column PDFs, holds pre-2027-01-05 cities, honors March 9 township turnover, and fails closed on changed headings', () => {
    const waseca = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-waseca-local-directory',
    );
    if (!waseca) throw new Error('missing mn-waseca-local-directory entry');
    expect(waseca.shape).toBe('waseca_directory');
    expect(waseca.turnover_hold_on).toBe('2027-03-09');

    const cell = (str: string, x: number, y: number) => ({
      str,
      x,
      y,
      width: Math.max(str.length * 5, 10),
    });

    const syntheticPage1: PdfLine[] = [
      [cell('List of Officials', 366, 780)],
      [
        cell('For the Year:', 99, 765),
        cell('2026', 139, 765),
        cell('Current as of :', 461, 765),
        cell('29-May-26', 552, 765),
      ],
      [cell('Alton Township', 20, 745), cell('Meetings:', 431, 745)],
      [
        cell('100 Sample St', 20, 730),
        cell('Officer', 139, 730),
        cell('Position', 306, 730),
        cell('Term Ends', 394, 730),
        cell('Address', 431, 730),
        cell('City', 507, 730),
        cell('Zip', 594, 730),
        cell('Phone #1', 697, 730),
      ],
      [
        cell('Janesville, MN 56048', 20, 715),
        cell('Morgan Vance - clerk@example.invalid', 139, 715),
        cell('Clerk', 306, 715),
        cell('2028', 411, 715),
        cell('100 Sample Rd', 431, 715),
        cell('Janesville', 507, 715),
        cell('56048', 605, 715),
        cell('507-555-0101', 697, 715),
      ],
      [
        cell('Elena Brooks', 139, 700),
        cell('Treasurer', 306, 700),
        cell('2027', 411, 700),
        cell('200 Sample Rd', 431, 700),
      ],
      [
        cell('Owen "Doc" Mercer', 139, 685),
        cell('Chairman', 306, 685),
        cell('2027', 411, 685),
        cell('300 Sample Rd', 431, 685),
      ],
      [
        cell('Hannah Reed', 139, 670),
        cell('Vice Chair', 306, 670),
        cell('2029', 411, 670),
        cell('400 Sample Rd', 431, 670),
      ],
      [
        cell('Victor Alvarez', 139, 655),
        cell('Supervisor', 306, 655),
        cell('2028', 411, 655),
        cell('500 Sample Rd', 431, 655),
      ],
      // Even-year November-election township (Woodville pattern: 2026/2028/2030)
      [cell('Woodville Township', 20, 635), cell('Meetings:', 431, 635)],
      [
        cell('200 Sample St', 20, 620),
        cell('Nora Patel - woodville@example.invalid', 139, 620),
        cell('Clerk', 306, 620),
        cell('2026', 411, 620),
        cell('200 Sample Ln', 431, 620),
      ],
      [
        cell('Samuel Ortiz', 139, 605),
        cell('Treasurer', 306, 605),
        cell('2028', 411, 605),
        cell('300 Sample Ln', 431, 605),
      ],
      [
        cell('Grace Kim', 139, 590),
        cell('Chairman/Supervisor', 306, 590),
        cell('2030', 411, 590),
        cell('400 Sample Ln', 431, 590),
      ],
      // Non-target Soil & Water section must not leak into township rows
      [cell('Soil & Water Supervisors and Employees', 20, 565)],
      [
        cell('District 1', 113, 550),
        cell('Skipped Swcd', 139, 550),
        cell('Chairman', 306, 550),
        cell('2026', 411, 550),
      ],
      // Cities: blank mayor, appointed staff, 3 Waseca County city mayors, and external Elysian
      [cell('City of Janesville', 20, 525)],
      [
        cell('100 Sample St', 20, 510),
        cell('Admin Staff', 139, 510),
        cell('City Administrator', 306, 510),
      ],
      [cell('Mayor', 306, 495), cell('PO Box 1, Sample Hall', 431, 495)],
      [cell('City of New Richland', 20, 497)],
      [cell('Clara Nguyen', 139, 460), cell('Mayor', 306, 460), cell('Sample PO Box 2', 431, 460)],
      [cell('City of Waldorf', 20, 440)],
      [cell('Devon Reid', 139, 425), cell('Mayor', 306, 425), cell('Sample PO Box 3', 431, 425)],
      [cell('City of Waseca', 20, 405)],
      [cell('Staff Clerk', 139, 390), cell('City Clerk', 306, 390)],
      [cell('Avery Stone', 139, 375), cell('Mayor', 306, 375)],
      [cell('City of Elysian', 20, 355)],
      [cell('External Mayor', 139, 340), cell('Mayor', 306, 340)],
      // County appointed staff skipped; Sheriff, Attorney, and 5 Commissioners parsed
      [
        cell('County Highway Eng.', 20, 315),
        cell('Staff Eng', 139, 315),
        cell('Hwy Engineer', 306, 315),
      ],
      [
        cell('County Ditch Insp.', 20, 300),
        cell('Staff Ditch', 139, 300),
        cell('Drainage Mgmt. Coordinator', 306, 300),
      ],
      [
        cell('County Sheriff', 20, 285),
        cell('Jordan Hale', 139, 285),
        cell('County Sheriff', 306, 285),
        cell('2026', 411, 285),
      ],
      [
        cell('County Attorney', 20, 270),
        cell('Casey Price', 139, 270),
        cell('County Attorney', 306, 270),
        cell('2026', 411, 270),
      ],
      [cell('County Commissioners', 20, 250)],
      [cell('Robin Ellis', 139, 235), cell('District 1', 306, 235), cell('2028', 411, 235)],
      [cell('Dana Hart', 139, 220), cell('District 2', 306, 220), cell('2026', 411, 220)],
      // Stop cleanly at Commissioner Districts lookup table
      [cell('Commissioner Districts', 20, 195)],
      [cell('Alton Township', 139, 180), cell('Woodville Township', 306, 180)],
    ];

    // 1. Pre-handover May 2026 edition on 2026-12-28: 8 township + 4 county = 12 emitted, 3 cities held (15 recognized).
    const preHandover = parseWasecaDirectoryPages({
      entry: waseca,
      pages: [syntheticPage1],
      sourceUrl: waseca.edition_link.direct_url,
      readOn: '2026-12-28',
    });
    expect(preHandover.diagnostics.guardFailed).toBe(false);
    expect(preHandover.diagnostics.editionDate).toBe('2026-05-29');
    expect(preHandover.diagnostics.recognizedRows).toBe(15);
    expect(preHandover.diagnostics.townshipRows).toBe(8);
    expect(preHandover.diagnostics.countyRows).toBe(4);
    expect(preHandover.diagnostics.cityRows).toBe(0);
    expect(preHandover.diagnostics.heldCityRows).toBe(3);
    expect(preHandover.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      preHandover.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['township', 'Alton', 'Clerk', null, 'Morgan Vance', '2028-03-14'],
      ['township', 'Alton', 'Treasurer', null, 'Elena Brooks', '2027-03-09'],
      ['township', 'Alton', 'Supervisor', null, 'Owen "Doc" Mercer', '2027-03-09'],
      ['township', 'Alton', 'Supervisor', null, 'Hannah Reed', '2029-03-13'],
      ['township', 'Alton', 'Supervisor', null, 'Victor Alvarez', '2028-03-14'],
      ['township', 'Woodville', 'Clerk', null, 'Nora Patel', '2027-01-04'],
      ['township', 'Woodville', 'Treasurer', null, 'Samuel Ortiz', '2029-01-01'],
      ['township', 'Woodville', 'Supervisor', null, 'Grace Kim', '2031-01-06'],
      ['county', 'Waseca', 'Sheriff', null, 'Jordan Hale', '2027-01-04'],
      ['county', 'Waseca', 'County Attorney', null, 'Casey Price', '2027-01-04'],
      ['county', 'Waseca', 'County Commissioner', 'District 1', 'Robin Ellis', '2029-01-01'],
      ['county', 'Waseca', 'County Commissioner', 'District 2', 'Dana Hart', '2027-01-04'],
    ]);

    // 2. After March 9, 2027 township vote: March-2027 Alton Treasurer & Chairman drop/hold while 2028/2029 survive.
    const afterMarch = parseWasecaDirectoryPages({
      entry: waseca,
      pages: [syntheticPage1],
      sourceUrl: waseca.edition_link.direct_url,
      readOn: '2027-03-10',
    });
    expect(afterMarch.diagnostics.guardFailed).toBe(false);
    expect(afterMarch.rows.map((r) => r.holder?.full)).toEqual([
      'Morgan Vance',
      'Hannah Reed',
      'Victor Alvarez',
      'Samuel Ortiz',
      'Grace Kim',
      'Robin Ellis',
    ]);

    // 3. Post-handover edition (2027-01-15) on 2027-01-20 admits the 3 Waseca County city mayors.
    const postHandover = parseWasecaDirectoryPages({
      entry: { ...waseca, edition_date: '2027-01-15' },
      pages: [syntheticPage1],
      sourceUrl: waseca.edition_link.direct_url,
      readOn: '2027-01-20',
    });
    expect(postHandover.diagnostics.guardFailed).toBe(false);
    expect(postHandover.diagnostics.cityRows).toBe(3);
    expect(
      postHandover.rows
        .filter((r) => r.unit.kind === 'city')
        .map((r) => [r.unit.name, r.holder?.full]),
    ).toEqual([
      ['New Richland', 'Clara Nguyen'],
      ['Waldorf', 'Devon Reid'],
      ['Waseca', 'Avery Stone'],
    ]);

    // 4. Changed section heading stops the list fail-closed.
    const changedHeadingPage: PdfLine[] = [
      ...syntheticPage1.slice(0, 5),
      [cell('Unrecognized Regional Board', 20, 690)],
    ];
    const stoppedHeading = parseWasecaDirectoryPages({
      entry: waseca,
      pages: [changedHeadingPage],
      sourceUrl: waseca.edition_link.direct_url,
      readOn: '2026-12-28',
    });
    expect(stoppedHeading.diagnostics.guardFailed).toBe(true);
    expect(stoppedHeading.diagnostics.stopReason).toBe('changed_heading');
    expect(stoppedHeading.diagnostics.changedHeading).toBe('Unrecognized Regional Board');
    expect(stoppedHeading.rows).toEqual([]);

    // 5. Missing/changed column header stops the list fail-closed.
    const changedHeader = parseWasecaDirectoryPages({
      entry: waseca,
      pages: [[[cell('List of Officials', 366, 780), cell('Full Name', 139, 730)]]],
      sourceUrl: waseca.edition_link.direct_url,
      readOn: '2026-12-28',
    });
    expect(changedHeader.diagnostics.guardFailed).toBe(true);
    expect(changedHeader.diagnostics.stopReason).toBe('changed_header');
    expect(changedHeader.rows).toEqual([]);
  });

  it('logs clear warnings when a fetched county local directory stops on a guard or yields zero rows', async () => {
    const logged: string[] = [];
    const html = Buffer.from('<html><body><p>Notice only</p></body></html>', 'utf8');
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        const verdict = await consume(Readable.from([html]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: html.byteLength,
        });
        return {
          kind: 'streamed',
          bytes: html.byteLength,
          finalUrl: req.url,
          status: 200,
          aborted: verdict === 'abort',
        };
      },
    };
    const baseCtx = fixtureContext({
      fetcher,
      bucket,
      now: new Date('2026-12-28T12:00:00.000Z'),
    });
    const ctx = {
      ...baseCtx,
      log: createLogger({
        service: 'pipeline',
        level: 'warn',
        sink: (line) => logged.push(line),
      }),
    };

    const emptyEntry = makeEntry({
      directory: 'mn-empty-warning-test',
      state: 'MN',
      county: 'Waseca',
      county_geoid: '27161',
      landing_url: 'https://example.gov/empty-dir.html',
      edition_link: {
        href_pattern: null,
        text_pattern: null,
        direct_url: 'https://example.gov/empty-dir.html',
        pick: 'direct',
      },
      format: 'html',
      shape: 'inline',
      expected_kinds: ['township'],
    });

    const emptyRead = await readCountyLocalDirectory(ctx, emptyEntry);
    expect(emptyRead.kind).toBe('format');
    expect(
      logged.some(
        (line) =>
          line.includes('county_local_directory_empty') && line.includes('mn-empty-warning-test'),
      ),
    ).toBe(true);
  });

  it('parses Beaverhead County acclamation/acclimation minutes and registers Montana directories including Prairie and Daniels', () => {
    const mtEntries = countyLocalDirectories('MT');
    expect(mtEntries.map((e) => e.directory)).toEqual([
      'mt-lake-local-directory',
      'mt-lincoln-local-directory',
      'mt-dawson-local-directory',
      'mt-beaverhead-local-directory',
      'mt-gardiner-resort-directory',
      'mt-petroleum-winnett-directory',
      'mt-prairie-local-directory',
      'mt-daniels-local-directory',
    ]);
    // Undated Fruitland City Council ID remains unregistered.
    expect(countyLocalDirectories('ID').some((e) => e.landing_url.includes('fruitland.org'))).toBe(
      false,
    );

    const rows = parseBeaverheadAcclamationMinutes(
      [
        'BOARD OF COUNTY COMMISSIONERS MINUTES - May 26, 2026',
        'Motion to seat unopposed special district trustees by acclimation:',
        'Dillon Rural Fire District: Avery Sample, Blake Holder',
        'Lima Water and Sewer District: Casey Trustee (406) 555-0199',
        'Wise River Rural Fire District: Ignored Unmatched',
        'Public Comment',
        'Not A Trustee',
      ],
      {
        directory: 'mt-beaverhead-local-directory',
        sourceUrl:
          'https://beaverheadcountymt.gov/wp-content/uploads/2026/06/CommMinutes_20260526.pdf',
        readOn: '2026-12-29',
        asOf: '2026-05-26',
      },
    );
    expect(rows.map((r) => [r.unit.name, r.holder?.full, r.officeTitle])).toEqual([
      ['Dillon Rural Fire District', 'Avery Sample', 'Trustee'],
      ['Dillon Rural Fire District', 'Blake Holder', 'Trustee'],
      ['Lima Water and Sewer District', 'Casey Trustee', 'Trustee'],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Prairie County elected_officials (dropping pre-current-year terms, keeping merged offices, excluding appointed supervisors) and Daniels County county-boards (allowlisted 4 boards only)', async () => {
    const prairieHtml = `
      <html><body>
        <h2>Prairie County Elected Officials</h2>
        <table>
          <tr><th>Office</th><th>Name</th><th>Term Expires</th></tr>
          <tr><td>County Commissioner District 1</td><td>Avery Mercer</td><td>2028</td></tr>
          <tr><td>County Commissioner District 2</td><td>Jordan Ellis</td><td>2026</td></tr>
          <tr><td>Clerk and Recorder / Election Administrator</td><td>Morgan Vance</td><td>2030</td></tr>
          <tr><td>Sheriff / Coroner</td><td>Casey Brooks</td><td>2028</td></tr>
        </table>
        <h2>Prairie County Conservation District</h2>
        <table>
          <tr><td>Supervisor</td><td>Devon Park</td><td>2028</td></tr>
          <tr><td>Urban Supervisor (Appointed)</td><td>Ignored Appointed</td><td>2028</td></tr>
        </table>
        <h2>Prairie County Hospital District</h2>
        <p>Trustee: Robin Chen (406) 555-0199 - 2029</p>
        <h2>Terry Rural Fire District</h2>
        <p>Trustee: Taylor Finch - 2028</p>
        <h2>Terry Public Schools</h2>
        <p>Trustee: Quinn Harrow - 2027</p>
        <h2>Fair Board</h2>
        <p>Member: Ignored Fair - 2029</p>
      </body></html>
    `;
    const prairieRows = parseMtPrairieElectedOfficialsHtml(prairieHtml, {
      directory: 'mt-prairie-local-directory',
      sourceUrl: 'https://www.prairiecounty.org/elected_officials',
      readOn: '2027-01-02',
      asOf: null,
    });
    expect(prairieRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual(
      [
        ['Prairie County', 'County Commissioner District 1', 'Avery Mercer', '2028-12-31'],
        [
          'Prairie County',
          'Clerk and Recorder / Election Administrator',
          'Morgan Vance',
          '2030-12-31',
        ],
        ['Prairie County', 'Sheriff / Coroner', 'Casey Brooks', '2028-12-31'],
        ['Prairie County Conservation District', 'Supervisor', 'Devon Park', '2028-12-31'],
        ['Prairie County Hospital District', 'Trustee', 'Robin Chen', '2029-05-31'],
        ['Terry Rural Fire District', 'Trustee', 'Taylor Finch', '2028-05-31'],
        ['Terry Public Schools', 'Trustee', 'Quinn Harrow', '2027-05-31'],
      ],
    );
    expect(prairieRows.some((r) => r.holder?.full.includes('Jordan Ellis'))).toBe(false);
    expect(prairieRows.some((r) => r.holder?.full.includes('Ignored'))).toBe(false);
    expect(prairieRows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(MT_PRAIRIE_MIN_EXPECTED_ROWS).toBe(35);

    // Low-row alarm triggers when Prairie returns fewer than 35 rows.
    const warnings: string[] = [];
    const prairieEntry = countyLocalDirectories('MT').find(
      (e) => e.directory === 'mt-prairie-local-directory',
    );
    expect(prairieEntry).toBeDefined();
    if (prairieEntry !== undefined) {
      const bucket = createMemoryBucket();
      const base = fakeFetcher(bucket, {});
      const htmlBuf = Buffer.from(prairieHtml, 'utf8');
      const fetcher: Fetcher = {
        ...base,
        async stream(req, consume) {
          await consume(Readable.from([htmlBuf]), {
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: htmlBuf.byteLength,
          });
          return {
            kind: 'streamed',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/html',
            bytes: htmlBuf.byteLength,
            aborted: false,
          };
        },
      };
      const baseCtx = fixtureContext({
        bucket,
        fetcher,
        now: new Date('2027-01-02T12:00:00Z'),
      });
      const ctx = {
        ...baseCtx,
        log: createLogger({
          service: 'pipeline',
          level: 'warn',
          sink: (line) => warnings.push(line),
        }),
      };
      const res = await readCountyLocalDirectory(ctx, prairieEntry);
      expect(res.kind).toBe('ok');
      expect(warnings.some((w) => w.includes('mt_prairie_low_row_count'))).toBe(true);
    }

    const danielsHtml = `
      <html><body>
        <h3>County Commissioners</h3>
        <p>Avery Mercer, Chair<br>Jordan Ellis<br>Morgan Vance</p>
        <h3>Daniels County Conservation District</h3>
        <ul>
          <li>Casey Brooks</li>
          <li>Devon Park (Appointed)</li>
          <li>Robin Chen (406) 555-0100</li>
        </ul>
        <h3>Daniels County Hospital District</h3>
        <p>Taylor Finch</p>
        <h3>Peerless Fire District</h3>
        <p>Quinn Harrow; Rowan Pell</p>
        <h3>Fair Board</h3>
        <p>Ignored Fair</p>
        <h3>Scobey Rural Fire District</h3>
        <p>Ignored Scobey</p>
        <h3>Weed Board</h3>
        <p>Ignored Weed</p>
      </body></html>
    `;
    const danielsRows = parseMtDanielsCountyBoardsHtml(danielsHtml, {
      directory: 'mt-daniels-local-directory',
      sourceUrl: 'https://www.danielscountymt.gov/county-boards',
      readOn: '2027-01-02',
      asOf: null,
    });
    expect(danielsRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Daniels County', 'County Commissioner', 'Avery Mercer', 'Chair'],
      ['Daniels County', 'County Commissioner', 'Jordan Ellis', null],
      ['Daniels County', 'County Commissioner', 'Morgan Vance', null],
      ['Daniels County Conservation District', 'Supervisor', 'Casey Brooks', null],
      ['Daniels County Conservation District', 'Supervisor', 'Robin Chen', null],
      ['Daniels County Hospital District', 'Trustee', 'Taylor Finch', null],
      ['Peerless Rural Fire District', 'Trustee', 'Quinn Harrow', null],
      ['Peerless Rural Fire District', 'Trustee', 'Rowan Pell', null],
    ]);
    expect(danielsRows.some((r) => r.holder?.full.includes('Ignored'))).toBe(false);
    expect(danielsRows.some((r) => r.holder?.full.includes('Devon Park'))).toBe(false);
    expect(danielsRows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('strips trailing dot/dash/colon leaders on office titles so clerks and treasurers never fall through to supervisors', () => {
    expect(classifyOfficeHeading('Clerk . . . . .', 'town', [], 'WI')).toMatchObject({
      kind: 'elected',
      officeTitle: 'Clerk',
    });
    expect(classifyOfficeHeading('Town Treasurer.....:', 'town', [], 'WI')).toMatchObject({
      kind: 'elected',
      officeTitle: 'Treasurer',
    });
    expect(classifyOfficeHeading('Zoning Administrator.....', 'town', [], 'WI')).toMatchObject({
      kind: 'closed',
    });
    expect(classifyOfficeHeading('Library Board', 'township', [], 'MI')).toMatchObject({
      kind: 'closed',
    });
    expect(classifyOfficeHeading('Library Board of Trustees', 'township', [], 'MI')).toMatchObject({
      kind: 'closed',
    });
    expect(classifyOfficeHeading('Assessor', 'township', [], 'MI')).toMatchObject({
      kind: 'closed',
    });
    expect(classifyOfficeHeading('County Board Supervisor', 'city', [], 'WI')).toMatchObject({
      kind: 'closed',
    });
    expect(classifyOfficeHeading('U.S. Senator', 'county', [], 'GA')).toMatchObject({
      kind: 'closed',
    });

    const entry = makeEntry({
      directory: 'wi-dotted-title-test',
      state: 'WI',
      county: 'Richland',
      county_geoid: '55103',
      shape: 'block',
      expected_kinds: ['town'],
      edition_date: '2026-06-01',
    });
    const parsed = parseCountyLocalDirectory({
      entry,
      sourceUrl: 'https://example.gov/wi/richland-directory.pdf',
      readOn: '2026-12-28',
      lines: [
        'Town of Cedar',
        'Town Board Chair.....',
        'Alice Lake',
        'Supervisor . . . .',
        'Robert Place',
        'David Law',
        'Clerk . . . . .',
        'Susan Hall',
        'Treasurer.....',
        'John Street',
        'Clerk . . . . : Robin Maple',
      ],
    });
    expect(parsed.diagnostics.guardFailed).toBe(false);
    // Clerk had two conflicting names (Susan Hall and Robin Maple) -> held (0 Clerk rows),
    // while Chair, Supervisors, and Treasurer remain clean and real surnames stay allowed.
    expect(parsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Town Board Chair', 'Alice Lake'],
      ['Supervisor', 'Robert Place'],
      ['Supervisor', 'David Law'],
      ['Treasurer', 'John Street'],
    ]);
  });

  it('blocks non-person page words and prefixes while preserving real surnames and stripping trailing post-office tokens', () => {
    for (const blocked of [
      'Next Election',
      'Dog Control',
      'Dog Control Officer',
      'Animal Control',
      'Even Year Law',
      'Contact Us',
      'Public Records',
      'Quick Links',
      'Office Hours',
      'Agendas and Minutes',
      'Road Jordan Pine',
      'Street Taylor Birch',
      'At Large Casey Spruce',
      'Police Chief Morgan Elm',
      'Building Inspector Avery Oak',
      'Administrator Quinn Willow',
      'Pat Rowan PO',
      'Pat Rowan P.O.',
    ]) {
      expect(isNonPersonDirectoryPhrase(blocked), blocked).toBe(true);
      expect(holderName(blocked), blocked).toBeNull();
    }
    for (const allowed of [
      'Alice Lake',
      'Robert Place',
      'David Law',
      'Susan Hall',
      'John Street',
      'Wei Po',
    ]) {
      expect(isNonPersonDirectoryPhrase(allowed), allowed).toBe(false);
      expect(holderName(allowed)?.full, allowed).toBe(allowed);
    }

    const entry = makeEntry({
      directory: 'ny-non-person-test',
      state: 'NY',
      county: 'Essex',
      county_geoid: '36031',
      shape: 'block',
      expected_kinds: ['town'],
      edition_date: '2026-06-01',
    });
    const parsed = parseCountyLocalDirectory({
      entry,
      sourceUrl: 'https://example.gov/ny/essex-directory.pdf',
      readOn: '2026-12-28',
      lines: [
        'Town of Oakridge',
        'Town Supervisor',
        'Alice Lake',
        'Councilmember',
        'Next Election',
        'Even Year Law',
        'Contact Us',
        'Susan Hall PO',
        'David Law',
        'Dog Control',
        'Animal Control',
        'Jordan Birch',
        'Highway Superintendent',
        'Robert Place',
        'Casey Cedar',
      ],
    });
    // Single-seat Highway Superintendent had 2 conflicting names -> held (none);
    // Supervisor and real Councilmembers (with trailing PO stripped) stay clean.
    expect(parsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Supervisor', 'Alice Lake'],
      ['Councilmember', 'Susan Hall'],
      ['Councilmember', 'David Law'],
    ]);
  });

  it('extractHtmlLines keeps own text of nested <li> and <div> (Brown County MN) without pulling in dropdown navigation menus', () => {
    const html = `
      <html><body>
        <div class="menu">
          <ul>
            <li><a href="/govt">Government</a><ul><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul></li>
          </ul>
        </div>
        <ul>
          <li><a href="/departments">Departments</a>
            <ul>
              <li><a href="/auditor">Auditor</a></li>
              <li><a href="/sheriff">Sheriff</a></li>
            </ul>
          </li>
        </ul>
        <main>
          <div>Albin Township
            <div>
              <ul>
                <li>Alex Meadow - Chair
                  <ul>
                    <li>123 Prairie Rd, Hanska, MN 56041</li>
                    <li>507-555-0101</li>
                  </ul>
                </li>
                <li>Bailey Brook - Supervisor
                  <ul><li>200 Example Ln</li></ul>
                </li>
                <li>Casey Ridge - Clerk
                  <ul><li>300 Sample St</li></ul>
                </li>
              </ul>
            </div>
          </div>
        </main>
      </body></html>
    `;
    const lines = extractHtmlLines(html);
    expect(lines).toContain('Albin Township');
    expect(lines).toContain('Alex Meadow - Chair');
    expect(lines).toContain('Bailey Brook - Supervisor');
    expect(lines).toContain('Casey Ridge - Clerk');
    expect(lines).not.toContain('Government');
    expect(lines).not.toContain('Departments');

    const brown = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-brown-local-directory',
    );
    if (!brown) throw new Error('missing mn-brown-local-directory');
    const parsed = parseCountyLocalDirectory({
      entry: brown,
      lines,
      sourceUrl: brown.landing_url,
      readOn: '2026-12-29',
    });
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Albin', 'Town Board Chair', 'Alex Meadow'],
      ['Albin', 'Supervisor', 'Bailey Brook'],
      ['Albin', 'Clerk', 'Casey Ridge'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Steele (range headings, CHM/SUPV/CLERK/TREAS, zero PII), Swift (Supervisor vs Chair + expired March 2026 drop), Mille Lacs matrix, Le Sueur meeting text, and holds pre-March Rock County', () => {
    const steele = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-steele-local-directory',
    );
    const rock = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-rock-local-directory',
    );
    const swift = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-swift-townships-directory',
    );
    const milleLacs = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-mille-lacs-townships-directory',
    );
    const leSueur = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-le-sueur-local-directory',
    );
    if (!steele || !rock || !swift || !milleLacs || !leSueur) {
      throw new Error('missing MN township directory entries');
    }

    // 1. Steele County: ALL-CAPS town with range number, CHM/SUPV/CLERK/TREAS, PII stripped, cities excluded.
    const steeleParsed = parseCountyLocalDirectory({
      entry: steele,
      lines: [
        'AURORA T105 R19',
        'CHM Alex Meadow 101 Rural Rd, Owatonna, MN 55060 507-555-0101 2028',
        'SUPV Bailey Brook 202 Field Ave 507-555-0102 2027',
        'SUPV Casey Ridge 303 Farm Ln 507-555-0103 2029',
        'CLERK Devin Valley 404 Creek Dr clerk@example.org 2028',
        'TREAS Eli Prairie 505 Hill St 507-555-0105 2027',
        'City of Owatonna',
        'Mayor: Pat Urban 2028',
      ],
      sourceUrl: steele.landing_url,
      readOn: '2026-12-29',
    });
    expect(
      steeleParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Aurora', 'Town Board Chair', 'Chair', 'Alex Meadow', '2028-03-14'],
      ['Aurora', 'Supervisor', null, 'Bailey Brook', '2027-03-09'],
      ['Aurora', 'Supervisor', null, 'Casey Ridge', '2029-03-13'],
      ['Aurora', 'Clerk', null, 'Devin Valley', '2028-03-14'],
      ['Aurora', 'Treasurer', null, 'Eli Prairie', '2027-03-09'],
    ]);
    expect(steeleParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // 2. Rock County January 7, 2026 edition stays HELD because it predates the March 10, 2026 vote.
    expect(rock.last_election_date).toBe('2026-03-10');
    const rockParsed = parseCountyLocalDirectory({
      entry: rock,
      lines: [
        'Township | Chair | Supervisor | Clerk | Treasurer',
        'Battle Plain Township | Alex Rock | Bailey Stone | Casey Creek | Devin Vale',
      ],
      sourceUrl: rock.landing_url,
      readOn: '2026-12-29',
    });
    expect(rockParsed.rows).toEqual([]);
    expect(rockParsed.diagnostics.refusedPreElectionEdition).toBe(true);

    // 3. Swift County HTML table: Supervisor and abbreviated "Super" stay Supervisor (not Chair), expired March 2026 terms dropped.
    const swiftParsed = parseCountyLocalDirectory({
      entry: swift,
      lines: [
        'Appleton Township',
        'Title | Name | Term Ends',
        'Chair | Morgan Swift | 3/2028',
        'Supervisor | Quinn River | 3/2027',
        'Super | Jordan Prairie | 3/2029',
        'Supervisor | Riley Past | 3/2026',
        'Clerk | Taylor Current | 3/2028',
        'Treasurer | Avery Old | 3/2026',
      ],
      sourceUrl: swift.landing_url,
      readOn: '2026-12-29',
    });
    expect(
      swiftParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Appleton', 'Town Board Chair', 'Chair', 'Morgan Swift', '2028-03'],
      ['Appleton', 'Supervisor', null, 'Quinn River', '2027-03'],
      ['Appleton', 'Supervisor', null, 'Jordan Prairie', '2029-03'],
      ['Appleton', 'Clerk', null, 'Taylor Current', '2028-03'],
    ]);

    // 3b. Swift County HTML wrapped in <div><section><article><table> must not duplicate table
    // cells as separate un-piped lines or leak expired 2026 terms.
    const swiftHtml = `
      <div><main><section><article><div>
        <p>Appleton Township</p>
        <table>
          <tr><td><strong>Title</strong></td><td><strong>Name</strong></td><td><strong>Term Ends</strong></td></tr>
          <tr><td>Chair</td><td>Morgan Expired</td><td>2026</td></tr>
          <tr><td>Super</td><td>Jordan Prairie</td><td>2028</td></tr>
          <tr><td>Treasurer</td><td>Taylor Current</td><td>2028</td></tr>
          <tr><td>Clerk</td><td>Avery Old</td><td>2026</td></tr>
        </table>
      </div></article></section></main></div>
    `;
    const swiftHtmlParsed = parseCountyLocalDirectory({
      entry: swift,
      lines: extractHtmlLines(swiftHtml),
      sourceUrl: swift.landing_url,
      readOn: '2026-12-29',
    });
    expect(
      swiftHtmlParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Appleton', 'Supervisor', 'Jordan Prairie', '2028-03-14'],
      ['Appleton', 'Treasurer', 'Taylor Current', '2028-03-14'],
    ]);

    // 4. Mille Lacs County wide matrix table (`Township | Clerk | Treasurer | Supervisor | Supervisor | Supervisor`).
    const milleParsed = parseCountyLocalDirectory({
      entry: milleLacs,
      lines: [
        'Township | Clerk | Treasurer | Supervisor | Supervisor | Supervisor',
        'Bogus Brook Township | Robin Pines | Jamie Oaks | Sam Birch | Lee Cedar | Drew Aspen',
      ],
      sourceUrl: milleLacs.landing_url,
      readOn: '2026-12-29',
    });
    expect(milleParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Bogus Brook', 'Clerk', 'Robin Pines'],
      ['Bogus Brook', 'Treasurer', 'Jamie Oaks'],
      ['Bogus Brook', 'Supervisor', 'Sam Birch'],
      ['Bogus Brook', 'Supervisor', 'Lee Cedar'],
      ['Bogus Brook', 'Supervisor', 'Drew Aspen'],
    ]);

    // 5. Le Sueur County PDF table with meeting text in the first column.
    const leSueurParsed = parseCountyLocalDirectory({
      entry: leSueur,
      lines: [
        'Cleveland Township Meets 2nd Tuesday at 7:00 PM | Supervisor | Skyler Lake | 2028',
        'Clerk | Dakota Shore | 2028',
      ],
      sourceUrl: leSueur.landing_url,
      readOn: '2026-12-29',
    });
    expect(leSueurParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Cleveland', 'Supervisor', 'Skyler Lake'],
      ['Cleveland', 'Clerk', 'Dakota Shore'],
    ]);
  });
});

describe('New York county directory layouts, Erie workbook, nightly fixes, Putnam/staff guards, and town justices', () => {
  it('parses the seven previously zero-row NY layouts (Oneida, Onondaga, Jefferson, Lewis, Warren, Tioga, Fulton) with zero PII and elected town justices', () => {
    const ny = countyLocalDirectories('NY');
    const oneida = ny.find((e) => e.directory === 'ny-oneida-local-directory');
    const onondaga = ny.find((e) => e.directory === 'ny-onondaga-local-directory');
    const jefferson = ny.find((e) => e.directory === 'ny-jefferson-local-directory');
    const lewis = ny.find((e) => e.directory === 'ny-lewis-local-directory');
    const warren = ny.find((e) => e.directory === 'ny-warren-local-directory');
    const tioga = ny.find((e) => e.directory === 'ny-tioga-local-directory');
    const fulton = ny.find((e) => e.directory === 'ny-fulton-local-directory');
    if (!oneida || !onondaga || !jefferson || !lewis || !warren || !tioga || !fulton) {
      throw new Error('missing NY county directory entries');
    }

    // 1. Oneida: single-line `LAST, FIRST PARTY PLACE OFFICE start end` with voter number & home address dropped.
    const oneidaParsed = parseCountyLocalDirectory({
      entry: oneida,
      lines: [
        '12345678 SAMPLE, JANE 123 Main St, Camden NY 13316 R TOWN OF CAMDEN SUPERVISOR 01/01/2026 12/31/2027',
        'SAMPLE, JOHN M. D TOWN OF CAMDEN TOWN JUSTICE 01/01/2024 12/31/2027',
        'SAMPLE, ALICE R VILLAGE OF CAMDEN MAYOR 04/01/2026 04/01/2028',
        'SAMPLE, ROBERT R TOWN OF CAMDEN ACTING TOWN JUSTICE 01/01/2026 12/31/2027',
      ],
      sourceUrl: oneida.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(oneidaParsed.diagnostics.guardFailed).toBe(false);
    expect(
      oneidaParsed.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.party,
        r.termEnd,
      ]),
    ).toEqual([
      ['town', 'Camden', 'Supervisor', 'Jane Sample', 'Republican', '2027-12-31'],
      ['town', 'Camden', 'Town Justice', 'John M. Sample', 'Democratic', '2027-12-31'],
      ['village', 'Camden', 'Mayor', 'Alice Sample', 'Republican', '2028-04-01'],
    ]);
    expect(oneidaParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(oneidaParsed.rows)).not.toContain('12345678');
    expect(JSON.stringify(oneidaParsed.rows)).not.toContain('123 Main St');

    // 2. Onondaga: voter number & home address stripped both in single-line and tabular layouts.
    const onondagaParsed = parseCountyLocalDirectory({
      entry: onondaga,
      lines: [
        'TOWN OF CAMILLUS SUPERVISOR 98765432 SAMPLE, CLARA 123 Main St, Camillus NY 13031 R 01/01/2026 12/31/2027',
        'Town of Camillus | Town Justice | 87654321 | Daniel Sample | 123 Main St, Camillus NY 13031 | D | 12/31/2029',
      ],
      sourceUrl: onondaga.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(
      onondagaParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Camillus', 'Supervisor', 'Clara Sample', '2027-12-31'],
      ['Camillus', 'Town Justice', 'Daniel Sample', '2029-12-31'],
    ]);
    expect(onondagaParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(onondagaParsed.rows)).not.toContain('98765432');
    expect(JSON.stringify(onondagaParsed.rows)).not.toContain('87654321');
    expect(JSON.stringify(onondagaParsed.rows)).not.toContain('123 Main St');

    // 3. Jefferson: `First | Middle | Last | Party | Begins | Expires | Length | Office` table header.
    const jeffersonParsed = parseCountyLocalDirectory({
      entry: jefferson,
      lines: extractHtmlLines(`
        <html><body><table>
          <tr><th>First</th><th>Middle</th><th>Last</th><th>Party</th><th>Begins</th><th>Expires</th><th>Length</th><th>Office</th></tr>
          <tr><td>Evelyn</td><td>M.</td><td>Sample</td><td>R</td><td>01/01/2026</td><td>12/31/2027</td><td>2 yrs</td><td>Town of Adams Supervisor</td></tr>
          <tr><td>Frank</td><td></td><td>Sample</td><td>D</td><td>01/01/2024</td><td>12/31/2027</td><td>4 yrs</td><td>Town of Adams Town Justice</td></tr>
        </table></body></html>
      `),
      sourceUrl: jefferson.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(
      jeffersonParsed.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.party,
        r.termEnd,
      ]),
    ).toEqual([
      ['Adams', 'Supervisor', 'Evelyn M. Sample', 'Republican', '2027-12-31'],
      ['Adams', 'Town Justice', 'Frank Sample', 'Democratic', '2027-12-31'],
    ]);

    // 4. Lewis: page of cards (`Name`, `Category`, `Town | Party`) without an outer town heading.
    const lewisParsed = parseCountyLocalDirectory({
      entry: lewis,
      lines: [
        'Grace Sample',
        'Category: Supervisor',
        'Town of Lowville | R',
        'Henry Sample',
        'Category: Town Justice',
        'Town of Lowville | D',
        'Staff Person',
        'Category: Dog Control Officer',
        'Town of Lowville | R',
      ],
      sourceUrl: lewis.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(
      lewisParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.party]),
    ).toEqual([
      ['Lowville', 'Supervisor', 'Grace Sample', 'Republican'],
      ['Lowville', 'Town Justice', 'Henry Sample', 'Democratic'],
    ]);

    // 5. Warren (on 2027-01-01): `TOWN OF X | office | begin | end | voter number | First | Middle | Last`.
    const warrenParsed = parseCountyLocalDirectory({
      entry: warren,
      lines: [
        'TOWN OF BOLTON | Supervisor | 01/01/2027 | 12/31/2028 | 76543210 | Irene | A | Sample',
        'TOWN OF BOLTON | Town Justice | 01/01/2027 | 12/31/2030 | 76543211 | Jacob | | Sample',
      ],
      sourceUrl: warren.edition_link.direct_url,
      readOn: '2027-01-01',
    });
    expect(
      warrenParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Bolton', 'Supervisor', 'Irene A Sample', '2028-12-31'],
      ['Bolton', 'Town Justice', 'Jacob Sample', '2030-12-31'],
    ]);
    expect(JSON.stringify(warrenParsed.rows)).not.toContain('76543210');

    // 6. Tioga: `office | years | end year | name` under a town head.
    const tiogaParsed = parseCountyLocalDirectory({
      entry: tioga,
      lines: [
        'Town of Owego',
        'Supervisor | 4 yrs | 2027 | Karen Sample',
        'Town Clerk | 4 yrs | 2027 | Liam Sample',
        'Town Justice | 4 yrs | 2029 | Maya Sample',
      ],
      sourceUrl: tioga.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(
      tiogaParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Owego', 'Supervisor', 'Karen Sample', '2027-12-31'],
      ['Owego', 'Clerk', 'Liam Sample', '2027-12-31'],
      ['Owego', 'Town Justice', 'Maya Sample', '2029-12-31'],
    ]);

    // 7. Fulton: `Municipality | Title | Name | Party | Term` with parenthesized municipal kinds.
    const fultonParsed = parseCountyLocalDirectory({
      entry: fulton,
      lines: extractHtmlLines(`
        <html><body><table>
          <tr><th>Municipality</th><th>Title</th><th>Name</th><th>Party</th><th>Term</th></tr>
          <tr><td>Johnstown (Town)</td><td>Supervisor</td><td>Nora Sample</td><td>R</td><td>2024-2027</td></tr>
          <tr><td>Johnstown (City)</td><td>Mayor</td><td>Owen Sample</td><td>D</td><td>2026-2029</td></tr>
          <tr><td>Broadalbin (Village)</td><td>Mayor</td><td>Paula Sample</td><td>R</td><td>2025-2028</td></tr>
        </table></body></html>
      `),
      sourceUrl: fulton.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(
      fultonParsed.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['town', 'Johnstown', 'Supervisor', 'Nora Sample', '2027-12-31'],
      ['city', 'Johnstown', 'Mayor', 'Owen Sample', '2029-12-31'],
      ['village', 'Broadalbin', 'Mayor', 'Paula Sample', '2028-04-06'],
    ]);
  });

  it('parses Clinton, Niagara, Otsego, Saratoga, Cattaraugus office hours, Essex Name / phone, and Putnam Even Year Law guards', () => {
    const ny = countyLocalDirectories('NY');
    const clinton = ny.find((e) => e.directory === 'ny-clinton-local-directory');
    const niagara = ny.find((e) => e.directory === 'ny-niagara-local-directory');
    const otsego = ny.find((e) => e.directory === 'ny-otsego-local-directory');
    const saratoga = ny.find((e) => e.directory === 'ny-saratoga-local-directory');
    const cattaraugus = ny.find((e) => e.directory === 'ny-cattaraugus-local-directory');
    const essex = ny.find((e) => e.directory === 'ny-essex-local-directory');
    const putnam = ny.find((e) => e.directory === 'ny-putnam-local-directory');
    if (!clinton || !niagara || !otsego || !saratoga || !cattaraugus || !essex || !putnam) {
      throw new Error('missing NY entries');
    }

    // Clinton: `Office | n yr. | end | name | party` under a town head.
    const clintonParsed = parseCountyLocalDirectory({
      entry: clinton,
      lines: [
        'Town of Altona',
        'Supervisor | 2 yr. | 12/31/27 | Quinn Sample | R',
        'Town Clerk | 4 yr. | 12/31/29 | Riley Sample | D',
        'Town Justice | 4 yr. | 12/31/29 | Samuel Sample | R',
      ],
      sourceUrl: clinton.edition_link.direct_url,
      readOn: '2027-01-02',
    });
    expect(
      clintonParsed.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.termEnd,
        r.party,
      ]),
    ).toEqual([
      ['Altona', 'Supervisor', 'Quinn Sample', '2027-12-31', 'Republican'],
      ['Altona', 'Clerk', 'Riley Sample', '2029-12-31', 'Democratic'],
      ['Altona', 'Town Justice', 'Samuel Sample', '2029-12-31', 'Republican'],
    ]);

    // Niagara: parenthesized term lengths on offices (`Town Clerk (4 yr.)`, `Town Justice (4 yr.)`).
    const niagaraParsed = parseCountyLocalDirectory({
      entry: niagara,
      lines: [
        'Town of Cambria - 2026',
        'Supervisor (2 yr.): Taylor Sample',
        'Town Clerk (4 yr.): Uma Sample',
        'Highway Dept. Superintendent (4 yr.): Victor Sample',
        'Town Justice (4 yr.): Wendy Sample',
      ],
      sourceUrl: niagara.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(niagaraParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Cambria', 'Supervisor', 'Taylor Sample'],
      ['Cambria', 'Clerk', 'Uma Sample'],
      ['Cambria', 'Highway Superintendent', 'Victor Sample'],
      ['Cambria', 'Town Justice', 'Wendy Sample'],
    ]);

    // Otsego: HTML `<br>` separated lines and 2-cell `<tr>` multi-member board cells in `block` shape.
    const otsegoParsed = parseCountyLocalDirectory({
      entry: otsego,
      lines: extractHtmlLines(`
        <html><body>
          <h3>Town of Burlington</h3>
          <table>
            <tr><td>Supervisor</td><td>Xavier Sample</td></tr>
            <tr><td>Councilmen</td><td>Yvette Sample<br>Zachary Sample</td></tr>
            <tr><td>Town Justice</td><td>Aaron Sample</td></tr>
            <tr><td>Dog Control Officer</td><td>Staff Officer</td></tr>
          </table>
        </body></html>
      `),
      sourceUrl: otsego.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(otsegoParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Burlington', 'Supervisor', 'Xavier Sample'],
      ['Burlington', 'Councilmember', 'Yvette Sample'],
      ['Burlington', 'Councilmember', 'Zachary Sample'],
      ['Burlington', 'Town Justice', 'Aaron Sample'],
    ]);

    // Saratoga: comma-separated board lines parsed while staff/desk lines close the board and never seat.
    const saratogaParsed = parseCountyLocalDirectory({
      entry: saratoga,
      lines: [
        'Town of Ballston',
        'Supervisor: Brenda Sample',
        'Councilmen: Charles Sample, Diane Sample, Edward Sample, Fiona Sample',
        'Dog Control',
        'Building Inspector',
        'Vital Statistics',
        'Town Justice: George Sample',
      ],
      sourceUrl: saratoga.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(saratogaParsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Supervisor', 'Brenda Sample'],
      ['Councilmember', 'Charles Sample'],
      ['Councilmember', 'Diane Sample'],
      ['Councilmember', 'Edward Sample'],
      ['Councilmember', 'Fiona Sample'],
      ['Town Justice', 'George Sample'],
    ]);

    // Cattaraugus: office hours standing between Town Clerk title and name do not drop the clerk.
    const cattParsed = parseCountyLocalDirectory({
      entry: cattaraugus,
      lines: [
        'Town of Allegany',
        'Town Clerk',
        'Office Hours: Mon - Fri 9:00 AM - 4:00 PM',
        'Tue & Thu 1:00 PM - 5:00 PM',
        'Hannah Sample 123 Main St, Allegany NY 14706',
        'Town of Ashford',
        'Town Clerk: Mon-Fri 8:30 AM - 4:00 PM',
        'Ivan Sample',
      ],
      sourceUrl: cattaraugus.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(cattParsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Hannah Sample'],
      ['Clerk', 'Ivan Sample'],
    ]);

    // Essex: `Name / phone` lines (both 10-digit and 7-digit phones) keep names cleanly with zero phone leakage.
    const essexParsed = parseCountyLocalDirectory({
      entry: essex,
      lines: [
        'Town of Crown Point',
        'Town Clerk: Julia Sample / 518-555-0101',
        'Councilmen',
        'Kevin Sample / (518) 555-0102',
        'Laura Sample / 555-0103',
      ],
      sourceUrl: essex.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(essexParsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Julia Sample'],
      ['Councilmember', 'Kevin Sample'],
      ['Councilmember', 'Laura Sample'],
    ]);
    expect(JSON.stringify(essexParsed.rows)).not.toContain('555-010');

    // Putnam: `Office, Name, Term of 1 year, expires 2026* Even Year Law` extracts the person name,
    // NEVER `Even Year Law`, and drops expiring 2026 rows on 2027-01-01 while keeping 2028 rows.
    const putnamLines = [
      'Town of Carmel',
      'Supervisor, Michael Sample, Term of 1 year, expires 2026* Even Year Law',
      'Town Clerk, Nancy Sample, Term of 4 years, expires 2028',
      'Councilman, Even Year Law',
    ];
    const putnamDec = parseCountyLocalDirectory({
      entry: putnam,
      lines: putnamLines,
      sourceUrl: putnam.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(
      putnamDec.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Carmel', 'Supervisor', 'Michael Sample', '2026'],
      ['Carmel', 'Clerk', 'Nancy Sample', '2028'],
    ]);
    expect(putnamDec.rows.map((r) => r.holder?.full)).not.toContain('Even Year Law');
    expect(isPlaceOrJurisdictionName('Even Year Law', new Set())).toBe(true);

    const putnamJan = parseCountyLocalDirectory({
      entry: putnam,
      lines: putnamLines,
      sourceUrl: putnam.edition_link.direct_url,
      readOn: '2027-01-02',
    });
    expect(putnamJan.diagnostics.expiredTermRows).toBe(1);
    expect(putnamJan.rows.map((r) => r.holder?.full)).toEqual(['Nancy Sample']);
  });

  it('discovers Erie Public Officials List workbook, forwards anonymousSession cookie across redirect, strips office off place name, and converts Excel serial dates', async () => {
    const erie = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-erie-local-directory',
    );
    if (!erie) throw new Error('missing Erie NY entry');

    const erieLandingHtml = `
      <html><body>
        <a href="/Files/2026%20Canvass%20Schedule.xlsx">2026 Canvass Schedule</a>
        <a href="/Files/01.15.26%20Public%20Officials%20List.xlsx">01.15.26 Public Officials List</a>
        <a href="/Files/11.30.26%20Public%20Officials%20List.xlsx">11.30.26 Public Officials List</a>
      </body></html>
    `;
    const discovered = discoverEditionUrl(
      erieLandingHtml,
      'https://elections.erie.gov/PublicOffice',
      erie.edition_link,
    );
    expect(discovered).toEqual({
      url: 'https://elections.erie.gov/Files/11.30.26%20Public%20Officials%20List.xlsx',
      year: 2026,
      date: '2026-11-30',
    });

    // Verify embedded office stripping + ISO termEnd parsed from Erie workbook rows.
    const erieParsed = parseCountyLocalDirectory({
      entry: erie,
      lines: [
        'Town of Amherst Supervisor | Olivia Sample | 2027-12-31 | D',
        'Amherst Town Justice | Peter Sample | 2029-12-31 | R',
        'Village of Alden Mayor | Rachel Sample | 2028-04-06 | R',
      ],
      sourceUrl: discovered?.url ?? erie.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(
      erieParsed.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['town', 'Amherst', 'Supervisor', 'Olivia Sample', '2027-12-31'],
      ['town', 'Amherst', 'Town Justice', 'Peter Sample', '2029-12-31'],
      ['village', 'Alden', 'Mayor', 'Rachel Sample', '2028-04-06'],
    ]);

    // Verify readCountyLocalDirectory enables anonymousSession on Erie landing & workbook fetches.
    const streamCalls: { url: string; anonymousSession: boolean | undefined }[] = [];
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        streamCalls.push({ url: req.url, anonymousSession: req.anonymousSession });
        const body = req.url.endsWith('.xlsx')
          ? Buffer.from('not-a-zip')
          : Buffer.from(erieLandingHtml);
        await consume(Readable.from([body]), {
          status: 200,
          contentType: req.url.endsWith('.xlsx') ? 'application/octet-stream' : 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: body.length,
        });
        return {
          kind: 'streamed',
          bytes: body.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-29T12:00:00.000Z') });
    await readCountyLocalDirectory(ctx, erie);
    expect(streamCalls).toEqual([
      { url: 'https://elections.erie.gov/PublicOffice', anonymousSession: true },
      {
        url: 'https://elections.erie.gov/Files/11.30.26%20Public%20Officials%20List.xlsx',
        anonymousSession: true,
      },
    ]);
  });

  it('parses Hubbard County MN township officer grids, excludes HUBBARD COUNTY headers, AKELEY CITY lines, appointed assessors, home addresses/phones, and enforces seat caps', () => {
    const hubbard = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-hubbard-local-directory',
    );
    if (!hubbard) throw new Error('missing Hubbard MN entry');

    const lines = [
      'HUBBARD COUNTY',
      'As of June 26, 2026',
      'AKELEY Alice Brooks Brian Carter Carla Diaz',
      'Township Supervisor A - Chair Township Supervisor B Township Supervisor C',
      '123 Main St, Akeley MN 56433  218-555-0101',
      'David Ellis Elena Foster Frank Grant (appointed)',
      'Township Clerk Township Treasurer Township Assessor',
      '123 Main St, Akeley MN 56433  218-555-0102',
      'AKELEY CITY',
      'Mayor Person Council MemberOne',
      'Township Supervisor Township Clerk',
      'HUBBARD Grace Hayes Henry Irwin',
      'Township Clerk Township Treasurer',
      '123 Main St, Park Rapids MN 56470  218-555-0103',
    ];

    const parsed = parseCountyLocalDirectory({
      entry: hubbard,
      lines,
      sourceUrl: hubbard.edition_link.direct_url,
      readOn: '2026-12-29',
    });

    expect(parsed.diagnostics.guardFailed).toBe(false);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Akeley', 'Supervisor', 'Alice Brooks'],
      ['Akeley', 'Supervisor', 'Brian Carter'],
      ['Akeley', 'Supervisor', 'Carla Diaz'],
      ['Akeley', 'Clerk', 'David Ellis'],
      ['Akeley', 'Treasurer', 'Elena Foster'],
      ['Hubbard', 'Clerk', 'Grace Hayes'],
      ['Hubbard', 'Treasurer', 'Henry Irwin'],
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Frank Grant');
    expect(serialized).not.toContain('Mayor Person');
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('555-0101');

    // Enforce township seat cap: 4 Supervisors on one township must be held (> 3 seats).
    const overSeatLines = [
      'ARAGO Alice Brooks Brian Carter Carla Diaz',
      'Township Supervisor A Township Supervisor B Township Supervisor C',
      'ARAGO David Ellis',
      'Township Supervisor D',
    ];
    const overSeat = parseCountyLocalDirectory({
      entry: hubbard,
      lines: overSeatLines,
      sourceUrl: hubbard.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(overSeat.rows).toHaveLength(0);
    expect(overSeat.diagnostics.overSeatBodies).toHaveLength(1);
    expect(overSeat.diagnostics.overSeatBodies[0]?.maxSeats).toBe(3);
  });

  it('rejects office titles used as person names while accepting real surnames like Clerk or Marshall', () => {
    for (const bad of [
      'Supervisor B',
      'Supervisor',
      'Trustee 1',
      'Clerk A',
      'Treasurer',
      'Chair',
      'Chairman',
      'Chairperson',
      'Assessor',
      'Commissioner 2',
      'Auditor',
      'Mayor',
      'Alderman 3',
      'Councilman A',
    ]) {
      expect(isOfficeTitleAsPersonName(bad), bad).toBe(true);
    }
    for (const real of ['Jane Clerk', 'Robert Marshall', 'Mary Mayor', 'Alex Alderman']) {
      expect(isOfficeTitleAsPersonName(real), real).toBe(false);
    }

    const entry = makeEntry({
      directory: 'mn-sample-local-directory',
      state: 'MN',
      county: 'Sample',
      county_geoid: '27999',
      shape: 'table',
      edition_date: '2026',
      last_election_date: null,
      expected_kinds: ['township'],
    });
    const parsed = parseCountyLocalDirectory({
      entry,
      lines: [
        'Pinewood Township',
        'Supervisor | Supervisor B | 2028',
        'Trustee | Trustee 1 | 2028',
        'Clerk | Clerk A | 2028',
        'Clerk | Jane Clerk | 2028',
        'Treasurer | Robert Marshall | 2028',
      ],
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(parsed.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Jane Clerk'],
      ['Treasurer', 'Robert Marshall'],
    ]);
  });

  it('parses mn-roseau-local-directory 5-column horizontal township blocks, filters expired terms, and strips contact info', () => {
    const roseau = countyLocalDirectories('MN').find(
      (e) => e.directory === 'mn-roseau-local-directory',
    );
    expect(roseau).toBeDefined();
    expect(roseau?.enabled).toBe(true);
    if (!roseau) return;

    const lines = [
      '2026 Township Officers Listing as of March 2026',
      '* Denotes Chairman',
      'Barnett | November Election | MB',
      'Supervisor A | Supervisor B | Supervisor C | Clerk | Treasurer',
      '* Ada Example | Ben Sample | Cora Synth | Dana Tester | Evan Placeholder',
      '100 Main St | 200 Oak Rd | 300 Pine Ave | 400 Elm Ln | 500 Birch Dr',
      'Phone # | 218-555-0101 | 218-555-0102 | 218-555-0103 | 218-555-0104 | 218-555-0105',
      'term expires | 2028 | 2026 | 2026 | 2028 | 2026',
      'Email: | ada@example.invalid | dana@example.invalid',
      'Polonia | November Election | MB',
      'Supervisor A | Supervisor B | Supervisor C | Clerk/Treasurer | Treasurer',
      '* Fran Synthetic | Glen Fixture | Hana Example | Ivan Sample',
      'Current Term | 2016-2028 | 2022-2026 | 2014-2026 | 2028',
      'Stokes | November Election',
      'Supervisor A | Supervisor B | Supervisor C | Clerk | Treasurer | MB',
      '* Jade Example | Kyle Sample | Lara Fixture | Milo Synth | Nora Tester',
      'term expires | 2028 | 2026 | 2026 | 2028 | 2026',
      'Falun | March Election | MB',
      'Supervisor | Supervisor | Supervisor | Clerk | Treasurer',
      '* Owen Example | Paula Sample | Quinn Fixture | Rita Synth | Sam Tester',
      'term expires | 2028 | 2027 | 2029 | 2028 | 2027',
    ];

    const dec2026 = parseCountyLocalDirectory({
      entry: roseau,
      lines,
      sourceUrl: roseau.edition_link.direct_url,
      readOn: '2026-12-29',
    });
    expect(dec2026.diagnostics.guardFailed).toBe(false);
    expect(dec2026.rows).toHaveLength(19);
    expect(dec2026.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(dec2026.rows.some((r) => /Supervisor|Clerk|Treasurer/i.test(r.holder?.full ?? ''))).toBe(
      false,
    );
    expect(dec2026.rows.filter((r) => r.unit.name === 'Polonia')).toHaveLength(4);
    expect(dec2026.rows.filter((r) => r.unit.name === 'Stokes')).toHaveLength(5);

    // On 2027-01-02, November 2026-expiring seats are filtered out while 2027/2028/2029 stay current.
    const jan2027 = parseCountyLocalDirectory({
      entry: roseau,
      lines,
      sourceUrl: roseau.edition_link.direct_url,
      readOn: '2027-01-02',
    });
    expect(jan2027.diagnostics.expiredTermRows).toBe(8);
    expect(jan2027.rows).toHaveLength(11);
    expect(
      jan2027.rows.filter((r) => r.unit.name === 'Barnett').map((r) => r.holder?.full),
    ).toEqual(['Ada Example', 'Dana Tester']);
    expect(jan2027.rows.filter((r) => r.unit.name === 'Falun')).toHaveLength(5);

    // On/after 2027-03-09, the Minnesota township election turnover hold withholds pre-hold rows.
    const mar2027 = parseCountyLocalDirectory({
      entry: roseau,
      lines,
      sourceUrl: roseau.edition_link.direct_url,
      readOn: '2027-03-09',
    });
    expect(mar2027.rows).toEqual([]);
    expect(mar2027.diagnostics.turnoverHoldActive).toBe(true);
    expect(mar2027.diagnostics.heldTurnoverRows).toBe(11);
  });

  it('enables repaired pa-lycoming-local-directory in configuration for name-first PDF parsing', () => {
    const lycoming = countyLocalDirectories('PA').find(
      (e) => e.directory === 'pa-lycoming-local-directory',
    );
    expect(lycoming).toBeDefined();
    expect(lycoming?.enabled).not.toBe(false);
    expect(lycoming?.shape).toBe('pa_county_directory');
  });

  it('extracts Putnam County NY officer names before Term of / Even Year Law and blocks Even Year Law as a person name', () => {
    const putnam = countyLocalDirectories('NY').find(
      (e) => e.directory === 'ny-putnam-local-directory',
    );
    expect(putnam).toBeDefined();
    if (!putnam) return;

    const parsed = parseCountyLocalDirectory({
      entry: putnam,
      lines: [
        'Town of Carmel',
        'Supervisor, Jordan Example, Term of 1 year, expires 2026* Even Year Law',
        'Town Clerk, Morgan Sample, Term of 4 years, expires 2027',
        'Town Board',
        'Even Year Law',
        'Taylor Placeholder, Term of 2 years, expires 2028* Even Year Law',
      ],
      sourceUrl: putnam.edition_link.direct_url,
      readOn: '2026-12-29',
    });

    expect(parsed.rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Supervisor', 'Jordan Example', '2026'],
      ['Clerk', 'Morgan Sample', '2027'],
      ['Councilmember', 'Taylor Placeholder', '2028'],
    ]);
    expect(parsed.rows.some((r) => /even\s+year\s+law/iu.test(r.holder?.full ?? ''))).toBe(false);
  });

  it('reads NY Supreme Court Justices for JDs 4-8 from Clinton, Oneida, Tioga, Monroe, and Erie with statutory seat caps, alarms, printed age-retirement end years, and zero contact leakage (DN-189)', () => {
    const nyDirs = countyLocalDirectories('NY');
    const expectedSpecs = [
      ['ny-clinton-local-directory', 4, 'supreme-court-jd-4', 14],
      ['ny-oneida-local-directory', 5, 'supreme-court-jd-5', 19],
      ['ny-tioga-local-directory', 6, 'supreme-court-jd-6', 11],
      ['ny-monroe-local-directory', 7, 'supreme-court-jd-7', 20],
      ['ny-erie-local-directory', 8, 'supreme-court-jd-8', 28],
    ] as const;

    for (const [dirKey, district, templateKey, seatsInLaw] of expectedSpecs) {
      const entry = nyDirs.find((e) => e.directory === dirKey);
      expect(entry, dirKey).toBeDefined();
      expect(entry?.skip_words.includes('supreme court'), dirKey).toBe(false);
      // Other skip words stay intact.
      expect(entry?.skip_words, dirKey).toEqual(
        expect.arrayContaining(['county judge', 'family court', 'surrogate']),
      );
      expect(NY_SUPREME_COURT_BY_DIRECTORY[dirKey]).toMatchObject({
        district,
        templateKey,
        seatsInLaw,
      });
    }

    // Oneida JD 5: strips work addresses and phone numbers, preserves printed retirement end year
    // (2020-2029 -> 2029-12-31, NOT 2020+14 = 2034), and reconciles frozen national holders.
    const oneida = nyDirs.find((e) => e.directory === 'ny-oneida-local-directory');
    expect(oneida).toBeDefined();
    if (!oneida) return;
    const oneidaParsed = parseCountyLocalDirectory({
      entry: oneida,
      lines: [
        'Supreme Court Justice',
        'Hon. Alex Sample, 200 Elizabeth Street, Suite 400, Utica, NY 13501, (315) 555-0199, 01/01/2020 - 12/31/2029 (R)',
        'Hon. Jordan Example, 302 North James St., Rome, NY 13440, 315-555-0142, Term Ends 2031 (D)',
        'County Judge',
        'Hon. Skipped CountyJudge, 2030',
      ],
      sourceUrl: oneida.edition_link.direct_url,
      readOn: '2026-12-30',
    });
    expect(oneidaParsed.diagnostics.nySupremeCourt).toEqual({
      district: 5,
      seatsInLaw: 19,
      parsedCount: 2,
      accepted: true,
      countMismatchAlarm: true,
    });
    expect(
      oneidaParsed.rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd, r.party]),
    ).toEqual([
      [
        'Justice of the Supreme Court, Fifth Judicial District',
        'Alex Sample',
        '2029-12-31',
        'Republican',
      ],
      [
        'Justice of the Supreme Court, Fifth Judicial District',
        'Jordan Example',
        '2031-12-31',
        'Democratic',
      ],
    ]);
    for (const row of oneidaParsed.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toMatch(/315|Elizabeth|James|13501|13440/u);
    }

    // Reconciling frozen national file holders ends anyone not on the accepted county district list.
    const oneidaSpec = NY_SUPREME_COURT_BY_DIRECTORY['ny-oneida-local-directory'];
    const oneidaDiag = oneidaParsed.diagnostics.nySupremeCourt;
    expect(oneidaSpec).toBeDefined();
    expect(oneidaDiag).toBeDefined();
    if (oneidaSpec === undefined || oneidaDiag === undefined || oneidaDiag === null) {
      throw new Error('Expected Oneida NY Supreme Court spec and diagnostics');
    }
    const reconciled = reconcileNySupremeCourtBench({
      spec: oneidaSpec,
      parsed: {
        rows: oneidaParsed.rows,
        diagnostics: oneidaDiag,
      },
      frozenHolders: [
        { fullName: 'Alex Sample', templateKey: 'supreme-court-jd-5', source: 'frozen-national' },
        { fullName: 'Casey Former', templateKey: 'supreme-court-jd-5', source: 'frozen-national' },
        {
          fullName: 'Other District',
          templateKey: 'supreme-court-jd-6',
          source: 'frozen-national',
        },
      ],
    });
    expect(reconciled.accepted).toBe(true);
    expect(reconciled.endedFrozenHolders).toEqual([
      { fullName: 'Casey Former', templateKey: 'supreme-court-jd-5', source: 'frozen-national' },
    ]);

    // Over-seat trap: Tioga JD 6 has 11 statutory seats; 12 lines MUST be refused (`accepted: false`,
    // `rows: []`, `countMismatchAlarm: true`) and must never end frozen holders.
    const tiogaSpec = NY_SUPREME_COURT_BY_DIRECTORY['ny-tioga-local-directory'];
    expect(tiogaSpec).toBeDefined();
    if (tiogaSpec === undefined) {
      throw new Error('Expected Tioga NY Supreme Court spec');
    }
    const overSeatLines = [
      'Supreme Court Justice',
      ...Array.from(
        { length: 12 },
        (_, i) => `Justice Sample${String.fromCharCode(65 + i)} Test, 2033`,
      ),
    ];
    const overSeatParsed = parseNySupremeCourtJustices({
      directory: 'ny-tioga-local-directory',
      spec: tiogaSpec,
      lines: overSeatLines,
      sourceUrl: 'https://www.tiogacountyny.gov/example.pdf',
      readOn: '2026-12-30',
    });
    expect(overSeatParsed.diagnostics).toEqual({
      district: 6,
      seatsInLaw: 11,
      parsedCount: 12,
      accepted: false,
      countMismatchAlarm: true,
    });
    expect(overSeatParsed.rows).toEqual([]);
    const refusedReconcile = reconcileNySupremeCourtBench({
      spec: tiogaSpec,
      parsed: overSeatParsed,
      frozenHolders: [
        {
          fullName: 'Casey Existing',
          templateKey: 'supreme-court-jd-6',
          source: 'frozen-national',
        },
      ],
    });
    expect(refusedReconcile.accepted).toBe(false);
    expect(refusedReconcile.endedFrozenHolders).toEqual([]);
  });

  it('ignores Regular/Special/Annual/Monthly town meeting lines so subsequent Wisconsin towns keep their officers', () => {
    expect(classifyUnitHeading('Regular Town Meeting: 2nd Tuesday at 6:00 PM')).toBeNull();
    expect(classifyUnitHeading('Annual Town Meeting: 3rd Tuesday in April')).toBeNull();
    expect(classifyUnitHeading('Special Town Board Meeting: 1st Monday')).toBeNull();
    expect(classifyUnitHeading('Monthly Town Meeting: 4th Wednesday')).toBeNull();
    expect(classifyUnitHeading('Town of Cassian')).toEqual({
      kind: 'unit',
      name: 'Cassian',
      unitKind: 'town',
    });

    const entry = countyLocalDirectories('WI').find(
      (d) => d.directory === 'wi-oneida-local-directory',
    );
    expect(entry).toBeDefined();
    if (!entry) return;

    const parsed = parseCountyLocalDirectory({
      entry,
      lines: [
        'Town of Cassian',
        'Regular Town Meeting: 2nd Tuesday at 6:00 PM',
        'Chairman: Avery Alder',
        'Clerk: Blair Birch',
        'Town of Crescent',
        'Annual Town Meeting: 3rd Tuesday in April',
        'Chairman: Casey Cedar',
        'Treasurer: Dana Elm',
        'Town of Enterprise',
        'Special Town Meeting: 1st Monday at 7:00 PM',
        'Chairman: Ellis Fern',
        'Clerk: Finley Grove',
      ],
      sourceUrl: entry.landing_url,
      readOn: '2026-12-31',
    });
    expect(parsed.rows.some((r) => r.unit.name === 'Regular')).toBe(false);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Cassian', 'Town Board Chair', 'Avery Alder'],
      ['Cassian', 'Clerk', 'Blair Birch'],
      ['Crescent', 'Town Board Chair', 'Casey Cedar'],
      ['Crescent', 'Treasurer', 'Dana Elm'],
      ['Enterprise', 'Town Board Chair', 'Ellis Fern'],
      ['Enterprise', 'Clerk', 'Finley Grove'],
    ]);
  });

  it('discovers the newest dated Brown County WI directory PDF from the county clerk page', () => {
    const entry = countyLocalDirectories('WI').find(
      (d) => d.directory === 'wi-brown-local-directory',
    );
    expect(entry).toBeDefined();
    if (!entry) return;
    expect(entry.edition_link.pick).toBe('newest_year');

    const landingHtml = `<html><body>
      <a href="/i/f/files/County-Clerk/Directory/2025-26%20BROWN%20COUNTY%20DIRECTORY%2008-10-25.pdf">2025-26 County Directory</a>
      <a href="/i/f/files/County-Clerk/Directory/2026-27%20%20BROWN%20COUNTY%20DIRECTORY%2012-30-26%20.pdf">2026-27 Brown County Directory</a>
    </body></html>`;
    const discovered = discoverEditionUrl(landingHtml, entry.landing_url, entry.edition_link);
    expect(discovered).toEqual({
      url: 'https://www.browncountywi.gov/i/f/files/County-Clerk/Directory/2026-27%20%20BROWN%20COUNTY%20DIRECTORY%2012-30-26%20.pdf',
      year: 2026,
      date: '2026-12-30',
    });
  });

  it('parses Manitowoc County WI multi-column municipal treasurers PDF, strips nicknames and PII, and holds on April 20, 2027', () => {
    const entry = countyLocalDirectories('WI').find(
      (d) => d.directory === 'wi-manitowoc-treasurers',
    );
    expect(entry).toBeDefined();
    if (!entry) return;

    const pages = [
      [
        [
          {
            str: 'LISTING OF MANITOWOC COUNTY MUNICIPAL TREASURERS 7.21.25',
            x: 65,
            y: 755,
            width: 480,
          },
        ],
        [
          { str: 'Town of Cato', x: 23, y: 714, width: 83 },
          { str: 'Village of Cleveland', x: 211, y: 714, width: 120 },
          { str: 'City of Kiel', x: 393, y: 714, width: 80 },
        ],
        [
          { str: 'Avery Alder', x: 23, y: 700, width: 88 },
          { str: 'Blair “Bea” Birch', x: 211, y: 700, width: 100 },
          { str: 'Casey', x: 393, y: 700, width: 40 },
          { str: 'Cedar', x: 438, y: 700, width: 42 },
        ],
        [
          { str: '100 Sample Rd', x: 23, y: 686, width: 100 },
          { str: '200 Example Ave', x: 211, y: 686, width: 110 },
          { str: '300 Fixture St', x: 393, y: 686, width: 100 },
        ],
        [
          { str: 'Phone: 920-555-0101', x: 23, y: 672, width: 120 },
          { str: 'Email: fixture@example.test', x: 211, y: 672, width: 140 },
          { str: 'Phone: 920-555-0102', x: 393, y: 672, width: 120 },
        ],
      ],
    ];

    const parsed = parseWiManitowocTreasurersPages(pages, entry, entry.landing_url, '2026-12-31');
    expect(parsed.heldByTurnover).toBe(false);
    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['town', 'Cato', 'Town Treasurer', 'Avery Alder'],
      ['village', 'Cleveland', 'Village Treasurer', 'Blair Birch'],
      ['city', 'Kiel', 'City Treasurer', 'Casey Cedar'],
    ]);
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Sample Rd');
    expect(serialized).not.toContain('920-555-0101');
    expect(serialized).not.toContain('fixture@example.test');

    const held = parseWiManitowocTreasurersPages(pages, entry, entry.landing_url, '2027-04-20');
    expect(held.heldByTurnover).toBe(true);
    expect(held.rows).toEqual([]);
  });

  it('dispatches Wisconsin county board directories to readWiCountyBoard', async () => {
    const entry = countyLocalDirectories('WI').find(
      (d) => d.directory === 'wi-barron-county-board',
    );
    expect(entry).toBeDefined();
    if (!entry) return;

    const expected = entry.county_board?.expected_districts ?? 29;
    const rowsHtml = Array.from({ length: expected }, (_, idx) => {
      const n = idx + 1;
      return `<tr><td>District ${String(n)}</td><td>Avery Supervisor${String.fromCharCode(65 + (idx % 26))}</td><td>100 Sample St</td></tr>`;
    }).join('\n');
    const html = Buffer.from(`<html><body><table>${rowsHtml}</table></body></html>`, 'utf8');

    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        const verdict = await consume(Readable.from([html]), {
          status: 200,
          contentType: 'text/html; charset=utf-8',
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
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-31T12:00:00.000Z') });
    const res = await readCountyLocalDirectory(ctx, entry);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(expected);
    expect(res.rows[0]?.officeTitle).toBe('County Board Supervisor');
  });

  it('registers and parses Butler County PA 2026 Reference Guide with continuing terms and zero contact leakage', () => {
    const entry = countyLocalDirectories('PA').find(
      (d) => d.directory === 'pa-butler-local-directory',
    );
    expect(entry).toBeDefined();
    expect(entry?.county_geoid).toBe('42019');
    expect(entry?.shape).toBe('pa_county_directory');

    const rows = parsePaButlerReferenceGuideLines(
      [
        'UNITED STATES SENATORS',
        'Alex Federal (REP) Term Expires Jan 2031',
        'COURT OF COMMON PLEAS JUDGE',
        'President Dr. Jordan Sample (724) 555-0101 Term Expires Jan 2032',
        'Judge Casey Tester (724) 555-0102 Term Expires Jan 2028',
        'DISTRICT JUDGES',
        'District 1-01 Morgan Example (724) 555-0103 Term Expires Jan 2030',
        'BUTLER COUNTY COMMISSIONERS',
        'Chairman Taylor North (REP) (724) 555-0104 Term Expires Jan 2028',
        'Riley South (DEM) (724) 555-0105 Term Expires Jan 2028',
        'OTHER BUTLER COUNTY ELECTED OFFICIALS',
        'County Sheriff Avery West (REP) (724) 555-0106 Term Expires Jan 2030',
        'Register of Wills / Blair East (REP) (724) 555-0107 Term Expires Jan 2028',
        'Clerk of the Orphans Court',
        'ADDRESS FOR ABOVE OFFICES:',
      ],
      {
        directory: 'pa-butler-local-directory',
        county: 'Butler',
        sourceUrl: entry?.edition_link.direct_url ?? 'https://www.butlercountypa.gov/guide.pdf',
        readOn: '2027-01-02',
        asOf: '2026-06-18',
      },
    );

    expect(
      rows.map((r) => [r.officeTitle, r.seat, r.role, r.holder?.full, r.party, r.termEnd]),
    ).toEqual([
      ['Judge', null, 'President Judge', 'Jordan Sample', null, '2032-01-03'],
      ['Judge', null, null, 'Casey Tester', null, '2028-01-03'],
      ['Magisterial District Judge', 'District 1-01', null, 'Morgan Example', null, '2030-01-03'],
      ['County Commissioner', null, 'Chairman', 'Taylor North', 'Republican', '2028-01-03'],
      ['County Commissioner', null, null, 'Riley South', 'Democratic', '2028-01-03'],
      ['County Sheriff', null, null, 'Avery West', 'Republican', '2030-01-03'],
      [
        'Register of Wills / Clerk of Orphans Court',
        null,
        null,
        'Blair East',
        'Republican',
        '2028-01-03',
      ],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('555-0101');
  });

  it('discovers and parses Chautauqua County NY Municipal Directory while excluding appointed staff and vacancies', () => {
    const entry = countyLocalDirectories('NY').find(
      (d) => d.directory === 'ny-chautauqua-local-directory',
    );
    expect(entry).toBeDefined();
    if (!entry) return;
    expect(entry.county_geoid).toBe('36013');

    const discovered = discoverEditionUrl(
      '<a href="/sites/default/files/document-files/2026-12/Municipal%20Directory%2012.18.2026.pdf">Directory of Municipal Officials</a>',
      entry.landing_url,
      entry.edition_link,
    );
    expect(discovered?.url).toBe(
      'https://chautauquacountyny.gov/sites/default/files/document-files/2026-12/Municipal%20Directory%2012.18.2026.pdf',
    );

    const mkLine = (y: number, left: string, mid: string, right = ''): PdfLine => [
      { str: left, x: 33, y, width: 140 },
      ...(mid ? [{ str: mid, x: 205, y, width: 200 }] : []),
      ...(right ? [{ str: right, x: 479, y, width: 80 }] : []),
    ];
    const pages = [
      [
        mkLine(564, 'CHAUTAUQUA COUNTY', 'CHAUTAUQUA COUNTY', '716-555-0100'),
        mkLine(490, 'COUNTY EXECUTIVE', 'ALEX SAMPLE JR REP', '716-555-0101'),
        mkLine(418, 'COUNTY ATTORNEY', 'SKIPPED COUNSEL', '716-555-0102'),
        mkLine(345, 'COUNTY DISTRICT ATTORNEY', 'CASEY TESTER REP', '716-555-0103'),
        mkLine(273, 'COUNTY LEGISLATURE CHAIR', 'JORDAN CHAIR REP', '716-555-0104'),
        mkLine(200, 'COUNTY LEGISLATOR –', 'JORDAN CHAIR REP', '716-555-0104'),
        mkLine(186, 'DISTRICT 08', '100 SAMPLE RD', 'chair@example.test'),
        mkLine(39, 'Last Updated 12/18/2026', ''),
      ],
      [
        mkLine(564, 'CITY OF JAMESTOWN', 'CITY OF JAMESTOWN'),
        mkLine(490, 'JAMESTOWN CITY MAYOR', 'MORGAN MAYOR DEM', '716-555-0105'),
        mkLine(418, 'JAMESTOWN CITY CLERK', 'APPOINTED CLERK', '716-555-0106'),
        mkLine(345, 'JAMESTOWN CITY', 'TAYLOR WARD REP', '716-555-0107'),
        mkLine(331, 'COUNCILMEMBER - WARD 2', '200 MUNICIPAL BLDG'),
        mkLine(273, 'TOWN OF CARROLL', 'TOWN OF CARROLL'),
        mkLine(200, 'CARROLL TOWN SUPERVISOR', 'RILEY SUPER REP', '716-555-0108'),
        mkLine(128, 'CARROLL TOWN ASSESSOR', 'SKIPPED ASSESSOR', '716-555-0109'),
        mkLine(39, 'Last Updated 12/18/2026', ''),
      ],
      [
        mkLine(564, 'VILLAGE OF WESTFIELD', 'VILLAGE OF WESTFIELD'),
        mkLine(490, 'WESTFIELD VILLAGE MAYOR', 'AVERY PINE REP', '716-555-0110'),
        mkLine(418, 'WESTFIELD VILLAGE CLERK', 'SKIPPED VCLERK', '716-555-0111'),
        mkLine(345, 'WESTFIELD VILLAGE TRUSTEE', 'BLAIR TRUSTEE DEM', '716-555-0112'),
        mkLine(273, 'WESTFIELD VILLAGE TRUSTEE', 'VACANCY', '716-555-0113'),
        mkLine(39, 'Last Updated 12/18/2026', ''),
      ],
    ];

    const rows = parseNyChautauquaPdfPages(
      pages,
      entry,
      entry.edition_link.direct_url,
      '2027-01-02',
    );
    expect(
      rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.role,
        r.holder?.full,
        r.party,
      ]),
    ).toEqual([
      ['county', 'Chautauqua', 'County Executive', null, null, 'Alex Sample Jr.', 'Republican'],
      ['county', 'Chautauqua', 'District Attorney', null, null, 'Casey Tester', 'Republican'],
      [
        'county',
        'Chautauqua',
        'County Legislator',
        'District 8',
        'Chair',
        'Jordan Chair',
        'Republican',
      ],
      ['city', 'Jamestown', 'Mayor', null, null, 'Morgan Mayor', 'Democratic'],
      ['city', 'Jamestown', 'Councilmember', 'Ward 2', null, 'Taylor Ward', 'Republican'],
      ['town', 'Carroll', 'Supervisor', null, 'Supervisor', 'Riley Super', 'Republican'],
      ['village', 'Westfield', 'Mayor', null, null, 'Avery Pine', 'Republican'],
      ['village', 'Westfield', 'Trustee', null, null, 'Blair Trustee', 'Democratic'],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/555-01|example\.test|SAMPLE RD/u);
  });

  it('parses Bi-State Regional Commission Iowa counties (Scott and Muscatine) and drops expired 12/25-1/27 terms', () => {
    const scott = countyLocalDirectories('IA').find(
      (d) => d.directory === 'ia-scott-bistate-directory',
    );
    const muscatine = countyLocalDirectories('IA').find(
      (d) => d.directory === 'ia-muscatine-bistate-directory',
    );
    expect(scott?.county_geoid).toBe('19163');
    expect(muscatine?.county_geoid).toBe('19139');
    if (!scott || !muscatine) return;

    const toPage = (lines: readonly string[]): PdfLine[] =>
      lines.map((str, idx) => [{ str, x: 36, y: 700 - idx * 14, width: 300 }]);
    const pages = [
      toPage([
        'Counties',
        'Scott County',
        'Board of Supervisors, 4-Year Staggered Term (elected at-large)',
        'Alex Continuing (R) – Bettendorf........ 1/29........alex@example.test',
        'Casey Expired (R) – Donahue............. 1/27 (Chair)........casey@example.test',
        'Elected County Officials, 4-Year Terms',
        'Auditor ............ Jordan Auditor (R) ....... 1/29 ....... 563-555-0101',
        'Attorney ........... Morgan Expired (R) ....... 1/27 ....... 563-555-0102',
        'Non-Elected County Officials',
        'Administrator ...... Skipped Admin ............ 563-555-0103',
      ]),
      toPage([
        'Counties',
        'Muscatine County',
        'Board of Supervisors, 4-Year Staggered Terms',
        'District 1:........ Skipped Expired (R) ...... 1/27 ...... exp@example.test',
        'District 3:........ Taylor Active (R) ........ 1/29 ...... act@example.test',
        'Elected County Officials, 4-Year Terms',
        'Sheriff ............ Riley Sheriff (R) ........ 1/29 ...... 563-555-0104',
      ]),
      toPage([
        'Municipalities',
        'Bettendorf',
        'Scott County, Iowa',
        'Mayor, 4-Year Term',
        'Avery “Av” Mayor ......... 12/27 ........ 563-555-0105',
        'City Council, 4-Year Staggered Terms by Ward',
        'Ward Name Term Ending Phone E-Mail',
        '1 ............ Blair Active ............ 12/27 ...... 563-555-0106',
        '2 ............ Dana Expired ............ 12/25 ...... 563-555-0107',
        'At-Large ..... Ellis Active ............ 12/27 ...... 563-555-0108',
        'City Departments',
        'Police Chief ... Skipped Chief ... 563-555-0109',
      ]),
      toPage([
        'Municipalities',
        'Blue Grass',
        'Scott & Muscatine Counties, Iowa',
        'Mayor, 2-Year Term',
        'Finley CrossCounty ......... 1/28 ........ mayor@example.test',
        'City Council, 4-Year Terms',
        'Name Term Ending',
        'Harper ProTem ......... 1/28 (Mayor Pro-Tem) ...... 563-555-0110',
      ]),
      toPage([
        'Municipalities',
        'Durant',
        'Muscatine, Scott, and Cedar Counties, Iowa',
        'Mayor, 2-Year Term',
        'Skipped CedarPrimary ......... 1/28',
      ]),
      toPage([
        'Municipalities',
        'Atalissa',
        'Muscatine County, Iowa',
        'Mayor, 2-Year Term',
        'Quinn Atalissa ......... 1/28 ...... quinn@example.test',
        'City Council, 4-Year Staggered Terms',
        'Name Term Ending E-Mail',
        'Skyler Council ......... 1/30 ...... skyler@example.test',
      ]),
    ];

    const scottRows = parseIaBiStatePages(
      pages,
      scott,
      scott.edition_link.direct_url,
      '2027-01-02',
    );
    expect(
      scottRows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.role,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['county', 'Scott', 'County Supervisor', null, null, 'Alex Continuing', '2029-01-02'],
      ['county', 'Scott', 'County Auditor', null, null, 'Jordan Auditor', '2029-01-02'],
      ['city', 'Bettendorf', 'Mayor', null, null, 'Avery Mayor', '2027-12-31'],
      ['city', 'Bettendorf', 'Councilmember', 'Ward 1', null, 'Blair Active', '2027-12-31'],
      ['city', 'Bettendorf', 'Councilmember', 'At-Large', null, 'Ellis Active', '2027-12-31'],
      ['city', 'Blue Grass', 'Mayor', null, null, 'Finley CrossCounty', '2028-01-02'],
      ['city', 'Blue Grass', 'Councilmember', null, 'Mayor Pro Tem', 'Harper ProTem', '2028-01-02'],
    ]);

    const muscRows = parseIaBiStatePages(
      pages,
      muscatine,
      muscatine.edition_link.direct_url,
      '2027-01-02',
    );
    expect(
      muscRows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['county', 'Muscatine', 'County Supervisor', 'District 3', 'Taylor Active', '2029-01-02'],
      ['county', 'Muscatine', 'County Sheriff', null, 'Riley Sheriff', '2029-01-02'],
      ['city', 'Atalissa', 'Mayor', null, 'Quinn Atalissa', '2028-01-02'],
      ['city', 'Atalissa', 'Councilmember', null, 'Skyler Council', '2030-01-02'],
    ]);
    expect([...scottRows, ...muscRows].every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Outagamie County WI directory across county, towns, villages, cities, and K-12 schools while skipping expired terms and technical colleges', () => {
    const entry = countyLocalDirectories('WI').find(
      (d) => d.directory === 'wi-outagamie-local-directory',
    );
    expect(entry).toBeDefined();
    if (!entry) return;
    expect(entry.county_geoid).toBe('55087');

    const toPage = (lines: readonly string[]): PdfLine[] =>
      lines.map((str, idx) => [{ str, x: 30, y: 560 - idx * 12, width: 300 }]);
    const pages = [
      toPage(['OUTAGAMIE COUNTY WISCONSIN', 'Last Revised: 12/9/2026']),
      toPage([
        'OUTAGAMIE COUNTY OFFICERS',
        'ALEX EXPIRED (R) – Sheriff ...... E-mail: sheriff@example.test',
        'Term Elected: January 2023 ......... Term of Office: 4-Years',
        'JORDAN ACTIVE (R) – County Clerk ..... E-mail: clerk@example.test',
        'Term Elected: January 2025 ......... Term of Office: 4-Years',
        'OUTAGAMIE COUNTY BOARD OF SUPERVISORS',
        'CASEY CHAIR ........ Chairperson',
        '1. CASEY CHAIR ...................... (920) 555-0101',
        '2. MORGAN MEMBER .................... (920) 555-0102',
        'STANDING COMMITTEES',
      ]),
      toPage([
        'TOWN, VILLAGE AND CITY OFFICIALS',
        'TOWN OF BLACK CREEK',
        'CHAIRPERSON',
        'Taylor Townchair – N100 Sample Rd • Black Creek ...... (920) 555-0103',
        '........ Term Expires April 2027 | E-mail: chair@example.test',
        'SUPERVISORS',
        '#1 – Riley Sup – W200 Example Rd • Black Creek ...... (920) 555-0104',
        '........ Term Expires April 2027',
        'CLERK',
        'Appointed Clerk – N100 Sample Rd • Black Creek ...... (920) 555-0105',
        'CITY OF APPLETON',
        'ALDERPERSONS-DISTRICT',
        '1. Avery Alder – 100 North Example St • Appleton ..... (920) 555-0106',
        '........ Term Expires April 2028 | E-mail: d1@example.test',
      ]),
      toPage([
        'SCHOOL OFFICIALS',
        'WRIGHTSTOWN COMMUNITY SCHOOL',
        'DISTRICT',
        'PRESIDENT',
        'Blair Schoolpres – 200 Sample St • Wrightstown ..... (920) 555-0107',
        '........ Term Expires April 2028',
        'SUPERINTENDENT',
        'Skipped Supt – 200 Sample St • Wrightstown ......... (920) 555-0108',
        'FOX VALLEY TECHNICAL COLLEGE',
        'BOARD CHAIRPERSON',
        'Skipped Tech – P.O. Box 100 • Appleton ............. (920) 555-0109',
        '........ Term Expires June 2028',
      ]),
    ];

    const parsed = parseWiOutagamieBookPages(
      pages,
      entry,
      entry.edition_link.direct_url,
      '2027-01-02',
    );
    expect(
      parsed.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.role,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['county', 'Outagamie', 'County Clerk', null, null, 'Jordan Active', '2029-01-04'],
      [
        'county',
        'Outagamie',
        'County Supervisor',
        'District 1',
        'Chairperson',
        'Casey Chair',
        '2028-04-18',
      ],
      [
        'county',
        'Outagamie',
        'County Supervisor',
        'District 2',
        null,
        'Morgan Member',
        '2028-04-18',
      ],
      [
        'town',
        'Black Creek',
        'Town Chairperson',
        null,
        'Chairperson',
        'Taylor Townchair',
        '2027-04-20',
      ],
      ['town', 'Black Creek', 'Town Supervisor', 'Seat 1', null, 'Riley Sup', '2027-04-20'],
      ['city', 'Appleton', 'Alderperson', 'District 1', null, 'Avery Alder', '2028-04-20'],
      [
        'school_district',
        'Wrightstown Community School District',
        'Board Member',
        null,
        'President',
        'Blair Schoolpres',
        '2028-04-26',
      ],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Livingston County NY 2026 Elected Officials Booklet and drops expired 12/31/2026 rows', () => {
    const entry = countyLocalDirectories('NY').find(
      (d) => d.directory === 'ny-livingston-local-directory',
    );
    expect(entry).toBeDefined();
    if (!entry) return;
    expect(entry.county_geoid).toBe('36051');

    const mkLine = (y: number, left: string, mid: string, right: string): PdfLine => [
      ...(left ? [{ str: left, x: 72, y, width: 90 }] : []),
      ...(mid ? [{ str: mid, x: 180, y, width: 140 }] : []),
      ...(right ? [{ str: right, x: 360, y, width: 120 }] : []),
    ];
    const pages = [
      [[{ str: 'updated 3/25/26', x: 446, y: 59, width: 80 }]],
      [
        [{ str: 'Livingston County Elected Officials', x: 83, y: 732, width: 200 }],
        mkLine(660, 'County Clerk', 'Alex Active (R)', 'Term expires: 12/31/2029'),
        mkLine(620, 'County Coroner', 'Casey Expired (R)', 'Term expires: 12/31/2026'),
      ],
      [
        [{ str: 'Town of Caledonia', x: 83, y: 732, width: 150 }],
        mkLine(660, 'Supervisor', 'Jordan Expired (R)', 'Term expires: 12/31/2026'),
        mkLine(620, 'Council Members', 'Morgan First (D)', 'Term expires: 12/31/2027'),
        mkLine(580, '', 'Taylor Second (R)', 'Term expires: 12/31/2028'),
      ],
      [
        [{ str: 'Village of Avon', x: 83, y: 732, width: 150 }],
        mkLine(660, 'Mayor', 'Riley Mayor (B)', 'Term expires: 04/03/2028'),
        mkLine(620, 'Trustees', 'Avery Trustee (R)', 'Term expires: 04/01/2030'),
      ],
    ];

    const rows = parseNyLivingstonPdfPages(
      pages,
      entry,
      entry.edition_link.direct_url,
      '2027-01-02',
    );
    expect(
      rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.party,
        r.termEnd,
      ]),
    ).toEqual([
      ['county', 'Livingston', 'County Clerk', 'Alex Active', 'Republican', '2029-12-31'],
      ['town', 'Caledonia', 'Councilmember', 'Morgan First', 'Democratic', '2027-12-31'],
      ['town', 'Caledonia', 'Councilmember', 'Taylor Second', 'Republican', '2028-12-31'],
      ['village', 'Avon', 'Mayor', 'Riley Mayor', null, '2028-04-03'],
      ['village', 'Avon', 'Trustee', 'Avery Trustee', 'Republican', '2030-04-01'],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Ottawa County MI 2025-2026 directory with ligature normalization while skipping cities, villages, and judges', () => {
    expect(normalizeOttawaMiLigatures('JusƟn ScoƩ KieŌ')).toBe('Justin Scott Kieft');

    const entry = countyLocalDirectories('MI').find(
      (d) => d.directory === 'mi-ottawa-local-directory',
    );
    expect(entry).toBeDefined();
    if (!entry) return;
    expect(entry.county_geoid).toBe('26139');

    const pages = [
      [
        [{ str: 'DISTRICT 1 - ALEX SAMPLE', x: 156, y: 650, width: 160 }],
        [{ str: 'OTTAWA COUNTY BOARD OF COMMISSIONERS', x: 156, y: 132, width: 220 }],
      ],
      [
        [{ str: 'CLERK | REGISTER OF DEEDS', x: 156, y: 650, width: 160 }],
        [{ str: 'JusƟn Sample', x: 156, y: 630, width: 120 }],
        [{ str: 'COUNTYWIDE ELECTED OFFICIALS', x: 156, y: 132, width: 200 }],
      ],
      [
        [{ str: 'HOLLAND CITY', x: 275, y: 667, width: 100 }],
        [{ str: 'CITIES', x: 137, y: 461, width: 40 }],
        [{ str: 'Mayor: Skipped CityMayor', x: 156, y: 645, width: 150 }],
      ],
      [
        [{ str: 'SPRING LAKE VILLAGE', x: 250, y: 667, width: 140 }],
        [{ str: 'President: Skipped VillagePres', x: 156, y: 645, width: 150 }],
        [{ str: 'ALLENDALE CHARTER TOWNSHIP', x: 220, y: 550, width: 180 }],
        [
          { str: 'Supervisor: ScoƩ Super', x: 156, y: 530, width: 140 },
          { str: 'Township Hall', x: 325, y: 530, width: 80 },
        ],
        [
          { str: 'Clerk: Casey Clerk', x: 156, y: 514, width: 140 },
          { str: '100 Sample Rd', x: 325, y: 514, width: 100 },
        ],
        [{ str: 'Treasurer: Jordan KieŌ III', x: 156, y: 498, width: 150 }],
        [{ str: 'Assessor: Skipped Assessor', x: 156, y: 482, width: 150 }],
        [{ str: 'Trustees: MaƩ Trustee', x: 156, y: 450, width: 150 }],
        [{ str: 'Morgan Second', x: 156, y: 434, width: 120 }],
      ],
    ];

    const parsed = parseMiOttawaBookPages(
      pages,
      entry,
      entry.edition_link.direct_url,
      '2027-01-02',
    );
    expect(
      parsed.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['county', 'Ottawa', 'County Commissioner', 'District 1', 'Alex Sample', '2028-12-31'],
      ['county', 'Ottawa', 'County Clerk / Register of Deeds', null, 'Justin Sample', '2028-12-31'],
      ['township', 'Allendale', 'Township Supervisor', null, 'Scott Super', '2028-11-20'],
      ['township', 'Allendale', 'Township Clerk', null, 'Casey Clerk', '2028-11-20'],
      ['township', 'Allendale', 'Township Treasurer', null, 'Jordan Kieft III', '2028-11-20'],
      ['township', 'Allendale', 'Township Trustee', null, 'Matt Trustee', '2028-11-20'],
      ['township', 'Allendale', 'Township Trustee', null, 'Morgan Second', '2028-11-20'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Medina County OH 2026 Directory across cities, villages, townships, and school boards while excluding ESC, Career Center, and appointed village fiscal officers', () => {
    const entry = countyLocalDirectories('OH').find(
      (d) => d.directory === 'oh-medina-local-directory',
    );
    expect(entry).toBeDefined();
    if (!entry) return;
    expect(entry.county_geoid).toBe('39103');

    const toPage = (lines: readonly string[]): PdfLine[] =>
      lines.map((str, idx) => [{ str, x: 54, y: 740 - idx * 14, width: 450 }]);
    const pages = [
      toPage([
        'CITY OF WADSWORTH',
        'MAYOR:',
        'Alex Mayor \uFFFD\uFFFD\uFFFD\uFFFD mayor@example.test \uFFFD\uFFFD\uFFFD\uFFFD 330-555-0101',
        'COUNCIL MEMBERS:',
        'Casey Pres, President \uFFFD\uFFFD\uFFFD\uFFFD pres@example.test \uFFFD\uFFFD\uFFFD\uFFFD 330-555-0102',
        'Jordan Ward (Ward 2) \uFFFD\uFFFD\uFFFD\uFFFD ward2@example.test \uFFFD\uFFFD\uFFFD\uFFFD 330-555-0103',
        'Skipped Clerk, Clerk \uFFFD\uFFFD\uFFFD\uFFFD clerk@example.test \uFFFD\uFFFD\uFFFD\uFFFD 330-555-0104',
        'POLICE CHIEF:',
        'Skipped Chief \uFFFD\uFFFD\uFFFD\uFFFD 330-555-0105',
      ]),
      toPage([
        'VILLAGE OF SPENCER',
        'MAYOR:',
        'Morgan Birch \uFFFD\uFFFD\uFFFD\uFFFD 330-555-0106',
        'FISCAL OFFICER:',
        'Skipped VillageFiscal \uFFFD\uFFFD\uFFFD\uFFFD 330-555-0107',
        'COUNCIL MEMBERS:',
        'Taylor Member \uFFFD\uFFFD\uFFFD\uFFFD 330-555-0108',
      ]),
      toPage([
        'YORK TOWNSHIP',
        'TRUSTEES:',
        'Riley Chair, Chairman .......... riley@example.test .......... 330-555-0109',
        'Avery Second .......... avery@example.test .......... 330-555-0110',
        'Blair Third .......... blair@example.test .......... 330-555-0111',
        'Extra Fourth .......... extra@example.test .......... 330-555-0112',
        'FISCAL OFFICER:',
        'Dana (Dee) Fiscal .......... dana@example.test .......... 330-555-0113',
      ]),
      toPage([
        'BLACK RIVER LOCAL SCHOOL DISTRICT',
        'SCHOOL BOARD MEMBERS',
        'Term Expires',
        'Dec. 31',
        'Ellis Board \uFFFD\uFFFD\uFFFD\uFFFD ellis@example.test \uFFFD\uFFFD\uFFFD\uFFFD 2029',
        'TREASURER:',
        'Skipped Treasurer \uFFFD\uFFFD\uFFFD\uFFFD 330-555-0114',
      ]),
      toPage([
        'MEDINA COUNTY CAREER CENTER BOARD OF EDUCATION',
        'SCHOOL BOARD MEMBERS',
        'Skipped Career \uFFFD\uFFFD\uFFFD\uFFFD career@example.test \uFFFD\uFFFD\uFFFD\uFFFD 2028',
      ]),
    ];

    const rows = parseMedinaCountyPdfPages(
      pages,
      entry.edition_link.direct_url,
      '2027-01-02',
      entry.directory,
      entry.edition_date,
    );
    expect(
      rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.role,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['city', 'Wadsworth', 'Mayor', null, null, 'Alex Mayor', null],
      ['city', 'Wadsworth', 'Council Member', null, 'President', 'Casey Pres', null],
      ['city', 'Wadsworth', 'Council Member', 'Ward 2', null, 'Jordan Ward', null],
      ['village', 'Spencer', 'Mayor', null, null, 'Morgan Birch', null],
      ['village', 'Spencer', 'Council Member', null, null, 'Taylor Member', null],
      ['township', 'York', 'Trustee', null, 'Chairman', 'Riley Chair', null],
      ['township', 'York', 'Trustee', null, null, 'Avery Second', null],
      ['township', 'York', 'Trustee', null, null, 'Blair Third', null],
      ['township', 'York', 'Fiscal Officer', null, null, 'Dana Fiscal', null],
      [
        'school_district',
        'Black River Local School District',
        'Board Member',
        null,
        null,
        'Ellis Board',
        '2029-12-31',
      ],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/555-01|example\.test/u);
  });
});
