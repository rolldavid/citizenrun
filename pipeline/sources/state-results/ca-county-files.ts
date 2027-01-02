// California 58-county 2026 primary (June 2, 2026) and general runoff (November 3, 2026)
// certified election file reader (`ca-county-files`):
// - Covers all 55 California counties with a June 2, 2026 primary file (17 direct county-hosted
//   files + 53 archive-backed counties in `openelections/openelections-sources-ca`, keeping the
//   county as publisher) and all 58 counties for the November 3, 2026 runoff.
// - Cleanly skips the 3 counties with no June 2, 2026 file yet (Del Norte, Lassen, Plumas) without
//   failing the run, while still reading their November 3, 2026 runoff files.
// - Enforces Cal. Elec. Code § 8140 (>50% majority wins outright in June; <=50% waits for November;
//   terms start January 4, 2027 at noon except Los Angeles County on December 7, 2026).
// - Enforces San Diego County Charter § 401.3 (June never elects a county officer even after a
//   >50% majority; top two always advance to November).
// - Enforces the Unofficial/Preliminary guard (rejects Orange & Sierra "Unofficial Results" and
//   any other unofficial/preliminary/incomplete/draft report, accepting only certified/official
//   Statement of Vote / Canvass editions).
// - Strips personal contact details (zero PII) and preserves the bare Treasurer guard and 7-rule
//   multi-post title expansion via `ca-county.ts`.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { XlsxFormatError } from '../../lib/xlsx.ts';
import { readSheetsSync } from '../../lib/xlsx-sync.ts';
import {
  extractCanvassPdfLines,
  parseCountyCanvassLines,
  parseVoteFor,
  stripVoteForClause,
} from './county-canvass-pdf.ts';
import {
  ContestAccumulator,
  cleanCell,
  decodeText,
  fetchPage,
  isCanvassCertificateSentence,
  isCanvassTitleNoiseLine,
  parseJsonPayload,
  parseSeatCountFromTitle,
  prepareXmlPayload,
  sortTallies,
  withZip,
} from './read.ts';
import { downloadExport, listStoredExports, verifiedAtOf } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';
import { isPageFurnitureName } from './winner-guard.ts';

export const SOURCE_IDS = ['ca-county-files'] as const;
export const CA_COUNTY_FILES_SOURCE_ID: ResultsSourceId = 'ca-county-files';

export const CA_JUNE_2026_DATE = '2026-06-02';
export const CA_NOVEMBER_2026_DATE = '2026-11-03';
/** Standard California county officer term start (first Monday after January 1 at noon). */
export const CA_COUNTY_DEFAULT_TERM_START = '2027-01-04';
/** Los Angeles County Charter term start (first Monday in December). */
export const CA_LA_COUNTY_TERM_START = '2026-12-07';

export const CA_ARCHIVE_OWNER = 'openelections';
export const CA_ARCHIVE_REPO = 'openelections-sources-ca';
export const CA_ARCHIVE_PRIMARY_DIR = '2026/primary';
export const CA_ARCHIVE_GENERAL_DIR = '2026/general';

const GITHUB_API = 'https://api.github.com';
const GITHUB_RAW = 'https://raw.githubusercontent.com';
const COMMIT_SHA_RE = /^[0-9a-f]{40}$/u;

export type CaCountyFileFormat = 'pdf' | 'xlsx' | 'csv' | 'xml' | 'html' | 'txt' | 'zip';

export type CaCountyArchiveFormat = 'pdf' | 'xlsx' | 'csv' | 'xml' | 'folder';

export type CaCountyElectionFileSpec = {
  readonly countySiteUrl?: string | undefined;
  readonly countySiteFormat?: CaCountyFileFormat | undefined;
  /** True when the county's direct URL is known to stamp "Unofficial Results" (Orange & Sierra trap). */
  readonly countySiteUnofficialTrap?: boolean | undefined;
  /** File or folder name inside `openelections-sources-ca/2026/{primary,general}`. */
  readonly archiveEntry?: string | undefined;
  readonly archiveFormat?: CaCountyArchiveFormat | undefined;
};

export type CaCountyExistingCoverage =
  'enhanced-voting' | 'civera-archives' | 'ca-county-results' | 'none';

export type CaCounty2026Source = {
  readonly fips: string;
  readonly county: string;
  readonly censusKey: string | null;
  /** Always the county authority, even when the copy is fetched from the public archive. */
  readonly publisher: string;
  readonly termStart: string;
  /** False only for San Diego County (Charter § 401.3 sends top two to November). */
  readonly juneElects: boolean;
  readonly existingCoverage: CaCountyExistingCoverage;
  readonly june: CaCountyElectionFileSpec | null;
  readonly missingJuneReason?: 'no_june_2026_file_published' | undefined;
  readonly november: CaCountyElectionFileSpec;
};

function countyPublisher(county: string): string {
  return `${county} Registrar of Voters / County Clerk-Elections`;
}

function makeCountyEntry(input: {
  readonly fips: string;
  readonly county: string;
  readonly censusKey: string | null;
  readonly termStart?: string | undefined;
  readonly juneElects?: boolean | undefined;
  readonly existingCoverage?: CaCountyExistingCoverage | undefined;
  readonly june: CaCountyElectionFileSpec | null;
  readonly november: CaCountyElectionFileSpec;
}): CaCounty2026Source {
  return Object.freeze({
    fips: input.fips,
    county: input.county,
    censusKey: input.censusKey,
    publisher: countyPublisher(input.county),
    termStart: input.termStart ?? CA_COUNTY_DEFAULT_TERM_START,
    juneElects: input.juneElects ?? true,
    existingCoverage: input.existingCoverage ?? 'none',
    june: input.june === null ? null : Object.freeze(input.june),
    ...(input.june === null ? { missingJuneReason: 'no_june_2026_file_published' as const } : {}),
    november: Object.freeze(input.november),
  });
}

function defaultArchiveFolder(county: string): string {
  return `2026 ${county}, CA precinct-level results`;
}

/**
 * Registry of all 58 California counties for the June 2, 2026 primary and November 3, 2026
 * general runoff:
 * - 17 counties with direct county-hosted June 2, 2026 URLs
 * - 53 counties with June 2, 2026 copies in `openelections-sources-ca/2026/primary`
 * - 55 of 58 counties total with a June 2, 2026 file (Del Norte, Lassen, Plumas have none yet)
 * - All 58 counties with a November 3, 2026 runoff file
 * - San Diego County marked `juneElects: false` under County Charter § 401.3
 * - Orange and Sierra county-site June links marked `countySiteUnofficialTrap: true`
 * - Los Angeles County term start `2026-12-07`; all other 57 counties `2027-01-04`
 */
export const CA_COUNTY_2026_SOURCES: readonly CaCounty2026Source[] = Object.freeze([
  makeCountyEntry({
    fips: '06001',
    county: 'Alameda County',
    censusKey: 'census:123083',
    existingCoverage: 'ca-county-results',
    june: {
      countySiteUrl:
        'https://acvote.alamedacountyca.gov/acvote-assets/02_election_information/PDFs/20260602/Results/DistrictCanvassJun02.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Alameda County'),
      archiveFormat: 'folder',
    },
    november: {
      countySiteUrl:
        'https://acvote.alamedacountyca.gov/acvote-assets/02_election_information/PDFs/20261103/Results/District%20Canvass%20-%20November%203,%202026%20General%20Election.xlsx',
      countySiteFormat: 'xlsx',
      archiveEntry: defaultArchiveFolder('Alameda County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06003',
    county: 'Alpine County',
    censusKey: 'census:161095',
    june: {
      countySiteUrl:
        'https://www.alpinecountyca.gov/DocumentCenter/View/9522/Official-Results-Election-Summary-06-10-2026',
      countySiteFormat: 'pdf',
    },
    november: {
      countySiteUrl: 'https://www.alpinecountyca.gov/DocumentCenter/View/10338',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Alpine County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06005',
    county: 'Amador County',
    censusKey: 'census:203964',
    june: {
      archiveEntry: '2026 Amador County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Amador County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06007',
    county: 'Butte County',
    censusKey: 'census:161096',
    june: {
      countySiteUrl:
        'https://www.buttevotes.ca.gov/DocumentCenter/View/4093/Certified_Canvass_Online_Version',
      countySiteFormat: 'pdf',
      archiveEntry: '2026 Butte County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      countySiteUrl:
        'https://www.buttevotes.ca.gov/DocumentCenter/View/4575/Statement-of-Vote-November-3-2026',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Butte County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06009',
    county: 'Calaveras County',
    censusKey: 'census:123084',
    june: {
      archiveEntry: '2026 Calaveras County Official Precinct Results-7-2-2026 12-47-50 PM.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      countySiteUrl:
        'https://www.calaverascounty.gov/Portals/Elections/Documents/Election%20Results/Official%20Results/Official%20Results-12-2-2026%2012-40-46%20PM.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Calaveras County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06011',
    county: 'Colusa County',
    censusKey: 'census:100617',
    june: {
      countySiteUrl:
        'https://www.countyofcolusaca.gov/DocumentCenter/View/19787/Official-Election-Results',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Colusa County'),
      archiveFormat: 'folder',
    },
    november: {
      countySiteUrl:
        'https://www.countyofcolusaca.gov/DocumentCenter/View/20751/ElectionSummaryReportRPT-final-results-112526',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Colusa County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06013',
    county: 'Contra Costa County',
    censusKey: 'census:161097',
    existingCoverage: 'civera-archives',
    june: {
      countySiteUrl:
        'https://www.contracostavote.gov/wp-content/uploads/20260602_ContraCostaSOV_ByDistrict.xlsx',
      countySiteFormat: 'xlsx',
      archiveEntry: '2026 Contra Costa County, CA precinct-level results.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      countySiteUrl:
        'https://www.contracostavote.gov/wp-content/uploads/StatementOfVotesCastRPT_20261103_DISTRICT.xlsx',
      countySiteFormat: 'xlsx',
      archiveEntry: defaultArchiveFolder('Contra Costa County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06015',
    county: 'Del Norte County',
    censusKey: 'census:193099',
    june: null,
    november: {
      archiveEntry: defaultArchiveFolder('Del Norte County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06017',
    county: 'El Dorado County',
    censusKey: 'census:183752',
    june: {
      archiveEntry: '2026 El Dorado County statementofvotescastrpt-prec.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      archiveEntry: defaultArchiveFolder('El Dorado County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06019',
    county: 'Fresno County',
    censusKey: 'census:161098',
    june: {
      // Fresno County site refuses direct automated fetches; use archive copy (county as publisher).
      archiveEntry: defaultArchiveFolder('Fresno County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Fresno County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06021',
    county: 'Glenn County',
    censusKey: 'census:183753',
    june: {
      archiveEntry: '2026 Glenn County StatementOfVotesCastRPT.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Glenn County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06023',
    county: 'Humboldt County',
    censusKey: 'census:161099',
    existingCoverage: 'civera-archives',
    june: {
      archiveEntry: '2026 Humboldt County, CA precinct-level results.csv',
      archiveFormat: 'csv',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Humboldt County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06025',
    county: 'Imperial County',
    censusKey: 'census:161100',
    june: {
      archiveEntry: '2026 Imperial County, CA precinct-level results.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      countySiteUrl:
        'https://elections.imperialcounty.org/wp-content/uploads/2026/11/2026.11.30.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Imperial County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06027',
    county: 'Inyo County',
    censusKey: 'census:100622',
    june: {
      archiveEntry: defaultArchiveFolder('Inyo County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Inyo County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06029',
    county: 'Kern County',
    censusKey: 'census:189634',
    june: {
      archiveEntry: '2026 Kern County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Kern County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06031',
    county: 'Kings County',
    censusKey: 'census:161101',
    june: {
      archiveEntry: defaultArchiveFolder('Kings County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Kings County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06033',
    county: 'Lake County',
    censusKey: 'census:161102',
    june: {
      archiveEntry: '2026 Lake County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Lake County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06035',
    county: 'Lassen County',
    censusKey: 'census:161103',
    june: null,
    november: {
      archiveEntry: defaultArchiveFolder('Lassen County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06037',
    county: 'Los Angeles County',
    censusKey: 'census:123085',
    termStart: CA_LA_COUNTY_TERM_START,
    june: {
      countySiteUrl: 'https://results.lavote.gov/text-results/4338',
      countySiteFormat: 'html',
      archiveEntry: defaultArchiveFolder('Los Angeles County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Los Angeles County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06039',
    county: 'Madera County',
    censusKey: 'census:207575',
    june: {
      countySiteUrl:
        'https://votemadera.com/wp-content/uploads/2026/06/Official-Election-Summary-June-2-2026.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Madera County'),
      archiveFormat: 'folder',
    },
    november: {
      countySiteUrl:
        'https://votemadera.com/wp-content/uploads/2026/11/OFFICIAL-FINAL-RESULTS-ElectionSummaryReportRPT-11252026.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Madera County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06041',
    county: 'Marin County',
    censusKey: 'census:100630',
    existingCoverage: 'civera-archives',
    june: {
      archiveEntry: '2026 Marin County, CA precinct-level results.xml',
      archiveFormat: 'xml',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Marin County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06043',
    county: 'Mariposa County',
    censusKey: 'census:203965',
    june: {
      countySiteUrl:
        'https://www.mariposacounty.gov/DocumentCenter/View/102427/Final-Results-Report-PDF',
      countySiteFormat: 'pdf',
      archiveEntry: '2026 Mariposa County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      countySiteUrl:
        'https://www.mariposacounty.gov/DocumentCenter/View/103238/November-3-2026-Final-Results-Report',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Mariposa County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06045',
    county: 'Mendocino County',
    censusKey: 'census:161104',
    june: {
      // Mendocino County site refuses direct automated fetches; use archive copy (county as publisher).
      archiveEntry: '2026 Mendocino County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Mendocino County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06047',
    county: 'Merced County',
    censusKey: 'census:161105',
    june: {
      archiveEntry: '2026 Merced County, CA precinct-level results.xml',
      archiveFormat: 'xml',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Merced County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06049',
    county: 'Modoc County',
    censusKey: 'census:161106',
    june: {
      countySiteUrl:
        'https://www.countyofmodoc.gov/DocumentCenter/View/1577/Official-Final-Results---Election-Summary-Report-PDF',
      countySiteFormat: 'pdf',
      archiveEntry: '2026 Modoc County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      countySiteUrl:
        'https://www.countyofmodoc.gov/DocumentCenter/View/1826/Official-Final-Results---Election-Summary-Report-PDF',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Modoc County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06051',
    county: 'Mono County',
    censusKey: 'census:123086',
    june: {
      countySiteUrl: 'https://www.monocounty.ca.gov/DocumentCenter/View/3503',
      countySiteFormat: 'pdf',
      archiveEntry: 'Mono CA StatementOfVotesCastRPT by Precinct - 10.21.26.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      countySiteUrl:
        'https://www.monocounty.ca.gov/DocumentCenter/View/3909/November-3-2026-General-Certified-Official-Canvass-Resultspdf',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Mono County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06053',
    county: 'Monterey County',
    censusKey: 'census:100633',
    june: {
      archiveEntry: '2026 Monterey County, CA precinct-level results.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Monterey County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06055',
    county: 'Napa County',
    censusKey: 'census:161107',
    june: {
      archiveEntry: '2026 Napa County, CA precinct-level results.csv',
      archiveFormat: 'csv',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Napa County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06057',
    county: 'Nevada County',
    censusKey: 'census:193100',
    june: {
      archiveEntry:
        '2026 Nevada County District Results-7-23-2026 11-16-29 AM_14b4c716-358e-43ef-8edb-3c990d6f4f1e.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Nevada County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06059',
    county: 'Orange County',
    censusKey: 'census:207576',
    june: {
      // Every page of Run_22/cumulative.pdf prints "Unofficial Results" despite the link title.
      countySiteUrl: 'https://ocvote.gov/fileadmin/live/pri2026/Run_22/cumulative.pdf',
      countySiteFormat: 'pdf',
      countySiteUnofficialTrap: true,
      archiveEntry: defaultArchiveFolder('Orange County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Orange County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06061',
    county: 'Placer County',
    censusKey: 'census:123087',
    june: {
      // Placer County site refuses direct automated fetches; use archive copy (county as publisher).
      archiveEntry: '2026 Placer County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Placer County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06063',
    county: 'Plumas County',
    censusKey: 'census:183754',
    june: null,
    november: {
      archiveEntry: defaultArchiveFolder('Plumas County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06065',
    county: 'Riverside County',
    censusKey: 'census:161108',
    june: {
      archiveEntry: '2026 Riverside County COUNTY SOV PRIVACY__20260626171607643.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Riverside County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06067',
    county: 'Sacramento County',
    censusKey: 'census:161109',
    existingCoverage: 'enhanced-voting',
    june: {
      archiveEntry: '2026 Sacramento County, CA precinct-level results.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Sacramento County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06069',
    county: 'San Benito County',
    censusKey: 'census:183755',
    june: {
      archiveEntry: '2026 San Benito County, CA precinct-level results.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      archiveEntry: defaultArchiveFolder('San Benito County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06071',
    county: 'San Bernardino County',
    censusKey: 'census:161110',
    june: {
      archiveEntry: defaultArchiveFolder('San Bernardino County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('San Bernardino County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06073',
    county: 'San Diego County',
    censusKey: 'census:161111',
    juneElects: false,
    existingCoverage: 'ca-county-results',
    june: {
      // County Charter § 401.3: top two always advance to November; June never elects.
      archiveEntry: defaultArchiveFolder('San Diego County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('San Diego County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06075',
    county: 'San Francisco County',
    censusKey: null,
    june: {
      archiveEntry: defaultArchiveFolder('San Francisco County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('San Francisco County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06077',
    county: 'San Joaquin County',
    censusKey: 'census:161112',
    existingCoverage: 'civera-archives',
    june: {
      archiveEntry: '2026 San Joaquin County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('San Joaquin County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06079',
    county: 'San Luis Obispo County',
    censusKey: 'census:161113',
    june: {
      archiveEntry: defaultArchiveFolder('San Luis Obispo County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('San Luis Obispo County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06081',
    county: 'San Mateo County',
    censusKey: 'census:123088',
    june: {
      archiveEntry: '2026 San Mateo County 51_ElectionResults_FINAL.csv',
      archiveFormat: 'csv',
    },
    november: {
      archiveEntry: defaultArchiveFolder('San Mateo County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06083',
    county: 'Santa Barbara County',
    censusKey: 'census:161114',
    june: {
      archiveEntry: defaultArchiveFolder('Santa Barbara County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Santa Barbara County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06085',
    county: 'Santa Clara County',
    censusKey: 'census:183756',
    june: {
      archiveEntry: '2026 Santa Clara County, CA precinct-level results.xml',
      archiveFormat: 'xml',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Santa Clara County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06087',
    county: 'Santa Cruz County',
    censusKey: 'census:194942',
    june: {
      countySiteUrl:
        'https://votescount.santacruzcountyca.gov/Portals/16/jun26/Official%20Results.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: '2026 Santa Cruz County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Santa Cruz County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06089',
    county: 'Shasta County',
    censusKey: 'census:161115',
    june: {
      archiveEntry: '2026 Shasta County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      countySiteUrl:
        'https://assets01.aws.connect.clarityelections.com/Assets/Connect/RootPublish/shasta-ca.connect.clarityelections.com/Election%20Results%202000-Present/2026/SOV-November%203%202026%20General%20Election.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Shasta County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06091',
    county: 'Sierra County',
    censusKey: 'census:161116',
    june: {
      // Every page of the county site June cumulative report prints "Unofficial Results".
      countySiteUrl:
        'https://www.sierracounty.ca.gov/DocumentCenter/View/12017/Cumulative-Results-6-24-2026-02-01-25-PM',
      countySiteFormat: 'pdf',
      countySiteUnofficialTrap: true,
      archiveEntry: '2026 Sierra County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      countySiteUrl:
        'https://www.sierracounty.ca.gov/DocumentCenter/View/12399/November-3-2026-General-Election',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Sierra County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06093',
    county: 'Siskiyou County',
    censusKey: 'census:123089',
    june: {
      countySiteUrl:
        'https://www.siskiyoucounty.gov/DocumentCenter/View/6386/June-2-2026---Statement-of-Votes-Cast',
      countySiteFormat: 'pdf',
      archiveEntry: '2026 Siskiyou County, CA precinct-level results.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      countySiteUrl:
        'https://www.siskiyoucounty.gov/DocumentCenter/View/6384/November-3-2026-Election-Certified-Final-Results',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Siskiyou County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06095',
    county: 'Solano County',
    censusKey: 'census:100642',
    june: {
      archiveEntry: '2026 Solano County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Solano County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06097',
    county: 'Sonoma County',
    censusKey: 'census:161117',
    june: {
      archiveEntry: defaultArchiveFolder('Sonoma County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Sonoma County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06099',
    county: 'Stanislaus County',
    censusKey: 'census:123090',
    june: {
      countySiteUrl: 'https://www.stanvote.gov/pdf/past-results/06-02-2026-sov.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: '2026 Stanislaus County Precinct Results-6-25-2026 10-08-24 AM.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      countySiteUrl: 'https://www.stanvote.gov/pdf/past-results/11-03-2026-sov.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Stanislaus County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06101',
    county: 'Sutter County',
    censusKey: 'census:161118',
    june: {
      archiveEntry: defaultArchiveFolder('Sutter County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Sutter County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06103',
    county: 'Tehama County',
    censusKey: 'census:193101',
    june: {
      countySiteUrl:
        'https://www.tehama.gov/wp-content/uploads/2026/07/SOV-Tehama-County-06-02-2026.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: '2026 Tehama-County-06-02-2026.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      countySiteUrl: 'https://www.tehama.gov/wp-content/uploads/2026/12/Certified-Results.pdf',
      countySiteFormat: 'pdf',
      archiveEntry: defaultArchiveFolder('Tehama County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06105',
    county: 'Trinity County',
    censusKey: 'census:161119',
    june: {
      archiveEntry: defaultArchiveFolder('Trinity County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Trinity County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06107',
    county: 'Tulare County',
    censusKey: 'census:123091',
    june: {
      archiveEntry: defaultArchiveFolder('Tulare County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Tulare County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06109',
    county: 'Tuolumne County',
    censusKey: 'census:184432',
    june: {
      countySiteUrl: 'https://electionhistory.tuolumnecounty.ca.gov/eng/files/serve/98',
      countySiteFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Tuolumne County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06111',
    county: 'Ventura County',
    censusKey: 'census:161120',
    june: {
      archiveEntry: '2026 Ventura County District-Canvass-by-Precinct.xlsx',
      archiveFormat: 'xlsx',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Ventura County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06113',
    county: 'Yolo County',
    censusKey: 'census:161121',
    existingCoverage: 'civera-archives',
    june: {
      archiveEntry: '2026 Yolo County, CA precinct-level results.pdf',
      archiveFormat: 'pdf',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Yolo County'),
      archiveFormat: 'folder',
    },
  }),
  makeCountyEntry({
    fips: '06115',
    county: 'Yuba County',
    censusKey: 'census:183757',
    june: {
      archiveEntry: defaultArchiveFolder('Yuba County'),
      archiveFormat: 'folder',
    },
    november: {
      archiveEntry: defaultArchiveFolder('Yuba County'),
      archiveFormat: 'folder',
    },
  }),
]);

/** Looks up a California county 2026 registry entry by 5-digit FIPS or county name. */
export function findCaCounty2026Source(fipsOrName: string): CaCounty2026Source | null {
  const trimmed = fipsOrName.trim();
  if (/^\d{5}$/u.test(trimmed)) {
    return CA_COUNTY_2026_SOURCES.find((c) => c.fips === trimmed) ?? null;
  }
  const normalized = trimmed
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .trim();
  return (
    CA_COUNTY_2026_SOURCES.find(
      (c) => c.county.toLowerCase().replace(/\s+county$/u, '') === normalized,
    ) ?? null
  );
}

/** Statutory term start date for California county officers elected in the 2026 cycle. */
export function caCountyTermStart(countyFipsOrName: string): string {
  return findCaCounty2026Source(countyFipsOrName)?.termStart ?? CA_COUNTY_DEFAULT_TERM_START;
}

/**
 * Cal. Elec. Code § 8140 majority check: a candidate wins a nonpartisan California county office
 * outright in June only when receiving strictly more than 50% of all votes cast (`votes * 2 > total`).
 * At <= 50%, no June winner is elected and the top two advance to the November 3 runoff.
 */
export function isCaJuneMajorityWin(candidateVotes: number, totalVotes: number): boolean {
  return (
    Number.isFinite(candidateVotes) &&
    Number.isFinite(totalVotes) &&
    candidateVotes > 0 &&
    totalVotes > 0 &&
    candidateVotes * 2 > totalVotes
  );
}

/** All 55 California counties that have a June 2, 2026 source (county site or archive). */
export function listCaJune2026Counties(): readonly CaCounty2026Source[] {
  return CA_COUNTY_2026_SOURCES.filter((c) => c.june !== null);
}

/** Counties whose June 2, 2026 file can elect county winners (excludes San Diego Charter § 401.3 and missing-June counties). */
export function listCaJuneElectingCounties(): readonly CaCounty2026Source[] {
  return CA_COUNTY_2026_SOURCES.filter((c) => c.june !== null && c.juneElects);
}

/** The 3 California counties with no June 2, 2026 file yet (Del Norte, Lassen, Plumas). */
export function listCaMissingJune2026Counties(): readonly CaCounty2026Source[] {
  return CA_COUNTY_2026_SOURCES.filter((c) => c.june === null);
}

/** All 58 California counties with a November 3, 2026 runoff source. */
export function listCaNovember2026Counties(): readonly CaCounty2026Source[] {
  return CA_COUNTY_2026_SOURCES;
}

// --- Unofficial / Preliminary Certification Guard ------------------------------------------------

const UNOFFICIAL_MARK_RE =
  /\b(?:unofficial|semi-?official|incomplete|test\s+deck|sample\s+ballot)\b/iu;
const PRELIMINARY_MARK_RE = /\b(?:preliminary|draft\s+results?|unverified)\b/iu;
const CERTIFIED_OFFICIAL_MARK_RE =
  /\b(?:official\s+(?:results?|summary|canvass|final|certified|statement|abstract|election\s+results?|precinct\s+results?)|certified\s+(?:official|final|canvass|results?|statement|abstract|election)|final\s+official|official\s+final|certified\s+statement\s+of\s+votes?|official\s+statement\s+of\s+votes?|statement\s+of\s+votes?\s+cast)\b/iu;

export type CaCountyCertificationResult = {
  readonly accepted: boolean;
  readonly certified: boolean;
  readonly reason:
    | 'certified_official'
    | 'unmarked_post_canvass'
    | 'rejected_unofficial'
    | 'rejected_preliminary'
    | 'rejected_unmarked';
};

/**
 * Evaluates full file text (headers, footers, sheet banners, XML headers) for unofficial or
 * preliminary stamps. Rejects any file printing `Unofficial`, `Semi-Official`, `Preliminary`,
 * `Incomplete`, or `Draft Results` anywhere in the document (catching Orange and Sierra June files
 * whose page headers print "Unofficial Results" even when their link title says "Official").
 */
export function evaluateCaCountyFileCertification(
  text: string,
  options?: { readonly requireExplicitCertification?: boolean | undefined },
): CaCountyCertificationResult {
  if (UNOFFICIAL_MARK_RE.test(text)) {
    return { accepted: false, certified: false, reason: 'rejected_unofficial' };
  }
  if (PRELIMINARY_MARK_RE.test(text)) {
    return { accepted: false, certified: false, reason: 'rejected_preliminary' };
  }
  if (CERTIFIED_OFFICIAL_MARK_RE.test(text)) {
    return { accepted: true, certified: true, reason: 'certified_official' };
  }
  if (options?.requireExplicitCertification === true) {
    return { accepted: false, certified: false, reason: 'rejected_unmarked' };
  }
  return { accepted: true, certified: false, reason: 'unmarked_post_canvass' };
}

// --- Zero-PII Sanitizer --------------------------------------------------------------------------

const EMBEDDED_EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const EMBEDDED_PHONE_RE = /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/gu;

function stripInlineContact(raw: string): string {
  return cleanCell(raw.replace(EMBEDDED_EMAIL_RE, '').replace(EMBEDDED_PHONE_RE, ''))
    .replace(/\s*[,;|/-]+\s*$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Strips embedded email/phone tokens and drops certificate-page boilerplate, no-letter candidates, and PII. */
export function sanitizeCaCountyTallies(tallies: readonly ContestTally[]): readonly ContestTally[] {
  const out: ContestTally[] = [];
  for (const tally of tallies) {
    const contestName = stripInlineContact(tally.contestName);
    if (
      contestName === '' ||
      looksPersonal(contestName) ||
      isCanvassCertificateSentence(tally.contestName) ||
      isCanvassCertificateSentence(contestName) ||
      isCanvassTitleNoiseLine(contestName)
    ) {
      continue;
    }
    const candidates = tally.candidates
      .map((cand) => ({ ...cand, name: stripInlineContact(cand.name) }))
      .filter(
        (cand) =>
          cand.name !== '' &&
          /\p{L}/u.test(cand.name) &&
          !looksPersonal(cand.name) &&
          !NON_CANDIDATE_LABELS.has(cand.name.toLowerCase()) &&
          !isPageFurnitureName(cand.name),
      );
    if (candidates.length === 0 && tally.writeInTotal === 0) continue;
    out.push({
      ...tally,
      contestName,
      candidates,
    });
  }
  return out;
}

// --- Multi-Format Parsers (PDF, XLSX, CSV, XML, HTML/TXT) ----------------------------------------

const NON_CANDIDATE_LABELS: ReadonlySet<string> = new Set([
  '',
  'ballot cast',
  'ballots cast',
  'blank',
  'blank ballots',
  'blank votes',
  'cast votes',
  'contest total',
  'contest totals',
  'continuing ballots',
  'exhausted',
  'exhausted ballots',
  'no candidate',
  'no candidate filed',
  'none',
  'over votes',
  'overvotes',
  'over vote',
  'overvote',
  'registered voters',
  'residual votes',
  'times blanked',
  'times cast',
  'times counted',
  'total',
  'total ballots',
  'total ballots cast',
  'total voters cast',
  'total votes',
  'total votes cast',
  'turnout',
  'under votes',
  'undervotes',
  'under vote',
  'undervote',
  'voter cast',
  'voter turnout',
  'voters cast',
]);

const WRITE_IN_AGGREGATE_RE =
  /^(?:write[\s-]*ins?|write[\s-]*in\s+(?:votes?|totals?)|unresolved\s+write[\s-]*ins?|unqualified\s+write[\s-]*ins?|scattered|scattering|all\s+others)$/iu;
const NAMED_WRITE_IN_RE = /\s*\(\s*write[\s-]*in\s*\)\s*$/iu;

const VOTE_MODE_COL_NAMES = [
  'electionday',
  'election_day',
  'votebymail',
  'vote_by_mail',
  'vbm',
  'mail',
  'absentee',
  'earlyvoting',
  'early_voting',
  'early',
  'provisional',
  'votecenter',
  'vote_center',
  'inperson',
  'in_person',
] as const;

function normColKey(raw: string): string {
  return cleanCell(raw)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/gu, '');
}

function parseVoteInt(raw: string | null | undefined): number | null {
  const cleaned = cleanCell(raw ?? undefined)
    .replaceAll(',', '')
    .trim();
  if (cleaned === '' || !/^\d{1,12}$/u.test(cleaned)) return null;
  return Number(cleaned);
}

function defaultElectionLabel(electionDate: string): string {
  return electionDate.slice(5, 7) === '06'
    ? 'June 2, 2026 Statewide Direct Primary Election'
    : 'November 3, 2026 Statewide General Election';
}

function extractCsvOrTableTallies(
  rows: readonly (readonly (string | null)[])[],
  opts: {
    readonly sourceId: string;
    readonly county: string;
    readonly electionLabel: string;
  },
): readonly ContestTally[] {
  const headerIdx = rows.slice(0, 25).findIndex((row) => {
    const keys = row.map((cell) => normColKey(cell ?? ''));
    const hasContest = keys.some((k) =>
      ['contest', 'contestname', 'contesttitle', 'office', 'race', 'contests'].includes(k),
    );
    const hasCandidate = keys.some((k) =>
      ['candidate', 'candidatename', 'choice', 'choicename', 'name'].includes(k),
    );
    return hasContest && hasCandidate;
  });
  if (headerIdx === -1) return [];
  const headerRow = rows[headerIdx] ?? [];
  const keys = headerRow.map((cell) => normColKey(cell ?? ''));
  const findCol = (wanted: readonly string[]): number => keys.findIndex((k) => wanted.includes(k));

  const contestIdx = findCol([
    'contest',
    'contestname',
    'contesttitle',
    'office',
    'race',
    'contests',
  ]);
  const candIdx = findCol(['candidate', 'candidatename', 'choice', 'choicename', 'name']);
  const partyIdx = findCol(['party', 'partyname', 'partycode']);
  const voteForIdx = findCol(['votefor', 'vote_for', 'seats', 'magnitude']);
  const reportingIdx = findCol([
    'precinct',
    'precinctname',
    'reportingunit',
    'jurisdiction',
    'area',
    'geography',
    'rowtype',
    'district',
  ]);
  const roundIdx = findCol(['round', 'rcvround', 'rcvrnd', 'stage', 'tabulationround']);
  const totalVotesIdx = findCol([
    'totalvotes',
    'total_votes',
    'votes',
    'votecount',
    'total',
    'castvotes',
    'contesttotal',
    'contest_total',
  ]);
  const rcvRoundCols = keys
    .map((k, idx) => {
      const m = /^(?:round|rcvround|r)(\d{1,2})(?:votes?)?$/u.exec(k);
      if (m?.[1] !== undefined) return { idx, round: Number(m[1]) };
      if (k === 'finalround' || k === 'final_round') return { idx, round: 999 };
      return null;
    })
    .filter((entry): entry is { readonly idx: number; readonly round: number } => entry !== null)
    .sort((a, b) => a.round - b.round);
  const modeIndices = keys
    .map((k, idx) => ((VOTE_MODE_COL_NAMES as readonly string[]).includes(k) ? idx : -1))
    .filter((idx) => idx !== -1);

  if (
    contestIdx === -1 ||
    candIdx === -1 ||
    (totalVotesIdx === -1 && modeIndices.length === 0 && rcvRoundCols.length === 0)
  ) {
    return [];
  }

  const CONTEST_TOTAL_ROW_RE =
    /^(?:contest\s+totals?|county(?:wide)?\s+totals?|grand\s+totals?|totals?|all\s+precincts(?:\s+total)?)$/iu;
  const parseRoundNum = (raw: string | null | undefined): number | null => {
    const cleaned = cleanCell(raw ?? undefined);
    if (cleaned === '') return null;
    if (/^final(?:\s+round)?$/iu.test(cleaned)) return 999;
    const m = /^(?:round\s*)?(\d{1,2})$/iu.exec(cleaned);
    return m?.[1] !== undefined ? Number(m[1]) : null;
  };

  type RawTableRow = {
    readonly contestName: string;
    readonly rawContest: string;
    readonly rawCandidate: string;
    readonly partyRaw: string;
    readonly votes: number;
    readonly magnitude: number | null;
    readonly isContestTotalRow: boolean;
    readonly rcvRound: number | null;
  };

  const groupedRows = new Map<string, RawTableRow[]>();
  for (const row of rows.slice(headerIdx + 1)) {
    const rawContest = cleanCell(row[contestIdx] ?? undefined).replace(/\s+/gu, ' ');
    const rawCandidate = cleanCell(row[candIdx] ?? undefined).replace(/\s+/gu, ' ');
    if (rawContest === '' || rawCandidate === '') continue;
    // Skip repeated header rows inside sheets/CSVs.
    if (normColKey(rawContest) === keys[contestIdx] && normColKey(rawCandidate) === keys[candIdx]) {
      continue;
    }

    let votes: number | null = null;
    let rcvRound: number | null = roundIdx === -1 ? null : parseRoundNum(row[roundIdx]);
    // For RCV multi-round column sheets (`Round 1`, `Round 2`, ..., `Final Round`), take the
    // highest non-empty round column on the row.
    if (rcvRoundCols.length > 0) {
      for (let i = rcvRoundCols.length - 1; i >= 0; i -= 1) {
        const col = rcvRoundCols[i];
        if (col === undefined) continue;
        const v = parseVoteInt(row[col.idx]);
        if (v !== null) {
          votes = v;
          rcvRound = col.round;
          break;
        }
      }
    }
    if (votes === null && totalVotesIdx !== -1) {
      votes = parseVoteInt(row[totalVotesIdx]);
    }
    if (votes === null && modeIndices.length > 0) {
      let sum = 0;
      let any = false;
      for (const idx of modeIndices) {
        const v = parseVoteInt(row[idx]);
        if (v !== null) {
          sum += v;
          any = true;
        }
      }
      if (any) votes = sum;
    }
    if (votes === null) continue;

    const magnitude =
      (voteForIdx === -1 ? null : parseVoteInt(row[voteForIdx])) ??
      parseVoteFor(rawContest) ??
      parseSeatCountFromTitle(rawContest);
    const contestName = stripVoteForClause(rawContest)
      .replace(/\s*\(\d{1,2}\)\s*$/u, '')
      .trim();
    if (contestName === '') continue;

    const loweredCand = rawCandidate.toLowerCase();
    if (NON_CANDIDATE_LABELS.has(loweredCand) || isPageFurnitureName(rawCandidate)) continue;

    const reportingCell = reportingIdx === -1 ? '' : cleanCell(row[reportingIdx] ?? undefined);
    const isContestTotalRow = reportingCell !== '' && CONTEST_TOTAL_ROW_RE.test(reportingCell);
    const partyRaw = partyIdx === -1 ? '' : cleanCell(row[partyIdx] ?? undefined);

    const bucket = groupedRows.get(contestName) ?? [];
    bucket.push({
      contestName,
      rawContest,
      rawCandidate,
      partyRaw,
      votes,
      magnitude,
      isContestTotalRow,
      rcvRound,
    });
    groupedRows.set(contestName, bucket);
  }

  const byContest = new Map<string, ContestAccumulator>();
  for (const [contestName, contestRows] of groupedRows) {
    // Prefer explicit `Contest Total` summary rows over precinct slices to prevent double-counting.
    let selected = contestRows.some((r) => r.isContestTotalRow)
      ? contestRows.filter((r) => r.isContestTotalRow)
      : contestRows;
    // For RCV contests carrying round numbers, take ONLY the final (highest) round.
    const rounds = selected.map((r) => r.rcvRound).filter((r): r is number => r !== null);
    if (rounds.length > 0) {
      const finalRound = Math.max(...rounds);
      selected = selected.filter((r) => r.rcvRound === finalRound);
    }

    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: null,
      electionLabel: opts.electionLabel,
    });
    for (const r of selected) {
      if (WRITE_IN_AGGREGATE_RE.test(r.rawCandidate)) {
        acc.writeInTotal += r.votes;
        continue;
      }
      const isNamedWriteIn = NAMED_WRITE_IN_RE.test(r.rawCandidate);
      const name = r.rawCandidate.replace(NAMED_WRITE_IN_RE, '').trim();
      if (name === '') continue;
      acc.add({
        choice: name,
        namedWriteIn: isNamedWriteIn ? name : null,
        partyText: r.partyRaw === '' ? null : r.partyRaw,
        votes: r.votes,
        place: opts.county,
        magnitude: r.magnitude,
      });
    }
    byContest.set(contestName, acc);
  }

  return sortTallies([...byContest.values()].map((acc) => acc.tally(opts.sourceId, opts.county)));
}

function parseCaCountyCsv(
  raw: Uint8Array,
  opts: {
    readonly sourceId: string;
    readonly county: string;
    readonly electionLabel: string;
    readonly requireExplicitCertification?: boolean | undefined;
  },
): {
  readonly certification: CaCountyCertificationResult;
  readonly tallies: readonly ContestTally[];
} {
  const text = decodeText(raw);
  if (text.trimStart().startsWith('<')) {
    throw new ResultsFormatError(opts.sourceId, 'California county CSV export is HTML/XML');
  }
  const certification = evaluateCaCountyFileCertification(text, {
    requireExplicitCertification: opts.requireExplicitCertification,
  });
  if (!certification.accepted) {
    return { certification, tallies: [] };
  }
  let rows: string[][];
  try {
    rows = parseCsv(text, {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
    });
  } catch {
    throw new ResultsFormatError(opts.sourceId, 'California county CSV export is not readable');
  }
  const tallies = extractCsvOrTableTallies(rows, opts);
  return { certification, tallies };
}

function parseCaCountyXlsx(
  raw: Uint8Array,
  opts: {
    readonly sourceId: string;
    readonly county: string;
    readonly electionLabel: string;
    readonly requireExplicitCertification?: boolean | undefined;
  },
): {
  readonly certification: CaCountyCertificationResult;
  readonly tallies: readonly ContestTally[];
} {
  let sheets: ReturnType<typeof readSheetsSync>;
  try {
    sheets = readSheetsSync(raw);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      throw new ResultsFormatError(opts.sourceId, 'California county XLSX export is not readable');
    }
    throw error;
  }
  const bannerLines: string[] = [];
  for (const sheet of sheets) {
    bannerLines.push(sheet.name);
    for (const row of sheet.rows.slice(0, 15)) {
      const joined = row
        .map((c) => cleanCell(c ?? undefined))
        .filter((c) => c !== '')
        .join(' ');
      if (joined !== '') bannerLines.push(joined);
    }
  }
  const certification = evaluateCaCountyFileCertification(bannerLines.join('\n'), {
    requireExplicitCertification: opts.requireExplicitCertification,
  });
  if (!certification.accepted) {
    return { certification, tallies: [] };
  }
  const tallies: ContestTally[] = [];
  for (const sheet of sheets) {
    tallies.push(...extractCsvOrTableTallies(sheet.rows, opts));
  }
  return { certification, tallies: sortTallies(tallies) };
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: true,
});

function asRecords(value: unknown): readonly Record<string, unknown>[] {
  if (value === undefined || value === null) return [];
  const items: readonly unknown[] = Array.isArray(value) ? value : [value];
  return items.filter(
    (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
  );
}

function xmlAttrString(obj: Record<string, unknown>, ...keys: readonly string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim() !== '') return val.trim();
    if (typeof val === 'number') return String(val);
  }
  return '';
}

function parseCaCountyXml(
  raw: Uint8Array,
  opts: {
    readonly sourceId: string;
    readonly county: string;
    readonly electionLabel: string;
    readonly requireExplicitCertification?: boolean | undefined;
  },
): {
  readonly certification: CaCountyCertificationResult;
  readonly tallies: readonly ContestTally[];
} {
  const xmlText = prepareXmlPayload(opts.sourceId, raw);
  const certification = evaluateCaCountyFileCertification(xmlText, {
    requireExplicitCertification: opts.requireExplicitCertification,
  });
  if (!certification.accepted) {
    return { certification, tallies: [] };
  }
  let parsed: unknown;
  try {
    parsed = xmlParser.parse(xmlText);
  } catch {
    throw new ResultsFormatError(opts.sourceId, 'California county XML export is not readable');
  }

  const parsedRecord =
    typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  const rootVal =
    parsedRecord['ElectionResult'] ??
    parsedRecord['ElectionResults'] ??
    parsedRecord['Results'] ??
    parsedRecord;
  const root = typeof rootVal === 'object' ? (rootVal as Record<string, unknown>) : {};
  const xmlElectionName = xmlAttrString(root, 'ElectionName') || opts.electionLabel;

  const rawContests = asRecords(root['Contest']);
  const tallies: ContestTally[] = [];
  for (const contest of rawContests) {
    const rawName = xmlAttrString(contest, '@_text', '@_name', 'Name');
    if (rawName === '') continue;
    const isQuestion = xmlAttrString(contest, '@_isQuestion').toLowerCase() === 'true';
    if (isQuestion) continue;
    const voteForStr = xmlAttrString(contest, '@_voteFor', '@_VoteFor');
    const magnitude =
      (voteForStr !== '' ? parseVoteInt(voteForStr) : null) ??
      parseVoteFor(rawName) ??
      parseSeatCountFromTitle(rawName);
    const contestName = stripVoteForClause(rawName)
      .replace(/\s*\(\d{1,2}\)\s*$/u, '')
      .trim();
    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: null,
      electionLabel: xmlElectionName,
    });
    for (const choice of asRecords(contest['Choice'])) {
      const choiceName = xmlAttrString(choice, '@_text', '@_name');
      if (choiceName === '' || NON_CANDIDATE_LABELS.has(choiceName.toLowerCase())) continue;
      let votes = parseVoteInt(xmlAttrString(choice, '@_totalVotes', '@_votes'));
      if (votes === null) {
        let sum = 0;
        let any = false;
        for (const vt of asRecords(choice['VoteType'])) {
          const v = parseVoteInt(xmlAttrString(vt, '@_votes'));
          if (v !== null) {
            sum += v;
            any = true;
          }
        }
        if (any) votes = sum;
      }
      if (votes === null) continue;
      if (WRITE_IN_AGGREGATE_RE.test(choiceName)) {
        acc.writeInTotal += votes;
        continue;
      }
      const isNamedWriteIn = NAMED_WRITE_IN_RE.test(choiceName);
      const name = choiceName.replace(NAMED_WRITE_IN_RE, '').trim();
      const partyRaw = xmlAttrString(choice, '@_party');
      acc.add({
        choice: name,
        namedWriteIn: isNamedWriteIn ? name : null,
        partyText: partyRaw === '' ? null : partyRaw,
        votes,
        place: opts.county,
        magnitude,
      });
    }
    const tally = acc.tally(opts.sourceId, opts.county);
    if (tally.candidates.length > 0 || tally.writeInTotal > 0) {
      tallies.push(tally);
    }
  }
  return { certification, tallies: sortTallies(tallies) };
}

function parseCaCountyHtmlOrText(
  raw: Uint8Array,
  opts: {
    readonly sourceId: string;
    readonly county: string;
    readonly electionLabel: string;
    readonly requireExplicitCertification?: boolean | undefined;
  },
): {
  readonly certification: CaCountyCertificationResult;
  readonly tallies: readonly ContestTally[];
} {
  const decoded = decodeText(raw);
  const isHtml = /<(?:html|body|table|pre|div|h1|h2)\b/iu.test(decoded);
  let visibleText = decoded;
  if (isHtml) {
    const $ = load(decoded);
    const preText = $('pre')
      .toArray()
      .map((el) => $(el).text())
      .join('\n')
      .trim();
    const bodyText = $.root().text();
    visibleText = preText !== '' ? `${$('title, h1, h2').text()}\n${preText}` : bodyText;
  }

  const certification = evaluateCaCountyFileCertification(visibleText, {
    requireExplicitCertification: opts.requireExplicitCertification,
  });
  if (!certification.accepted) {
    return { certification, tallies: [] };
  }

  const lines = visibleText
    .split(/\r?\n/u)
    .map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');
  if (lines.length === 0) return { certification, tallies: [] };

  try {
    const parsed = parseCountyCanvassLines(lines, {
      sourceId: opts.sourceId,
      jurisdictionText: opts.county,
      electionLabel: opts.electionLabel,
      requireExplicitCertification: false,
      requirePrintedTotal: false,
      skipBallotQuestions: true,
    });
    return { certification, tallies: parsed.tallies };
  } catch (error) {
    if (error instanceof ResultsFormatError) {
      return { certification, tallies: [] };
    }
    throw error;
  }
}

async function parseCaCountyPdf(
  raw: Uint8Array,
  opts: {
    readonly sourceId: string;
    readonly county: string;
    readonly electionLabel: string;
    readonly requireExplicitCertification?: boolean | undefined;
  },
): Promise<{
  readonly certification: CaCountyCertificationResult;
  readonly tallies: readonly ContestTally[];
}> {
  const lines = await extractCanvassPdfLines(raw, { sourceId: opts.sourceId });
  const fullText = lines.join('\n');
  const certification = evaluateCaCountyFileCertification(fullText, {
    requireExplicitCertification: opts.requireExplicitCertification,
  });
  if (!certification.accepted) {
    return { certification, tallies: [] };
  }
  const parsed = parseCountyCanvassLines(lines, {
    sourceId: opts.sourceId,
    jurisdictionText: opts.county,
    electionLabel: opts.electionLabel,
    requireExplicitCertification: false,
    requirePrintedTotal: false,
    skipBallotQuestions: true,
  });
  return { certification, tallies: parsed.tallies };
}

export type CaCountyFileParseStatus =
  | 'ok'
  | 'alarm_zero_contests'
  | 'rejected_unofficial'
  | 'rejected_preliminary'
  | 'rejected_unmarked'
  | 'rejected_san_diego_june';

export type CaCountyFileParseResult = {
  readonly status: CaCountyFileParseStatus;
  readonly county: string;
  readonly fips: string;
  readonly publisher: string;
  readonly electionDate: string;
  readonly termStart: string;
  readonly format: CaCountyFileFormat;
  readonly certified: boolean;
  readonly tallies: readonly ContestTally[];
};

const ZIP_INNER_FORMAT_PRIORITY: Readonly<Record<string, number>> = {
  '.csv': 1,
  '.xlsx': 2,
  '.xml': 3,
  '.pdf': 4,
  '.html': 5,
  '.htm': 5,
  '.txt': 6,
};

function zipInnerFormat(name: string): Exclude<CaCountyFileFormat, 'zip'> | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.xlsx')) return 'xlsx';
  if (lower.endsWith('.xml')) return 'xml';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.txt')) return 'txt';
  return null;
}

async function parseCaCountyZip(
  raw: Uint8Array,
  opts: {
    readonly sourceId: string;
    readonly county: string;
    readonly electionLabel: string;
    readonly requireExplicitCertification?: boolean | undefined;
  },
): Promise<{
  readonly certification: CaCountyCertificationResult;
  readonly tallies: readonly ContestTally[];
}> {
  return withZip(opts.sourceId, raw, async (zip) => {
    const supported = zip.names.filter((name) => {
      if (name.endsWith('/')) return false;
      const base = name.slice(name.lastIndexOf('/') + 1);
      if (name.startsWith('__MACOSX/') || base.startsWith('._')) return false;
      return zipInnerFormat(name) !== null;
    });
    if (supported.length === 0) {
      return {
        certification: evaluateCaCountyFileCertification('', {
          requireExplicitCertification: opts.requireExplicitCertification,
        }),
        tallies: [],
      };
    }

    const nonUnofficial = supported.filter((name) => !ARCHIVE_UNOFFICIAL_NAME_RE.test(name));
    if (nonUnofficial.length === 0) {
      return {
        certification: { accepted: false, certified: false, reason: 'rejected_unofficial' },
        tallies: [],
      };
    }

    const priorityOf = (name: string): number => {
      const lower = name.toLowerCase();
      for (const [ext, priority] of Object.entries(ZIP_INNER_FORMAT_PRIORITY)) {
        if (lower.endsWith(ext)) return priority;
      }
      return 99;
    };

    const sorted = [...nonUnofficial].sort((a, b) => {
      const aOfficial = ARCHIVE_OFFICIAL_NAME_RE.test(a) ? 0 : 1;
      const bOfficial = ARCHIVE_OFFICIAL_NAME_RE.test(b) ? 0 : 1;
      if (aOfficial !== bOfficial) return aOfficial - bOfficial;
      const aPrio = priorityOf(a);
      const bPrio = priorityOf(b);
      if (aPrio !== bPrio) return aPrio - bPrio;
      return a < b ? -1 : a > b ? 1 : 0;
    });

    const chosenFormat = zipInnerFormat(sorted[0] ?? '');
    if (chosenFormat === null) {
      return {
        certification: evaluateCaCountyFileCertification('', {
          requireExplicitCertification: opts.requireExplicitCertification,
        }),
        tallies: [],
      };
    }

    const selectedEntries = sorted.filter((name) => zipInnerFormat(name) === chosenFormat);
    const seenContests = new Set<string>();
    const combinedTallies: ContestTally[] = [];
    let anyCertified = false;

    for (const entryName of selectedEntries) {
      const entryBytes = await zip.read(entryName);
      let inner: {
        readonly certification: CaCountyCertificationResult;
        readonly tallies: readonly ContestTally[];
      };
      switch (chosenFormat) {
        case 'pdf':
          inner = await parseCaCountyPdf(entryBytes, opts);
          break;
        case 'xlsx':
          inner = parseCaCountyXlsx(entryBytes, opts);
          break;
        case 'csv':
          inner = parseCaCountyCsv(entryBytes, opts);
          break;
        case 'xml':
          inner = parseCaCountyXml(entryBytes, opts);
          break;
        case 'html':
        case 'txt':
          inner = parseCaCountyHtmlOrText(entryBytes, opts);
          break;
      }
      if (!inner.certification.accepted) {
        return { certification: inner.certification, tallies: [] };
      }
      if (inner.certification.certified) anyCertified = true;
      for (const tally of inner.tallies) {
        const key = `${tally.contestName.toLowerCase()}|${(tally.partyText ?? '').toLowerCase()}`;
        if (seenContests.has(key)) continue;
        seenContests.add(key);
        combinedTallies.push(tally);
      }
    }

    return {
      certification: anyCertified
        ? { accepted: true, certified: true, reason: 'certified_official' }
        : opts.requireExplicitCertification === true
          ? { accepted: false, certified: false, reason: 'rejected_unmarked' }
          : { accepted: true, certified: false, reason: 'unmarked_post_canvass' },
      tallies: sortTallies(combinedTallies),
    };
  });
}

function detectFormatFromBytesOrName(
  raw: Uint8Array,
  fileNameOrUrl?: string,
  explicit?: CaCountyFileFormat,
): CaCountyFileFormat {
  if (explicit !== undefined) return explicit;
  const lower = (fileNameOrUrl ?? '').toLowerCase().split('?')[0] ?? '';
  if (lower.endsWith('.zip')) return 'zip';
  // Magic bytes: PDF (`%PDF-`) or ZIP/XLSX (`PK\x03\x04`).
  if (
    raw.byteLength >= 5 &&
    raw[0] === 0x25 &&
    raw[1] === 0x50 &&
    raw[2] === 0x44 &&
    raw[3] === 0x46
  ) {
    return 'pdf';
  }
  if (lower.endsWith('.xlsx')) return 'xlsx';
  if (
    raw.byteLength >= 4 &&
    raw[0] === 0x50 &&
    raw[1] === 0x4b &&
    raw[2] === 0x03 &&
    raw[3] === 0x04
  ) {
    return Buffer.from(raw).includes('xl/workbook.xml') ? 'xlsx' : 'zip';
  }
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.xml')) return 'xml';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.txt')) return 'txt';
  const head = decodeText(raw.subarray(0, 512)).trimStart();
  if (head.startsWith('<?xml') || head.startsWith('<ElectionResult')) return 'xml';
  if (/^<(?:!doctype|html|body|pre|table)\b/iu.test(head)) return 'html';
  return 'txt';
}

/**
 * Parses a California county election file (PDF, XLSX, CSV, XML, HTML, or text summary) into
 * sanitized `ContestTally` records while strictly enforcing:
 * 1. San Diego County Charter § 401.3 (June primary never elects county officers).
 * 2. Unofficial/Preliminary guard (rejects Orange/Sierra "Unofficial Results" and any unofficial copy).
 * 3. Zero-PII sanitization (strips emails/phones/personal contact rows).
 */
export async function parseCaCountyFile(
  raw: Uint8Array,
  opts: {
    readonly county: string | CaCounty2026Source;
    readonly electionDate: string;
    readonly format?: CaCountyFileFormat | undefined;
    readonly fileNameOrUrl?: string | undefined;
    readonly requireExplicitCertification?: boolean | undefined;
    readonly sourceId?: string | undefined;
  },
): Promise<CaCountyFileParseResult> {
  const sourceId = opts.sourceId ?? CA_COUNTY_FILES_SOURCE_ID;
  const spec = typeof opts.county === 'string' ? findCaCounty2026Source(opts.county) : opts.county;
  const countyName =
    spec?.county ?? (typeof opts.county === 'string' ? opts.county : opts.county.county);
  const fips = spec?.fips ?? '06000';
  const publisher = spec?.publisher ?? countyPublisher(countyName);
  const termStart = spec?.termStart ?? CA_COUNTY_DEFAULT_TERM_START;
  const format = detectFormatFromBytesOrName(raw, opts.fileNameOrUrl, opts.format);

  // San Diego County Charter § 401.3: June never elects county officers even after a >50% majority.
  if (spec?.juneElects === false && opts.electionDate.slice(5, 7) === '06') {
    return {
      status: 'rejected_san_diego_june',
      county: countyName,
      fips,
      publisher,
      electionDate: opts.electionDate,
      termStart,
      format,
      certified: false,
      tallies: [],
    };
  }

  const electionLabel = defaultElectionLabel(opts.electionDate);
  let parsed: {
    readonly certification: CaCountyCertificationResult;
    readonly tallies: readonly ContestTally[];
  };
  switch (format) {
    case 'pdf':
      parsed = await parseCaCountyPdf(raw, {
        sourceId,
        county: countyName,
        electionLabel,
        requireExplicitCertification: opts.requireExplicitCertification,
      });
      break;
    case 'xlsx':
      parsed = parseCaCountyXlsx(raw, {
        sourceId,
        county: countyName,
        electionLabel,
        requireExplicitCertification: opts.requireExplicitCertification,
      });
      break;
    case 'csv':
      parsed = parseCaCountyCsv(raw, {
        sourceId,
        county: countyName,
        electionLabel,
        requireExplicitCertification: opts.requireExplicitCertification,
      });
      break;
    case 'xml':
      parsed = parseCaCountyXml(raw, {
        sourceId,
        county: countyName,
        electionLabel,
        requireExplicitCertification: opts.requireExplicitCertification,
      });
      break;
    case 'html':
    case 'txt':
      parsed = parseCaCountyHtmlOrText(raw, {
        sourceId,
        county: countyName,
        electionLabel,
        requireExplicitCertification: opts.requireExplicitCertification,
      });
      break;
    case 'zip':
      parsed = await parseCaCountyZip(raw, {
        sourceId,
        county: countyName,
        electionLabel,
        requireExplicitCertification: opts.requireExplicitCertification,
      });
      break;
  }

  if (!parsed.certification.accepted) {
    const status: CaCountyFileParseStatus =
      parsed.certification.reason === 'rejected_preliminary'
        ? 'rejected_preliminary'
        : parsed.certification.reason === 'rejected_unmarked'
          ? 'rejected_unmarked'
          : 'rejected_unofficial';
    return {
      status,
      county: countyName,
      fips,
      publisher,
      electionDate: opts.electionDate,
      termStart,
      format,
      certified: false,
      tallies: [],
    };
  }

  const sanitized = sanitizeCaCountyTallies(parsed.tallies);
  return {
    status: sanitized.length === 0 ? 'alarm_zero_contests' : 'ok',
    county: countyName,
    fips,
    publisher,
    electionDate: opts.electionDate,
    termStart,
    format,
    certified: parsed.certification.certified,
    tallies: sanitized,
  };
}

// --- OpenElections Archive Tree Selection (County as Publisher) ----------------------------------

export type ArchiveTreeBlob = {
  readonly path: string;
  readonly size: number | null;
};

const ARCHIVE_UNOFFICIAL_NAME_RE =
  /(?:^|[^a-z0-9])(?:unofficial|semi-?official|preliminary|draft|incomplete|test)(?:$|[^a-z0-9])/iu;
const ARCHIVE_OFFICIAL_NAME_RE =
  /(?:^|[^a-z0-9])(?:official|certified|final|canvass|sov)(?:$|[^a-z0-9])/iu;
const ARCHIVE_FORMAT_PRIORITY: Readonly<Record<string, number>> = {
  '.csv': 1,
  '.xlsx': 2,
  '.xml': 3,
  '.pdf': 4,
  '.html': 5,
  '.htm': 5,
  '.txt': 6,
  '.zip': 7,
};

function archiveExtensionPriority(path: string): number | null {
  const lower = path.toLowerCase();
  for (const [ext, priority] of Object.entries(ARCHIVE_FORMAT_PRIORITY)) {
    if (lower.endsWith(ext)) return priority;
  }
  return null;
}

/**
 * Selects the best certified/non-unofficial archive file for a California county from a pinned
 * `openelections-sources-ca` git tree under `2026/primary/` or `2026/general/`.
 * Rejects any archive file whose filename signals unofficial/preliminary/draft status.
 */
export function selectCaArchiveFile(
  blobs: readonly ArchiveTreeBlob[],
  county: CaCounty2026Source,
  electionDate: string,
): { readonly path: string; readonly format: CaCountyFileFormat } | null {
  const isJune = electionDate === CA_JUNE_2026_DATE;
  const spec = isJune ? county.june : county.november;
  if (spec === null || spec.archiveEntry === undefined) return null;
  const dir = isJune ? CA_ARCHIVE_PRIMARY_DIR : CA_ARCHIVE_GENERAL_DIR;
  const exactPrefix = `${dir}/${spec.archiveEntry}`;
  const countyToken = county.county
    .replace(/\s+County$/u, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ');

  const candidates = blobs.filter((blob) => {
    if (!blob.path.startsWith(`${dir}/`)) return false;
    if (archiveExtensionPriority(blob.path) === null) return false;
    if (ARCHIVE_UNOFFICIAL_NAME_RE.test(blob.path)) return false;
    if (blob.path === exactPrefix || blob.path.startsWith(`${exactPrefix}/`)) return true;
    const baseLower = blob.path.slice(dir.length + 1).toLowerCase();
    return baseLower.includes(countyToken);
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const aExact = a.path === exactPrefix ? 0 : 1;
    const bExact = b.path === exactPrefix ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const aOfficial = ARCHIVE_OFFICIAL_NAME_RE.test(a.path) ? 0 : 1;
    const bOfficial = ARCHIVE_OFFICIAL_NAME_RE.test(b.path) ? 0 : 1;
    if (aOfficial !== bOfficial) return aOfficial - bOfficial;
    const aPrio = archiveExtensionPriority(a.path) ?? 99;
    const bPrio = archiveExtensionPriority(b.path) ?? 99;
    if (aPrio !== bPrio) return aPrio - bPrio;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });

  const chosen = candidates[0];
  if (chosen === undefined) return null;
  const ext = chosen.path.toLowerCase().slice(chosen.path.lastIndexOf('.'));
  const format: CaCountyFileFormat =
    ext === '.csv'
      ? 'csv'
      : ext === '.xlsx'
        ? 'xlsx'
        : ext === '.xml'
          ? 'xml'
          : ext === '.pdf'
            ? 'pdf'
            : ext === '.html' || ext === '.htm'
              ? 'html'
              : ext === '.zip'
                ? 'zip'
                : 'txt';
  return { path: chosen.path, format };
}

/** Raw download URL for a pinned commit of `openelections/openelections-sources-ca`. */
export function caArchiveRawUrl(commit: string, path: string): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return `${GITHUB_RAW}/${CA_ARCHIVE_OWNER}/${CA_ARCHIVE_REPO}/${commit}/${encoded}`;
}

const HeadCommitSchema = z.object({ sha: z.string().regex(COMMIT_SHA_RE) });
const GitTreeSchema = z.object({
  tree: z.array(
    z.object({
      path: z.string(),
      type: z.string(),
      size: z.number().optional(),
    }),
  ),
});

// --- StateResultsSource Factory ------------------------------------------------------------------

function countyOfStoredExport(
  counties: readonly CaCounty2026Source[],
  stored: Pick<StoredExport, 'objectKey'>,
): CaCounty2026Source | null {
  const file = stored.objectKey.slice(stored.objectKey.lastIndexOf('/') + 1);
  const fips = /^(\d{5})-/u.exec(file)?.[1];
  if (fips === undefined) return null;
  return counties.find((c) => c.fips === fips) ?? null;
}

/**
 * California 2026 county-file results source (`ca-county-files`):
 * - Lists `['2026-06-02', '2026-11-03']` without making network calls.
 * - For June 2, 2026, fetches all available counties (preferring direct county-hosted files unless
 *   flagged as an unofficial trap like Orange & Sierra, falling back to the pinned archive copy
 *   with the county as publisher), cleanly skipping Del Norte, Lassen, Plumas (no June file yet)
 *   and San Diego County (Charter § 401.3).
 * - For November 3, 2026, fetches all 58 counties (county site or archive copy) for runoff races.
 * - Rejects any unofficial/preliminary file at parse & certification time so zero unofficial
 *   winners ever enter published results.
 */
export function caCountyFilesSource(
  counties: readonly CaCounty2026Source[] = CA_COUNTY_2026_SOURCES,
): StateResultsSource {
  const sourceId = CA_COUNTY_FILES_SOURCE_ID;
  const archiveCacheByRun = new WeakMap<
    RunContext,
    Promise<{ readonly commit: string; readonly blobs: readonly ArchiveTreeBlob[] } | null>
  >();

  const source: StateResultsSource = {
    id: sourceId,
    state: 'CA',
    status: 'export',
    resolver: 'inventory',
    severalPerDate: true,
    countyScoped: true,
    certifiedLabel: null,
    parserVersion: 1,

    listDates(): Promise<readonly string[] | null> {
      return Promise.resolve([CA_JUNE_2026_DATE, CA_NOVEMBER_2026_DATE]);
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      if (date !== CA_JUNE_2026_DATE && date !== CA_NOVEMBER_2026_DATE) {
        return null;
      }
      const isJune = date === CA_JUNE_2026_DATE;
      const existing = await listStoredExports(ctx, source);
      let first: StoredExport | null = null;
      let archiveTree: {
        readonly commit: string;
        readonly blobs: readonly ArchiveTreeBlob[];
      } | null = null;
      let loadedArchive = false;

      const ensureArchive = async () => {
        if (!loadedArchive) {
          loadedArchive = true;
          archiveTree = await loadArchiveTree(ctx);
        }
        return archiveTree;
      };

      for (const county of counties) {
        // Missing June counties (Del Norte, Lassen, Plumas) and San Diego June (Charter § 401.3)
        // are skipped cleanly without error.
        if (isJune && (county.june === null || !county.juneElects)) {
          continue;
        }
        const spec = isJune ? county.june : county.november;
        if (spec === null) continue;

        const existingForCounty = existing.filter(
          (item) => item.date === date && countyOfStoredExport([county], item) !== null,
        );
        if (existingForCounty.some((item) => verifiedAtOf(item).slice(0, 10) >= ctx.today)) {
          continue;
        }
        const prevForCounty =
          existingForCounty.sort((a, b) => (b.fetchedAt > a.fetchedAt ? 1 : -1))[0] ??
          (previous !== null && countyOfStoredExport([county], previous) !== null
            ? previous
            : null);

        const electionTag = isJune ? 'primary' : 'general';
        let stored: StoredExport | null = null;

        // Try direct county site first unless it is a known unofficial trap (Orange & Sierra).
        if (spec.countySiteUrl !== undefined && spec.countySiteUnofficialTrap !== true) {
          const ext = spec.countySiteFormat ?? 'pdf';
          try {
            stored = await downloadExport(ctx, source, {
              date,
              url: spec.countySiteUrl,
              fileName: `${county.fips}-${electionTag}-county.${ext}`,
              previous: prevForCounty,
            });
          } catch (error) {
            if (!(error instanceof ResultsFetchError || error instanceof ResultsFormatError)) {
              throw error;
            }
          }
        }

        // Fall back to the pinned archive copy (keeping the county as publisher).
        let noFileReason: 'archive_unavailable' | 'no_archive_match' | 'fetch_failed' =
          'fetch_failed';
        if (stored === null && spec.archiveEntry !== undefined) {
          const tree = await ensureArchive();
          if (tree === null) {
            noFileReason = 'archive_unavailable';
          } else {
            const chosen = selectCaArchiveFile(tree.blobs, county, date);
            if (chosen === null) {
              noFileReason = 'no_archive_match';
            } else {
              try {
                stored = await downloadExport(ctx, source, {
                  date,
                  url: caArchiveRawUrl(tree.commit, chosen.path),
                  fileName: `${county.fips}-${electionTag}-archive.${chosen.format}`,
                  previous: prevForCounty,
                });
              } catch (error) {
                if (!(error instanceof ResultsFetchError || error instanceof ResultsFormatError)) {
                  throw error;
                }
              }
            }
          }
        }

        if (stored !== null) {
          first ??= stored;
        } else {
          ctx.log.info('ca_county_files.no_file', {
            fips: county.fips,
            county: county.county,
            date,
            reason: noFileReason,
          });
        }
      }

      return first;
    },

    async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
      const [only] = counties;
      if (counties.length === 1 && only !== undefined) {
        const parsed = await parseCaCountyFile(raw, {
          county: only,
          electionDate: date,
          sourceId,
        });
        if (parsed.status === 'alarm_zero_contests') {
          throw new ResultsFormatError(sourceId, `${only.county} election file yielded 0 contests`);
        }
        return parsed.status === 'ok' ? parsed.tallies : [];
      }
      throw new ResultsFormatError(
        sourceId,
        'parseStored is required for multi-county California files',
      );
    },

    async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
      const county = countyOfStoredExport(counties, stored);
      if (county === null) {
        throw new ResultsFormatError(
          sourceId,
          'no configured California county matches the stored export',
        );
      }
      const parsed = await parseCaCountyFile(raw, {
        county,
        electionDate: stored.date,
        fileNameOrUrl: stored.objectKey,
        sourceId,
      });
      if (parsed.status === 'alarm_zero_contests') {
        throw new ResultsFormatError(sourceId, `${county.county} election file yielded 0 contests`);
      }
      return parsed.status === 'ok' ? parsed.tallies : [];
    },

    async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
      const county = countyOfStoredExport(counties, stored);
      if (county === null) return false;
      const parsed = await parseCaCountyFile(raw, {
        county,
        electionDate: stored.date,
        fileNameOrUrl: stored.objectKey,
        sourceId,
      });
      return parsed.status === 'ok' && parsed.certified;
    },
  };

  function githubApiHeaders(ctx: RunContext): Readonly<Record<string, string>> | undefined {
    const token = ctx.env.GITHUB_TOKEN?.trim() ?? '';
    return token === '' ? undefined : { Authorization: `Bearer ${token}` };
  }

  function loadArchiveTree(
    ctx: RunContext,
  ): Promise<{ readonly commit: string; readonly blobs: readonly ArchiveTreeBlob[] } | null> {
    let pending = archiveCacheByRun.get(ctx);
    if (pending === undefined) {
      pending = (async () => {
        try {
          const headers = githubApiHeaders(ctx);
          const headPage = await fetchPage(
            ctx,
            source,
            `${GITHUB_API}/repos/${CA_ARCHIVE_OWNER}/${CA_ARCHIVE_REPO}/commits/HEAD`,
            { headers },
          );
          if (headPage === null) return null;
          const head = HeadCommitSchema.safeParse(parseJsonPayload(sourceId, headPage.bytes));
          if (!head.success) return null;
          const treePage = await fetchPage(
            ctx,
            source,
            `${GITHUB_API}/repos/${CA_ARCHIVE_OWNER}/${CA_ARCHIVE_REPO}/git/trees/${head.data.sha}?recursive=1`,
            { headers },
          );
          if (treePage === null) return null;
          const tree = GitTreeSchema.safeParse(parseJsonPayload(sourceId, treePage.bytes));
          if (!tree.success) return null;
          const blobs: ArchiveTreeBlob[] = tree.data.tree
            .filter((node) => node.type === 'blob')
            .map((node) => ({ path: node.path, size: node.size ?? null }));
          return { commit: head.data.sha, blobs };
        } catch (error) {
          if (error instanceof ResultsFetchError || error instanceof ResultsFormatError) {
            return null;
          }
          throw error;
        }
      })();
      archiveCacheByRun.set(ctx, pending);
    }
    return pending;
  }

  return source;
}
