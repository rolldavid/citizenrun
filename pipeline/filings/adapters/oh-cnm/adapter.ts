// Ohio County Boards of Elections local candidate lists adapter (`oh-cnm`, DN-51):
// reads open county candidate PDFs and Form 120 / FWAB notices across Ohio counties (Hancock,
// Trumbull, Wayne, Mahoning, Guernsey, Lorain) plus the Stark County 2027 offices-up table loader
// for seat counts and revision alarms, and supports Ohio CNM HTML tables when supplied.
//
// Privacy and accuracy rules enforced in memory before storing any snapshot:
// 1. Home/mailing addresses, PO boxes, city/state/ZIP tails, emails, and phone numbers (present
//    in Hancock, Mahoning, and other county PDFs) are stripped immediately and checked with
//    `looksPersonal`.
// 2. Election dates are read directly from each document/page/filename (never blindly stamped as
//    2027) so 2025 candidate lists (e.g. `CAND25G.pdf`, `Pri-25-100-Day-Form-120`) are never
//    misfiled into 2027 elections.
// 3. County election pages are followed dynamically for candidate/Form 120 links instead of
//    hardcoding random filenames (such as Lorain's Wix media URLs or Mahoning's CivicPlus IDs).
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { PdfUnreadable, extractPdfText } from '../../../crawlers/text-pdf.ts';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const OH_CNM_SOURCE_ID = 'oh-cnm';
export const OH_STATE = 'OH';

const PDF_MAX_BYTES = 20_000_000;
const JSON_MAX_BYTES = 5_000_000;
const BOM = String.fromCharCode(0xfeff);

export type OhCountyKey =
  'hancock' | 'trumbull' | 'wayne' | 'mahoning' | 'guernsey' | 'lorain' | 'stark';

export type OhCountySourceSpec = {
  readonly key: OhCountyKey;
  readonly countyName: string;
  readonly electionPageUrl: string;
  readonly mediaApiUrl?: string;
  readonly kind: 'candidate_pdf' | 'form_120' | 'offices_table';
  readonly allowedHosts: readonly string[];
};

export const OH_CNM_SOURCES: readonly OhCountySourceSpec[] = [
  {
    key: 'hancock',
    countyName: 'Hancock County',
    electionPageUrl: 'https://hancockcountyohioelections.gov/',
    mediaApiUrl: 'https://hancockcountyohioelections.gov/wp-json/wp/v2/media?search=cand',
    kind: 'candidate_pdf',
    allowedHosts: ['hancockcountyohioelections.gov', 'www.hancockcountyohioelections.gov'],
  },
  {
    key: 'trumbull',
    countyName: 'Trumbull County',
    electionPageUrl: 'https://boe.co.trumbull.oh.gov/',
    kind: 'candidate_pdf',
    allowedHosts: ['boe.co.trumbull.oh.gov'],
  },
  {
    key: 'wayne',
    countyName: 'Wayne County',
    electionPageUrl: 'https://www.waynecountyoh.gov/resources-candidate-local-issue-information/',
    kind: 'form_120',
    allowedHosts: ['www.waynecountyoh.gov', 'waynecountyoh.gov'],
  },
  {
    key: 'mahoning',
    countyName: 'Mahoning County',
    electionPageUrl: 'https://vote.mahoningcountyoh.gov/212/CANDIDATES-AND-ISSUES',
    kind: 'candidate_pdf',
    allowedHosts: ['vote.mahoningcountyoh.gov'],
  },
  {
    key: 'guernsey',
    countyName: 'Guernsey County',
    electionPageUrl: 'https://boe.guernseycounty.gov/notice-category/election-information/',
    kind: 'candidate_pdf',
    allowedHosts: ['boe.guernseycounty.gov'],
  },
  {
    key: 'lorain',
    countyName: 'Lorain County',
    electionPageUrl: 'https://www.voteloraincountyohio.gov/',
    kind: 'candidate_pdf',
    allowedHosts: ['www.voteloraincountyohio.gov', 'voteloraincountyohio.gov'],
  },
  {
    key: 'stark',
    countyName: 'Stark County',
    electionPageUrl:
      'https://rpc.starkcountyohio.gov/government/offices/board_of_elections/candidates_issues_campaign_finance_information.php',
    kind: 'offices_table',
    allowedHosts: ['rpc.starkcountyohio.gov', 'www.starkcountyohio.gov', 'starkcountyohio.gov'],
  },
];

export const OH_CNM_COLUMNS: readonly string[] = [
  'County',
  'SourceUrl',
  'ElectionDate',
  'ElectionKind',
  'OfficeText',
  'EntryState',
  'CandidateName',
  'Party',
  'Status',
];

const COLUMN = {
  county: 0,
  sourceUrl: 1,
  electionDate: 2,
  electionKind: 3,
  officeText: 4,
  entryState: 5,
  candidateName: 6,
  party: 7,
  status: 8,
} as const;

export type OhCnmRawRecord = {
  readonly county: string;
  readonly sourceUrl: string;
  readonly electionDate: string;
  readonly electionKind: ElectionKind;
  readonly officeText: string;
  readonly entryState: 'candidate' | 'no_candidate';
  readonly candidateName: string;
  readonly party: string;
  readonly status: 'filed' | 'qualified' | 'on_ballot' | 'withdrawn';
};

export type OhDetectedElection = {
  readonly date: string;
  readonly year: number;
  readonly kind: ElectionKind;
};

export type StarkOfficeSeatRow = {
  readonly subdivision: string;
  readonly office: string;
  readonly seats: number;
  readonly term: string | null;
};

export type StarkOfficesTableResult = {
  readonly editionDate: string | null;
  readonly offices: readonly StarkOfficeSeatRow[];
  readonly totalSeats: number;
  readonly alarm: 'missing_table' | 'seat_count_drop' | null;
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
  /(?:,?\s+(?:\d{1,6}\s+(?:[A-Za-z0-9.'# -]+?\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Blvd|Boulevard|Cir(?:cle)?|Way|Pl(?:ace)?|Trl|Trail|Pkwy|Parkway|Hwy|Highway|Route|Rt|Terr?(?:ace)?|P(?:ike|k)?)|(?:Twp\.?\s*Rd\.?|County\s+Rd\.?|Co\.?\s*Rd\.?|T\.?R\.?|C\.?R\.?|S\.?R\.?|U\.?S\.?)\s*\d+)\b.*|\d{2,6}\s+[A-Z][A-Za-z0-9.'# -]+,\s*[A-Za-z .'-]+.*|P\.?\s*O\.?\s*Box\s+\d+.*|R\.?R\.?\s*\d+.*))$/iu;
const OH_CITY_ZIP_TAIL_RE = /,?\s+[A-Za-z .'-]+,\s*(?:OH|Ohio)\s+\d{5}(?:-\d{4})?.*$/iu;
const ZIP_ONLY_TAIL_RE = /\s+\b\d{5}(?:-\d{4})?\b.*$/u;

const NO_CANDIDATE_RE =
  /^(?:no\s+valid\s+candidates?\s+filed|no\s+candidates?(?:\s+filed)?|none\s+filed|no\s+filings?)$/iu;
const NOISE_LINE_RE =
  /^(?:page\s+\d+(?:\s+of\s+\d+)?|printed\s+on|revised\s+|form\s+120|unofficial\s+candidate|official\s+candidate|certified\s+candidate|candidates?\s+and\s+issues|federal\s+write-?in|vote\s+for\s+(?:not\s+more\s+than\s+)?\d+|elect\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b|full\s+term\s+commencing|unexpired\s+term\s+ending|name\s+address|candidate\s+name\s+party)/iu;
const STREET_ONLY_LINE_RE = /^\d{1,6}\s+[A-Za-z]/u;
const OFFICE_HEADING_RE =
  /\b(?:mayor|council|city\s+of|village\s+of|township|trustee|fiscal\s+officer|board\s+of\s+education|school\s+district|local\s+school|exempted\s+village|city\s+school|educational\s+service\s+center|municipal\s+court|judge|clerk\s+of\s+court|law\s+director|auditor|treasurer|president\s+of\s+council|commissioner|member\s+of\s+council)\b/iu;
const PARTY_SUFFIX_RE =
  /(?:\s*[-–—|,(]\s*(Republican|Democratic|Democrat|Libertarian|Green|Independent|Nonpartisan|Non-Partisan|R|D|L|I|NP)\s*\)?)$/iu;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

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
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

/** Computes Ohio's regular first-Tuesday-after-first-Monday primary day in May of `year`. */
function ohioMayPrimaryDay(year: number): string {
  // First Tuesday after first Monday in May (R.C. 3501.01(E)(1)).
  const firstOfMay = new Date(Date.UTC(year, 4, 1));
  const dow = firstOfMay.getUTCDay(); // 0=Sun..6=Sat
  const firstMonday = dow === 1 ? 1 : ((8 - dow) % 7) + 1;
  const tuesdayAfter = firstMonday + 1;
  return `${String(year)}-05-${String(tuesdayAfter).padStart(2, '0')}`;
}

/**
 * Strips emails, phone numbers, and street/ZIP tails from an office heading without splitting on
 * internal spaces (handles PDFs where a prior candidate's email/phone is merged onto the next
 * office heading line).
 */
function stripOhOfficePersonalData(raw: string): string {
  return clean(
    raw
      .replace(EMAIL_RE, '')
      .replace(PHONE_RE, '')
      .replace(STREET_TAIL_RE, '')
      .replace(OH_CITY_ZIP_TAIL_RE, '')
      .replace(ZIP_ONLY_TAIL_RE, ''),
  )
    .replace(/^[,;|:\-–—\s]+|[,;|]+$/gu, '')
    .trim();
}

/**
 * Strips street addresses, PO boxes, Ohio city/state/ZIP tails, emails, and phone numbers in
 * memory so personal contact information from Ohio county PDFs never reaches snapshots or rows.
 */
export function stripOhPersonalData(raw: string): string {
  let out = raw.replace(EMAIL_RE, '').replace(PHONE_RE, '');
  out = out.replace(STREET_TAIL_RE, '');
  out = out.replace(OH_CITY_ZIP_TAIL_RE, '');
  out = out.replace(ZIP_ONLY_TAIL_RE, '');
  const segments = out
    .split(/\t|\s{3,}/u)
    .map(clean)
    .filter((seg) => seg !== '' && !looksPersonal(seg));
  return clean(segments[0] ?? out)
    .replace(/^\*+\s*/u, '')
    .replace(/[,;|]+$/u, '')
    .trim();
}

/**
 * Reads the election date and kind directly from Ohio document text, heading, or filename/URL so
 * prior-cycle lists (such as 2025 `CAND25G.pdf` or Form 120 2025 primary PDFs) are never misfiled
 * as 2027 elections.
 */
export function extractOhElectionDate(text: string, urlOrFilename = ''): OhDetectedElection | null {
  const combinedText = text.slice(0, 3000);
  const fullMonth =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu;

  const isPrimaryHint = (s: string): boolean =>
    /\b(?:primary|pri(?:mary)?[-_\s]?\d{2})\b/iu.test(s);

  // 1. Explicit Month Day, Year in document body (highest confidence).
  const bodyDate = fullMonth.exec(combinedText);
  if (bodyDate !== null) {
    const monthNum = MONTHS[(bodyDate[1] ?? '').toLowerCase()];
    const dayNum = Number(bodyDate[2]);
    const yearNum = Number(bodyDate[3]);
    const iso = monthNum === undefined ? null : validIsoDate(yearNum, monthNum, dayNum);
    if (iso !== null) {
      const kind: ElectionKind =
        isPrimaryHint(combinedText) || monthNum === 5 ? 'primary' : 'general';
      return { date: iso, year: yearNum, kind };
    }
  }

  // 2. Numeric date MM/DD/YYYY or MM-DD-YYYY next to "Election" in document text.
  const numericBody =
    /(?:election|primary|general)[^0-9\n]{0,30}(\d{1,2})[/-](\d{1,2})[/-](20\d{2})/iu.exec(
      combinedText,
    );
  if (numericBody !== null) {
    const iso = validIsoDate(
      Number(numericBody[3]),
      Number(numericBody[1]),
      Number(numericBody[2]),
    );
    if (iso !== null) {
      const monthNum = Number(numericBody[1]);
      return {
        date: iso,
        year: Number(numericBody[3]),
        kind: isPrimaryHint(combinedText) || monthNum === 5 ? 'primary' : 'general',
      };
    }
  }

  // 3. Explicit Month Day, Year in URL / filename (e.g. November-4-2025-General.pdf).
  const decodedUrl = decodeURIComponent(urlOrFilename).replace(/[-_]+/gu, ' ');
  const urlFullDate = fullMonth.exec(decodedUrl);
  if (urlFullDate !== null) {
    const monthNum = MONTHS[(urlFullDate[1] ?? '').toLowerCase()];
    const iso =
      monthNum === undefined
        ? null
        : validIsoDate(Number(urlFullDate[3]), monthNum, Number(urlFullDate[2]));
    if (iso !== null) {
      return {
        date: iso,
        year: Number(urlFullDate[3]),
        kind: isPrimaryHint(decodedUrl) || monthNum === 5 ? 'primary' : 'general',
      };
    }
  }

  // 4. Short Hancock/Trumbull/Wayne filename patterns:
  //    - `CAND25G.pdf` / `CAND27G.pdf` / `CAND27P.pdf`
  //    - `CAND NOV 25.pdf` / `CAND NOV 27.pdf` / `CAND MAY 27.pdf`
  //    - `Pri-25-100-Day-Form-120` / `Gen-27-Form-120`
  const candShort = /\bCAND(?:IDATES?)?\s*(\d{2})\s*([GP])\b/iu.exec(decodedUrl);
  if (candShort !== null) {
    const year = 2000 + Number(candShort[1]);
    const isPri = (candShort[2] ?? '').toUpperCase() === 'P';
    return {
      date: isPri ? ohioMayPrimaryDay(year) : novemberElectionDay(year),
      year,
      kind: isPri ? 'primary' : 'general',
    };
  }

  const candMonthYear = /\b(?:CAND|GENERAL|PRIMARY)[^0-9]{0,12}(NOV|MAY)\s*(\d{2,4})\b/iu.exec(
    `${decodedUrl} ${combinedText}`,
  );
  if (candMonthYear !== null) {
    const rawYear = Number(candMonthYear[2]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    const isMay = (candMonthYear[1] ?? '').toUpperCase() === 'MAY';
    return {
      date: isMay ? ohioMayPrimaryDay(year) : novemberElectionDay(year),
      year,
      kind: isMay ? 'primary' : 'general',
    };
  }

  const form120Short = /\b(Pri|Primary|Gen|General)\s+(\d{2,4})\b/iu.exec(decodedUrl);
  if (form120Short !== null) {
    const rawYear = Number(form120Short[2]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    const isPri = (form120Short[1] ?? '').toLowerCase().startsWith('pri');
    return {
      date: isPri ? ohioMayPrimaryDay(year) : novemberElectionDay(year),
      year,
      kind: isPri ? 'primary' : 'general',
    };
  }

  // 5. General / Primary + 4-digit year in text or URL (e.g. "General Election 2025").
  const labeledYear =
    /\b(Primary|General)\s+Election\s+(20\d{2})\b|\b(20\d{2})\s+(Primary|General)\s+Election\b/iu.exec(
      `${combinedText} ${decodedUrl}`,
    );
  if (labeledYear !== null) {
    const kindWord = (labeledYear[1] ?? labeledYear[4] ?? '').toLowerCase();
    const year = Number(labeledYear[2] ?? labeledYear[3]);
    const isPri = kindWord === 'primary';
    return {
      date: isPri ? ohioMayPrimaryDay(year) : novemberElectionDay(year),
      year,
      kind: isPri ? 'primary' : 'general',
    };
  }

  return null;
}

/**
 * Discovers candidate-list and Form 120 links from an Ohio county election page dynamically,
 * keeping only URLs on `allowedHosts` and never hardcoding random filenames (e.g. Lorain Wix links).
 */
export function discoverOhCountyLinks(
  html: string,
  pageUrl: string,
  allowedHosts: readonly string[],
): string[] {
  const $ = load(html);
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  const found = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '' || href.startsWith('#') || href.startsWith('mailto:')) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (!allowed.has(resolved.hostname.toLowerCase())) continue;
    const text = clean($(el).text());
    const hay = `${text} ${decodeURIComponent(resolved.pathname)}`;
    const looksLikeCandidateList =
      /\b(?:cand(?:idate)?s?|form\s*120|fwab|certified\s+candidates|cnm\.aspx|filings?)\b/iu.test(
        hay,
      );
    const isPdfOrDoc =
      /\.pdf$/iu.test(resolved.pathname) ||
      /\/DocumentCenter\/View\/\d+/iu.test(resolved.pathname) ||
      /\/_files\/ugd\//iu.test(resolved.pathname) ||
      /cnm\.aspx$/iu.test(resolved.pathname);
    const isNoise = /\b(?:campaign\s+finance|petition\s+form|blank\s+form|handbook|guide)\b/iu.test(
      hay,
    );
    if (looksLikeCandidateList && isPdfOrDoc && !isNoise) {
      found.add(resolved.href);
    }
  }
  return [...found].sort(byteOrder);
}

/** Discovers candidate PDF URLs from a WordPress media JSON search (e.g. Hancock `search=cand`). */
export function discoverOhWpMediaLinks(
  jsonBody: string,
  allowedHosts: readonly string[],
): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonBody) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  const found = new Set<string>();
  for (const item of parsed) {
    if (item === null || typeof item !== 'object') continue;
    const rawUrl = (item as { source_url?: unknown }).source_url;
    if (typeof rawUrl !== 'string' || rawUrl.trim() === '') continue;
    let resolved: URL;
    try {
      resolved = new URL(rawUrl);
    } catch {
      continue;
    }
    if (!allowed.has(resolved.hostname.toLowerCase())) continue;
    if (/\.pdf$/iu.test(resolved.pathname) && /cand|form[-_ ]?120|fwab/iu.test(resolved.pathname)) {
      found.add(resolved.href);
    }
  }
  return [...found].sort(byteOrder);
}

function splitCandidateAndParty(raw: string): { readonly name: string; readonly party: string } {
  const stripped = stripOhPersonalData(raw);
  const match = PARTY_SUFFIX_RE.exec(stripped);
  if (match === null) {
    return { name: stripped, party: '' };
  }
  const name = clean(stripped.slice(0, match.index));
  return { name, party: clean(match[1]) };
}

/**
 * Parses text extracted from an Ohio county candidate PDF or Form 120 / FWAB notice into
 * contact-free records, reading the election date directly from the document itself.
 */
export function parseOhCandidatePdfText(
  text: string,
  meta: {
    readonly county: string;
    readonly sourceUrl: string;
    readonly fallbackElection?: OhDetectedElection | null;
  },
): {
  readonly election: OhDetectedElection | null;
  readonly records: readonly OhCnmRawRecord[];
} {
  const election = extractOhElectionDate(text, meta.sourceUrl) ?? meta.fallbackElection ?? null;
  if (election === null) {
    return { election: null, records: [] };
  }

  const records: OhCnmRawRecord[] = [];
  let currentOffice = '';
  for (const rawLine of text.split(/\r?\n/u)) {
    const trimmed = clean(rawLine);
    if (trimmed === '' || NOISE_LINE_RE.test(trimmed)) {
      continue;
    }
    if (NO_CANDIDATE_RE.test(trimmed)) {
      if (currentOffice !== '') {
        records.push({
          county: meta.county,
          sourceUrl: meta.sourceUrl,
          electionDate: election.date,
          electionKind: election.kind,
          officeText: currentOffice,
          entryState: 'no_candidate',
          candidateName: '',
          party: '',
          status: 'filed',
        });
      }
      continue;
    }
    if (OFFICE_HEADING_RE.test(trimmed) && !rawLine.includes('\t')) {
      const sanitizedOffice = stripOhOfficePersonalData(trimmed);
      if (sanitizedOffice !== '' && !looksPersonal(sanitizedOffice)) {
        currentOffice = sanitizedOffice;
      }
      continue;
    }
    if (currentOffice === '' || STREET_ONLY_LINE_RE.test(trimmed)) {
      continue;
    }
    const { name, party } = splitCandidateAndParty(rawLine);
    if (name === '' || looksPersonal(name) || STREET_ONLY_LINE_RE.test(name)) {
      continue;
    }
    if (name.split(/\s+/u).filter(Boolean).length < 2) {
      continue;
    }
    const isWithdrawn = /\bwithdr(?:ew|awn)\b/iu.test(rawLine);
    const isCertified = /\bcertified\b/iu.test(text.slice(0, 500));
    records.push({
      county: meta.county,
      sourceUrl: meta.sourceUrl,
      electionDate: election.date,
      electionKind: election.kind,
      officeText: currentOffice,
      entryState: 'candidate',
      candidateName: name,
      party,
      status: isWithdrawn ? 'withdrawn' : isCertified ? 'on_ballot' : 'filed',
    });
  }

  return { election, records };
}

/**
 * Parses an Ohio CNM (`lookup.boe.ohio.gov/vtrapp/<county>/cnm.aspx`) HTML candidate table while
 * stripping any address/phone/email columns and extracting the election date from the page itself.
 */
export function parseOhCnmHtml(
  html: string,
  meta: { readonly county: string; readonly sourceUrl: string },
): {
  readonly election: OhDetectedElection | null;
  readonly records: readonly OhCnmRawRecord[];
} {
  const $ = load(html);
  const pageText = clean($('body').text());
  const election = extractOhElectionDate(pageText, meta.sourceUrl);
  if (election === null) {
    return { election: null, records: [] };
  }

  const records: OhCnmRawRecord[] = [];
  for (const table of $('table').toArray()) {
    const rows = $(table).find('tr').toArray();
    let officeIdx = -1;
    let nameIdx = -1;
    let partyIdx = -1;
    let statusIdx = -1;

    for (const tr of rows) {
      const cells = $(tr)
        .children('th,td')
        .toArray()
        .map((c) => clean($(c).text()));
      if (cells.length < 2) continue;
      if (officeIdx === -1) {
        const lower = cells.map((c) => c.toLowerCase());
        const oIdx = lower.findIndex((c) => /office|contest|race/u.test(c));
        const nIdx = lower.findIndex((c) => /candidate|name/u.test(c));
        if (oIdx !== -1 && nIdx !== -1) {
          officeIdx = oIdx;
          nameIdx = nIdx;
          partyIdx = lower.findIndex((c) => /party/u.test(c));
          statusIdx = lower.findIndex((c) => /status|certif/u.test(c));
        }
        continue;
      }
      const office = cells[officeIdx] ?? '';
      const rawName = cells[nameIdx] ?? '';
      if (office === '' || rawName === '') continue;
      if (NO_CANDIDATE_RE.test(rawName)) {
        records.push({
          county: meta.county,
          sourceUrl: meta.sourceUrl,
          electionDate: election.date,
          electionKind: election.kind,
          officeText: office,
          entryState: 'no_candidate',
          candidateName: '',
          party: '',
          status: 'filed',
        });
        continue;
      }
      const name = stripOhPersonalData(rawName);
      if (name === '' || looksPersonal(name) || name.split(/\s+/u).length < 2) continue;
      const party = partyIdx >= 0 ? clean(cells[partyIdx]) : '';
      const rawStatus = statusIdx >= 0 ? clean(cells[statusIdx]).toLowerCase() : '';
      const status: OhCnmRawRecord['status'] = rawStatus.includes('withdraw')
        ? 'withdrawn'
        : rawStatus.includes('certif')
          ? 'on_ballot'
          : rawStatus.includes('qualif')
            ? 'qualified'
            : 'filed';
      records.push({
        county: meta.county,
        sourceUrl: meta.sourceUrl,
        electionDate: election.date,
        electionKind: election.kind,
        officeText: office,
        entryState: 'candidate',
        candidateName: name,
        party,
        status,
      });
    }
  }
  return { election, records };
}

/**
 * Loads the Stark County 2027 offices table (`candidates_issues_campaign_finance_information.php`
 * or linked HTML/text table) for seat sizes and revision alarm monitoring. Never emits sitting
 * incumbent surnames as filed candidates.
 */
export function parseStarkOfficesTable(
  html: string,
  expectedMinSeats = 1,
): StarkOfficesTableResult {
  const $ = load(html);
  const fullText = clean($('body').text() || html);
  const dateMatch =
    /(?:revised|updated|as\s+of|effective)\s*:?\s*(\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2})/iu.exec(
      fullText,
    );
  let editionDate: string | null = null;
  if (dateMatch?.[1] !== undefined) {
    const raw = dateMatch[1];
    if (ISO_DATE_RE.test(raw)) {
      editionDate = raw;
    } else {
      const mdy = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/u.exec(raw);
      if (mdy !== null) {
        editionDate = validIsoDate(Number(mdy[3]), Number(mdy[1]), Number(mdy[2]));
      } else {
        const named =
          /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})$/iu.exec(
            raw,
          );
        if (named !== null) {
          const m = MONTHS[(named[1] ?? '').toLowerCase()];
          if (m !== undefined) {
            editionDate = validIsoDate(Number(named[3]), m, Number(named[2]));
          }
        }
      }
    }
  }

  const offices: StarkOfficeSeatRow[] = [];
  for (const table of $('table').toArray()) {
    let subIdx = -1;
    let officeIdx = -1;
    let seatsIdx = -1;
    let termIdx = -1;
    for (const tr of $(table).find('tr').toArray()) {
      const cells = $(tr)
        .children('th,td')
        .toArray()
        .map((c) => clean($(c).text()));
      if (cells.length < 2) continue;
      if (officeIdx === -1) {
        const lower = cells.map((c) => c.toLowerCase());
        const oIdx = lower.findIndex((c) => /office|position/u.test(c));
        const sIdx = lower.findIndex((c) => /seat|number|to\s+elect|qty/u.test(c));
        if (oIdx !== -1 && sIdx !== -1) {
          officeIdx = oIdx;
          seatsIdx = sIdx;
          subIdx = lower.findIndex((c) =>
            /subdivision|entity|municipality|jurisdiction|place/u.test(c),
          );
          termIdx = lower.findIndex((c) => /term/u.test(c));
        }
        continue;
      }
      const office = cells[officeIdx] ?? '';
      const seatsRaw = cells[seatsIdx] ?? '';
      const seatsNum = Number.parseInt(seatsRaw, 10);
      if (office === '' || !Number.isFinite(seatsNum) || seatsNum <= 0) continue;
      offices.push({
        subdivision: subIdx >= 0 ? clean(cells[subIdx]) : 'Stark County',
        office,
        seats: seatsNum,
        term: termIdx >= 0 && clean(cells[termIdx]) !== '' ? clean(cells[termIdx]) : null,
      });
    }
  }

  const totalSeats = offices.reduce((sum, row) => sum + row.seats, 0);
  const alarm: StarkOfficesTableResult['alarm'] =
    offices.length === 0
      ? 'missing_table'
      : totalSeats < expectedMinSeats
        ? 'seat_count_drop'
        : null;

  return { editionDate, offices, totalSeats, alarm };
}

/** Serializes normalized Ohio county records into one deterministic CSV snapshot body. */
export function combineOhCnmRecords(records: readonly OhCnmRawRecord[]): Uint8Array {
  const sorted = [...records].sort(
    (a, b) =>
      byteOrder(a.county, b.county) ||
      byteOrder(a.electionDate, b.electionDate) ||
      byteOrder(a.officeText, b.officeText) ||
      byteOrder(a.entryState, b.entryState) ||
      byteOrder(a.candidateName, b.candidateName),
  );
  const lines = [OH_CNM_COLUMNS.map(quoted).join(',')];
  for (const r of sorted) {
    lines.push(
      [
        r.county,
        r.sourceUrl,
        r.electionDate,
        r.electionKind,
        r.officeText,
        r.entryState,
        r.candidateName,
        r.party,
        r.status,
      ]
        .map(quoted)
        .join(','),
    );
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

export type OhCnmParseResult = ParseResult & {
  readonly noCandidateContests: readonly {
    readonly county: string;
    readonly officeText: string;
    readonly electionDate: string;
    readonly sourceUrl: string;
  }[];
};

/** Pure: parses the combined Ohio county CSV snapshot into allow-listed filing rows. */
export function parseOhCnm(raw: Uint8Array): OhCnmParseResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is an HTML page, not the combined Ohio county CSV');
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
    header.length !== OH_CNM_COLUMNS.length ||
    header.some((col, idx) => col.trim() !== OH_CNM_COLUMNS[idx])
  ) {
    throw new FilingFormatError('the header does not match the Ohio county CSV columns');
  }

  const rows: ParsedFiling[] = [];
  const noCandidateContests: {
    county: string;
    officeText: string;
    electionDate: string;
    sourceUrl: string;
  }[] = [];
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seenIndex = new Map<string, number>();
  const seenNoCand = new Set<string>();
  let errors = 0;

  const statusRank = (s: CandidacyStatusFromFiling): number => {
    if (s === 'withdrawn') return 4;
    if (s === 'on_ballot') return 3;
    if (s === 'qualified') return 2;
    return 1;
  };

  for (const record of data) {
    if (record.length !== OH_CNM_COLUMNS.length) {
      errors += 1;
      continue;
    }
    const county = clean(record[COLUMN.county]);
    const sourceUrlRaw = clean(record[COLUMN.sourceUrl]);
    const electionDate = clean(record[COLUMN.electionDate]);
    const rawKind = clean(record[COLUMN.electionKind]);
    const officeText = stripOhOfficePersonalData(clean(record[COLUMN.officeText]));
    const entryState = clean(record[COLUMN.entryState]);
    const candidateName = stripOhPersonalData(clean(record[COLUMN.candidateName]));
    const rawParty = clean(record[COLUMN.party]);
    const rawStatus = clean(record[COLUMN.status]);

    if (rawParty !== '') partyLabels.add(rawParty);
    if (rawStatus !== '') statusLabels.add(rawStatus);

    let sourceUrl: string;
    try {
      sourceUrl = new URL(sourceUrlRaw).href;
    } catch {
      errors += 1;
      continue;
    }
    if (county === '' || officeText === '' || !ISO_DATE_RE.test(electionDate)) {
      errors += 1;
      continue;
    }
    const electionKind: ElectionKind =
      rawKind === 'primary' || rawKind === 'special' ? rawKind : 'general';

    if (entryState === 'no_candidate') {
      const noKey = `${county}|${electionDate}|${officeText}`;
      if (!seenNoCand.has(noKey)) {
        seenNoCand.add(noKey);
        noCandidateContests.push({ county, officeText, electionDate, sourceUrl });
      }
      continue;
    }

    if (entryState !== 'candidate' || candidateName === '' || looksPersonal(candidateName)) {
      errors += 1;
      continue;
    }
    const status: CandidacyStatusFromFiling =
      rawStatus === 'withdrawn' || rawStatus === 'qualified' || rawStatus === 'on_ballot'
        ? rawStatus
        : 'filed';
    const nameFormat: 'last_first' | 'first_last' = candidateName.includes(',')
      ? 'last_first'
      : 'first_last';

    const row: AllowedFilingRow = {
      name: candidateName,
      ...nameParts(candidateName, nameFormat),
      office_text: officeText,
      district_text: null,
      jurisdiction_text: county,
      party: rawParty === '' ? null : filingParty(rawParty),
      filed_on: null,
      status,
      election_date: electionDate,
      source_url: sourceUrl,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: OH_STATE,
      source: OH_CNM_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const existingIdx = seenIndex.get(key);
    if (existingIdx !== undefined) {
      const existing = rows[existingIdx];
      if (existing !== undefined && statusRank(row.status) > statusRank(existing.row.status)) {
        rows[existingIdx] = { ...existing, row };
      }
      continue;
    }
    seenIndex.set(key, rows.length);
    rows.push({ row, electionKind, officeHint: null, facts: [] });
  }

  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    noCandidateContests,
    ...(rows.length === 0 && errors === 0 ? { listedEmpty: true } : {}),
  };
}

function mapOhRefusal(
  answer: Exclude<Awaited<ReturnType<typeof readInMemory>>, { readonly kind: 'read' }>,
): FilingFetchError {
  if (answer.kind === 'challenge') return new FilingFetchError('challenge');
  if (answer.kind === 'disallowed') return new FilingFetchError('disallowed');
  if (answer.kind === 'error' && answer.status === 403) return new FilingFetchError('disallowed');
  return new FilingFetchError('fetch_failed');
}

async function fetchOneOhCounty(
  ctx: AdapterContext,
  spec: OhCountySourceSpec,
): Promise<{ readonly records: OhCnmRawRecord[]; readonly urls: string[] }> {
  const urls: string[] = [];
  if (spec.kind === 'offices_table') {
    // Stark County offices table provides seat inventory/alarms; never emits candidate filings.
    const answer = await readInMemory(
      ctx.run.fetcher,
      {
        url: spec.electionPageUrl,
        class: 'adapter',
        method: 'GET',
        state: OH_STATE,
        purpose: `snapshot:${OH_CNM_SOURCE_ID}`,
      },
      PAGE_MAX_BYTES,
    );
    if (answer.kind !== 'read') throw mapOhRefusal(answer);
    urls.push(spec.electionPageUrl);
    return { records: [], urls };
  }

  const candidateLinks: string[] = [];
  if (spec.mediaApiUrl !== undefined) {
    const media = await readInMemory(
      ctx.run.fetcher,
      {
        url: spec.mediaApiUrl,
        class: 'adapter',
        method: 'GET',
        state: OH_STATE,
        purpose: `snapshot:${OH_CNM_SOURCE_ID}`,
      },
      JSON_MAX_BYTES,
    );
    if (media.kind === 'read') {
      urls.push(spec.mediaApiUrl);
      candidateLinks.push(
        ...discoverOhWpMediaLinks(Buffer.from(media.bytes).toString('utf8'), spec.allowedHosts),
      );
    }
  }

  if (candidateLinks.length === 0) {
    const page = await readInMemory(
      ctx.run.fetcher,
      {
        url: spec.electionPageUrl,
        class: 'adapter',
        method: 'GET',
        state: OH_STATE,
        purpose: `snapshot:${OH_CNM_SOURCE_ID}`,
      },
      PAGE_MAX_BYTES,
    );
    if (page.kind !== 'read') throw mapOhRefusal(page);
    urls.push(spec.electionPageUrl);
    const html = Buffer.from(page.bytes).toString('utf8');
    candidateLinks.push(...discoverOhCountyLinks(html, spec.electionPageUrl, spec.allowedHosts));
  }

  const records: OhCnmRawRecord[] = [];
  for (const link of candidateLinks) {
    const doc = await readInMemory(
      ctx.run.fetcher,
      {
        url: link,
        class: 'adapter',
        method: 'GET',
        state: OH_STATE,
        purpose: `snapshot:${OH_CNM_SOURCE_ID}`,
      },
      PDF_MAX_BYTES,
    );
    if (doc.kind !== 'read') continue;
    urls.push(link);
    if (/\.pdf$/iu.test(new URL(link).pathname) || doc.bytes[0] === 0x25) {
      let extracted: string;
      try {
        extracted = (await extractPdfText(doc.bytes, link)).text;
      } catch (err) {
        if (err instanceof PdfUnreadable) continue;
        throw err;
      }
      const parsed = parseOhCandidatePdfText(extracted, {
        county: spec.countyName,
        sourceUrl: link,
      });
      records.push(...parsed.records);
    } else {
      const html = Buffer.from(doc.bytes).toString('utf8');
      const parsed = parseOhCnmHtml(html, { county: spec.countyName, sourceUrl: link });
      records.push(...parsed.records);
    }
  }

  return { records, urls };
}

/** Fetches open Ohio county candidate pages/PDFs, strips PII in memory, and stores one CSV snapshot. */
export async function fetchOhCnm(
  ctx: AdapterContext,
  sources: readonly OhCountySourceSpec[] = OH_CNM_SOURCES,
): Promise<RawSnapshot | null> {
  const allRecords: OhCnmRawRecord[] = [];
  const allUrls: string[] = [];
  let succeeded = 0;
  let lastError: FilingFetchError | null = null;

  for (const spec of sources) {
    try {
      const { records, urls } = await fetchOneOhCounty(ctx, spec);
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
    throw lastError ?? new FilingFetchError('fetch_failed', 'no Ohio county source responded');
  }

  const body = combineOhCnmRecords(allRecords);
  const sha256 = createHash('sha256').update(body).digest('hex');
  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: OH_STATE,
    source: OH_CNM_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url:
      sources[0]?.electionPageUrl ??
      OH_CNM_SOURCES[0]?.electionPageUrl ??
      'https://hancockcountyohioelections.gov/',
    status: 200,
    parts: [...new Set(allUrls)].sort(byteOrder),
  });
}

export const ohCnm: FilingAdapter = {
  id: OH_CNM_SOURCE_ID,
  state: OH_STATE,
  class: 'single_file',
  conditional: false,
  coversLocalOffices: true,
  fetch: fetchOhCnm,
  parse: parseOhCnm,
};
