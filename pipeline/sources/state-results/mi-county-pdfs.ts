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
  readonly note?: string | undefined;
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
    },
  },
  {
    countyFips: '26011',
    county: 'Arenac County',
    slug: 'arenac',
    clerkUrl: 'https://www.arenaccountymi.gov/docs/Clerk/Election',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26013',
    county: 'Baraga County',
    slug: 'baraga',
    clerkUrl: 'https://www.baragacounty.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26015',
    county: 'Barry County',
    slug: 'barry',
    clerkUrl: 'https://www.barrycounty.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26017',
    county: 'Bay County',
    slug: 'bay',
    clerkUrl: 'https://www.baycountymi.gov/departments/clerk/elections/election_results.php',
    format: 'ess_electionware',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26019',
    county: 'Benzie County',
    slug: 'benzie',
    clerkUrl: 'https://www.benzieco.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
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
    files: {},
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
    },
  },
  {
    countyFips: '26033',
    county: 'Chippewa County',
    slug: 'chippewa',
    clerkUrl: 'https://www.chippewacountymi.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26037',
    county: 'Clinton County',
    slug: 'clinton',
    clerkUrl: 'https://www.clinton-county.org/1165/Precinct-Delegates',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26039',
    county: 'Crawford County',
    slug: 'crawford',
    clerkUrl: 'https://crawfordco.org/',
    format: 'county_pdf',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26043',
    county: 'Dickinson County',
    slug: 'dickinson',
    clerkUrl: 'https://www.dickinsoncountymi.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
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
    },
  },
  {
    countyFips: '26061',
    county: 'Houghton County',
    slug: 'houghton',
    clerkUrl: 'https://www.houghtoncounty.net/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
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
    files: {},
  },
  {
    countyFips: '26083',
    county: 'Keweenaw County',
    slug: 'keweenaw',
    clerkUrl: 'https://www.keweenawcountyonline.org/',
    format: 'scan',
    accessStatus: 'scan_ocr_needed',
    files: {},
  },
  {
    countyFips: '26087',
    county: 'Lapeer County',
    slug: 'lapeer',
    clerkUrl:
      'https://www.lapeercountymi.gov/departments/clerk/election___voter_information/election_results.php',
    format: 'scan',
    accessStatus: 'scan_ocr_needed',
    files: {},
  },
  {
    countyFips: '26091',
    county: 'Lenawee County',
    slug: 'lenawee',
    clerkUrl: 'https://www.electionlenawee.com/past-election-results/2026/',
    format: 'dominion_summary',
    accessStatus: 'open',
    files: {},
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
    },
  },
  {
    countyFips: '26101',
    county: 'Manistee County',
    slug: 'manistee',
    clerkUrl: 'https://www.manisteecountymi.gov/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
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
    files: {},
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
    },
  },
  {
    countyFips: '26113',
    county: 'Missaukee County',
    slug: 'missaukee',
    clerkUrl: 'https://www.missaukee.org/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26117',
    county: 'Montcalm County',
    slug: 'montcalm',
    clerkUrl: 'https://www.montcalm.us/955/August-4-2026-Election-Results',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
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
    files: {},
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
    },
  },
  {
    countyFips: '26129',
    county: 'Ogemaw County',
    slug: 'ogemaw',
    clerkUrl: 'https://www.ogemawcountymi.gov/',
    format: 'scan',
    accessStatus: 'scan_ocr_needed',
    files: {},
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
    files: {},
  },
  {
    countyFips: '26151',
    county: 'Sanilac County',
    slug: 'sanilac',
    clerkUrl: 'https://www.sanilaccounty.net/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
  },
  {
    countyFips: '26153',
    county: 'Schoolcraft County',
    slug: 'schoolcraft',
    clerkUrl: 'https://www.schoolcraftcounty.net/',
    format: 'dominion_sov',
    accessStatus: 'open',
    files: {},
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
      if (file !== undefined && file.verified && file.format !== 'scan') {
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
      readonly status: 'held_no_vote_for' | 'held_boundary_tie' | 'held_no_votes';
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
 * and contests with an exact tie at the seat cutoff boundary.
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
