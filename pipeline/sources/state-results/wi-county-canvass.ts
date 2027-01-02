// Wisconsin county Board of Canvassers election results reader (`wi-county-canvass`).
//
// Reads official county canvass summary statements (WEC Board of Canvassers Summary Statement PDFs,
// ES&S Electionware / Dominion summary PDFs, county HTML tables, and CSV exports) for November 3,
// 2026 Wisconsin county constitutional officers whose 4-year terms begin January 4, 2027
// (Wis. Stat. § 59.20(2)(b), (2)(bm)): Sheriff (72 counties), Clerk of Circuit Court (72 counties),
// and Coroner (20 active elected-coroner counties for 2027-2030).
//
// Enforces a strict content-based official/canvass guard: ANY file whose text prints `UNOFFICIAL`
// (or preliminary/draft/pre-canvass markers) is rejected regardless of filename or URL — even when
// a county names an unofficial file `CANVASSED` (e.g. Marquette County). Personal contact info
// (emails, phone numbers, street addresses, ZIP codes) is stripped before parsing.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  extractCanvassPdfLines,
  normalizePartyCode,
  stripVoteForClause,
} from './county-canvass-pdf.ts';
import { OcrScanTracker, OcrToolUnavailableError, isMissingBinaryError } from './oh-county-ocr.ts';
import type { OcrExecFileFn, OcrScanStats } from './oh-county-ocr.ts';
import { ContestAccumulator, cleanCell, decodeText, sortTallies } from './read.ts';
import { downloadExport, listStoredExports } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const execFileAsync = promisify(execFile);

export const WI_CANVASS_SOURCE_ID = 'wi-county-canvass' as const;
export const SOURCE_IDS = [WI_CANVASS_SOURCE_ID] as const;

export const WI_CANVASS_ELECTION_DATE = '2026-11-03' as const;
export const WI_TERM_START_DATE = '2027-01-04' as const;

export type WiCountyOfficeKey = 'sheriff' | 'clerk-of-circuit-court' | 'coroner';
export type WiCanvassFormat = 'pdf' | 'html' | 'csv' | 'text';

export type WiCountyRef = {
  readonly fips: string;
  readonly county: string;
};

/** All 72 Wisconsin counties with 5-digit FIPS codes and canonical Census names. */
export const WI_COUNTIES: readonly WiCountyRef[] = Object.freeze([
  { fips: '55001', county: 'Adams County' },
  { fips: '55003', county: 'Ashland County' },
  { fips: '55005', county: 'Barron County' },
  { fips: '55007', county: 'Bayfield County' },
  { fips: '55009', county: 'Brown County' },
  { fips: '55011', county: 'Buffalo County' },
  { fips: '55013', county: 'Burnett County' },
  { fips: '55015', county: 'Calumet County' },
  { fips: '55017', county: 'Chippewa County' },
  { fips: '55019', county: 'Clark County' },
  { fips: '55021', county: 'Columbia County' },
  { fips: '55023', county: 'Crawford County' },
  { fips: '55025', county: 'Dane County' },
  { fips: '55027', county: 'Dodge County' },
  { fips: '55029', county: 'Door County' },
  { fips: '55031', county: 'Douglas County' },
  { fips: '55033', county: 'Dunn County' },
  { fips: '55035', county: 'Eau Claire County' },
  { fips: '55037', county: 'Florence County' },
  { fips: '55039', county: 'Fond du Lac County' },
  { fips: '55041', county: 'Forest County' },
  { fips: '55043', county: 'Grant County' },
  { fips: '55045', county: 'Green County' },
  { fips: '55047', county: 'Green Lake County' },
  { fips: '55049', county: 'Iowa County' },
  { fips: '55051', county: 'Iron County' },
  { fips: '55053', county: 'Jackson County' },
  { fips: '55055', county: 'Jefferson County' },
  { fips: '55057', county: 'Juneau County' },
  { fips: '55059', county: 'Kenosha County' },
  { fips: '55061', county: 'Kewaunee County' },
  { fips: '55063', county: 'La Crosse County' },
  { fips: '55065', county: 'Lafayette County' },
  { fips: '55067', county: 'Langlade County' },
  { fips: '55069', county: 'Lincoln County' },
  { fips: '55071', county: 'Manitowoc County' },
  { fips: '55073', county: 'Marathon County' },
  { fips: '55075', county: 'Marinette County' },
  { fips: '55077', county: 'Marquette County' },
  { fips: '55078', county: 'Menominee County' },
  { fips: '55079', county: 'Milwaukee County' },
  { fips: '55081', county: 'Monroe County' },
  { fips: '55083', county: 'Oconto County' },
  { fips: '55085', county: 'Oneida County' },
  { fips: '55087', county: 'Outagamie County' },
  { fips: '55089', county: 'Ozaukee County' },
  { fips: '55091', county: 'Pepin County' },
  { fips: '55093', county: 'Pierce County' },
  { fips: '55095', county: 'Polk County' },
  { fips: '55097', county: 'Portage County' },
  { fips: '55099', county: 'Price County' },
  { fips: '55101', county: 'Racine County' },
  { fips: '55103', county: 'Richland County' },
  { fips: '55105', county: 'Rock County' },
  { fips: '55107', county: 'Rusk County' },
  { fips: '55109', county: 'St. Croix County' },
  { fips: '55111', county: 'Sauk County' },
  { fips: '55113', county: 'Sawyer County' },
  { fips: '55115', county: 'Shawano County' },
  { fips: '55117', county: 'Sheboygan County' },
  { fips: '55119', county: 'Taylor County' },
  { fips: '55121', county: 'Trempealeau County' },
  { fips: '55123', county: 'Vernon County' },
  { fips: '55125', county: 'Vilas County' },
  { fips: '55127', county: 'Walworth County' },
  { fips: '55129', county: 'Washburn County' },
  { fips: '55131', county: 'Washington County' },
  { fips: '55133', county: 'Waukesha County' },
  { fips: '55135', county: 'Waupaca County' },
  { fips: '55137', county: 'Waushara County' },
  { fips: '55139', county: 'Winnebago County' },
  { fips: '55141', county: 'Wood County' },
]);

export type WiCountyCanvassSource = {
  readonly fips: string;
  readonly county: string;
  readonly censusKey: string;
  readonly directCanvassUrl: string | null;
  readonly indexPageUrl: string | null;
  readonly formatHint: 'pdf' | 'html' | 'csv' | 'page' | 'api';
  readonly knownScan?: boolean;
  readonly knownUnofficialTrap?: boolean;
  readonly separateReader?: 'wi-dane-results';
};

/**
 * Verified Wisconsin county clerk election canvass URLs and index pages cataloged for the
 * November 3, 2026 general election. Non-government third-party news pages are omitted.
 */
export const WI_COUNTY_CANVASS_CATALOG: readonly WiCountyCanvassSource[] = Object.freeze([
  {
    fips: '55005',
    county: 'Barron County',
    censusKey: 'census:177052',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.co.barron.wi.us/elections_2026_11.cfm?categoryID=1',
    formatHint: 'html',
  },
  {
    fips: '55007',
    county: 'Bayfield County',
    censusKey: 'census:115021',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.bayfieldcounty.wi.gov/1527/2026-Election-Results',
    formatHint: 'page',
  },
  {
    fips: '55009',
    county: 'Brown County',
    censusKey: 'census:136501',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.browncountywi.gov/departments/county-clerk/elections/',
    formatHint: 'pdf',
  },
  {
    fips: '55011',
    county: 'Buffalo County',
    censusKey: 'census:177053',
    directCanvassUrl:
      'https://www.buffalocountywi.gov/wp-content/uploads/November-2026-Tabular-Statement-of-Votes-Cast-Website-7.pdf',
    indexPageUrl:
      'https://www.buffalocountywi.gov/departments/county-clerk/elections/election-results/',
    formatHint: 'pdf',
  },
  {
    fips: '55013',
    county: 'Burnett County',
    censusKey: 'census:194207',
    directCanvassUrl: 'https://www.burnettcountywi.gov/DocumentCenter/View/18860/Canvass-Results',
    indexPageUrl: 'https://www.burnettcountywi.gov/732/Burnett-County-Election-Results',
    formatHint: 'pdf',
    knownScan: true,
  },
  {
    fips: '55015',
    county: 'Calumet County',
    censusKey: 'census:115023',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.calumetcounty.org/1084/Previous-Election-Results',
    formatHint: 'page',
  },
  {
    fips: '55017',
    county: 'Chippewa County',
    censusKey: 'census:184231',
    directCanvassUrl:
      'https://www.chippewacountywi.gov/DocumentCenter/View/5210/Final-2026-General-Election-PDF',
    indexPageUrl: 'https://www.chippewacountywi.gov/241/Election-Results',
    formatHint: 'pdf',
  },
  {
    fips: '55019',
    county: 'Clark County',
    censusKey: 'census:177054',
    directCanvassUrl: null,
    indexPageUrl: 'https://filecloud.co.clark.wi.us/url/elections',
    formatHint: 'page',
  },
  {
    fips: '55021',
    county: 'Columbia County',
    censusKey: 'census:177055',
    directCanvassUrl: null,
    indexPageUrl:
      'https://www.co.columbia.wi.us/columbiacounty/countyclerk/County-Clerk-Home/Election-Voter-Information/Election-Return-Results',
    formatHint: 'page',
  },
  {
    fips: '55023',
    county: 'Crawford County',
    censusKey: 'census:136502',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.crawfordcountywi.gov/electionresults',
    formatHint: 'page',
  },
  {
    fips: '55025',
    county: 'Dane County',
    censusKey: 'census:177056',
    directCanvassUrl: null,
    indexPageUrl: 'https://api.danecounty.gov/api/v1/elections/list',
    formatHint: 'api',
    separateReader: 'wi-dane-results',
  },
  {
    fips: '55029',
    county: 'Door County',
    censusKey: 'census:115024',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.co.door.wi.gov/253/Election-Results',
    formatHint: 'page',
  },
  {
    fips: '55031',
    county: 'Douglas County',
    censusKey: 'census:177058',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.douglascountywi.gov/1237/Election-Results',
    formatHint: 'page',
  },
  {
    fips: '55033',
    county: 'Dunn County',
    censusKey: 'census:177059',
    directCanvassUrl:
      'https://dunncountywi.govoffice2.com/vertical/Sites/%7B97C2FC1A-69D7-4F5C-BA23-79B5C833BED5%7D/uploads/Dunn_County_-_November_3_2026_Geneal_Election_Official_Results.pdf',
    indexPageUrl: null,
    formatHint: 'pdf',
    knownScan: true,
  },
  {
    fips: '55035',
    county: 'Eau Claire County',
    censusKey: 'census:136503',
    directCanvassUrl:
      'https://cms2.revize.com/revize/eauclairecountywi/Documents/Departments/Elected%20Offices/County%20Clerk/Elections/Election%20Results/EauClaireFinalCanvasCertifcation04012025.pdf',
    indexPageUrl:
      'https://www.eauclairecounty.gov/departments/county_clerk/elections/election_results',
    formatHint: 'pdf',
  },
  {
    fips: '55037',
    county: 'Florence County',
    censusKey: 'census:177060',
    directCanvassUrl: null,
    indexPageUrl: null,
    formatHint: 'pdf',
  },
  {
    fips: '55041',
    county: 'Forest County',
    censusKey: 'census:136504',
    directCanvassUrl: null,
    indexPageUrl: 'https://co.forest.wi.gov/elections-1',
    formatHint: 'page',
  },
  {
    fips: '55043',
    county: 'Grant County',
    censusKey: 'census:115026',
    directCanvassUrl:
      'https://gcinternetwebsite.co.grant.wi.gov/wp-content/uploads/simple-file-list/Elections/Results/2026/Official-Results-11-03-2026.pdf',
    indexPageUrl:
      'https://gcinternetwebsite.co.grant.wi.gov/elections/?eeFolder=Results&eeListID=5&ee=1',
    formatHint: 'pdf',
  },
  {
    fips: '55045',
    county: 'Green County',
    censusKey: 'census:194208',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.greencountywi.org/355/Election-Results',
    formatHint: 'page',
  },
  {
    fips: '55049',
    county: 'Iowa County',
    censusKey: 'census:136505',
    directCanvassUrl:
      'https://www.iowacountywi.gov/media/Elections/2026%20General%20Certification%20Report.pdf',
    indexPageUrl: 'https://www.iowacountywi.gov/elections',
    formatHint: 'pdf',
  },
  {
    fips: '55051',
    county: 'Iron County',
    censusKey: 'census:115027',
    directCanvassUrl: null,
    indexPageUrl:
      'https://www.co.iron.wi.gov/DocumentCenter/View/261/20250401-Spring-Election-Results-PDF',
    formatHint: 'pdf',
  },
  {
    fips: '55053',
    county: 'Jackson County',
    censusKey: 'census:177063',
    directCanvassUrl: null,
    indexPageUrl: null,
    formatHint: 'pdf',
  },
  {
    fips: '55055',
    county: 'Jefferson County',
    censusKey: 'census:177064',
    directCanvassUrl: null,
    indexPageUrl: 'https://apps.jeffersoncountywi.gov/jc/election/results/4012025',
    formatHint: 'page',
  },
  {
    fips: '55057',
    county: 'Juneau County',
    censusKey: 'census:177065',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.co.juneau.wi.gov/Department/County%20Clerk/Election/Muni',
    formatHint: 'pdf',
  },
  {
    fips: '55059',
    county: 'Kenosha County',
    censusKey: 'census:136506',
    directCanvassUrl: null,
    indexPageUrl: 'https://apps.kenoshacounty.org/electionresults/',
    formatHint: 'page',
  },
  {
    fips: '55061',
    county: 'Kewaunee County',
    censusKey: 'census:115028',
    directCanvassUrl: 'https://www.kewauneeco.org/i/f/files/Website%20Page%2011_3_26%20FINAL.pdf',
    indexPageUrl:
      'https://www.kewauneeco.org/departments/county-clerk/elections/election-results-d7ceef1e1fae/',
    formatHint: 'pdf',
  },
  {
    fips: '55067',
    county: 'Langlade County',
    censusKey: 'census:191829',
    directCanvassUrl: null,
    indexPageUrl: null,
    formatHint: 'pdf',
  },
  {
    fips: '55069',
    county: 'Lincoln County',
    censusKey: 'census:177068',
    directCanvassUrl: null,
    indexPageUrl:
      'https://www.co.lincoln.wi.us/departments/county-clerk/election-information/election-results/',
    formatHint: 'page',
  },
  {
    fips: '55071',
    county: 'Manitowoc County',
    censusKey: 'census:177069',
    directCanvassUrl: null,
    indexPageUrl:
      'https://manitowoccountywi.gov/departments/county-clerk/election-information/election-results/',
    formatHint: 'pdf',
  },
  {
    fips: '55075',
    county: 'Marinette County',
    censusKey: 'census:211482',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.marinettecountywi.gov/departments/county-clerk/-elections-results/',
    formatHint: 'page',
  },
  {
    fips: '55077',
    county: 'Marquette County',
    censusKey: 'census:136507',
    directCanvassUrl:
      'https://www.marquettecountywi.gov/wp-content/uploads/2026/11/November-3-2026-General-Election-Results-CANVASSED.pdf',
    indexPageUrl: null,
    formatHint: 'pdf',
    knownUnofficialTrap: true,
  },
  {
    fips: '55078',
    county: 'Menominee County',
    censusKey: 'census:177070',
    directCanvassUrl:
      'https://www.co.menominee.wi.us/i/f/files/official%20Results%20for%20Menominee%20County%20%232.pdf',
    indexPageUrl: null,
    formatHint: 'pdf',
  },
  {
    fips: '55079',
    county: 'Milwaukee County',
    censusKey: 'census:136508',
    directCanvassUrl:
      'https://county.milwaukee.gov/files/county/county-clerk/Election-Commission/ElectionResultsCopy-1/2026/11-03-26-General-Election--Federal-and-State-Canvass--Official-Results.pdf',
    indexPageUrl:
      'https://county.milwaukee.gov/EN/County-Clerk/Election-Commission/Election-Results',
    formatHint: 'pdf',
  },
  {
    fips: '55083',
    county: 'Oconto County',
    censusKey: 'census:184233',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.ocontocountywi.gov/811/2026-Election-Information',
    formatHint: 'page',
  },
  {
    fips: '55085',
    county: 'Oneida County',
    censusKey: 'census:212143',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.oneidacountywi.gov/april-1-2025-election-results/',
    formatHint: 'page',
  },
  {
    fips: '55089',
    county: 'Ozaukee County',
    censusKey: 'census:136509',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.ozaukeecounty.gov/DocumentCenter/View/27126/April-7-2026---Summary',
    formatHint: 'page',
  },
  {
    fips: '55091',
    county: 'Pepin County',
    censusKey: 'census:211251',
    directCanvassUrl:
      'https://www.co.pepin.wi.us/vertical/sites/%7B379104F9-0DE8-498C-8406-82AD4E352E4A%7D/uploads/Official_Results_Report_11-03-2026_Election_Results_.pdf',
    indexPageUrl: null,
    formatHint: 'pdf',
  },
  {
    fips: '55093',
    county: 'Pierce County',
    censusKey: 'census:136510',
    directCanvassUrl: null,
    indexPageUrl:
      'https://www.co.pierce.wi.us/Document_center/Community/Department/Election/04-04-2023%20Canvass%20Worksheet%20FINAL.pdf?t=202307061549090',
    formatHint: 'pdf',
  },
  {
    fips: '55095',
    county: 'Polk County',
    censusKey: 'census:115032',
    directCanvassUrl:
      'https://www.polkcountywi.gov/Document%20_Center/Government/Elected%20Officials/County%20Clerk/Elections/Official%20Results/2026/11.3.26%20POLK%20COUNTY%20Certified%20Results.pdf?t=202611101306210',
    indexPageUrl: null,
    formatHint: 'pdf',
    knownScan: true,
  },
  {
    fips: '55097',
    county: 'Portage County',
    censusKey: 'census:136511',
    directCanvassUrl:
      'https://www.co.portage.wi.gov/DocumentCenter/View/7666/Official-Resutls---Summary-11-3-26',
    indexPageUrl: 'https://www.co.portage.wi.gov/185/Election-Results',
    formatHint: 'pdf',
  },
  {
    fips: '55105',
    county: 'Rock County',
    censusKey: 'census:177072',
    directCanvassUrl: null,
    indexPageUrl: 'https://elections.co.rock.wi.us/',
    formatHint: 'html',
  },
  {
    fips: '55107',
    county: 'Rusk County',
    censusKey: 'census:209768',
    directCanvassUrl: null,
    indexPageUrl: null,
    formatHint: 'pdf',
  },
  {
    fips: '55111',
    county: 'Sauk County',
    censusKey: 'census:177073',
    directCanvassUrl:
      'https://www.co.sauk.wi.us/sites/default/files/fileattachments/county_clerk/page/119667/2026november3officialresults.pdf',
    indexPageUrl: 'https://www.co.sauk.wi.us/countyclerk/election-candidates-results',
    formatHint: 'pdf',
    knownScan: true,
  },
  {
    fips: '55113',
    county: 'Sawyer County',
    censusKey: 'census:115034',
    directCanvassUrl:
      'https://www.sawyercounty.gov/DocumentCenter/View/83759/SawyerElectionResults-11326pdf',
    indexPageUrl: 'https://www.sawyercounty.gov/761/Previous-Election-Results',
    formatHint: 'pdf',
  },
  {
    fips: '55115',
    county: 'Shawano County',
    censusKey: 'census:209769',
    directCanvassUrl:
      'https://www.co.shawano.wi.us/i/f/files/County%20Clerk/Summary%20Statement%20and%20Certification%2011-03-2026%20Shawano%20County%20for%20Web.pdf',
    indexPageUrl: null,
    formatHint: 'pdf',
  },
  {
    fips: '55121',
    county: 'Trempealeau County',
    censusKey: 'census:115036',
    directCanvassUrl:
      'https://co.trempealeau.wi.us/Department/County%20Clerk/Election/NOVEMBER%2003%202026%20Official%20Results.pdf',
    indexPageUrl: null,
    formatHint: 'pdf',
  },
  {
    fips: '55123',
    county: 'Vernon County',
    censusKey: 'census:194209',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.vernoncountywi.gov/departments/county_clerk/2025_elections.php',
    formatHint: 'page',
  },
  {
    fips: '55125',
    county: 'Vilas County',
    censusKey: 'census:177075',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.vilascountywi.gov/residents/elections/election_results.php',
    formatHint: 'page',
  },
  {
    fips: '55127',
    county: 'Walworth County',
    censusKey: 'census:136513',
    directCanvassUrl: null,
    indexPageUrl: 'https://www.co.walworth.wi.us/199/Election-Results',
    formatHint: 'page',
  },
  {
    fips: '55129',
    county: 'Washburn County',
    censusKey: 'census:177076',
    directCanvassUrl:
      'https://co.washburn.wi.us/wp-content/uploads/2026/11/11-3-2026-November-Election-Results-OFFICIAL.pdf',
    indexPageUrl:
      'https://co.washburn.wi.us/departments/county-clerk/election-information/election-results-archive/',
    formatHint: 'pdf',
  },
  {
    fips: '55133',
    county: 'Waukesha County',
    censusKey: 'census:136514',
    directCanvassUrl: null,
    indexPageUrl: 'https://electionresults.waukeshacounty.gov/contests.aspx',
    formatHint: 'html',
  },
  {
    fips: '55135',
    county: 'Waupaca County',
    censusKey: 'census:115040',
    directCanvassUrl:
      'https://www.waupacacounty-wi.gov/County%20Clerk/Elections/2026/2026%20General%20Election%20Certified%20Results%20-%20County%20.pdf?t=20261110121908312',
    indexPageUrl:
      'https://www.waupacacounty-wi.gov/departments/government_departments/county_clerk/past_election_results.php',
    formatHint: 'pdf',
    knownScan: true,
  },
  {
    fips: '55141',
    county: 'Wood County',
    censusKey: 'census:184235',
    directCanvassUrl: null,
    indexPageUrl: 'https://elections.woodcountywi.gov/Results/History',
    formatHint: 'page',
  },
]);

const WI_COUNTY_BY_FIPS = new Map<string, WiCountyRef>(WI_COUNTIES.map((c) => [c.fips, c]));

function countyLookupKey(raw: string): string {
  return cleanCell(raw)
    .toLowerCase()
    .replace(/\bst\.?\s+/gu, 'st ')
    .replace(/\bsaint\s+/gu, 'st ')
    .replace(/\s+county$/u, '')
    .replace(/[^a-z0-9 ]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

const WI_COUNTY_BY_NAME = new Map<string, WiCountyRef>(
  WI_COUNTIES.map((c) => [countyLookupKey(c.county), c]),
);

const WI_CATALOG_BY_URL = new Map<string, WiCountyCanvassSource>();
for (const entry of WI_COUNTY_CANVASS_CATALOG) {
  if (entry.directCanvassUrl !== null) {
    WI_CATALOG_BY_URL.set(entry.directCanvassUrl, entry);
  }
}

/** Looks up any of the 72 Wisconsin counties by 5-digit FIPS (`55097`) or county name. */
export function lookupWiCounty(nameOrFips: string | null | undefined): WiCountyRef | null {
  if (nameOrFips === null || nameOrFips === undefined) return null;
  const trimmed = cleanCell(nameOrFips).trim();
  if (/^55\d{3}$/u.test(trimmed)) {
    return WI_COUNTY_BY_FIPS.get(trimmed) ?? null;
  }
  const key = countyLookupKey(trimmed);
  return key === '' ? null : (WI_COUNTY_BY_NAME.get(key) ?? null);
}

/** Resolves the Wisconsin county of a stored export from its FIPS filename prefix or URL. */
export function wiCountyFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey'>,
): WiCountyRef | null {
  const fromCatalog = WI_CATALOG_BY_URL.get(stored.url);
  if (fromCatalog !== undefined) {
    return { fips: fromCatalog.fips, county: fromCatalog.county };
  }
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fipsMatch = /^(55\d{3})(?:[-_.]|$)/u.exec(base);
  if (fipsMatch?.[1] !== undefined) {
    return WI_COUNTY_BY_FIPS.get(fipsMatch[1]) ?? null;
  }
  return null;
}

/** Detects a Wisconsin county name mentioned inside canvass header text. */
export function detectWiCountyInText(text: string): WiCountyRef | null {
  const head = text.slice(0, 4000);
  for (const ref of WI_COUNTIES) {
    const base = ref.county.replace(/\s+County$/u, '');
    const escaped = base.replace(/\./gu, '\\.?').replace(/\s+/gu, '\\s+');
    const pattern = new RegExp(
      `(?:\\b${escaped}\\s+county\\b|\\bcounty\\s+of\\s+${escaped}\\b)`,
      'iu',
    );
    if (pattern.test(head)) return ref;
  }
  return null;
}

// --- Critical Official / Board of Canvassers Guard -----------------------------------------------

export type WiCanvassOfficialReason =
  | 'certified_board_of_canvassers'
  | 'rejected_unofficial'
  | 'rejected_election_night'
  | 'missing_official_certification';

export type WiCanvassOfficialCheck = {
  readonly official: boolean;
  readonly accepted: boolean;
  readonly reason: WiCanvassOfficialReason;
  readonly certificationDate: string | null;
};

/**
 * Unofficial markers scanned across the ENTIRE document text (never trusted against filename/URL).
 * Catches the Marquette County trap where a file named `CANVASSED` prints `Unofficial` inside,
 * as well as election-night refresh disclaimers with single-f typo (`UNOFICIAL`).
 */
const UNOFFICIAL_TEXT_RE =
  /\b(?:unof+icial|semi-?official|preliminary|incomplete|draft\s+results?|not\s+official|subject\s+to\s+canvass|pre-?canvass|test\s+deck|sample\s+ballot)\b/iu;

const ELECTION_NIGHT_TEXT_RE = /\belection\s+night\b/iu;

/**
 * Explicit Board of Canvassers / Official certification markers required inside the document body
 * before `official: true` may ever be asserted.
 */
const EXPLICIT_OFFICIAL_TEXT_RE =
  /\b(?:summary\s+statement\s+of\s+the\s+(?:county\s+)?board\s+of\s+canvass(?:ers)?|certificat(?:e|ion)\s+of\s+(?:the\s+)?(?:county\s+)?board\s+of\s+canvass(?:ers)?|(?:county\s+)?board\s+of\s+canvass(?:ers)?(?:\s+(?:report|summary|certification|certificate|statement|results?|canvass))?|certificate\s+of\s+determination|(?:county\s+)?board\s+of\s+election\s+commissioners|election\s+commission[^\n]{0,60}(?:official|canvass|certified|final\s+results?)|overall\s+countywide\s+adjustments\s+to\s+final\s+results|canvass\s+adjustments|we,\s+the\s+undersigned[^\n]{0,80}(?:board\s+of\s+canvass(?:ers)?|certify|election\s+commission)|(?:do\s+)?hereby\s+certify\s+that\s+the\s+foregoing|true\s+and\s+correct\s+(?:statement|abstract|summary|tabulation|return)\s+of\s+(?:the\s+)?votes|official\s+(?:results?|summary|canvass|final|certified|statement|abstract|election\s+results?|return)|certified\s+(?:official|final|canvass|results?|statement|summary|election)|final\s+official|official\s+final)\b/iu;

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
});

function toIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const candidate = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${candidate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10) === candidate ? candidate : null;
}

/** Extracts an ISO certification/canvass date (`YYYY-MM-DD`) when explicitly stated in the text. */
export function extractWiCertificationDate(text: string): string | null {
  const datedOrdinal =
    /\b(?:dated|certified|signed)\s+(?:this\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+([A-Za-z]+),?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (datedOrdinal?.[1] && datedOrdinal[2] && datedOrdinal[3]) {
    const monthStr = MONTHS[datedOrdinal[2].toLowerCase()];
    if (monthStr !== undefined) {
      return toIsoDate(Number(datedOrdinal[3]), Number(monthStr), Number(datedOrdinal[1]));
    }
  }

  const labeledIso =
    /\b(?:certif(?:ied|ication)(?:\s+(?:date|on))?|canvass(?:ed)?(?:\s+(?:date|on))?|signed(?:\s+on)?|board\s+of\s+canvassers[^\n]{0,40}?)\s*[:–—-]?\s*(20\d{2})-(\d{2})-(\d{2})\b/iu.exec(
      text,
    );
  if (labeledIso?.[1] && labeledIso[2] && labeledIso[3]) {
    return toIsoDate(Number(labeledIso[1]), Number(labeledIso[2]), Number(labeledIso[3]));
  }

  const labeledNamed =
    /\b(?:certif(?:ied|ication)(?:\s+(?:date|on))?|canvass(?:ed)?(?:\s+(?:date|on))?|signed(?:\s+on)?)\s*[:–—-]?\s*([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (labeledNamed?.[1] && labeledNamed[2] && labeledNamed[3]) {
    const monthStr = MONTHS[labeledNamed[1].toLowerCase()];
    if (monthStr !== undefined) {
      return toIsoDate(Number(labeledNamed[3]), Number(monthStr), Number(labeledNamed[2]));
    }
  }

  const labeledUs =
    /\b(?:certif(?:ied|ication)(?:\s+(?:date|on))?|canvass(?:ed)?(?:\s+(?:date|on))?|signed(?:\s+on)?)\s*[:–—-]?\s*(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|\d{2})\b/iu.exec(
      text,
    );
  if (labeledUs?.[1] && labeledUs[2] && labeledUs[3]) {
    const rawYear = Number(labeledUs[3]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    return toIsoDate(year, Number(labeledUs[1]), Number(labeledUs[2]));
  }

  return null;
}

/**
 * Evaluates whether a Wisconsin county canvass document's FULL body text proves official Board of
 * Canvassers certification. Filename/URL strings are ignored: any `UNOFFICIAL` / preliminary marker
 * anywhere in the document body causes immediate rejection.
 */
export function evaluateWiCanvassOfficialStatus(text: string): WiCanvassOfficialCheck {
  if (UNOFFICIAL_TEXT_RE.test(text)) {
    return {
      official: false,
      accepted: false,
      reason: 'rejected_unofficial',
      certificationDate: null,
    };
  }
  const hasExplicitOfficial = EXPLICIT_OFFICIAL_TEXT_RE.test(text);
  if (ELECTION_NIGHT_TEXT_RE.test(text) && !hasExplicitOfficial) {
    return {
      official: false,
      accepted: false,
      reason: 'rejected_election_night',
      certificationDate: null,
    };
  }
  if (!hasExplicitOfficial) {
    return {
      official: false,
      accepted: false,
      reason: 'missing_official_certification',
      certificationDate: null,
    };
  }
  return {
    official: true,
    accepted: true,
    reason: 'certified_board_of_canvassers',
    certificationDate: extractWiCertificationDate(text),
  };
}

// --- Zero-PII Scrubbing --------------------------------------------------------------------------

const CONTACT_LINE_RE =
  /^(?:(?:mailing\s+|residential\s+|home\s+|street\s+)?address|residence|phone|telephone|tel|cell|mobile|fax|e-?mail|website|contact(?:\s+info(?:rmation)?)?)\s*:/iu;
const INLINE_EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const INLINE_PHONE_RE =
  /(?:(?:\+?1[-.\s])?\(\d{3}\)[-.\s]?\d{3}[-.\s]\d{4}|\b(?:\+?1[-.])?\d{3}[-.]\d{3}[-.]\d{4}\b)/gu;
const INLINE_PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+\b[^,\n]*/giu;
const INLINE_STREET_ADDR_RE =
  /\b\d{1,6}\s+[A-Za-z0-9 .'-]+\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Blvd|Boulevard|Way|Hwy|Highway|Cir(?:cle)?|Pl(?:ace)?|Trl|Trail|Pkwy|Parkway)\b\.?(?:\s*,?\s*[A-Za-z .'-]+,?\s*WI(?:\s+\d{5}(?:-\d{4})?)?)?/giu;
const INLINE_WI_ZIP_RE = /,?\s*\bWI\s+\d{5}(?:-\d{4})?\b/gu;

/** Strips personal contact information (emails, phones, street addresses, ZIPs) from a text line. */
export function stripPiiFromText(raw: string): string {
  const cleaned = cleanCell(raw).replace(/\s+/gu, ' ').trim();
  if (cleaned === '' || CONTACT_LINE_RE.test(cleaned)) return '';
  return cleaned
    .replace(INLINE_EMAIL_RE, ' ')
    .replace(INLINE_PHONE_RE, ' ')
    .replace(INLINE_PO_BOX_RE, ' ')
    .replace(INLINE_STREET_ADDR_RE, ' ')
    .replace(INLINE_WI_ZIP_RE, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/^[,;|–—-]+\s*|\s*[,;|–—-]+$/gu, '')
    .trim();
}

// --- Office Classification -----------------------------------------------------------------------

const HEADING_LEAD_PARTY_RE =
  /^(?:(?:democratic|republican|libertarian|constitution|wisconsin\s+green|green|independent|non-?partisan|dem|rep|lib|lbt|ind|con|grn|wgr|np)\s+(?:party\s+)?)+/iu;
const HEADING_TRAIL_PARTY_RE =
  /\s*\((?:democratic|republican|libertarian|constitution|wisconsin\s+green|green|independent|non-?partisan|dem|rep|lib|lbt|ind|con|grn|wgr|np|d|r|l|i)\)\s*$/iu;

const COUNTY_PREFIX_OR_SUFFIX_CLEAN = (raw: string): string =>
  stripVoteForClause(raw)
    .replace(/^(?:for\s+|office\s+of\s+(?:the\s+)?|county\s+office\s*[-–—:]\s*)/iu, '')
    .replace(HEADING_LEAD_PARTY_RE, '')
    .replace(HEADING_TRAIL_PARTY_RE, '')
    .replace(/\s*\((?:4[- ]?year\s+term|full\s+term|partisan|county)\)\s*$/iu, '')
    .replace(/\s*[-–—:]\s*(?:4[- ]?year\s+term|full\s+term)\s*$/iu, '')
    .replace(/\s+/gu, ' ')
    .replace(/[:–—-]+$/u, '')
    .trim();

const SHERIFF_CONTEST_RE =
  /^(?:county\s+of\s+[a-z.' -]+?\s+|(?:[a-z.' -]+?\s+)?county\s+|[a-z.' -]+?\s+)?sheriff(?:(?:,|\s*[-–—]\s*|\s+)(?:(?:of|for)\s+)?(?:county\s+of\s+)?(?:[a-z.' -]+?\s+)?county)?$/iu;
const CLERK_OF_CIRCUIT_COURT_RE =
  /^(?:county\s+of\s+[a-z.' -]+?\s+|(?:[a-z.' -]+?\s+)?county\s+|[a-z.' -]+?\s+)?clerk\s+of\s+(?:the\s+)?(?:circuit\s+)?courts?(?:(?:,|\s*[-–—]\s*|\s+)(?:(?:of|for)\s+)?(?:county\s+of\s+)?(?:[a-z.' -]+?\s+)?county)?$/iu;
const CORONER_CONTEST_RE =
  /^(?:county\s+of\s+[a-z.' -]+?\s+|(?:[a-z.' -]+?\s+)?county\s+|[a-z.' -]+?\s+)?coroner(?:(?:,|\s*[-–—]\s*|\s+)(?:(?:of|for)\s+)?(?:county\s+of\s+)?(?:[a-z.' -]+?\s+)?county)?$/iu;

const NON_TARGET_OFFICE_RE =
  /\b(?:deputy\s+sheriff|county\s+clerk|city\s+clerk|town\s+clerk|village\s+clerk|municipal\s+clerk|medical\s+examiner|referendum|question|governor|attorney\s+general|secretary\s+of\s+state|state\s+treasurer|senator|representative|assembly|congress|circuit\s+court\s+judge|district\s+attorney|register\s+of\s+deeds|treasurer|supervisor|executive|comptroller|surveyor)\b/iu;

const MUNICIPALITY_ROW_RE =
  /^(?:(?:town|village|city|twp\.?|tw|t\.?|v\.?|c\.?)\s+of\s+|\s*(?:town|village|city)\s+of\b)|\bwards?\s+\d/iu;

/**
 * Classifies a Wisconsin county canvass contest heading as one of the three November 2026 county
 * constitutional offices (`sheriff`, `clerk-of-circuit-court`, `coroner`), or `null` otherwise.
 */
export function classifyWiCountyOffice(rawHeading: string): WiCountyOfficeKey | null {
  const cleaned = COUNTY_PREFIX_OR_SUFFIX_CLEAN(rawHeading);
  if (cleaned === '') return null;
  if (CLERK_OF_CIRCUIT_COURT_RE.test(cleaned)) return 'clerk-of-circuit-court';
  if (NON_TARGET_OFFICE_RE.test(cleaned)) return null;
  if (SHERIFF_CONTEST_RE.test(cleaned)) return 'sheriff';
  if (CORONER_CONTEST_RE.test(cleaned)) return 'coroner';
  return null;
}

// --- Parsed Types --------------------------------------------------------------------------------

export type WiCanvassCandidate = {
  readonly name: string;
  readonly partyText: string | null;
  readonly votes: number;
  readonly writeIn: boolean;
};

export type WiCanvassContest = {
  readonly officeKey: WiCountyOfficeKey | null;
  readonly contestName: string;
  readonly county: string | null;
  readonly fips: string | null;
  readonly candidates: readonly WiCanvassCandidate[];
  readonly writeInTotal: number;
  readonly printedTotalVotes: number | null;
  readonly computedTotalVotes: number;
  readonly official: boolean;
  readonly certificationDate: string | null;
  readonly tally: ContestTally;
};

export type WiCanvassParseStatus =
  'ok' | 'rejected_unofficial' | 'rejected_uncertified' | 'empty_or_scan' | 'no_contests';

export type WiCanvassParseResult = {
  readonly status: WiCanvassParseStatus;
  readonly official: boolean;
  readonly certificationDate: string | null;
  readonly county: string | null;
  readonly fips: string | null;
  readonly format: WiCanvassFormat;
  readonly reason: string;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly WiCanvassContest[];
  readonly withheldCount: number;
};

export type WiCanvassParseOptions = {
  readonly county?: string | null | undefined;
  readonly fips?: string | null | undefined;
  readonly format?: WiCanvassFormat | undefined;
  readonly electionLabel?: string | null | undefined;
  /** When true (default), retain only Sheriff, Clerk of Circuit Court, and Coroner contests. */
  readonly countyOfficesOnly?: boolean | undefined;
  /** Optional OCR extractor invoked when a PDF has no embedded text layer (scanned canvass). */
  readonly ocrPdfLines?: ((raw: Uint8Array) => Promise<readonly string[]>) | undefined;
};

// --- Line / Table / CSV Parsing ------------------------------------------------------------------

const PARTY_DISPLAY: Readonly<Record<string, string>> = Object.freeze({
  DEM: 'Democratic',
  REP: 'Republican',
  LIB: 'Libertarian',
  IND: 'Independent',
  GRN: 'Green',
  CON: 'Constitution',
  NP: 'Nonpartisan',
});

function formatPartyLabel(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.replace(/\.+$/u, '').trim();
  if (/^wgr$/iu.test(cleaned)) return 'Green';
  const code = normalizePartyCode(cleaned);
  if (code === null) return null;
  return PARTY_DISPLAY[code] ?? code;
}

const LEAD_PARTY_RE =
  /^(?<party>Democratic(?:\s+Party)?|Democrat|Republican(?:\s+Party)?|Libertarian(?:\s+Party)?|Constitution(?:\s+Party)?|Wisconsin\s+Green|Green(?:\s+Party)?|Independent|Non-?Partisan|DEM\.?|REP\.?|LIB\.?|LBT\.?|IND\.?|CON\.?|GRN\.?|WGR\.?|NP\.?|D|R|L|I)\s*(?:[-–—:|]\s*|\s+)(?<rest>.+)$/iu;
const TRAIL_PAREN_PARTY_RE =
  /^(?<rest>.+?)\s*\((?<party>Democratic(?:\s+Party)?|Democrat|Republican(?:\s+Party)?|Libertarian(?:\s+Party)?|Constitution(?:\s+Party)?|Wisconsin\s+Green|Green(?:\s+Party)?|Independent|Non-?Partisan|DEM\.?|REP\.?|LIB\.?|LBT\.?|IND\.?|CON\.?|GRN\.?|WGR\.?|NP\.?|D|R|L|I)\)$/iu;
const TRAIL_DELIM_PARTY_RE =
  /^(?<rest>.+?)(?:\s*[-–—,|]\s*|\s+)(?<party>Democratic(?:\s+Party)?|Democrat|Republican(?:\s+Party)?|Libertarian(?:\s+Party)?|Constitution(?:\s+Party)?|Wisconsin\s+Green|Green(?:\s+Party)?|Independent|Non-?Partisan|DEM\.?|REP\.?|LIB\.?|LBT\.?|IND\.?|CON\.?|GRN\.?|WGR\.?|NP\.?)$/iu;

function splitCandidateAndParty(rawLabel: string): {
  readonly name: string;
  readonly partyText: string | null;
} {
  const trimmed = stripPiiFromText(rawLabel);
  if (trimmed === '') return { name: '', partyText: null };

  const paren = TRAIL_PAREN_PARTY_RE.exec(trimmed);
  if (paren?.groups?.['rest'] && paren.groups['party']) {
    const party = formatPartyLabel(paren.groups['party'].replace(/^Wisconsin\s+/iu, ''));
    if (party !== null) return { name: paren.groups['rest'].trim(), partyText: party };
  }

  const lead = LEAD_PARTY_RE.exec(trimmed);
  if (lead?.groups?.['party'] && lead.groups['rest']) {
    const party = formatPartyLabel(lead.groups['party'].replace(/^Wisconsin\s+/iu, ''));
    if (party !== null && !/^(?:votes?|totals?|cast)$/iu.test(lead.groups['rest'].trim())) {
      return { name: lead.groups['rest'].trim(), partyText: party };
    }
  }

  const trail = TRAIL_DELIM_PARTY_RE.exec(trimmed);
  if (trail?.groups?.['rest'] && trail.groups['party']) {
    const party = formatPartyLabel(trail.groups['party'].replace(/^Wisconsin\s+/iu, ''));
    if (party !== null) return { name: trail.groups['rest'].trim(), partyText: party };
  }

  return { name: trimmed, partyText: null };
}

const VOTE_TOKEN_RE = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;
const PCT_TOKEN_RE = /^\d{1,3}(?:\.\d+)?%$/u;

const WRITEIN_AGG_RE =
  /^(?:scattering|scattered|write-?ins?(?:\s+totals?|\s+votes?)?|total\s+write-?ins?|all\s+other(?:s|\s+write-?ins?)?|unassigned\s+write-?ins?|not\s+assigned|write\s+in)$/iu;
const NAMED_WRITEIN_RE =
  /^(?:write-?in\s*[:–—-]\s*(?<a1>.+)|(?<b1>.+?)\s*\(\s*(?:registered\s+)?write-?in\s*\)|(?<d1>\(\s*(?:registered\s+)?write-?in\s*\))\s+(?<d2>.+)|w\/i\s*[:–—-]?\s*(?<c1>.+))$/iu;
const TOTAL_VOTES_LABEL_RE =
  /^(?:total\s+votes\s+cast|total\s+votes|cast\s+votes|total\s+for\s+office|office\s+totals?|total)$/iu;
const CONTEST_TOTALS_LABEL_RE = /^contest\s+totals?$/iu;
const OVERVOTES_RE = /^(?:over\s*votes?(?:\s*\/\s*under\s*votes?)?)$/iu;
const UNDERVOTES_RE = /^(?:under\s*votes?(?:\s*\/\s*over\s*votes?)?)$/iu;
const SKIP_ROW_LABEL_RE =
  /^(?:blanks?|blank\s+(?:votes|ballots)|spoiled|voids?|times\s+cast|times\s+counted|ballots\s+cast|provisional\s+ballots(?:\s+cast)?|registered\s+voters|precincts\s+reporting|turnout|residual\s+votes|no\s+candidate|unassigned|total\s+ballots\s+cast(?:\s*\([^)]*\))?)$/iu;

const BOILERPLATE_LINE_RE =
  /^(?:summary\s+statement\s+of\s+the\s+(?:county\s+)?board\s+of\s+canvassers|(?:county\s+)?board\s+of\s+canvassers|certificate\s+of\s+determination|summary\s+results\s+report|election\s+summary(?:\s+report)?|statement\s+of\s+votes\s+cast|official\s+(?:results?|summary|canvass|final|election\s+results?)|certified\s+(?:official|final|canvass|results?)|final\s+official|general\s+election|november\s+3,?\s+2026|11[-/]0?3[-/](?:20)?26|page\s+\d+|run\s+(?:time|date)|printed\s+on|canvass\s+date|certification\s+date|certified\s+on|dated\s+this|we,\s+the\s+undersigned|precincts\s+(?:reporting|reported|counted)|registered\s+voters|ballots\s+cast|voter\s+turnout|times\s+cast|statistics\b|state\s+of\s+wisconsin|electionware|dominion\s+voting)/iu;

const COLUMN_HEADER_LINE_RE =
  /^(?:(?:party|candidate|choice|name|office)\s+)*(?:total|votes?|vote\s+total|vote\s*%|pct\.?|%|election\s+day|absentee|early|mail|in-person|provisional)(?:\s+(?:party|candidate|choice|total|votes?|vote\s+total|vote\s*%|pct\.?|%|election\s+day|absentee|early|mail|in-person|provisional))*$/iu;

const STANDALONE_VOTE_FOR_RE =
  /^\(?\s*(?:vote\s+for(?:\s+(?:up\s+to|not\s+more\s+than))?|elect)\s+(?:\d{1,2}|one|two|three)\s*\)?$/iu;

const COUNTY_LOCATION_LINE_RE = /^[A-Z][A-Za-z .'-]+\s+County(?:,\s*(?:Wisconsin|WI))?$/iu;

function parseIntVote(token: string): number {
  return Number.parseInt(token.replaceAll(',', ''), 10);
}

function parseTrailingVoteLine(
  line: string,
  totalPos: 'first' | 'last' | 'auto',
): { readonly label: string; readonly votes: number } | null {
  const tokens = line.split(/\s+/u);
  if (tokens.length < 2) return null;

  let idx = tokens.length - 1;
  const trailing: { readonly kind: 'int' | 'pct'; readonly value: number }[] = [];
  while (idx >= 1) {
    const tok = tokens[idx];
    if (tok === undefined) break;
    if (PCT_TOKEN_RE.test(tok)) {
      trailing.unshift({ kind: 'pct', value: Number(tok.slice(0, -1)) });
      idx -= 1;
      continue;
    }
    if (VOTE_TOKEN_RE.test(tok)) {
      trailing.unshift({ kind: 'int', value: parseIntVote(tok) });
      idx -= 1;
      continue;
    }
    break;
  }

  const ints = trailing.filter((t) => t.kind === 'int').map((t) => t.value);
  if (ints.length === 0) return null;

  const label = tokens
    .slice(0, idx + 1)
    .join(' ')
    .replace(/:$/u, '')
    .trim();
  if (label === '' || /^\d+$/u.test(label)) return null;

  let votes: number;
  if (ints.length === 1) {
    votes = ints[0] ?? 0;
  } else if (totalPos === 'first') {
    votes = ints[0] ?? 0;
  } else if (totalPos === 'last') {
    votes = ints.at(-1) ?? 0;
  } else {
    const firstFollowedByPct =
      trailing[0]?.kind === 'int' && trailing[1]?.kind === 'pct' && ints.length >= 2;
    const lastFollowedByPct =
      trailing.at(-1)?.kind === 'pct' && trailing.at(-2)?.kind === 'int' && !firstFollowedByPct;
    if (firstFollowedByPct) {
      votes = ints[0] ?? 0;
    } else if (lastFollowedByPct) {
      votes = ints.at(-1) ?? 0;
    } else {
      const first = ints[0] ?? 0;
      const last = ints.at(-1) ?? 0;
      const sumAfterFirst = ints.slice(1).reduce((a, b) => a + b, 0);
      const sumBeforeLast = ints.slice(0, -1).reduce((a, b) => a + b, 0);
      if (ints.length >= 3 && last === sumBeforeLast && first !== sumAfterFirst) {
        votes = last;
      } else if (ints.length >= 3 && first === sumAfterFirst && last !== sumBeforeLast) {
        votes = first;
      } else {
        votes = last;
      }
    }
  }
  return { label, votes };
}

function detectHeaderTotalPos(header: string): 'first' | 'last' | null {
  const lower = header.toLowerCase();
  const totalIdx = lower.indexOf('total');
  if (totalIdx === -1) return null;
  const modes = ['election day', 'absentee', 'early', 'mail', 'provisional', 'in-person']
    .map((m) => lower.indexOf(m))
    .filter((i) => i !== -1);
  if (modes.length === 0) return null;
  if (totalIdx < Math.min(...modes)) return 'first';
  if (totalIdx > Math.max(...modes)) return 'last';
  return null;
}

type OpenWiContest = {
  readonly rawHeading: string;
  readonly candidates: WiCanvassCandidate[];
  writeInTotal: number;
  printedTotalVotes: number | null;
  contestTotals: number | null;
  overvotes: number;
  undervotes: number;
  sawOverUnder: boolean;
};

function finalizeContests(
  openList: readonly OpenWiContest[],
  meta: {
    readonly county: string | null;
    readonly fips: string | null;
    readonly official: boolean;
    readonly certificationDate: string | null;
    readonly electionLabel: string;
    readonly countyOfficesOnly: boolean;
  },
): { readonly contests: readonly WiCanvassContest[]; readonly withheldCount: number } {
  const contests: WiCanvassContest[] = [];
  let withheldCount = 0;

  for (const current of openList) {
    if (current.candidates.length === 0 && current.writeInTotal === 0) continue;

    const officeKey = classifyWiCountyOffice(current.rawHeading);
    if (meta.countyOfficesOnly && officeKey === null) continue;

    const contestName = COUNTY_PREFIX_OR_SUFFIX_CLEAN(current.rawHeading);
    if (contestName === '') continue;

    let printedTotalVotes = current.printedTotalVotes;
    if (printedTotalVotes === null && current.contestTotals !== null) {
      printedTotalVotes = current.sawOverUnder
        ? current.contestTotals - current.overvotes - current.undervotes
        : current.contestTotals;
    }

    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: null,
      electionLabel: meta.electionLabel,
    });
    for (const candidate of current.candidates) {
      acc.add({
        choice: candidate.name,
        namedWriteIn: candidate.writeIn ? candidate.name : null,
        partyText: candidate.partyText,
        votes: candidate.votes,
        place: meta.county,
        magnitude: 1,
      });
    }
    acc.writeInTotal += current.writeInTotal;
    const tally = acc.tally(WI_CANVASS_SOURCE_ID, meta.county);
    const computedTotalVotes =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;

    if (printedTotalVotes !== null && printedTotalVotes !== computedTotalVotes) {
      withheldCount += 1;
      continue;
    }

    contests.push({
      officeKey,
      contestName: tally.contestName,
      county: meta.county,
      fips: meta.fips,
      candidates: tally.candidates.map((c) => ({
        name: c.name,
        partyText: c.partyText,
        votes: c.votes,
        writeIn: c.writeIn,
      })),
      writeInTotal: tally.writeInTotal,
      printedTotalVotes,
      computedTotalVotes,
      official: meta.official,
      certificationDate: meta.certificationDate,
      tally,
    });
  }

  return { contests, withheldCount };
}

function addParsedRowToContest(target: OpenWiContest, label: string, votes: number): void {
  if (MUNICIPALITY_ROW_RE.test(label)) return;
  if (WRITEIN_AGG_RE.test(label)) {
    target.writeInTotal += votes;
    return;
  }
  const namedWi = NAMED_WRITEIN_RE.exec(label);
  const namedRaw =
    namedWi?.groups?.['a1'] ??
    namedWi?.groups?.['b1'] ??
    namedWi?.groups?.['d2'] ??
    namedWi?.groups?.['c1'];
  if (namedRaw !== undefined) {
    const { name, partyText } = splitCandidateAndParty(namedRaw);
    if (name !== '' && !MUNICIPALITY_ROW_RE.test(name)) {
      target.candidates.push({ name, partyText, votes, writeIn: true });
    }
    return;
  }
  const { name, partyText } = splitCandidateAndParty(label);
  if (name !== '' && !SKIP_ROW_LABEL_RE.test(name) && !MUNICIPALITY_ROW_RE.test(name)) {
    target.candidates.push({ name, partyText, votes, writeIn: false });
  }
}

// --- WEC EL-106 Prose Summary Statement Parser (Portage, Grant, etc.) ----------------------------

const WEC_SUMMARY_HEADER_RE =
  /^The\s+total\s+number\s+of\s+votes\s+cast(?:\s+for)?\s+(?<office>.+?)\s+was\s+(?<total>\d{1,3}(?:,\d{3})*|\d+)(?:\s+of\s+which(?:\s+(?<rest>.+))?)?$/iu;
const WEC_RECEIVED_LINE_RE =
  /^(?:of\s+which\s+)?(?<candidate>.+?)\s+received\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)\.?$/iu;

function parseWecSummaryStatementContests(lines: readonly string[]): OpenWiContest[] {
  const openList: OpenWiContest[] = [];
  let current: OpenWiContest | null = null;

  const flush = (): void => {
    if (current !== null) {
      openList.push(current);
      current = null;
    }
  };

  for (const line of lines) {
    const header = WEC_SUMMARY_HEADER_RE.exec(line);
    if (header?.groups?.['office'] !== undefined && header.groups['total'] !== undefined) {
      flush();
      current = {
        rawHeading: header.groups['office'].trim(),
        candidates: [],
        writeInTotal: 0,
        printedTotalVotes: parseIntVote(header.groups['total']),
        contestTotals: null,
        overvotes: 0,
        undervotes: 0,
        sawOverUnder: false,
      };
      const rest = header.groups['rest']?.trim();
      if (rest !== undefined && rest !== '') {
        const inlineRec = WEC_RECEIVED_LINE_RE.exec(rest);
        if (inlineRec?.groups?.['candidate'] && inlineRec.groups['votes']) {
          addParsedRowToContest(
            current,
            inlineRec.groups['candidate'].trim(),
            parseIntVote(inlineRec.groups['votes']),
          );
        }
      }
      continue;
    }
    if (current === null) continue;
    if (/^(?:for|of\s+which)$/iu.test(line)) continue;
    const rec = WEC_RECEIVED_LINE_RE.exec(line);
    if (rec?.groups?.['candidate'] !== undefined && rec.groups['votes'] !== undefined) {
      addParsedRowToContest(
        current,
        rec.groups['candidate'].trim(),
        parseIntVote(rec.groups['votes']),
      );
      continue;
    }
    if (
      /^(?:summary\s+statement|certificate|certification|dated\s+this|we,\s+the\s+undersigned|page\s+\d+)/iu.test(
        line,
      )
    ) {
      flush();
    }
  }
  flush();
  return openList;
}

// --- Buffalo-Style Horizontal Town-Columns Table Parser ------------------------------------------

const BUFFALO_HEADING_WITH_BALLOTS_RE = /^(?<office>.+?)\s+(?<ballots>\d{1,3}(?:,\d{3})*|\d+)$/u;

function parseBuffaloRow(line: string): { readonly label: string; readonly votes: number } | null {
  const tokens = line.split(/\s+/u);
  if (tokens.length < 5) return null;
  // Row ends with: <town_1> ... <town_N> <TOTAL> <PCT%> [<PRECINCTS_REPORTING>]
  let pctIdx = -1;
  for (let i = tokens.length - 1; i >= Math.max(2, tokens.length - 3); i -= 1) {
    if (PCT_TOKEN_RE.test(tokens[i] ?? '')) {
      pctIdx = i;
      break;
    }
  }
  if (pctIdx < 2) return null;
  const totalTok = tokens[pctIdx - 1];
  if (totalTok === undefined || !VOTE_TOKEN_RE.test(totalTok)) return null;

  let firstNumIdx = pctIdx - 1;
  while (firstNumIdx > 0 && VOTE_TOKEN_RE.test(tokens[firstNumIdx - 1] ?? '')) {
    firstNumIdx -= 1;
  }
  const label = tokens.slice(0, firstNumIdx).join(' ').trim();
  if (label === '') return null;

  const totalVotes = parseIntVote(totalTok);
  const townTokens = tokens.slice(firstNumIdx, pctIdx - 1);
  if (townTokens.length < 2) return null;
  const townSum = townTokens.reduce((sum, tok) => sum + parseIntVote(tok), 0);
  if (townSum !== totalVotes) return null;

  return { label, votes: totalVotes };
}

function parseBuffaloStyleContests(lines: readonly string[]): OpenWiContest[] {
  const hasTownColumnsHeader = lines.some(
    (line) =>
      /\bTOTALS\b/u.test(line) &&
      (/\b(?:TW|TOWN)\s+OF\b/iu.test(line) || /\bPRECINCTS\s+REPORTING\b/iu.test(line)),
  );
  if (!hasTownColumnsHeader) return [];

  const openList: OpenWiContest[] = [];
  let current: OpenWiContest | null = null;

  const flush = (): void => {
    if (current !== null) {
      openList.push(current);
      current = null;
    }
  };

  for (const line of lines) {
    const row = parseBuffaloRow(line);
    if (row !== null && current !== null) {
      if (OVERVOTES_RE.test(row.label)) {
        current.overvotes += row.votes;
        current.sawOverUnder = true;
        continue;
      }
      if (UNDERVOTES_RE.test(row.label)) {
        current.undervotes += row.votes;
        current.sawOverUnder = true;
        continue;
      }
      if (TOTAL_VOTES_LABEL_RE.test(row.label)) {
        current.printedTotalVotes = row.votes;
        continue;
      }
      if (SKIP_ROW_LABEL_RE.test(row.label)) continue;
      addParsedRowToContest(current, row.label, row.votes);
      continue;
    }

    if (BOILERPLATE_LINE_RE.test(line) || COUNTY_LOCATION_LINE_RE.test(line)) {
      if (current !== null && current.candidates.length > 0) flush();
      continue;
    }

    const headingMatch = BUFFALO_HEADING_WITH_BALLOTS_RE.exec(line);
    if (headingMatch?.groups?.['office'] && headingMatch.groups['ballots']) {
      const candidateOffice = headingMatch.groups['office'].trim();
      const ballots = parseIntVote(headingMatch.groups['ballots']);
      if (classifyWiCountyOffice(candidateOffice) !== null) {
        flush();
        current = {
          rawHeading: candidateOffice,
          candidates: [],
          writeInTotal: 0,
          printedTotalVotes: null,
          contestTotals: ballots,
          overvotes: 0,
          undervotes: 0,
          sawOverUnder: false,
        };
        continue;
      }
      // Non-county contest heading closes any open county contest.
      if (current !== null && current.candidates.length > 0) flush();
    } else if (classifyWiCountyOffice(line) !== null) {
      flush();
      current = {
        rawHeading: line,
        candidates: [],
        writeInTotal: 0,
        printedTotalVotes: null,
        contestTotals: null,
        overvotes: 0,
        undervotes: 0,
        sawOverUnder: false,
      };
    }
  }
  flush();
  return openList;
}

function buildFinalResult(
  openList: readonly OpenWiContest[],
  meta: {
    readonly county: string | null;
    readonly fips: string | null;
    readonly format: WiCanvassFormat;
    readonly officialReason: WiCanvassOfficialReason;
    readonly certificationDate: string | null;
    readonly electionLabel: string;
    readonly countyOfficesOnly: boolean;
  },
): WiCanvassParseResult {
  const { contests, withheldCount } = finalizeContests(openList, {
    county: meta.county,
    fips: meta.fips,
    official: true,
    certificationDate: meta.certificationDate,
    electionLabel: meta.electionLabel,
    countyOfficesOnly: meta.countyOfficesOnly,
  });

  if (contests.length === 0) {
    return {
      status: 'no_contests',
      official: true,
      certificationDate: meta.certificationDate,
      county: meta.county,
      fips: meta.fips,
      format: meta.format,
      reason:
        withheldCount > 0
          ? 'all_contests_withheld_totals_mismatch'
          : 'no_county_officer_contests_found',
      tallies: [],
      contests: [],
      withheldCount,
    };
  }

  return {
    status: 'ok',
    official: true,
    certificationDate: meta.certificationDate,
    county: meta.county,
    fips: meta.fips,
    format: meta.format,
    reason: meta.officialReason,
    tallies: sortTallies(contests.map((c) => c.tally)),
    contests,
    withheldCount,
  };
}

/**
 * Parses lines extracted from a Wisconsin Board of Canvassers summary statement (PDF or text).
 * Enforces the full-text unofficial guard, strips PII, and reconciles printed vote totals.
 */
export function parseWiCountyCanvassLines(
  rawLines: readonly string[],
  options?: WiCanvassParseOptions,
): WiCanvassParseResult {
  const format = options?.format ?? 'text';
  const cleanedRaw = rawLines
    .map((line) => cleanCell(line).replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');
  const fullText = cleanedRaw.join('\n');

  const countyRef =
    lookupWiCounty(options?.fips) ??
    lookupWiCounty(options?.county) ??
    detectWiCountyInText(fullText);
  const county = countyRef?.county ?? null;
  const fips = countyRef?.fips ?? null;

  if (cleanedRaw.length === 0) {
    return {
      status: 'empty_or_scan',
      official: false,
      certificationDate: null,
      county,
      fips,
      format,
      reason: 'no_extractable_text',
      tallies: [],
      contests: [],
      withheldCount: 0,
    };
  }

  const officialCheck = evaluateWiCanvassOfficialStatus(fullText);
  if (!officialCheck.accepted || !officialCheck.official) {
    return {
      status:
        officialCheck.reason === 'rejected_unofficial'
          ? 'rejected_unofficial'
          : 'rejected_uncertified',
      official: false,
      certificationDate: null,
      county,
      fips,
      format,
      reason: officialCheck.reason,
      tallies: [],
      contests: [],
      withheldCount: 0,
    };
  }

  const lines = cleanedRaw.map(stripPiiFromText).filter((l) => l !== '');
  const electionLabel = options?.electionLabel ?? '2026 General Election';
  const countyOfficesOnly = options?.countyOfficesOnly !== false;
  const meta = {
    county,
    fips,
    format,
    officialReason: officialCheck.reason,
    certificationDate: officialCheck.certificationDate,
    electionLabel,
    countyOfficesOnly,
  };

  // 1. Prefer WEC EL-106 Board of Canvassers prose summary statements when present (Portage,
  // Grant, etc.) so multi-section PDFs never pollute candidate names with precinct/town rows.
  const wecSummaryOpen = parseWecSummaryStatementContests(lines);
  if (wecSummaryOpen.length > 0) {
    const wecResult = buildFinalResult(wecSummaryOpen, meta);
    if (wecResult.status === 'ok') return wecResult;
  }

  // 2. Buffalo-style horizontal town-columns tables (`<Office> <ballots>` + `<town...> <TOTAL> <PCT%>`).
  const buffaloOpen = parseBuffaloStyleContests(lines);
  if (buffaloOpen.length > 0) {
    const buffaloResult = buildFinalResult(buffaloOpen, meta);
    if (buffaloResult.status === 'ok') return buffaloResult;
  }

  // 3. Standard line-by-line summary statements (Menominee, Milwaukee countywide summary,
  // ES&S Electionware, Dominion summary reports).
  const isMilwaukeeCountywideSummary = lines.some((l) =>
    /^overall\s+countywide\s+adjustments\s+to\s+final\s+results$/iu.test(l),
  );
  const openList: OpenWiContest[] = [];
  let current: OpenWiContest | null = null;
  let totalPos: 'first' | 'last' | 'auto' = 'auto';
  let sawGovernorInSummary = false;

  const closeCurrent = (): void => {
    if (current !== null) {
      openList.push(current);
      current = null;
    }
  };

  for (const line of lines) {
    // In Milwaukee's combined PDF, stop once the countywide summary ends and per-municipality
    // adjustment/tabular pages begin so individual ward/city slices never duplicate county totals.
    if (isMilwaukeeCountywideSummary) {
      if (/\btabular\s+statement\s+of\s+votes\s+cast\b/iu.test(line)) {
        closeCurrent();
        break;
      }
      if (/^governor$/iu.test(line)) {
        if (sawGovernorInSummary) {
          closeCurrent();
          break;
        }
        sawGovernorInSummary = true;
      }
    }

    if (BOILERPLATE_LINE_RE.test(line)) {
      if (current !== null && current.candidates.length > 0) closeCurrent();
      continue;
    }
    if (STANDALONE_VOTE_FOR_RE.test(line)) continue;
    if (COLUMN_HEADER_LINE_RE.test(line)) {
      const detected = detectHeaderTotalPos(line);
      if (detected !== null) totalPos = detected;
      continue;
    }
    if (COUNTY_LOCATION_LINE_RE.test(line)) continue;

    // A known Wisconsin county office heading always opens a fresh contest block.
    if (classifyWiCountyOffice(line) !== null && parseTrailingVoteLine(line, totalPos) === null) {
      closeCurrent();
      current = {
        rawHeading: line,
        candidates: [],
        writeInTotal: 0,
        printedTotalVotes: null,
        contestTotals: null,
        overvotes: 0,
        undervotes: 0,
        sawOverUnder: false,
      };
      continue;
    }

    const numeric = current === null ? null : parseTrailingVoteLine(line, totalPos);
    if (numeric !== null && current !== null) {
      if (TOTAL_VOTES_LABEL_RE.test(numeric.label)) {
        current.printedTotalVotes = numeric.votes;
        continue;
      }
      if (CONTEST_TOTALS_LABEL_RE.test(numeric.label)) {
        current.contestTotals = numeric.votes;
        closeCurrent();
        continue;
      }
      if (OVERVOTES_RE.test(numeric.label)) {
        current.overvotes += numeric.votes;
        current.sawOverUnder = true;
        continue;
      }
      if (UNDERVOTES_RE.test(numeric.label)) {
        current.undervotes += numeric.votes;
        current.sawOverUnder = true;
        continue;
      }
      if (SKIP_ROW_LABEL_RE.test(numeric.label)) continue;

      if (current.printedTotalVotes !== null) {
        // Already closed by a Total Votes Cast line; ignore trailing non-contest lines until next heading.
        continue;
      }
      addParsedRowToContest(current, numeric.label, numeric.votes);
      continue;
    }

    // Non-numeric non-boilerplate line: starts a new contest heading (could be a non-county race
    // such as Governor or State Assembly, which closes the previous county contest cleanly).
    if (current !== null && (current.candidates.length > 0 || current.printedTotalVotes !== null)) {
      closeCurrent();
    }
    if (current === null) {
      current = {
        rawHeading: line,
        candidates: [],
        writeInTotal: 0,
        printedTotalVotes: null,
        contestTotals: null,
        overvotes: 0,
        undervotes: 0,
        sawOverUnder: false,
      };
    }
  }
  closeCurrent();

  return buildFinalResult(openList, meta);
}

// --- CSV Parser ----------------------------------------------------------------------------------

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === undefined) continue;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/** Parses a Wisconsin county canvass CSV export with full unofficial-guard and PII scrubbing. */
export function parseWiCountyCanvassCsv(
  text: string,
  options?: WiCanvassParseOptions,
): WiCanvassParseResult {
  const rows = parseCsvRows(text);
  const fullText = text;
  const countyRef =
    lookupWiCounty(options?.fips) ??
    lookupWiCounty(options?.county) ??
    detectWiCountyInText(fullText);
  const county = countyRef?.county ?? null;
  const fips = countyRef?.fips ?? null;

  if (rows.length < 2) {
    return {
      status: 'empty_or_scan',
      official: false,
      certificationDate: null,
      county,
      fips,
      format: 'csv',
      reason: 'no_extractable_text',
      tallies: [],
      contests: [],
      withheldCount: 0,
    };
  }

  const officialCheck = evaluateWiCanvassOfficialStatus(fullText);
  if (!officialCheck.accepted || !officialCheck.official) {
    return {
      status:
        officialCheck.reason === 'rejected_unofficial'
          ? 'rejected_unofficial'
          : 'rejected_uncertified',
      official: false,
      certificationDate: null,
      county,
      fips,
      format: 'csv',
      reason: officialCheck.reason,
      tallies: [],
      contests: [],
      withheldCount: 0,
    };
  }

  let headerIdx = -1;
  let contestCol = -1;
  let candidateCol = -1;
  let partyCol = -1;
  let votesCol = -1;
  let countyCol = -1;

  for (let r = 0; r < Math.min(rows.length, 10); r += 1) {
    const cols = (rows[r] ?? []).map((c) => cleanCell(c).toLowerCase());
    const cIdx = cols.findIndex((c) => /^(?:contest|office|race)(?:\s+name|\s+title)?$/u.test(c));
    const candIdx = cols.findIndex((c) => /^(?:candidate|choice)(?:\s+name)?$/u.test(c));
    const vIdx = cols.findIndex((c) =>
      /^(?:votes?|total\s+votes?|vote\s+total|vote\s+count|total)$/u.test(c),
    );
    if (cIdx !== -1 && candIdx !== -1 && vIdx !== -1) {
      headerIdx = r;
      contestCol = cIdx;
      candidateCol = candIdx;
      votesCol = vIdx;
      partyCol = cols.findIndex((c) => /^(?:party|party\s+name|party\s+code)$/u.test(c));
      countyCol = cols.findIndex((c) => /^(?:county|county\s+name|jurisdiction)$/u.test(c));
      break;
    }
  }

  if (headerIdx === -1) {
    throw new ResultsFormatError(
      WI_CANVASS_SOURCE_ID,
      'CSV export is missing Contest, Candidate, and Votes columns',
    );
  }

  const byContest = new Map<string, OpenWiContest>();
  let resolvedCounty = county;
  let resolvedFips = fips;

  for (const row of rows.slice(headerIdx + 1)) {
    const rawContest = cleanCell(row[contestCol]);
    const rawCandidate = cleanCell(row[candidateCol]);
    const rawVotes = cleanCell(row[votesCol]).replaceAll(',', '');
    if (rawContest === '' || rawCandidate === '' || !VOTE_TOKEN_RE.test(rawVotes)) continue;

    if (resolvedCounty === null && countyCol !== -1) {
      const fromRow = lookupWiCounty(row[countyCol]);
      if (fromRow !== null) {
        resolvedCounty = fromRow.county;
        resolvedFips = fromRow.fips;
      }
    }

    const key = rawContest.toLowerCase();
    let target = byContest.get(key);
    if (target === undefined) {
      target = {
        rawHeading: rawContest,
        candidates: [],
        writeInTotal: 0,
        printedTotalVotes: null,
        contestTotals: null,
        overvotes: 0,
        undervotes: 0,
        sawOverUnder: false,
      };
      byContest.set(key, target);
    }

    const votes = parseIntVote(rawVotes);
    if (TOTAL_VOTES_LABEL_RE.test(rawCandidate)) {
      target.printedTotalVotes = votes;
      continue;
    }
    if (WRITEIN_AGG_RE.test(rawCandidate)) {
      target.writeInTotal += votes;
      continue;
    }

    const rawParty = partyCol !== -1 ? cleanCell(row[partyCol]) : '';
    const combinedLabel = rawParty !== '' ? `${rawCandidate} (${rawParty})` : rawCandidate;
    addParsedRowToContest(target, combinedLabel, votes);
  }

  const electionLabel = options?.electionLabel ?? '2026 General Election';
  const countyOfficesOnly = options?.countyOfficesOnly !== false;
  return buildFinalResult([...byContest.values()], {
    county: resolvedCounty,
    fips: resolvedFips,
    format: 'csv',
    officialReason: officialCheck.reason,
    certificationDate: officialCheck.certificationDate,
    electionLabel,
    countyOfficesOnly,
  });
}

// --- HTML Parser ---------------------------------------------------------------------------------

/** Parses a Wisconsin county canvass HTML page/table with full unofficial-guard and PII scrubbing. */
export function parseWiCountyCanvassHtml(
  html: string,
  options?: WiCanvassParseOptions,
): WiCanvassParseResult {
  const $ = load(html);
  $('script, style, noscript').remove();
  const visibleText = cleanCell($.root().text()).replace(/\s+/gu, ' ').trim();

  const countyRef =
    lookupWiCounty(options?.fips) ??
    lookupWiCounty(options?.county) ??
    detectWiCountyInText(visibleText);
  const county = countyRef?.county ?? null;
  const fips = countyRef?.fips ?? null;

  if (visibleText === '') {
    return {
      status: 'empty_or_scan',
      official: false,
      certificationDate: null,
      county,
      fips,
      format: 'html',
      reason: 'no_extractable_text',
      tallies: [],
      contests: [],
      withheldCount: 0,
    };
  }

  const officialCheck = evaluateWiCanvassOfficialStatus(visibleText);
  if (!officialCheck.accepted || !officialCheck.official) {
    return {
      status:
        officialCheck.reason === 'rejected_unofficial'
          ? 'rejected_unofficial'
          : 'rejected_uncertified',
      official: false,
      certificationDate: null,
      county,
      fips,
      format: 'html',
      reason: officialCheck.reason,
      tallies: [],
      contests: [],
      withheldCount: 0,
    };
  }

  const openList: OpenWiContest[] = [];
  const tables = $('table');
  tables.each((_, tableEl) => {
    const $table = $(tableEl);
    const caption = cleanCell($table.find('caption').first().text());
    const prevHeading = cleanCell($table.prevAll('h1, h2, h3, h4, h5').first().text());
    let current: OpenWiContest | null = null;
    if (caption !== '' || prevHeading !== '') {
      current = {
        rawHeading: caption !== '' ? caption : prevHeading,
        candidates: [],
        writeInTotal: 0,
        printedTotalVotes: null,
        contestTotals: null,
        overvotes: 0,
        undervotes: 0,
        sawOverUnder: false,
      };
    }

    let partyColIdx = -1;
    let votesColIdx = -1;
    let candColIdx = -1;

    $table.find('tr').each((__, tr) => {
      const cells = $(tr)
        .children('th, td')
        .toArray()
        .map((cell) => stripPiiFromText($(cell).text()));
      const nonEmpty = cells.filter((c) => c !== '');
      if (nonEmpty.length === 0) return;

      // Single-cell heading row inside a multi-contest table.
      if (nonEmpty.length === 1 && !VOTE_TOKEN_RE.test(nonEmpty[0] ?? '')) {
        const heading = nonEmpty[0] ?? '';
        if (current !== null && current.candidates.length > 0) {
          openList.push(current);
        }
        current = {
          rawHeading: heading,
          candidates: [],
          writeInTotal: 0,
          printedTotalVotes: null,
          contestTotals: null,
          overvotes: 0,
          undervotes: 0,
          sawOverUnder: false,
        };
        return;
      }

      // Column header row.
      const lower = cells.map((c) => c.toLowerCase());
      if (
        lower.some((c) => /^(?:candidate|choice|name)$/u.test(c)) &&
        lower.some((c) => /^(?:votes?|total(?:\s+votes?)?)$/u.test(c))
      ) {
        candColIdx = lower.findIndex((c) => /^(?:candidate|choice|name)$/u.test(c));
        partyColIdx = lower.findIndex((c) => /^party$/u.test(c));
        votesColIdx = lower.findIndex((c) => /^(?:total(?:\s+votes?)?|votes?)$/u.test(c));
        return;
      }

      if (current === null) return;

      const labelByCol = candColIdx !== -1 ? cells[candColIdx] : undefined;
      const labelCell =
        labelByCol ??
        cells.find((c) => c !== '' && !VOTE_TOKEN_RE.test(c) && !PCT_TOKEN_RE.test(c)) ??
        '';
      const voteByCol = votesColIdx !== -1 ? cells[votesColIdx] : undefined;
      const voteCell = voteByCol ?? [...cells].reverse().find((c) => VOTE_TOKEN_RE.test(c)) ?? '';

      if (labelCell === '' || !VOTE_TOKEN_RE.test(voteCell)) return;
      const votes = parseIntVote(voteCell);

      if (TOTAL_VOTES_LABEL_RE.test(labelCell)) {
        current.printedTotalVotes = votes;
        return;
      }
      if (CONTEST_TOTALS_LABEL_RE.test(labelCell)) {
        current.contestTotals = votes;
        return;
      }
      if (OVERVOTES_RE.test(labelCell)) {
        current.overvotes += votes;
        current.sawOverUnder = true;
        return;
      }
      if (UNDERVOTES_RE.test(labelCell)) {
        current.undervotes += votes;
        current.sawOverUnder = true;
        return;
      }

      const partyCell = partyColIdx !== -1 ? (cells[partyColIdx] ?? '') : '';
      const combined = partyCell !== '' ? `${labelCell} (${partyCell})` : labelCell;
      addParsedRowToContest(current, combined, votes);
    });

    if (current !== null && (current.candidates.length > 0 || current.writeInTotal > 0)) {
      openList.push(current);
    }
  });

  const electionLabel = options?.electionLabel ?? '2026 General Election';
  const countyOfficesOnly = options?.countyOfficesOnly !== false;
  const { contests, withheldCount } = finalizeContests(openList, {
    county,
    fips,
    official: true,
    certificationDate: officialCheck.certificationDate,
    electionLabel,
    countyOfficesOnly,
  });

  if (contests.length > 0) {
    return {
      status: 'ok',
      official: true,
      certificationDate: officialCheck.certificationDate,
      county,
      fips,
      format: 'html',
      reason: officialCheck.reason,
      tallies: sortTallies(contests.map((c) => c.tally)),
      contests,
      withheldCount,
    };
  }

  // Fall back to line-based parsing for HTML pages that render preformatted text summaries.
  const textLines = $.root()
    .text()
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  return parseWiCountyCanvassLines(textLines, {
    ...options,
    county,
    fips,
    format: 'html',
  });
}

// --- Wide Multi-Contest Town-by-Town PDF Grid Parser (Trempealeau, Pepin, Washburn) --------------

type GridGlyph = {
  readonly x: number;
  readonly endX: number;
  readonly anchorX: number;
  readonly y: number;
  readonly rotated: boolean;
  readonly rotDir: 1 | -1 | 0;
  readonly text: string;
};

const GRID_TOTAL_LABEL_RE =
  /^(?:totals?|county\s+totals?|grand\s+totals?|all\s+municipalities):?$/iu;
const GRID_OFFICE_BOUNDARY_RE =
  /\b(?:sheriff|sherif|coroner|clerk\s+of|circuit\s+court|referendum|question|governor|attorney|secretary|treasurer|congress|senat|assembly|school\s+dist|voter\s+data)\b/iu;

function repairWrappedHeaderText(parts: readonly string[]): string {
  let out = '';
  for (const raw of parts) {
    const part = raw.trim();
    if (part === '') continue;
    if (out === '') {
      out = part;
    } else if (out.endsWith('-')) {
      out = `${out.slice(0, -1)}${part}`;
    } else if (/^[A-Z]$/u.test(part) && /[A-Z]{3,}$/u.test(out)) {
      // Single wrapped trailing letter in narrow Excel cell (e.g. `COUNT` + `Y`, `SHERIF` + `F`).
      out = `${out}${part}`;
    } else {
      out = `${out} ${part}`;
    }
  }
  return out.replace(/\s+/gu, ' ').trim();
}

function normalizeGridCandidateName(raw: string): string {
  const cleaned = raw.replace(/\s+/gu, ' ').trim();
  // Normalize ALL-CAPS surname / party wraps like `Erica KOXLIEN` or `Mary T FOSS` cleanly.
  return cleaned;
}

async function extractWiTownGridContests(raw: Uint8Array): Promise<readonly OpenWiContest[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    return [];
  }

  const openList: OpenWiContest[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const glyphs: GridGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const text = cleanCell(item.str).trim();
      if (text === '') continue;
      const a = Number(item.transform[0] ?? 1);
      const b = Number(item.transform[1] ?? 0);
      const x = Number(item.transform[4] ?? 0);
      const y = Number(item.transform[5] ?? 0);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const rawWidth: unknown = 'width' in item ? item.width : undefined;
      const width =
        typeof rawWidth === 'number' && Number.isFinite(rawWidth) && rawWidth > 0
          ? rawWidth
          : text.length * 4.5;
      const rotated = Math.abs(b) > Math.abs(a) * 1.5;
      const rotDir: 1 | -1 | 0 = rotated ? (b > 0 ? 1 : -1) : 0;
      const endX = rotated ? x + 10 : x + width;
      const anchorX = rotated ? x : x + width / 2;
      glyphs.push({ x, endX, anchorX, y, rotated, rotDir, text });
    }
    if (glyphs.length === 0) continue;

    // Group non-rotated glyphs into horizontal rows (y tolerance 3.5 pt).
    const sortedHoriz = glyphs.filter((g) => !g.rotated).sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: { y: number; items: GridGlyph[] }[] = [];
    for (const g of sortedHoriz) {
      const last = rows.at(-1);
      if (last !== undefined && Math.abs(last.y - g.y) <= 3.5) {
        last.items.push(g);
      } else {
        rows.push({ y: g.y, items: [g] });
      }
    }
    for (const row of rows) {
      row.items.sort((a, b) => a.x - b.x);
    }

    // Locate the TOTAL / TOTALS row with >= 3 numeric columns.
    const totalRow = rows.find((row) => {
      const first = row.items[0];
      if (first === undefined || !GRID_TOTAL_LABEL_RE.test(first.text)) return false;
      const nums = row.items.slice(1).filter((g) => VOTE_TOKEN_RE.test(g.text));
      return nums.length >= 3;
    });
    if (totalRow === undefined) continue;

    const totalNums = totalRow.items
      .slice(1)
      .filter((g) => VOTE_TOKEN_RE.test(g.text))
      .sort((a, b) => a.anchorX - b.anchorX);
    if (totalNums.length < 3) continue;

    type VoteCol = {
      readonly index: number;
      readonly center: number;
      readonly left: number;
      readonly right: number;
      readonly printedTotal: number;
      dataSum: number;
      dataRows: number;
    };

    const cols: VoteCol[] = totalNums.map((g, idx) => {
      const prev = totalNums[idx - 1];
      const next = totalNums[idx + 1];
      const defaultHalf =
        next !== undefined
          ? (next.anchorX - g.anchorX) / 2
          : prev !== undefined
            ? (g.anchorX - prev.anchorX) / 2
            : 20;
      const left = prev !== undefined ? (prev.anchorX + g.anchorX) / 2 : g.anchorX - defaultHalf;
      const right = next !== undefined ? (g.anchorX + next.anchorX) / 2 : g.anchorX + defaultHalf;
      return {
        index: idx,
        center: g.anchorX,
        left,
        right,
        printedTotal: parseIntVote(g.text),
        dataSum: 0,
        dataRows: 0,
      };
    });

    // Identify municipality data rows strictly above totalRow: rows with >= 3 integer cells
    // aligned to our numeric columns.
    const firstColLeft = cols[0]?.left ?? 0;
    const dataRows = rows.filter((row) => {
      if (row.y <= totalRow.y + 3) return false;
      const numItems = row.items.filter(
        (g) => g.anchorX >= firstColLeft - 8 && VOTE_TOKEN_RE.test(g.text),
      );
      return numItems.length >= Math.min(3, cols.length);
    });
    if (dataRows.length === 0) continue;

    const firstDataY = Math.max(...dataRows.map((r) => r.y));
    const totalY = totalRow.y;

    // Sum every numeric cell in the data zone (y in (totalY + 3, firstDataY + 4]) per column.
    for (const g of glyphs) {
      if (g.rotated || g.y <= totalY + 3 || g.y > firstDataY + 4) continue;
      if (!VOTE_TOKEN_RE.test(g.text)) continue;
      if (g.anchorX < firstColLeft - 8) continue;
      const col = cols.find((c) => g.anchorX >= c.left && g.anchorX < c.right);
      if (col !== undefined) {
        col.dataSum += parseIntVote(g.text);
        col.dataRows += 1;
      }
    }

    // Extract header glyphs strictly above the data zone (`y > firstDataY + 4`).
    const headerGlyphs = glyphs.filter((g) => g.y > firstDataY + 4);
    if (headerGlyphs.length === 0) continue;

    // Determine whether candidate headers are rotated (Pepin, Washburn) or horizontal (Trempealeau).
    const rotatedHeaders = headerGlyphs.filter((g) => g.rotated && g.anchorX >= firstColLeft - 12);

    type OfficeSpan = {
      readonly heading: string;
      readonly officeKey: WiCountyOfficeKey;
      readonly startX: number;
      readonly endX: number;
      readonly bottomY: number;
    };

    const officeSpans: OfficeSpan[] = [];

    if (rotatedHeaders.length >= 2) {
      // Case A: Candidate headers are rotated 90° (Pepin, Washburn); office titles sit above them
      // as either rotated labels in an upper band (Washburn) or non-rotated stacked cells (Pepin).
      const candTopY = Math.max(...rotatedHeaders.map((g) => g.y));
      const rotatedOfficeBand = rotatedHeaders.filter((g) => g.y > candTopY - 25);
      const rotatedCandBand = rotatedHeaders.filter((g) => g.y <= candTopY - 25);
      const hasRotatedOfficeHeaders =
        rotatedOfficeBand.length >= 2 &&
        rotatedCandBand.length >= 2 &&
        rotatedOfficeBand.some((g) => classifyWiCountyOffice(g.text) !== null);

      const rotatedYs = rotatedHeaders.map((g) => g.y).sort((a, b) => a - b);
      const medianRotatedY = rotatedYs[Math.floor(rotatedYs.length / 2)] ?? candTopY;
      const officeZone = headerGlyphs.filter(
        (g) => !g.rotated && g.y > medianRotatedY + 20 && g.x >= firstColLeft - 25,
      );

      if (hasRotatedOfficeHeaders) {
        // Washburn layout: BOTH office titles (upper rotated band) and candidate names (lower rotated band) are rotated!
        // Merge rotated office tokens that share close X (within 10pt, e.g. `State Referendum` + `Question 1`)
        // into one office anchor, sorted left-to-right by x.
        const sortedOff = [...rotatedOfficeBand].sort((a, b) => a.x - b.x);
        const clusters: { x: number; texts: string[] }[] = [];
        for (const g of sortedOff) {
          const prev = clusters.at(-1);
          if (
            prev !== undefined &&
            g.x - prev.x <= 12 &&
            classifyWiCountyOffice(prev.texts.join(' ')) === null
          ) {
            prev.texts.push(g.text);
          } else {
            clusters.push({ x: g.x, texts: [g.text] });
          }
        }
        for (let i = 0; i < clusters.length; i += 1) {
          const cur = clusters[i];
          if (cur === undefined) continue;
          const label = repairWrappedHeaderText(cur.texts);
          const officeKey = classifyWiCountyOffice(label);
          if (officeKey === null) continue;
          const next = clusters[i + 1];
          const startX = cur.x - 16;
          const endX = next !== undefined ? next.x - 16 : Number.POSITIVE_INFINITY;
          officeSpans.push({ heading: label, officeKey, startX, endX, bottomY: candTopY - 25 });
        }
        for (const span of officeSpans) {
          const spanCols = cols.filter((c) => c.center >= span.startX && c.center < span.endX);
          if (spanCols.length === 0) continue;
          const contest: OpenWiContest = {
            rawHeading: span.heading,
            candidates: [],
            writeInTotal: 0,
            printedTotalVotes: null,
            contestTotals: null,
            overvotes: 0,
            undervotes: 0,
            sawOverUnder: false,
          };
          let mismatch = false;
          for (const col of spanCols) {
            if (col.dataRows > 0 && col.dataSum !== col.printedTotal) {
              mismatch = true;
              break;
            }
            const colGlyphs = rotatedCandBand
              .filter((g) => g.anchorX >= col.left && g.anchorX < col.right)
              .sort((a, b) => (a.rotDir < 0 ? b.x - a.x : a.x - b.x));
            const label = normalizeGridCandidateName(colGlyphs.map((g) => g.text).join(' '));
            if (label !== '') addParsedRowToContest(contest, label, col.printedTotal);
          }
          if (!mismatch && (contest.candidates.length > 0 || contest.writeInTotal > 0)) {
            openList.push(contest);
          }
        }
      } else if (officeZone.length > 0) {
        // Pepin layout: non-rotated stacked office headers above rotated candidate headers!
        // Group officeZone glyphs by horizontal X-overlap into vertical column boxes.
        const sortedOff = [...officeZone].sort((a, b) => a.x - b.x || b.y - a.y);
        const boxes: { minX: number; maxX: number; glyphs: GridGlyph[] }[] = [];
        for (const g of sortedOff) {
          const match = boxes.find((b) => Math.min(b.maxX, g.endX) - Math.max(b.minX, g.x) >= -4);
          if (match !== undefined) {
            match.minX = Math.min(match.minX, g.x);
            match.maxX = Math.max(match.maxX, g.endX);
            match.glyphs.push(g);
          } else {
            boxes.push({ minX: g.x, maxX: g.endX, glyphs: [g] });
          }
        }
        boxes.sort((a, b) => a.minX - b.minX);
        for (let i = 0; i < boxes.length; i += 1) {
          const box = boxes[i];
          if (box === undefined) continue;
          const ordered = [...box.glyphs].sort((a, b) => b.y - a.y || a.x - b.x);
          const label = repairWrappedHeaderText(ordered.map((g) => g.text));
          const officeKey = classifyWiCountyOffice(label);
          if (officeKey === null) continue;
          const nextBox = boxes[i + 1];
          const startX = box.minX - 6;
          const endX = nextBox !== undefined ? nextBox.minX - 6 : box.maxX + 12;
          officeSpans.push({ heading: label, officeKey, startX, endX, bottomY: candTopY + 12 });
        }
        for (const span of officeSpans) {
          const spanCols = cols.filter((c) => c.center >= span.startX && c.center < span.endX);
          if (spanCols.length === 0) continue;
          const contest: OpenWiContest = {
            rawHeading: span.heading,
            candidates: [],
            writeInTotal: 0,
            printedTotalVotes: null,
            contestTotals: null,
            overvotes: 0,
            undervotes: 0,
            sawOverUnder: false,
          };
          let mismatch = false;
          for (const col of spanCols) {
            if (col.dataRows > 0 && col.dataSum !== col.printedTotal) {
              mismatch = true;
              break;
            }
            const colGlyphs = rotatedHeaders
              .filter((g) => g.anchorX >= col.left && g.anchorX < col.right)
              .sort((a, b) => (a.rotDir < 0 ? b.x - a.x : a.x - b.x));
            const label = normalizeGridCandidateName(colGlyphs.map((g) => g.text).join(' '));
            if (label !== '') addParsedRowToContest(contest, label, col.printedTotal);
          }
          if (!mismatch && (contest.candidates.length > 0 || contest.writeInTotal > 0)) {
            openList.push(contest);
          }
        }
      }
    } else {
      // Case B: Horizontal multi-contest headers (Trempealeau layout):
      // Find the header row containing county office titles (e.g. `SHERIFF | CLERK OF CIRCUIT COURT | STATE REFERENDUM QUESTIONS`).
      const headerRows = rows.filter((r) => r.y > firstDataY + 4);
      const officeRow = headerRows.find((r) =>
        r.items.some((g) => classifyWiCountyOffice(g.text) !== null),
      );
      if (officeRow === undefined) continue;

      const officeItems = officeRow.items
        .filter((g) => g.x >= firstColLeft - 40 && GRID_OFFICE_BOUNDARY_RE.test(g.text))
        .sort((a, b) => a.x - b.x);
      for (let i = 0; i < officeItems.length; i += 1) {
        const cur = officeItems[i];
        if (cur === undefined) continue;
        const officeKey = classifyWiCountyOffice(cur.text);
        if (officeKey === null) continue;
        const next = officeItems[i + 1];
        const startX = cur.x - 10;
        const endX = next !== undefined ? next.x - 10 : Number.POSITIVE_INFINITY;
        officeSpans.push({
          heading: cur.text,
          officeKey,
          startX,
          endX,
          bottomY: officeRow.y - 3,
        });
      }

      const candRows = headerRows.filter((r) => r.y < officeRow.y - 3).sort((a, b) => b.y - a.y);

      for (const span of officeSpans) {
        const spanCols = cols.filter((c) => c.center >= span.startX && c.center < span.endX);
        if (spanCols.length === 0) continue;
        const contest: OpenWiContest = {
          rawHeading: span.heading,
          candidates: [],
          writeInTotal: 0,
          printedTotalVotes: null,
          contestTotals: null,
          overvotes: 0,
          undervotes: 0,
          sawOverUnder: false,
        };
        let mismatch = false;
        for (const col of spanCols) {
          if (col.dataRows > 0 && col.dataSum !== col.printedTotal) {
            mismatch = true;
            break;
          }
          const parts: string[] = [];
          for (const row of candRows) {
            const cellGlyphs = row.items.filter(
              (g) => g.anchorX >= col.left && g.anchorX < col.right,
            );
            if (cellGlyphs.length > 0) {
              parts.push(cellGlyphs.map((g) => g.text).join(' '));
            }
          }
          const label = normalizeGridCandidateName(parts.join(' '));
          if (label !== '') addParsedRowToContest(contest, label, col.printedTotal);
        }
        if (!mismatch && (contest.candidates.length > 0 || contest.writeInTotal > 0)) {
          openList.push(contest);
        }
      }
    }
  }
  return openList;
}

// --- OCR Fallback for Image-Only County PDFs (Dunn, Polk, Sauk, Burnett, Waupaca) ----------------

export class WiPdfOcrUnavailableError extends OcrToolUnavailableError {
  override readonly name = 'WiPdfOcrUnavailableError';
}

export type WiCanvassOcrOptions = {
  readonly execFile?: OcrExecFileFn;
  readonly tracker?: OcrScanTracker;
};

const wiOcrScanTracker = new OcrScanTracker();

export function getWiOcrScanStats(): OcrScanStats {
  return wiOcrScanTracker.stats();
}

export function resetWiOcrScanStats(): void {
  wiOcrScanTracker.reset();
}

/**
 * Extracts text lines from an image-only scanned Wisconsin county canvass PDF using `pdftoppm`
 * and `tesseract`. Fails loudly with `WiPdfOcrUnavailableError` when either tool is missing from
 * PATH, and never masks missing OCR tools as an empty paper.
 */
export async function ocrWiCanvassPdfLines(
  raw: Uint8Array,
  opts: WiCanvassOcrOptions = {},
): Promise<readonly string[]> {
  if (raw.byteLength === 0) return [];
  const tracker = opts.tracker ?? wiOcrScanTracker;
  const runExec: OcrExecFileFn =
    opts.execFile ?? ((file, args, options) => execFileAsync(file, [...args], options));
  let workDir: string | null = null;
  try {
    workDir = await mkdtemp(join(tmpdir(), 'wi-canvass-ocr-'));
    const pdfPath = join(workDir, 'canvass.pdf');
    await writeFile(pdfPath, raw);
    try {
      await runExec('pdftoppm', ['-png', '-scale-to', '1700', pdfPath, join(workDir, 'page')], {
        timeout: 60_000,
      });
    } catch (error) {
      if (isMissingBinaryError(error)) {
        throw new WiPdfOcrUnavailableError('pdftoppm', 'pdftoppm is not installed on PATH');
      }
      throw error;
    }
    const pngs = (await readdir(workDir))
      .filter((name) => /^page-\d+\.png$/u.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const lines: string[] = [];
    for (const png of pngs) {
      try {
        const { stdout } = await runExec(
          'tesseract',
          [join(workDir, png), 'stdout', '--psm', '6'],
          { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 },
        );
        for (const line of stdout.split(/\r?\n/u)) {
          const trimmed = cleanCell(line).replace(/\s+/gu, ' ').trim();
          if (trimmed !== '') lines.push(trimmed);
        }
      } catch (error) {
        if (isMissingBinaryError(error)) {
          throw new WiPdfOcrUnavailableError('tesseract', 'tesseract is not installed on PATH');
        }
        throw error;
      }
    }
    tracker.record(lines.length > 0);
    return lines;
  } finally {
    if (workDir !== null) {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

// --- Auto-Detecting Document Entry Point ---------------------------------------------------------

function isPdfBytes(raw: Uint8Array): boolean {
  return (
    raw.byteLength >= 5 &&
    raw[0] === 0x25 && // %
    raw[1] === 0x50 && // P
    raw[2] === 0x44 && // D
    raw[3] === 0x46 && // F
    raw[4] === 0x2d // -
  );
}

function detectTextFormat(text: string): 'html' | 'csv' | 'text' {
  const head = text.slice(0, 1000).trimStart();
  if (/^<!doctype\s+html|^<html\b|<table\b/iu.test(head)) return 'html';
  const firstLines = text.split(/\r?\n/u).slice(0, 6);
  if (
    firstLines.some(
      (line) =>
        line.includes(',') &&
        /\b(?:contest|office|race)\b/iu.test(line) &&
        /\b(?:candidate|choice)\b/iu.test(line) &&
        /\b(?:votes?|total)\b/iu.test(line),
    )
  ) {
    return 'csv';
  }
  return 'text';
}

/**
 * Parses a Wisconsin county canvass file (PDF, HTML, CSV, or plain text) into verified county
 * constitutional officer tallies. Never returns `official: true` or tallies if any unofficial
 * marker appears anywhere in the document text.
 */
export async function parseWiCountyCanvassDocument(
  raw: Uint8Array,
  options?: WiCanvassParseOptions,
): Promise<WiCanvassParseResult> {
  if (raw.byteLength === 0) {
    const ref = lookupWiCounty(options?.fips) ?? lookupWiCounty(options?.county);
    return {
      status: 'empty_or_scan',
      official: false,
      certificationDate: null,
      county: ref?.county ?? null,
      fips: ref?.fips ?? null,
      format: options?.format ?? 'text',
      reason: 'empty_document',
      tallies: [],
      contests: [],
      withheldCount: 0,
    };
  }

  if (options?.format === 'pdf' || isPdfBytes(raw)) {
    const pdfLines = await extractCanvassPdfLines(raw, { sourceId: WI_CANVASS_SOURCE_ID });
    const nonWsChars = pdfLines.join('').replace(/\s+/gu, '').length;
    if (nonWsChars < 20) {
      const ocrFn = options?.ocrPdfLines ?? ocrWiCanvassPdfLines;
      const ocrLines = await ocrFn(raw);
      if (ocrLines.length > 0) {
        return parseWiCountyCanvassLines(ocrLines, { ...options, format: 'pdf' });
      }
      return parseWiCountyCanvassLines(pdfLines, { ...options, format: 'pdf' });
    }

    const lineResult = parseWiCountyCanvassLines(pdfLines, { ...options, format: 'pdf' });
    if (lineResult.status === 'ok' || !lineResult.official) {
      return lineResult;
    }

    // For wide multi-contest town-by-town landscape sheets (Trempealeau, Pepin, Washburn),
    // align office headers and candidate columns directly by PDF glyph coordinates.
    const gridOpen = await extractWiTownGridContests(raw);
    if (gridOpen.length > 0) {
      const gridResult = buildFinalResult(gridOpen, {
        county: lineResult.county,
        fips: lineResult.fips,
        format: 'pdf',
        officialReason: 'certified_board_of_canvassers',
        certificationDate: lineResult.certificationDate,
        electionLabel: options?.electionLabel ?? '2026 General Election',
        countyOfficesOnly: options?.countyOfficesOnly !== false,
      });
      if (gridResult.status === 'ok') return gridResult;
    }
    return lineResult;
  }

  const text = decodeText(raw);
  const format = options?.format ?? detectTextFormat(text);
  if (format === 'html') return parseWiCountyCanvassHtml(text, { ...options, format: 'html' });
  if (format === 'csv') return parseWiCountyCanvassCsv(text, { ...options, format: 'csv' });
  return parseWiCountyCanvassLines(text.split(/\r?\n/u), { ...options, format: 'text' });
}

// --- Index Page Link Discovery -------------------------------------------------------------------

export type WiDiscoveredCanvassLink = {
  readonly url: string;
  readonly label: string;
  readonly format: 'pdf' | 'csv' | 'html';
};

const NOV_2026_LINK_RE =
  /(?:11[-_./ ]0?3[-_./ ](?:20)?26|nov(?:ember)?[-_ .]+3(?:rd)?[-_, .]+2026|2026[-_./ ]?11[-_./ ]?03|2026\s+general\s+election|general\s+election\s+2026)/iu;

/**
 * Discovers candidate November 3, 2026 official canvass links on a Wisconsin county clerk's
 * election results index page, excluding links clearly labeled unofficial or from other years.
 */
export function discoverWiCountyCanvassLinks(
  html: string,
  pageUrl: string,
): readonly WiDiscoveredCanvassLink[] {
  const $ = load(html);
  const baseHost = new URL(pageUrl).hostname.toLowerCase();
  const seen = new Set<string>();
  const found: WiDiscoveredCanvassLink[] = [];

  $('a[href]').each((_, anchor) => {
    const href = ($(anchor).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || /^(?:javascript|mailto):/iu.test(href)) return;

    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:') return;
    if (resolved.hostname.toLowerCase() !== baseHost) return;

    const label = cleanCell($(anchor).text()).replace(/\s+/gu, ' ');
    const combined = `${label} ${decodeURIComponent(resolved.pathname)}`;
    if (!NOV_2026_LINK_RE.test(combined)) return;
    if (UNOFFICIAL_TEXT_RE.test(combined)) return;

    const lowerPath = resolved.pathname.toLowerCase();
    const format: 'pdf' | 'csv' | 'html' =
      lowerPath.endsWith('.csv') || /\bcsv\b/iu.test(label)
        ? 'csv'
        : lowerPath.endsWith('.pdf') ||
            /\/documentcenter\/view\//iu.test(lowerPath) ||
            /\bpdf\b/iu.test(label)
          ? 'pdf'
          : 'html';

    const url = resolved.toString();
    if (seen.has(url)) return;
    seen.add(url);
    found.push({ url, label, format });
  });

  return found;
}

// --- StateResultsSource Registration -------------------------------------------------------------

function directCanvassEntries(): readonly (WiCountyCanvassSource & {
  readonly directCanvassUrl: string;
})[] {
  return WI_COUNTY_CANVASS_CATALOG.filter(
    (entry): entry is WiCountyCanvassSource & { readonly directCanvassUrl: string } =>
      entry.directCanvassUrl !== null && entry.separateReader === undefined,
  );
}

function fileExtensionFor(entry: WiCountyCanvassSource): string {
  const url = entry.directCanvassUrl ?? '';
  const path = new URL(url).pathname.toLowerCase();
  if (path.endsWith('.csv')) return 'csv';
  if (path.endsWith('.html') || path.endsWith('.htm')) return 'html';
  return 'pdf';
}

export const wiCountyCanvassResults: StateResultsSource = {
  id: WI_CANVASS_SOURCE_ID,
  state: 'WI',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official Results',
  severalPerDate: true,
  countyScoped: true,
  parserVersion: 2,

  expectedExportUrls(date: string): readonly string[] {
    if (date !== WI_CANVASS_ELECTION_DATE) return [];
    return directCanvassEntries().map((entry) => entry.directCanvassUrl);
  },

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve([WI_CANVASS_ELECTION_DATE]);
  },

  async fetchDate(ctx: RunContext, date: string): Promise<StoredExport | null> {
    if (date !== WI_CANVASS_ELECTION_DATE) return null;
    const storedForDate = (await listStoredExports(ctx, wiCountyCanvassResults)).filter(
      (item) => item.date === date,
    );
    const previousByUrl = new Map(storedForDate.map((item) => [item.url, item]));
    let first: StoredExport | null = null;
    for (const entry of directCanvassEntries()) {
      try {
        const stored = await downloadExport(ctx, wiCountyCanvassResults, {
          date,
          url: entry.directCanvassUrl,
          fileName: `${entry.fips}-canvass.${fileExtensionFor(entry)}`,
          previous: previousByUrl.get(entry.directCanvassUrl) ?? null,
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ResultsFetchError || error instanceof ForbiddenHostError) {
          ctx.log.warn('results_export.county_fetch_failed', {
            state: 'WI',
            source: WI_CANVASS_SOURCE_ID,
            fips: entry.fips,
            reason: error instanceof ResultsFetchError ? error.reason : 'forbidden_host',
          });
          continue;
        }
        throw error;
      }
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const countyRef = wiCountyFromStored(stored);
    const countyLabel =
      countyRef !== null
        ? `${countyRef.fips} (${countyRef.county})`
        : (stored.objectKey.split('/').at(-1) ?? stored.objectKey);
    let parsed: WiCanvassParseResult;
    try {
      parsed = await parseWiCountyCanvassDocument(raw, {
        county: countyRef?.county ?? null,
        fips: countyRef?.fips ?? null,
      });
    } catch (error) {
      if (error instanceof ResultsFormatError) {
        throw new ResultsFormatError(
          WI_CANVASS_SOURCE_ID,
          `Wisconsin county canvass ${countyLabel} failed: ${error.message}`,
        );
      }
      throw error;
    }
    if (parsed.status !== 'ok' || !parsed.official || parsed.tallies.length === 0) {
      throw new ResultsFormatError(
        WI_CANVASS_SOURCE_ID,
        `Wisconsin county canvass ${countyLabel} rejected (${parsed.status}: ${parsed.reason})`,
      );
    }
    return parsed.tallies;
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const parsed = await parseWiCountyCanvassDocument(raw);
    if (parsed.status !== 'ok' || !parsed.official || parsed.tallies.length === 0) {
      throw new ResultsFormatError(
        WI_CANVASS_SOURCE_ID,
        `Wisconsin county canvass rejected (${parsed.status}: ${parsed.reason})`,
      );
    }
    return parsed.tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const countyRef = wiCountyFromStored(stored);
      const parsed = await parseWiCountyCanvassDocument(raw, {
        county: countyRef?.county ?? null,
        fips: countyRef?.fips ?? null,
      });
      return parsed.status === 'ok' && parsed.official && parsed.tallies.length > 0;
    } catch {
      return false;
    }
  },
};

export const SOURCE: StateResultsSource = wiCountyCanvassResults;
