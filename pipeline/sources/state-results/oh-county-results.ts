// Ohio 35-county 2023 general election results reader (`oh-county-results`).
//
// Reads official November 7, 2023 county election results across 35 Ohio counties:
// - 22 counties on the shared state host (`www.boe.ohio.gov/<county>/c/elecres/20231107results.pdf`),
//   skipping image-only scans (Champaign County) that carry no extractable text layer;
// - 7 counties publishing official canvass PDFs on county-hosted sites (Columbiana, Ottawa,
//   Guernsey, Union, Franklin, Delaware, Clermont);
// - 6 counties publishing SmartResults XML summaries on `liveresults.boe.ohio.gov/ENR/...`
//   (Cuyahoga, Stark, Butler, Lucas, Clark, Warren), with November 8 election-night snapshots
//   (Cuyahoga and Lucas) permanently held uncertified.
//
// Every export is strictly county-scoped (`countyScoped: true`): single-county contests resolve
// only onto municipal (city/village) and township units present in the reporting county, while
// multi-county municipalities (such as College Corner, Loveland, and Minerva) route through the
// cross-county aggregator so partial single-county slices are never published alone.
import { looksPersonal } from '@citizenrun/shared';
import { getDocumentProxy } from 'unpdf';
import type { ParseContext } from '../../filings/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  evaluateCanvassCertification,
  normalizePartyCode,
  parseVoteFor,
  stripVoteForClause,
} from './county-canvass-pdf.ts';
import { contestRow, kindFromSource, siteCountyFips } from './contest.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import { resolveOffice as resolveOh } from './contest-maps/oh.ts';
import { ohBoeResultPdfUrl } from './oh-boe-county-pdfs.ts';
import type { OhBoeCountyLayout } from './oh-boe-county-pdfs.ts';
import { ocrOhCountyPdfLines } from './oh-county-ocr.ts';
import type { OhPdfOcrOptions } from './oh-county-ocr.ts';
import { extractOhMiContestTerm } from './oh-mi-local-terms.ts';
import {
  ContestAccumulator,
  cleanCanvassContestTitle,
  cleanCell,
  decodeText,
  isCanvassTitleNoiseLine,
  sortTallies,
  stripBom,
} from './read.ts';
import { parseSmartResultsXml } from './smartresults.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'oh-county-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const OH_2023_ELECTION_DATE = '2023-11-07';

/** Standard four-year term window for Ohio municipal and township trustee offices won in Nov 2023. */
export const OH_2023_FOUR_YEAR_TERM = Object.freeze({
  startDate: '2024-01-01',
  endDate: '2027-12-31',
  years: 4,
});

/** Statutory four-year term window for Ohio township fiscal officers (R.C. 507.01). */
export const OH_2023_FISCAL_OFFICER_TERM = Object.freeze({
  startDate: '2024-04-01',
  endDate: '2028-03-31',
  years: 4,
});

export type Oh2023SourceFormat = 'boe_pdf' | 'county_pdf' | 'smartresults_xml' | 'scan';

export type Oh2023CountySource = {
  readonly countyFips: string;
  readonly slug: string;
  readonly county: string;
  readonly format: Oh2023SourceFormat;
  readonly url: string;
  readonly layout: OhBoeCountyLayout;
  readonly repeatedCopies?: boolean;
  /** True when the published file is an election-night snapshot (must never be certified). */
  readonly electionNightOnly?: boolean;
  /** Present when the county's 2023 file cannot be read as machine text (e.g. image-only scan). */
  readonly skipReason?: 'image_only_scan';
};

function boe2023PdfUrl(slug: string): string {
  const url = ohBoeResultPdfUrl(slug, OH_2023_ELECTION_DATE);
  if (url === null) {
    throw new Error(`Invalid Ohio county slug for 2023 BOE PDF: ${slug}`);
  }
  return url;
}

/**
 * All 35 verified Ohio county November 7, 2023 general election result sources:
 * 7 county-hosted canvass PDFs, 6 SmartResults XML feeds, and 22 state-host BOE PDFs
 * (with Champaign County marked `image_only_scan` and excluded from live text reads).
 */
export const OH_2023_COUNTY_SOURCES: readonly Oh2023CountySource[] = Object.freeze([
  // --- 7 county-hosted official canvass PDFs ---
  {
    countyFips: '39029',
    slug: 'columbiana',
    county: 'Columbiana County',
    format: 'county_pdf',
    url: 'https://columbiana.boe.ohio.gov/wp-content/uploads/2023/11/Columbianas-Official-Canvass.pdf',
    layout: 'single_column',
  },
  {
    countyFips: '39123',
    slug: 'ottawa',
    county: 'Ottawa County',
    format: 'county_pdf',
    url: 'https://boe.ottawa.oh.gov/wp-content/uploads/2023/11/Election-Summary.pdf',
    layout: 'single_column',
  },
  {
    countyFips: '39059',
    slug: 'guernsey',
    county: 'Guernsey County',
    format: 'county_pdf',
    url: 'https://boe.guernseycounty.gov/wp-content/uploads/2023/11/Guernsey-Co.-Official-Canvass-Summary-Nov.-7.-2023-General-Guernsey-Co.-Only.pdf',
    layout: 'single_column',
  },
  {
    countyFips: '39159',
    slug: 'union',
    county: 'Union County',
    format: 'county_pdf',
    url: 'https://www.unioncountyohio.gov/media/Agencies/Board%20of%20Elections/Election%20Summaries/Union%20County%20Official%20Canvass%20Write-in_742_PALL_Election_Summary.pdf',
    layout: 'single_column',
  },
  {
    countyFips: '39049',
    slug: 'franklin',
    county: 'Franklin County',
    format: 'county_pdf',
    url: 'https://vote.franklincountyohio.gov/getmedia/88f8e129-564f-4373-927b-4883fbbe1e5a/Franklin-s-Official-Canvass-MP',
    layout: 'single_column',
  },
  {
    countyFips: '39041',
    slug: 'delaware',
    county: 'Delaware County',
    format: 'county_pdf',
    url: 'https://vote.delawarecountyohio.gov/wp-content/uploads/2023/11/403_PALL_Election_Summary_Final.pdf',
    layout: 'single_column',
  },
  {
    countyFips: '39025',
    slug: 'clermont',
    county: 'Clermont County',
    format: 'county_pdf',
    url: 'https://boe.clermontcountyohio.gov/Clermont%27s%20Official%20Canvass.pdf',
    layout: 'single_column',
  },

  // --- 6 SmartResults XML feeds on liveresults.boe.ohio.gov ---
  {
    countyFips: '39035',
    slug: 'cuyahoga',
    county: 'Cuyahoga County',
    format: 'smartresults_xml',
    url: 'https://liveresults.boe.ohio.gov/ENR/cuyohenr/23/summary_23.xml',
    layout: 'single_column',
    electionNightOnly: true,
  },
  {
    countyFips: '39151',
    slug: 'stark',
    county: 'Stark County',
    format: 'smartresults_xml',
    url: 'https://liveresults.boe.ohio.gov/ENR/starkohenr/7/summary_7.xml',
    layout: 'single_column',
  },
  {
    countyFips: '39017',
    slug: 'butler',
    county: 'Butler County',
    format: 'smartresults_xml',
    url: 'https://liveresults.boe.ohio.gov/ENR/butlerohenr/18/summary_18.xml',
    layout: 'single_column',
  },
  {
    countyFips: '39095',
    slug: 'lucas',
    county: 'Lucas County',
    format: 'smartresults_xml',
    url: 'https://liveresults.boe.ohio.gov/ENR/lucasohenr/17/summary_17.xml',
    layout: 'single_column',
    electionNightOnly: true,
  },
  {
    countyFips: '39023',
    slug: 'clark',
    county: 'Clark County',
    format: 'smartresults_xml',
    url: 'https://liveresults.boe.ohio.gov/ENR/clarkohenr/14/summary_14.xml',
    layout: 'single_column',
  },
  {
    countyFips: '39165',
    slug: 'warren',
    county: 'Warren County',
    format: 'smartresults_xml',
    url: 'https://liveresults.boe.ohio.gov/ENR/warrenohenr/12/summary_12.xml',
    layout: 'single_column',
  },

  // --- 22 counties on the shared www.boe.ohio.gov/<county>/c/elecres/20231107results.pdf path ---
  {
    countyFips: '39005',
    slug: 'ashland',
    county: 'Ashland County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('ashland'),
    layout: 'two_column',
  },
  {
    countyFips: '39009',
    slug: 'athens',
    county: 'Athens County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('athens'),
    layout: 'single_column',
  },
  {
    countyFips: '39013',
    slug: 'belmont',
    county: 'Belmont County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('belmont'),
    layout: 'single_column',
  },
  {
    countyFips: '39015',
    slug: 'brown',
    county: 'Brown County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('brown'),
    layout: 'two_column',
  },
  {
    countyFips: '39021',
    slug: 'champaign',
    county: 'Champaign County',
    format: 'scan',
    url: boe2023PdfUrl('champaign'),
    layout: 'single_column',
    skipReason: 'image_only_scan',
  },
  {
    countyFips: '39027',
    slug: 'clinton',
    county: 'Clinton County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('clinton'),
    layout: 'single_column',
  },
  {
    countyFips: '39053',
    slug: 'gallia',
    county: 'Gallia County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('gallia'),
    layout: 'single_column',
  },
  {
    countyFips: '39071',
    slug: 'highland',
    county: 'Highland County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('highland'),
    layout: 'single_column',
  },
  {
    countyFips: '39087',
    slug: 'lawrence',
    county: 'Lawrence County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('lawrence'),
    layout: 'single_column',
  },
  {
    countyFips: '39091',
    slug: 'logan',
    county: 'Logan County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('logan'),
    layout: 'single_column',
  },
  {
    countyFips: '39105',
    slug: 'meigs',
    county: 'Meigs County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('meigs'),
    layout: 'two_column',
  },
  {
    countyFips: '39111',
    slug: 'monroe',
    county: 'Monroe County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('monroe'),
    layout: 'single_column',
  },
  {
    countyFips: '39115',
    slug: 'morgan',
    county: 'Morgan County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('morgan'),
    layout: 'single_column',
  },
  {
    countyFips: '39121',
    slug: 'noble',
    county: 'Noble County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('noble'),
    layout: 'single_column',
  },
  {
    countyFips: '39127',
    slug: 'perry',
    county: 'Perry County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('perry'),
    layout: 'single_column',
  },
  {
    countyFips: '39129',
    slug: 'pickaway',
    county: 'Pickaway County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('pickaway'),
    layout: 'single_column',
  },
  {
    countyFips: '39135',
    slug: 'preble',
    county: 'Preble County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('preble'),
    layout: 'single_column',
  },
  {
    countyFips: '39141',
    slug: 'ross',
    county: 'Ross County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('ross'),
    layout: 'single_column',
  },
  {
    countyFips: '39145',
    slug: 'scioto',
    county: 'Scioto County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('scioto'),
    layout: 'single_column',
    repeatedCopies: true,
  },
  {
    countyFips: '39147',
    slug: 'seneca',
    county: 'Seneca County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('seneca'),
    layout: 'single_column',
  },
  {
    countyFips: '39149',
    slug: 'shelby',
    county: 'Shelby County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('shelby'),
    layout: 'single_column',
  },
  {
    countyFips: '39167',
    slug: 'washington',
    county: 'Washington County',
    format: 'boe_pdf',
    url: boe2023PdfUrl('washington'),
    layout: 'two_column',
  },
]);

/** The 34 readable Ohio 2023 county sources (excluding image-only scans such as Champaign). */
export const OH_2023_ACTIVE_COUNTY_SOURCES: readonly Oh2023CountySource[] = Object.freeze(
  OH_2023_COUNTY_SOURCES.filter((entry) => entry.skipReason === undefined),
);

const BY_URL = new Map<string, Oh2023CountySource>(
  OH_2023_COUNTY_SOURCES.map((entry) => [entry.url, entry]),
);
const BY_FIPS = new Map<string, Oh2023CountySource>(
  OH_2023_COUNTY_SOURCES.map((entry) => [entry.countyFips, entry]),
);
const BY_SLUG = new Map<string, Oh2023CountySource>(
  OH_2023_COUNTY_SOURCES.map((entry) => [entry.slug, entry]),
);

/**
 * Deterministic stored file name prefixed with the 5-digit county FIPS so the results runner's
 * cross-county aggregator matches each county's slice directly against Census `countyGeoids`.
 */
export function oh2023CountyFileName(entry: Oh2023CountySource): string {
  const ext = entry.format === 'smartresults_xml' ? 'xml' : 'pdf';
  return `${entry.countyFips}-${entry.slug}-${OH_2023_ELECTION_DATE}.${ext}`;
}

/** Resolves the Ohio 2023 county metadata entry from a stored export's URL or object key. */
export function oh2023CountyByStored(
  stored: Pick<StoredExport, 'url' | 'objectKey'>,
): Oh2023CountySource | null {
  const exact = BY_URL.get(stored.url);
  if (exact !== undefined) return exact;
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(\d{5})-/u.exec(base)?.[1];
  if (fips !== undefined) {
    const byFips = BY_FIPS.get(fips);
    if (byFips !== undefined) return byFips;
  }
  const boeSlug = /\/([a-z]{3,20})\/c\/elecres\/\d{8}results\.pdf$/iu.exec(stored.url)?.[1];
  if (boeSlug !== undefined) {
    return BY_SLUG.get(boeSlug.toLowerCase()) ?? null;
  }
  return null;
}

// --- Non-candidate placeholder, ballot issue, and 2023 term guards -------------------------------

/**
 * Ohio county ballots frequently print placeholder strings such as `"No Valid Petition Filed"`
 * or `"No Candidate Filed"` in the candidate column when nobody qualified for the ballot.
 */
const OH_NON_CANDIDATE_LABEL_RE =
  /^(?:no\s+valid\s+petitions?\s+filed|no\s+valid\s+petition|no\s+petitions?\s+filed|no\s+candidates?\s+filed|no\s+valid\s+candidates?(?:\s+filed)?|no\s+certified\s+candidates?|no\s+candidate|no\s+one\s+filed|none\s+filed|none\s+of\s+the\s+above|no\s+filing|vacant|over\s*votes?|under\s*votes?|blank(?:\s+votes?|\s+ballots?)?|blanks?|void(?:\s+votes?)?|spoiled|cast\s+votes?|times\s+cast|times\s+counted|ballots?\s+cast|registered\s+voters?|residual\s+votes?|total(?:\s+votes(?:\s+cast)?)?|contest\s+totals?|unassigned)$/iu;

const BALLOT_ISSUE_TITLE_RE =
  /\b(?:tax\s+levy|proposed\s+(?:tax|levy|bond|charter|ordinance|resolution|zoning|amendment)|local\s+liquor|local\s+option|state\s+issue\s+#?\d+|issue\s+#?\d+|question\s+#?\d+|bond\s+issue|electric\s+aggregation|gas\s+aggregation|income\s+tax|sales\s+tax|renewal\s+levy|additional\s+levy|replacement\s+levy|constitutional\s+amendment|charter\s+amendment|referendum|recall)\b/iu;

const BALLOT_ISSUE_CHOICE_RE =
  /^(?:for\s+(?:the\s+)?(?:tax\s+)?levy|against\s+(?:the\s+)?(?:tax\s+)?levy|for\s+the\s+tax|against\s+the\s+tax|for\s+the\s+bond\s+issue|against\s+the\s+bond\s+issue|for\s+the\s+ordinance|against\s+the\s+ordinance|for\s+the\s+amendment|against\s+the\s+amendment|for\s+the\s+issue|against\s+the\s+issue|yes|no|for|against|approve|reject)$/iu;

const AGGREGATE_WRITEIN_RE =
  /^(?:write[\s-]*ins?|write[\s-]*in\s+(?:totals?|votes?)|total\s+write[\s-]*ins?|unresolved\s+write[\s-]*ins?|unqualified\s+write[\s-]*ins?|write[\s-]*in\s*\((?:unqualified|miscellaneous|invalid)\)|miscellaneous\s*\(write[\s-]*in\)|not\s+assigned|scattered|scattering|all\s+others)$/iu;

const NAMED_WRITEIN_RE =
  /^(?:write[\s-]*in\s*[:–—-]\s*(?<nameA>.+)|(?<nameB>.+?)\s*\((?:write[\s-]*in|wi)\)\*?|w\/i\s*[:–—-]?\s*(?<nameC>.+))$/iu;

const PARTY_SUFFIX_RE =
  /^(?<name>.+?)\s*\((?<party>D|R|I|L|G|NP|DEM|REP|IND|LIB|GRN|NON|Democrat(?:ic)?|Republican|Libertarian|Independent|Non-?Partisan)\)\*?$/iu;

const PARTY_PREFIX_RE = /^(?<party>REP|DEM|LIB|IND|GRN|NP)\s+(?<name>.+)$/u;

const SKIP_REPORT_LINE_RE =
  /^(?:summary\s+results\s+report|election\s+summary(?:\s+report)?|statement\s+of\s+votes\s+cast|official\s+(?:results|summary|canvass|final|election\s+results)|certified\s+(?:official|final|canvass|results)|final\s+official|unofficial\s+(?:results|summary|canvass|election\s+results)|page\s+\d+(?:\s+of\s+\d+)?|run\s+time|run\s+date|printed\s+on|canvass\s+date|registered\s+voters|ballots?\s+cast|voter\s+turnout|turnout|number\s+of\s+precincts\b|precincts?\s+(?:reporting|reported|counted)|(?:\d+\s+of\s+\d+\s+|\d+\s+)precincts?\s+(?:reporting|reported|counted)\b|times\s+(?:cast|counted|blanked)|statistics|electionware|dominion\s+voting|hart\s+intercivic|(?:over|under)\s*votes?\s*$|cast\s+votes?\b)/iu;

const COLUMN_HEADER_RE =
  /^(?:(?:candidate|choice|party|total|vote\s*%|pct\.?|%|election|day|early|voting|absentee|mail(?:-in)?|provisional|in-person|polls?)(?:\s+|$))+$/iu;

const OVER_UNDER_VOTES_LINE_RE = /^(?:over|under)\s*votes?:?\s+([\d,]+)/iu;

const TITLE_TRAILING_STATS_RE =
  /\s+(?:registered\s+voters|ballots?\s+cast|voter\s+turnout|turnout|precincts?\s+(?:reporting|reported)|\d+\s+of\s+\d+\s+precincts?)\b.*$/iu;

function cleanContestHeadingLine(line: string): string {
  const withoutStats = line.replace(TITLE_TRAILING_STATS_RE, '').trim();
  const base = withoutStats !== '' ? withoutStats : line;
  // Delaware County PDFs sometimes print the exact same contest heading twice on one line.
  const words = base.split(/\s+/u);
  if (words.length >= 4 && words.length % 2 === 0) {
    const half = words.length / 2;
    const first = words.slice(0, half).join(' ');
    const second = words.slice(half).join(' ');
    if (first.toLowerCase() === second.toLowerCase()) {
      return first;
    }
  }
  return base;
}

const TOTAL_LINE_RE =
  /^(?:total\s+votes\s+cast|contest\s+totals?|total\s+votes|total)\s*[:–—-]?\s*([\d,]+)(?:\s+[\d.,%\s]+)?$/iu;

const DATE_BANNER_RE =
  /^(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},\s+\d{4}$/iu;

const ELECTION_BANNER_RE =
  /^(?:(?:official|certified|unofficial|final)\s+)?(?:(?:20\d{2}\s+)?(?:general|municipal|special)\s+election\b.*|(?:november|nov\.?)\s+7,?\s+2023\b.*)$/iu;

const VOTE_INT_TOKEN = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;
const PERCENT_TOKEN = /^\d{1,3}(?:\.\d+)?%$/u;

/** True when a ballot choice label is a non-candidate placeholder (such as "No Valid Petition Filed"). */
export function isOhNonCandidateLabel(label: string): boolean {
  const cleaned = cleanCell(label).replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return true;
  return OH_NON_CANDIDATE_LABEL_RE.test(cleaned);
}

/**
 * True when a 2023 contest heading explicitly declares a 2-year term or a short/unexpired term
 * ending on or before 2025-12-31 (which stood again in 2025 and is no longer in term).
 */
export function isOh2023ExpiredTermContest(contestName: string): boolean {
  const term = extractOhMiContestTerm(contestName);
  if (term === null) return false;
  if (term.endDate !== null && term.endDate <= '2025-12-31') return true;
  if (term.years !== null && term.years <= 2 && term.endDate === null) return true;
  return false;
}

/**
 * Returns the four-year term window (`2024-01-01` through `2027-12-31` for municipal/village
 * council, mayor, and township trustees; `2024-04-01` through `2028-03-31` for township fiscal
 * officers) for a 2023 Ohio local contest, or `null` when explicitly expired.
 */
export function oh2023LocalTermWindow(contestName: string): {
  readonly startDate: string;
  readonly endDate: string;
  readonly years: number;
} | null {
  if (isOh2023ExpiredTermContest(contestName)) return null;
  if (/\bfiscal\s+officer\b/iu.test(contestName) && /\b(?:township|twp)\b/iu.test(contestName)) {
    return OH_2023_FISCAL_OFFICER_TERM;
  }
  const term = extractOhMiContestTerm(contestName);
  if (term?.endDate !== null && term?.endDate !== undefined) {
    return {
      startDate: term.startDate ?? OH_2023_FOUR_YEAR_TERM.startDate,
      endDate: term.endDate,
      years: term.years ?? 4,
    };
  }
  return OH_2023_FOUR_YEAR_TERM;
}

// --- PDF extraction and parsing ------------------------------------------------------------------

type PdfGlyph = {
  readonly x: number;
  readonly y: number;
  readonly text: string;
};

function groupColumnLines(items: readonly PdfGlyph[]): string[] {
  const rows: { y: number; items: PdfGlyph[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const existing = rows.find((row) => Math.abs(row.y - item.y) <= 2.5);
    if (existing === undefined) {
      rows.push({ y: item.y, items: [item] });
    } else {
      existing.items.push(item);
    }
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) =>
      row.items
        .sort((a, b) => a.x - b.x)
        .map((item) => item.text)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
    .filter((line) => line !== '');
}

/**
 * Extracts ordered text lines from an Ohio county result PDF using `unpdf`.
 * For two-column layouts (Ashland, Brown, Meigs, Washington), splits each page along its horizontal
 * midpoint before reading left column top-to-bottom followed by right column top-to-bottom.
 */
export async function extractOhCountyPdfLines(
  raw: Uint8Array,
  layout: OhBoeCountyLayout = 'single_column',
): Promise<readonly string[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable PDF');
  }
  const lines: string[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const items: PdfGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const text = cleanCell(item.str);
      if (text === '') continue;
      items.push({ x, y, text });
    }
    if (items.length === 0) continue;
    if (layout === 'two_column') {
      const xs = items.map((i) => i.x);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const midX = minX + (maxX - minX) * 0.48;
      lines.push(...groupColumnLines(items.filter((i) => i.x < midX)));
      lines.push(...groupColumnLines(items.filter((i) => i.x >= midX)));
    } else {
      lines.push(...groupColumnLines(items));
    }
  }
  return lines;
}

function parseCandidateVoteLine(
  line: string,
): { readonly label: string; readonly votes: number } | null {
  const tokens = line.split(/\s+/u);
  if (tokens.length < 2) return null;
  let idx = tokens.length - 1;
  const trailing: { readonly kind: 'int' | 'pct'; readonly value: number }[] = [];
  while (idx >= 1) {
    const tok = tokens[idx];
    if (tok === undefined) break;
    if (PERCENT_TOKEN.test(tok)) {
      trailing.unshift({ kind: 'pct', value: Number(tok.slice(0, -1)) });
      idx -= 1;
      continue;
    }
    if (VOTE_INT_TOKEN.test(tok)) {
      trailing.unshift({ kind: 'int', value: Number(tok.replaceAll(',', '')) });
      idx -= 1;
      continue;
    }
    break;
  }
  const counts = trailing.filter((t) => t.kind === 'int').map((t) => t.value);
  if (counts.length === 0) return null;
  const label = tokens
    .slice(0, idx + 1)
    .join(' ')
    .replace(/:$/u, '')
    .trim();
  if (label === '' || /^\d+$/u.test(label)) return null;

  let votes: number;
  if (counts.length === 1) {
    votes = counts[0] ?? 0;
  } else {
    const first = counts[0] ?? 0;
    const last = counts.at(-1) ?? 0;
    const sumAfterFirst = counts.slice(1).reduce((a, b) => a + b, 0);
    const sumBeforeLast = counts.slice(0, -1).reduce((a, b) => a + b, 0);
    if (trailing[0]?.kind === 'int' && trailing[1]?.kind === 'pct') {
      votes = first;
    } else if (counts.length >= 3 && last === sumBeforeLast && first !== sumAfterFirst) {
      votes = last;
    } else {
      votes = first;
    }
  }
  return { label, votes };
}

function parseCandidateLabel(raw: string): {
  readonly kind: 'candidate' | 'aggregate_writein' | 'non_candidate';
  readonly name: string;
  readonly partyText: string | null;
  readonly writeIn: boolean;
} {
  const cleaned = cleanCell(raw).replace(/\s+/gu, ' ').trim();
  if (isOhNonCandidateLabel(cleaned)) {
    return { kind: 'non_candidate', name: cleaned, partyText: null, writeIn: false };
  }
  if (AGGREGATE_WRITEIN_RE.test(cleaned)) {
    return { kind: 'aggregate_writein', name: 'Write-In', partyText: null, writeIn: true };
  }
  const namedWi = NAMED_WRITEIN_RE.exec(cleaned);
  if (namedWi?.groups !== undefined) {
    const wiName = cleanCell(
      namedWi.groups['nameA'] ?? namedWi.groups['nameB'] ?? namedWi.groups['nameC'] ?? '',
    );
    if (wiName === '' || isOhNonCandidateLabel(wiName) || looksPersonal(wiName)) {
      return { kind: 'non_candidate', name: wiName, partyText: null, writeIn: true };
    }
    return { kind: 'candidate', name: wiName, partyText: null, writeIn: true };
  }
  let name = cleaned;
  let partyText: string | null = null;
  const suffix = PARTY_SUFFIX_RE.exec(name);
  if (suffix?.groups?.['name'] !== undefined) {
    name = cleanCell(suffix.groups['name']);
    const party = normalizePartyCode(suffix.groups['party']);
    partyText = party === 'NP' ? null : party;
  } else {
    const prefix = PARTY_PREFIX_RE.exec(name);
    if (prefix?.groups?.['name'] !== undefined) {
      name = cleanCell(prefix.groups['name']);
      const party = normalizePartyCode(prefix.groups['party']);
      partyText = party === 'NP' ? null : party;
    }
  }
  if (isOhNonCandidateLabel(name) || looksPersonal(name)) {
    return { kind: 'non_candidate', name, partyText: null, writeIn: false };
  }
  return { kind: 'candidate', name, partyText, writeIn: false };
}

export type OhCountyDroppedContest = {
  readonly contestName: string;
  readonly reason: 'total_mismatch' | 'missing_printed_total';
  readonly printedTotal: number | null;
  readonly sumVotes: number;
  readonly residual: number;
};

export type OhCountyParseResult = {
  readonly official: boolean;
  readonly electionLabel: string | null;
  readonly tallies: readonly ContestTally[];
  readonly skippedIssues: number;
  readonly skippedNonCandidates: number;
  readonly deduplicatedContests: number;
  readonly failedTotalCheck: number;
  readonly droppedContests: readonly OhCountyDroppedContest[];
  readonly usedOcr?: boolean;
};

/**
 * Parses extracted lines from an Ohio county election summary PDF into canonical `ContestTally`
 * records. Enforces unofficial/election-night guards, skips ballot levies/issues, rejects
 * `"No Valid Petition Filed"` placeholders, deduplicates repeated report copies, and verifies
 * candidate sums against printed contest totals (accounting for over/under votes when printed).
 */
export function parseOhCountyPdfLines(
  rawLines: readonly string[],
  opts: {
    readonly county: string;
    readonly electionLabel?: string | null | undefined;
    readonly electionNightOnly?: boolean | undefined;
    /** When true (required for OCR scans), drops any contest lacking a verified printed total. */
    readonly requirePrintedTotal?: boolean | undefined;
    /** Optional structured logger callback invoked whenever a contest fails total verification. */
    readonly onDroppedContest?: ((dropped: OhCountyDroppedContest) => void) | undefined;
  },
): OhCountyParseResult {
  const lines = rawLines
    .map((line) => cleanCell(line).replace(/\s+/gu, ' ').trim())
    .filter((line) => line !== '');
  if (lines.length === 0) {
    return {
      official: false,
      electionLabel: opts.electionLabel ?? null,
      tallies: [],
      skippedIssues: 0,
      skippedNonCandidates: 0,
      deduplicatedContests: 0,
      failedTotalCheck: 0,
      droppedContests: [],
    };
  }

  const cert = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: true,
  });
  const official = opts.electionNightOnly === true ? false : cert.accepted && cert.certified;
  const electionLabel = opts.electionLabel ?? 'November 7, 2023 General Election';

  const tallies: ContestTally[] = [];
  const droppedContests: OhCountyDroppedContest[] = [];
  const seenSignatures = new Set<string>();
  let skippedIssues = 0;
  let skippedNonCandidates = 0;
  let deduplicatedContests = 0;
  let failedTotalCheck = 0;

  let currentTitle: string | null = null;
  let currentMagnitude: number | null = null;
  let awaitingCandidates = false;
  let rawEntries: {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[] = [];
  let rawChoiceLabels: string[] = [];
  let writeInTotal = 0;
  let printedTotal: number | null = null;
  let residual = 0;

  const reset = (): void => {
    currentTitle = null;
    currentMagnitude = null;
    awaitingCandidates = false;
    rawEntries = [];
    rawChoiceLabels = [];
    writeInTotal = 0;
    printedTotal = null;
    residual = 0;
  };

  const recordDrop = (
    contestName: string,
    reason: OhCountyDroppedContest['reason'],
    sumVotes: number,
  ): void => {
    failedTotalCheck += 1;
    const dropped: OhCountyDroppedContest = {
      contestName,
      reason,
      printedTotal,
      sumVotes,
      residual,
    };
    droppedContests.push(dropped);
    opts.onDroppedContest?.(dropped);
  };

  const flush = (): void => {
    if (currentTitle === null || (rawChoiceLabels.length === 0 && writeInTotal === 0)) {
      reset();
      return;
    }
    const strippedTitle = cleanContestHeadingLine(stripVoteForClause(currentTitle));
    const cleanTitle = cleanCanvassContestTitle(strippedTitle);
    if (cleanTitle === '') {
      reset();
      return;
    }
    const isBallotIssue =
      BALLOT_ISSUE_TITLE_RE.test(cleanTitle) ||
      (rawChoiceLabels.length > 0 &&
        rawChoiceLabels.every((choice) => BALLOT_ISSUE_CHOICE_RE.test(choice)));
    if (isBallotIssue) {
      skippedIssues += 1;
      reset();
      return;
    }

    const sumVotes = rawEntries.reduce((sum, entry) => sum + entry.votes, 0) + writeInTotal;
    if (opts.requirePrintedTotal === true && printedTotal === null) {
      recordDrop(cleanTitle, 'missing_printed_total', sumVotes);
      reset();
      return;
    }
    if (
      printedTotal !== null &&
      printedTotal !== sumVotes &&
      printedTotal !== sumVotes + residual
    ) {
      recordDrop(cleanTitle, 'total_mismatch', sumVotes);
      reset();
      return;
    }

    if (rawEntries.length === 0 && writeInTotal === 0) {
      reset();
      return;
    }

    const acc = new ContestAccumulator(cleanTitle, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    for (const entry of rawEntries) {
      acc.add({
        choice: entry.name,
        namedWriteIn: entry.writeIn ? entry.name : null,
        partyText: entry.partyText,
        votes: entry.votes,
        place: opts.county,
        magnitude: currentMagnitude,
      });
    }
    if (writeInTotal > 0) {
      acc.add({
        choice: 'Write-In',
        namedWriteIn: null,
        partyText: null,
        votes: writeInTotal,
        place: opts.county,
        magnitude: currentMagnitude,
      });
    }

    const tally = acc.tally(SOURCE_ID, opts.county);
    const sig = [
      tally.contestName.toLowerCase(),
      String(tally.magnitude ?? ''),
      tally.candidates.map((c) => `${c.name.toLowerCase()}:${String(c.votes)}`).join(','),
      String(tally.writeInTotal),
    ].join('|');
    if (seenSignatures.has(sig)) {
      deduplicatedContests += 1;
    } else {
      seenSignatures.add(sig);
      tallies.push(tally);
    }
    reset();
  };

  for (const line of lines) {
    const uv = OVER_UNDER_VOTES_LINE_RE.exec(line);
    if (uv?.[1] !== undefined && rawChoiceLabels.length > 0) {
      residual += Number(uv[1].replaceAll(',', ''));
      continue;
    }
    if (
      /^(?:(?:number of precincts|precincts reporting)\b|(?:over|under) ?votes?\s*$)/iu.test(
        line,
      ) ||
      SKIP_REPORT_LINE_RE.test(line) ||
      COLUMN_HEADER_RE.test(line) ||
      DATE_BANNER_RE.test(line) ||
      ELECTION_BANNER_RE.test(line) ||
      isCanvassTitleNoiseLine(line)
    ) {
      continue;
    }

    const totalMatch = TOTAL_LINE_RE.exec(line);
    if (totalMatch?.[1] !== undefined) {
      if (currentTitle !== null && (rawChoiceLabels.length > 0 || writeInTotal > 0)) {
        printedTotal = Number(totalMatch[1].replaceAll(',', ''));
        flush();
      }
      continue;
    }

    const voteFor = parseVoteFor(line);
    if (voteFor !== null) {
      const stripped = cleanContestHeadingLine(stripVoteForClause(line));
      if (stripped !== '' && (rawChoiceLabels.length > 0 || writeInTotal > 0)) {
        flush();
      }
      if (stripped !== '') {
        currentTitle = stripped;
      }
      currentMagnitude = voteFor;
      awaitingCandidates = true;
      continue;
    }

    if (currentTitle !== null) {
      const parsedVote = parseCandidateVoteLine(line);
      if (parsedVote !== null && (awaitingCandidates || rawChoiceLabels.length > 0)) {
        rawChoiceLabels.push(parsedVote.label);
        if (BALLOT_ISSUE_CHOICE_RE.test(parsedVote.label)) {
          awaitingCandidates = true;
          continue;
        }
        const classified = parseCandidateLabel(parsedVote.label);
        if (classified.kind === 'non_candidate') {
          skippedNonCandidates += 1;
          awaitingCandidates = true;
          continue;
        }
        if (classified.kind === 'aggregate_writein') {
          writeInTotal += parsedVote.votes;
          awaitingCandidates = true;
          continue;
        }
        rawEntries.push({
          name: classified.name,
          partyText: classified.partyText,
          votes: parsedVote.votes,
          writeIn: classified.writeIn,
        });
        awaitingCandidates = true;
        continue;
      }
    }

    if (rawChoiceLabels.length > 0 || writeInTotal > 0) {
      flush();
    }
    // Vote For N was read and no candidate followed yet: keep the office heading instead of
    // replacing it with a table header line (e.g. "1 precincts reported out of 1 total", "Day").
    if (
      currentTitle !== null &&
      currentMagnitude !== null &&
      rawChoiceLabels.length === 0 &&
      writeInTotal === 0
    ) {
      continue;
    }
    if (line.length >= 3 && line.length <= 180 && !/^\d[\d,.\s%]*$/u.test(line)) {
      currentTitle = cleanContestHeadingLine(line);
      currentMagnitude = parseVoteFor(line);
      awaitingCandidates = true;
    }
  }
  flush();

  return {
    official,
    electionLabel,
    tallies: sortTallies(tallies),
    skippedIssues,
    skippedNonCandidates,
    deduplicatedContests,
    failedTotalCheck,
    droppedContests,
  };
}

/**
 * Parses raw bytes of an Ohio county result PDF into canonical `ContestTally` records.
 * When `ocrFallback` is enabled and text extraction yields zero lines (scanned PDF), falls back
 * to `pdftoppm` + `tesseract` OCR with strict printed-total verification (`requirePrintedTotal`).
 */
export async function parseOhCountyPdf(
  raw: Uint8Array,
  opts: {
    readonly county: string;
    readonly layout?: OhBoeCountyLayout | undefined;
    readonly electionLabel?: string | null | undefined;
    readonly electionNightOnly?: boolean | undefined;
    readonly requirePrintedTotal?: boolean | undefined;
    readonly ocrFallback?: boolean | undefined;
    readonly ocrOptions?: OhPdfOcrOptions | undefined;
    readonly onDroppedContest?: ((dropped: OhCountyDroppedContest) => void) | undefined;
  },
): Promise<OhCountyParseResult> {
  const lines = await extractOhCountyPdfLines(raw, opts.layout ?? 'single_column');
  if (lines.length === 0 && opts.ocrFallback === true) {
    const ocrLines = await ocrOhCountyPdfLines(raw, opts.ocrOptions);
    const result = parseOhCountyPdfLines(ocrLines, {
      county: opts.county,
      electionLabel: opts.electionLabel,
      electionNightOnly: opts.electionNightOnly,
      requirePrintedTotal: true,
      onDroppedContest: opts.onDroppedContest,
    });
    return { ...result, usedOcr: true };
  }
  return parseOhCountyPdfLines(lines, {
    county: opts.county,
    electionLabel: opts.electionLabel,
    electionNightOnly: opts.electionNightOnly,
    requirePrintedTotal: opts.requirePrintedTotal,
    onDroppedContest: opts.onDroppedContest,
  });
}

// --- SmartResults XML parsing for Ohio live-results counties -------------------------------------

/**
 * Parses an Ohio county SmartResults XML (`liveresults.boe.ohio.gov/ENR/.../summary_<n>.xml`)
 * into canonical county-scoped `ContestTally` records. Filters ballot issues and Ohio
 * non-candidate placeholders (`"No Valid Petition Filed"`), and forces `official = false` on
 * election-night snapshots (Cuyahoga and Lucas).
 */
export function parseOhCountySmartResultsXml(
  raw: Uint8Array | string,
  opts: {
    readonly county: string;
    readonly electionNightOnly?: boolean | undefined;
  },
): OhCountyParseResult {
  const parsed = parseSmartResultsXml(raw, { jurisdiction: opts.county, requireOfficial: false });
  const electionLabel = parsed.electionName ?? 'November 7, 2023 General Election';
  const official = opts.electionNightOnly === true ? false : parsed.isOfficial;

  const tallies: ContestTally[] = [];
  let skippedIssues = 0;
  let skippedNonCandidates = 0;

  for (const rawTally of parsed.tallies) {
    const cleanTitle = stripVoteForClause(rawTally.contestName);
    const allChoices = rawTally.candidates.map((c) => c.name);
    if (
      BALLOT_ISSUE_TITLE_RE.test(cleanTitle) ||
      (allChoices.length > 0 && allChoices.every((name) => BALLOT_ISSUE_CHOICE_RE.test(name)))
    ) {
      skippedIssues += 1;
      continue;
    }

    const acc = new ContestAccumulator(cleanTitle, {
      districtText: rawTally.districtText,
      partyText: rawTally.partyText,
      electionLabel,
    });
    const magnitude = rawTally.magnitude ?? parseVoteFor(rawTally.contestName);

    let extraWriteIns = rawTally.writeInTotal;
    for (const candidate of rawTally.candidates) {
      const classified = parseCandidateLabel(candidate.name);
      if (classified.kind === 'non_candidate') {
        skippedNonCandidates += 1;
        continue;
      }
      if (classified.kind === 'aggregate_writein') {
        extraWriteIns += candidate.votes;
        continue;
      }
      acc.add({
        choice: classified.name,
        namedWriteIn: candidate.writeIn || classified.writeIn ? classified.name : null,
        partyText: candidate.partyText ?? classified.partyText,
        votes: candidate.votes,
        place: opts.county,
        magnitude,
      });
    }
    if (extraWriteIns > 0) {
      acc.add({
        choice: 'Write-In',
        namedWriteIn: null,
        partyText: null,
        votes: extraWriteIns,
        place: opts.county,
        magnitude,
      });
    }
    if (acc.candidates.size === 0 && acc.writeInTotal === 0) {
      continue;
    }
    tallies.push(acc.tally(SOURCE_ID, opts.county));
  }

  return {
    official,
    electionLabel,
    tallies: sortTallies(tallies),
    skippedIssues,
    skippedNonCandidates,
    deduplicatedContests: 0,
    failedTotalCheck: 0,
    droppedContests: [],
  };
}

// --- County-scoped Ohio municipal & township contest resolver ------------------------------------

const OH_COUNTY_LOCAL_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'mayor',
  'city-council',
  'city-officer',
  'township-board',
  'township-officer',
]);

/**
 * Resolves county-scoped Ohio municipal council, mayor, village, and township trustee/fiscal
 * officer contests strictly within the reporting county (`countyGeoids.includes(countyFips)`).
 *
 * - Refuses contests with no ballot candidate (write-in-only or zero-candidate).
 * - Refuses statewide, congressional, legislative, judicial, and out-of-county units.
 * - Disambiguates identically named Ohio townships and villages by reporting county.
 * - Allows multi-county municipalities (such as College Corner, Loveland, and Minerva) to resolve
 *   for each participating county so the runner's `CrossCountyContestAggregator` sums all counties
 *   and withholds any incomplete single-county slice.
 * - Drops 2023 contests that explicitly specify expired 2-year or pre-2026 terms.
 */
export function resolveOhCounty(
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext,
): ResolvedResultContest | null {
  if (
    parse.state !== 'OH' ||
    source.id !== SOURCE_ID ||
    source.severalPerDate !== true ||
    source.countyScoped !== true ||
    electionDate > parse.today
  ) {
    return null;
  }
  if (!tally.candidates.some((candidate) => !candidate.writeIn)) {
    return null;
  }
  if (electionDate === OH_2023_ELECTION_DATE && isOh2023ExpiredTermContest(tally.contestName)) {
    return null;
  }

  const countyFips = siteCountyFips(tally.jurisdictionText, inventory.units);
  if (countyFips === null || !/^39\d{3}$/u.test(countyFips)) {
    return null;
  }

  const allowedUnitKeys = new Set<string>();
  for (const unit of inventory.units) {
    if (
      unit.active &&
      (unit.kind === 'city' || unit.kind === 'township') &&
      unit.countyGeoids.includes(countyFips)
    ) {
      allowedUnitKeys.add(unit.key);
    }
  }
  if (allowedUnitKeys.size === 0) {
    return null;
  }

  const scopedParse: ParseContext = {
    ...parse,
    jurisdictions: parse.jurisdictions.filter((unit) => allowedUnitKeys.has(unit.key)),
    offices: parse.offices.filter(
      (office) =>
        !office.placeholder &&
        allowedUnitKeys.has(office.jurisdictionKey) &&
        OH_COUNTY_LOCAL_OFFICE_TYPES.has(office.officeTypeId),
    ),
  };

  const row = contestRow('OH', tally, electionDate, sourceUrl);
  const officeSlug = resolveOh(row, scopedParse);
  if (officeSlug === null) {
    return null;
  }

  const calendar = parse.elections.filter(
    (election) => election.officeSlug === officeSlug && election.date === electionDate,
  );
  const chosen = calendar.length === 1 ? calendar[0] : calendar.find((e) => e.party === null);
  if (chosen !== undefined) {
    return {
      officeSlug,
      kind: chosen.kind,
      party: chosen.party,
      electionKey: chosen.key,
    };
  }
  const kind = kindFromSource('OH', tally, electionDate, parse, source.id);
  if (kind === null) {
    return null;
  }
  return {
    officeSlug,
    kind,
    party: null,
    electionKey: null,
  };
}

// --- StateResultsSource registration -------------------------------------------------------------

function looksLikeXml(raw: Uint8Array): boolean {
  const preview = stripBom(decodeText(raw.subarray(0, 256))).trimStart();
  return preview.startsWith('<');
}

export const ohCountyResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'OH',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  expectedExportUrls(date: string): readonly string[] {
    if (date !== OH_2023_ELECTION_DATE) return [];
    return OH_2023_ACTIVE_COUNTY_SOURCES.map((entry) => entry.url);
  },

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve([OH_2023_ELECTION_DATE]);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (date !== OH_2023_ELECTION_DATE) return null;
    let first: StoredExport | null = null;
    for (const entry of OH_2023_ACTIVE_COUNTY_SOURCES) {
      try {
        const stored = await downloadExport(ctx, ohCountyResults, {
          date,
          url: entry.url,
          fileName: oh2023CountyFileName(entry),
          previous,
        });
        first ??= stored;
      } catch (error) {
        if (!(error instanceof ResultsFetchError)) throw error;
        ctx.log.warn('results_export.county_fetch_failed', {
          state: 'OH',
          source: SOURCE_ID,
          countyFips: entry.countyFips,
        });
      }
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const entry = oh2023CountyByStored(stored);
    if (entry === null) {
      throw new ResultsFormatError(SOURCE_ID, 'cannot determine Ohio county for stored export');
    }
    if (entry.skipReason !== undefined) {
      return [];
    }
    if (entry.format === 'smartresults_xml') {
      return parseOhCountySmartResultsXml(raw, {
        county: entry.county,
        electionNightOnly: entry.electionNightOnly,
      }).tallies;
    }
    return (
      await parseOhCountyPdf(raw, {
        county: entry.county,
        layout: entry.layout,
        electionNightOnly: entry.electionNightOnly,
      })
    ).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    const entry = oh2023CountyByStored(stored);
    if (entry === null || entry.skipReason !== undefined || entry.electionNightOnly === true) {
      return false;
    }
    try {
      if (entry.format === 'smartresults_xml') {
        return parseOhCountySmartResultsXml(raw, {
          county: entry.county,
          electionNightOnly: false,
        }).official;
      }
      return (
        await parseOhCountyPdf(raw, {
          county: entry.county,
          layout: entry.layout,
          electionNightOnly: false,
        })
      ).official;
    } catch {
      return false;
    }
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    if (looksLikeXml(raw)) {
      return parseOhCountySmartResultsXml(raw, { county: 'Ohio County' }).tallies;
    }
    return (await parseOhCountyPdf(raw, { county: 'Ohio County' })).tallies;
  },
};

export const SOURCE: StateResultsSource = ohCountyResults;
