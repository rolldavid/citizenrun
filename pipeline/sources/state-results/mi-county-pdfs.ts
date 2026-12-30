// Michigan official county canvass PDF catalog (53 counties without a live results portal),
// Marquette County 2022-2026 ElectionStats archive wrapper, odd-year municipal canvass PDFs,
// and multi-county Michigan school district vote aggregation.
//
// Enforces Michigan canvass rules:
// - Every county file cites the county's own official HTTPS URL (never volunteer mirrors);
// - Delegates Dominion Statement of Votes Cast (table-header layout), Dominion summary, ES&S
//   Electionware, and Hart cumulative PDFs to `county-canvass-pdf.ts` with printed-total
//   verification and election-night refusal;
// - Holds any city contest whose file prints no `Vote for N` count rather than guessing board size;
// - Holds multi-county school district contests until every participating county has reported,
//   then sums votes across all counties before naming winners.
import type { RunContext } from '../../lib/runner.ts';
import {
  CIVERA_PUBLIC_ARCHIVES,
  buildCiveraV1SearchUrl,
  parseCiveraV1Html,
} from './civera-archives.ts';
import type { CiveraArchiveConfig } from './civera-archives.ts';
import {
  CrossCountyContestAggregator,
  isCityContestTitle,
  parseCountyCanvassLines,
  parseCountyCanvassPdf,
  stripVoteForClause,
} from './county-canvass-pdf.ts';
import type {
  CanvassContestFlags,
  CanvassParseOptions,
  CountyCanvassParseResult,
  CrossCountyContestStatus,
  WithheldCanvassContest,
} from './county-canvass-pdf.ts';
import { stripOhMiTermQualifiers } from './oh-mi-local-terms.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = [
  'mi-county-pdfs',
  'mi-county-pdfs-south',
  'mi-marquette-archive',
] as const;

export const MI_COUNTY_PDF_SOURCE_ID = 'mi-county-pdfs' as const;
export const MI_MARQUETTE_ARCHIVE_SOURCE_ID = 'mi-marquette-archive' as const;

export const MI_GENERAL_ELECTION_DATES = Object.freeze({
  '2022': '2022-11-08',
  '2024': '2024-11-05',
  '2026': '2026-11-03',
} as const);

export type MiGeneralYear = keyof typeof MI_GENERAL_ELECTION_DATES;

export type MiCountyFileFormat =
  | 'dominion_sov'
  | 'dominion_summary'
  | 'ess_electionware'
  | 'hart_cumulative'
  | 'county_pdf'
  | 'scan';

export type MiCountyAccessStatus = 'open' | 'scan_ocr_needed' | 'refuses_automated';

export type MiCountyElectionFile = {
  readonly electionDate: string;
  readonly url: string;
  readonly format: MiCountyFileFormat;
  readonly verified: boolean;
  /** True when the file is an election-night/unofficial print requiring a second certified proof. */
  readonly electionNightPrint?: boolean | undefined;
  /** True when winners from this file must wait for corroboration from a second official source. */
  readonly requiresSecondProof?: boolean | undefined;
  /** True when the county document host refused automated requests (403/WAF). */
  readonly refused?: boolean | undefined;
  readonly note?: string | undefined;
};

export type MiSupplementalCountyResultFile = MiCountyElectionFile & {
  readonly countyFips: string;
  readonly county: string;
  readonly year: MiGeneralYear;
};

export type MiCountyPdfCatalogEntry = {
  readonly countyFips: string;
  readonly county: string;
  readonly slug: string;
  /** Official county clerk or county election results page URL (always the county's own host). */
  readonly clerkUrl: string;
  readonly format: MiCountyFileFormat;
  readonly accessStatus: MiCountyAccessStatus;
  readonly files: Partial<Record<MiGeneralYear, MiCountyElectionFile>>;
};

export type MiResultsSiteCountyEntry = {
  readonly countyFips: string;
  readonly county: string;
  readonly platform: 'enhanced_voting' | 'clarity' | 'civera_v1' | 'regional_directory';
};

/**
 * The 30 Michigan counties covered by live results portals (21 Enhanced Voting, 7 Clarity),
 * Marquette County's public ElectionStats v1 archive, or Wayne County's regional directory.
 * Kept strictly disjoint from the 53-county official canvass PDF catalog below (30 + 53 = 83).
 */
export const MI_RESULTS_SITE_COUNTIES: readonly MiResultsSiteCountyEntry[] = Object.freeze([
  // 21 Enhanced Voting counties
  { countyFips: '26021', county: 'Berrien County', platform: 'enhanced_voting' },
  { countyFips: '26023', county: 'Branch County', platform: 'enhanced_voting' },
  { countyFips: '26027', county: 'Cass County', platform: 'enhanced_voting' },
  { countyFips: '26035', county: 'Clare County', platform: 'enhanced_voting' },
  { countyFips: '26041', county: 'Delta County', platform: 'enhanced_voting' },
  { countyFips: '26057', county: 'Gratiot County', platform: 'enhanced_voting' },
  { countyFips: '26065', county: 'Ingham County', platform: 'enhanced_voting' },
  { countyFips: '26069', county: 'Iosco County', platform: 'enhanced_voting' },
  { countyFips: '26073', county: 'Isabella County', platform: 'enhanced_voting' },
  { countyFips: '26077', county: 'Kalamazoo County', platform: 'enhanced_voting' },
  { countyFips: '26081', county: 'Kent County', platform: 'enhanced_voting' },
  { countyFips: '26085', county: 'Lake County', platform: 'enhanced_voting' },
  { countyFips: '26089', county: 'Leelanau County', platform: 'enhanced_voting' },
  { countyFips: '26111', county: 'Midland County', platform: 'enhanced_voting' },
  { countyFips: '26115', county: 'Monroe County', platform: 'enhanced_voting' },
  { countyFips: '26123', county: 'Newaygo County', platform: 'enhanced_voting' },
  { countyFips: '26133', county: 'Osceola County', platform: 'enhanced_voting' },
  { countyFips: '26145', county: 'Saginaw County', platform: 'enhanced_voting' },
  { countyFips: '26149', county: 'St. Joseph County', platform: 'enhanced_voting' },
  { countyFips: '26155', county: 'Shiawassee County', platform: 'enhanced_voting' },
  { countyFips: '26159', county: 'Van Buren County', platform: 'enhanced_voting' },
  // 7 Clarity ENR counties
  { countyFips: '26045', county: 'Eaton County', platform: 'clarity' },
  { countyFips: '26047', county: 'Emmet County', platform: 'clarity' },
  { countyFips: '26049', county: 'Genesee County', platform: 'clarity' },
  { countyFips: '26055', county: 'Grand Traverse County', platform: 'clarity' },
  { countyFips: '26099', county: 'Macomb County', platform: 'clarity' },
  { countyFips: '26125', county: 'Oakland County', platform: 'clarity' },
  { countyFips: '26143', county: 'Roscommon County', platform: 'clarity' },
  // Marquette County public ElectionStats v1 archive (2022-2026)
  { countyFips: '26103', county: 'Marquette County', platform: 'civera_v1' },
  // Wayne County (regional RESA directory + odd-year municipal canvass PDFs)
  { countyFips: '26163', county: 'Wayne County', platform: 'regional_directory' },
]);

/**
 * The 53 Michigan counties without a live results portal, catalogued with each county's own
 * official clerk address and verified 2022, 2024, and 2026 official canvass PDF URLs.
 */
export const MI_COUNTY_PDF_CATALOG: readonly MiCountyPdfCatalogEntry[] = Object.freeze([
  {
    countyFips: '26001',
    county: 'Alcona County',
    slug: 'alcona',
    clerkUrl: 'https://alconacountymi.com/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://alconacountymi.com/wp-content/uploads/2024/11/StatementOfVotesCastRPT.pdf',
        format: 'dominion_sov',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://alconacountymi.com/wp-content/uploads/2026/11/StatementOfVotesCastRPT-2.pdf',
        format: 'dominion_sov',
        verified: true,
      },
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://alconacountymi.com/wp-content/uploads/2022/11/General-2022-Spreadsheet.pdf',
        format: 'dominion_sov',
        verified: false,
      },
    },
  },
  {
    countyFips: '26003',
    county: 'Alger County',
    slug: 'alger',
    clerkUrl: 'https://algercounty.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://algercounty.gov/wp-content/uploads/2026/11/261103-Official-Statement-of-Votes-Cast-November-3-2026-General-Election.pdf',
        format: 'dominion_sov',
        verified: true,
      },
    },
  },
  {
    countyFips: '26005',
    county: 'Allegan County',
    slug: 'allegan',
    clerkUrl: 'https://www.allegancounty.org/',
    format: 'dominion_sov',
    accessStatus: 'refuses_automated',
    files: {},
  },
  {
    countyFips: '26007',
    county: 'Alpena County',
    slug: 'alpena',
    clerkUrl: 'https://www.alpenacounty.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.alpenacounty.org/DocumentCenter/View/1257',
        format: 'dominion_sov',
        verified: true,
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.alpenacounty.org/DocumentCenter/View/1795',
        format: 'dominion_sov',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.alpenacounty.org/DocumentCenter/View/2229',
        format: 'dominion_sov',
        verified: true,
      },
    },
  },
  {
    countyFips: '26009',
    county: 'Antrim County',
    slug: 'antrim',
    clerkUrl: 'https://www.antrimcountymi.gov/',
    format: 'dominion_summary',
    accessStatus: 'open',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.antrimcountymi.gov/Official%20Antrim%20County%20Nov%203%202026%20ElectionSummaryReportRPT.pdf',
        format: 'dominion_summary',
        verified: true,
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.antrimcountymi.gov/SOVC%20Official%20Election%20Results.pdf',
        format: 'dominion_sov',
        verified: true,
        note: '2024 paper is a statement of votes of 191 pages, text',
      },
    },
  },
  {
    countyFips: '26011',
    county: 'Arenac County',
    slug: 'arenac',
    clerkUrl: 'https://www.arenaccountymi.gov/docs/Clerk/Election',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.arenaccountymi.gov/docs/Clerk/Election%20Results/2022/Official%20Nov%208,%202022%20ElectionSummaryReportRPT.pdf',
        format: 'dominion_summary',
        verified: true,
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.arenaccountymi.gov/docs/Clerk/Election%20Results/2024/Official%202024%20Nov%20Gen%20Elec%20Summary%20Report.pdf',
        format: 'dominion_summary',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.arenaccountymi.gov/Docs/Clerk/ELECTION%20RESULTS/2026/Nov%2026%20Official%20ElectionSummaryReportRPT.pdf',
        format: 'dominion_summary',
        verified: true,
      },
    },
  },
  {
    countyFips: '26013',
    county: 'Baraga County',
    slug: 'baraga',
    clerkUrl: 'https://www.baragacounty.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://keweenawbay.org/wp-content/uploads/General-Election-11.08.2022-Summary-Report.pdf',
        format: 'dominion_summary',
        verified: true,
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://keweenawbay.org/wp-content/uploads/OFFICIAL-General-Election-11.05.2024-Election-Summary-Report.pdf',
        format: 'dominion_summary',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://keweenawbay.org/wp-content/uploads/OFFICIAL-General-Election-11.03.2026-Election-Summary-Report.pdf',
        format: 'dominion_summary',
        verified: true,
      },
    },
  },
  {
    countyFips: '26015',
    county: 'Barry County',
    slug: 'barry',
    clerkUrl: 'https://www.barrycounty.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.barrycounty.org/Departments%20&%20Officials/Officials/County%20Clerk/ElectionResults/ElectionSummaryReportRPT11152022.pdf',
        format: 'dominion_summary',
        verified: false,
        note: '2024 is a scan of 51 pages; the 2022 link of the page gives 404',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.barrycounty.org/Departments%20&%20Officials/Officials/County%20Clerk/Elections/Election%20Results/2024/ESR%20OFFICIAL%20RESULTS.pdf',
        format: 'scan',
        verified: true,
        note: '2024 is a scan of 51 pages; the 2022 link of the page gives 404',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.barrycounty.org/Departments%20&%20Officials/Officials/County%20Clerk/Elections/11.12.26%20ElectionSummaryReportRPT%20Final.pdf',
        format: 'dominion_summary',
        verified: true,
        note: '2024 is a scan of 51 pages; the 2022 link of the page gives 404',
      },
    },
  },
  {
    countyFips: '26017',
    county: 'Bay County',
    slug: 'bay',
    clerkUrl: 'https://www.baycountymi.gov/departments/clerk/elections/election_results.php',
    format: 'ess_electionware',
    accessStatus: 'open',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.baycountymi.gov/Documents/Departments/Clerk/Elections/Election%20Results/November%203,%202026%20Official%20Summary%20Results.pdf',
        format: 'dominion_summary',
        verified: true,
        note: 'older years lie on the same document host that refuses: closed',
      },
    },
  },
  {
    countyFips: '26019',
    county: 'Benzie County',
    slug: 'benzie',
    clerkUrl: 'https://www.benzieco.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.benzieco.gov/Benzie%2011.5.2024%20Results.pdf',
        format: 'dominion_sov',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.benzieco.gov/11.3.2026%20Prec%20Results.pdf',
        format: 'dominion_sov',
        verified: true,
      },
    },
  },
  {
    countyFips: '26025',
    county: 'Calhoun County',
    slug: 'calhoun',
    clerkUrl: 'https://elections.calhouncountymi.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://elections.calhouncountymi.gov/November2026/docs/StatementOfVotesCast_OFFICIAL_11.12.26.pdf',
        format: 'dominion_sov',
        verified: true,
      },
    },
  },
  {
    countyFips: '26029',
    county: 'Charlevoix County',
    slug: 'charlevoix',
    clerkUrl: 'https://www.charlevoixcounty.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://charlevoixcountymi.documents-on-demand.com/document/6a044947-a82a-460f-9edf-80c885bd1d2a/Statement%20Of%20Votes%20Cast%20Nov%2026.PDF',
        format: 'dominion_sov',
        verified: false,
        refused: true,
        note: 'document host refuses (403): closed, link only',
      },
    },
  },
  {
    countyFips: '26031',
    county: 'Cheboygan County',
    slug: 'cheboygan',
    clerkUrl: 'https://www.cheboygancounty.net/',
    format: 'dominion_sov',
    accessStatus: 'refuses_automated',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.cheboygancounty.net/wp-content/uploads/2024/11/Statement-Of-Votes-Cast-Report-Cheboygan-County.pdf',
        format: 'dominion_sov',
        verified: false,
        note: 'Host robots.txt disallows /*.pdf.',
      },
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.cheboygancounty.net/wp-content/uploads/2022/11/11-08-2022-General-Election-Official-Results.pdf',
        format: 'dominion_sov',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.cheboygancounty.net/wp-content/uploads/2026/11/11-3-2026-Official-November-General-Results.pdf',
        format: 'dominion_sov',
        verified: true,
      },
    },
  },
  {
    countyFips: '26033',
    county: 'Chippewa County',
    slug: 'chippewa',
    clerkUrl: 'https://www.chippewacountymi.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.chippewacountymi.gov/api/media/file/e149d8_0f0b49d94c8c49d6ad7a1f0713e98ee6.pdf',
        format: 'dominion_sov',
        verified: false,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.chippewacountymi.gov/api/media/file/Official%20Election%20Sumary%20Report%202026.pdf',
        format: 'dominion_summary',
        verified: true,
      },
    },
  },
  {
    countyFips: '26037',
    county: 'Clinton County',
    slug: 'clinton',
    clerkUrl: 'https://www.clinton-county.org/1165/Precinct-Delegates',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.clinton-county.org/DocumentCenter/View/9150/November-5-2024-Official-Results',
        format: 'dominion_sov',
        verified: true,
        note: 'November 2026 not on the archive page yet (only May and August). Township contests carry no township name in the title; the precinct lines have it',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.clinton-county.org/Archive.aspx?ADID=15686',
        format: 'county_pdf',
        verified: false,
        note: 'November 2026 not on the archive page yet (only May and August). Township contests carry no township name in the title; the precinct lines have it',
      },
    },
  },
  {
    countyFips: '26039',
    county: 'Crawford County',
    slug: 'crawford',
    clerkUrl: 'https://crawfordco.org/',
    format: 'county_pdf',
    accessStatus: 'open',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://crawfordco.org/wp-content/uploads/2026/11/Official-total-results-with-Bear-Lake-11.3.2026.docx',
        format: 'county_pdf',
        verified: true,
        note: 'Word file',
      },
    },
  },
  {
    countyFips: '26043',
    county: 'Dickinson County',
    slug: 'dickinson',
    clerkUrl: 'https://www.dickinsoncountymi.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.dickinsoncountymi.gov/Documents%20Center/Election%20Info/nov%202022%20stment%20of%20votes.pdf',
        format: 'dominion_sov',
        verified: false,
        note: 'scans; the 2026 file is a precinct table of state contests, no school contest seen in 10 pages',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.dickinsoncountymi.gov/Documents%20Center/Election%20Info/11-2024%20Election%2097-190.pdf',
        format: 'scan',
        verified: true,
        note: 'scans; the 2026 file is a precinct table of state contests, no school contest seen in 10 pages',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.dickinsoncountymi.gov/Documents%20Center/Election%20Info/2026/Official%20November%202026%20results.pdf',
        format: 'scan',
        verified: true,
        note: 'scans; the 2026 file is a precinct table of state contests, no school contest seen in 10 pages',
      },
    },
  },
  {
    countyFips: '26051',
    county: 'Gladwin County',
    slug: 'gladwin',
    clerkUrl: 'https://gladwincounty-mi.gov/',
    format: 'dominion_sov',
    accessStatus: 'refuses_automated',
    files: {},
  },
  {
    countyFips: '26053',
    county: 'Gogebic County',
    slug: 'gogebic',
    clerkUrl: 'https://www.gogebic.gov/',
    format: 'dominion_sov',
    accessStatus: 'refuses_automated',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.gogebic.gov/document_center/StatementOfVotesCastRPT.pdf',
        format: 'dominion_sov',
        verified: false,
        note: 'Host robots.txt redirects to a Disallow: / policy for wildcard crawlers.',
      },
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.gogebic.gov/document_center/Clerk/Elections/SCV%2011.8.22%20Official%20Results.pdf',
        format: 'dominion_sov',
        verified: false,
        note: 'one address (StatementOfVotesCastRPT.pdf) has served November 2025 and November 2026: store the file with its date',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.gogebic.gov/document_center/Clerk/Official%20Statement%20of%20Votes%20Cast%20with%20Certification%2011.5.2024.pdf',
        format: 'scan',
        verified: true,
        note: 'one address (StatementOfVotesCastRPT.pdf) has served November 2025 and November 2026: store the file with its date',
      },
    },
  },
  {
    countyFips: '26059',
    county: 'Hillsdale County',
    slug: 'hillsdale',
    clerkUrl: 'https://hillsdalecounty.gov/',
    format: 'hart_cumulative',
    accessStatus: 'open',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://hillsdalecounty.gov/images/elections/resultuploads/Cumulative_Results-11-12-2026_11-35-57_AM.pdf',
        format: 'hart_cumulative',
        verified: true,
      },
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.hillsdalecounty.gov/images/elections/resultuploads/archive/2022NovGen/Official_Cumulative_Results_Nov_2022.pdf',
        format: 'hart_cumulative',
        verified: true,
        note: 'Township contests carry no township name in this layout: the precinct report has it',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.hillsdalecounty.gov/images/elections/resultuploads/Official_Cumulative_Results-11-13-2024_01-51-58_PM.pdf',
        format: 'hart_cumulative',
        verified: true,
        note: 'Township contests carry no township name in this layout: the precinct report has it',
      },
    },
  },
  {
    countyFips: '26061',
    county: 'Houghton County',
    slug: 'houghton',
    clerkUrl: 'https://www.houghtoncounty.net/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://houghtoncounty.net/docs/11.8.22%20ELEC%20SUM%20RESULTS.pdf',
        format: 'dominion_summary',
        verified: true,
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.houghtoncounty.net/docs/11.5.24%20ELEC%20SUM%20RESULTS.pdf',
        format: 'dominion_summary',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.houghtoncounty.net/docs/election_summary_11-03-26.pdf',
        format: 'dominion_summary',
        verified: true,
      },
    },
  },
  {
    countyFips: '26063',
    county: 'Huron County',
    slug: 'huron',
    clerkUrl: 'https://www.co.huron.mi.us/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26067',
    county: 'Ionia County',
    slug: 'ionia',
    clerkUrl: 'https://ioniacounty.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26071',
    county: 'Iron County',
    slug: 'iron',
    clerkUrl: 'https://ironmi.com/',
    format: 'scan',
    accessStatus: 'scan_ocr_needed',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://ironmi.com/wp-content/uploads/2026/11/DOC926.pdf',
        format: 'scan',
        verified: true,
        note: 'Image-only canvass scan requiring OCR.',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://ironmi.com/wp-content/uploads/2024/11/ElectionSummaryReportRPT-3.pdf',
        format: 'dominion_summary',
        verified: true,
        note: 'main holds the scanned statement of 2026; the summary beside it (this address) has text and the word OFFICIAL',
      },
    },
  },
  {
    countyFips: '26075',
    county: 'Jackson County',
    slug: 'jackson',
    clerkUrl: 'https://www.mijackson.org/1798/Election-Results-Archive',
    format: 'dominion_summary',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.mijackson.org/DocumentCenter/View/21178/SUM_2022_Nov_GeneralElection',
        format: 'dominion_summary',
        verified: true,
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.mijackson.org/DocumentCenter/View/21148/SUM_2024_Nov_GeneralElection',
        format: 'dominion_summary',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.mijackson.org/DocumentCenter/View/23911/November-3-2026-Official-Election-Summary-Report',
        format: 'dominion_summary',
        verified: true,
      },
    },
  },
  {
    countyFips: '26079',
    county: 'Kalkaska County',
    slug: 'kalkaska',
    clerkUrl: 'https://www.kalkaskacounty.net/',
    format: 'county_pdf',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.kalkaskacounty.net/Kalkaska%20County%20Board%20of%20Canvassers%20Final%20Determination%2011-5-24%20General%20Election.pdf',
        format: 'scan',
        verified: true,
        note: 'sentence layout: "That NAME received the number of votes, N for the office of ...", scan, read well',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.kalkaskacounty.net/2026%20Certification%20of%20Votes%20Cast%2011-3-2026.pdf',
        format: 'scan',
        verified: true,
        note: 'sentence layout: "That NAME received the number of votes, N for the office of ...", scan, read well',
      },
    },
  },
  {
    countyFips: '26083',
    county: 'Keweenaw County',
    slug: 'keweenaw',
    clerkUrl: 'https://www.keweenawcountyonline.org/',
    format: 'scan',
    accessStatus: 'scan_ocr_needed',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://keweenawcountyonline.org/docs/Election_Summary_November_5_2024.pdf',
        format: 'dominion_summary',
        verified: true,
        note: '2026 is a scan of 7 pages, read well',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://keweenawcountyonline.org/docs/Election_Summary_November_3_2026.pdf',
        format: 'scan',
        verified: true,
        note: '2026 is a scan of 7 pages, read well',
      },
    },
  },
  {
    countyFips: '26087',
    county: 'Lapeer County',
    slug: 'lapeer',
    clerkUrl:
      'https://www.lapeercountymi.gov/departments/clerk/election___voter_information/election_results.php',
    format: 'scan',
    accessStatus: 'scan_ocr_needed',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.lapeercountymi.gov/Official%20November%20%208,%2020022%20ElectionSummaryReportRPT.pdf',
        format: 'dominion_summary',
        verified: true,
        note: '2026 is a scan of 390 pages, 2024 a scan of 44 pages, both official',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.lapeercountymi.gov/Official%20Election%20Results%2011.05.24.pdf',
        format: 'scan',
        verified: true,
        note: '2026 is a scan of 390 pages, 2024 a scan of 44 pages, both official',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.lapeercountymi.gov/nov%203.%202026.pdf',
        format: 'scan',
        verified: true,
        note: '2026 is a scan of 390 pages, 2024 a scan of 44 pages, both official',
      },
    },
  },
  {
    countyFips: '26091',
    county: 'Lenawee County',
    slug: 'lenawee',
    clerkUrl: 'https://www.electionlenawee.com/past-election-results/2026/',
    format: 'dominion_summary',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.electionlenawee.com/past-election-results/2022/',
        format: 'county_pdf',
        verified: false,
        note: '2024: last pair on the page of that year (the pairs above it are February, May and August); partial canvasses and write-ins for 2026 are separate files',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.electionlenawee.com/app/download/14952225230/OFFICIAL_ElectionSummaryReportRPT+%281%29.pdf?t=1741893684',
        format: 'dominion_summary',
        verified: true,
        note: '2024: last pair on the page of that year (the pairs above it are February, May and August); partial canvasses and write-ins for 2026 are separate files',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.electionlenawee.com/app/download/15000445130/OFFICIAL_ElectionSummaryReportRPT.pdf?t=1796330627',
        format: 'dominion_summary',
        verified: true,
        note: '2024: last pair on the page of that year (the pairs above it are February, May and August); partial canvasses and write-ins for 2026 are separate files',
      },
    },
  },
  {
    countyFips: '26093',
    county: 'Livingston County',
    slug: 'livingston',
    clerkUrl: 'https://milivcounty.gov/',
    format: 'dominion_sov',
    accessStatus: 'refuses_automated',
    files: {},
  },
  {
    countyFips: '26095',
    county: 'Luce County',
    slug: 'luce',
    clerkUrl: 'https://www.lucecountymi.com/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26097',
    county: 'Mackinac County',
    slug: 'mackinac',
    clerkUrl: 'https://www.mackinaccounty.net/',
    format: 'scan',
    accessStatus: 'scan_ocr_needed',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.mackinaccounty.net/wp-content/media/Official-results-1.pdf',
        format: 'scan',
        verified: true,
        note: 'Image-only canvass scan requiring OCR.',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.mackinaccounty.net/wp-content/media/Election-Summary-Report-General-Election.pdf',
        format: 'scan',
        verified: false,
        electionNightPrint: true,
        requiresSecondProof: true,
        note: '2024 file is a scan of an election-night print (5 November 2024, 23:01): not official',
      },
    },
  },
  {
    countyFips: '26101',
    county: 'Manistee County',
    slug: 'manistee',
    clerkUrl: 'https://www.manisteecountymi.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.manisteecountymi.gov/DocumentCenter/View/2900',
        format: 'dominion_sov',
        verified: true,
        note: '2024 paper has 4,706 pages and 30 MB: use the summary if the county adds one',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.manisteecountymi.gov/DocumentCenter/View/3107',
        format: 'dominion_sov',
        verified: true,
        note: '2024 paper has 4,706 pages and 30 MB: use the summary if the county adds one',
      },
    },
  },
  {
    countyFips: '26105',
    county: 'Mason County',
    slug: 'mason',
    clerkUrl: 'https://www.masoncounty.net/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26107',
    county: 'Mecosta County',
    slug: 'mecosta',
    clerkUrl: 'https://www.mecostacounty.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.mecostacounty.org/clerk/Vote%20Results/Nov%202022%20Statement%20of%20Votes%20Cast.pdf',
        format: 'dominion_sov',
        verified: false,
        note: 'scans of 93 and 164 pages',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.mecostacounty.org/clerk/Vote%20Results/Nov%202024%20Statement%20of%20Votes%20Cast%20Official.pdf',
        format: 'scan',
        verified: true,
        note: 'scans of 93 and 164 pages',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.mecostacounty.org/Nov%2026%20Official%20Statement%20of%20Votes.pdf',
        format: 'scan',
        verified: true,
        note: 'scans of 93 and 164 pages',
      },
    },
  },
  {
    countyFips: '26109',
    county: 'Menominee County',
    slug: 'menominee',
    clerkUrl: 'https://www.menomineecountymi.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.menomineecountymi.gov/i/f/files/Clerk/StatementOfVotesCast%20November%203%202026.pdf',
        format: 'dominion_sov',
        verified: true,
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.menomineecountymi.gov/i/f/files/Clerk/electionsummaryreport_11_5_2024.pdf',
        format: 'dominion_summary',
        verified: false,
        electionNightPrint: true,
        requiresSecondProof: true,
        note: '2024 file was printed on election night (6 November 2024, 0:21): not official. 2026: star marks the elected, and the paper names a tie-break',
      },
    },
  },
  {
    countyFips: '26113',
    county: 'Missaukee County',
    slug: 'missaukee',
    clerkUrl: 'https://www.missaukee.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.missaukee.org/StatementOfVotesCastRPT.pdf',
        format: 'dominion_sov',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.missaukee.org/Final%20Statement%20of%20Votes%20Cast.pdf',
        format: 'dominion_sov',
        verified: true,
      },
    },
  },
  {
    countyFips: '26117',
    county: 'Montcalm County',
    slug: 'montcalm',
    clerkUrl: 'https://www.montcalm.us/957/November-3-2026-Election-Results',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.montcalm.us/DocumentCenter/View/4987',
        format: 'dominion_sov',
        verified: false,
        electionNightPrint: true,
        requiresSecondProof: true,
        note: '2024 file is marked unofficial (printed 6 November 2024): take View/4988 or the canvass report from the same page. Township contests carry no township name in this layout',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.montcalm.us/DocumentCenter/View/6395',
        format: 'dominion_sov',
        verified: true,
        note: 'Official November 2026 results printing Village of Howard City, Village of McBride, and Village of Pierson (2 full four-year and 4 short two-year trustee seats)',
      },
    },
  },
  {
    countyFips: '26119',
    county: 'Montmorency County',
    slug: 'montmorency',
    clerkUrl: 'https://www.montmorencycountymichigan.us/',
    format: 'dominion_sov',
    accessStatus: 'refuses_automated',
    files: {},
  },
  {
    countyFips: '26121',
    county: 'Muskegon County',
    slug: 'muskegon',
    clerkUrl: 'https://co.muskegon.mi.us/523/Election-Results-Archive',
    format: 'dominion_summary',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.co.muskegon.mi.us/DocumentCenter/View/14594/2022-11-08-Cumulative-Results',
        format: 'hart_cumulative',
        verified: true,
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://co.muskegon.mi.us/DocumentCenter/View/18513/2024-11-05_Cumulative_Results',
        format: 'hart_cumulative',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://co.muskegon.mi.us/DocumentCenter/View/22403/2026-11-03_Cumulative_Results',
        format: 'hart_cumulative',
        verified: true,
      },
    },
  },
  {
    countyFips: '26127',
    county: 'Oceana County',
    slug: 'oceana',
    clerkUrl: 'https://oceana.mi.us/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://oceana.mi.us/wp-content/uploads/2026/11/OFFICIAL-Statement-of-Votes-Cast-Nov-3-2026-Oceana-County.pdf',
        format: 'dominion_sov',
        verified: true,
      },
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://oceana.mi.us/wp-content/uploads/2026/12/Results-per-Precinct.pdf',
        format: 'dominion_sov',
        verified: false,
        note: '2024 "official summary" holds county contests only, no school or township',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://oceana.mi.us/wp-content/uploads/2026/12/Official-Oceana-Summary-of-Votes-Cast-Report.pdf',
        format: 'dominion_summary',
        verified: true,
        note: '2024 "official summary" holds county contests only, no school or township',
      },
    },
  },
  {
    countyFips: '26129',
    county: 'Ogemaw County',
    slug: 'ogemaw',
    clerkUrl: 'https://www.ogemawcountymi.gov/',
    format: 'scan',
    accessStatus: 'scan_ocr_needed',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://www.ocmi.us/wp-content/uploads/November-8-2022-Election-Results.pdf',
        format: 'scan',
        verified: false,
        note: 'own table of school contests, official; 2026 only in a Google Drive folder',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.ocmi.us/wp-content/uploads/School_Election_Results_110524.pdf',
        format: 'scan',
        verified: true,
        note: 'own table of school contests, official; 2026 only in a Google Drive folder',
      },
    },
  },
  {
    countyFips: '26131',
    county: 'Ontonagon County',
    slug: 'ontonagon',
    clerkUrl: 'https://ontonagoncounty.org/county-clerk/elections/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://ontonagoncounty.org/wp-content/uploads/2022/12/StatementOfVotesCastRPTNov22.pdf',
        format: 'dominion_sov',
        verified: true,
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://ontonagoncounty.org/wp-content/uploads/2024/11/November-5-2024-General-Election-Statement-of-Votes.pdf',
        format: 'scan',
        verified: true,
        note: 'Image-only canvass scan requiring OCR.',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://ontonagoncounty.org/wp-content/uploads/2026/11/OFFICIAL-SOV-Nov-2026-1.pdf',
        format: 'scan',
        verified: true,
        note: 'Image-only canvass scan requiring OCR.',
      },
    },
  },
  {
    countyFips: '26135',
    county: 'Oscoda County',
    slug: 'oscoda',
    clerkUrl: 'https://www.oscodacountymi.com/county-clerk/elections/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.oscodacountymi.com/wp-content/uploads/11.5.24-OFFICIAL-COMPLETE-ELECTION-StatementOfVotesCast.pdf',
        format: 'dominion_sov',
        verified: true,
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.oscodacountymi.com/wp-content/uploads/StatementOfVotesCastRPT_ENTIRE-COUNTY.pdf',
        format: 'dominion_sov',
        verified: true,
      },
    },
  },
  {
    countyFips: '26137',
    county: 'Otsego County',
    slug: 'otsego',
    clerkUrl: 'https://www.otsegocountymi.gov/205/Election-Results',
    format: 'dominion_sov',
    accessStatus: 'refuses_automated',
    files: {},
  },
  {
    countyFips: '26139',
    county: 'Ottawa County',
    slug: 'ottawa',
    clerkUrl: 'https://miottawa.org/clerk/elections/running-for-office/',
    format: 'dominion_sov',
    accessStatus: 'refuses_automated',
    files: {},
  },
  {
    countyFips: '26141',
    county: 'Presque Isle County',
    slug: 'presque-isle',
    clerkUrl: 'https://presqueislecounty.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://presqueislecounty.org/voting/2024%20-%20November%20Official%20Totals.pdf',
        format: 'dominion_sov',
        verified: true,
      },
    },
  },
  {
    countyFips: '26147',
    county: 'St. Clair County',
    slug: 'st-clair',
    clerkUrl: 'https://stclaircountyclerk.org/Page/Elections_2026_Election_Information',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://stclaircountyclerk.org/Public/File/november_2024_statement_of_votes_summary_pdf',
        format: 'dominion_summary',
        verified: true,
        note: 'Is an Enhanced Voting county (tenant st.-clair-county-mi): main lists it among the counties without a results site. 2024 paper printed 6 November 2024 and holds no school contest; small precincts are masked',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://stclaircountyclerk.org/Public/File/statementofvotescastrpt_local_seats_and_proposals_pdf',
        format: 'scan',
        verified: true,
        note: 'Is an Enhanced Voting county (tenant st.-clair-county-mi): main lists it among the counties without a results site. 2024 paper printed 6 November 2024 and holds no school contest; small precincts are masked',
      },
    },
  },
  {
    countyFips: '26151',
    county: 'Sanilac County',
    slug: 'sanilac',
    clerkUrl: 'https://www.sanilaccounty.net/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.sanilaccounty.gov/Documents/Departments/County%20Clerk/Election%20Information/Elections%20Results/2024/StatementOfVotesCast-%20Nov52024.pdf',
        format: 'dominion_sov',
        verified: true,
        note: '2026: written canvass, "The whole number of votes given for the office of ...", text of fair quality',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.sanilaccounty.gov/OFFICIAL%20CANVASS%20OF%20VOTES%20CAST%20-%20COUNTY001.pdf',
        format: 'dominion_sov',
        verified: true,
        note: '2026: written canvass, "The whole number of votes given for the office of ...", text of fair quality',
      },
    },
  },
  {
    countyFips: '26153',
    county: 'Schoolcraft County',
    slug: 'schoolcraft',
    clerkUrl: 'https://www.schoolcraftcounty.net/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: "https://www.schoolcraftcounty.net/media/usercontent/Nov%20'22%20Statement%20of%20Votes.pdf",
        format: 'dominion_sov',
        verified: false,
        note: '2026 is a scan of 29 pages',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.schoolcraftcounty.net/media/usercontent/OFFICIAL%20ElectionSummaryReportRPT.pdf',
        format: 'dominion_summary',
        verified: true,
        note: '2026 is a scan of 29 pages',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.schoolcraftcounty.net/media/usercontent/OFFICIAL%20Statement%20of%20Votes.pdf',
        format: 'scan',
        verified: true,
        note: '2026 is a scan of 29 pages',
      },
    },
  },
  {
    countyFips: '26157',
    county: 'Tuscola County',
    slug: 'tuscola',
    clerkUrl: 'https://www.tuscolacounty.org/',
    format: 'scan',
    accessStatus: 'scan_ocr_needed',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://www.tuscolacounty.org/elections/2026/11/Tuscola%20County%20-%20Precinct%20Report%20-%20Official.pdf',
        format: 'scan',
        verified: true,
        note: 'Image-only canvass scan requiring OCR.',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://www.tuscolacounty.org/elections/2024/11/2024-11%20Summary%20Report%20-%20Official.pdf',
        format: 'scan',
        verified: true,
        note: '2024 is a scan of 41 pages, official',
      },
    },
  },
  {
    countyFips: '26161',
    county: 'Washtenaw County',
    slug: 'washtenaw',
    clerkUrl: 'https://www.washtenaw.org/election-results',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2022': {
        electionDate: '2022-11-08',
        url: 'https://electionarchive.washtenaw.org/eng/contests/search/year_from:2022/year_to:2022',
        format: 'county_pdf',
        verified: true,
        note: 'Washtenaw public ElectionStats v1 archive for November 2022 general contests.',
      },
      '2024': {
        electionDate: '2024-11-05',
        url: 'https://electionresults.ewashtenaw.org/electionreporting/nov2024/index.jsp',
        format: 'county_pdf',
        verified: false,
        note: 'web pages, one per election, marked official',
      },
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://electionresults.ewashtenaw.org/electionreporting/nov2026/index.jsp',
        format: 'county_pdf',
        verified: false,
        note: 'web pages, one per election, marked official',
      },
    },
  },
  {
    countyFips: '26165',
    county: 'Wexford County',
    slug: 'wexford',
    clerkUrl: 'https://wexfordcounty.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {
      '2026': {
        electionDate: '2026-11-03',
        url: 'https://wexfordcounty.org/wp-content/uploads/2026/11/NOVEMBER-3-2026-OFFICIAL-RESULTS.pdf',
        format: 'dominion_sov',
        verified: true,
      },
    },
  },
]);

/**
 * Supplemental official county result PDFs for Michigan counties that also publish a live
 * Enhanced Voting, Clarity, or ElectionStats portal (second-proof official copies), plus
 * alternate text summaries where the primary catalog entry is an image scan.
 */
export const MI_SUPPLEMENTAL_COUNTY_RESULT_FILES: readonly MiSupplementalCountyResultFile[] =
  Object.freeze([
    {
      countyFips: '26035',
      county: 'Clare County',
      year: '2024',
      electionDate: '2024-11-05',
      url: 'https://www.clareclerkrod.com/November%205,%202024%20Summary%20Report%20Official.pdf',
      format: 'dominion_summary',
      verified: false,
      note: 'official second paper beside Enhanced Voting',
    },
    {
      countyFips: '26035',
      county: 'Clare County',
      year: '2026',
      electionDate: '2026-11-03',
      url: 'https://www.clareclerkrod.com/November%203,%202026%20Summary%20Report.pdf',
      format: 'scan',
      verified: false,
      note: 'official second paper beside Enhanced Voting',
    },
    {
      countyFips: '26047',
      county: 'Emmet County',
      year: '2024',
      electionDate: '2024-11-05',
      url: 'https://www.emmetcounty.org/Documents/Government/Election%20Info/New%20Election%20Info%202024/Nov24-official-summary.pdf',
      format: 'dominion_summary',
      verified: true,
      note: 'official second paper beside Clarity; 2026 only in a Google Drive folder',
    },
    {
      countyFips: '26065',
      county: 'Ingham County',
      year: '2026',
      electionDate: '2026-11-03',
      url: 'https://clerk.ingham.org/Department/County%20Clerk/Elections/Election%20Results/OFFICIALInghamNovember2026StatementOfVotesCastRPT.pdf',
      format: 'dominion_sov',
      verified: false,
      note: 'official second paper beside Enhanced Voting; write-ins certified in a separate file',
    },
    {
      countyFips: '26071',
      county: 'Iron County',
      year: '2026',
      electionDate: '2026-11-03',
      url: 'https://ironmi.com/wp-content/uploads/2026/11/ElectionSummaryReportRPT-1.pdf',
      format: 'dominion_summary',
      verified: true,
      note: 'Official text Election Summary Report beside the scanned statement of votes.',
    },
    {
      countyFips: '26089',
      county: 'Leelanau County',
      year: '2022',
      electionDate: '2022-11-08',
      url: 'https://www.leelanau.gov/Documents/Department/Clerk/Election%20Results/november_2022_official_general_election_results.pdf',
      format: 'dominion_sov',
      verified: false,
      note: 'official second paper beside Enhanced Voting; certified canvass 2024 as well',
    },
    {
      countyFips: '26089',
      county: 'Leelanau County',
      year: '2024',
      electionDate: '2024-11-05',
      url: 'https://www.leelanau.gov/Documents/Department/Clerk/Election%20Results/leelanau_county_official_statement_of_votes_cast_report_general_election_11_5.pdf',
      format: 'dominion_sov',
      verified: true,
      note: 'official second paper beside Enhanced Voting; certified canvass 2024 as well',
    },
    {
      countyFips: '26103',
      county: 'Marquette County',
      year: '2022',
      electionDate: '2022-11-08',
      url: 'https://www.co.marquette.mi.us/ElectionInfo/2022/November/Results/ElectionSummaryReport.pdf',
      format: 'scan',
      verified: false,
      note: 'official summaries of 2022 (scan), 2024 and 2026 on the county site: newer than the archive page',
    },
    {
      countyFips: '26103',
      county: 'Marquette County',
      year: '2024',
      electionDate: '2024-11-05',
      url: 'https://www.co.marquette.mi.us/ElectionInfo/2024/November/ElectionSummaryReportNov2024.pdf',
      format: 'dominion_summary',
      verified: true,
      note: 'official summaries of 2022 (scan), 2024 and 2026 on the county site: newer than the archive page',
    },
    {
      countyFips: '26103',
      county: 'Marquette County',
      year: '2026',
      electionDate: '2026-11-03',
      url: 'https://www.co.marquette.mi.us/ElectionInfo/2026/Nov2026/ElectionSummaryReportRPT.pdf',
      format: 'dominion_summary',
      verified: true,
      note: 'official summaries of 2022 (scan), 2024 and 2026 on the county site: newer than the archive page',
    },
    {
      countyFips: '26133',
      county: 'Osceola County',
      year: '2026',
      electionDate: '2026-11-03',
      url: 'https://www.osceola-county.org/Official%20StatementOfVotesCastRPT.pdf',
      format: 'dominion_sov',
      verified: true,
      note: 'official second paper beside Enhanced Voting',
    },
    {
      countyFips: '26145',
      county: 'Saginaw County',
      year: '2022',
      electionDate: '2022-11-08',
      url: 'https://www.saginawcountymi.gov/media/h5ilhasw/november-2022-contest-overview-data-report-3.pdf',
      format: 'dominion_sov',
      verified: false,
      note: 'contest overview from the vendor, no word official on the link',
    },
    {
      countyFips: '26145',
      county: 'Saginaw County',
      year: '2024',
      electionDate: '2024-11-05',
      url: 'https://www.saginawcountymi.gov/media/cy2hwb20/november-2024-summary-results.pdf',
      format: 'dominion_summary',
      verified: false,
      note: 'contest overview from the vendor, no word official on the link',
    },
    {
      countyFips: '26155',
      county: 'Shiawassee County',
      year: '2024',
      electionDate: '2024-11-05',
      url: 'https://shiawassee.net/wp-content/uploads/2024/12/Statement-of-Votes-County-General-Election-Nov-2024-Shiawassee-County.pdf',
      format: 'dominion_sov',
      verified: false,
      note: 'official second paper beside Enhanced Voting',
    },
    {
      countyFips: '26155',
      county: 'Shiawassee County',
      year: '2026',
      electionDate: '2026-11-03',
      url: 'https://shiawassee.net/wp-content/uploads/2026/11/SOVC-Complete-General-Election-11-3-2026.pdf',
      format: 'dominion_sov',
      verified: true,
      note: 'official second paper beside Enhanced Voting',
    },
  ]);

export type MiOddYearMunicipalPdfEntry = {
  readonly place: string;
  readonly countyFips: string;
  readonly electionDate: string;
  readonly url: string;
  readonly official: boolean;
  readonly holdReason?: string | undefined;
};

/**
 * Odd-year Michigan municipal election summary PDFs (Detroit, Dearborn, Westland, Livonia).
 * Only official certified files are eligible for live loading; election-night copies are held.
 */
export const MI_ODD_YEAR_MUNICIPAL_PDFS: readonly MiOddYearMunicipalPdfEntry[] = Object.freeze([
  {
    place: 'Detroit',
    countyFips: '26163',
    electionDate: '2025-11-04',
    url: 'https://detroitmi.gov/sites/detroitmi.localhost/files/2025-12/November%204%20Municipal%20Gen%20Election%20Results%20-%20Official.pdf',
    official: true,
  },
  {
    place: 'Dearborn',
    countyFips: '26163',
    electionDate: '2025-11-04',
    url: 'https://dearborn.gov/sites/default/files/2025-11/Nov%2004%202025%20Election%20Final_as%20of%20444%20am_0.pdf',
    official: false,
    holdReason: 'election_night_copy_not_official',
  },
  {
    place: 'Westland',
    countyFips: '26163',
    electionDate: '2025-11-04',
    url: 'https://www.cityofwestland.com/DocumentCenter/View/6667/2025-11-4---Unofficial-Summary-Results-PDF',
    official: false,
    holdReason: 'marked_unofficial',
  },
  {
    place: 'Livonia',
    countyFips: '26163',
    electionDate: '2025-11-04',
    url: 'https://www.livonia.gov/DocumentCenter/View/10749',
    official: false,
    holdReason: 'election_night_copy_not_official',
  },
]);

/** Looks up one of the 53 Michigan PDF catalog counties by slug, county name, or 5-digit FIPS. */
export function findMiCountyPdfEntry(query: string): MiCountyPdfCatalogEntry | undefined {
  const norm = query
    .trim()
    .toLowerCase()
    .replace(/\s+county$/u, '');
  return MI_COUNTY_PDF_CATALOG.find(
    (entry) =>
      entry.slug === norm ||
      entry.countyFips === norm ||
      entry.county.toLowerCase().replace(/\s+county$/u, '') === norm,
  );
}

/** Returns all verified official county PDF URLs across the 53-county catalog (excluding scans). */
export function verifiedMiCountyFiles(year?: MiGeneralYear): readonly {
  readonly entry: MiCountyPdfCatalogEntry;
  readonly year: MiGeneralYear;
  readonly file: MiCountyElectionFile;
}[] {
  const out: {
    readonly entry: MiCountyPdfCatalogEntry;
    readonly year: MiGeneralYear;
    readonly file: MiCountyElectionFile;
  }[] = [];
  for (const entry of MI_COUNTY_PDF_CATALOG) {
    if (entry.accessStatus !== 'open') continue;
    for (const y of ['2022', '2024', '2026'] as const) {
      if (year !== undefined && y !== year) continue;
      const file = entry.files[y];
      if (
        file !== undefined &&
        file.verified &&
        file.format !== 'scan' &&
        file.electionNightPrint !== true &&
        file.requiresSecondProof !== true &&
        file.refused !== true
      ) {
        out.push({ entry, year: y, file });
      }
    }
  }
  return out;
}

// --- Michigan County Canvass PDF Parsing Wrappers ------------------------------------------------

/**
 * Parses lines from a Michigan county official canvass PDF (Dominion Statement of Votes Cast,
 * Dominion summary, ES&S Electionware, or Hart cumulative) with Michigan's strict rules:
 * requires printed totals for arithmetic verification and holds any city contest lacking a
 * printed `Vote for N` count.
 */
export function parseMiCountyCanvassLines(
  lines: readonly string[],
  options: Omit<CanvassParseOptions, 'sourceId'> & { readonly county: string },
): CountyCanvassParseResult {
  const entry = findMiCountyPdfEntry(options.county);
  const jurisdictionText = options.jurisdictionText ?? entry?.county ?? options.county;
  return parseCountyCanvassLines(lines, {
    ...options,
    sourceId: MI_COUNTY_PDF_SOURCE_ID,
    jurisdictionText,
    requirePrintedTotal: options.requirePrintedTotal ?? true,
    holdCityWithoutVoteFor: options.holdCityWithoutVoteFor ?? true,
    skipBallotQuestions: options.skipBallotQuestions ?? true,
  });
}

/**
 * Parses raw bytes from a Michigan county official canvass PDF buffer with printed-total
 * reconciliation and city `Vote for N` holding enabled by default.
 */
export async function parseMiCountyCanvassPdf(
  raw: Uint8Array,
  options: Omit<CanvassParseOptions, 'sourceId'> & { readonly county: string },
): Promise<CountyCanvassParseResult> {
  const entry = findMiCountyPdfEntry(options.county);
  const jurisdictionText = options.jurisdictionText ?? entry?.county ?? options.county;
  return parseCountyCanvassPdf(raw, {
    ...options,
    sourceId: MI_COUNTY_PDF_SOURCE_ID,
    jurisdictionText,
    requirePrintedTotal: options.requirePrintedTotal ?? true,
    holdCityWithoutVoteFor: options.holdCityWithoutVoteFor ?? true,
    skipBallotQuestions: options.skipBallotQuestions ?? true,
  });
}

// --- Michigan Party-Labeled Vote-Leader & Township Partial-Term Parsing --------------------------

export type MiRawPartyCode = 'REP' | 'DEM' | 'NPA' | 'NP' | 'LIB' | 'GRN' | 'UST' | 'WCP' | 'W';

export type MiPartyVoteLine = {
  readonly name: string;
  /** Raw printed ballot party token; `NPA` is strictly preserved and never collapsed to `NP`. */
  readonly rawPartyCode: MiRawPartyCode | null;
  readonly votes: number;
  readonly writeIn: boolean;
  readonly isLeader: boolean;
};

export type MiTownshipContestRecord = {
  readonly county: string;
  readonly township: string;
  readonly role: 'supervisor' | 'clerk' | 'treasurer' | 'trustee';
  readonly contestTitle: string;
  readonly electionDate: string;
  readonly magnitude: number | null;
  readonly isPartialTerm: boolean;
  readonly partialTermEnd: string | null;
  readonly candidates: readonly MiPartyVoteLine[];
  readonly unresolvedWriteIns: number;
  readonly printedTotalVotes: number | null;
  readonly totalIncludesWriteIns: boolean;
  readonly computedNamedVotes: number;
  readonly verification: 'verified' | 'held_arithmetic_mismatch' | 'held_ambiguous_township';
};

export type MiPartyVoteParseResult = {
  readonly contests: readonly MiTownshipContestRecord[];
  readonly withheld: readonly MiTownshipContestRecord[];
  readonly skippedOverflowPages: number;
};

const MI_TOWNSHIP_ROLE_HEADING_RE =
  /^(?:(?<unit>[A-Za-z][A-Za-z .'-]+?)\s+(?<kind>Charter\s+Township|Township|Twp\.?)\s+)?(?<role>Supervisor|Clerk|Treasurer|Trustees?)(?:\s*[-–—]\s*(?<partial>Partial\s+Term(?:\s+Ending\s+(?<endDate>\d{1,2}\/\d{1,2}\/\d{2,4}))?))?(?:\s*\(?\s*Vote\s+for\s+(?<vf>\d{1,2})\s*\)?)?$/iu;

const MI_GENERIC_TOWNSHIP_ROLE_RE =
  /^(?:Township\s+)?(?<role>Supervisor|Clerk|Treasurer|Trustees?)(?:\s*[-–—,]?\s*(?<partial>Partial\s+Term(?:\s+Ending\s+(?<endDate>\d{1,2}\/\d{1,2}\/\d{2,4}))?))?(?:\s*\(?\s*Vote\s+for\s+(?<vf>\d{1,2})\s*\)?)?$/iu;

const MI_PRECINCT_TOWNSHIP_RE =
  /^(?<unit>[A-Za-z][A-Za-z .'-]+?)\s+(?<kind>Charter\s+Township|Township|Twp\.?)(?:\s*,?\s*(?:Precinct|Pct\.?)\s*\d+[A-Z]?)?\b/iu;

const MI_PARTY_CODE_MAP: Readonly<Record<string, MiRawPartyCode>> = Object.freeze({
  R: 'REP',
  REP: 'REP',
  REPUBLICAN: 'REP',
  D: 'DEM',
  DEM: 'DEM',
  DEMOCRATIC: 'DEM',
  DEMOCRAT: 'DEM',
  NPA: 'NPA',
  'NO PARTY AFFILIATION': 'NPA',
  NP: 'NP',
  NONPARTISAN: 'NP',
  LIB: 'LIB',
  LIBERTARIAN: 'LIB',
  GRN: 'GRN',
  GREEN: 'GRN',
  UST: 'UST',
  WCP: 'WCP',
  W: 'W',
  'WRITE-IN': 'W',
  WRITEIN: 'W',
});

function parseMiUsDateToIso(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/u.exec(raw.trim());
  if (m === null) return null;
  const rawYear = Number(m[3]);
  const year = rawYear < 100 ? 2000 + rawYear : rawYear;
  const month = String(Number(m[1])).padStart(2, '0');
  const day = String(Number(m[2])).padStart(2, '0');
  return `${String(year)}-${month}-${day}`;
}

function normalizeMiTownshipLabel(unit: string, kind: string): string {
  const cleanUnit = unit.replace(/\s+/gu, ' ').trim();
  const isCharter = /^charter/iu.test(kind.trim());
  return `${cleanUnit} ${isCharter ? 'Charter Township' : 'Township'}`;
}

/**
 * Splits a Michigan candidate label and its printed ballot party token while preserving `NPA`
 * distinctly from `NP` and keeping write-in marker `W` strictly separate from partisan codes.
 */
export function splitMiCandidatePartyLabel(raw: string): {
  readonly name: string;
  readonly rawPartyCode: MiRawPartyCode | null;
  readonly writeIn: boolean;
} {
  const cleaned = raw.replace(/\s+/gu, ' ').trim();
  const parenMatch = /^(.+?)\s*\(\s*([A-Za-z -]+?)\s*\)\s*$/u.exec(cleaned);
  if (parenMatch !== null) {
    const code = MI_PARTY_CODE_MAP[(parenMatch[2] ?? '').trim().toUpperCase()] ?? null;
    if (code !== null) {
      return {
        name: (parenMatch[1] ?? '').trim(),
        rawPartyCode: code,
        writeIn: code === 'W',
      };
    }
  }
  const commaMatch = /^(.+?),\s*([A-Za-z -]+?)\s*$/u.exec(cleaned);
  if (commaMatch !== null) {
    const code = MI_PARTY_CODE_MAP[(commaMatch[2] ?? '').trim().toUpperCase()] ?? null;
    if (code !== null) {
      return {
        name: (commaMatch[1] ?? '').trim(),
        rawPartyCode: code,
        writeIn: code === 'W',
      };
    }
  }
  const trailingMatch = /^(.+?)\s+(REP|DEM|NPA|NP|LIB|GRN|UST|WCP|W)$/u.exec(cleaned);
  if (trailingMatch !== null) {
    const code = MI_PARTY_CODE_MAP[(trailingMatch[2] ?? '').toUpperCase()] ?? null;
    if (code !== null) {
      return {
        name: (trailingMatch[1] ?? '').trim(),
        rawPartyCode: code,
        writeIn: code === 'W',
      };
    }
  }
  return { name: cleaned, rawPartyCode: null, writeIn: false };
}

function parseIntToken(raw: string): number | null {
  const clean = raw.replaceAll(',', '').trim();
  if (!/^\d+$/u.test(clean)) return null;
  const value = Number(clean);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Parses Michigan county canvass lines for party-labeled township vote leaders:
 * - Preserves `NPA` strictly distinct from `NP` and never converts write-in `W` to a party;
 * - Derives township identity from precinct rows (Clinton layout) only when every precinct in the
 *   block belongs to a single unique township;
 * - Skips turnout/registration-only overflow pages without creating phantom contests;
 * - Reads `County - Total` once (Calhoun layout) and supports both write-in-inclusive (Alpena) and
 *   write-in-exclusive (Houghton) printed totals without double-counting unresolved write-ins.
 */
export function parseMiPartyVoteLeaderLines(
  lines: readonly string[],
  options: { readonly county: string; readonly electionDate: string },
): MiPartyVoteParseResult {
  const contests: MiTownshipContestRecord[] = [];
  const withheld: MiTownshipContestRecord[] = [];
  let skippedOverflowPages = 0;

  type ActiveBlock = {
    explicitTownship: string | null;
    role: 'supervisor' | 'clerk' | 'treasurer' | 'trustee';
    contestTitle: string;
    magnitude: number | null;
    isPartialTerm: boolean;
    partialTermEnd: string | null;
    precinctTownships: Set<string>;
    candidateTotals: Map<
      string,
      { name: string; rawPartyCode: MiRawPartyCode | null; votes: number; writeIn: boolean }
    >;
    unresolvedWriteIns: number;
    printedTotalVotes: number | null;
    sawCountyTotal: boolean;
    sawCastVotesColumn: boolean;
    sawTurnoutOnly: boolean;
  };

  let active: ActiveBlock | null = null;

  const finalize = (block: ActiveBlock): void => {
    if (block.candidateTotals.size === 0 && block.unresolvedWriteIns === 0) {
      if (block.sawTurnoutOnly && !block.sawCastVotesColumn) {
        skippedOverflowPages += 1;
      }
      return;
    }

    let township = block.explicitTownship;
    let ambiguousTownship = false;
    if (township === null) {
      if (block.precinctTownships.size === 1) {
        township = [...block.precinctTownships][0] ?? null;
      } else {
        ambiguousTownship = true;
      }
    }

    const rawCandidates = [...block.candidateTotals.values()].sort(
      (a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    const seats = block.magnitude ?? (block.role === 'trustee' ? null : 1);
    const cutoffVotes =
      seats !== null && seats > 0 && rawCandidates.length >= seats
        ? (rawCandidates[seats - 1]?.votes ?? 0)
        : null;
    const hasBoundaryTie =
      seats !== null &&
      seats > 0 &&
      rawCandidates.length > seats &&
      rawCandidates[seats - 1]?.votes === rawCandidates[seats]?.votes;

    const candidates: MiPartyVoteLine[] = rawCandidates.map((cand, idx) => ({
      name: cand.name,
      rawPartyCode: cand.rawPartyCode,
      votes: cand.votes,
      writeIn: cand.writeIn,
      isLeader:
        !hasBoundaryTie &&
        seats !== null &&
        idx < seats &&
        cand.votes > 0 &&
        (cutoffVotes === null || cand.votes >= cutoffVotes),
    }));

    const computedNamedVotes = rawCandidates.reduce((sum, c) => sum + c.votes, 0);
    let totalIncludesWriteIns = true;
    let arithmeticOk = true;
    if (block.printedTotalVotes !== null) {
      if (computedNamedVotes + block.unresolvedWriteIns === block.printedTotalVotes) {
        totalIncludesWriteIns = true;
      } else if (computedNamedVotes === block.printedTotalVotes) {
        // Houghton Portage-style summary: printed total excludes unresolved write-ins.
        totalIncludesWriteIns = false;
      } else {
        arithmeticOk = false;
      }
    }

    const verification: MiTownshipContestRecord['verification'] = ambiguousTownship
      ? 'held_ambiguous_township'
      : !arithmeticOk
        ? 'held_arithmetic_mismatch'
        : 'verified';

    const record: MiTownshipContestRecord = {
      county: options.county,
      township: township ?? 'UNKNOWN',
      role: block.role,
      contestTitle:
        township !== null && !block.contestTitle.toLowerCase().includes(township.toLowerCase())
          ? `${township} ${block.contestTitle}`
          : block.contestTitle,
      electionDate: options.electionDate,
      magnitude: seats,
      isPartialTerm: block.isPartialTerm,
      partialTermEnd: block.partialTermEnd,
      candidates,
      unresolvedWriteIns: block.unresolvedWriteIns,
      printedTotalVotes: block.printedTotalVotes,
      totalIncludesWriteIns,
      computedNamedVotes,
      verification,
    };

    if (verification === 'verified') {
      contests.push(record);
    } else {
      withheld.push(record);
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;

    // Turnout-only overflow page guard (never creates a phantom contest).
    if (
      /^(?:Registered\s+Voters|Ballots\s+Cast|Voter\s+Turnout|Times\s+Counted|Over\s*votes|Under\s*votes)\b/iu.test(
        trimmed,
      ) &&
      !/\bCast\s+Votes\b/iu.test(trimmed)
    ) {
      if (active !== null) active.sawTurnoutOnly = true;
      else skippedOverflowPages += 1;
      continue;
    }

    const fullHeading = MI_TOWNSHIP_ROLE_HEADING_RE.exec(trimmed);
    const genericHeading = fullHeading === null ? MI_GENERIC_TOWNSHIP_ROLE_RE.exec(trimmed) : null;
    const heading = fullHeading ?? genericHeading;
    if (heading?.groups?.['role'] !== undefined) {
      const unitGroup = heading.groups['unit'];
      const kindGroup = heading.groups['kind'];
      // Avoid misreading a precinct row like "Bath Charter Township Pct 1  120  80" as a heading.
      if (!/\d{2,}\s+\d+/u.test(trimmed)) {
        if (active !== null) finalize(active);
        const rawRole = heading.groups['role'].toLowerCase();
        const role: ActiveBlock['role'] =
          rawRole === 'trustees' ? 'trustee' : (rawRole as ActiveBlock['role']);
        const partial = heading.groups['partial'] !== undefined;
        const partialTermEnd = parseMiUsDateToIso(heading.groups['endDate']);
        const vf = heading.groups['vf'] !== undefined ? Number(heading.groups['vf']) : null;
        active = {
          explicitTownship:
            unitGroup !== undefined && kindGroup !== undefined
              ? normalizeMiTownshipLabel(unitGroup, kindGroup)
              : null,
          role,
          contestTitle: trimmed,
          magnitude: vf,
          isPartialTerm: partial,
          partialTermEnd,
          precinctTownships: new Set<string>(),
          candidateTotals: new Map(),
          unresolvedWriteIns: 0,
          printedTotalVotes: null,
          sawCountyTotal: false,
          sawCastVotesColumn: false,
          sawTurnoutOnly: false,
        };
        continue;
      }
    }

    if (active === null) continue;

    // Vote for N line
    const vfLine = /^Vote\s+For\s+(\d{1,2})\b/iu.exec(trimmed);
    if (vfLine?.[1] !== undefined) {
      active.magnitude = Number(vfLine[1]);
      continue;
    }

    // Partial term line printed below heading
    const partialLine = /^Partial\s+Term(?:\s+Ending\s+(\d{1,2}\/\d{1,2}\/\d{2,4}))?\b/iu.exec(
      trimmed,
    );
    if (partialLine !== null) {
      active.isPartialTerm = true;
      active.partialTermEnd ??= parseMiUsDateToIso(partialLine[1]);
      continue;
    }

    // Precinct row naming the township (Clinton layout)
    const precinctMatch = MI_PRECINCT_TOWNSHIP_RE.exec(trimmed);
    if (
      precinctMatch?.groups?.['unit'] !== undefined &&
      precinctMatch.groups['kind'] !== undefined
    ) {
      active.precinctTownships.add(
        normalizeMiTownshipLabel(precinctMatch.groups['unit'], precinctMatch.groups['kind']),
      );
      if (/\bCast\s+Votes\b/iu.test(trimmed)) active.sawCastVotesColumn = true;
      continue;
    }

    // Total line (`Total Votes`, `Cast Votes`, `County - Total`)
    const totalMatch =
      /^(?:County\s*-\s*Total|Total\s+Votes(?:\s+Cast)?|Cast\s+Votes|Total)\s*[:\t ]+\s*([\d,]+)\b/iu.exec(
        trimmed,
      );
    if (totalMatch?.[1] !== undefined) {
      const totalVal = parseIntToken(totalMatch[1]);
      if (totalVal !== null) {
        if (/^County\s*-\s*Total/iu.test(trimmed)) {
          // Keep the last County - Total row (Calhoun layout).
          active.printedTotalVotes = totalVal;
          active.sawCountyTotal = true;
        } else if (!active.sawCountyTotal) {
          active.printedTotalVotes = totalVal;
        }
        active.sawCastVotesColumn = true;
      }
      continue;
    }

    // Unresolved / scattered write-in row (never converted to a named candidate or party)
    const writeInRow =
      /^(?:Unresolved\s+Write-?Ins?|Scattered\s+Write-?Ins?|Write-?In(?:s)?(?:\s+Totals?)?|Unassigned\s+Write-?Ins?)\s*[:\t ]+\s*([\d,]+)\b/iu.exec(
        trimmed,
      );
    if (writeInRow?.[1] !== undefined) {
      const val = parseIntToken(writeInRow[1]);
      if (val !== null) {
        // Count once even if printed before and after the total (Houghton layout).
        if (active.unresolvedWriteIns === 0) {
          active.unresolvedWriteIns = val;
        }
      }
      continue;
    }

    // Candidate tally line: `<Name> [(PARTY) | , PARTY | PARTY]  <votes> [pct%]`
    const candLine = /^(.+?)(?:\t+|\s{2,}|\s+)([\d,]+)(?:\s+\d+(?:\.\d+)?%)?$/u.exec(trimmed);
    if (candLine?.[1] !== undefined && candLine[2] !== undefined) {
      const votes = parseIntToken(candLine[2]);
      const rawLabel = candLine[1].trim();
      if (
        votes !== null &&
        !/^(?:precinct|total|cast\s+votes|times\s+counted|registered|ballots|under\s*votes|over\s*votes|turnout)/iu.test(
          rawLabel,
        )
      ) {
        const split = splitMiCandidatePartyLabel(rawLabel);
        const key = `${split.name.toLowerCase()}|${split.rawPartyCode ?? ''}`;
        active.candidateTotals.set(key, {
          name: split.name,
          rawPartyCode: split.rawPartyCode,
          votes,
          writeIn: split.writeIn,
        });
        active.sawCastVotesColumn = true;
      }
    }
  }

  if (active !== null) finalize(active);
  return { contests, withheld, skippedOverflowPages };
}

export type MiTownshipTermReconciliationStatus =
  'active_regular_winner' | 'replaced_by_partial_winner' | 'held_subsequent_partial_term';

export type MiTownshipTermReconciliation = {
  readonly county: string;
  readonly township: string;
  readonly role: MiTownshipContestRecord['role'];
  readonly status: MiTownshipTermReconciliationStatus;
  readonly regularElectionDate: string;
  readonly partialElectionDate: string | null;
  readonly partialTermEnd: string | null;
  readonly regularLeaders: readonly MiPartyVoteLine[];
  readonly partialLeaders: readonly MiPartyVoteLine[];
  /** True when a single-seat partial replacement changed the party line (replacement, never a personal switch). */
  readonly partyChangedByReplacement: boolean;
};

/**
 * Reconciles regular-cycle Michigan township leaders against subsequent partial-term contests:
 * - Preserves full-term and partial-term records separately;
 * - For multi-seat trustee boards with a later partial-term election, holds prior regular leaders
 *   until vacancy/organization minutes identify which seat changed rather than dropping the board;
 * - For single-seat roles (supervisor, clerk, treasurer), marks replacement separately so a
 *   different-party winner is recorded as winner replacement, never as a personal party switch.
 */
export function reconcileMiTownshipPartialTerms(
  regularContests: readonly MiTownshipContestRecord[],
  partialContests: readonly MiTownshipContestRecord[],
): readonly MiTownshipTermReconciliation[] {
  const partialByGroup = new Map<string, MiTownshipContestRecord>();
  for (const partial of partialContests) {
    if (!partial.isPartialTerm) continue;
    const key = `${partial.county.toLowerCase()}|${partial.township.toLowerCase()}|${partial.role}`;
    partialByGroup.set(key, partial);
  }

  return regularContests.map((reg) => {
    const key = `${reg.county.toLowerCase()}|${reg.township.toLowerCase()}|${reg.role}`;
    const partial = partialByGroup.get(key) ?? null;
    const regularLeaders = reg.candidates.filter((c) => c.isLeader);
    const partialLeaders = partial ? partial.candidates.filter((c) => c.isLeader) : [];

    if (partial === null) {
      return {
        county: reg.county,
        township: reg.township,
        role: reg.role,
        status: 'active_regular_winner',
        regularElectionDate: reg.electionDate,
        partialElectionDate: null,
        partialTermEnd: null,
        regularLeaders,
        partialLeaders: [],
        partyChangedByReplacement: false,
      };
    }

    if (reg.role === 'trustee' || (reg.magnitude !== null && reg.magnitude > 1)) {
      return {
        county: reg.county,
        township: reg.township,
        role: reg.role,
        status: 'held_subsequent_partial_term',
        regularElectionDate: reg.electionDate,
        partialElectionDate: partial.electionDate,
        partialTermEnd: partial.partialTermEnd,
        regularLeaders,
        partialLeaders,
        partyChangedByReplacement: false,
      };
    }

    const prevLeader = regularLeaders[0];
    const nextLeader = partialLeaders[0];
    const partyChangedByReplacement =
      prevLeader !== undefined &&
      nextLeader !== undefined &&
      prevLeader.name.toLowerCase() !== nextLeader.name.toLowerCase() &&
      prevLeader.rawPartyCode !== null &&
      nextLeader.rawPartyCode !== null &&
      prevLeader.rawPartyCode !== nextLeader.rawPartyCode;

    return {
      county: reg.county,
      township: reg.township,
      role: reg.role,
      status: 'replaced_by_partial_winner',
      regularElectionDate: reg.electionDate,
      partialElectionDate: partial.electionDate,
      partialTermEnd: partial.partialTermEnd,
      regularLeaders,
      partialLeaders,
      partyChangedByReplacement,
    };
  });
}

// --- Tuscola County Combined Certificates & Elected District Libraries ---------------------------

export type MiTuscolaLibraryRule = {
  readonly censusKey: string;
  readonly slug: string;
  readonly name: string;
  readonly boardSize: 7;
  readonly termYears: 4;
  readonly electionMethod: 'elected_at_large';
  readonly termStartRule: 'january_organizational_meeting' | 'january_1';
  readonly autoPromoteJan1: boolean;
  readonly partialTermEnd: string | null;
};

/**
 * Documented elected district library boards in Tuscola County with distinct statutory/policy
 * start rules (Millington-Arbela begins at the January organizational meeting; Caro begins Jan 1).
 */
export const MI_TUSCOLA_ELECTED_LIBRARIES: readonly MiTuscolaLibraryRule[] = Object.freeze([
  {
    censusKey: 'census:217058',
    slug: 'mi-millington-arbela-district-library',
    name: 'Millington-Arbela District Library',
    boardSize: 7,
    termYears: 4,
    electionMethod: 'elected_at_large',
    termStartRule: 'january_organizational_meeting',
    autoPromoteJan1: false,
    partialTermEnd: null,
  },
  {
    censusKey: 'census:195492',
    slug: 'mi-caro-district-library',
    name: 'Caro Area District Library',
    boardSize: 7,
    termYears: 4,
    electionMethod: 'elected_at_large',
    termStartRule: 'january_1',
    autoPromoteJan1: true,
    partialTermEnd: '2028-12-31',
  },
]);

export type TuscolaCandidateSlice = {
  readonly name: string;
  readonly writeIn: boolean;
  /** County subtotal per participating county; `0` is stated zero data, `null` is unknown/missing. */
  readonly countyVotes: Readonly<Record<string, number | null>>;
  readonly combinedVotes: number;
};

export type TuscolaCombinedContestInput = {
  readonly contestKey: string;
  readonly jurisdictionName: string;
  readonly officeRole: string;
  readonly electionDate: string;
  readonly certificationDate: string | null;
  readonly observedDate: string;
  readonly filenameDate: string | null;
  readonly isPartialTerm: boolean;
  readonly partialTermEnd: string | null;
  readonly voteFor: number;
  readonly expectedCounties: readonly string[];
  readonly candidates: readonly TuscolaCandidateSlice[];
  readonly unresolvedWriteIns: number | null;
  readonly printedTotalVotes: number | null;
  /** Optional second official source totals by candidate name (for disagreement detection). */
  readonly alternateOfficialTotals?: Readonly<Record<string, number>> | undefined;
};

export type TuscolaCombinedContestStatus =
  | 'verified'
  | 'held_missing_county'
  | 'held_arithmetic_mismatch'
  | 'held_source_disagreement'
  | 'held_no_regular_filer_unresolved';

export type TuscolaCombinedContestResult = {
  readonly contestKey: string;
  readonly jurisdictionName: string;
  readonly officeRole: string;
  readonly electionDate: string;
  readonly certificationDate: string | null;
  readonly observedDate: string;
  readonly filenameDate: string | null;
  readonly isPartialTerm: boolean;
  readonly partialTermEnd: string | null;
  readonly voteFor: number;
  readonly partisan: false;
  readonly status: TuscolaCombinedContestStatus;
  readonly missingCounties: readonly string[];
  readonly zeroVoteCounties: readonly string[];
  readonly namedVoteSum: number;
  readonly unresolvedWriteIns: number | null;
  readonly disagreements: readonly {
    readonly candidate: string;
    readonly primaryVotes: number;
    readonly alternateVotes: number;
  }[];
  readonly winners: readonly {
    readonly name: string;
    readonly votes: number;
    readonly writeIn: boolean;
  }[];
};

/**
 * Reconciles a Tuscola County combined certificate slice across three strict layers:
 * county subtotals (explicit `0` as data vs `null` as missing), aggregate unresolved write-ins,
 * and combined multi-county totals. Holds contests on missing counties, arithmetic mismatches,
 * cross-file official disagreements (never inventing a residual bucket), or zero regular filers
 * with unresolved write-in marks, while admitting declared named write-ins cleanly.
 */
export function reconcileTuscolaCountySplits(
  input: TuscolaCombinedContestInput,
): TuscolaCombinedContestResult {
  const missingCounties: string[] = [];
  const zeroVoteCounties: string[] = [];

  for (const county of input.expectedCounties) {
    if (input.candidates.length === 0) continue;
    const vals = input.candidates.map((c) => c.countyVotes[county]);
    if (vals.some((v) => v === undefined || v === null)) {
      missingCounties.push(county);
    } else if (vals.every((v) => v === 0)) {
      zeroVoteCounties.push(county);
    }
  }

  const namedVoteSum = input.candidates.reduce((sum, c) => sum + c.combinedVotes, 0);

  // Layer 1 check: each candidate's county subtotals must sum to its combined total.
  let arithmeticOk = true;
  if (missingCounties.length === 0) {
    for (const cand of input.candidates) {
      const countySum = input.expectedCounties.reduce(
        (sum, county) => sum + (cand.countyVotes[county] ?? 0),
        0,
      );
      if (countySum !== cand.combinedVotes) {
        arithmeticOk = false;
      }
    }
  }

  // Layer 2 & 3 check: named sum + unresolved write-ins must equal printedTotalVotes when printed.
  if (input.printedTotalVotes !== null) {
    const unresolved = input.unresolvedWriteIns ?? 0;
    if (namedVoteSum + unresolved !== input.printedTotalVotes) {
      arithmeticOk = false;
    }
  }

  // Official two-file disagreement check (e.g. Combined Certificate vs Summary + Write-in Report).
  const disagreements: {
    readonly candidate: string;
    readonly primaryVotes: number;
    readonly alternateVotes: number;
  }[] = [];
  if (input.alternateOfficialTotals !== undefined) {
    for (const cand of input.candidates) {
      const alt = input.alternateOfficialTotals[cand.name];
      if (alt !== undefined && alt !== cand.combinedVotes) {
        disagreements.push({
          candidate: cand.name,
          primaryVotes: cand.combinedVotes,
          alternateVotes: alt,
        });
      }
    }
  }

  let status: TuscolaCombinedContestStatus = 'verified';
  if (missingCounties.length > 0) {
    status = 'held_missing_county';
  } else if (disagreements.length > 0) {
    status = 'held_source_disagreement';
  } else if (!arithmeticOk) {
    status = 'held_arithmetic_mismatch';
  } else if (input.candidates.length === 0 && (input.unresolvedWriteIns ?? 0) > 0) {
    status = 'held_no_regular_filer_unresolved';
  }

  const ranked = [...input.candidates]
    .filter((c) => c.combinedVotes > 0)
    .sort((a, b) => b.combinedVotes - a.combinedVotes || (a.name < b.name ? -1 : 1));
  const winners =
    status === 'verified'
      ? ranked.slice(0, input.voteFor).map((c) => ({
          name: c.name,
          votes: c.combinedVotes,
          writeIn: c.writeIn,
        }))
      : [];

  return {
    contestKey: input.contestKey,
    jurisdictionName: input.jurisdictionName,
    officeRole: input.officeRole,
    electionDate: input.electionDate,
    certificationDate: input.certificationDate,
    observedDate: input.observedDate,
    filenameDate: input.filenameDate,
    isPartialTerm: input.isPartialTerm,
    partialTermEnd: input.partialTermEnd,
    voteFor: input.voteFor,
    partisan: false,
    status,
    missingCounties,
    zeroVoteCounties,
    namedVoteSum,
    unresolvedWriteIns: input.unresolvedWriteIns,
    disagreements,
    winners,
  };
}

// --- Marquette County 2022-2026 Election Archive -------------------------------------------------

const MARQUETTE_CONFIG: CiveraArchiveConfig =
  CIVERA_PUBLIC_ARCHIVES.find((a) => a.tenant === 'marquettemi') ??
  Object.freeze({
    tenant: 'marquettemi',
    state: 'MI' as const,
    jurisdiction: 'Marquette County',
    host: 'electionarchive.mqtco.org',
    version: 'v1' as const,
    newestElection: '2026-11-03',
  });

export const MARQUETTE_ELECTION_ARCHIVE = Object.freeze({
  countyFips: '26103',
  county: 'Marquette County',
  config: MARQUETTE_CONFIG,
  archiveUrl: buildCiveraV1SearchUrl(MARQUETTE_CONFIG, { yearFrom: 2022, yearTo: 2026 }),
  years: [2022, 2024, 2026] as const,
  generalDates: ['2022-11-08', '2024-11-05', '2026-11-03'] as const,
});

export type MarquetteArchiveParseResult = {
  readonly tallies: readonly ContestTally[];
  readonly withheld: readonly WithheldCanvassContest[];
};

/**
 * Parses Marquette County's 2022-2026 ElectionStats v1 HTML archive page.
 * Filters strictly by exact election date (`th.year[data-sort]`) or 2022-2026 year range,
 * excludes primaries by default so August nominees never appear as general election winners,
 * and holds any city contest that prints no seat count.
 */
export function parseMarquetteArchiveHtml(
  html: string,
  options?: {
    readonly date?: string | undefined;
    readonly yearFrom?: number | undefined;
    readonly yearTo?: number | undefined;
    readonly excludePrimaries?: boolean | undefined;
    readonly holdCityWithoutVoteFor?: boolean | undefined;
  },
): MarquetteArchiveParseResult {
  const parsed = parseCiveraV1Html(MARQUETTE_ELECTION_ARCHIVE.config, html, {
    date: options?.date,
    yearFrom: options?.date === undefined ? (options?.yearFrom ?? 2022) : undefined,
    yearTo: options?.date === undefined ? (options?.yearTo ?? 2026) : undefined,
    excludePrimaries: options?.excludePrimaries ?? true,
  });

  const holdCity = options?.holdCityWithoutVoteFor ?? true;
  const tallies: ContestTally[] = [];
  const withheld: WithheldCanvassContest[] = [];

  for (const tally of parsed) {
    const combinedTitle =
      tally.districtText !== null
        ? `${tally.contestName} ${tally.districtText}`
        : tally.contestName;
    if (holdCity && tally.magnitude === null && isCityContestTitle(combinedTitle)) {
      const computedTotalVotes =
        tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags: { unexpired: false, shortTerm: false, special: false },
        printedTotalVotes: computedTotalVotes,
        computedTotalVotes,
        delta: 0,
        verification: 'withheld_missing_vote_for',
        tally,
      });
      continue;
    }
    tallies.push(tally);
  }

  return { tallies, withheld };
}

// --- Multi-County Michigan School District Aggregation -------------------------------------------

export type MiMultiCountySchoolRegistration = {
  /** Normalized district identifier (e.g. `alpena-public-schools-full`). */
  readonly contestKey: string;
  readonly districtName: string;
  readonly electionDate: string;
  /** Full list of Michigan counties that must report before any winner is named. */
  readonly expectedCounties: readonly string[];
  readonly canonicalContestName?: string | undefined;
};

export type RankedContestWinner = {
  readonly name: string;
  readonly partyText: string | null;
  readonly votes: number;
  readonly writeIn: boolean;
};

export type WinnerSelectionResult =
  | {
      readonly status: 'resolved';
      readonly seats: number;
      readonly winners: readonly RankedContestWinner[];
    }
  | {
      readonly status:
        'held_no_vote_for' | 'held_boundary_tie' | 'held_no_votes' | 'held_unresolved_write_in';
      readonly seats: number | null;
      readonly winners: readonly [];
    };

/**
 * Normalizes a Michigan school board contest title into a canonical district + term-kind key so
 * county-specific phrasing differences ("Local School District Board Member for Alpena Public
 * Schools" vs "Alpena Public Schools Board Member (Vote for 3)") combine cleanly while full-term
 * and partial-term contests stay separate.
 */
export function normalizeMiSchoolContestKey(
  contestName: string,
  flags?: Pick<CanvassContestFlags, 'unexpired' | 'shortTerm'>,
): string {
  const isPartial =
    flags?.unexpired === true ||
    flags?.shortTerm === true ||
    /\b(?:partial\s+term|unexpired|to\s+fill\s+(?:a\s+)?vacancy|short\s+term)\b/iu.test(
      contestName,
    );
  const cleaned = stripOhMiTermQualifiers(stripVoteForClause(contestName))
    .replace(/\bnon-?partisan\b/giu, '')
    .replace(
      /^(?:(?:local\s+)?school\s+district\s+|school\s+|sch\.?\s+)?(?:board(?:\s+of\s+education)?\s+member|bd\.?\s+member|brd\.?\s+mem\.?|board\s+trustee)(?:\s+for)?\s+/iu,
      '',
    )
    .replace(
      /\s+(?:(?:school|sch\.?)\s+)?(?:board\s+member|board\s+of\s+education(?:\s+(?:member|trustee))?|brd\.?\s+mem\.?|trustee)$/iu,
      '',
    )
    .replace(/^(?:school\s+district\s+of\s+the\s+city\s+of|school\s+district\s+of)\s+/iu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return `${cleaned}|${isPartial ? 'partial' : 'full'}`;
}

/**
 * Selects top-N winners strictly from a complete `ContestTally`.
 * Holds contests lacking a `Vote for N` count (`magnitude === null`), contests with zero votes,
 * contests where unresolved write-ins (`writeInTotal`) reach or exceed the top candidate's or
 * seat-cutoff candidate's votes (checking ALL candidates including write-ins), and contests with
 * an exact tie at the seat cutoff boundary.
 */
export function selectContestWinners(tally: ContestTally): WinnerSelectionResult {
  if (tally.magnitude === null || tally.magnitude < 1) {
    return { status: 'held_no_vote_for', seats: null, winners: [] };
  }
  const ranked = [...tally.candidates]
    .filter((c) => c.votes > 0)
    .sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (ranked.length === 0) {
    return { status: 'held_no_votes', seats: tally.magnitude, winners: [] };
  }
  const seats = tally.magnitude;
  const topCandidateVotes = ranked[0]?.votes ?? 0;
  const cutoffWinnerVotes = ranked[Math.min(seats, ranked.length) - 1]?.votes ?? 0;
  if (
    tally.writeInTotal > 0 &&
    (tally.writeInTotal >= topCandidateVotes || tally.writeInTotal >= cutoffWinnerVotes)
  ) {
    return { status: 'held_unresolved_write_in', seats, winners: [] };
  }
  if (ranked.length > seats) {
    const lastWinnerVotes = ranked[seats - 1]?.votes ?? 0;
    const firstLoserVotes = ranked[seats]?.votes ?? -1;
    if (lastWinnerVotes === firstLoserVotes) {
      return { status: 'held_boundary_tie', seats, winners: [] };
    }
  }
  return {
    status: 'resolved',
    seats,
    winners: ranked.slice(0, seats).map((c) => ({
      name: c.name,
      partyText: c.partyText,
      votes: c.votes,
      writeIn: c.writeIn,
    })),
  };
}

/**
 * Aggregates multi-county Michigan school district contests across participating counties.
 * Holds any multi-county district while any county is missing, sums all county tallies once
 * complete, and computes winners only from the combined cross-county totals.
 */
export class MiMultiCountySchoolAggregator {
  private readonly inner = new CrossCountyContestAggregator();

  registerDistrict(spec: MiMultiCountySchoolRegistration): void {
    this.inner.register({
      contestKey: spec.contestKey,
      electionDate: spec.electionDate,
      expectedCounties: spec.expectedCounties,
      canonicalContestName: spec.canonicalContestName ?? `${spec.districtName} Board Member`,
      districtText: spec.districtName,
    });
  }

  addCountyTally(input: {
    readonly electionDate: string;
    readonly contestKey: string;
    readonly county: string;
    readonly tally: ContestTally;
  }): void {
    this.inner.addCountyTally(input);
  }

  resolve(
    electionDate: string,
    contestKey: string,
  ):
    | Extract<CrossCountyContestStatus, { readonly status: 'pending_counties' }>
    | (Extract<CrossCountyContestStatus, { readonly status: 'complete' }> & {
        readonly winnerSelection: WinnerSelectionResult;
      }) {
    const status = this.inner.resolve(electionDate, contestKey);
    if (status.status === 'pending_counties') return status;
    return {
      ...status,
      winnerSelection: selectContestWinners(status.tally),
    };
  }

  completedTallies(): readonly ContestTally[] {
    return this.inner.completedTallies();
  }
}

// --- StateResultsSource Adapters (County PDFs & Marquette Archive) -------------------------------

type MiPdfDownloadTarget = {
  readonly countyFips: string;
  readonly county: string;
  readonly slug: string;
  readonly date: string;
  readonly url: string;
  readonly official: boolean;
};

function allVerifiedMiPdfTargets(): readonly MiPdfDownloadTarget[] {
  const targets: MiPdfDownloadTarget[] = [];
  for (const { entry, file } of verifiedMiCountyFiles()) {
    // Skip HTML archive entries (such as Washtenaw ElectionStats v1) on the PDF source.
    if (file.format === 'county_pdf' && !/\.pdf(?:$|\?)/iu.test(file.url)) continue;
    targets.push({
      countyFips: entry.countyFips,
      county: entry.county,
      slug: entry.slug,
      date: file.electionDate,
      url: file.url,
      official: true,
    });
  }
  for (const muni of MI_ODD_YEAR_MUNICIPAL_PDFS) {
    if (!muni.official) continue;
    targets.push({
      countyFips: muni.countyFips,
      county: 'Wayne County',
      slug: muni.place.toLowerCase().replace(/[^a-z0-9]+/gu, '-'),
      date: muni.electionDate,
      url: muni.url,
      official: true,
    });
  }
  return targets;
}

const MI_PDF_TARGETS: readonly MiPdfDownloadTarget[] = Object.freeze(allVerifiedMiPdfTargets());
const MI_PDF_TARGET_BY_URL: ReadonlyMap<string, MiPdfDownloadTarget> = new Map(
  MI_PDF_TARGETS.map((target) => [target.url, target]),
);
const MI_PDF_DATES: readonly string[] = Object.freeze(
  [...new Set(MI_PDF_TARGETS.map((target) => target.date))].sort(),
);

/** Returns all verified official Michigan county/municipal PDF download targets for an election date. */
export function miCountyPdfTargetsForDate(date: string): readonly MiPdfDownloadTarget[] {
  return MI_PDF_TARGETS.filter((target) => target.date === date);
}

/** Resolves a verified Michigan PDF target from a stored export's URL or FIPS-prefixed object key. */
export function miCountyPdfTargetFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
): MiPdfDownloadTarget | null {
  const byUrl = MI_PDF_TARGET_BY_URL.get(stored.url);
  if (byUrl !== undefined) return byUrl;
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(\d{5})-/u.exec(base)?.[1];
  if (fips === undefined) return null;
  return (
    MI_PDF_TARGETS.find((target) => target.countyFips === fips && target.date === stored.date) ??
    null
  );
}

/**
 * Michigan official county canvass PDF results source (`mi-county-pdfs`).
 * Downloads verified official 2022, 2024, 2025, and 2026 county/municipal canvass PDFs directly
 * from each county's own official HTTPS host, prefixes stored keys with the 5-digit county FIPS
 * for cross-county school district aggregation, enforces printed-total verification, and holds any
 * city contest whose file omits a printed `Vote for N` seat count.
 */
export const miCountyPdfResults: StateResultsSource = {
  id: MI_COUNTY_PDF_SOURCE_ID,
  state: 'MI',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(MI_PDF_DATES);
  },

  expectedExportUrls(date: string): readonly string[] {
    return miCountyPdfTargetsForDate(date).map((target) => target.url);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const targets = miCountyPdfTargetsForDate(date);
    if (targets.length === 0) return null;
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const target of targets) {
      try {
        const stored = await downloadExport(ctx, miCountyPdfResults, {
          date,
          url: target.url,
          fileName: `${target.countyFips}-${target.slug}-${date}.pdf`,
          previous,
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ResultsFetchError) {
          lastError = error;
          continue;
        }
        throw error;
      }
    }
    if (first === null && lastError !== null) {
      throw lastError;
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const target = miCountyPdfTargetFromStored(stored);
    if (target === null) {
      throw new ResultsFormatError(
        MI_COUNTY_PDF_SOURCE_ID,
        `unregistered Michigan county canvass PDF export: ${stored.url}`,
      );
    }
    const parsed = await parseMiCountyCanvassPdf(raw, { county: target.county });
    return parsed.tallies;
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const parsed = await parseMiCountyCanvassPdf(raw, { county: 'Alpena County' });
    return parsed.tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const target = miCountyPdfTargetFromStored(stored);
      if (target === null) return false;
      const parsed = await parseMiCountyCanvassPdf(raw, { county: target.county });
      if (parsed.tallies.length === 0 || !parsed.certification.accepted) {
        return false;
      }
      return parsed.certification.certified || target.official;
    } catch {
      return false;
    }
  },
};

const MARQUETTE_DATES: readonly string[] = Object.freeze([
  ...MARQUETTE_ELECTION_ARCHIVE.generalDates,
]);

/**
 * Marquette County official ElectionStats v1 archive source (`mi-marquette-archive`, 2022–2026).
 * Reads certified November general elections strictly by `th.year[data-sort]` election date,
 * excludes August primaries, holds city contests that omit a printed seat count, and participates
 * in cross-county school district vote aggregation under FIPS `26103`.
 */
export const miMarquetteArchiveResults: StateResultsSource = {
  id: MI_MARQUETTE_ARCHIVE_SOURCE_ID,
  state: 'MI',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(MARQUETTE_DATES);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (!MARQUETTE_DATES.includes(date)) return null;
    const year = Number(date.slice(0, 4));
    const url = buildCiveraV1SearchUrl(MARQUETTE_ELECTION_ARCHIVE.config, {
      yearFrom: year,
      yearTo: year,
    });
    return downloadExport(ctx, miMarquetteArchiveResults, {
      date,
      url,
      fileName: `${MARQUETTE_ELECTION_ARCHIVE.countyFips}-marquette-${date}.html`,
      previous,
    });
  },

  parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const html = new TextDecoder('utf-8').decode(raw);
    const parsed = parseMarquetteArchiveHtml(html, {
      date: stored.date,
      excludePrimaries: true,
      holdCityWithoutVoteFor: true,
    });
    return Promise.resolve(parsed.tallies);
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const html = new TextDecoder('utf-8').decode(raw);
    const parsed = parseMarquetteArchiveHtml(html, {
      date,
      excludePrimaries: true,
      holdCityWithoutVoteFor: true,
    });
    return Promise.resolve(parsed.tallies);
  },

  certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const html = new TextDecoder('utf-8').decode(raw);
      const parsed = parseMarquetteArchiveHtml(html, {
        date: stored.date,
        excludePrimaries: true,
        holdCityWithoutVoteFor: true,
      });
      return Promise.resolve(parsed.tallies.length > 0);
    } catch {
      return Promise.resolve(false);
    }
  },
};
