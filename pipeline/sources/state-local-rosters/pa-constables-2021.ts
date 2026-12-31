// Pennsylvania 2021/2023 county election results reader for municipal constables and township
// auditors, paired with the Erie County Court of Common Pleas certified constables list reader.
//
// Reads county election summary reports (PDF, LiveVoterTurnout XML, WPRDC CSV, and HTML) in a
// single pass to produce:
// 1. Constable contest winners (with leading party words like `DEM`, `REP`, `DAR` stripped) to
//    join against PCCD certified constables by county and name.
// 2. Constable office seat counts and ward rosters (for boroughs, cities, and townships whose
//    constable office size is established by the 2021 municipal ballot).
// 3. Six-year township auditor winners (2021–2028 term) ONLY where the statewide PA DCED local
//    officials directory lists fewer than three auditors for that township.
//
// Also reads verified county court/clerk certified constable lists — starting with the Erie
// County Court of Common Pleas list (`courts.eriecountypa.gov`) — streaming strictly in memory
// (`transientStream: true`), dropping every deputy or vacant line, and stripping all private
// contact details (home addresses, PO boxes, phones, emails, ZIP codes).
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import { extractPdfLines } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { pdfPageLines, type PdfLine } from './batch23-shared.ts';
import { byteOrder } from './judicial-helpers-batch2.ts';
import {
  normalizePaConstableCounty,
  parsePaCertEndDate,
  parsePaConstableName,
  parsePaMunicipalityUnit,
  requiresPaMunicipalityTypeWord,
  stripPaPartyPrefix,
} from './pa-pccd-constables.ts';
import type { PaCountyConstableWinner, ParsedPaMunicipalityUnit } from './pa-pccd-constables.ts';
import {
  filterServablePaWriteInAwards,
  historicalDeclinedPaWriteInAwards,
  joinPaWriteInAcceptanceStatus,
} from '../state-results/pa-writein-acceptance.ts';
import type {
  PaAcceptanceStatusRow,
  PaWriteInAcceptanceDecision,
  PaWriteInAcceptanceJoinResult,
  PaWriteInAwardInput,
} from '../state-results/pa-writein-acceptance.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  FetchFailure,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['pa-county-constable-results-2021', 'pa-erie-court-constables'] as const;

export const PA_ERIE_COURT_CONSTABLES_LANDING_URL =
  'https://courts.eriecountypa.gov/index.php/courts/constables/';

export const PA_ERIE_COURT_CONSTABLES_URL =
  'https://courts.eriecountypa.gov/wp-content/uploads/2026/08/Constables-2026-8-27-26-update.pdf';

export const PA_ERIE_COURT_CONSTABLES: DirectorySource = {
  key: 'pa-erie-court-constables',
  state: 'PA',
  name: 'Erie County Court of Common Pleas Certified Constables List',
  publisher: 'Court of Common Pleas of Erie County, Pennsylvania',
  url: PA_ERIE_COURT_CONSTABLES_URL,
  hosts: ['courts.eriecountypa.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Streams the Erie County Court of Common Pleas certified constables PDF strictly in memory (transientStream), dropping all deputy and vacant rows and stripping all private contact details while retaining only municipality/ward, name, and certificate/term end date.',
};

export const PA_COUNTY_CONSTABLE_RESULTS_2021: DirectorySource = {
  key: 'pa-county-constable-results-2021',
  state: 'PA',
  name: 'Pennsylvania County 2021/2023 Municipal Election Results (Constables and Township Auditors)',
  publisher: 'Pennsylvania County Boards of Elections',
  url: 'https://www.adamscountypa.gov/getmedia/bf5f7072-c4b5-451e-ba8f-23055601eb1e/2021ElectionSummary.pdf',
  hosts: [
    'www.adamscountypa.gov',
    'data.wprdc.org',
    'www.co.armstrong.pa.us',
    'www.beavercountypa.gov',
    'www.berkspa.gov',
    'www.blaircountypa.gov',
    'www.buckscounty.gov',
    'www.butlercountypa.gov',
    'www.cameroncountypa.com',
    'www.carboncountypa.gov',
    'centrecountypa.gov',
    'www.chesco.org',
    'www.co.clarion.pa.us',
    'clearfieldcountypa.gov',
    'crawfordcountypa.net',
    'election.co.delaware.pa.us',
    'eriecountypa.gov',
    'www.fayettecountypa.org',
    'www.co.fulton.pa.us',
    'greenecountypa.gov',
    'www.huntingdoncountypa.gov',
    'www.indianacountypa.gov',
    'www.jeffersoncountypa.gov',
    'www.juniatacountypa.gov',
    'vr.co.lancaster.pa.us',
    'lawrencecountypa.gov',
    'www.lebanoncountypa.gov',
    'www.livevoterturnout.com',
    'www.luzernecounty.org',
    'www.lycomingcountypa.gov',
    'www.mercercountypa.gov',
    'www.mifflincountypa.gov',
    'assets.montgomerycountypa.gov',
    'www.montourcounty.gov',
    'www.norcopa.gov',
    'www.northumberlandcountypa.gov',
    'www.pikepa.org',
    'www.co.schuylkill.pa.us',
    'www.co.somerset.pa.us',
    'www.sullivancountypa.gov',
    'www.susqco.com',
    'www.venangocountypa.gov',
    'warrencountypa.gov',
    'cms.washingtoncopa.gov',
    'www.waynecountypa.gov',
    'wyomingcountypa.gov',
  ],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termEnd', 'selection'],
  notes:
    'Reads 2021 and 2023 Pennsylvania county election result files in one pass for municipal constable town/ward/size tables (for PCCD joining and seat sizing) and six-year township auditors where the state local officials directory has fewer than three.',
};

export type PaCountyResultFormat = 'pdf' | 'xml' | 'csv' | 'html';
export type PaResultOfficialStatus = 'official' | 'unofficial';
export type PaConstableElectionYear = 2021 | 2023 | 2027;

export const PA_2027_CONSTABLE_ELECTION_DATE = '2027-11-02' as const;

export type PaCountyResultSourceSpec = {
  readonly id: string;
  readonly county: string;
  readonly electionYear: PaConstableElectionYear;
  readonly format: PaCountyResultFormat;
  readonly officialStatus: PaResultOfficialStatus;
  readonly url: string;
  /** Optional separate county write-in tally file paired with the regular county results file. */
  readonly writeInUrl?: string | undefined;
  readonly writeInFormat?: PaCountyResultFormat | undefined;
};

/** Returns the ISO date of the first Monday in January for `year`. */
export function firstMondayOfJanuary(year: number): string {
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const dow = jan1.getUTCDay();
  const day = 1 + (dow === 1 ? 0 : (8 - dow) % 7);
  return `${String(year)}-01-${String(day).padStart(2, '0')}`;
}

/**
 * Computes statutory 6-year Pennsylvania constable term start and end dates from the first Monday
 * in January following the municipal election (44 Pa.C.S. § 7111).
 * Example: 2027-11-02 election -> 2028-01-03 through 2034-01-02.
 */
export function paConstableTermDates(electionYear: PaConstableElectionYear): {
  readonly termStart: string;
  readonly termEnd: string;
} {
  return {
    termStart: firstMondayOfJanuary(electionYear + 1),
    termEnd: firstMondayOfJanuary(electionYear + 7),
  };
}

/** Builds a Nov 2, 2027 PA county constable result source entry with optional separate write-in file. */
export function buildPa2027CountyResultSource(input: {
  readonly county: string;
  readonly format: PaCountyResultFormat;
  readonly url: string;
  readonly officialStatus?: PaResultOfficialStatus | undefined;
  readonly writeInUrl?: string | undefined;
  readonly writeInFormat?: PaCountyResultFormat | undefined;
}): PaCountyResultSourceSpec {
  const slug = input.county.trim().toLowerCase().replace(/\s+/gu, '-');
  return {
    id: `pa-${slug}-2027`,
    county: input.county.trim(),
    electionYear: 2027,
    format: input.format,
    officialStatus: input.officialStatus ?? 'official',
    url: input.url,
    ...(input.writeInUrl !== undefined ? { writeInUrl: input.writeInUrl } : {}),
    ...(input.writeInFormat !== undefined ? { writeInFormat: input.writeInFormat } : {}),
  };
}

/**
 * Nov 2, 2027 Pennsylvania county result source registry across 15 counties ready for the
 * 2027 municipal constable cycle (6-year terms running 2028-01-03 to 2034-01-02).
 */
export const PA_2027_COUNTY_RESULT_SOURCES: readonly PaCountyResultSourceSpec[] = Object.freeze([
  buildPa2027CountyResultSource({
    county: 'Adams',
    format: 'pdf',
    url: 'https://www.adamscountypa.gov/departments/electionsandvoterregistration/electionresults',
  }),
  buildPa2027CountyResultSource({
    county: 'Allegheny',
    format: 'csv',
    url: 'https://data.wprdc.org/dataset/allegheny-county-election-results',
  }),
  buildPa2027CountyResultSource({
    county: 'Beaver',
    format: 'pdf',
    url: 'https://www.beavercountypa.gov/departments/election-bureau/election-results',
  }),
  buildPa2027CountyResultSource({
    county: 'Berks',
    format: 'pdf',
    url: 'https://www.berkspa.gov/departments/election-services/election-results',
  }),
  buildPa2027CountyResultSource({
    county: 'Bucks',
    format: 'pdf',
    url: 'https://www.buckscounty.gov/252/Election-Results',
  }),
  buildPa2027CountyResultSource({
    county: 'Butler',
    format: 'pdf',
    url: 'https://www.butlercountypa.gov/296/Election-Results',
  }),
  buildPa2027CountyResultSource({
    county: 'Centre',
    format: 'pdf',
    url: 'https://centrecountypa.gov/275/Election-Results',
  }),
  buildPa2027CountyResultSource({
    county: 'Chester',
    format: 'pdf',
    url: 'https://www.chesco.org/156/Voter-Services',
  }),
  buildPa2027CountyResultSource({
    county: 'Delaware',
    format: 'html',
    url: 'https://election.co.delaware.pa.us/eb/November_2027/reports/Cumulative.html',
  }),
  buildPa2027CountyResultSource({
    county: 'Erie',
    format: 'pdf',
    url: 'https://eriecountypa.gov/departments/elections-voting/election-results/',
  }),
  buildPa2027CountyResultSource({
    county: 'Lancaster',
    format: 'html',
    url: 'https://vr.co.lancaster.pa.us/ElectionReturns/November_2,_2027_-_Municipal_Election/Categories.html',
  }),
  buildPa2027CountyResultSource({
    county: 'Lehigh',
    format: 'xml',
    url: 'https://www.livevoterturnout.com/ENR/lehighpaenr/index.html',
  }),
  buildPa2027CountyResultSource({
    county: 'Luzerne',
    format: 'pdf',
    url: 'https://www.luzernecounty.org/571/Election-Results',
  }),
  buildPa2027CountyResultSource({
    county: 'Montgomery',
    format: 'pdf',
    url: 'https://assets.montgomerycountypa.gov/election-results/2027-municipal',
  }),
  buildPa2027CountyResultSource({
    county: 'Northampton',
    format: 'pdf',
    url: 'https://www.norcopa.gov/elections-results',
  }),
]);

/** Verified 2021 and 2023 Pennsylvania county election result files for constables and auditors. */
export const PA_2021_COUNTY_RESULT_SOURCES: readonly PaCountyResultSourceSpec[] = Object.freeze([
  {
    id: 'pa-adams-2021',
    county: 'Adams',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.adamscountypa.gov/getmedia/bf5f7072-c4b5-451e-ba8f-23055601eb1e/2021ElectionSummary.pdf',
  },
  {
    id: 'pa-allegheny-2021',
    county: 'Allegheny',
    electionYear: 2021,
    format: 'csv',
    officialStatus: 'official',
    url: 'https://data.wprdc.org/datastore/dump/73b61240-e3c5-444c-bd1b-68d19d5eb4d5',
  },
  {
    id: 'pa-armstrong-2021',
    county: 'Armstrong',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.co.armstrong.pa.us/images/resources/pastelectionresults/2021/2021nov/official/totals.pdf',
  },
  {
    id: 'pa-beaver-2021',
    county: 'Beaver',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.beavercountypa.gov/getmedia/32706371-5dab-436d-8241-c858d3bfa6bb/SummaryResults11022021.pdf',
  },
  {
    id: 'pa-berks-2021',
    county: 'Berks',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.berkspa.gov/getmedia/7ef24e93-b6ea-4178-8ad4-f9efeb9b3967/OfficialResultsNov2021.pdf',
  },
  {
    id: 'pa-blair-2021',
    county: 'Blair',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.blaircountypa.gov/getmedia/acbad864-92ed-4ab0-88aa-aa2ce7ac5305/2021-Summary-Results.pdf',
  },
  {
    id: 'pa-bucks-2021',
    county: 'Bucks',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.buckscounty.gov/Archive.aspx?ADID=434',
  },
  {
    id: 'pa-butler-2021',
    county: 'Butler',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.butlercountypa.gov/DocumentCenter/View/3969/Election-Summary-Report-PDF',
  },
  {
    id: 'pa-cameron-2021',
    county: 'Cameron',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.cameroncountypa.com/Document_Center/Election/2021%20General/OFFICIAL%20CANVASS%2011-2-21.pdf',
  },
  {
    id: 'pa-carbon-2021',
    county: 'Carbon',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.carboncountypa.gov/Document%20Center/Service/Elections%20Voter%20Registration/Results/Past/2021/SKM_454e21112416350.pdf',
  },
  {
    id: 'pa-centre-2021',
    county: 'Centre',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://centrecountypa.gov/DocumentCenter/View/41164/2021-Municipal-Accumulated-Results',
  },
  {
    id: 'pa-chester-2021',
    county: 'Chester',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.chesco.org/DocumentCenter/View/65119',
  },
  {
    id: 'pa-clarion-2021',
    county: 'Clarion',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.co.clarion.pa.us/calendar_app/Document%20Center/Department/Election/2021/2021%20Nov%20Official.pdf',
  },
  {
    id: 'pa-clearfield-2021',
    county: 'Clearfield',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://clearfieldcountypa.gov/DocumentCenter/View/287/November-2-2021--Election-Summary',
  },
  {
    id: 'pa-crawford-2021',
    county: 'Crawford',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://crawfordcountypa.net/wp-content/uploads/2026/02/2021G_local.pdf',
  },
  {
    id: 'pa-delaware-2021',
    county: 'Delaware',
    electionYear: 2021,
    format: 'html',
    officialStatus: 'official',
    url: 'https://election.co.delaware.pa.us/eb/November_2021/reports/Cumulative.html',
  },
  {
    id: 'pa-erie-2021',
    county: 'Erie',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://eriecountypa.gov/wp-content/uploads/2021/11/Official-Results.pdf',
  },
  {
    id: 'pa-fayette-2021',
    county: 'Fayette',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.fayettecountypa.org/DocumentCenter/View/4614',
  },
  {
    id: 'pa-fulton-2021',
    county: 'Fulton',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.co.fulton.pa.us/files/elections/results/2021b%20Certified%20Results.pdf',
  },
  {
    id: 'pa-greene-2021',
    county: 'Greene',
    electionYear: 2021,
    format: 'html',
    officialStatus: 'official',
    url: 'https://greenecountypa.gov/elections/Default.aspx?PageLayout=SUMMARY&Election=20054',
  },
  {
    id: 'pa-huntingdon-2021',
    county: 'Huntingdon',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.huntingdoncountypa.gov/getmedia/46ca5b45-aa62-43de-8f45-1d814a14e6ef/Election-Summary-Results-Report_Nov-2021.pdf',
  },
  {
    id: 'pa-indiana-2021',
    county: 'Indiana',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.indianacountypa.gov/wp-content/uploads/2021-November-Summary-Results-Report.pdf',
  },
  {
    id: 'pa-jefferson-2021',
    county: 'Jefferson',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.jeffersoncountypa.gov/wp-content/uploads/2017/11/ElectionSummaryReportRPT11-17-21.pdf',
  },
  {
    id: 'pa-juniata-2021',
    county: 'Juniata',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.juniatacountypa.gov/DocumentCenter/View/430/2021-General-Election-Summary-Report-PDF',
  },
  {
    id: 'pa-lancaster-2021',
    county: 'Lancaster',
    electionYear: 2021,
    format: 'html',
    officialStatus: 'official',
    url: 'https://vr.co.lancaster.pa.us/ElectionReturns/November_2,_2021_-_Municipal_Election/Categories.html',
  },
  {
    id: 'pa-lawrence-2021',
    county: 'Lawrence',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://lawrencecountypa.gov/getmedia/650e9d9b-e842-4098-a2af-49d708d70fbd/2021-General-Election-Results-Nov-2,-2021.pdf',
  },
  {
    id: 'pa-lebanon-2021',
    county: 'Lebanon',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.lebanoncountypa.gov/getmedia/cf7b016f-4ac0-4109-a16a-1212b646ddf0/2021-Municipal-Election-Summary-Results.pdf',
  },
  {
    id: 'pa-lebanon-2023',
    county: 'Lebanon',
    electionYear: 2023,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.lebanoncountypa.gov/getmedia/2be7592b-241c-4ae9-acb4-ed79bb6468e3/Final-Summary-Report-Municipal-2023_Reg-Voters-Included.pdf',
  },
  {
    id: 'pa-lehigh-2021',
    county: 'Lehigh',
    electionYear: 2021,
    format: 'xml',
    officialStatus: 'unofficial',
    url: 'https://www.livevoterturnout.com/ENR/lehighpaenr/1/summary_1.xml',
  },
  {
    id: 'pa-luzerne-2021',
    county: 'Luzerne',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'unofficial',
    url: 'https://www.luzernecounty.org/DocumentCenter/View/27104/Unofficial-Luzerne-County-2021-General-Election-Summary-Report',
  },
  {
    id: 'pa-lycoming-2021',
    county: 'Lycoming',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.lycomingcountypa.gov/Documents/Government/Departments/Voter%20Services/PreviousResults/2021MEOfficial.pdf',
  },
  {
    id: 'pa-mercer-2021',
    county: 'Mercer',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.mercercountypa.gov/election/Election.Results/2021/GENERAL/Summary.pdf',
  },
  {
    id: 'pa-mifflin-2021',
    county: 'Mifflin',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.mifflincountypa.gov/getmedia/4d9461a4-1de3-4ab0-bc3f-4c65c4ee103c/Official-Results',
  },
  {
    id: 'pa-montgomery-2021',
    county: 'Montgomery',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://assets.montgomerycountypa.gov/files/2026-04/ge21-results-book-5521.pdf',
  },
  {
    id: 'pa-montour-2021',
    county: 'Montour',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.montourcounty.gov/getmedia/9ffe7472-e545-457a-ad00-e76946b0e1fd/Official-Election-Results-November-2021.pdf',
  },
  {
    id: 'pa-northampton-2021',
    county: 'Northampton',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.norcopa.gov/corecode/uploads/document6/uploaded_pdfs/corecode/ge2021_242.pdf',
  },
  {
    id: 'pa-northumberland-2021',
    county: 'Northumberland',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.northumberlandcountypa.gov/htdocs/wp-content/uploads/documents/elections/2021_1102_official/overall.pdf',
  },
  {
    id: 'pa-pike-2021',
    county: 'Pike',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.pikepa.org/Document%20Center/Government/Election%20Office/Past%20Election%20Results/2021-General-Election-Results.pdf',
  },
  {
    id: 'pa-schuylkill-2021',
    county: 'Schuylkill',
    electionYear: 2021,
    format: 'html',
    officialStatus: 'unofficial',
    url: 'https://www.co.schuylkill.pa.us/info/Offices/Election/Election/Results/Info.csp',
  },
  {
    id: 'pa-somerset-2021',
    county: 'Somerset',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.co.somerset.pa.us/files/voter_files/ElectionResults/2021/F2021Results.pdf',
  },
  {
    id: 'pa-sullivan-2021',
    county: 'Sullivan',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.sullivancountypa.gov/s/OFFICIAL-Election-Results-Municipal-2021.pdf',
  },
  {
    id: 'pa-susquehanna-2021',
    county: 'Susquehanna',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.susqco.com/getmedia/85a32ced-9533-4c01-9af3-0e92af0ecd0e/2021-Municipal-General-Election-Certified-Results.pdf',
  },
  {
    id: 'pa-venango-2021',
    county: 'Venango',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.venangocountypa.gov/Documents/Government/Voters%20and%20Elections/Election%20Results%20Archive/2021%20General%20Municipal%20Election%20Official%20Results.pdf',
  },
  {
    id: 'pa-warren-2021',
    county: 'Warren',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://warrencountypa.gov/DocumentCenter/View/1392/ElectionSummaryReportRPTpdf-11-12-21',
  },
  {
    id: 'pa-washington-2021',
    county: 'Washington',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://cms.washingtoncopa.gov/uploads/2021_Election_Official_Results_Election_Summary_cfad6073fc.pdf',
  },
  {
    id: 'pa-wayne-2021',
    county: 'Wayne',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://www.waynecountypa.gov/Archive.aspx?ADID=218',
  },
  {
    id: 'pa-wyoming-2021',
    county: 'Wyoming',
    electionYear: 2021,
    format: 'pdf',
    officialStatus: 'official',
    url: 'https://wyomingcountypa.gov/wp-content/uploads/2021-General-official-election-results.pdf',
  },
]);

const MAX_DOC_BYTES = 20_000_000;
const IsoDateSchema = z.iso.date();

// --- Shared parsing helpers ------------------------------------------------------------------

const CONSTABLE_CONTEST_RE = /\b(?:high\s+)?constable\b/iu;
const DEPUTY_LINE_RE =
  /\b(?:deputy|dep\.?|appointed|assistant|asst\.?|interim|acting|inactive|revoked|suspended|expired|deceased|resigned|retired|terminated|decertified)\b/iu;
const VACANT_MARKER_RE = /\b(?:vacant|vacancy|unfilled|open\s+seat|no\s+constable)\b/iu;
const AUDITOR_CONTEST_RE = /\bauditor\b/iu;
const COUNTY_AUDITOR_RE = /\bcounty\s+auditor\b|\bauditor\s+general\b/iu;
const SHORT_TERM_RE =
  /\b(?:2|4)\s*[-]?\s*(?:year|yr\.?)(?:\s+term)?\b|\bunexpired\b|\bto\s+fill\s+(?:a\s+)?vacancy\b/iu;
const SIX_YEAR_TERM_RE = /\b6\s*[-]?\s*(?:year|yr\.?)(?:\s+term)?\b|\bfull\s+term\b/iu;
const VOTE_FOR_RE = /\bvote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+)?(\d+)\b/iu;
const NON_CANDIDATE_RE =
  /^(?:write[\s-]*in(?:\s+totals?|\s+votes?|\s+candidates?)?|total(?:\s+votes|\s+ballots)?|cast\s+votes?|overvotes?|undervotes?|unassigned|scattered|none|blank|no\s+(?:valid\s+)?(?:petition|candidate)s?(?:\s+filed)?|precincts?\s+reporting|registered\s+voters|ballots?\s+cast|turnout|statistics)$/iu;
const NO_CANDIDATE_PHRASE_RE =
  /\b(?:no\s+valid\s+petition\s+filed|no\s+candidate\s+filed|no\s+candidates?\s+on\s+ballot)\b/iu;
const WRITE_IN_ROW_RE = /^write[\s-]*in(?:s|\s+totals?|\s+votes?|\s+candidates?)?$/iu;

const PHONE_RE = /(?<!\d)(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/gu;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const CITY_STATE_ZIP_TAIL = String.raw`(?:,\s*[A-Za-z][A-Za-z .'-]{1,32})?(?:,?\s+(?:PA|Pennsylvania),?\s*\d{5}(?:-\d{4})?)?`;
const PO_BOX_RE = new RegExp(
  String.raw`\bP\.?\s*O\.?\s*Box\s+[A-Za-z0-9-]+${CITY_STATE_ZIP_TAIL}`,
  'giu',
);
const STREET_ADDR_RE = new RegExp(
  String.raw`\b\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Blvd|Boulevard|Dr(?:ive)?|Ln|Lane|Ct|Court|Pl(?:ace)?|Way|Cir(?:cle)?|Pkwy|Parkway|Hwy|Highway|Trl|Trail|Pike|Ext(?:ension)?|Terr?(?:ace)?|Loop|Run|Pass|Row)\b\.?(?:\s*,?\s*(?:Apt|Suite|Ste|Unit|#)\s*[A-Za-z0-9-]+)?${CITY_STATE_ZIP_TAIL}`,
  'giu',
);
const RR_BOX_RE = new RegExp(
  String.raw`\bR\.?R\.?\s*\d+\s*,?\s*Box\s*\d+${CITY_STATE_ZIP_TAIL}`,
  'giu',
);
const PA_ZIP_RE = /\b(?:PA|Pennsylvania),?\s*\d{5}(?:-\d{4})?\b/giu;

/** Strips private contact details (phones, emails, street/RR addresses, PO boxes, PA ZIPs). */
export function stripPrivateContactDetails(raw: string): string {
  return words(
    raw
      .replace(EMAIL_RE, ' ')
      .replace(PO_BOX_RE, ' ')
      .replace(RR_BOX_RE, ' ')
      .replace(STREET_ADDR_RE, ' ')
      .replace(PA_ZIP_RE, ' ')
      .replace(PHONE_RE, ' '),
  ).replace(/[,;\s]+$/u, '');
}

export type PaBallotCandidateTally = {
  readonly rawName: string;
  readonly votes: number;
  readonly isWriteIn: boolean;
};

export type PaConstableContestOutcome = 'ballot_winner' | 'write_in_only' | 'no_candidate';

export type PaConstableContestResult = {
  readonly county: string;
  readonly electionYear: PaConstableElectionYear;
  readonly termStart: string;
  readonly termEnd: string;
  readonly officialStatus: PaResultOfficialStatus;
  readonly municipality: string;
  readonly unitKind: DirectoryUnitKind;
  readonly ward: string | null;
  readonly voteFor: number;
  readonly outcomeKind: PaConstableContestOutcome;
  readonly winners: readonly {
    readonly rawCandidateName: string;
    readonly holder: HolderName;
    readonly personKey: string;
    readonly party: string | null;
    readonly votes: number;
  }[];
  readonly writeInTotal: number;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type PaConstableBoardSizeRecord = {
  readonly county: string;
  readonly municipality: string;
  readonly unitKind: DirectoryUnitKind;
  readonly electionYear: PaConstableElectionYear;
  readonly seatCount: number;
  readonly arrangement: 'at_large' | 'by_district';
  readonly wards: readonly string[];
  readonly wardSeatCounts: Readonly<Record<string, number>>;
  readonly hasHighConstable: boolean;
  readonly sourceUrl: string;
  readonly derivedFrom: string;
};

export type PaTownshipAuditorWinner = {
  readonly county: string;
  readonly township: string;
  readonly electionYear: PaConstableElectionYear;
  readonly officialStatus: PaResultOfficialStatus;
  readonly termEnd: string;
  readonly holder: HolderName;
  readonly personKey: string;
  readonly party: string | null;
  readonly votes: number;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type Pa2021CountyResultsParse = {
  readonly constables: readonly PaConstableContestResult[];
  readonly boardSizes: readonly PaConstableBoardSizeRecord[];
  readonly auditors: readonly PaTownshipAuditorWinner[];
  readonly unread: readonly string[];
};

function cleanContestHeadingPlace(
  rawHeading: string,
  roleKind: 'constable' | 'auditor',
): {
  readonly placeText: string;
  readonly isHighConstable: boolean;
} {
  let text = words(rawHeading);
  // Remove leading party markers, term annotations, and Vote For clauses from the contest title.
  text = text
    .replace(/^(?:DEM|REP|DAR|D\/R|R\/D|DEMOCRATIC|REPUBLICAN)\s*[-–—:]?\s+/iu, '')
    .replace(
      /\(\s*(?:vote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+)?\d+|(?:\d+[- ]?(?:year|yr\.?)|full|unexpired)\s+term|\d+\s+yr\.?)\s*\)/giu,
      ' ',
    )
    .replace(/\bvote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+)?\d+\b/giu, ' ')
    .replace(/\b(?:\d+[- ]?(?:year|yr\.?)\s+term|full\s+term|\d+\s*yr\.?)\b/giu, ' ');

  const isHighConstable = roleKind === 'constable' && /\bhigh\s+constable\b/iu.test(text);

  if (roleKind === 'constable') {
    text = text
      .replace(/\b(?:high\s+)?constables?\b/giu, ' ')
      .replace(/^\s*(?:of|for|-|–|—|:|,)\s*/u, '')
      .replace(/\s*(?:of|for|-|–|—|:|,)\s*$/u, '');
  } else {
    text = text
      .replace(/\b(?:township\s+)?auditors?\b/giu, ' ')
      .replace(/^\s*(?:of|for|-|–|—|:|,)\s*/u, '')
      .replace(/\s*(?:of|for|-|–|—|:|,)\s*$/u, '');
  }

  // Strip leftover separator dashes between place and ward (`Erie City - Ward 1` -> `Erie City Ward 1`).
  text = words(text.replace(/\s*[-–—:,]\s*/gu, ' '));
  return { placeText: text, isHighConstable };
}

function resolveWinnersFromTallies(
  tallies: readonly PaBallotCandidateTally[],
  voteFor: number,
): {
  readonly outcomeKind: PaConstableContestOutcome;
  readonly winners: readonly {
    readonly rawCandidateName: string;
    readonly holder: HolderName;
    readonly personKey: string;
    readonly party: string | null;
    readonly votes: number;
  }[];
  readonly writeInTotal: number;
} {
  let writeInTotal = 0;
  let sawNoCandidate = false;
  const named: {
    readonly rawCandidateName: string;
    readonly holder: HolderName;
    readonly personKey: string;
    readonly party: string | null;
    readonly votes: number;
  }[] = [];

  for (const tally of tallies) {
    const raw = words(tally.rawName);
    if (raw === '') continue;
    if (NO_CANDIDATE_PHRASE_RE.test(raw)) {
      sawNoCandidate = true;
      continue;
    }
    if (tally.isWriteIn || WRITE_IN_ROW_RE.test(raw)) {
      writeInTotal += tally.votes;
      continue;
    }
    if (NON_CANDIDATE_RE.test(raw)) continue;

    // Strip leading/trailing party prefixes (DEM, REP, DAR, etc.) BEFORE parsing the candidate name.
    const { holder, party } = parsePaConstableName(raw);
    if (holder === null) continue;
    const personKey = nameKey(holder.first, holder.last);
    if (!personKey) continue;

    named.push({
      rawCandidateName: raw,
      holder,
      personKey,
      party,
      votes: tally.votes,
    });
  }

  // Merge duplicate cross-filed lines for the same candidate within one contest.
  const merged = new Map<
    string,
    {
      rawCandidateName: string;
      holder: HolderName;
      personKey: string;
      party: string | null;
      votes: number;
    }
  >();
  for (const item of named) {
    const existing = merged.get(item.personKey);
    if (existing === undefined) {
      merged.set(item.personKey, { ...item });
    } else {
      existing.votes += item.votes;
      if (existing.party !== item.party && item.party !== null) {
        existing.party = 'DEM/REP';
      }
    }
  }

  const ranked = [...merged.values()]
    .filter((c) => c.votes > 0)
    .sort((a, b) => b.votes - a.votes || byteOrder(a.personKey, b.personKey));

  if (ranked.length === 0) {
    return {
      outcomeKind:
        writeInTotal > 0 ? 'write_in_only' : sawNoCandidate ? 'no_candidate' : 'write_in_only',
      winners: [],
      writeInTotal,
    };
  }

  const limit = Math.max(1, Math.min(voteFor, 3));
  // Require strict tie-free cutoff at the boundary and beats write-ins when single-seat.
  const selected = ranked.slice(0, limit).filter((candidate, idx) => {
    const next = ranked[limit];
    if (idx === limit - 1 && next !== undefined && next.votes === candidate.votes) return false;
    return limit === 1 ? candidate.votes > writeInTotal : candidate.votes > 0;
  });

  if (selected.length === 0) {
    return { outcomeKind: 'write_in_only', winners: [], writeInTotal };
  }

  return { outcomeKind: 'ballot_winner', winners: selected, writeInTotal };
}

type RawContestBlock = {
  readonly heading: string;
  readonly voteFor: number | null;
  readonly tallies: readonly PaBallotCandidateTally[];
};

function evaluateContestBlocks(
  blocks: readonly RawContestBlock[],
  source: {
    readonly county: string;
    readonly electionYear: PaConstableElectionYear;
    readonly officialStatus: PaResultOfficialStatus;
    readonly sourceUrl: string;
  },
): Pa2021CountyResultsParse {
  const county = normalizePaConstableCounty(source.county);
  if (county === null) {
    return {
      constables: [],
      boardSizes: [],
      auditors: [],
      unread: [`unknown_county:${source.county}`],
    };
  }

  const termDates = paConstableTermDates(source.electionYear);
  const constables: PaConstableContestResult[] = [];
  const auditors: PaTownshipAuditorWinner[] = [];
  const unread: string[] = [];

  for (const block of blocks) {
    const heading = words(block.heading);
    if (heading === '') continue;

    const voteForMatch = VOTE_FOR_RE.exec(heading);
    const voteFor =
      block.voteFor ?? (voteForMatch?.[1] !== undefined ? Number(voteForMatch[1]) : 1);

    if (CONSTABLE_CONTEST_RE.test(heading) && !DEPUTY_LINE_RE.test(heading)) {
      const { placeText, isHighConstable } = cleanContestHeadingPlace(heading, 'constable');
      const parsedPlace = parsePaMunicipalityUnit(
        placeText,
        isHighConstable ? 'High Constable' : '',
        county,
      );
      if (parsedPlace.kind === 'ambiguous_missing_type_word') {
        unread.push(
          `ambiguous_municipality_missing_type_word:${county.toLowerCase()}|${parsedPlace.place.toLowerCase()}`,
        );
        continue;
      }
      if (parsedPlace.kind !== 'ok') {
        unread.push(`unparsed_constable_heading:${county.toLowerCase()}|${heading}`);
        continue;
      }

      const resolved = resolveWinnersFromTallies(block.tallies, voteFor);
      const quoteParts = [
        `${county} County`,
        `${String(source.electionYear)} ${source.officialStatus}`,
        heading,
        `vote_for=${String(voteFor)}`,
      ];

      constables.push({
        county,
        electionYear: source.electionYear,
        termStart: termDates.termStart,
        termEnd: termDates.termEnd,
        officialStatus: source.officialStatus,
        municipality: parsedPlace.unit.name,
        unitKind: parsedPlace.unit.kind,
        ward: parsedPlace.unit.seat,
        voteFor,
        outcomeKind: resolved.outcomeKind,
        winners: resolved.winners,
        writeInTotal: resolved.writeInTotal,
        sourceUrl: source.sourceUrl,
        quote: words(quoteParts.join(' | ')),
      });
      continue;
    }

    if (AUDITOR_CONTEST_RE.test(heading) && !COUNTY_AUDITOR_RE.test(heading)) {
      // Drop expired 2-year and 4-year partial-term auditor contests from 2021 (terms ended 2023/2025).
      if (SHORT_TERM_RE.test(heading)) continue;
      const { placeText } = cleanContestHeadingPlace(heading, 'auditor');
      const parsedPlace = parsePaMunicipalityUnit(placeText, '', county);
      if (parsedPlace.kind === 'ambiguous_missing_type_word') {
        unread.push(
          `ambiguous_municipality_missing_type_word:${county.toLowerCase()}|${parsedPlace.place.toLowerCase()}`,
        );
        continue;
      }
      if (parsedPlace.kind !== 'ok' || parsedPlace.unit.kind !== 'township') continue;

      // Accept 6-year regular township auditors (either explicitly 6-year/full or regular 1-seat).
      if (!SIX_YEAR_TERM_RE.test(heading) && voteFor > 1) continue;

      const resolved = resolveWinnersFromTallies(block.tallies, Math.min(voteFor, 3));
      const termEnd = String(source.electionYear + 7);
      for (const winner of resolved.winners) {
        auditors.push({
          county,
          township: parsedPlace.unit.name,
          electionYear: source.electionYear,
          officialStatus: source.officialStatus,
          termEnd,
          holder: winner.holder,
          personKey: winner.personKey,
          party: winner.party,
          votes: winner.votes,
          sourceUrl: source.sourceUrl,
          quote: words(
            [
              `${county} County`,
              `${parsedPlace.unit.name} Township`,
              'Auditor',
              winner.holder.full,
              `elected=${String(source.electionYear)}`,
              `term_end=${termEnd}`,
            ].join(' | '),
          ),
        });
      }
    }
  }

  const boardSizes = derivePaConstableBoardSizes(constables);
  return { constables, boardSizes, auditors, unread: withoutContact(unread) };
}

function compareWardLabels(a: string, b: string): number {
  const numA = /\b(\d+)\b/u.exec(a)?.[1];
  const numB = /\b(\d+)\b/u.exec(b)?.[1];
  if (numA !== undefined && numB !== undefined) {
    const diff = Number(numA) - Number(numB);
    if (diff !== 0) return diff;
  }
  return byteOrder(a, b);
}

/**
 * Derives ward-aware municipal constable seat counts and ward lists directly from parsed
 * 2021/2023/2027 county constable contests (single reader covering both constable town/winner
 * extraction and office board sizing).
 */
export function derivePaConstableBoardSizes(
  contests: readonly PaConstableContestResult[],
): readonly PaConstableBoardSizeRecord[] {
  const byUnit = new Map<string, PaConstableContestResult[]>();
  for (const contest of contests) {
    if (contest.unitKind === 'municipality' || contest.unitKind === 'county') continue;
    const key = `${contest.county.toLowerCase()}|${contest.unitKind}|${contest.municipality.toLowerCase()}`;
    const bucket = byUnit.get(key);
    if (bucket === undefined) byUnit.set(key, [contest]);
    else bucket.push(contest);
  }

  const records: PaConstableBoardSizeRecord[] = [];
  for (const group of byUnit.values()) {
    const first = group[0];
    if (first === undefined) continue;

    const wardSeats = new Map<string, number>();
    let hasHighConstable = false;
    let undividedMax = 0;

    for (const contest of group) {
      if (contest.ward === 'High Constable') {
        hasHighConstable = true;
      } else if (contest.ward !== null) {
        const existing = wardSeats.get(contest.ward) ?? 0;
        wardSeats.set(contest.ward, Math.max(existing, Math.min(contest.voteFor, 2)));
      } else {
        const cap = contest.unitKind === 'township' ? 2 : 1;
        undividedMax = Math.max(undividedMax, Math.min(Math.max(1, contest.voteFor), cap));
      }
    }

    const wards = [...wardSeats.keys()].sort(compareWardLabels);
    const wardSeatCounts: Record<string, number> = {};
    for (const ward of wards) {
      const count = wardSeats.get(ward);
      if (count !== undefined) wardSeatCounts[ward] = count;
    }
    let seatCount: number;
    let derivedFrom: string;
    const arrangement: 'at_large' | 'by_district' = wards.length > 0 ? 'by_district' : 'at_large';

    if (wards.length > 0) {
      const wardTotal = [...wardSeats.values()].reduce((sum, n) => sum + n, 0);
      seatCount = wardTotal + (hasHighConstable ? 1 : 0);
      derivedFrom = hasHighConstable
        ? `44 Pa.C.S. § 7113: ${String(wards.length)} ward constable contests plus high constable in ${String(first.electionYear)} county results`
        : `44 Pa.C.S. §§ 7112–7113: ${String(wards.length)} ward constable contests in ${String(first.electionYear)} county results`;
    } else {
      seatCount = Math.max(1, undividedMax);
      derivedFrom =
        first.unitKind === 'township'
          ? `44 Pa.C.S. § 7114(a): undivided township constable contest (vote for ${String(seatCount)}) in ${String(first.electionYear)} county results`
          : `44 Pa.C.S. § 7113: undivided borough constable contest in ${String(first.electionYear)} county results`;
    }

    records.push({
      county: first.county,
      municipality: first.municipality,
      unitKind: first.unitKind,
      electionYear: first.electionYear,
      seatCount,
      arrangement,
      wards,
      wardSeatCounts,
      hasHighConstable,
      sourceUrl: first.sourceUrl,
      derivedFrom,
    });
  }

  return records.sort((a, b) =>
    byteOrder(
      `${a.county.toLowerCase()}|${a.unitKind}|${a.municipality.toLowerCase()}`,
      `${b.county.toLowerCase()}|${b.unitKind}|${b.municipality.toLowerCase()}`,
    ),
  );
}

/** Converts parsed 2021/2023 constable contests into winner records for PCCD joining. */
export function extractCountyWinnersForPccdJoin(
  contests: readonly PaConstableContestResult[],
): readonly PaCountyConstableWinner[] {
  const winners: PaCountyConstableWinner[] = [];
  for (const contest of contests) {
    if (contest.outcomeKind !== 'ballot_winner') continue;
    for (const w of contest.winners) {
      winners.push({
        county: contest.county,
        municipality: contest.municipality,
        unitKind: contest.unitKind,
        ward: contest.ward,
        rawCandidateName: w.rawCandidateName,
        electionYear: contest.electionYear,
        voteFor: contest.voteFor,
        officialStatus: contest.officialStatus,
        sourceUrl: contest.sourceUrl,
      });
    }
  }
  return winners;
}

/**
 * Selects supplemental 6-year township auditor `DirectoryRow` entries ONLY for townships where
 * the PA DCED state local officials directory lists fewer than 3 auditors. Deduplicates against
 * holders already present on the state list and never exceeds the 3-auditor statutory cap.
 */
export function selectSupplementalPaTownshipAuditors(
  auditorWinners: readonly PaTownshipAuditorWinner[],
  stateListAuditors: ReadonlyMap<
    string,
    { readonly count: number; readonly personKeys?: ReadonlySet<string> }
  >,
  readOn: string,
): {
  readonly rows: readonly DirectoryRow[];
  readonly skippedFullStateList: number;
  readonly skippedDuplicateStateHolder: number;
} {
  if (!IsoDateSchema.safeParse(readOn).success) {
    return { rows: [], skippedFullStateList: 0, skippedDuplicateStateHolder: 0 };
  }

  let skippedFullStateList = 0;
  let skippedDuplicateStateHolder = 0;
  const addedCountByTownship = new Map<string, number>();
  const addedPersonByTownship = new Map<string, Set<string>>();
  const rows: DirectoryRow[] = [];

  for (const winner of auditorWinners) {
    const key = `${winner.county.toLowerCase()}|${winner.township.toLowerCase()}`;
    const stateInfo = stateListAuditors.get(key);
    const stateCount = stateInfo?.count ?? 0;

    if (stateCount >= 3) {
      skippedFullStateList += 1;
      continue;
    }

    if (stateInfo?.personKeys?.has(winner.personKey)) {
      skippedDuplicateStateHolder += 1;
      continue;
    }

    const alreadyAdded = addedCountByTownship.get(key) ?? 0;
    if (stateCount + alreadyAdded >= 3) {
      skippedFullStateList += 1;
      continue;
    }

    const seenPeople = addedPersonByTownship.get(key) ?? new Set<string>();
    if (seenPeople.has(winner.personKey)) continue;
    seenPeople.add(winner.personKey);
    addedPersonByTownship.set(key, seenPeople);
    addedCountByTownship.set(key, alreadyAdded + 1);

    rows.push(
      directoryRow({
        directory: PA_COUNTY_CONSTABLE_RESULTS_2021.key,
        unit: {
          state: 'PA',
          name: winner.township,
          kind: 'township',
          county: winner.county,
        },
        officeTitle: 'Auditor',
        holder: winner.holder,
        party: winner.party,
        termEnd: winner.termEnd,
        selection: 'elected',
        sourceUrl: winner.sourceUrl,
        quote: winner.quote,
        readOn,
      }),
    );
  }

  const clean = cleanRows(rows);
  clean.rows.sort((a, b) =>
    byteOrder(
      `${(a.unit.county ?? '').toLowerCase()}|${a.unit.name.toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${(b.unit.county ?? '').toLowerCase()}|${b.unit.name.toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  return {
    rows: clean.rows,
    skippedFullStateList,
    skippedDuplicateStateHolder,
  };
}

// --- Format-specific 2021/2023 county results parsers ---------------------------------------

const CANDIDATE_LINE_RE = /^(.+?)\s{2,}([\d,]+)(?:\s+[\d.]+%?)?(?:\s+[\d,]+)*$/u;
const CANDIDATE_SINGLE_SPACE_TALLY_RE =
  /^([A-Za-z(][A-Za-z0-9.,'’()/\s-]{2,}?)\s+([\d,]+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/u;
const HEADER_BREAK_RE =
  /^(?:page\s+\d+|election\s+summary|official\s+(?:results|canvass)|unofficial\s+results|registered\s+voters|ballots?\s+cast|precincts?\s+reporting|statistics|voter\s+turnout|municipal\s+election|general\s+election)/iu;

/** Parses county election summary PDF text for 2021/2023 constable and township auditor contests. */
export function parsePa2021ResultsText(
  text: string,
  source: {
    readonly county: string;
    readonly electionYear: PaConstableElectionYear;
    readonly officialStatus: PaResultOfficialStatus;
    readonly sourceUrl: string;
  },
): Pa2021CountyResultsParse {
  const rawLines = text.split(/\r?\n/u);
  const blocks: RawContestBlock[] = [];

  let currentHeading: string | null = null;
  let currentVoteFor: number | null = null;
  let currentTallies: PaBallotCandidateTally[] = [];

  const flush = (): void => {
    if (currentHeading !== null) {
      blocks.push({
        heading: currentHeading,
        voteFor: currentVoteFor,
        tallies: currentTallies,
      });
    }
    currentHeading = null;
    currentVoteFor = null;
    currentTallies = [];
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;
    if (HEADER_BREAK_RE.test(trimmed)) continue;

    const collapsed = words(trimmed);

    // Detect Vote For line immediately following a contest heading.
    const pureVoteFor = /^vote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+)?(\d+)\.?$/iu.exec(
      collapsed,
    );
    if (pureVoteFor?.[1] !== undefined && currentHeading !== null) {
      currentVoteFor = Number(pureVoteFor[1]);
      continue;
    }

    // Detect a new contest heading: constable or auditor (or any other contest that closes the block).
    const looksLikeTallyLine =
      CANDIDATE_LINE_RE.test(trimmed) ||
      (/[\d,]+\s+\d{1,3}(?:\.\d+)?%$/u.test(collapsed) &&
        CANDIDATE_SINGLE_SPACE_TALLY_RE.test(collapsed));

    if (!looksLikeTallyLine) {
      if (CONSTABLE_CONTEST_RE.test(collapsed) || AUDITOR_CONTEST_RE.test(collapsed)) {
        flush();
        currentHeading = collapsed;
        const vf = VOTE_FOR_RE.exec(collapsed);
        currentVoteFor = vf?.[1] !== undefined ? Number(vf[1]) : null;
        continue;
      }

      if (
        currentHeading !== null &&
        /\b(?:mayor|council|supervisor|tax\s+collector|judge\s+of\s+election|inspector\s+of\s+election|school\s+director|commissioner|magisterial|sheriff|coroner|controller|treasurer|prothonotary|register\s+of\s+wills|recorder\s+of\s+deeds|district\s+attorney)\b/iu.test(
          collapsed,
        )
      ) {
        flush();
        continue;
      }
    }

    if (currentHeading === null) continue;

    if (NO_CANDIDATE_PHRASE_RE.test(collapsed)) {
      currentTallies.push({ rawName: collapsed, votes: 0, isWriteIn: false });
      continue;
    }

    const match =
      CANDIDATE_LINE_RE.exec(trimmed) ?? CANDIDATE_SINGLE_SPACE_TALLY_RE.exec(collapsed);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      const candidateRaw = words(match[1]);
      const votes = Number(match[2].replace(/,/gu, ''));
      if (!Number.isFinite(votes)) continue;
      if (NON_CANDIDATE_RE.test(candidateRaw) && !WRITE_IN_ROW_RE.test(candidateRaw)) continue;
      currentTallies.push({
        rawName: candidateRaw,
        votes,
        isWriteIn: WRITE_IN_ROW_RE.test(candidateRaw),
      });
    }
  }

  flush();
  return evaluateContestBlocks(blocks, source);
}

/**
 * Parses LiveVoterTurnout XML election summary reports (such as Lehigh County 2021 `summary_1.xml`),
 * stripping leading party codes (`DEM`, `REP`, `DAR`) from `<Choice>` candidate names.
 */
export function parsePa2021LiveVoterTurnoutXml(
  xml: string,
  source: {
    readonly county: string;
    readonly electionYear: PaConstableElectionYear;
    readonly officialStatus: PaResultOfficialStatus;
    readonly sourceUrl: string;
  },
): Pa2021CountyResultsParse {
  const $ = load(xml, { xmlMode: true });
  const blocks: RawContestBlock[] = [];

  $('Contest').each((_, el) => {
    const $contest = $(el);
    const heading = words(
      $contest.attr('text') ?? $contest.attr('name') ?? $contest.find('Title').first().text(),
    );
    if (heading === '') return;

    const rawVoteFor = $contest.attr('voteFor') ?? $contest.attr('VoteFor') ?? '';
    const voteFor = /^\d+$/u.test(rawVoteFor) ? Number(rawVoteFor) : null;
    const tallies: PaBallotCandidateTally[] = [];

    $contest.find('Choice').each((__, choiceEl) => {
      const $choice = $(choiceEl);
      const rawName = words($choice.attr('text') ?? $choice.attr('name') ?? '');
      const rawVotes = ($choice.attr('totalVotes') ?? $choice.attr('votes') ?? '0').replace(
        /,/gu,
        '',
      );
      const votes = Number(rawVotes);
      const isWriteIn =
        ($choice.attr('isWriteIn') ?? '').toLowerCase() === 'true' || WRITE_IN_ROW_RE.test(rawName);
      if (rawName === '' || !Number.isFinite(votes)) return;
      tallies.push({ rawName, votes, isWriteIn });
    });

    blocks.push({ heading, voteFor, tallies });
  });

  return evaluateContestBlocks(blocks, source);
}

/**
 * Parses Allegheny WPRDC-style CSV election results exports (columns: contest, choice/candidate,
 * party, votes, vote_for).
 */
export function parsePa2021WprdcCsv(
  csv: string,
  source: {
    readonly county: string;
    readonly electionYear: PaConstableElectionYear;
    readonly officialStatus: PaResultOfficialStatus;
    readonly sourceUrl: string;
  },
): Pa2021CountyResultsParse {
  let records: Record<string, string | undefined>[];
  try {
    records = parseCsv<Record<string, string | undefined>>(csv.replace(/^\uFEFF/u, ''), {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
    });
  } catch {
    return { constables: [], boardSizes: [], auditors: [], unread: ['invalid_csv'] };
  }

  const pick = (row: Record<string, string | undefined>, keys: readonly string[]): string => {
    for (const k of keys) {
      for (const [col, val] of Object.entries(row)) {
        if (col.trim().toLowerCase() === k && val !== undefined) return words(val);
      }
    }
    return '';
  };

  const grouped = new Map<
    string,
    {
      voteFor: number | null;
      totals: Map<string, { rawName: string; votes: number; isWriteIn: boolean }>;
    }
  >();

  for (const row of records) {
    const heading = pick(row, ['contest_name', 'contest', 'office', 'race', 'office_name']);
    if (heading === '') continue;
    if (!CONSTABLE_CONTEST_RE.test(heading) && !AUDITOR_CONTEST_RE.test(heading)) continue;

    const rawChoice = pick(row, ['choice_name', 'choice', 'candidate_name', 'candidate']);
    const party = pick(row, ['party_name', 'party', 'party_code']);
    const rawVotes = pick(row, ['total_votes', 'votes', 'ballots']).replace(/,/gu, '');
    const rawVoteFor = pick(row, ['vote_for', 'seats', 'num_to_elect']);
    const votes = Number(rawVotes);
    if (rawChoice === '' || !Number.isFinite(votes)) continue;

    const combinedName =
      party !== '' &&
      stripPaPartyPrefix(rawChoice).party === null &&
      !WRITE_IN_ROW_RE.test(rawChoice)
        ? `${party} ${rawChoice}`
        : rawChoice;

    let bucket = grouped.get(heading);
    if (bucket === undefined) {
      bucket = {
        voteFor: /^\d+$/u.test(rawVoteFor) ? Number(rawVoteFor) : null,
        totals: new Map(),
      };
      grouped.set(heading, bucket);
    }

    const isWriteIn = WRITE_IN_ROW_RE.test(rawChoice);
    const key = isWriteIn ? '__write_in__' : combinedName.toLowerCase();
    const prev = bucket.totals.get(key);
    if (prev === undefined) {
      bucket.totals.set(key, { rawName: combinedName, votes, isWriteIn });
    } else {
      prev.votes += votes;
    }
  }

  const blocks: RawContestBlock[] = [];
  for (const [heading, bucket] of grouped.entries()) {
    blocks.push({
      heading,
      voteFor: bucket.voteFor,
      tallies: [...bucket.totals.values()],
    });
  }

  return evaluateContestBlocks(blocks, source);
}

/**
 * Parses HTML cumulative/summary election reports (Delaware, Greene, Lancaster) into constable
 * contests, office sizes, and township auditors.
 */
export function parsePa2021ResultsHtml(
  html: string,
  source: {
    readonly county: string;
    readonly electionYear: PaConstableElectionYear;
    readonly officialStatus: PaResultOfficialStatus;
    readonly sourceUrl: string;
  },
): Pa2021CountyResultsParse {
  const $ = load(html);
  const blocks: RawContestBlock[] = [];

  $('table').each((_, tableEl) => {
    const $table = $(tableEl);
    let heading = words(
      $table.find('caption, thead th').first().text() ||
        $table.prevAll('h1, h2, h3, h4, .contest-title, .race-title').first().text(),
    );
    let tallies: PaBallotCandidateTally[] = [];
    let voteFor: number | null = null;

    const flush = (): void => {
      if (
        heading !== '' &&
        (CONSTABLE_CONTEST_RE.test(heading) || AUDITOR_CONTEST_RE.test(heading))
      ) {
        blocks.push({ heading, voteFor, tallies });
      }
      tallies = [];
      voteFor = null;
    };

    $table.find('tr').each((__, trEl) => {
      const cells = $(trEl)
        .children('th, td')
        .toArray()
        .map((c) => words($(c).text()));
      if (cells.length === 0) return;

      if (cells.length === 1) {
        const line = cells[0] ?? '';
        const vf = VOTE_FOR_RE.exec(line);
        if (vf?.[1] !== undefined && heading !== '') {
          voteFor = Number(vf[1]);
          return;
        }
        if (CONSTABLE_CONTEST_RE.test(line) || AUDITOR_CONTEST_RE.test(line)) {
          flush();
          heading = line;
          const inlineVf = VOTE_FOR_RE.exec(line);
          if (inlineVf?.[1] !== undefined) voteFor = Number(inlineVf[1]);
        }
        return;
      }

      const firstCell = cells[0] ?? '';
      if (/^(?:candidate|choice|name)$/iu.test(firstCell)) return;

      // Find the first integer-looking vote column after the candidate cell.
      const voteCell = cells.slice(1).find((c) => /^[\d,]+$/u.test(c));
      if (voteCell === undefined) return;
      const votes = Number(voteCell.replace(/,/gu, ''));
      if (!Number.isFinite(votes)) return;

      tallies.push({
        rawName: firstCell,
        votes,
        isWriteIn: WRITE_IN_ROW_RE.test(firstCell),
      });
    });

    flush();
  });

  return evaluateContestBlocks(blocks, source);
}

// --- Erie Court & PA County Certified Constables List Reader --------------------------------

export type PaCountyConstableListConfig = {
  readonly directory: string;
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
};

const MUNI_HEADING_RE =
  /^((?:(?:City|Borough|Township|Town)\s+of\s+[A-Za-z.' -]+|[A-Za-z.' -]+\s+(?:City|Borough|Boro\.?|Township|Twp\.?|Town))(?:\s*[-–—,]?\s*(?:Ward\s*#?\s*\d+[A-Za-z]?|\d+(?:st|nd|rd|th)\s+Ward|High\s+Constable))?)$/iu;

const TABULAR_CONSTABLE_LINE_RE = /^(.+?)\s{2,}(.+?)(?:\s{2,}(.*))?$/u;

function extractDateFromText(raw: string): string | null {
  const m =
    /(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})/u.exec(
      raw,
    );
  return m?.[1] !== undefined ? parsePaCertEndDate(m[1]) : null;
}

function unitKindWord(kind: DirectoryUnitKind): string {
  switch (kind) {
    case 'city':
      return 'City';
    case 'borough':
      return 'Borough';
    case 'township':
      return 'Township';
    case 'town':
      return 'Town';
    case 'county':
    case 'village':
    case 'municipality':
    case 'school_district':
    case 'special_district':
      return '';
  }
}

/**
 * Parses a Pennsylvania county court or clerk certified constables list (such as the Erie County
 * Court of Common Pleas PDF or Beaver County directory) into contact-free `DirectoryRow` entries.
 *
 * Strictly:
 * - Drops EVERY line marked Deputy / Appointed / Inactive / Revoked / Vacant.
 * - Strips ALL private contact details (home/street addresses, PO boxes, phones, emails, ZIPs)
 *   before parsing names and quotes, retaining ONLY municipality/ward, name, and date.
 * - Enforces legal type word disambiguation for collision-prone municipalities.
 * - Enforces per-municipality/ward 1-seat caps and validates every row through `cleanRows`.
 */
export function parsePaCountyConstableListText(
  text: string,
  config: PaCountyConstableListConfig,
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly skippedDeputies: number;
  readonly skippedVacancies: number;
} | null {
  if (!IsoDateSchema.safeParse(config.readOn).success) return null;
  const county = normalizePaConstableCounty(config.county);
  if (county === null) return null;

  const lines = text.split(/\r?\n/u);
  const unread: string[] = [];
  let skippedDeputies = 0;
  let skippedVacancies = 0;
  let currentPlace: ParsedPaMunicipalityUnit | null = null;

  type Candidate = {
    readonly placeKey: string;
    readonly row: DirectoryRow;
  };

  const candidates: Candidate[] = [];
  const seenKeys = new Set<string>();

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;

    // Ignore page headers and column headers.
    if (
      /^(?:page\s+\d+|erie\s+county\s+(?:court|certified)|beaver\s+county|certified\s+constables?|municipality\s+name|district\s+constable|updated\s+\d)/iu.test(
        words(trimmed),
      )
    ) {
      continue;
    }

    // ALWAYS drop every line marked deputy or inactive before any further processing.
    if (DEPUTY_LINE_RE.test(trimmed)) {
      if (/\b(?:deputy|dep\.?)\b/iu.test(trimmed)) skippedDeputies += 1;
      continue;
    }

    if (VACANT_MARKER_RE.test(trimmed)) {
      skippedVacancies += 1;
      continue;
    }

    // Check for a tabular line: `<Municipality [Ward]>   <Name>   [contact/date...]`.
    const tab = TABULAR_CONSTABLE_LINE_RE.exec(trimmed);
    if (tab?.[1] !== undefined && tab[2] !== undefined) {
      const col1 = words(tab[1]);
      const restCols = trimmed.slice(tab[1].length).trim();
      const dateFound = extractDateFromText(restCols);

      // Determine whether col1 is the municipality and col2 is the person, or vice versa.
      const placeFromCol1 = parsePaMunicipalityUnit(col1, '', county);
      const col2Clean = stripPrivateContactDetails(tab[2]);
      const nameFromCol2 = parsePaConstableName(col2Clean);

      if (placeFromCol1.kind === 'ambiguous_missing_type_word') {
        unread.push(
          `ambiguous_municipality_missing_type_word:${county.toLowerCase()}|${placeFromCol1.place.toLowerCase()}`,
        );
        continue;
      }

      if (placeFromCol1.kind === 'ok' && nameFromCol2.holder !== null) {
        const unit = placeFromCol1.unit;
        const holder = nameFromCol2.holder;
        const pKey = nameKey(holder.first, holder.last);
        if (!pKey) continue;
        const placeSeatKey = `${county.toLowerCase()}|${unit.kind}|${unit.name.toLowerCase()}|${(unit.seat ?? '').toLowerCase()}`;
        const dedupeKey = `${placeSeatKey}|${pKey}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        const kindWord = unitKindWord(unit.kind);
        const muniLabel = kindWord !== '' ? `${unit.name} ${kindWord}` : unit.name;
        const quoteParts = [
          `${county} County`,
          muniLabel,
          ...(unit.seat ? [unit.seat] : []),
          'Constable',
          holder.full,
          ...(dateFound ? [`cert_end=${dateFound}`] : []),
        ];

        candidates.push({
          placeKey: placeSeatKey,
          row: directoryRow({
            directory: config.directory,
            unit: {
              state: 'PA',
              name: unit.name,
              kind: unit.kind,
              county,
            },
            officeTitle: 'Constable',
            seat: unit.seat,
            holder,
            selection: 'elected',
            sourceUrl: config.sourceUrl,
            quote: words(quoteParts.join(' | ')),
            readOn: config.readOn,
          }),
        });
        continue;
      }

      // Check reversed tabular order: `<Name>   <Municipality [Ward]>   [contact/date...]`.
      const col1Clean = stripPrivateContactDetails(col1);
      const nameFromCol1 = parsePaConstableName(col1Clean);
      const placeFromCol2 = parsePaMunicipalityUnit(stripPrivateContactDetails(tab[2]), '', county);
      if (placeFromCol2.kind === 'ambiguous_missing_type_word') {
        unread.push(
          `ambiguous_municipality_missing_type_word:${county.toLowerCase()}|${placeFromCol2.place.toLowerCase()}`,
        );
        continue;
      }
      if (nameFromCol1.holder !== null && placeFromCol2.kind === 'ok') {
        const unit = placeFromCol2.unit;
        const holder = nameFromCol1.holder;
        const pKey = nameKey(holder.first, holder.last);
        if (!pKey) continue;
        const placeSeatKey = `${county.toLowerCase()}|${unit.kind}|${unit.name.toLowerCase()}|${(unit.seat ?? '').toLowerCase()}`;
        const dedupeKey = `${placeSeatKey}|${pKey}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        const kindWord = unitKindWord(unit.kind);
        const muniLabel = kindWord !== '' ? `${unit.name} ${kindWord}` : unit.name;
        const quoteParts = [
          `${county} County`,
          muniLabel,
          ...(unit.seat ? [unit.seat] : []),
          'Constable',
          holder.full,
          ...(dateFound ? [`cert_end=${dateFound}`] : []),
        ];

        candidates.push({
          placeKey: placeSeatKey,
          row: directoryRow({
            directory: config.directory,
            unit: {
              state: 'PA',
              name: unit.name,
              kind: unit.kind,
              county,
            },
            officeTitle: 'Constable',
            seat: unit.seat,
            holder,
            selection: 'elected',
            sourceUrl: config.sourceUrl,
            quote: words(quoteParts.join(' | ')),
            readOn: config.readOn,
          }),
        });
        continue;
      }
    }

    // Check for a standalone municipality heading followed by constable lines on subsequent rows.
    const collapsed = words(trimmed);
    if (MUNI_HEADING_RE.test(collapsed)) {
      const parsedHeading = parsePaMunicipalityUnit(collapsed, '', county);
      if (parsedHeading.kind === 'ok') {
        currentPlace = parsedHeading.unit;
        continue;
      }
      if (parsedHeading.kind === 'ambiguous_missing_type_word') {
        currentPlace = null;
        unread.push(
          `ambiguous_municipality_missing_type_word:${county.toLowerCase()}|${parsedHeading.place.toLowerCase()}`,
        );
        continue;
      }
    }

    // Check for bare collision-prone municipality headings (e.g., `Bethlehem` or `North East`).
    if (requiresPaMunicipalityTypeWord(collapsed, county)) {
      currentPlace = null;
      unread.push(
        `ambiguous_municipality_missing_type_word:${county.toLowerCase()}|${collapsed.toLowerCase()}`,
      );
      continue;
    }

    if (currentPlace === null) continue;

    // Strip all private contact details from block-style lines before extracting name and date.
    const dateFound = extractDateFromText(collapsed);
    const withoutDate =
      dateFound !== null
        ? words(
            collapsed
              .replace(
                /\b(?:exp(?:ires)?\.?|cert(?:ification)?\s*(?:end|exp\.?)|term\s*end)\s*[:=-]?\s*/giu,
                ' ',
              )
              .replace(/\d{1,4}[/-]\d{1,2}[/-]\d{2,4}/gu, ' '),
          )
        : collapsed;
    const stripped = stripPrivateContactDetails(withoutDate).replace(
      /^(?:constable)\s*[:–—-]\s*/iu,
      '',
    );
    if (stripped === '' || looksPersonal(stripped)) continue;

    const { holder } = parsePaConstableName(stripped);
    if (holder === null) continue;
    const pKey = nameKey(holder.first, holder.last);
    if (!pKey) continue;

    const placeSeatKey = `${county.toLowerCase()}|${currentPlace.kind}|${currentPlace.name.toLowerCase()}|${(currentPlace.seat ?? '').toLowerCase()}`;
    const dedupeKey = `${placeSeatKey}|${pKey}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const kindWord = unitKindWord(currentPlace.kind);
    const muniLabel = kindWord !== '' ? `${currentPlace.name} ${kindWord}` : currentPlace.name;
    const quoteParts = [
      `${county} County`,
      muniLabel,
      ...(currentPlace.seat ? [currentPlace.seat] : []),
      'Constable',
      holder.full,
      ...(dateFound ? [`cert_end=${dateFound}`] : []),
    ];

    candidates.push({
      placeKey: placeSeatKey,
      row: directoryRow({
        directory: config.directory,
        unit: {
          state: 'PA',
          name: currentPlace.name,
          kind: currentPlace.kind,
          county,
        },
        officeTitle: 'Constable',
        seat: currentPlace.seat,
        holder,
        selection: 'elected',
        sourceUrl: config.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: config.readOn,
      }),
    });
  }

  // Enforce 1-seat per municipality/ward cap.
  const byPlaceSeat = new Map<string, Candidate[]>();
  for (const entry of candidates) {
    const bucket = byPlaceSeat.get(entry.placeKey);
    if (bucket === undefined) byPlaceSeat.set(entry.placeKey, [entry]);
    else bucket.push(entry);
  }

  const kept: DirectoryRow[] = [];
  for (const [seatKey, group] of byPlaceSeat.entries()) {
    if (group.length > 1) {
      unread.push(`oversubscribed_constable_seat:${seatKey}:${String(group.length)}`);
      continue;
    }
    const only = group[0];
    if (only !== undefined) kept.push(only.row);
  }

  const clean = cleanRows(kept);
  clean.rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.unit.kind ?? ''}|${(a.seat ?? '').toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${b.unit.name.toLowerCase()}|${b.unit.kind ?? ''}|${(b.seat ?? '').toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  return {
    rows: clean.rows,
    unread: withoutContact(unread),
    skippedDeputies,
    skippedVacancies,
  };
}

// Unambiguous single-kind Erie County municipalities where the court table omits the legal type word.
// Collision pairs (Girard, McKean, North East, Waterford) are intentionally omitted so bare names
// without Borough/Township are never guessed.
const ERIE_UNIQUE_MUNICIPALITY_KINDS: Readonly<Record<string, DirectoryUnitKind>> = {
  albion: 'borough',
  amity: 'township',
  concord: 'township',
  conneaut: 'township',
  corry: 'city',
  cranesville: 'borough',
  edinboro: 'borough',
  elgin: 'borough',
  'elk creek': 'township',
  erie: 'city',
  fairview: 'township',
  franklin: 'township',
  greene: 'township',
  greenfield: 'township',
  harborcreek: 'township',
  'lake city': 'borough',
  'lawrence park': 'township',
  leboeuf: 'township',
  'mill village': 'borough',
  millcreek: 'township',
  platea: 'borough',
  springfield: 'township',
  summit: 'township',
  union: 'township',
  'union city': 'borough',
  venango: 'township',
  washington: 'township',
  wattsburg: 'borough',
  wayne: 'township',
  wesleyville: 'borough',
};

function extractConstablePdfSortKey(url: string): { readonly year: number; readonly date: string } {
  const mdy =
    /(?:^|[^0-9])(0?[1-9]|1[0-2])[-_.](0?[1-9]|[12]\d|3[01])[-_.](20\d{2}|[2-3]\d)(?:[^0-9]|$)/u.exec(
      url,
    );
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const year = mdy[3].length === 2 ? 2000 + Number(mdy[3]) : Number(mdy[3]);
    const date = `${String(year)}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
    return { year, date };
  }
  const ym = /\/(20\d{2})\/(0[1-9]|1[0-2])\//u.exec(url);
  if (ym?.[1] !== undefined && ym[2] !== undefined) {
    return { year: Number(ym[1]), date: `${ym[1]}-${ym[2]}-00` };
  }
  const yr = /\b(20[2-3]\d)\b/u.exec(url);
  return { year: yr?.[1] !== undefined ? Number(yr[1]) : 0, date: '' };
}

/**
 * Finds the newest Erie County Court of Common Pleas approved constables PDF link on the court
 * constables landing page, ignoring review-board procedures and complaint forms.
 */
export function discoverErieCourtConstablesPdfUrl(html: string, baseUrl: string): string | null {
  const $ = load(html);
  const candidates: { readonly url: string; readonly year: number; readonly date: string }[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    if (!/^https:\/\/courts\.eriecountypa\.gov\/.*\.pdf(?:$|\?)/iu.test(resolved)) return;
    if (/(?:reviewboard|complaint|procedure|form|application)/iu.test(resolved)) return;
    if (!/constable/iu.test(resolved)) return;
    if (seen.has(resolved)) return;
    seen.add(resolved);
    const sort = extractConstablePdfSortKey(resolved);
    candidates.push({ url: resolved, year: sort.year, date: sort.date });
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (b.year !== a.year) return b.year - a.year;
    if (b.date !== a.date) return b.date.localeCompare(a.date);
    return b.url.localeCompare(a.url);
  });
  return candidates[0]?.url ?? null;
}

function parseErieCourtDistrict(
  rawDistrict: string,
):
  | { readonly kind: 'ok'; readonly unit: ParsedPaMunicipalityUnit }
  | { readonly kind: 'ambiguous'; readonly place: string }
  | { readonly kind: 'skip' } {
  const cleaned = words(rawDistrict);
  if (cleaned === '' || /\bout\s+of\s+county\b/iu.test(cleaned)) {
    return { kind: 'skip' };
  }

  // Reorder ward-first forms like `5th Ward Erie` -> `Erie City 5th Ward`.
  const wardFirst =
    /^(\d+(?:st|nd|rd|th)?\s+ward|ward\s*#?\s*\d+)\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(cleaned);
  let normalizedDistrict = cleaned;
  if (wardFirst?.[1] !== undefined && wardFirst[2] !== undefined) {
    normalizedDistrict = `${wardFirst[2]} ${wardFirst[1]}`;
  }

  // Handle `Lake City` / `Lake City Borough` and `Union City` / `Union City Borough` first
  // so the word `City` in the borough's proper name never misclassifies it as a city named `Lake`.
  const cityBorough =
    /^(lake\s+city|union\s+city)(?:\s+(?:borough|boro\.?))?(?:\s+(\d+(?:st|nd|rd|th)?\s+ward|ward\s*#?\s*\d+[A-Za-z]?|\d+(?:st|nd|rd|th)?\s+dist(?:rict)?\.?))?$/iu.exec(
      normalizedDistrict,
    );
  if (cityBorough?.[1] !== undefined) {
    const name = words(cityBorough[1]).toLowerCase() === 'lake city' ? 'Lake City' : 'Union City';
    const seatParsed =
      cityBorough[2] !== undefined
        ? parsePaMunicipalityUnit(`Erie City ${cityBorough[2]}`, '', 'Erie')
        : null;
    return {
      kind: 'ok',
      unit: {
        name,
        kind: 'borough',
        explicitTypeWord: true,
        seat: seatParsed?.kind === 'ok' ? seatParsed.unit.seat : null,
      },
    };
  }

  // If the district is an unambiguous single-kind Erie County municipality without a legal suffix
  // (e.g. `Greene`, `Millcreek`, `Venango`, `Erie 2nd Ward`), qualify its kind.
  const wardSplit =
    /^([A-Za-z][A-Za-z .'-]+?)(?:\s+(\d+(?:st|nd|rd|th)?\s+ward|ward\s*#?\s*\d+[A-Za-z]?))?$/iu.exec(
      normalizedDistrict,
    );
  const basePlace = words(wardSplit?.[1] ?? normalizedDistrict);
  const wardPart = wardSplit?.[2] !== undefined ? words(wardSplit[2]) : '';
  const hasExplicitKind = /\b(?:city|borough|boro\.?|township|twp\.?|town)\b/iu.test(basePlace);

  if (!hasExplicitKind) {
    const baseLower = basePlace.toLowerCase();
    if (requiresPaMunicipalityTypeWord(basePlace, 'Erie')) {
      return { kind: 'ambiguous', place: basePlace };
    }
    const knownKind = ERIE_UNIQUE_MUNICIPALITY_KINDS[baseLower];
    if (knownKind !== undefined) {
      const seat =
        wardPart !== '' ? parsePaMunicipalityUnit(`Erie City ${wardPart}`, '', 'Erie') : null;
      const resolvedSeat = seat?.kind === 'ok' ? seat.unit.seat : null;
      const canonicalName = basePlace
        .split(/\s+/u)
        .map((w) => (w.length > 0 ? `${w[0]?.toUpperCase() ?? ''}${w.slice(1).toLowerCase()}` : w))
        .join(' ')
        .replace(/\bLeboeuf\b/u, 'LeBoeuf');
      return {
        kind: 'ok',
        unit: {
          name: canonicalName,
          kind: knownKind,
          explicitTypeWord: true,
          seat: resolvedSeat,
        },
      };
    }
  }

  const parsed = parsePaMunicipalityUnit(normalizedDistrict, '', 'Erie');
  if (parsed.kind === 'ok') return { kind: 'ok', unit: parsed.unit };
  if (parsed.kind === 'ambiguous_missing_type_word') {
    return { kind: 'ambiguous', place: parsed.place };
  }
  return { kind: 'skip' };
}

function cleanErieCourtNameCell(rawName: string): string {
  // Drop any phone number that bled into the NAME column (e.g. `Byers, Christopher 814-555-0100`).
  let cleaned = words(
    rawName
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b.*$/u, '')
      .replace(/\b\d{3}[-.]\d{4}\b.*$/u, ''),
  );
  // Normalize `Last, First [Suffix]` (including `Diehl, Daryl Jr.` -> `Daryl Diehl Jr.`).
  const commaParts = cleaned.split(',').map((p) => words(p));
  if (
    commaParts.length === 2 &&
    commaParts[0] !== undefined &&
    commaParts[1] !== undefined &&
    commaParts[0] !== '' &&
    commaParts[1] !== '' &&
    !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaParts[1])
  ) {
    const suffixMatch = /\b(Jr\.?|Sr\.?|II|III|IV|V)$/iu.exec(commaParts[1]);
    if (suffixMatch?.[1] !== undefined) {
      const given = words(commaParts[1].slice(0, suffixMatch.index));
      cleaned = words(`${given} ${commaParts[0]} ${suffixMatch[1]}`);
    } else {
      cleaned = words(`${commaParts[1]} ${commaParts[0]}`);
    }
  }
  return cleaned;
}

/**
 * Parses the real multi-column Erie County Court of Common Pleas approved constables PDF
 * (`NAME | TELEPHONE | ADDRESS | DISTRICT | FIREARM CERTIFIED | ... | PCCD EXPIRATION | ... | E-MAIL`),
 * dropping TELEPHONE, ADDRESS, and E-MAIL strictly at the column coordinate level before parsing
 * names, districts, and certification dates.
 */
export function parsePaErieCourtConstablesPages(
  pages: readonly (readonly PdfLine[])[],
  config: PaCountyConstableListConfig,
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly skippedDeputies: number;
  readonly skippedVacancies: number;
  readonly skippedOutOfCounty: number;
} | null {
  if (!IsoDateSchema.safeParse(config.readOn).success) return null;

  // Locate header column x-coordinates (`NAME`, `TELEPHONE`, `ADDRESS`, `DISTRICT`, `FIREARM`, `PCCD`).
  let phoneX: number | null = null;
  let addressX: number | null = null;
  let districtX: number | null = null;
  let firearmX: number | null = null;
  let pccdX: number | null = null;
  let insuranceX: number | null = null;

  for (const page of pages) {
    for (const row of page) {
      const joined = words(row.map((it) => it.str).join(' '));
      if (!/\bNAME\b/iu.test(joined) || !/\bDISTRICT\b/iu.test(joined)) continue;
      for (const it of row) {
        const t = words(it.str).toUpperCase();
        if (t.includes('TELEPHONE') || t === 'PHONE') phoneX = it.x;
        else if (t.includes('ADDRESS')) addressX = it.x;
        else if (t.includes('DISTRICT')) districtX = it.x;
        else if (t.includes('FIREARM')) firearmX = it.x;
        else if (t.includes('PCCD')) pccdX = it.x;
        else if (t.includes('INSURANCE')) insuranceX = it.x;
      }
      if (districtX !== null) break;
    }
    if (districtX !== null) break;
  }

  if (districtX === null) return null;

  const nameMaxX = phoneX !== null ? phoneX - 5 : 108;
  const distMinX = addressX !== null ? Math.max(addressX + 60, districtX - 25) : districtX - 25;
  const distMaxX = firearmX !== null ? firearmX - 5 : districtX + 60;
  const certMinX = pccdX !== null ? pccdX - 10 : null;
  const certMaxX = insuranceX !== null ? insuranceX - 5 : certMinX !== null ? certMinX + 55 : null;

  const unread: string[] = [];
  let skippedDeputies = 0;
  let skippedVacancies = 0;
  let skippedOutOfCounty = 0;

  type Candidate = { readonly placeKey: string; readonly row: DirectoryRow };
  const candidates: Candidate[] = [];
  const seenKeys = new Set<string>();

  for (const page of pages) {
    for (const row of page) {
      const rawJoined = words(row.map((it) => it.str).join(' '));
      if (rawJoined === '') continue;
      if (
        /^(?:approved\s+constable|any\s+individual|name\s+telephone|page\s+\d)/iu.test(rawJoined)
      ) {
        continue;
      }

      // Extract ONLY the NAME, DISTRICT, and PCCD EXPIRATION columns — TELEPHONE, ADDRESS, and E-MAIL
      // are never read or retained.
      const nameRaw = words(
        row
          .filter((it) => it.x < nameMaxX)
          .map((it) => it.str)
          .join(' '),
      );
      const districtRaw = words(
        row
          .filter((it) => it.x >= distMinX && it.x < distMaxX)
          .map((it) => it.str)
          .join(' '),
      );
      const certRaw =
        certMinX !== null && certMaxX !== null
          ? words(
              row
                .filter((it) => it.x >= certMinX && it.x < certMaxX)
                .map((it) => it.str)
                .join(' '),
            )
          : '';

      // Skip wrapped address-only continuation lines that have no NAME or DISTRICT.
      if (nameRaw === '' || districtRaw === '') continue;

      if (DEPUTY_LINE_RE.test(nameRaw) || DEPUTY_LINE_RE.test(districtRaw)) {
        skippedDeputies += 1;
        continue;
      }
      if (VACANT_MARKER_RE.test(nameRaw)) {
        skippedVacancies += 1;
        continue;
      }

      const districtParsed = parseErieCourtDistrict(districtRaw);
      if (districtParsed.kind === 'skip') {
        if (/\bout\s+of\s+county\b/iu.test(districtRaw)) skippedOutOfCounty += 1;
        continue;
      }
      if (districtParsed.kind === 'ambiguous') {
        unread.push(
          `ambiguous_municipality_missing_type_word:erie|${districtParsed.place.toLowerCase()}`,
        );
        continue;
      }

      const cleanedName = cleanErieCourtNameCell(nameRaw);
      const { holder } = parsePaConstableName(cleanedName);
      if (holder === null) continue;
      const pKey = nameKey(holder.first, holder.last);
      if (!pKey) continue;

      const unit = districtParsed.unit;
      const placeSeatKey = `erie|${unit.kind}|${unit.name.toLowerCase()}|${(unit.seat ?? '').toLowerCase()}`;
      const dedupeKey = `${placeSeatKey}|${pKey}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const certEnd = extractDateFromText(certRaw);
      const kindWord = unitKindWord(unit.kind);
      const muniLabel = kindWord !== '' ? `${unit.name} ${kindWord}` : unit.name;
      const quoteParts = [
        'Erie County',
        muniLabel,
        ...(unit.seat ? [unit.seat] : []),
        'Constable',
        holder.full,
        ...(certEnd ? [`cert_end=${certEnd}`] : []),
      ];

      candidates.push({
        placeKey: placeSeatKey,
        row: directoryRow({
          directory: config.directory,
          unit: {
            state: 'PA',
            name: unit.name,
            kind: unit.kind,
            county: 'Erie',
          },
          officeTitle: 'Constable',
          seat: unit.seat,
          holder,
          selection: 'elected',
          sourceUrl: config.sourceUrl,
          quote: words(quoteParts.join(' | ')),
          readOn: config.readOn,
        }),
      });
    }
  }

  // Enforce 1-seat per municipality/ward cap.
  const byPlaceSeat = new Map<string, Candidate[]>();
  for (const entry of candidates) {
    const bucket = byPlaceSeat.get(entry.placeKey);
    if (bucket === undefined) byPlaceSeat.set(entry.placeKey, [entry]);
    else bucket.push(entry);
  }

  const kept: DirectoryRow[] = [];
  for (const [seatKey, group] of byPlaceSeat.entries()) {
    if (group.length > 1) {
      unread.push(`oversubscribed_constable_seat:${seatKey}:${String(group.length)}`);
      continue;
    }
    const only = group[0];
    if (only !== undefined) kept.push(only.row);
  }

  const clean = cleanRows(kept);
  clean.rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.unit.kind ?? ''}|${(a.seat ?? '').toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${b.unit.name.toLowerCase()}|${b.unit.kind ?? ''}|${(b.seat ?? '').toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  return {
    rows: clean.rows,
    unread: withoutContact(unread),
    skippedDeputies,
    skippedVacancies,
    skippedOutOfCounty,
  };
}

async function streamBytes(
  ctx: RunContext,
  url: string,
): Promise<{ readonly bytes: Uint8Array; readonly finalUrl: string } | FetchFailure> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'PA',
      transientStream: true,
      maxBytes: MAX_DOC_BYTES,
      method: 'GET',
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > MAX_DOC_BYTES) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.aborted || result.status !== 200) return { kind: 'fetch_error', url };
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return { bytes: merged, finalUrl: result.finalUrl };
}

/**
 * Discovers the newest Erie County Court of Common Pleas certified constables PDF from the court
 * constables page (falling back to the verified PDF URL), streams the PDF strictly in memory
 * (`transientStream: true`), drops all deputies and private contact columns at the coordinate
 * level, and returns clean `DirectoryRow` entries.
 */
export async function readPaErieCourtConstables(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_ERIE_COURT_CONSTABLES.key;
  let targetUrl = PA_ERIE_COURT_CONSTABLES_URL;
  let documents = 0;

  const landing = await streamBytes(ctx, PA_ERIE_COURT_CONSTABLES_LANDING_URL);
  if ('bytes' in landing) {
    documents += 1;
    const html = Buffer.from(landing.bytes).toString('utf8');
    const discovered = discoverErieCourtConstablesPdfUrl(html, landing.finalUrl);
    if (discovered !== null) {
      targetUrl = discovered;
    }
  } else if (landing.kind === 'refused') {
    return readFailure(directory, landing);
  }

  const streamed = await streamBytes(ctx, targetUrl);
  if (!('bytes' in streamed)) return readFailure(directory, streamed);
  documents += 1;

  const config: PaCountyConstableListConfig = {
    directory,
    county: 'Erie',
    sourceUrl: streamed.finalUrl,
    readOn: ctx.today,
  };

  let parsedRows: readonly DirectoryRow[] = [];
  let parsedUnread: readonly string[] = [];

  try {
    const pages = await pdfPageLines(streamed.bytes);
    const tableParsed = parsePaErieCourtConstablesPages(pages, config);
    if (tableParsed !== null && tableParsed.rows.length > 0) {
      parsedRows = tableParsed.rows;
      parsedUnread = tableParsed.unread;
    }
  } catch {
    // Fall through to line-text extraction below.
  }

  if (parsedRows.length === 0) {
    let text: string;
    try {
      const extracted = await extractPdfLines(streamed.bytes);
      text = extracted.text;
    } catch {
      return { kind: 'format', directory, url: streamed.finalUrl };
    }

    const parsed = parsePaCountyConstableListText(text, config);
    if (parsed === null || parsed.rows.length === 0) {
      return { kind: 'format', directory, url: streamed.finalUrl };
    }
    parsedRows = parsed.rows;
    parsedUnread = parsed.unread;
  }

  const clean = cleanRows(parsedRows);
  const unreadLines = withoutContact(parsedUnread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

// --- Separate County Write-In Tally Files & Acceptance Gate -----------------------------------

export type PaCountyWriteInConstableTally = {
  readonly county: string;
  readonly electionYear: PaConstableElectionYear;
  readonly electionDate: string;
  readonly officialStatus: PaResultOfficialStatus;
  readonly municipality: string;
  readonly unitKind: DirectoryUnitKind;
  readonly ward: string | null;
  readonly isHighConstable: boolean;
  readonly voteFor: number;
  readonly winnerName: string;
  readonly holder: HolderName;
  readonly personKey: string;
  readonly votes: number;
  readonly precinctLabel: string;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type PaCountyWriteInConstablesParse = {
  readonly tallies: readonly PaCountyWriteInConstableTally[];
  readonly unread: readonly string[];
};

export type PaAcceptedWriteInConstable = {
  readonly county: string;
  readonly electionYear: PaConstableElectionYear;
  readonly termStart: string;
  readonly termEnd: string;
  readonly officialStatus: PaResultOfficialStatus;
  readonly municipality: string;
  readonly unitKind: DirectoryUnitKind;
  readonly ward: string | null;
  readonly isHighConstable: boolean;
  readonly voteFor: number;
  readonly holder: HolderName;
  readonly personKey: string;
  readonly votes: number;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly seatingAuthority: 'write_in_acceptance';
};

export type PaWriteInConstableGateResult = {
  readonly seatedWinners: readonly PaAcceptedWriteInConstable[];
  readonly historicalDeclined: readonly PaWriteInAcceptanceDecision[];
  readonly heldPendingAcceptance: readonly PaWriteInAcceptanceDecision[];
  readonly joinResult: PaWriteInAcceptanceJoinResult;
};

const NAMED_WRITEIN_PREFIX_RE = /^write[\s-]*in\s*[:–—-]\s*(.+)$/iu;

function paElectionDateForYear(electionYear: PaConstableElectionYear): string {
  switch (electionYear) {
    case 2021:
      return '2021-11-02';
    case 2023:
      return '2023-11-07';
    case 2027:
      return PA_2027_CONSTABLE_ELECTION_DATE;
  }
}

function buildConstablePrecinctLabel(
  municipality: string,
  unitKind: DirectoryUnitKind,
  ward: string | null,
): string {
  const kindWord = unitKindWord(unitKind);
  const base = kindWord !== '' ? `${municipality} ${kindWord}` : municipality;
  return ward !== null && ward !== 'High Constable' ? `${base} ${ward}` : base;
}

/**
 * Parses a county's separate write-in tally report (text/PDF extract) for named constable write-in
 * winners per municipality and ward, enforcing legal type-word disambiguation.
 */
export function parsePaCountyWriteInConstablesText(
  text: string,
  source: {
    readonly county: string;
    readonly electionYear: PaConstableElectionYear;
    readonly officialStatus: PaResultOfficialStatus;
    readonly sourceUrl: string;
  },
): PaCountyWriteInConstablesParse {
  const county = normalizePaConstableCounty(source.county);
  if (county === null) {
    return { tallies: [], unread: [`unknown_county:${source.county}`] };
  }

  const lines = text.split(/\r?\n/u);
  const tallies: PaCountyWriteInConstableTally[] = [];
  const unread: string[] = [];
  const electionDate = paElectionDateForYear(source.electionYear);

  let currentHeading: string | null = null;
  let currentVoteFor = 1;
  let currentCandidates: {
    readonly holder: HolderName;
    readonly personKey: string;
    readonly votes: number;
  }[] = [];

  const flush = (): void => {
    if (currentHeading === null) return;
    const heading = currentHeading;
    const voteFor = currentVoteFor;
    const candidates = currentCandidates;
    currentHeading = null;
    currentVoteFor = 1;
    currentCandidates = [];

    if (!CONSTABLE_CONTEST_RE.test(heading) || DEPUTY_LINE_RE.test(heading)) return;
    const { placeText, isHighConstable } = cleanContestHeadingPlace(heading, 'constable');
    const parsedPlace = parsePaMunicipalityUnit(
      placeText,
      isHighConstable ? 'High Constable' : '',
      county,
    );
    if (parsedPlace.kind === 'ambiguous_missing_type_word') {
      unread.push(
        `ambiguous_municipality_missing_type_word:${county.toLowerCase()}|${parsedPlace.place.toLowerCase()}`,
      );
      return;
    }
    if (parsedPlace.kind !== 'ok') {
      unread.push(`unparsed_writein_constable_heading:${county.toLowerCase()}|${heading}`);
      return;
    }

    const merged = new Map<string, { holder: HolderName; personKey: string; votes: number }>();
    for (const c of candidates) {
      const prev = merged.get(c.personKey);
      if (prev === undefined) merged.set(c.personKey, { ...c });
      else prev.votes += c.votes;
    }
    const ranked = [...merged.values()]
      .filter((c) => c.votes > 0)
      .sort((a, b) => b.votes - a.votes || byteOrder(a.personKey, b.personKey));
    const limit = Math.max(1, Math.min(voteFor, 2));
    const winners = ranked.slice(0, limit).filter((c, idx) => {
      const next = ranked[limit];
      return !(idx === limit - 1 && next !== undefined && next.votes === c.votes);
    });

    const unit = parsedPlace.unit;
    const precinctLabel = buildConstablePrecinctLabel(unit.name, unit.kind, unit.seat);
    for (const winner of winners) {
      tallies.push({
        county,
        electionYear: source.electionYear,
        electionDate,
        officialStatus: source.officialStatus,
        municipality: unit.name,
        unitKind: unit.kind,
        ward: unit.seat,
        isHighConstable,
        voteFor,
        winnerName: winner.holder.full,
        holder: winner.holder,
        personKey: winner.personKey,
        votes: winner.votes,
        precinctLabel,
        sourceUrl: source.sourceUrl,
        quote: words(
          [
            `${county} County`,
            `${String(source.electionYear)} write-in`,
            heading,
            winner.holder.full,
            `votes=${String(winner.votes)}`,
          ].join(' | '),
        ),
      });
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed === '' || HEADER_BREAK_RE.test(trimmed)) continue;
    const collapsed = words(trimmed);

    const pureVoteFor = /^vote\s+for\s+(?:not\s+more\s+than\s+|up\s+to\s+)?(\d+)\.?$/iu.exec(
      collapsed,
    );
    if (pureVoteFor?.[1] !== undefined && currentHeading !== null) {
      currentVoteFor = Number(pureVoteFor[1]);
      continue;
    }

    const looksLikeTallyLine =
      CANDIDATE_LINE_RE.test(trimmed) ||
      (/[\d,]+\s+\d{1,3}(?:\.\d+)?%$/u.test(collapsed) &&
        CANDIDATE_SINGLE_SPACE_TALLY_RE.test(collapsed));

    if (!looksLikeTallyLine) {
      if (CONSTABLE_CONTEST_RE.test(collapsed)) {
        flush();
        currentHeading = collapsed;
        const vf = VOTE_FOR_RE.exec(collapsed);
        currentVoteFor = vf?.[1] !== undefined ? Number(vf[1]) : 1;
        continue;
      }
      if (
        currentHeading !== null &&
        /\b(?:mayor|council|supervisor|tax\s+collector|auditor|judge\s+of\s+election|inspector\s+of\s+election|school\s+director|commissioner)\b/iu.test(
          collapsed,
        )
      ) {
        flush();
        continue;
      }
    }

    if (currentHeading === null) continue;
    const match =
      CANDIDATE_LINE_RE.exec(trimmed) ?? CANDIDATE_SINGLE_SPACE_TALLY_RE.exec(collapsed);
    if (match?.[1] === undefined || match[2] === undefined) continue;
    const rawCandidate = words(match[1]);
    const votes = Number(match[2].replace(/,/gu, ''));
    if (!Number.isFinite(votes) || votes <= 0) continue;

    const strippedPrefix = NAMED_WRITEIN_PREFIX_RE.exec(rawCandidate)?.[1] ?? rawCandidate;
    if (NON_CANDIDATE_RE.test(strippedPrefix) || WRITE_IN_ROW_RE.test(strippedPrefix)) continue;

    const { holder } = parsePaConstableName(strippedPrefix);
    if (holder === null) continue;
    const personKey = nameKey(holder.first, holder.last);
    if (!personKey) continue;
    currentCandidates.push({ holder, personKey, votes });
  }

  flush();
  return { tallies, unread: withoutContact(unread) };
}

/**
 * Parses a county's separate write-in CSV export (`contest,candidate,votes[,vote_for]`) for named
 * constable write-in tallies.
 */
export function parsePaCountyWriteInConstablesCsv(
  csv: string,
  source: {
    readonly county: string;
    readonly electionYear: PaConstableElectionYear;
    readonly officialStatus: PaResultOfficialStatus;
    readonly sourceUrl: string;
  },
): PaCountyWriteInConstablesParse {
  let records: Record<string, string | undefined>[];
  try {
    records = parseCsv<Record<string, string | undefined>>(csv.replace(/^\uFEFF/u, ''), {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
    });
  } catch {
    return { tallies: [], unread: ['invalid_writein_csv'] };
  }

  const pick = (row: Record<string, string | undefined>, keys: readonly string[]): string => {
    for (const k of keys) {
      for (const [col, val] of Object.entries(row)) {
        if (col.trim().toLowerCase() === k && val !== undefined) return words(val);
      }
    }
    return '';
  };

  const linesByContest = new Map<string, { voteFor: number; lines: string[] }>();
  for (const row of records) {
    const heading = pick(row, ['contest_name', 'contest', 'office', 'race', 'office_name']);
    if (heading === '' || !CONSTABLE_CONTEST_RE.test(heading)) continue;
    const candidate = pick(row, [
      'candidate_name',
      'candidate',
      'choice_name',
      'choice',
      'write_in',
    ]);
    const votes = pick(row, ['total_votes', 'votes', 'ballots']).replace(/,/gu, '');
    const rawVoteFor = pick(row, ['vote_for', 'seats', 'num_to_elect']);
    if (candidate === '' || !/^\d+$/u.test(votes)) continue;
    const bucket = linesByContest.get(heading) ?? {
      voteFor: /^\d+$/u.test(rawVoteFor) ? Number(rawVoteFor) : 1,
      lines: [],
    };
    bucket.lines.push(`${candidate}   ${votes}`);
    linesByContest.set(heading, bucket);
  }

  const syntheticText = [...linesByContest.entries()]
    .map(([heading, b]) => `${heading}\nVote For ${String(b.voteFor)}\n${b.lines.join('\n')}`)
    .join('\n\n');
  return parsePaCountyWriteInConstablesText(syntheticText, source);
}

/**
 * Gates named write-in constable winners from separate county write-in tally files through the
 * independent acceptance/declination join (`pa-writein-acceptance.ts`).
 *
 * Declined and unaccepted write-in winners are NEVER seated; accepted conflict-free winners carry
 * their statutory 6-year term dates (`termStart` -> `termEnd`).
 */
export function gatePaWriteInConstables(
  writeInTallies: readonly PaCountyWriteInConstableTally[],
  statusRows: readonly PaAcceptanceStatusRow[],
  options?: { readonly allowPlusOneLineOffset?: boolean },
): PaWriteInConstableGateResult {
  const byAwardId = new Map<string, PaCountyWriteInConstableTally>();
  const awards: PaWriteInAwardInput[] = [];

  for (let i = 0; i < writeInTallies.length; i += 1) {
    const tally = writeInTallies[i];
    if (tally === undefined) continue;
    const awardId = `pa-constable-wi-${tally.county.toLowerCase()}-${String(i + 1)}`;
    byAwardId.set(awardId, tally);
    awards.push({
      awardId,
      county: tally.county,
      precinctRaw: tally.precinctLabel,
      role: tally.isHighConstable ? 'high_constable' : 'constable',
      winnerName: tally.winnerName,
      status: 'certified_writein_winner',
      electionDate: tally.electionDate,
      sourceUrl: tally.sourceUrl,
    });
  }

  const joinResult = joinPaWriteInAcceptanceStatus({
    awards,
    statusRows,
    ...(options?.allowPlusOneLineOffset !== undefined
      ? { allowPlusOneLineOffset: options.allowPlusOneLineOffset }
      : {}),
  });

  const servable = filterServablePaWriteInAwards(joinResult);
  const seatedWinners: PaAcceptedWriteInConstable[] = [];
  for (const decision of servable) {
    const tally = byAwardId.get(decision.awardId);
    if (tally === undefined) continue;
    const dates = paConstableTermDates(tally.electionYear);
    seatedWinners.push({
      county: tally.county,
      electionYear: tally.electionYear,
      termStart: dates.termStart,
      termEnd: dates.termEnd,
      officialStatus: tally.officialStatus,
      municipality: tally.municipality,
      unitKind: tally.unitKind,
      ward: tally.ward,
      isHighConstable: tally.isHighConstable,
      voteFor: tally.voteFor,
      holder: tally.holder,
      personKey: tally.personKey,
      votes: tally.votes,
      sourceUrl: tally.sourceUrl,
      quote: `${tally.quote} | write_in_acceptance=accepted | term=${dates.termStart}..${dates.termEnd}`,
      seatingAuthority: 'write_in_acceptance',
    });
  }

  const historicalDeclined = historicalDeclinedPaWriteInAwards(joinResult);
  const heldPendingAcceptance = joinResult.decisions.filter(
    (d) => d.category === 'missing_status_hold' || d.category === 'duplicate_role_conflict_hold',
  );

  return {
    seatedWinners,
    historicalDeclined,
    heldPendingAcceptance,
    joinResult,
  };
}

/**
 * Merges regular county ballot constable winners with ONLY accepted write-in constable winners
 * (never seating declined or unaccepted write-ins, and never overwriting an existing ballot winner
 * for the same municipality/ward seat).
 */
export function mergePaConstableWinnersWithWriteIns(
  regularContests: readonly PaConstableContestResult[],
  acceptedWriteIns: readonly PaAcceptedWriteInConstable[],
): readonly PaCountyConstableWinner[] {
  const regularWinners = extractCountyWinnersForPccdJoin(regularContests);
  const occupiedSeats = new Set(
    regularWinners.map(
      (w) =>
        `${w.county.toLowerCase()}|${w.unitKind}|${w.municipality.toLowerCase()}|${(w.ward ?? '').toLowerCase()}`,
    ),
  );

  const out: PaCountyConstableWinner[] = [...regularWinners];
  for (const wi of acceptedWriteIns) {
    const seatKey = `${wi.county.toLowerCase()}|${wi.unitKind}|${wi.municipality.toLowerCase()}|${(wi.ward ?? '').toLowerCase()}`;
    if (occupiedSeats.has(seatKey)) continue;
    occupiedSeats.add(seatKey);
    out.push({
      county: wi.county,
      municipality: wi.municipality,
      unitKind: wi.unitKind,
      ward: wi.ward,
      rawCandidateName: wi.holder.full,
      electionYear: wi.electionYear,
      voteFor: wi.voteFor,
      officialStatus: wi.officialStatus,
      sourceUrl: wi.sourceUrl,
    });
  }
  return out;
}

export type ReadPaCountyConstableOptions = {
  readonly sources?: readonly PaCountyResultSourceSpec[];
  readonly acceptanceStatusRows?: readonly PaAcceptanceStatusRow[];
  readonly stateListAuditors?: ReadonlyMap<
    string,
    { readonly count: number; readonly personKeys?: ReadonlySet<string> }
  >;
};

export type PaCountyConstableCollection = {
  readonly read: DirectoryRead;
  readonly countyWinners: readonly PaCountyConstableWinner[];
  readonly boardSizes: readonly PaConstableBoardSizeRecord[];
  readonly acceptedWriteIns: readonly PaAcceptedWriteInConstable[];
  readonly historicalDeclinedWriteIns: readonly PaWriteInAcceptanceDecision[];
  readonly heldWriteIns: readonly PaWriteInAcceptanceDecision[];
};

async function parseCountySourceBytes(
  bytes: Uint8Array,
  source: PaCountyResultSourceSpec,
  finalUrl: string,
): Promise<Pa2021CountyResultsParse | null> {
  const meta = {
    county: source.county,
    electionYear: source.electionYear,
    officialStatus: source.officialStatus,
    sourceUrl: finalUrl,
  };
  switch (source.format) {
    case 'pdf': {
      try {
        const extracted = await extractPdfLines(bytes);
        return parsePa2021ResultsText(extracted.text, meta);
      } catch {
        return null;
      }
    }
    case 'xml':
      return parsePa2021LiveVoterTurnoutXml(new TextDecoder('utf-8').decode(bytes), meta);
    case 'csv':
      return parsePa2021WprdcCsv(new TextDecoder('utf-8').decode(bytes), meta);
    case 'html':
      return parsePa2021ResultsHtml(new TextDecoder('utf-8').decode(bytes), meta);
  }
}

async function parseCountyWriteInBytes(
  bytes: Uint8Array,
  source: PaCountyResultSourceSpec,
  finalUrl: string,
): Promise<PaCountyWriteInConstablesParse | null> {
  const meta = {
    county: source.county,
    electionYear: source.electionYear,
    officialStatus: source.officialStatus,
    sourceUrl: finalUrl,
  };
  const fmt = source.writeInFormat ?? source.format;
  switch (fmt) {
    case 'pdf': {
      try {
        const extracted = await extractPdfLines(bytes);
        return parsePaCountyWriteInConstablesText(extracted.text, meta);
      } catch {
        return null;
      }
    }
    case 'csv':
      return parsePaCountyWriteInConstablesCsv(new TextDecoder('utf-8').decode(bytes), meta);
    case 'xml':
    case 'html':
      return parsePaCountyWriteInConstablesText(new TextDecoder('utf-8').decode(bytes), meta);
  }
}

/**
 * Streams configured Pennsylvania county election result files (2021/2023/2027) and any paired
 * county write-in tally files strictly in memory, gates named write-in constable winners through
 * `pa-writein-acceptance.ts`, and returns county winners, board sizes, and clean `DirectoryRow`s.
 */
export async function collectPaCountyConstableResults(
  ctx: RunContext,
  options?: ReadPaCountyConstableOptions,
): Promise<PaCountyConstableCollection> {
  const directory = PA_COUNTY_CONSTABLE_RESULTS_2021.key;
  const sources =
    options?.sources ??
    (ctx.today >= PA_2027_CONSTABLE_ELECTION_DATE
      ? [...PA_2021_COUNTY_RESULT_SOURCES, ...PA_2027_COUNTY_RESULT_SOURCES]
      : PA_2021_COUNTY_RESULT_SOURCES);

  const allContests: PaConstableContestResult[] = [];
  const allAuditors: PaTownshipAuditorWinner[] = [];
  const allWriteInTallies: PaCountyWriteInConstableTally[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const source of sources) {
    const streamed = await streamBytes(ctx, source.url);
    if (!('bytes' in streamed)) {
      if (streamed.kind === 'refused') refused.push(source.url);
      else failed.push(source.url);
      continue;
    }
    documents += 1;
    const parsed = await parseCountySourceBytes(streamed.bytes, source, streamed.finalUrl);
    if (parsed === null) {
      failed.push(streamed.finalUrl);
      continue;
    }
    allContests.push(...parsed.constables);
    allAuditors.push(...parsed.auditors);
    unread.push(...parsed.unread);

    if (source.writeInUrl !== undefined) {
      const wiStreamed = await streamBytes(ctx, source.writeInUrl);
      if ('bytes' in wiStreamed) {
        documents += 1;
        const wiParsed = await parseCountyWriteInBytes(
          wiStreamed.bytes,
          source,
          wiStreamed.finalUrl,
        );
        if (wiParsed !== null) {
          allWriteInTallies.push(...wiParsed.tallies);
          unread.push(...wiParsed.unread);
        } else {
          failed.push(wiStreamed.finalUrl);
        }
      } else if (wiStreamed.kind === 'refused') {
        refused.push(source.writeInUrl);
      } else {
        failed.push(source.writeInUrl);
      }
    }
  }

  const gated = gatePaWriteInConstables(allWriteInTallies, options?.acceptanceStatusRows ?? []);
  const countyWinners = mergePaConstableWinnersWithWriteIns(allContests, gated.seatedWinners);
  const boardSizes = derivePaConstableBoardSizes(allContests);

  const rawRows: DirectoryRow[] = [];
  for (const wi of gated.seatedWinners) {
    rawRows.push(
      directoryRow({
        directory,
        unit: {
          state: 'PA',
          name: wi.municipality,
          kind: wi.unitKind,
          county: wi.county,
        },
        officeTitle: wi.isHighConstable ? 'High Constable' : 'Constable',
        seat: wi.ward === 'High Constable' ? null : wi.ward,
        holder: wi.holder,
        termEnd: wi.termEnd,
        selection: 'elected',
        sourceUrl: wi.sourceUrl,
        quote: wi.quote,
        readOn: ctx.today,
      }),
    );
  }
  if (options?.stateListAuditors !== undefined) {
    const supplemental = selectSupplementalPaTownshipAuditors(
      allAuditors,
      options.stateListAuditors,
      ctx.today,
    );
    rawRows.push(...supplemental.rows);
  }

  const clean = cleanRows(rawRows);
  const unreadLines = withoutContact(unread);

  const read: DirectoryRead =
    documents === 0 && failed.length > 0 && refused.length === 0
      ? { kind: 'fetch_error', directory, url: failed[0] ?? PA_COUNTY_CONSTABLE_RESULTS_2021.url }
      : {
          kind: 'ok',
          directory,
          rows: clean.rows,
          counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
          refused,
          failed,
          unreadLines,
        };

  return {
    read,
    countyWinners,
    boardSizes,
    acceptedWriteIns: gated.seatedWinners,
    historicalDeclinedWriteIns: gated.historicalDeclined,
    heldWriteIns: gated.heldPendingAcceptance,
  };
}

/** Async directory reader for Pennsylvania 2021/2023/2027 county constable results & gated write-ins. */
export async function readPaCountyConstableResults(
  ctx: RunContext,
  options?: ReadPaCountyConstableOptions,
): Promise<DirectoryRead> {
  const collected = await collectPaCountyConstableResults(ctx, options);
  return collected.read;
}
