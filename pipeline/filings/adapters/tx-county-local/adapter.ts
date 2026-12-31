// Texas shared county local election pages adapter (`tx-county-local`, DN-51):
// covers the shared Texas county election page layout with headings/folders by election day and
// local political subdivision (school districts, cities, hospital districts, water districts),
// including Angelina (`050127`), Wilson (`05.01.27 Local`), and 27+ other counties on the shared
// `/page/<county>.Elections` layout.
//
// Document classification and privacy rules:
// 1. `Certificate of Unopposed Candidates` / `Order of Cancellation` documents are parsed
//    separately with unopposed status cleanly recorded (`status: 'qualified'` + `unopposedContests`).
// 2. `Notice of Drawing` (for a place on the ballot) and filing-deadline / order-of-election
//    notices that name no candidates are explicitly ignored.
// 3. All personal addresses, PO boxes, phones, and emails are stripped immediately in memory and
//    checked against `looksPersonal`.
// 4. Election dates are read from each folder/heading/document (`050127`, `05.01.27 Local`,
//    `May 1, 2027`, etc.) so prior-cycle documents are never misfiled as 2027.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { PdfUnreadable, extractPdfText } from '../../../crawlers/text-pdf.ts';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const TX_COUNTY_LOCAL_SOURCE_ID = 'tx-county-local';
export const TX_STATE = 'TX';

const PDF_MAX_BYTES = 20_000_000;
const BOM = String.fromCharCode(0xfeff);

export type TxCountyLocalSourceSpec = {
  readonly key: string;
  readonly countyName: string;
  readonly electionPageUrl: string;
  readonly allowedHosts: readonly string[];
};

/** 29 verified Texas counties publishing local school/city/district election papers by heading/folder. */
export const TX_COUNTY_LOCAL_SOURCES: readonly TxCountyLocalSourceSpec[] = [
  {
    key: 'angelina',
    countyName: 'Angelina County',
    electionPageUrl: 'https://angelinacounty.net/elections/',
    allowedHosts: ['angelinacounty.net', 'www.angelinacounty.net'],
  },
  {
    key: 'archer',
    countyName: 'Archer County',
    electionPageUrl: 'https://www.co.archer.tx.us/page/archer.Elections',
    allowedHosts: ['www.co.archer.tx.us', 'co.archer.tx.us'],
  },
  {
    key: 'brewster',
    countyName: 'Brewster County',
    electionPageUrl: 'https://www.brewstercounty.gov/page/Elections.candidate.filings',
    allowedHosts: ['www.brewstercounty.gov', 'brewstercounty.gov'],
  },
  {
    key: 'caldwell',
    countyName: 'Caldwell County',
    electionPageUrl: 'https://www.co.caldwell.tx.us/page/ElectionsOffice',
    allowedHosts: ['www.co.caldwell.tx.us', 'co.caldwell.tx.us'],
  },
  {
    key: 'cooke',
    countyName: 'Cooke County',
    electionPageUrl: 'https://www.co.cooke.tx.us/page/cooke.Elections',
    allowedHosts: ['www.co.cooke.tx.us', 'co.cooke.tx.us'],
  },
  {
    key: 'crane',
    countyName: 'Crane County',
    electionPageUrl: 'https://www.co.crane.tx.us/page/crane.Elections',
    allowedHosts: ['www.co.crane.tx.us', 'co.crane.tx.us'],
  },
  {
    key: 'fannin',
    countyName: 'Fannin County',
    electionPageUrl: 'https://www.co.fannin.tx.us/page/fannin.Elections',
    allowedHosts: ['www.co.fannin.tx.us', 'co.fannin.tx.us'],
  },
  {
    key: 'fayette',
    countyName: 'Fayette County',
    electionPageUrl: 'https://www.co.fayette.tx.us/page/fayette.Elections',
    allowedHosts: ['www.co.fayette.tx.us', 'co.fayette.tx.us'],
  },
  {
    key: 'goliad',
    countyName: 'Goliad County',
    electionPageUrl: 'https://www.co.goliad.tx.us/page/goliad.Elections',
    allowedHosts: ['www.co.goliad.tx.us', 'co.goliad.tx.us'],
  },
  {
    key: 'hill',
    countyName: 'Hill County',
    electionPageUrl: 'https://www.co.hill.tx.us/page/hill.Elections',
    allowedHosts: ['www.co.hill.tx.us', 'co.hill.tx.us'],
  },
  {
    key: 'houston',
    countyName: 'Houston County',
    electionPageUrl: 'https://www.co.houston.tx.us/page/houston.Elections',
    allowedHosts: ['www.co.houston.tx.us', 'co.houston.tx.us'],
  },
  {
    key: 'hunt',
    countyName: 'Hunt County',
    electionPageUrl: 'https://www.huntcounty.net/page/electionnotices',
    allowedHosts: ['www.huntcounty.net', 'huntcounty.net'],
  },
  {
    key: 'jasper',
    countyName: 'Jasper County',
    electionPageUrl: 'https://www.co.jasper.tx.us/page/Elections',
    allowedHosts: ['www.co.jasper.tx.us', 'co.jasper.tx.us'],
  },
  {
    key: 'lavaca',
    countyName: 'Lavaca County',
    electionPageUrl: 'https://www.co.lavaca.tx.us/page/Elections',
    allowedHosts: ['www.co.lavaca.tx.us', 'co.lavaca.tx.us'],
  },
  {
    key: 'leon',
    countyName: 'Leon County',
    electionPageUrl: 'https://www.co.leon.tx.us/page/leon.Elections',
    allowedHosts: ['www.co.leon.tx.us', 'co.leon.tx.us'],
  },
  {
    key: 'liberty',
    countyName: 'Liberty County',
    electionPageUrl: 'https://www.libertycountytx.gov/page/elections',
    allowedHosts: ['www.libertycountytx.gov', 'libertycountytx.gov'],
  },
  {
    key: 'medina',
    countyName: 'Medina County',
    electionPageUrl: 'https://www.medinatx.gov/page/Elections',
    allowedHosts: ['www.medinatx.gov', 'medinatx.gov'],
  },
  {
    key: 'nolan',
    countyName: 'Nolan County',
    electionPageUrl: 'https://www.co.nolan.tx.us/page/nolan.Elections',
    allowedHosts: ['www.co.nolan.tx.us', 'co.nolan.tx.us'],
  },
  {
    key: 'ochiltree',
    countyName: 'Ochiltree County',
    electionPageUrl: 'https://www.co.ochiltree.tx.us/page/Elections',
    allowedHosts: ['www.co.ochiltree.tx.us', 'co.ochiltree.tx.us'],
  },
  {
    key: 'palo-pinto',
    countyName: 'Palo Pinto County',
    electionPageUrl: 'https://www.co.palo-pinto.tx.us/page/2027%20Elections',
    allowedHosts: ['www.co.palo-pinto.tx.us', 'co.palo-pinto.tx.us'],
  },
  {
    key: 'runnels',
    countyName: 'Runnels County',
    electionPageUrl: 'https://www.runnelscounty.org/page/runnels.Elections',
    allowedHosts: ['www.runnelscounty.org', 'runnelscounty.org'],
  },
  {
    key: 'rusk',
    countyName: 'Rusk County',
    electionPageUrl: 'https://www.ruskcountytx.gov/page/Elections',
    allowedHosts: ['www.ruskcountytx.gov', 'ruskcountytx.gov'],
  },
  {
    key: 'shelby',
    countyName: 'Shelby County',
    electionPageUrl: 'https://www.co.shelby.tx.us/page/shelby.Elections',
    allowedHosts: ['www.co.shelby.tx.us', 'co.shelby.tx.us'],
  },
  {
    key: 'tarrant',
    countyName: 'Tarrant County',
    electionPageUrl:
      'https://www.tarrantcountytx.gov/en/elections/current-election-information.html',
    allowedHosts: ['www.tarrantcountytx.gov', 'tarrantcountytx.gov'],
  },
  {
    key: 'tyler',
    countyName: 'Tyler County',
    electionPageUrl: 'https://www.co.tyler.tx.us/page/tyler.ElectionInformation',
    allowedHosts: ['www.co.tyler.tx.us', 'co.tyler.tx.us'],
  },
  {
    key: 'van-zandt',
    countyName: 'Van Zandt County',
    electionPageUrl: 'https://www.vanzandtcounty.org/page/vanzandt.Elections',
    allowedHosts: ['www.vanzandtcounty.org', 'vanzandtcounty.org'],
  },
  {
    key: 'waller',
    countyName: 'Waller County',
    electionPageUrl: 'https://www.co.waller.tx.us/page/Elections.current',
    allowedHosts: ['www.co.waller.tx.us', 'co.waller.tx.us'],
  },
  {
    key: 'wilson',
    countyName: 'Wilson County',
    electionPageUrl: 'https://www.wilsoncountytx.gov/page/Elections',
    allowedHosts: ['www.wilsoncountytx.gov', 'wilsoncountytx.gov'],
  },
  {
    key: 'wise',
    countyName: 'Wise County',
    electionPageUrl: 'https://www.co.wise.tx.us/315/Elections',
    allowedHosts: ['www.co.wise.tx.us', 'co.wise.tx.us'],
  },
];

export type TxDocumentKind =
  'unopposed_certificate' | 'candidate_list' | 'notice_of_drawing' | 'ignored_notice';

export type TxDiscoveredDocument = {
  readonly url: string;
  readonly label: string;
  readonly entityName: string | null;
  readonly electionDate: string;
  readonly docKind: TxDocumentKind;
};

export const TX_COUNTY_LOCAL_COLUMNS: readonly string[] = [
  'County',
  'Entity',
  'SourceUrl',
  'ElectionDate',
  'DocKind',
  'OfficeText',
  'CandidateName',
  'Unopposed',
];

const COLUMN = {
  county: 0,
  entity: 1,
  sourceUrl: 2,
  electionDate: 3,
  docKind: 4,
  officeText: 5,
  candidateName: 6,
  unopposed: 7,
} as const;

export type TxCountyLocalRawRecord = {
  readonly county: string;
  readonly entity: string;
  readonly sourceUrl: string;
  readonly electionDate: string;
  readonly docKind: 'unopposed_certificate' | 'candidate_list';
  readonly officeText: string;
  readonly candidateName: string;
  readonly unopposed: boolean;
};

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/gu;
const STREET_TAIL_RE =
  /(?:,?\s+(?:\d{1,6}\s+[A-Za-z0-9.'# -]+?\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Blvd|Boulevard|Cir(?:cle)?|Way|Pl(?:ace)?|Trl|Trail|Pkwy|Parkway|Hwy|Highway|FM\s*\d+|CR\s*\d+|Route|Rt)\b.*|P\.?\s*O\.?\s*Box\s+\d+.*))$/iu;
const TX_CITY_ZIP_TAIL_RE = /,?\s+[A-Za-z .'-]+,\s*(?:TX|Texas)\s+\d{5}(?:-\d{4})?.*$/iu;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

const OFFICE_LINE_RE =
  /\b(?:mayor|city\s+council|alderman|alderperson|councilmember|council\s+member|trustee|board\s+of\s+trustees|place\s+\d+|district\s+\d+|position\s+\d+|director|commissioner|school\s+board|hospital\s+district|water\s+district|mud\b|esd\b|isd\b|at[\s-]large)\b/iu;
const PROSE_BOILERPLATE_RE =
  /\b(?:whereas|therefore|hereby|ordered|carried|motion|discussion|scheduled|following|section|chapter|texas\s+election|receipt\s+of|aye|nay|resolution|presiding|authority|pursuant|amended)\b/iu;
const NOISE_LINE_RE =
  /^(?:page\s+\d+|certificate\s+of\s+unopposed|certification\s+of\s+unopposed|order\s+of\s+cancellation|notice\s+of\s+drawing|to\s+the\s+presiding\s+officer|as\s+the\s+authority\s+responsible|hereby\s+certif(?:y|ies)|election\s+date|date\s+of\s+election|candidate\s+name|office\s+sought|signature\s+of|secretary|presiding\s+officer|state\s+of\s+texas|county\s+of\s+)/iu;

function looksLikeTxCandidateName(name: string): boolean {
  if (name === '' || name.length > 60 || looksPersonal(name)) return false;
  if (/[0-9":;/?*\\]/u.test(name)) return false;
  if (PROSE_BOILERPLATE_RE.test(name)) return false;
  const words = name.split(/\s+/u).filter(Boolean);
  if (words.length < 2 || words.length > 6) return false;
  return /^[A-Za-zÀ-ÿ]/u.test(name);
}

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function validIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

/** Strips emails, phones, and street/ZIP tails from an office heading without truncating columns. */
function stripTxOfficePersonalData(raw: string): string {
  return clean(
    raw
      .replace(EMAIL_RE, '')
      .replace(PHONE_RE, '')
      .replace(STREET_TAIL_RE, '')
      .replace(TX_CITY_ZIP_TAIL_RE, ''),
  )
    .replace(/^[,;|:\-–—\s]+|[,;|]+$/gu, '')
    .trim();
}

/** Strips personal addresses, PO boxes, city/state/ZIP tails, emails, and phones in memory. */
export function stripTxPersonalData(raw: string): string {
  let out = raw.replace(EMAIL_RE, '').replace(PHONE_RE, '');
  out = out.replace(STREET_TAIL_RE, '');
  out = out.replace(TX_CITY_ZIP_TAIL_RE, '');
  const segments = out
    .split(/\t|\s{3,}/u)
    .map(clean)
    .filter((seg) => seg !== '' && !looksPersonal(seg));
  return clean(segments[0] ?? out)
    .replace(/[,;|]+$/u, '')
    .trim();
}

/**
 * Extracts a Texas election date from a folder name, heading, or document text:
 * - Angelina folder `/050127/` -> `2027-05-01`
 * - Wilson heading `05.01.27 Local` -> `2027-05-01`
 * - Full dates `May 1, 2027`, `November 2, 2027`, `05/01/2027`, `2027-05-01`
 */
export function extractTxElectionDate(text: string, url = ''): string | null {
  const hay = `${text} ${decodeURIComponent(url)}`;

  // 1. ISO date YYYY-MM-DD
  const isoMatch = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(hay);
  if (isoMatch !== null) {
    const iso = validIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (iso !== null) return iso;
  }

  // 2. Named month date (May 1, 2027 / November 2, 2027)
  const named =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      hay,
    );
  if (named !== null) {
    const month = MONTHS[(named[1] ?? '').toLowerCase()];
    if (month !== undefined) {
      const iso = validIsoDate(Number(named[3]), month, Number(named[2]));
      if (iso !== null) return iso;
    }
  }

  // 3. Dotted/slashed/hyphenated MM.DD.YY or MM/DD/YYYY (e.g. Wilson `05.01.27 Local`)
  const dotted = /\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/u.exec(hay);
  if (dotted !== null) {
    const rawYear = Number(dotted[3]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    const iso = validIsoDate(year, Number(dotted[1]), Number(dotted[2]));
    if (iso !== null) return iso;
  }

  // 4. Compact 6-digit folder code MMDDYY (e.g. Angelina `/pdf/2027/050127/`)
  const folderSix = /(?:^|[/\s_-])(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(\d{2})(?:[/\s_.-]|$)/u.exec(
    hay,
  );
  if (folderSix !== null) {
    const year = 2000 + Number(folderSix[3]);
    const iso = validIsoDate(year, Number(folderSix[1]), Number(folderSix[2]));
    if (iso !== null) return iso;
  }

  return null;
}

/**
 * Classifies a Texas local election document by its link label, URL, and optional extracted text:
 * - `Certificate of Unopposed Candidates` / `Order of Cancellation` -> `'unopposed_certificate'`
 * - `Notice of Drawing` (for ballot order, no candidate list) -> `'notice_of_drawing'` (ignored!)
 * - `Candidate List`, `Candidates Filed`, `Write-In`, `Sample Ballot` -> `'candidate_list'`
 * - Filing-deadline notices, orders of election, early-voting schedules -> `'ignored_notice'`
 */
export function classifyTxDocument(label: string, url: string, bodySample = ''): TxDocumentKind {
  const hay = `${label} ${decodeURIComponent(url)} ${bodySample.slice(0, 600)}`;
  if (
    /\b(?:notice\s+of\s+drawing|ballot\s+position\s+drawing|drawing\s+for\s+(?:a\s+)?place\s+on\s+the\s+ballot)\b/iu.test(
      hay,
    )
  ) {
    return 'notice_of_drawing';
  }
  if (
    /\b(?:certific(?:ate|ation)\s+of\s+unopposed|unopposed\s+candidates?|order\s+of\s+cancellation|cancell(?:ed|ation)\s+election)\b/iu.test(
      hay,
    )
  ) {
    return 'unopposed_certificate';
  }
  if (
    /\b(?:notice\s+of\s+deadline|deadline\s+to\s+file|order\s+of\s+election|notice\s+of\s+election|early\s+voting|polling\s+locations?|election\s+results|canvass|precinct\s+map|sample\s+ballots?|contributions?\s+by\s+candidate|notice\s+of\s+address|campaign\s+treasurer|filing\s+exemp)\b/iu.test(
      hay,
    )
  ) {
    return 'ignored_notice';
  }
  if (/\b(?:candidate|write[\s-]?in|ballot\s+list|filings?)\b/iu.test(hay)) {
    return 'candidate_list';
  }
  return 'ignored_notice';
}

/**
 * Walks headings and links on a shared Texas county election page (T1/T2 layout) to discover
 * local candidate lists and Certificates of Unopposed Candidates while ignoring Notices of Drawing
 * and deadline notices.
 */
export function discoverTxCountyDocuments(
  html: string,
  pageUrl: string,
  allowedHosts: readonly string[],
): TxDiscoveredDocument[] {
  const $ = load(html);
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  const found: TxDiscoveredDocument[] = [];
  const seenUrls = new Set<string>();

  let currentElectionDate: string | null = extractTxElectionDate($('title').text(), pageUrl);
  let currentEntity: string | null = null;

  for (const el of $('h1,h2,h3,h4,h5,strong,b,a[href]').toArray()) {
    const tag = el.tagName.toLowerCase();
    const text = clean($(el).text());
    if (text === '') continue;

    if (tag !== 'a') {
      const headingDate = extractTxElectionDate(text);
      if (headingDate !== null) {
        currentElectionDate = headingDate;
        currentEntity = null;
      } else if (
        /\b(?:isd|school\s+district|city\s+of|town\s+of|hospital\s+district|water\s+district|mud\b|esd\b|college)\b/iu.test(
          text,
        ) &&
        text.length <= 120
      ) {
        currentEntity = text;
      }
      continue;
    }

    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '' || href.startsWith('#') || href.startsWith('mailto:')) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (!allowed.has(resolved.hostname.toLowerCase())) continue;
    if (seenUrls.has(resolved.href)) continue;

    const docKind = classifyTxDocument(text, resolved.href);
    if (docKind === 'notice_of_drawing' || docKind === 'ignored_notice') {
      continue;
    }

    const electionDate = extractTxElectionDate(text, resolved.href) ?? currentElectionDate;
    if (electionDate === null) continue;

    const entityMatch =
      /\b([A-Z][A-Za-z0-9 .'-]+?\s+(?:ISD|Independent School District|Hospital District|Water District|Municipal Utility District|Emergency Services District)|City of [A-Z][A-Za-z .'-]+|Town of [A-Z][A-Za-z .'-]+)\b/u.exec(
        text,
      );
    const entityName = entityMatch?.[1] !== undefined ? clean(entityMatch[1]) : currentEntity;

    seenUrls.add(resolved.href);
    found.push({
      url: resolved.href,
      label: text,
      entityName,
      electionDate,
      docKind,
    });
  }

  return found.sort((a, b) => byteOrder(a.electionDate, b.electionDate) || byteOrder(a.url, b.url));
}

/**
 * Parses extracted text of a Texas local candidate list or Certificate of Unopposed Candidates.
 * Returns empty records when the document is a Notice of Drawing with no candidates.
 */
export function parseTxLocalDocumentText(
  text: string,
  meta: {
    readonly county: string;
    readonly entity: string;
    readonly sourceUrl: string;
    readonly electionDate: string;
    readonly docKind: TxDocumentKind;
  },
): TxCountyLocalRawRecord[] {
  const effectiveKind =
    meta.docKind === 'notice_of_drawing' ||
    classifyTxDocument('', meta.sourceUrl, text) === 'notice_of_drawing'
      ? 'notice_of_drawing'
      : meta.docKind === 'unopposed_certificate' ||
          classifyTxDocument('', meta.sourceUrl, text) === 'unopposed_certificate'
        ? 'unopposed_certificate'
        : 'candidate_list';

  if (effectiveKind === 'notice_of_drawing') {
    return [];
  }

  const unopposed = effectiveKind === 'unopposed_certificate';
  const records: TxCountyLocalRawRecord[] = [];
  let currentOffice = '';

  for (const rawLine of text.split(/\r?\n/u)) {
    const trimmed = clean(rawLine);
    if (trimmed === '' || NOISE_LINE_RE.test(trimmed)) continue;

    // Inline "Office: Candidate Name" or "Place 1 - Candidate Name" (common on Certificates of Unopposed)
    const inline = /^([^:\-–—]+?)\s*(?::|\s+[-–—]\s+)\s*(.+)$/u.exec(trimmed);
    if (inline !== null && OFFICE_LINE_RE.test(inline[1] ?? '')) {
      const office = stripTxOfficePersonalData(inline[1] ?? '');
      const name = stripTxPersonalData(inline[2] ?? '');
      if (
        office !== '' &&
        office.length <= 120 &&
        !PROSE_BOILERPLATE_RE.test(office) &&
        !looksPersonal(office) &&
        looksLikeTxCandidateName(name) &&
        !OFFICE_LINE_RE.test(name)
      ) {
        currentOffice = office;
        records.push({
          county: meta.county,
          entity: meta.entity,
          sourceUrl: meta.sourceUrl,
          electionDate: meta.electionDate,
          docKind: effectiveKind,
          officeText:
            meta.entity !== '' && !office.toLowerCase().includes(meta.entity.toLowerCase())
              ? `${meta.entity} — ${office}`
              : office,
          candidateName: name,
          unopposed,
        });
        continue;
      }
    }

    if (OFFICE_LINE_RE.test(trimmed) && !rawLine.includes('\t')) {
      const sanitizedOffice = stripTxOfficePersonalData(trimmed);
      if (
        sanitizedOffice !== '' &&
        sanitizedOffice.length <= 120 &&
        !PROSE_BOILERPLATE_RE.test(sanitizedOffice) &&
        !looksPersonal(sanitizedOffice)
      ) {
        currentOffice = sanitizedOffice;
      }
      continue;
    }

    if (currentOffice === '') continue;
    const name = stripTxPersonalData(rawLine);
    if (!looksLikeTxCandidateName(name)) continue;
    records.push({
      county: meta.county,
      entity: meta.entity,
      sourceUrl: meta.sourceUrl,
      electionDate: meta.electionDate,
      docKind: effectiveKind,
      officeText:
        meta.entity !== '' && !currentOffice.toLowerCase().includes(meta.entity.toLowerCase())
          ? `${meta.entity} — ${currentOffice}`
          : currentOffice,
      candidateName: name,
      unopposed,
    });
  }

  return records;
}

/** Serializes normalized Texas county local records into one deterministic CSV snapshot body. */
export function combineTxCountyLocalRecords(
  records: readonly TxCountyLocalRawRecord[],
): Uint8Array {
  const sorted = [...records].sort(
    (a, b) =>
      byteOrder(a.county, b.county) ||
      byteOrder(a.electionDate, b.electionDate) ||
      byteOrder(a.officeText, b.officeText) ||
      byteOrder(a.candidateName, b.candidateName),
  );
  const lines = [TX_COUNTY_LOCAL_COLUMNS.map(quoted).join(',')];
  for (const r of sorted) {
    lines.push(
      [
        r.county,
        r.entity,
        r.sourceUrl,
        r.electionDate,
        r.docKind,
        r.officeText,
        r.candidateName,
        r.unopposed ? 'Y' : '',
      ]
        .map(quoted)
        .join(','),
    );
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

export type TxCountyLocalParseResult = ParseResult & {
  /** Contests certified unopposed on a Texas Certificate of Unopposed Candidates. */
  readonly unopposedContests: readonly {
    readonly county: string;
    readonly entity: string;
    readonly officeText: string;
    readonly candidateName: string;
    readonly electionDate: string;
    readonly sourceUrl: string;
  }[];
};

/** Pure: parses the combined Texas county local CSV snapshot into allow-listed filing rows. */
export function parseTxCountyLocal(raw: Uint8Array): TxCountyLocalParseResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is an HTML page, not the combined Texas county CSV');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== TX_COUNTY_LOCAL_COLUMNS.length ||
    header.some((col, idx) => col.trim() !== TX_COUNTY_LOCAL_COLUMNS[idx])
  ) {
    throw new FilingFormatError('the header does not match the Texas county local CSV columns');
  }

  const rows: ParsedFiling[] = [];
  const unopposedContests: {
    county: string;
    entity: string;
    officeText: string;
    candidateName: string;
    electionDate: string;
    sourceUrl: string;
  }[] = [];
  const statusLabels = new Set<string>();
  const seenIndex = new Map<string, number>();
  const seenUnopposed = new Set<string>();
  let errors = 0;

  for (const record of data) {
    if (record.length !== TX_COUNTY_LOCAL_COLUMNS.length) {
      errors += 1;
      continue;
    }
    const county = clean(record[COLUMN.county]);
    const entity = clean(record[COLUMN.entity]);
    const sourceUrlRaw = clean(record[COLUMN.sourceUrl]);
    const electionDate = clean(record[COLUMN.electionDate]);
    const officeText = stripTxOfficePersonalData(clean(record[COLUMN.officeText]));
    const candidateName = stripTxPersonalData(clean(record[COLUMN.candidateName]));
    const unopposed = clean(record[COLUMN.unopposed]).toUpperCase() === 'Y';

    let sourceUrl: string;
    try {
      sourceUrl = new URL(sourceUrlRaw).href;
    } catch {
      errors += 1;
      continue;
    }
    if (
      county === '' ||
      officeText === '' ||
      candidateName === '' ||
      !ISO_DATE_RE.test(electionDate) ||
      looksPersonal(candidateName)
    ) {
      errors += 1;
      continue;
    }

    const status: CandidacyStatusFromFiling = unopposed ? 'qualified' : 'filed';
    statusLabels.add(unopposed ? 'unopposed' : 'filed');

    const row: AllowedFilingRow = {
      name: candidateName,
      ...nameParts(candidateName, candidateName.includes(',') ? 'last_first' : 'first_last'),
      office_text: officeText,
      district_text: null,
      jurisdiction_text: entity !== '' ? entity : county,
      party: null,
      filed_on: null,
      status,
      election_date: electionDate,
      source_url: sourceUrl,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const electionKind: ElectionKind = 'general';
    const key = filingKey({
      state: TX_STATE,
      source: TX_COUNTY_LOCAL_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const existingIdx = seenIndex.get(key);
    if (existingIdx !== undefined) {
      const existing = rows[existingIdx];
      if (existing !== undefined && unopposed && existing.row.status !== 'qualified') {
        rows[existingIdx] = { ...existing, row };
      }
      if (unopposed && !seenUnopposed.has(key)) {
        seenUnopposed.add(key);
        unopposedContests.push({
          county,
          entity: entity !== '' ? entity : county,
          officeText,
          candidateName,
          electionDate,
          sourceUrl,
        });
      }
      continue;
    }
    seenIndex.set(key, rows.length);
    rows.push({ row, electionKind, officeHint: null, facts: [] });
    if (unopposed) {
      seenUnopposed.add(key);
      unopposedContests.push({
        county,
        entity: entity !== '' ? entity : county,
        officeText,
        candidateName,
        electionDate,
        sourceUrl,
      });
    }
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(byteOrder),
    unopposedContests,
    ...(rows.length === 0 && errors === 0 ? { listedEmpty: true } : {}),
  };
}

function mapTxRefusal(
  answer: Exclude<Awaited<ReturnType<typeof readInMemory>>, { readonly kind: 'read' }>,
): FilingFetchError {
  if (answer.kind === 'challenge') return new FilingFetchError('challenge');
  if (answer.kind === 'disallowed') return new FilingFetchError('disallowed');
  if (answer.kind === 'error' && answer.status === 403) return new FilingFetchError('disallowed');
  return new FilingFetchError('fetch_failed');
}

async function fetchOneTxCounty(
  ctx: AdapterContext,
  spec: TxCountyLocalSourceSpec,
): Promise<{ readonly records: TxCountyLocalRawRecord[]; readonly urls: string[] }> {
  const page = await readInMemory(
    ctx.run.fetcher,
    {
      url: spec.electionPageUrl,
      class: 'adapter',
      method: 'GET',
      state: TX_STATE,
      purpose: `snapshot:${TX_COUNTY_LOCAL_SOURCE_ID}`,
    },
    PAGE_MAX_BYTES,
  );
  if (page.kind !== 'read') throw mapTxRefusal(page);

  const urls = [spec.electionPageUrl];
  const html = Buffer.from(page.bytes).toString('utf8');
  const docs = discoverTxCountyDocuments(html, spec.electionPageUrl, spec.allowedHosts);
  const records: TxCountyLocalRawRecord[] = [];

  for (const doc of docs) {
    const answer = await readInMemory(
      ctx.run.fetcher,
      {
        url: doc.url,
        class: 'adapter',
        method: 'GET',
        state: TX_STATE,
        purpose: `snapshot:${TX_COUNTY_LOCAL_SOURCE_ID}`,
      },
      PDF_MAX_BYTES,
    );
    if (answer.kind !== 'read') continue;
    urls.push(doc.url);

    let text: string;
    if (/\.pdf$/iu.test(new URL(doc.url).pathname) || answer.bytes[0] === 0x25) {
      try {
        text = (await extractPdfText(answer.bytes, doc.url)).text;
      } catch (err) {
        if (err instanceof PdfUnreadable) continue;
        throw err;
      }
    } else {
      text = load(Buffer.from(answer.bytes).toString('utf8'))('body').text();
    }

    records.push(
      ...parseTxLocalDocumentText(text, {
        county: spec.countyName,
        entity: doc.entityName ?? spec.countyName,
        sourceUrl: doc.url,
        electionDate: doc.electionDate,
        docKind: doc.docKind,
      }),
    );
  }

  return { records, urls };
}

/** Fetches shared Texas county local election pages, strips contact info, and saves one CSV snapshot. */
export async function fetchTxCountyLocal(
  ctx: AdapterContext,
  sources: readonly TxCountyLocalSourceSpec[] = TX_COUNTY_LOCAL_SOURCES,
): Promise<RawSnapshot | null> {
  const allRecords: TxCountyLocalRawRecord[] = [];
  const allUrls: string[] = [];
  let succeeded = 0;
  let lastError: FilingFetchError | null = null;

  for (const spec of sources) {
    try {
      const { records, urls } = await fetchOneTxCounty(ctx, spec);
      allRecords.push(...records);
      allUrls.push(...urls);
      succeeded += 1;
    } catch (error) {
      lastError =
        error instanceof FilingFetchError
          ? error
          : new FilingFetchError('fetch_failed', String(error));
    }
  }

  if (succeeded === 0) {
    throw lastError ?? new FilingFetchError('fetch_failed', 'no Texas county source responded');
  }

  const body = combineTxCountyLocalRecords(allRecords);
  const sha256 = createHash('sha256').update(body).digest('hex');
  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: TX_STATE,
    source: TX_COUNTY_LOCAL_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url:
      sources[0]?.electionPageUrl ??
      TX_COUNTY_LOCAL_SOURCES[0]?.electionPageUrl ??
      'https://angelinacounty.net/elections/',
    status: 200,
    parts: [...new Set(allUrls)].sort(byteOrder),
  });
}

export const txCountyLocal: FilingAdapter = {
  id: TX_COUNTY_LOCAL_SOURCE_ID,
  state: TX_STATE,
  class: 'single_file',
  conditional: false,
  coversLocalOffices: true,
  fetch: fetchTxCountyLocal,
  parse: parseTxCountyLocal,
};
