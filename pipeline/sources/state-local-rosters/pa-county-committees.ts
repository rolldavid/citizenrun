// Certified May 19, 2026 Pennsylvania General Primary county party committee rosters
// (Election Code §§ 807, 810; 25 P.S. §§ 2837, 2840) and official county party roster
// across 23 Pennsylvania counties not covered by other county committee readers:
//
// Clarity ENR detailxml.zip (5 counties):
//   Delaware (Dem), York (Dem & Rep), Fayette (Dem & Rep), Pike (Dem & Rep), Crawford (Dem & Rep)
// LiveVoterTurnout ENR summary XML (2 counties — computes winners strictly by votes and VoteFor,
//   never trusting the broken ContestantWinner="N" flag):
//   Lehigh (Dem & Rep), Franklin (Dem & Rep)
// ES&S Electionware official/certified summary PDFs (8 counties):
//   Lackawanna, Washington, Indiana, Northumberland, Mifflin, Venango (Dem), Juniata (Rep), Montour
// Dominion official/certified summary PDFs (2 counties):
//   Warren, Bedford (Dem)
// Two-column ES&S certified/final summary PDFs (2 counties):
//   Columbia, Bradford (Dem)
// ClearVote Statement of Votes Cast PDFs (2 counties):
//   Wayne (Dem), Perry (Dem)
// County HTML portals (2 counties):
//   Greene (CountySuite Final Results HTML), Clearfield (Democratic Committee precinct roster HTML)
//
// Strictly excludes PA State Committee contests (covered separately), strictly rejects unofficial
// election reports, emits only deterministic ballot-listed winners strictly exceeding boundary ties
// and write-in ceilings, streams all responses transiently, and drops any personal contact data.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { parseXml } from '../../lib/xml.ts';
import {
  CLARITY_HOST,
  cleanPartyHolder,
  fetchClarityArchiveText,
  isNoCandidateLabel,
  isWriteInLabel,
  parseClarityDetailXml,
  partyPersonId,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './clarity-party-shared.ts';
import type { CandidateTally } from './clarity-party-shared.ts';
import {
  PARTY_SEP,
  fetchPdfPages,
  finalizePartyRead,
  parseUsDate,
  pdfPagesToLines,
  streamDocumentBytes,
} from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryField, DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';
import { pdfItems } from './va.ts';

export const SOURCE_IDS = [
  'pa-delaware-democratic-committee',
  'pa-york-county-committee',
  'pa-fayette-county-committee',
  'pa-pike-county-committee',
  'pa-crawford-county-committee',
  'pa-lehigh-county-committee',
  'pa-franklin-county-committee',
  'pa-lackawanna-county-committee',
  'pa-washington-county-committee',
  'pa-indiana-county-committee',
  'pa-northumberland-county-committee',
  'pa-mifflin-county-committee',
  'pa-venango-democratic-committee',
  'pa-juniata-republican-committee',
  'pa-montour-county-committee',
  'pa-warren-county-committee',
  'pa-bedford-democratic-committee',
  'pa-columbia-county-committee',
  'pa-bradford-democratic-committee',
  'pa-wayne-democratic-committee',
  'pa-perry-democratic-committee',
  'pa-greene-county-committee',
  'pa-clearfield-democratic-committee',
] as const;

export type PaCountyCommitteeSourceId = (typeof SOURCE_IDS)[number];

type MajorParty = 'democratic' | 'republican';
type RoleTitle = 'Committeeman' | 'Committeewoman' | 'Committeeperson' | 'County Committee Member';

const MAX_PDF_BYTES = 12_000_000;
const MAX_TEXT_BYTES = 4_000_000;

const DELAWARE_CLARITY_SITE = 'https://results.enr.clarityelections.com/PA/Delaware/126192/';
const YORK_CLARITY_SITE = 'https://results.enr.clarityelections.com/PA/York/126283/';
const FAYETTE_CLARITY_SITE = 'https://results.enr.clarityelections.com/PA/Fayette/126353/';
const PIKE_CLARITY_SITE = 'https://results.enr.clarityelections.com/PA/Pike/126373/';
const CRAWFORD_CLARITY_SITE = 'https://results.enr.clarityelections.com/PA/Crawford/126362/';

const LEHIGH_XML_URL = 'https://www.livevoterturnout.com/ENR/lehighpaenr/12/summary_12.xml';
const FRANKLIN_XML_URL = 'https://www.livevoterturnout.com/ENR/franklinpaenr/14/summary_14.xml';

const LACKAWANNA_PDF_URL =
  'https://www.lackawannacounty.org/Document_center/Department/Elections/P26.SUM.Certified.pdf';
const WASHINGTON_PDF_URL =
  'https://cms.washingtoncopa.gov/uploads/2026_Primary_Election_Summary_Official_84fb840688.pdf';
const INDIANA_PDF_URL =
  'https://www.indianacountypa.gov/wp-content/uploads/May-19-2026-Summary-Report-Second-Signing.pdf';
const NORTHUMBERLAND_PDF_URL =
  'https://www.northumberlandcountypa.gov/htdocs/wp-content/uploads/documents/elections/2026_0519_official/overall.pdf';
const MIFFLIN_PDF_URL =
  'https://mifflincountypa.gov/getmedia/1c448b72-97ad-43ff-8e51-973cc96ef3bf/2026-Primary-Election-Official-Results';
const VENANGO_PDF_URL =
  'https://www.venangocountypa.gov/Documents/Government/Voters%20and%20Elections/Election%20Results%20Archive/2026%20General%20Primary%20Election%20Summary%20with%20Writeins%20OFFICIAL.pdf';
const JUNIATA_PDF_URL =
  'https://www.juniatacountypa.gov/DocumentCenter/View/418/2026-Primary-Summary-Report-PDF';
const MONTOUR_PDF_URL =
  'https://www.montourcounty.gov/getmedia/95249aa6-64cd-4f46-b216-4e94692e4604/19-May-2026-Official-Election-Summary.pdf';
const WARREN_PDF_URL =
  'https://warrencountypa.gov/DocumentCenter/View/3832/Official-Results-2026-General-Primary';
const BEDFORD_PDF_URL =
  'https://www.bedfordcountypa.org/Certified%20Summary%20Report%202026%20Primary%2006.08.2026.pdf';
const COLUMBIA_PDF_URL =
  'https://www.columbiapa.org/voter/2026/2026GeneralPrimaryCertifiedResults.pdf';
const BRADFORD_PDF_URL =
  'https://www.bradfordcountypa.gov/DocumentCenter/View/1559/2026-Primary----Final-Results';
const WAYNE_PDF_URL =
  'https://www.waynecountypa.gov/DocumentCenter/View/8327/Statement-of-Votes-Cast-by-Precincts-for-MAY_19_2026_GENERAL_PRIMARY-ZERO1';
const PERRY_PDF_URL =
  'https://perryco.org/wp-content/uploads/2026/06/Titled-05.19.2026-Preliminary-Certification-Results-for-the-General-Primary.pdf';
const GREENE_HTML_URL =
  'https://greenecountypa.gov/Elections/Default.aspx?PageLayout=SUMMARY&Election=30067';
const CLEARFIELD_HTML_URL = 'https://www.clearfieldcountydemocrats.org/precinctchairs';

const PRIMARY_FIELDS: readonly DirectoryField[] = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'asOf',
  'bodyPage',
];

const ROSTER_FIELDS: readonly DirectoryField[] = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'bodyPage',
];

function makeSource(input: {
  readonly key: PaCountyCommitteeSourceId;
  readonly name: string;
  readonly publisher: string;
  readonly url: string;
  readonly hosts: readonly string[];
  readonly form: DirectorySource['form'];
  readonly fields?: readonly DirectoryField[];
  readonly notes: string;
}): DirectorySource {
  return {
    key: input.key,
    state: 'PA',
    name: input.name,
    publisher: input.publisher,
    url: input.url,
    hosts: [...input.hosts],
    form: input.form,
    cadence: 'weekly',
    terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
    fields: [...(input.fields ?? PRIMARY_FIELDS)],
    notes: input.notes,
  };
}

export const PA_DELAWARE_DEMOCRATIC_COMMITTEE = makeSource({
  key: 'pa-delaware-democratic-committee',
  name: 'Delaware County Democratic County Committee Elected May 19, 2026',
  publisher: 'Delaware County Bureau of Elections',
  url: DELAWARE_CLARITY_SITE,
  hosts: [CLARITY_HOST],
  form: 'xml',
  notes:
    'Certified Delaware County May 19, 2026 General Primary Clarity ENR detailxml.zip (EID 126192). Emits deterministic ballot-listed Democratic County Committee winners strictly outvoting cutoff ties and unassigned write-ins; excludes State Committee contests and carries zero contact data.',
});

export const PA_YORK_COUNTY_COMMITTEE = makeSource({
  key: 'pa-york-county-committee',
  name: 'York County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'York County Office of Elections and Voter Registration',
  url: YORK_CLARITY_SITE,
  hosts: [CLARITY_HOST],
  form: 'xml',
  notes:
    'Certified York County May 19, 2026 General Primary Clarity ENR detailxml.zip (EID 126283). Emits deterministic ballot-listed Democratic and Republican Committeeperson winners strictly outvoting cutoff ties and write-in totals; excludes State Committee contests and carries zero contact data.',
});

export const PA_FAYETTE_COUNTY_COMMITTEE = makeSource({
  key: 'pa-fayette-county-committee',
  name: 'Fayette County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Fayette County Election Bureau',
  url: FAYETTE_CLARITY_SITE,
  hosts: [CLARITY_HOST],
  form: 'xml',
  notes:
    'Certified Fayette County May 19, 2026 Primary Election Clarity ENR detailxml.zip (EID 126353). Emits deterministic ballot-listed Democratic Committeeman/Committeewoman and Republican Committee Member winners strictly outvoting cutoff ties and write-ins; excludes State Committee contests.',
});

export const PA_PIKE_COUNTY_COMMITTEE = makeSource({
  key: 'pa-pike-county-committee',
  name: 'Pike County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Pike County Office of Elections and Voter Registration',
  url: PIKE_CLARITY_SITE,
  hosts: [CLARITY_HOST],
  form: 'xml',
  notes:
    'Certified Pike County May 19, 2026 General Primary Clarity ENR detailxml.zip (EID 126373). Emits deterministic ballot-listed Democratic and Republican Committeeperson winners (including Republican at-large members) strictly outvoting cutoff ties and Write-In (Total); excludes State Committee contests.',
});

export const PA_CRAWFORD_COUNTY_COMMITTEE = makeSource({
  key: 'pa-crawford-county-committee',
  name: 'Crawford County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Crawford County Voter Services',
  url: CRAWFORD_CLARITY_SITE,
  hosts: [CLARITY_HOST],
  form: 'xml',
  notes:
    'Certified Crawford County May 19, 2026 General Municipal Primary Clarity ENR detailxml.zip (EID 126362). Emits deterministic ballot-listed local Democratic and Republican committee winners strictly outvoting cutoff ties and write-in ceilings; excludes State Committee contests.',
});

export const PA_LEHIGH_COUNTY_COMMITTEE = makeSource({
  key: 'pa-lehigh-county-committee',
  name: 'Lehigh County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Lehigh County Voter Registration and Elections',
  url: LEHIGH_XML_URL,
  hosts: ['www.livevoterturnout.com'],
  form: 'xml',
  notes:
    'Official Lehigh County May 19, 2026 Primary LiveVoterTurnout summary XML (158 of 158 precincts reporting). Determines Democratic and Republican County Committee winners strictly by vote totals and VoteFor (holding ties open), ignoring the broken ContestantWinner="N" flag.',
});

export const PA_FRANKLIN_COUNTY_COMMITTEE = makeSource({
  key: 'pa-franklin-county-committee',
  name: 'Franklin County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Franklin County Voter Registration and Elections',
  url: FRANKLIN_XML_URL,
  hosts: ['www.livevoterturnout.com'],
  form: 'xml',
  notes:
    'Official Franklin County May 19, 2026 Primary LiveVoterTurnout summary XML (73 of 73 precincts reporting). Determines Democratic and Republican Committeeman, Committeewoman, and Committeeperson winners strictly by vote totals and VoteFor (holding ties open), ignoring ContestantWinner="N" and filtering write-ins by both flag and label.',
});

export const PA_LACKAWANNA_COUNTY_COMMITTEE = makeSource({
  key: 'pa-lackawanna-county-committee',
  name: 'Lackawanna County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Lackawanna County Department of Elections',
  url: LACKAWANNA_PDF_URL,
  hosts: ['www.lackawannacounty.org'],
  form: 'pdf',
  notes:
    'Certified Lackawanna County May 19, 2026 General Primary Summary Results Report PDF (CERTIFIED RESULTS, 163 of 163 precincts). Emits deterministic ballot-listed Democratic and Republican District Committeeman and Committeewoman winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_WASHINGTON_COUNTY_COMMITTEE = makeSource({
  key: 'pa-washington-county-committee',
  name: 'Washington County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Washington County Elections Office',
  url: WASHINGTON_PDF_URL,
  hosts: ['cms.washingtoncopa.gov'],
  form: 'pdf',
  notes:
    'Official Washington County May 19, 2026 General Primary Election Summary Results Report PDF (OFFICIAL RESULTS, 156 of 156 precincts). Emits deterministic ballot-listed Democratic and Republican Precinct Committeeman and Committeewoman winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_INDIANA_COUNTY_COMMITTEE = makeSource({
  key: 'pa-indiana-county-committee',
  name: 'Indiana County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Indiana County Bureau of Elections',
  url: INDIANA_PDF_URL,
  hosts: ['www.indianacountypa.gov'],
  form: 'pdf',
  notes:
    'Official Indiana County May 19, 2026 General Primary Election Summary Report Second Signing PDF (OFFICIAL RESULTS, 69 of 69 precincts). Emits deterministic ballot-listed Democratic and Republican County Committee winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_NORTHUMBERLAND_COUNTY_COMMITTEE = makeSource({
  key: 'pa-northumberland-county-committee',
  name: 'Northumberland County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Northumberland County Board of Elections',
  url: NORTHUMBERLAND_PDF_URL,
  hosts: ['www.northumberlandcountypa.gov'],
  form: 'pdf',
  notes:
    'Official Northumberland County May 19, 2026 General Primary Election Summary Results Report PDF (OFFICIAL REPORTS, 74 of 74 precincts). Emits deterministic ballot-listed Democratic and Republican County Committeeperson winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_MIFFLIN_COUNTY_COMMITTEE = makeSource({
  key: 'pa-mifflin-county-committee',
  name: 'Mifflin County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Mifflin County Elections and Voter Registration',
  url: MIFFLIN_PDF_URL,
  hosts: ['mifflincountypa.gov'],
  form: 'pdf',
  notes:
    'Official Mifflin County May 19, 2026 General Primary Election Summary Results Report PDF (OFFICIAL RESULTS). Emits deterministic ballot-listed Democratic and Republican Precinct Committee Representative winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_VENANGO_DEMOCRATIC_COMMITTEE = makeSource({
  key: 'pa-venango-democratic-committee',
  name: 'Venango County Democratic County Committee Elected May 19, 2026',
  publisher: 'Venango County Voter Registration and Elections',
  url: VENANGO_PDF_URL,
  hosts: ['www.venangocountypa.gov'],
  form: 'pdf',
  notes:
    'Official Venango County May 19, 2026 General Primary Election Summary Report PDF (OFFICIAL RESULTS). Emits deterministic ballot-listed Democratic Committeeman and Committeewoman winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_JUNIATA_REPUBLICAN_COMMITTEE = makeSource({
  key: 'pa-juniata-republican-committee',
  name: 'Juniata County Republican County Committee Elected May 19, 2026',
  publisher: 'Juniata County Voter Registration and Elections',
  url: JUNIATA_PDF_URL,
  hosts: ['www.juniatacountypa.gov'],
  form: 'pdf',
  notes:
    'Official Juniata County May 19, 2026 General Primary Summary Results Report PDF (OFFICIAL RESULTS). Emits deterministic ballot-listed Republican Committeeperson winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_MONTOUR_COUNTY_COMMITTEE = makeSource({
  key: 'pa-montour-county-committee',
  name: 'Montour County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Montour County Voter Registration and Elections',
  url: MONTOUR_PDF_URL,
  hosts: ['www.montourcounty.gov'],
  form: 'pdf',
  notes:
    'Official Montour County May 19, 2026 General Primary Summary Results Report PDF (OFFICIAL RESULTS, 15 of 15 precincts). Emits deterministic ballot-listed Democratic Committeeman/Committeewoman and Republican Committeeperson winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_WARREN_COUNTY_COMMITTEE = makeSource({
  key: 'pa-warren-county-committee',
  name: 'Warren County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Warren County Voter Registration and Elections',
  url: WARREN_PDF_URL,
  hosts: ['warrencountypa.gov'],
  form: 'pdf',
  notes:
    'Official Warren County May 19, 2026 Closed Primary Election Summary Report PDF (Official Results, June 8, 2026). Emits deterministic ballot-listed Democratic and Republican County Committee winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_BEDFORD_DEMOCRATIC_COMMITTEE = makeSource({
  key: 'pa-bedford-democratic-committee',
  name: 'Bedford County Democratic County Committee Elected May 19, 2026',
  publisher: 'Bedford County Elections Office',
  url: BEDFORD_PDF_URL,
  hosts: ['www.bedfordcountypa.org'],
  form: 'pdf',
  notes:
    'Official Certified Bedford County May 19, 2026 Closed Primary Election Summary Report PDF (Official Canvass). Emits deterministic ballot-listed Democratic County Committee winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_COLUMBIA_COUNTY_COMMITTEE = makeSource({
  key: 'pa-columbia-county-committee',
  name: 'Columbia County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Columbia County Voter Registration and Elections',
  url: COLUMBIA_PDF_URL,
  hosts: ['www.columbiapa.org'],
  form: 'pdf',
  notes:
    'Certified Columbia County May 19, 2026 General Primary Election Summary Report two-column PDF (42 of 42 precincts, June 4, 2026). Emits deterministic ballot-listed Democratic and Republican Committeeperson winners strictly outvoting cutoff ties and write-in ceilings.',
});

export const PA_BRADFORD_DEMOCRATIC_COMMITTEE = makeSource({
  key: 'pa-bradford-democratic-committee',
  name: 'Bradford County Democratic County Committee Elected May 19, 2026',
  publisher: 'Bradford County Elections and Voter Registration',
  url: BRADFORD_PDF_URL,
  hosts: ['www.bradfordcountypa.gov'],
  form: 'pdf',
  notes:
    'Final Bradford County May 19, 2026 General Primary Election Summary Report two-column PDF (FINAL RESULTS, 61 of 61 precincts, May 26, 2026). Emits deterministic ballot-listed Democratic Committee winners strictly outvoting cutoff ties and write-in ceilings.',
});

export const PA_WAYNE_DEMOCRATIC_COMMITTEE = makeSource({
  key: 'pa-wayne-democratic-committee',
  name: 'Wayne County Democratic County Committee Elected May 19, 2026',
  publisher: 'Wayne County Bureau of Elections',
  url: WAYNE_PDF_URL,
  hosts: ['www.waynecountypa.gov'],
  form: 'pdf',
  notes:
    'Official Wayne County May 19, 2026 General Primary Statement of Votes Cast PDF (35 of 35 precincts reporting). Emits deterministic ballot-listed Democratic County Committee Male and Female winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_PERRY_DEMOCRATIC_COMMITTEE = makeSource({
  key: 'pa-perry-democratic-committee',
  name: 'Perry County Democratic County Committee Elected May 19, 2026',
  publisher: 'Perry County Elections and Voter Registration',
  url: PERRY_PDF_URL,
  hosts: ['perryco.org'],
  form: 'pdf',
  notes:
    'Certified Perry County May 19, 2026 General Primary Statement of Votes Cast PDF (31 of 31 precincts, June 2, 2026). Emits deterministic ballot-listed Democratic County Committee winners strictly outvoting cutoff ties and write-in totals.',
});

export const PA_GREENE_COUNTY_COMMITTEE = makeSource({
  key: 'pa-greene-county-committee',
  name: 'Greene County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Greene County Elections and Voter Registration',
  url: GREENE_HTML_URL,
  hosts: ['greenecountypa.gov'],
  form: 'html',
  notes:
    'Official Greene County May 19, 2026 Primary Election Final Results HTML portal (42 of 42 precincts reporting). Emits deterministic ballot-listed Democratic and Republican County Committee winners strictly exceeding cutoff ties.',
});

export const PA_CLEARFIELD_DEMOCRATIC_COMMITTEE = makeSource({
  key: 'pa-clearfield-democratic-committee',
  name: 'Clearfield County Democratic Committee Precinct Committee Members',
  publisher: 'Clearfield County Democratic Committee',
  url: CLEARFIELD_HTML_URL,
  hosts: ['www.clearfieldcountydemocrats.org'],
  form: 'html',
  fields: ROSTER_FIELDS,
  notes:
    'Official Clearfield County Democratic Committee public roster of sitting Precinct Committee Members paired with their precincts. Drops any contact information at parse time.',
});

export const PA_COUNTY_COMMITTEES_SOURCES: readonly DirectorySource[] = [
  PA_DELAWARE_DEMOCRATIC_COMMITTEE,
  PA_YORK_COUNTY_COMMITTEE,
  PA_FAYETTE_COUNTY_COMMITTEE,
  PA_PIKE_COUNTY_COMMITTEE,
  PA_CRAWFORD_COUNTY_COMMITTEE,
  PA_LEHIGH_COUNTY_COMMITTEE,
  PA_FRANKLIN_COUNTY_COMMITTEE,
  PA_LACKAWANNA_COUNTY_COMMITTEE,
  PA_WASHINGTON_COUNTY_COMMITTEE,
  PA_INDIANA_COUNTY_COMMITTEE,
  PA_NORTHUMBERLAND_COUNTY_COMMITTEE,
  PA_MIFFLIN_COUNTY_COMMITTEE,
  PA_VENANGO_DEMOCRATIC_COMMITTEE,
  PA_JUNIATA_REPUBLICAN_COMMITTEE,
  PA_MONTOUR_COUNTY_COMMITTEE,
  PA_WARREN_COUNTY_COMMITTEE,
  PA_BEDFORD_DEMOCRATIC_COMMITTEE,
  PA_COLUMBIA_COUNTY_COMMITTEE,
  PA_BRADFORD_DEMOCRATIC_COMMITTEE,
  PA_WAYNE_DEMOCRATIC_COMMITTEE,
  PA_PERRY_DEMOCRATIC_COMMITTEE,
  PA_GREENE_COUNTY_COMMITTEE,
  PA_CLEARFIELD_DEMOCRATIC_COMMITTEE,
] as const;

export function paCountyCommitteesPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-06-01' && day < '2030-06-01';
}

type WinnerEntry = {
  readonly party: MajorParty;
  readonly officeTitle: RoleTitle;
  readonly seat: string;
  readonly rawTitle: string;
  readonly winner: CandidateTally;
};

function parseIntCount(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

function isStateCommitteeTitle(title: string): boolean {
  return /\bstate\s+(?:democratic\s+|republican\s+)?comm/iu.test(title);
}

function emitCountyCommitteeRows(input: {
  readonly key: PaCountyCommitteeSourceId;
  readonly county: string;
  readonly publisher: string;
  readonly sourceUrl: string;
  readonly bodyPage: string;
  readonly asOf: string | null;
  readonly day: string;
  readonly winners: readonly WinnerEntry[];
  readonly vacant: number;
}): DirectoryRead {
  // Drop any person appearing in multiple precinct seats within the same county party so
  // ambiguous multi-precinct name collisions never attach to the wrong precinct; county-wide
  // At Large seats sit in their own scope and do not conflict with precinct seats.
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of input.winners) {
    const scope = item.seat === 'At Large' ? 'at-large' : 'precinct';
    const pid = `${item.party}|${scope}|${partyPersonId(item.winner.holder)}`;
    if (seen.has(pid)) duplicates.add(pid);
    seen.add(pid);
  }

  const rows: DirectoryRow[] = [];
  for (const item of input.winners) {
    const scope = item.seat === 'At Large' ? 'at-large' : 'precinct';
    const pid = `${item.party}|${scope}|${partyPersonId(item.winner.holder)}`;
    if (duplicates.has(pid)) continue;
    const partyLabel = item.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: input.key,
      unit: {
        state: 'PA',
        kind: null,
        name: `${input.county} County ${partyLabel} Party`,
        county: `${input.county} County`,
      },
      officeTitle: item.officeTitle,
      bodyName: `${input.county} County ${partyLabel} Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: item.party,
      selection: 'elected',
      bodyPage: input.bodyPage,
      sourceUrl: input.sourceUrl,
      quote: [input.publisher, item.rawTitle, item.winner.holder.full].join(PARTY_SEP),
      readOn: input.day,
      asOf: input.asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }

  const sorted = [...rows].sort((a, b) => {
    const ka = `${a.party ?? ''}|${a.seat ?? ''}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`;
    const kb = `${b.party ?? ''}|${b.seat ?? ''}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  return finalizePartyRead(input.key, input.sourceUrl, sorted, input.vacant);
}

// ============================================================================
// 1. Clarity ENR Counties (Delaware, York, Fayette, Pike, Crawford)
// ============================================================================

type ClarityCountySpec = {
  readonly key: PaCountyCommitteeSourceId;
  readonly county: string;
  readonly publisher: string;
  readonly siteUrl: string;
  readonly parseTitle: (title: string) => {
    readonly party: MajorParty;
    readonly officeTitle: RoleTitle;
    readonly seat: string;
  } | null;
  readonly stripChoiceName?: (name: string) => string;
  readonly stopAtWriteInTotal?: boolean;
};

const CLARITY_SPECS: Readonly<Record<string, ClarityCountySpec>> = {
  'pa-delaware-democratic-committee': {
    key: 'pa-delaware-democratic-committee',
    county: 'Delaware',
    publisher: 'Delaware County Bureau of Elections',
    siteUrl: DELAWARE_CLARITY_SITE,
    parseTitle: (title) => {
      if (isStateCommitteeTitle(title)) return null;
      const m = /^Committee\s+Member,\s*(.+)$/iu.exec(title);
      if (!m?.[1]) return null;
      const seat = titleCasePlace(m[1]);
      return seat ? { party: 'democratic', officeTitle: 'County Committee Member', seat } : null;
    },
    stripChoiceName: (name) => words(name.replace(/^\(\d+\)\s+/u, '')),
  },
  'pa-york-county-committee': {
    key: 'pa-york-county-committee',
    county: 'York',
    publisher: 'York County Office of Elections and Voter Registration',
    siteUrl: YORK_CLARITY_SITE,
    parseTitle: (title) => {
      if (isStateCommitteeTitle(title)) return null;
      const m =
        /^(.+?)\s+(Democratic|Republican)\s+Committee(person|man|woman)(?:\s+4\s+Year\s+Term)?$/iu.exec(
          title,
        );
      if (!m?.[1] || !m[2] || !m[3]) return null;
      const party: MajorParty = m[2].toLowerCase() === 'democratic' ? 'democratic' : 'republican';
      const role = m[3].toLowerCase();
      const officeTitle: RoleTitle =
        role === 'man' ? 'Committeeman' : role === 'woman' ? 'Committeewoman' : 'Committeeperson';
      const seat = titleCasePlace(m[1]);
      return seat ? { party, officeTitle, seat } : null;
    },
  },
  'pa-fayette-county-committee': {
    key: 'pa-fayette-county-committee',
    county: 'Fayette',
    publisher: 'Fayette County Election Bureau',
    siteUrl: FAYETTE_CLARITY_SITE,
    parseTitle: (title) => {
      if (isStateCommitteeTitle(title)) return null;
      const m =
        /^(.+?)\s+(Democratic|Republican)\s+(Committeeman|Committeewoman|Committeeperson|Committee\s+Member)$/iu.exec(
          title,
        );
      if (!m?.[1] || !m[2] || !m[3]) return null;
      const party: MajorParty = m[2].toLowerCase() === 'democratic' ? 'democratic' : 'republican';
      const roleRaw = m[3].toLowerCase();
      const officeTitle: RoleTitle =
        roleRaw === 'committeeman'
          ? 'Committeeman'
          : roleRaw === 'committeewoman'
            ? 'Committeewoman'
            : roleRaw === 'committeeperson'
              ? 'Committeeperson'
              : 'County Committee Member';
      const seat = titleCasePlace(m[1]);
      return seat ? { party, officeTitle, seat } : null;
    },
  },
  'pa-pike-county-committee': {
    key: 'pa-pike-county-committee',
    county: 'Pike',
    publisher: 'Pike County Office of Elections and Voter Registration',
    siteUrl: PIKE_CLARITY_SITE,
    parseTitle: (title) => {
      if (isStateCommitteeTitle(title)) return null;
      const atLarge = /^([DR])\s*-\s*COUNTY\s+COMMITTEEPERSON\s+AT\s+LARGE$/iu.exec(title);
      if (atLarge?.[1]) {
        const party: MajorParty = atLarge[1].toUpperCase() === 'D' ? 'democratic' : 'republican';
        return { party, officeTitle: 'Committeeperson', seat: 'At Large' };
      }
      const m = /^([DR])\s*-\s*(.+?)\s+COMMITTEEPERSON$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party: MajorParty = m[1].toUpperCase() === 'D' ? 'democratic' : 'republican';
      const seat = titleCasePlace(m[2]);
      return seat ? { party, officeTitle: 'Committeeperson', seat } : null;
    },
    stripChoiceName: (name) => words(name.replace(/\s*-\s*(?:Male|Female|Non-Binary)$/iu, '')),
    stopAtWriteInTotal: true,
  },
  'pa-crawford-county-committee': {
    key: 'pa-crawford-county-committee',
    county: 'Crawford',
    publisher: 'Crawford County Voter Services',
    siteUrl: CRAWFORD_CLARITY_SITE,
    parseTitle: (title) => {
      if (isStateCommitteeTitle(title)) return null;
      const m =
        /^LOCAL\s+(DEMOCRATIC|REPUBLICAN)\s+(COMMITTEEMAN|COMMITTEEWOMAN|COMMITTEEPERSON|COMMITTEEPEOPLE)\s+for\s+(.+?)\s*\((?:DEM|REP)\)$/iu.exec(
          title,
        );
      if (!m?.[1] || !m[2] || !m[3]) return null;
      const party: MajorParty = m[1].toUpperCase() === 'DEMOCRATIC' ? 'democratic' : 'republican';
      const roleRaw = m[2].toUpperCase();
      const officeTitle: RoleTitle =
        roleRaw === 'COMMITTEEMAN'
          ? 'Committeeman'
          : roleRaw === 'COMMITTEEWOMAN'
            ? 'Committeewoman'
            : 'Committeeperson';
      const seat = titleCasePlace(m[3]);
      return seat ? { party, officeTitle, seat } : null;
    },
  },
};

export function parsePaClarityCountyCommitteeXml(
  key:
    | 'pa-delaware-democratic-committee'
    | 'pa-york-county-committee'
    | 'pa-fayette-county-committee'
    | 'pa-pike-county-committee'
    | 'pa-crawford-county-committee',
  xmlText: string,
  archiveUrl: string,
  day: string,
): DirectoryRead {
  const spec = CLARITY_SPECS[key];
  const invalid = { kind: 'format', directory: key, url: archiveUrl } as const;
  if (!spec || !paCountyCommitteesPeriod(day)) return invalid;

  const doc = parseClarityDetailXml(xmlText);
  if (!doc || !/2026/u.test(doc.electionName) || /unofficial/iu.test(doc.electionName)) {
    return invalid;
  }
  const asOf = doc.asOf ?? '2026-05-19';
  const winners: WinnerEntry[] = [];
  let vacant = 0;

  for (const contest of doc.contests) {
    const meta = spec.parseTitle(contest.text);
    if (!meta) continue;
    if (
      contest.precinctsParticipating !== null &&
      contest.precinctsReporting !== null &&
      contest.precinctsParticipating > 0 &&
      contest.precinctsReporting < contest.precinctsParticipating
    ) {
      continue;
    }

    const expectedPartyCode = meta.party === 'democratic' ? 'DEM' : 'REP';
    const tallies: CandidateTally[] = [];
    let writeInTotal = 0;
    let nonBallotSum = 0;
    let sawWriteInTotal = false;

    for (const ch of contest.choices) {
      const label = words(ch.text);
      if (isWriteInLabel(label)) {
        writeInTotal = Math.max(writeInTotal, ch.totalVotes);
        if (spec.stopAtWriteInTotal) sawWriteInTotal = true;
        continue;
      }
      if (spec.stopAtWriteInTotal && sawWriteInTotal) {
        // In Pike County XML, named write-ins appear after Write-In (Total) with the party tag;
        // Write-In (Total) already covers their upper bound.
        continue;
      }
      if (ch.party !== expectedPartyCode) {
        // In York, Fayette, and Crawford Clarity XML, write-ins omit the party attribute.
        nonBallotSum += ch.totalVotes;
        continue;
      }
      if (isNoCandidateLabel(label)) continue;
      const cleaned = spec.stripChoiceName ? spec.stripChoiceName(label) : label;
      const holder = cleanPartyHolder(cleaned);
      if (holder) {
        tallies.push({ holder, votes: ch.totalVotes, rawName: label });
      }
    }

    const writeInCeiling = Math.max(writeInTotal, nonBallotSum);
    const picked = pickDeterministicWinners(tallies, contest.voteFor, writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({
        party: meta.party,
        officeTitle: meta.officeTitle,
        seat: meta.seat,
        rawTitle: contest.text,
        winner: w,
      });
    }
  }

  return emitCountyCommitteeRows({
    key: spec.key,
    county: spec.county,
    publisher: spec.publisher,
    sourceUrl: archiveUrl,
    bodyPage: spec.siteUrl,
    asOf,
    day,
    winners,
    vacant,
  });
}

async function readPaClarityCountyCommittee(
  ctx: RunContext,
  key:
    | 'pa-delaware-democratic-committee'
    | 'pa-york-county-committee'
    | 'pa-fayette-county-committee'
    | 'pa-pike-county-committee'
    | 'pa-crawford-county-committee',
): Promise<DirectoryRead> {
  const spec = CLARITY_SPECS[key];
  if (!spec) return { kind: 'format', directory: key, url: '' };
  const archive = await fetchClarityArchiveText(ctx, {
    key,
    state: 'PA',
    siteUrl: spec.siteUrl,
    reportFile: 'detailxml.zip',
    innerSuffix: '.xml',
  });
  if (!archive.ok) return archive.read;
  return parsePaClarityCountyCommitteeXml(key, archive.text, archive.archiveUrl, ctx.today);
}

// ============================================================================
// 2. LiveVoterTurnout ENR XML Counties (Lehigh, Franklin)
//    CRITICAL: ContestantWinner is always "N" in both files — compute winners
//    strictly from TotalVotes + VoteFor with tie-safe pickDeterministicWinners.
// ============================================================================

function asRecordList(value: unknown): readonly Record<string, unknown>[] {
  if (value === undefined || value === null) return [];
  const arr = Array.isArray(value) ? value : [value];
  return arr.filter(
    (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
  );
}

function xmlStr(row: Record<string, unknown>, field: string): string {
  const v = row[field];
  if (typeof v === 'string') return words(v);
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

function xmlNum(row: Record<string, unknown>, field: string): number {
  const s = xmlStr(row, field).replaceAll(',', '');
  if (!/^\d+$/u.test(s)) return 0;
  return Number(s);
}

function parseLiveVoterTurnoutCommitteeXml(input: {
  readonly key: 'pa-lehigh-county-committee' | 'pa-franklin-county-committee';
  readonly county: 'Lehigh' | 'Franklin';
  readonly publisher: string;
  readonly url: string;
  readonly xmlText: string;
  readonly day: string;
  readonly parseRace: (raceName: string) => {
    readonly party: MajorParty;
    readonly officeTitle: RoleTitle;
    readonly seat: string;
  } | null;
}): DirectoryRead {
  const invalid = { kind: 'format', directory: input.key, url: input.url } as const;
  if (!paCountyCommitteesPeriod(input.day)) return invalid;
  if (/unofficial/iu.test(input.xmlText.slice(0, 600))) return invalid;

  let parsed: unknown;
  try {
    parsed = parseXml(input.xmlText);
  } catch {
    return invalid;
  }
  if (!parsed || typeof parsed !== 'object') return invalid;
  const ds = (parsed as Record<string, unknown>)['NewDataSet'];
  if (!ds || typeof ds !== 'object') return invalid;
  const root = ds as Record<string, unknown>;
  const genRaw =
    typeof root['GeneratedDate'] === 'string' ? root['GeneratedDate'].slice(0, 10) : '';
  const asOf = validIsoDay(genRaw) ? genRaw : '2026-05-19';
  if (!asOf.startsWith('2026-')) return invalid;

  const tableRows = asRecordList(root['Table']);
  if (!tableRows.length) return invalid;

  type RaceGroup = {
    readonly raceName: string;
    readonly party: MajorParty;
    readonly officeTitle: RoleTitle;
    readonly seat: string;
    readonly voteFor: number;
    readonly complete: boolean;
    readonly tallies: CandidateTally[];
    writeInCeiling: number;
  };
  const races = new Map<string, RaceGroup>();

  for (const row of tableRows) {
    const raceName = xmlStr(row, 'RaceName');
    if (!raceName || isStateCommitteeTitle(raceName)) continue;
    if (xmlStr(row, 'ContestWithdrawn').toUpperCase() === 'Y') continue;
    const meta = input.parseRace(raceName);
    if (!meta) continue;

    const raceId = xmlStr(row, 'RaceID') || raceName;
    const numPrec = xmlNum(row, 'NumberOfPrec');
    const precRep = xmlNum(row, 'PrecReported');
    const voteFor = xmlNum(row, 'VoteFor') || xmlNum(row, 'NumPositions') || 1;
    let group = races.get(raceId);
    if (!group) {
      group = {
        raceName,
        party: meta.party,
        officeTitle: meta.officeTitle,
        seat: meta.seat,
        voteFor,
        complete: numPrec <= 0 || precRep >= numPrec,
        tallies: [],
        writeInCeiling: 0,
      };
      races.set(raceId, group);
    }

    if (xmlStr(row, 'ContestantWithdrawn').toUpperCase() === 'Y') continue;
    const nameRaw = xmlStr(row, 'ContestantName');
    const votes = xmlNum(row, 'TotalVotes');
    const isWiFlag = xmlStr(row, 'ContestantWriteIn').toUpperCase() === 'Y';
    // Franklin marks its "Write-in" row with ContestantWriteIn="N", so check both flag and label.
    if (isWiFlag || isWriteInLabel(nameRaw)) {
      group.writeInCeiling += votes;
      continue;
    }
    if (isNoCandidateLabel(nameRaw)) continue;
    const holder = cleanPartyHolder(nameRaw);
    if (holder) {
      group.tallies.push({ holder, votes, rawName: nameRaw });
    }
  }

  const winners: WinnerEntry[] = [];
  let vacant = 0;
  for (const group of races.values()) {
    if (!group.complete) continue;
    // Deliberately ignore ContestantWinner (always "N" in Lehigh and Franklin XML);
    // compute winners strictly by TotalVotes, VoteFor, writeInCeiling, and boundary ties.
    const picked = pickDeterministicWinners(group.tallies, group.voteFor, group.writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({
        party: group.party,
        officeTitle: group.officeTitle,
        seat: group.seat,
        rawTitle: group.raceName,
        winner: w,
      });
    }
  }

  return emitCountyCommitteeRows({
    key: input.key,
    county: input.county,
    publisher: input.publisher,
    sourceUrl: input.url,
    bodyPage: input.url,
    asOf,
    day: input.day,
    winners,
    vacant,
  });
}

export function parsePaLehighXml(xmlText: string, day: string): DirectoryRead {
  return parseLiveVoterTurnoutCommitteeXml({
    key: 'pa-lehigh-county-committee',
    county: 'Lehigh',
    publisher: 'Lehigh County Voter Registration and Elections',
    url: LEHIGH_XML_URL,
    xmlText,
    day,
    parseRace: (raceName) => {
      const m = /^(DEM|REP)\s+Member\s+of\s+the\s+County\s+Committee\s+(.+)$/iu.exec(raceName);
      if (!m?.[1] || !m[2]) return null;
      const party: MajorParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      const seat = titleCasePlace(m[2]);
      return seat ? { party, officeTitle: 'County Committee Member', seat } : null;
    },
  });
}

export function parsePaFranklinXml(xmlText: string, day: string): DirectoryRead {
  return parseLiveVoterTurnoutCommitteeXml({
    key: 'pa-franklin-county-committee',
    county: 'Franklin',
    publisher: 'Franklin County Voter Registration and Elections',
    url: FRANKLIN_XML_URL,
    xmlText,
    day,
    parseRace: (raceName) => {
      const m = /^(DEM|REP)\s+(COMMITTEEMAN|COMMITTEEWOMAN|COMMITTEEPERSON)\s+(.+)$/iu.exec(
        raceName,
      );
      if (!m?.[1] || !m[2] || !m[3]) return null;
      const party: MajorParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      const roleRaw = m[2].toUpperCase();
      const officeTitle: RoleTitle =
        roleRaw === 'COMMITTEEMAN'
          ? 'Committeeman'
          : roleRaw === 'COMMITTEEWOMAN'
            ? 'Committeewoman'
            : 'Committeeperson';
      const seat = titleCasePlace(m[3]);
      return seat ? { party, officeTitle, seat } : null;
    },
  });
}

// ============================================================================
// 3. ES&S Electionware Official/Certified Summary PDFs (8 counties)
//    Lackawanna, Washington, Indiana, Northumberland, Mifflin, Venango,
//    Juniata, Montour
// ============================================================================

const ESS_CHROME =
  /^(?:Summary Results Report|Election Summary\s*-|LACKAWANNA SUMMARY|OFFICIAL RESULTS|OFFICIAL REPORTS|CERTIFIED RESULTS|UNOFFICIAL|STATISTICS|Statistics|TOTAL\b|VOTE %|Election\b|Day\b|Mail\b|Provisional\b|Absentee\b|Counting\b|Early\b|Voting\b|Board\b|Undated\b|Ballots\b|Registered Voters|Ballots Cast|Voter Turnout|Precincts\b|Overvotes\b|Undervotes\b|Contest Totals|Total Votes Cast|Page \d+ of \d+|Report generated)/iu;

type EssParsedContest = {
  readonly title: string;
  readonly voteFor: number;
  readonly candidates: readonly { readonly name: string; readonly totalVotes: number }[];
  readonly writeInCeiling: number;
};

function parsePaEssLines(lines: readonly string[]): {
  readonly official: boolean;
  readonly asOf: string | null;
  readonly contests: readonly EssParsedContest[];
} {
  const headText = lines.slice(0, 60).join(' ');
  const official =
    /\b(?:OFFICIAL RESULTS|CERTIFIED RESULTS|OFFICIAL REPORTS)\b/u.test(headText) &&
    !/\bUNOFFICIAL\b/iu.test(headText);

  let asOf: string | null = null;
  for (const l of lines) {
    if (/(?:Election Summary|LACKAWANNA SUMMARY|Election Summary Report)/iu.test(l)) {
      const parsed = parseUsDate(l);
      if (parsed) {
        asOf = parsed;
        break;
      }
    }
  }

  const contests: EssParsedContest[] = [];
  let i = 0;
  while (i < lines.length) {
    const vf = /^Vote For\s+(\d+)$/iu.exec(lines[i] ?? '');
    if (!vf?.[1] || i === 0) {
      i++;
      continue;
    }
    const title = words(lines[i - 1] ?? '');
    const voteFor = Number(vf[1]);
    if (!title || ESS_CHROME.test(title) || voteFor <= 0) {
      i++;
      continue;
    }

    const candidates: { readonly name: string; readonly totalVotes: number }[] = [];
    let writeInTotals = 0;
    let writeInSubSum = 0;
    let j = i + 1;

    while (j < lines.length) {
      const next = lines[j] ?? '';
      if (j + 1 < lines.length && /^Vote For\s+\d+$/iu.test(lines[j + 1] ?? '')) {
        break;
      }
      if (/^Vote For\s+\d+$/iu.test(next)) break;
      if (ESS_CHROME.test(next) || /^(?:202\d\b|May 19, 2026)/iu.test(next)) {
        j++;
        continue;
      }

      // Supports both standard ES&S columns (`Name TOTAL ED MI PR`) and percentage columns
      // (`Name TOTAL PCT% ED MI PR [UD]`, as in Lackawanna and Venango).
      const rowMatch = /^(.+?)\s+(\d[\d,]*)(?:\s+\d+(?:\.\d+)?%)?(?:\s+\d[\d,]*){1,5}$/u.exec(next);
      if (rowMatch?.[1] && rowMatch[2]) {
        const label = words(rowMatch[1]);
        const totalVotes = parseIntCount(rowMatch[2]);
        if (/^Write-In Totals$/iu.test(label)) {
          writeInTotals = Math.max(writeInTotals, totalVotes);
        } else if (/^Write-In\s*:/iu.test(label) || /^Not Assigned$/iu.test(label)) {
          writeInSubSum += totalVotes;
        } else if (
          !/^Total Votes/iu.test(label) &&
          !/^(?:Over|Under)votes/iu.test(label) &&
          !isNoCandidateLabel(label)
        ) {
          candidates.push({ name: label, totalVotes });
        }
      }
      j++;
    }

    contests.push({
      title,
      voteFor,
      candidates,
      writeInCeiling: Math.max(writeInTotals, writeInSubSum),
    });
    i = j;
  }

  return { official, asOf, contests };
}

function runEssCountyParser(input: {
  readonly key: PaCountyCommitteeSourceId;
  readonly county: string;
  readonly publisher: string;
  readonly url: string;
  readonly lines: readonly string[];
  readonly day: string;
  readonly countyHeaderRe: RegExp;
  readonly parseTitle: (title: string) => {
    readonly party: MajorParty;
    readonly officeTitle: RoleTitle;
    readonly seat: string;
  } | null;
}): DirectoryRead {
  const invalid = { kind: 'format', directory: input.key, url: input.url } as const;
  if (!paCountyCommitteesPeriod(input.day)) return invalid;
  const head = input.lines.slice(0, 40).join(' ');
  if (!/May 19,\s*2026/iu.test(head) || !input.countyHeaderRe.test(head)) return invalid;

  const parsed = parsePaEssLines(input.lines);
  if (!parsed.official) return invalid;
  const asOf = parsed.asOf ?? '2026-05-19';

  const winners: WinnerEntry[] = [];
  let vacant = 0;

  for (const contest of parsed.contests) {
    if (isStateCommitteeTitle(contest.title)) continue;
    const meta = input.parseTitle(contest.title);
    if (!meta) continue;

    const tallies: CandidateTally[] = [];
    for (const ch of contest.candidates) {
      const holder = cleanPartyHolder(ch.name);
      if (holder) tallies.push({ holder, votes: ch.totalVotes, rawName: ch.name });
    }
    const picked = pickDeterministicWinners(tallies, contest.voteFor, contest.writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({
        party: meta.party,
        officeTitle: meta.officeTitle,
        seat: meta.seat,
        rawTitle: contest.title,
        winner: w,
      });
    }
  }

  return emitCountyCommitteeRows({
    key: input.key,
    county: input.county,
    publisher: input.publisher,
    sourceUrl: input.url,
    bodyPage: input.url,
    asOf,
    day: input.day,
    winners,
    vacant,
  });
}

export function parsePaLackawannaLines(lines: readonly string[], day: string): DirectoryRead {
  return runEssCountyParser({
    key: 'pa-lackawanna-county-committee',
    county: 'Lackawanna',
    publisher: 'Lackawanna County Department of Elections',
    url: LACKAWANNA_PDF_URL,
    lines,
    day,
    countyHeaderRe: /Lackawanna County/iu,
    parseTitle: (title) => {
      const m =
        /^(DEM|REP)\s+DISTRICT\s+(COMMITTEEMAN|COMMITTEEWOMAN|COMMITTEEPERSON)\s+(.+)$/iu.exec(
          title,
        );
      if (!m?.[1] || !m[2] || !m[3]) return null;
      const party: MajorParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      const roleRaw = m[2].toUpperCase();
      const officeTitle: RoleTitle =
        roleRaw === 'COMMITTEEMAN'
          ? 'Committeeman'
          : roleRaw === 'COMMITTEEWOMAN'
            ? 'Committeewoman'
            : 'Committeeperson';
      const seat = titleCasePlace(m[3]);
      return seat ? { party, officeTitle, seat } : null;
    },
  });
}

export function parsePaWashingtonLines(lines: readonly string[], day: string): DirectoryRead {
  return runEssCountyParser({
    key: 'pa-washington-county-committee',
    county: 'Washington',
    publisher: 'Washington County Elections Office',
    url: WASHINGTON_PDF_URL,
    lines,
    day,
    countyHeaderRe: /\bWashington\b/iu,
    parseTitle: (title) => {
      const m = /^(Dem|Rep)\s+PRECINCT\s+COMMITTEE\s+(MAN|WOMAN|PERSON)\s+(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2] || !m[3]) return null;
      const party: MajorParty = m[1].toLowerCase() === 'dem' ? 'democratic' : 'republican';
      const roleRaw = m[2].toUpperCase();
      const officeTitle: RoleTitle =
        roleRaw === 'MAN'
          ? 'Committeeman'
          : roleRaw === 'WOMAN'
            ? 'Committeewoman'
            : 'Committeeperson';
      const seat = titleCasePlace(m[3]);
      return seat ? { party, officeTitle, seat } : null;
    },
  });
}

export function parsePaIndianaLines(lines: readonly string[], day: string): DirectoryRead {
  return runEssCountyParser({
    key: 'pa-indiana-county-committee',
    county: 'Indiana',
    publisher: 'Indiana County Bureau of Elections',
    url: INDIANA_PDF_URL,
    lines,
    day,
    countyHeaderRe: /Indiana County/iu,
    parseTitle: (title) => {
      const m = /^(DEM|REP)\s+(?:DEM|REP)\s+COUNTY\s+COMM\s+(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party: MajorParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      const seat = titleCasePlace(m[2]);
      return seat ? { party, officeTitle: 'County Committee Member', seat } : null;
    },
  });
}

export function parsePaNorthumberlandLines(lines: readonly string[], day: string): DirectoryRead {
  return runEssCountyParser({
    key: 'pa-northumberland-county-committee',
    county: 'Northumberland',
    publisher: 'Northumberland County Board of Elections',
    url: NORTHUMBERLAND_PDF_URL,
    lines,
    day,
    countyHeaderRe: /\bNorthumberland\b/iu,
    parseTitle: (title) => {
      const gendered = /^(DEM|REP)\s+Committeeperson\s*-\s*(Male|Female)\s+(.+)$/iu.exec(title);
      if (gendered?.[1] && gendered[2] && gendered[3]) {
        const party: MajorParty = gendered[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
        const officeTitle: RoleTitle =
          gendered[2].toLowerCase() === 'male' ? 'Committeeman' : 'Committeewoman';
        const seat = titleCasePlace(gendered[3]);
        return seat ? { party, officeTitle, seat } : null;
      }
      const neutral = /^(DEM|REP)\s+(?:County\s+)?Committeeperson\s+(.+)$/iu.exec(title);
      if (neutral?.[1] && neutral[2]) {
        const party: MajorParty = neutral[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
        const seat = titleCasePlace(neutral[2]);
        return seat ? { party, officeTitle: 'Committeeperson', seat } : null;
      }
      return null;
    },
  });
}

export function parsePaMifflinLines(lines: readonly string[], day: string): DirectoryRead {
  return runEssCountyParser({
    key: 'pa-mifflin-county-committee',
    county: 'Mifflin',
    publisher: 'Mifflin County Elections and Voter Registration',
    url: MIFFLIN_PDF_URL,
    lines,
    day,
    countyHeaderRe: /MIFFLIN COUNTY/iu,
    parseTitle: (title) => {
      const m =
        /^(DEM|REP)\s+REPRESENTATIVE\s+OF\s+THE\s+(?:DEMOCRATIC|REPUBLICAN)\s+PRECINCT\s+COMMITTEE\s+(.+)$/iu.exec(
          title,
        );
      if (!m?.[1] || !m[2]) return null;
      const party: MajorParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      const seat = titleCasePlace(m[2]);
      return seat ? { party, officeTitle: 'County Committee Member', seat } : null;
    },
  });
}

export function parsePaVenangoLines(lines: readonly string[], day: string): DirectoryRead {
  return runEssCountyParser({
    key: 'pa-venango-democratic-committee',
    county: 'Venango',
    publisher: 'Venango County Voter Registration and Elections',
    url: VENANGO_PDF_URL,
    lines,
    day,
    countyHeaderRe: /Venango County/iu,
    parseTitle: (title) => {
      const m = /^DEM\s+Committee\s+(Man|Woman|Person)\s+(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const roleRaw = m[1].toLowerCase();
      const officeTitle: RoleTitle =
        roleRaw === 'man'
          ? 'Committeeman'
          : roleRaw === 'woman'
            ? 'Committeewoman'
            : 'Committeeperson';
      const seat = titleCasePlace(m[2]);
      return seat ? { party: 'democratic', officeTitle, seat } : null;
    },
  });
}

export function parsePaJuniataLines(lines: readonly string[], day: string): DirectoryRead {
  return runEssCountyParser({
    key: 'pa-juniata-republican-committee',
    county: 'Juniata',
    publisher: 'Juniata County Voter Registration and Elections',
    url: JUNIATA_PDF_URL,
    lines,
    day,
    countyHeaderRe: /Juniata County/iu,
    parseTitle: (title) => {
      const m = /^(?:(?:DEM|REP)\s+)?(.+?)\s+(DEMOCRATIC|REPUBLICAN)\s+COMMITTEEPERSON$/iu.exec(
        title,
      );
      if (!m?.[1] || !m[2]) return null;
      const party: MajorParty = m[2].toUpperCase() === 'DEMOCRATIC' ? 'democratic' : 'republican';
      const seat = titleCasePlace(m[1]);
      return seat ? { party, officeTitle: 'Committeeperson', seat } : null;
    },
  });
}

export function parsePaMontourLines(lines: readonly string[], day: string): DirectoryRead {
  return runEssCountyParser({
    key: 'pa-montour-county-committee',
    county: 'Montour',
    publisher: 'Montour County Voter Registration and Elections',
    url: MONTOUR_PDF_URL,
    lines,
    day,
    countyHeaderRe: /Montour County/iu,
    parseTitle: (title) => {
      const m = /^(DEM|REP)\s+(COMMITTEEMAN|COMMITTEEWOMAN|COMMITTEEPERSON)\s+(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2] || !m[3]) return null;
      const party: MajorParty = m[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
      const roleRaw = m[2].toUpperCase();
      const officeTitle: RoleTitle =
        roleRaw === 'COMMITTEEMAN'
          ? 'Committeeman'
          : roleRaw === 'COMMITTEEWOMAN'
            ? 'Committeewoman'
            : 'Committeeperson';
      const seat = titleCasePlace(m[3]);
      return seat ? { party, officeTitle, seat } : null;
    },
  });
}

// ============================================================================
// 4. Dominion Election Summary Report PDFs (Warren, Bedford)
// ============================================================================

function parsePaDominionLines(input: {
  readonly key: 'pa-warren-county-committee' | 'pa-bedford-democratic-committee';
  readonly county: 'Warren' | 'Bedford';
  readonly publisher: string;
  readonly url: string;
  readonly lines: readonly string[];
  readonly day: string;
  readonly countyHeaderRe: RegExp;
  readonly parseTitle: (title: string) => {
    readonly party: MajorParty;
    readonly officeTitle: RoleTitle;
    readonly seat: string;
  } | null;
}): DirectoryRead {
  const invalid = { kind: 'format', directory: input.key, url: input.url } as const;
  if (!paCountyCommitteesPeriod(input.day)) return invalid;
  const head = input.lines.slice(0, 20).join(' ');
  // Bedford's official PDF header prints "Offiicial Canvass" (typo); accept both spellings
  // while strictly rejecting any "Unofficial" report.
  if (
    !/May 19,\s*2026/iu.test(head) ||
    !input.countyHeaderRe.test(head) ||
    !/\bOffii?cial\b/iu.test(head) ||
    /\bUnofficial\b/iu.test(head)
  ) {
    return invalid;
  }

  let asOf = '2026-05-19';
  for (const l of input.lines.slice(0, 15)) {
    const d = parseUsDate(l);
    if (d) {
      asOf = d;
      break;
    }
  }

  const winners: WinnerEntry[] = [];
  let vacant = 0;

  let cur: {
    readonly party: MajorParty;
    readonly officeTitle: RoleTitle;
    readonly seat: string;
    readonly rawTitle: string;
    readonly voteFor: number;
    readonly tallies: CandidateTally[];
    writeInCeiling: number;
    closed: boolean;
  } | null = null;

  const flush = (): void => {
    if (!cur) return;
    const picked = pickDeterministicWinners(cur.tallies, cur.voteFor, cur.writeInCeiling);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({
        party: cur.party,
        officeTitle: cur.officeTitle,
        seat: cur.seat,
        rawTitle: cur.rawTitle,
        winner: w,
      });
    }
    cur = null;
  };

  for (let i = 0; i < input.lines.length; i++) {
    const line = input.lines[i] ?? '';
    if (
      /^Member\s+of\s+/iu.test(line) &&
      /\((?:DEM|REP)\)/iu.test(line) &&
      !isStateCommitteeTitle(line)
    ) {
      let combined = line;
      let nextIdx = i;
      while (
        !/\(Vote\s+for\s+\d+\)/iu.test(combined) &&
        nextIdx + 1 < input.lines.length &&
        nextIdx - i < 2
      ) {
        nextIdx++;
        combined = words(`${combined} ${input.lines[nextIdx] ?? ''}`);
      }
      const vfMatch = /\(Vote\s+for\s+(\d+)\)/iu.exec(combined);
      if (vfMatch?.[1]) {
        flush();
        const titleBody = words(combined.replace(/\(Vote\s+for\s+\d+\)/iu, ''));
        const meta = input.parseTitle(titleBody);
        if (meta) {
          cur = {
            party: meta.party,
            officeTitle: meta.officeTitle,
            seat: meta.seat,
            rawTitle: combined,
            voteFor: Number(vfMatch[1]),
            tallies: [],
            writeInCeiling: 0,
            closed: false,
          };
        }
        i = nextIdx;
        continue;
      }
    }

    if (!cur || cur.closed) continue;

    if (/^Total\s+Votes\b/iu.test(line)) {
      cur.closed = true;
      continue;
    }

    const wiMatch = /^Write-in\s+(?:\d[\d,]*\s+){1,4}(\d[\d,]*)(?:\s+\d+(?:\.\d+)?%)?$/iu.exec(
      line,
    );
    if (wiMatch?.[1]) {
      cur.writeInCeiling = Math.max(cur.writeInCeiling, parseIntCount(wiMatch[1]));
      continue;
    }

    const candMatch =
      /^(.+?)\s+(DEM|REP)\s+(?:\d[\d,]*\s+){2,4}(\d[\d,]*)(?:\s+\d+(?:\.\d+)?%)?$/u.exec(line);
    if (candMatch?.[1] && candMatch[2] && candMatch[3]) {
      const expectedCode = cur.party === 'democratic' ? 'DEM' : 'REP';
      if (candMatch[2] !== expectedCode) continue;
      const nameRaw = words(candMatch[1]);
      if (isWriteInLabel(nameRaw) || isNoCandidateLabel(nameRaw)) continue;
      const holder = cleanPartyHolder(nameRaw);
      if (holder) {
        cur.tallies.push({ holder, votes: parseIntCount(candMatch[3]), rawName: nameRaw });
      }
    }
  }
  flush();

  return emitCountyCommitteeRows({
    key: input.key,
    county: input.county,
    publisher: input.publisher,
    sourceUrl: input.url,
    bodyPage: input.url,
    asOf,
    day: input.day,
    winners,
    vacant,
  });
}

export function parsePaWarrenLines(lines: readonly string[], day: string): DirectoryRead {
  return parsePaDominionLines({
    key: 'pa-warren-county-committee',
    county: 'Warren',
    publisher: 'Warren County Voter Registration and Elections',
    url: WARREN_PDF_URL,
    lines,
    day,
    countyHeaderRe: /Warren County/iu,
    parseTitle: (title) => {
      const m =
        /^Member\s+of\s+Warren\s+County\s+(Democratic|Republican)\s+Committee\s+(.+?)\s*\((?:DEM|REP)\)$/iu.exec(
          title,
        );
      if (!m?.[1] || !m[2]) return null;
      const party: MajorParty = m[1].toLowerCase() === 'democratic' ? 'democratic' : 'republican';
      const seat = titleCasePlace(m[2]);
      return seat ? { party, officeTitle: 'County Committee Member', seat } : null;
    },
  });
}

export function parsePaBedfordLines(lines: readonly string[], day: string): DirectoryRead {
  return parsePaDominionLines({
    key: 'pa-bedford-democratic-committee',
    county: 'Bedford',
    publisher: 'Bedford County Elections Office',
    url: BEDFORD_PDF_URL,
    lines,
    day,
    countyHeaderRe: /Bedford County/iu,
    parseTitle: (title) => {
      const m = /^Member\s+of\s+the\s+Democratic\s+County\s+Committee\s+(.+?)\s*\(DEM\)$/iu.exec(
        title,
      );
      if (!m?.[1]) return null;
      const seat = titleCasePlace(m[1]);
      return seat ? { party: 'democratic', officeTitle: 'County Committee Member', seat } : null;
    },
  });
}

// ============================================================================
// 5. Two-Column ES&S Final/Certified Summary PDFs (Columbia, Bradford)
// ============================================================================

export function splitTwoColumnPdfPages(
  pages: readonly (readonly PdfItem[])[],
  splitX = 300,
  headerY = 670,
): string[] {
  const out: string[] = [];
  for (const page of pages) {
    const header = page.filter((it) => it.y >= headerY);
    const left = page.filter((it) => it.y < headerY && it.x < splitX);
    const right = page.filter((it) => it.y < headerY && it.x >= splitX);
    out.push(...pdfPagesToLines([header]), ...pdfPagesToLines([left]), ...pdfPagesToLines([right]));
  }
  return out;
}

function parsePaTwoColEssLines(input: {
  readonly key: 'pa-columbia-county-committee' | 'pa-bradford-democratic-committee';
  readonly county: 'Columbia' | 'Bradford';
  readonly publisher: string;
  readonly url: string;
  readonly lines: readonly string[];
  readonly day: string;
  readonly countyHeaderRe: RegExp;
  readonly parseTitle: (title: string) => {
    readonly party: MajorParty;
    readonly officeTitle: RoleTitle;
    readonly seat: string;
  } | null;
}): DirectoryRead {
  const invalid = { kind: 'format', directory: input.key, url: input.url } as const;
  if (!paCountyCommitteesPeriod(input.day)) return invalid;
  const head = input.lines.slice(0, 35).join(' ');
  if (
    !/MAY 19,\s*2026/iu.test(head) ||
    !input.countyHeaderRe.test(head) ||
    /\bUNOFFICIAL\b/iu.test(head)
  ) {
    return invalid;
  }

  let asOf = '2026-05-19';
  for (const l of input.lines.slice(0, 20)) {
    const d = parseUsDate(l);
    if (d) {
      asOf = d;
      break;
    }
  }

  const winners: WinnerEntry[] = [];
  let vacant = 0;

  let cur: {
    readonly party: MajorParty;
    readonly officeTitle: RoleTitle;
    readonly seat: string;
    readonly rawTitle: string;
    voteFor: number;
    readonly tallies: CandidateTally[];
    writeInCeiling: number;
  } | null = null;

  const flush = (): void => {
    if (!cur) return;
    const picked = pickDeterministicWinners(cur.tallies, cur.voteFor, cur.writeInCeiling);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({
        party: cur.party,
        officeTitle: cur.officeTitle,
        seat: cur.seat,
        rawTitle: cur.rawTitle,
        winner: w,
      });
    }
    cur = null;
  };

  for (const line of input.lines) {
    if (!isStateCommitteeTitle(line)) {
      const meta = input.parseTitle(line);
      if (meta) {
        flush();
        cur = {
          party: meta.party,
          officeTitle: meta.officeTitle,
          seat: meta.seat,
          rawTitle: line,
          voteFor: 1,
          tallies: [],
          writeInCeiling: 0,
        };
        continue;
      }
    }
    if (
      /^(?:GOVERNOR|LIEUTENANT GOVERNOR|REPRESENTATIVE|SENATOR|MEMBER OF )/iu.test(line) ||
      isStateCommitteeTitle(line)
    ) {
      flush();
      continue;
    }
    if (!cur) continue;
    const vf = /^Vote For\s+(\d+)$/iu.exec(line);
    if (vf?.[1]) {
      cur.voteFor = Number(vf[1]);
      continue;
    }
    if (
      /^(?:\((?:DEMOCRATIC|REPUBLICAN)\)|Number of Precincts|Precincts Reporting|Total Votes|Election Summary|Date:|Time:|Page |Registered Voters|MAY 19,|GENERAL PRIMARY|FINAL RESULTS|Election Day|COLUMBIA COUNTY|BRADFORD COUNTY)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const rowMatch = /^(.+?)\s+(\d[\d,]*)\s+\d+(?:\.\d+)?%$/u.exec(line);
    if (rowMatch?.[1] && rowMatch[2]) {
      const label = words(rowMatch[1]);
      const votes = parseIntCount(rowMatch[2]);
      if (isWriteInLabel(label) || /\(WI\)$/iu.test(label)) {
        cur.writeInCeiling += votes;
        continue;
      }
      if (isNoCandidateLabel(label)) continue;
      const holder = cleanPartyHolder(label);
      if (holder) cur.tallies.push({ holder, votes, rawName: label });
    }
  }
  flush();

  return emitCountyCommitteeRows({
    key: input.key,
    county: input.county,
    publisher: input.publisher,
    sourceUrl: input.url,
    bodyPage: input.url,
    asOf,
    day: input.day,
    winners,
    vacant,
  });
}

export function parsePaColumbiaLines(lines: readonly string[], day: string): DirectoryRead {
  return parsePaTwoColEssLines({
    key: 'pa-columbia-county-committee',
    county: 'Columbia',
    publisher: 'Columbia County Voter Registration and Elections',
    url: COLUMBIA_PDF_URL,
    lines,
    day,
    countyHeaderRe: /COLUMBIA COUNTY/iu,
    parseTitle: (line) => {
      const m = /^COMMITTEE\s+PERSON\s+(DEMOCRATIC|REPUBLICAN)\s+(.+)$/iu.exec(line);
      if (!m?.[1] || !m[2]) return null;
      const party: MajorParty = m[1].toUpperCase() === 'DEMOCRATIC' ? 'democratic' : 'republican';
      const seat = titleCasePlace(m[2]);
      return seat ? { party, officeTitle: 'Committeeperson', seat } : null;
    },
  });
}

export function parsePaBradfordLines(lines: readonly string[], day: string): DirectoryRead {
  return parsePaTwoColEssLines({
    key: 'pa-bradford-democratic-committee',
    county: 'Bradford',
    publisher: 'Bradford County Elections and Voter Registration',
    url: BRADFORD_PDF_URL,
    lines,
    day,
    countyHeaderRe: /BRADFORD COUNTY/iu,
    parseTitle: (line) => {
      const m = /^DEMOCRATIC\s+COMMITTEE\s*-\s*(.+)$/iu.exec(line);
      if (!m?.[1]) return null;
      const seat = titleCasePlace(m[1]);
      return seat ? { party: 'democratic', officeTitle: 'County Committee Member', seat } : null;
    },
  });
}

// ============================================================================
// 6. ClearVote Statement of Votes Cast PDFs (Wayne, Perry)
// ============================================================================

function parsePaClearVoteLines(input: {
  readonly key: 'pa-wayne-democratic-committee' | 'pa-perry-democratic-committee';
  readonly county: 'Wayne' | 'Perry';
  readonly publisher: string;
  readonly url: string;
  readonly lines: readonly string[];
  readonly day: string;
  readonly countyHeaderRe: RegExp;
  readonly parseTitle: (title: string) => {
    readonly party: MajorParty;
    readonly officeTitle: RoleTitle;
    readonly seat: string;
    readonly voteFor: number;
  } | null;
}): DirectoryRead {
  const invalid = { kind: 'format', directory: input.key, url: input.url } as const;
  if (!paCountyCommitteesPeriod(input.day)) return invalid;
  const head = input.lines.slice(0, 15).join(' ');
  if (
    !/Statement of Votes Cast by Geography/iu.test(head) ||
    !/May 19,\s*2026/iu.test(head) ||
    !input.countyHeaderRe.test(head) ||
    /\bUNOFFICIAL\b/iu.test(head)
  ) {
    return invalid;
  }
  const precM = /(\d+)\s+precincts\s+reported\s+out\s+of\s+(\d+)\s+total/iu.exec(head);
  if (precM?.[1] && precM[2] && Number(precM[1]) < Number(precM[2])) return invalid;

  const isoM = /\b(2026-\d{2}-\d{2})\b/u.exec(head);
  const asOf = isoM?.[1] && validIsoDay(isoM[1]) ? isoM[1] : '2026-05-19';

  const winners: WinnerEntry[] = [];
  let vacant = 0;

  let cur: {
    readonly party: MajorParty;
    readonly officeTitle: RoleTitle;
    readonly seat: string;
    readonly rawTitle: string;
    readonly voteFor: number;
    readonly tallies: CandidateTally[];
    writeInCeiling: number;
  } | null = null;

  const flush = (): void => {
    if (!cur) return;
    const picked = pickDeterministicWinners(cur.tallies, cur.voteFor, cur.writeInCeiling);
    if (!picked.length) vacant++;
    for (const w of picked) {
      winners.push({
        party: cur.party,
        officeTitle: cur.officeTitle,
        seat: cur.seat,
        rawTitle: cur.rawTitle,
        winner: w,
      });
    }
    cur = null;
  };

  for (const line of input.lines) {
    if (/\(Vote for \d+\)/iu.test(line)) {
      flush();
      if (isStateCommitteeTitle(line)) continue;
      const meta = input.parseTitle(line);
      if (meta) {
        cur = {
          party: meta.party,
          officeTitle: meta.officeTitle,
          seat: meta.seat,
          rawTitle: line,
          voteFor: meta.voteFor,
          tallies: [],
          writeInCeiling: 0,
        };
      }
      continue;
    }
    if (!cur) continue;
    if (/^Total\s+\d/iu.test(line)) {
      flush();
      continue;
    }
    if (
      /^(?:Statement of Votes|All Precincts|Total Ballots|\d+\s+precincts|\d+\s+ballots|Choice Votes|Overvotes|Undervotes|WAYNE COUNTY|Perry County)/iu.test(
        line,
      )
    ) {
      continue;
    }
    // Matches both ClearVote with percentage (`NAME 61 100.00% 25 36 0`) and without (`NAME 99 37 61 1`).
    const rowMatch =
      /^(.+?)\s+(\d[\d,]*)(?:\s+\d+(?:\.\d+)?%)?\s+\d[\d,]*\s+\d[\d,]*\s+\d[\d,]*$/u.exec(line);
    if (rowMatch?.[1] && rowMatch[2]) {
      const label = words(rowMatch[1]);
      const votes = parseIntCount(rowMatch[2]);
      if (/^Write-?In\d*$/iu.test(label) || isWriteInLabel(label)) {
        cur.writeInCeiling += votes;
        continue;
      }
      if (isNoCandidateLabel(label)) continue;
      const holder = cleanPartyHolder(label);
      if (holder) cur.tallies.push({ holder, votes, rawName: label });
    }
  }
  flush();

  return emitCountyCommitteeRows({
    key: input.key,
    county: input.county,
    publisher: input.publisher,
    sourceUrl: input.url,
    bodyPage: input.url,
    asOf,
    day: input.day,
    winners,
    vacant,
  });
}

export function parsePaWayneLines(lines: readonly string[], day: string): DirectoryRead {
  return parsePaClearVoteLines({
    key: 'pa-wayne-democratic-committee',
    county: 'Wayne',
    publisher: 'Wayne County Bureau of Elections',
    url: WAYNE_PDF_URL,
    lines,
    day,
    countyHeaderRe: /WAYNE COUNTY/iu,
    parseTitle: (line) => {
      const m =
        /^MEMBER\s+OF\s+DEMOCRATIC\s+COUNTY\s+COMMITTEE\s+(MALE|FEMALE)\s*-\s*(.+?)\s*\(DEMOCR\)\s*\(Vote\s+for\s+(\d+)\)$/iu.exec(
          line,
        );
      if (!m?.[1] || !m[2] || !m[3]) return null;
      const officeTitle: RoleTitle =
        m[1].toUpperCase() === 'MALE' ? 'Committeeman' : 'Committeewoman';
      const seat = titleCasePlace(m[2]);
      return seat ? { party: 'democratic', officeTitle, seat, voteFor: Number(m[3]) } : null;
    },
  });
}

export function parsePaPerryLines(lines: readonly string[], day: string): DirectoryRead {
  return parsePaClearVoteLines({
    key: 'pa-perry-democratic-committee',
    county: 'Perry',
    publisher: 'Perry County Elections and Voter Registration',
    url: PERRY_PDF_URL,
    lines,
    day,
    countyHeaderRe: /Perry County/iu,
    parseTitle: (line) => {
      const m =
        /^Democratic\s+County\s+Committee\s+(.+?)\s*\(DEM\)\s*\(Vote\s+for\s+(\d+)\)$/iu.exec(line);
      if (!m?.[1] || !m[2]) return null;
      const seat = titleCasePlace(m[1]);
      return seat
        ? {
            party: 'democratic',
            officeTitle: 'County Committee Member',
            seat,
            voteFor: Number(m[2]),
          }
        : null;
    },
  });
}

// ============================================================================
// 7. HTML Portals (Greene CountySuite Final Results & Clearfield Dem Roster)
// ============================================================================

export function parsePaGreeneHtml(html: string, day: string): DirectoryRead {
  const key = 'pa-greene-county-committee' as const;
  const invalid = { kind: 'format', directory: key, url: GREENE_HTML_URL } as const;
  if (!paCountyCommitteesPeriod(day)) return invalid;

  const $ = load(html);
  const bodyText = words($('body').text());
  if (
    !/Greene County/iu.test(bodyText) ||
    !/2026 Primary Election/iu.test(bodyText) ||
    !/May 19,\s*2026/iu.test(bodyText) ||
    !/Final Results/iu.test(bodyText) ||
    /\bUnofficial\b/iu.test(bodyText)
  ) {
    return invalid;
  }

  const winners: WinnerEntry[] = [];
  let vacant = 0;

  $('h1').each((_, el) => {
    const title = words($(el).text());
    if (isStateCommitteeTitle(title)) return;
    const m =
      /^(Dem|Rep)\s+Member\s+Of\s+(?:County\s+Democratic|Republican\s+County)\s+Committee\s+(.+?)\s*\(Vote\s+for\s+(\d+)\)$/iu.exec(
        title,
      );
    if (!m?.[1] || !m[2] || !m[3]) return;
    const party: MajorParty = m[1].toLowerCase() === 'dem' ? 'democratic' : 'republican';
    const seat = titleCasePlace(m[2]);
    const voteFor = Number(m[3]);
    if (!seat || voteFor <= 0) return;

    const moduleDiv = $(el).nextAll('div#results_module').first();
    const tallies: CandidateTally[] = [];
    let writeInCeiling = 0;

    moduleDiv.find('tr').each((idx, tr) => {
      if (idx === 0) return;
      const tds = $(tr).children('td');
      if (tds.length < 3) return;
      const first = words($(tds[0]).find('h1').text());
      const last = words($(tds[0]).find('h2').text());
      const fullRaw = words(`${first} ${last}`);
      const votesText = words($(tds[2]).text()).replaceAll(',', '');
      if (!/^\d+$/u.test(votesText)) return;
      const votes = Number(votesText);
      if (isWriteInLabel(fullRaw)) {
        writeInCeiling += votes;
        return;
      }
      if (isNoCandidateLabel(fullRaw)) return;
      const holder = cleanPartyHolder(fullRaw);
      if (holder) tallies.push({ holder, votes, rawName: fullRaw });
    });

    const picked = pickDeterministicWinners(tallies, voteFor, writeInCeiling);
    if (!picked.length) {
      vacant++;
      return;
    }
    for (const w of picked) {
      winners.push({
        party,
        officeTitle: 'County Committee Member',
        seat,
        rawTitle: title,
        winner: w,
      });
    }
  });

  return emitCountyCommitteeRows({
    key,
    county: 'Greene',
    publisher: 'Greene County Elections and Voter Registration',
    sourceUrl: GREENE_HTML_URL,
    bodyPage: GREENE_HTML_URL,
    asOf: '2026-05-19',
    day,
    winners,
    vacant,
  });
}

const CLEARFIELD_PRECINCT_CUE = /\b(?:Township|Twp\.?|Borough|Boro\.?|Ward|City)\b/iu;

export function parsePaClearfieldHtml(html: string, day: string): DirectoryRead {
  const key = 'pa-clearfield-democratic-committee' as const;
  const invalid = { kind: 'format', directory: key, url: CLEARFIELD_HTML_URL } as const;
  if (!paCountyCommitteesPeriod(day)) return invalid;

  const $ = load(html);
  const titleText = words($('title').text());
  if (!/Clearfield/iu.test(titleText) && !/Clearfield/iu.test($('body').text())) {
    return invalid;
  }

  // Locate the two sibling Wix rich-text boxes: one listing precinct labels (Township/Borough/Ward)
  // and one listing the paired sitting committee member names in the exact same row order.
  const textColumns: { readonly id: string; readonly items: readonly string[] }[] = [];
  $('[id^="comp-"]').each((_, el) => {
    const id = $(el).attr('id') ?? '';
    const directP = $(el)
      .children('p')
      .map((__, p) => words($(p).text().replaceAll('\u200b', '')))
      .get()
      .filter((s) => s.length > 0);
    if (directP.length >= 10) {
      textColumns.push({ id, items: directP });
    }
  });

  const precinctCol = textColumns.find(
    (col) =>
      col.items.filter((s) => CLEARFIELD_PRECINCT_CUE.test(s)).length >= col.items.length * 0.8,
  );
  if (!precinctCol) return invalid;

  const nameCol = textColumns.find(
    (col) =>
      col.id !== precinctCol.id &&
      col.items.length === precinctCol.items.length &&
      col.items.filter((s) => !CLEARFIELD_PRECINCT_CUE.test(s) && cleanPartyHolder(s) !== null)
        .length >=
        col.items.length * 0.8,
  );
  if (!nameCol) return invalid;

  const rows: DirectoryRow[] = [];
  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const paired: {
    readonly seat: string;
    readonly rawSeat: string;
    readonly holder: NonNullable<ReturnType<typeof cleanPartyHolder>>;
  }[] = [];

  for (let i = 0; i < precinctCol.items.length; i++) {
    const rawSeat = precinctCol.items[i] ?? '';
    const rawName = nameCol.items[i] ?? '';
    if (!rawSeat || !rawName) continue;
    const holder = cleanPartyHolder(rawName);
    const seat = titleCasePlace(rawSeat);
    if (!holder || !seat) continue;
    const pid = partyPersonId(holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
    paired.push({ seat, rawSeat, holder });
  }

  for (const item of paired) {
    if (duplicatePeople.has(partyPersonId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: 'Clearfield County Democratic Party',
        county: 'Clearfield County',
      },
      officeTitle: 'County Committee Member',
      bodyName: 'Clearfield County Democratic Committee',
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      selection: 'elected',
      bodyPage: CLEARFIELD_HTML_URL,
      sourceUrl: CLEARFIELD_HTML_URL,
      quote: ['Clearfield County Democratic Committee', item.rawSeat, item.holder.full].join(
        PARTY_SEP,
      ),
      readOn: day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }

  return finalizePartyRead(key, CLEARFIELD_HTML_URL, rows, 0);
}

// ============================================================================
// Live Fetchers
// ============================================================================

async function fetchPdfLines(
  ctx: RunContext,
  key: PaCountyCommitteeSourceId,
  url: string,
  deps: { readonly pdfItems?: PdfItemsReader; readonly twoColumn?: boolean } = {},
): Promise<
  | { readonly ok: true; readonly lines: readonly string[] }
  | { readonly ok: false; readonly read: DirectoryRead }
> {
  if (deps.pdfItems) {
    const bytes = await streamDocumentBytes(ctx, key, 'PA', url, MAX_PDF_BYTES);
    if (!bytes.ok) return bytes;
    try {
      const pages = await deps.pdfItems(bytes.bytes);
      if (!pages.length) return { ok: false, read: { kind: 'format', directory: key, url } };
      return {
        ok: true,
        lines: deps.twoColumn ? splitTwoColumnPdfPages(pages) : pdfPagesToLines(pages),
      };
    } catch {
      return { ok: false, read: { kind: 'format', directory: key, url } };
    }
  }
  const fetched = await fetchPdfPages(ctx, key, 'PA', url, MAX_PDF_BYTES);
  if (!fetched.ok) return fetched;
  return {
    ok: true,
    lines: deps.twoColumn ? splitTwoColumnPdfPages(fetched.pages) : pdfPagesToLines(fetched.pages),
  };
}

async function fetchUtf8Text(
  ctx: RunContext,
  key: PaCountyCommitteeSourceId,
  url: string,
): Promise<
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly read: DirectoryRead }
> {
  const bytes = await streamDocumentBytes(ctx, key, 'PA', url, MAX_TEXT_BYTES);
  if (!bytes.ok) return bytes;
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.bytes);
  return { ok: true, text };
}

export async function readPaCountyCommittee(
  ctx: RunContext,
  key: PaCountyCommitteeSourceId,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  switch (key) {
    case 'pa-delaware-democratic-committee':
    case 'pa-york-county-committee':
    case 'pa-fayette-county-committee':
    case 'pa-pike-county-committee':
    case 'pa-crawford-county-committee':
      return readPaClarityCountyCommittee(ctx, key);

    case 'pa-lehigh-county-committee': {
      const res = await fetchUtf8Text(ctx, key, LEHIGH_XML_URL);
      return res.ok ? parsePaLehighXml(res.text, ctx.today) : res.read;
    }
    case 'pa-franklin-county-committee': {
      const res = await fetchUtf8Text(ctx, key, FRANKLIN_XML_URL);
      return res.ok ? parsePaFranklinXml(res.text, ctx.today) : res.read;
    }
    case 'pa-lackawanna-county-committee': {
      const res = await fetchPdfLines(ctx, key, LACKAWANNA_PDF_URL, deps);
      return res.ok ? parsePaLackawannaLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-washington-county-committee': {
      const res = await fetchPdfLines(ctx, key, WASHINGTON_PDF_URL, deps);
      return res.ok ? parsePaWashingtonLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-indiana-county-committee': {
      const res = await fetchPdfLines(ctx, key, INDIANA_PDF_URL, deps);
      return res.ok ? parsePaIndianaLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-northumberland-county-committee': {
      const res = await fetchPdfLines(ctx, key, NORTHUMBERLAND_PDF_URL, deps);
      return res.ok ? parsePaNorthumberlandLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-mifflin-county-committee': {
      const res = await fetchPdfLines(ctx, key, MIFFLIN_PDF_URL, deps);
      return res.ok ? parsePaMifflinLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-venango-democratic-committee': {
      const res = await fetchPdfLines(ctx, key, VENANGO_PDF_URL, deps);
      return res.ok ? parsePaVenangoLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-juniata-republican-committee': {
      const res = await fetchPdfLines(ctx, key, JUNIATA_PDF_URL, deps);
      return res.ok ? parsePaJuniataLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-montour-county-committee': {
      const res = await fetchPdfLines(ctx, key, MONTOUR_PDF_URL, deps);
      return res.ok ? parsePaMontourLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-warren-county-committee': {
      const res = await fetchPdfLines(ctx, key, WARREN_PDF_URL, deps);
      return res.ok ? parsePaWarrenLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-bedford-democratic-committee': {
      const res = await fetchPdfLines(ctx, key, BEDFORD_PDF_URL, deps);
      return res.ok ? parsePaBedfordLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-columbia-county-committee': {
      const res = await fetchPdfLines(ctx, key, COLUMBIA_PDF_URL, { ...deps, twoColumn: true });
      return res.ok ? parsePaColumbiaLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-bradford-democratic-committee': {
      const res = await fetchPdfLines(ctx, key, BRADFORD_PDF_URL, { ...deps, twoColumn: true });
      return res.ok ? parsePaBradfordLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-wayne-democratic-committee': {
      const res = await fetchPdfLines(ctx, key, WAYNE_PDF_URL, deps);
      return res.ok ? parsePaWayneLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-perry-democratic-committee': {
      const res = await fetchPdfLines(ctx, key, PERRY_PDF_URL, deps);
      return res.ok ? parsePaPerryLines(res.lines, ctx.today) : res.read;
    }
    case 'pa-greene-county-committee': {
      const res = await fetchUtf8Text(ctx, key, GREENE_HTML_URL);
      return res.ok ? parsePaGreeneHtml(res.text, ctx.today) : res.read;
    }
    case 'pa-clearfield-democratic-committee': {
      const res = await fetchUtf8Text(ctx, key, CLEARFIELD_HTML_URL);
      return res.ok ? parsePaClearfieldHtml(res.text, ctx.today) : res.read;
    }
  }
}

export { pdfItems };
