// Pennsylvania verified official county summary PDF results reader (`pa-county-results`):
// loads certified 2023 and 2025 county election summary PDFs across Pennsylvania counties (excluding
// Wyoming County's column-header precinct matrix layout, scanned image PDFs, unofficial drafts, and
// refused hosts) to resolve nine-member Boards of School Directors under 24 P.S. § 3-303(a).
import type { RunContext } from '../../lib/runner.ts';
import { isPaMunicipalLabelWinner } from './contest-maps/pa.ts';
import { parseCountyCanvassLines, parseCountyCanvassPdf } from './county-canvass-pdf.ts';
import type { CountyCanvassParseResult } from './county-canvass-pdf.ts';
import { sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['pa-county-results'] as const;
const SOURCE_ID = SOURCE_IDS[0];

export type PaCountyPdfEntry = {
  readonly slug: string;
  readonly county: string;
  readonly countyFips: string;
  readonly date: '2023-11-07' | '2025-11-04';
  readonly url: string;
};

/**
 * Counties excluded from generic canvass PDF loading because their election reports use a
 * non-standard column-header layout where municipality names appear in the row-label column.
 */
export const PA_EXCLUDED_CANVASS_COUNTIES: ReadonlySet<string> = new Set(['Wyoming']);

/**
 * Verified official 2023 and 2025 Pennsylvania county election summary PDFs (36 counties, 65 files).
 * Excludes Wyoming County (column-header layout), scanned image-only PDFs (Forest, Fulton,
 * Sullivan), unofficial-labeled files, and hosts that refused automated access.
 */
export const PA_OFFICIAL_COUNTY_PDFS: readonly PaCountyPdfEntry[] = Object.freeze([
  {
    slug: 'adams',
    county: 'Adams County',
    countyFips: '42001',
    date: '2023-11-07',
    url: 'https://www.adamscountypa.gov/getmedia/cb6aeb80-96b8-4f30-8bb6-ac53685765ad/aGeneralElection-SummaryResults.pdf',
  },
  {
    slug: 'adams',
    county: 'Adams County',
    countyFips: '42001',
    date: '2025-11-04',
    url: 'https://adamscountypa.gov/getmedia/fdca020e-406a-40c4-a9a5-67ce4f679346/Precinct-Summary-Report-General-2025.pdf',
  },
  {
    slug: 'armstrong',
    county: 'Armstrong County',
    countyFips: '42005',
    date: '2023-11-07',
    url: 'https://www.co.armstrong.pa.us/images/resources/pastelectionresults/2023/2023nov/official/totals.pdf',
  },
  {
    slug: 'armstrong',
    county: 'Armstrong County',
    countyFips: '42005',
    date: '2025-11-04',
    url: 'https://www.co.armstrong.pa.us/images/resources/pastelectionresults/2025/2025nov/official/totals.pdf',
  },
  {
    slug: 'beaver',
    county: 'Beaver County',
    countyFips: '42007',
    date: '2023-11-07',
    url: 'https://www.beavercountypa.gov/getmedia/652c0e6e-fad0-4ca0-bfc4-d252cedf5dbd/Election-Summary-11-7-23.pdf',
  },
  {
    slug: 'beaver',
    county: 'Beaver County',
    countyFips: '42007',
    date: '2025-11-04',
    url: 'https://www.beavercountypa.gov/getmedia/a17df00b-77b8-488c-84e9-c5c4d173974a/2025-Municipal-Election-Casting-of-Lots-Results-Municipal-Offices-and-Judges-of-Election.pdf',
  },
  {
    slug: 'berks',
    county: 'Berks County',
    countyFips: '42011',
    date: '2023-11-07',
    url: 'https://www.berkspa.gov/getmedia/fc960cb2-0978-4b5d-bf07-93252531225e/CertifiedGRANDTOTALS.pdf',
  },
  {
    slug: 'berks',
    county: 'Berks County',
    countyFips: '42011',
    date: '2025-11-04',
    url: 'https://www.berkspa.gov/getmedia/5dff5091-5559-4134-959e-fb98c0fbce64/Official-Summary-11-4-2025.pdf',
  },
  {
    slug: 'blair',
    county: 'Blair County',
    countyFips: '42013',
    date: '2023-11-07',
    url: 'https://www.blaircountypa.gov/getmedia/1fe72759-ce7e-462f-a6f7-fe22d928dd97/Official-Election-Summary-Report.pdf',
  },
  {
    slug: 'blair',
    county: 'Blair County',
    countyFips: '42013',
    date: '2025-11-04',
    url: 'https://www.blaircountypa.gov/getmedia/756b5ef9-4e36-44b7-953c-aa19aa619949/Official-Summary-Results-Report.pdf',
  },
  {
    slug: 'bucks',
    county: 'Bucks County',
    countyFips: '42017',
    date: '2023-11-07',
    url: 'https://www.buckscounty.gov/Archive.aspx?ADID=519',
  },
  {
    slug: 'butler',
    county: 'Butler County',
    countyFips: '42019',
    date: '2023-11-07',
    url: 'https://www.butlercountypa.gov/DocumentCenter/View/7586/SUMMARY-PDF',
  },
  {
    slug: 'butler',
    county: 'Butler County',
    countyFips: '42019',
    date: '2025-11-04',
    url: 'https://butlercountypa.gov/DocumentCenter/View/11066',
  },
  {
    slug: 'cameron',
    county: 'Cameron County',
    countyFips: '42023',
    date: '2023-11-07',
    url: 'https://www.cameroncountypa.com/2023%20OFFICIAL%20RESULTS%20MUNICIPAL.pdf',
  },
  {
    slug: 'cameron',
    county: 'Cameron County',
    countyFips: '42023',
    date: '2025-11-04',
    url: 'https://www.cameroncountypa.com/2025%20Municipal%20Election%20Results%20with%20Write%20In%20Names.pdf?t=202511061610180',
  },
  {
    slug: 'centre',
    county: 'Centre County',
    countyFips: '42027',
    date: '2023-11-07',
    url: 'https://centrecountypa.gov/DocumentCenter/View/41630/2023-Municipal-Accumulated-Results',
  },
  {
    slug: 'centre',
    county: 'Centre County',
    countyFips: '42027',
    date: '2025-11-04',
    url: 'https://centrecountypa.gov/DocumentCenter/View/32743',
  },
  {
    slug: 'chester',
    county: 'Chester County',
    countyFips: '42029',
    date: '2023-11-07',
    url: 'https://www.chesco.org/DocumentCenter/View/73852',
  },
  {
    slug: 'chester',
    county: 'Chester County',
    countyFips: '42029',
    date: '2025-11-04',
    url: 'https://www.chesco.org/DocumentCenter/View/81849',
  },
  {
    slug: 'clearfield',
    county: 'Clearfield County',
    countyFips: '42033',
    date: '2023-11-07',
    url: 'https://clearfieldcountypa.gov/DocumentCenter/View/266/November-7-2023--Election-Summary',
  },
  {
    slug: 'clearfield',
    county: 'Clearfield County',
    countyFips: '42033',
    date: '2025-11-04',
    url: 'https://clearfieldcountypa.gov/DocumentCenter/View/1015',
  },
  {
    slug: 'crawford',
    county: 'Crawford County',
    countyFips: '42039',
    date: '2023-11-07',
    url: 'https://crawfordcountypa.net/wp-content/uploads/2026/02/Local-Races-Certified.pdf',
  },
  {
    slug: 'crawford',
    county: 'Crawford County',
    countyFips: '42039',
    date: '2025-11-04',
    url: 'https://crawfordcountypa.net/wp-content/uploads/2026/02/2025general.pdf',
  },
  {
    slug: 'cumberland',
    county: 'Cumberland County',
    countyFips: '42041',
    date: '2023-11-07',
    url: 'https://records.ccpa.net/Weblink_Public/ElectronicFile.aspx?docid=1702143&dbid=7&repo=County-of-Cumberland-8',
  },
  {
    slug: 'cumberland',
    county: 'Cumberland County',
    countyFips: '42041',
    date: '2025-11-04',
    url: 'https://records.ccpa.net/Weblink_Public/ElectronicFile.aspx?docid=1869218&dbid=7&repo=County-of-Cumberland-8',
  },
  {
    slug: 'elk',
    county: 'Elk County',
    countyFips: '42047',
    date: '2023-11-07',
    url: 'https://countyofelkpa.gov/wp-content/uploads/elk2023Gmedia.pdf',
  },
  {
    slug: 'elk',
    county: 'Elk County',
    countyFips: '42047',
    date: '2025-11-04',
    url: 'https://countyofelkpa.gov/wp-content/uploads/2025_GPrecinct.pdf',
  },
  {
    slug: 'fayette',
    county: 'Fayette County',
    countyFips: '42051',
    date: '2023-11-07',
    url: 'https://www.fayettecountypa.org/DocumentCenter/View/6917',
  },
  {
    slug: 'franklin',
    county: 'Franklin County',
    countyFips: '42055',
    date: '2023-11-07',
    url: 'https://lfweb.franklincountypa.gov/WebLink8Public/ElectronicFile.aspx?docid=11955260&dbid=0&repo=FranklinCounty',
  },
  {
    slug: 'franklin',
    county: 'Franklin County',
    countyFips: '42055',
    date: '2025-11-04',
    url: 'https://lfweb.franklincountypa.gov/WebLink8Public/ElectronicFile.aspx?docid=14163609&dbid=0&repo=FranklinCounty',
  },
  {
    slug: 'huntingdon',
    county: 'Huntingdon County',
    countyFips: '42061',
    date: '2023-11-07',
    url: 'https://www.huntingdoncountypa.gov/getmedia/39300c56-e606-473e-9d2c-bf57af88d319/FINAL-OFFICIAL-PRECINT-SUMMARY.pdf',
  },
  {
    slug: 'huntingdon',
    county: 'Huntingdon County',
    countyFips: '42061',
    date: '2025-11-04',
    url: 'https://www.huntingdoncountypa.gov/getmedia/1254ac94-9d6f-4820-be63-e6d0a4965388/2025-Municipal-Election-Results-1.pdf',
  },
  {
    slug: 'indiana',
    county: 'Indiana County',
    countyFips: '42063',
    date: '2023-11-07',
    url: 'https://www.indianacountypa.gov/wp-content/uploads/November-7-2023-Official-Summary.pdf',
  },
  {
    slug: 'indiana',
    county: 'Indiana County',
    countyFips: '42063',
    date: '2025-11-04',
    url: 'https://www.indianacountypa.gov/wp-content/uploads/November-4-2025-official-results-summary-including-write-ins.pdf',
  },
  {
    slug: 'jefferson',
    county: 'Jefferson County',
    countyFips: '42065',
    date: '2023-11-07',
    url: 'https://www.jeffersoncountypa.gov/wp-content/uploads/2023/11/ElectionSummaryReportRPT11-17-23Official.pdf',
  },
  {
    slug: 'jefferson',
    county: 'Jefferson County',
    countyFips: '42065',
    date: '2025-11-04',
    url: 'https://www.jeffersoncountypa.gov/wp-content/uploads/2025/11/ElectionSummaryReportRPT-Official.pdf',
  },
  {
    slug: 'juniata',
    county: 'Juniata County',
    countyFips: '42067',
    date: '2023-11-07',
    url: 'https://www.juniatacountypa.gov/DocumentCenter/View/435/2023-General-Election-Summary-Report-PDF',
  },
  {
    slug: 'juniata',
    county: 'Juniata County',
    countyFips: '42067',
    date: '2025-11-04',
    url: 'https://www.juniatacountypa.gov/DocumentCenter/View/438',
  },
  {
    slug: 'lawrence',
    county: 'Lawrence County',
    countyFips: '42073',
    date: '2023-11-07',
    url: 'https://lawrencecountypa.gov/getmedia/a6562cee-f1ff-44e0-b12f-ccea0e13b5fd/2023-General-Election-Summary-Results-Official.pdf',
  },
  {
    slug: 'lawrence',
    county: 'Lawrence County',
    countyFips: '42073',
    date: '2025-11-04',
    url: 'https://lawrencecountypa.gov/getmedia/9e2f9025-6e7c-4384-bc76-d100e4b4b8b6/2025-GENERAL-ELECTION-SUMMARY-OFFICIAL-RESULTS.pdf',
  },
  {
    slug: 'lebanon',
    county: 'Lebanon County',
    countyFips: '42075',
    date: '2023-11-07',
    url: 'https://www.lebanoncountypa.gov/getmedia/2be7592b-241c-4ae9-acb4-ed79bb6468e3/Final-Summary-Report-Municipal-2023_Reg-Voters-Included.pdf',
  },
  {
    slug: 'lebanon',
    county: 'Lebanon County',
    countyFips: '42075',
    date: '2025-11-04',
    url: 'https://lebanoncountypa.gov/getmedia/47ec2638-d93c-411d-8b83-b1b2dd104db2/Election-Summary-V8.pdf',
  },
  {
    slug: 'luzerne',
    county: 'Luzerne County',
    countyFips: '42079',
    date: '2023-11-07',
    url: 'https://www.luzernecounty.org/DocumentCenter/View/41992/ElectionSummaryReportRPT',
  },
  {
    slug: 'lycoming',
    county: 'Lycoming County',
    countyFips: '42081',
    date: '2023-11-07',
    url: 'https://lycomingcountypa.gov/Documents/Government/Departments/Voter%20Services/PreviousResults/2023MEOfficial.pdf',
  },
  {
    slug: 'lycoming',
    county: 'Lycoming County',
    countyFips: '42081',
    date: '2025-11-04',
    url: 'https://lycomingcountypa.gov/Documents/Government/Departments/Voter%20Services/PreviousResults/2025MEOfficial.pdf',
  },
  {
    slug: 'mercer',
    county: 'Mercer County',
    countyFips: '42085',
    date: '2023-11-07',
    url: 'https://www.mercercountypa.gov/election/Election.Results/2023/GENERAL/SUMMARY.pdf',
  },
  {
    slug: 'mercer',
    county: 'Mercer County',
    countyFips: '42085',
    date: '2025-11-04',
    url: 'https://www.mercercountypa.gov/election/Election.Results/2025/GENERAL/Summary.pdf',
  },
  {
    slug: 'mifflin',
    county: 'Mifflin County',
    countyFips: '42087',
    date: '2023-11-07',
    url: 'https://www.mifflincountypa.gov/getmedia/eb9d7cf8-04b4-4042-b843-22adc0876220/2023-Nov-General-Municipal-Election-Official-Results.pdf',
  },
  {
    slug: 'mifflin',
    county: 'Mifflin County',
    countyFips: '42087',
    date: '2025-11-04',
    url: 'https://www.mifflincountypa.gov/getmedia/20c9eb6f-5415-4f18-bbeb-afad4496d34c/2025-November-Municipal-Final-Election-Results',
  },
  {
    slug: 'montour',
    county: 'Montour County',
    countyFips: '42093',
    date: '2023-11-07',
    url: 'https://www.montourcounty.gov/getmedia/5b1b16f1-41f3-4b95-bb0e-1d9be05c4271/7-November-2023-Official-Election-Summary.pdf',
  },
  {
    slug: 'montour',
    county: 'Montour County',
    countyFips: '42093',
    date: '2025-11-04',
    url: 'https://www.montourcounty.gov/getmedia/73669a7c-87f6-4f1f-ae7a-77a848996da0/Official-Election-Summary-04-November-2025.pdf',
  },
  {
    slug: 'northampton',
    county: 'Northampton County',
    countyFips: '42095',
    date: '2023-11-07',
    url: 'https://www.norcopa.gov/corecode/uploads/document6/uploaded_pdfs/corecode/GE23%20Summary%20Results_5.pdf',
  },
  {
    slug: 'northumberland',
    county: 'Northumberland County',
    countyFips: '42097',
    date: '2023-11-07',
    url: 'https://www.northumberlandcountypa.gov/htdocs/wp-content/uploads/documents/elections/2023_1107_official/overall.pdf',
  },
  {
    slug: 'northumberland',
    county: 'Northumberland County',
    countyFips: '42097',
    date: '2025-11-04',
    url: 'https://www.northumberlandcountypa.gov/htdocs/wp-content/uploads/documents/elections/2025_1104_official/writeins.pdf',
  },
  {
    slug: 'perry',
    county: 'Perry County',
    countyFips: '42099',
    date: '2023-11-07',
    url: 'https://perryco.org/wp-content/uploads/2024/04/County-Election-Results-Official-11-7-2023.pdf',
  },
  {
    slug: 'snyder',
    county: 'Snyder County',
    countyFips: '42109',
    date: '2025-11-04',
    url: 'https://www.snydercounty.org/wp-content/uploads/2025/11/Election-Summary-Official-11.24.2025-1.pdf',
  },
  {
    slug: 'susquehanna',
    county: 'Susquehanna County',
    countyFips: '42115',
    date: '2023-11-07',
    url: 'https://www.susqco.com/getmedia/3304f705-1338-4816-bfd1-3a2db5e5d047/summary.pdf',
  },
  {
    slug: 'susquehanna',
    county: 'Susquehanna County',
    countyFips: '42115',
    date: '2025-11-04',
    url: 'https://www.susqco.com/getmedia/cead5b68-23ce-4adf-a6dc-1428b4662960/2025-General-Certified-Results.pdf',
  },
  {
    slug: 'tioga',
    county: 'Tioga County',
    countyFips: '42117',
    date: '2023-11-07',
    url: 'https://www.tiogacountypa.us/getmedia/71c9cb56-2417-4230-a930-7f48d31025dd/November-7-2023-Municipal-Official-Results.pdf',
  },
  {
    slug: 'tioga',
    county: 'Tioga County',
    countyFips: '42117',
    date: '2025-11-04',
    url: 'https://www.tiogacountypa.us/getmedia/a2a98777-1857-4acb-bdf8-893bfee9e187/General-Municipal-Nov-4-2025-Official-Results.pdf',
  },
  {
    slug: 'venango',
    county: 'Venango County',
    countyFips: '42121',
    date: '2023-11-07',
    url: 'https://www.venangocountypa.gov/Documents/Government/Voters%20and%20Elections/Election%20Results%20Archive/2023%20Municipal%20General%20Election%20-%20Official%20Results%20Summary.pdf',
  },
  {
    slug: 'venango',
    county: 'Venango County',
    countyFips: '42121',
    date: '2025-11-04',
    url: 'https://www.venangocountypa.gov/Documents/Government/Voters%20and%20Elections/Election%20Results%20Archive/2025%20General%20Election%20-%20Official.pdf?t=202607300135110',
  },
  {
    slug: 'warren',
    county: 'Warren County',
    countyFips: '42123',
    date: '2025-11-04',
    url: 'https://warrencountypa.gov/DocumentCenter/View/3305/Official-Results-2025-Municipal-Election',
  },
  {
    slug: 'wayne',
    county: 'Wayne County',
    countyFips: '42127',
    date: '2023-11-07',
    url: 'https://www.waynecountypa.gov/Archive.aspx?ADID=325',
  },
  {
    slug: 'wayne',
    county: 'Wayne County',
    countyFips: '42127',
    date: '2025-11-04',
    url: 'https://www.waynecountypa.gov/Archive.aspx?ADID=371',
  },
]);

const ENTRY_BY_URL: ReadonlyMap<string, PaCountyPdfEntry> = new Map(
  PA_OFFICIAL_COUNTY_PDFS.map((entry) => [entry.url, entry]),
);

const ALL_DATES: readonly string[] = Object.freeze(
  [...new Set(PA_OFFICIAL_COUNTY_PDFS.map((entry) => entry.date))].sort(),
);

/** Returns all verified Pennsylvania official county PDF entries for an election date. */
export function paCountyPdfEntriesForDate(date: string): readonly PaCountyPdfEntry[] {
  return PA_OFFICIAL_COUNTY_PDFS.filter((entry) => entry.date === date);
}

/** Resolves a verified Pennsylvania county PDF entry from a stored export's URL or object key. */
export function paCountyPdfEntryFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
): PaCountyPdfEntry | null {
  const byUrl = ENTRY_BY_URL.get(stored.url);
  if (byUrl !== undefined) return byUrl;
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const match = /^(\d{5})-([a-z-]+)-(\d{4}-\d{2}-\d{2})\.pdf$/u.exec(base);
  if (match === null) return null;
  const [, fips, slug, date] = match;
  return (
    PA_OFFICIAL_COUNTY_PDFS.find(
      (entry) => entry.countyFips === fips && entry.slug === slug && entry.date === date,
    ) ?? null
  );
}

/**
 * Removes any contest whose winning candidate(s) contain `Township`, `Borough`, or `Ward` so
 * column-header municipality tables never emit municipal labels as elected winners.
 */
export function filterPaCountySchoolTallies(
  tallies: readonly ContestTally[],
): readonly ContestTally[] {
  const accepted: ContestTally[] = [];
  for (const tally of tallies) {
    const seats = tally.magnitude !== null && tally.magnitude > 0 ? tally.magnitude : 1;
    const winners = [...tally.candidates]
      .filter((candidate) => candidate.votes > 0)
      .sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .slice(0, seats);
    if (winners.some((winner) => isPaMunicipalLabelWinner(winner.name))) {
      continue;
    }
    accepted.push(tally);
  }
  return sortTallies(accepted);
}

/** Parses pre-extracted lines from one Pennsylvania county summary PDF with PA winner guards. */
export function parsePaCountySummaryLines(
  lines: readonly string[],
  entry: Pick<PaCountyPdfEntry, 'county' | 'date'>,
): CountyCanvassParseResult {
  const year = entry.date.slice(0, 4);
  const parsed = parseCountyCanvassLines(lines, {
    sourceId: SOURCE_ID,
    jurisdictionText: entry.county,
    electionLabel: `${year} Municipal Election`,
    requireExplicitCertification: false,
    skipBallotQuestions: true,
  });
  const tallies = filterPaCountySchoolTallies(parsed.tallies);
  const acceptedNames = new Set(tallies.map((t) => `${t.contestName}|${t.partyText ?? ''}`));
  const contests = parsed.contests.filter((c) =>
    acceptedNames.has(`${c.tally.contestName}|${c.tally.partyText ?? ''}`),
  );
  const newlyWithheld = parsed.contests
    .filter((c) => !acceptedNames.has(`${c.tally.contestName}|${c.tally.partyText ?? ''}`))
    .map((c) => ({
      contestName: c.tally.contestName,
      districtText: c.tally.districtText,
      partyText: c.tally.partyText,
      flags: c.flags,
      printedTotalVotes: c.printedTotalVotes,
      computedTotalVotes: c.computedTotalVotes,
      delta: c.printedTotalVotes === null ? null : c.computedTotalVotes - c.printedTotalVotes,
      verification: 'withheld_suspicious_winner' as const,
      tally: c.tally,
    }));
  return {
    ...parsed,
    tallies,
    contests,
    withheld: [...parsed.withheld, ...newlyWithheld],
  };
}

/** Parses one verified Pennsylvania county summary PDF buffer with PA winner guards. */
export async function parsePaCountySummaryPdf(
  raw: Uint8Array,
  entry: Pick<PaCountyPdfEntry, 'county' | 'date'>,
): Promise<CountyCanvassParseResult> {
  const year = entry.date.slice(0, 4);
  const parsed = await parseCountyCanvassPdf(raw, {
    sourceId: SOURCE_ID,
    jurisdictionText: entry.county,
    electionLabel: `${year} Municipal Election`,
    requireExplicitCertification: false,
    skipBallotQuestions: true,
  });
  const tallies = filterPaCountySchoolTallies(parsed.tallies);
  const acceptedNames = new Set(tallies.map((t) => `${t.contestName}|${t.partyText ?? ''}`));
  const contests = parsed.contests.filter((c) =>
    acceptedNames.has(`${c.tally.contestName}|${c.tally.partyText ?? ''}`),
  );
  return {
    ...parsed,
    tallies,
    contests,
  };
}

export const paCountySchoolPdfResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'PA',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(ALL_DATES);
  },

  expectedExportUrls(date: string): readonly string[] {
    return paCountyPdfEntriesForDate(date).map((entry) => entry.url);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const entries = paCountyPdfEntriesForDate(date);
    if (entries.length === 0) return null;
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const entry of entries) {
      try {
        const stored = await downloadExport(ctx, paCountySchoolPdfResults, {
          date,
          url: entry.url,
          fileName: `${entry.countyFips}-${entry.slug}-${date}.pdf`,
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

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const parsed = await parseCountyCanvassPdf(raw, {
      sourceId: SOURCE_ID,
      requireExplicitCertification: false,
      skipBallotQuestions: true,
    });
    return filterPaCountySchoolTallies(parsed.tallies);
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const entry = paCountyPdfEntryFromStored(stored);
    if (entry === null) {
      throw new ResultsFormatError(
        SOURCE_ID,
        `unrecognized Pennsylvania county PDF: ${stored.url}`,
      );
    }
    const parsed = await parsePaCountySummaryPdf(raw, entry);
    return parsed.tallies;
  },

  certifiedStored(stored: StoredExport): Promise<boolean> {
    const entry = paCountyPdfEntryFromStored(stored);
    return Promise.resolve(entry !== null);
  },
};
