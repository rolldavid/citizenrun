// West Virginia State Auditor Chief Inspector Division audit reports reader
// (`wv-sao-chief-inspector-audits`).
//
// Queries `https://www.wvsao.gov/ChiefInspector/Default` for FY 2025 (and FY 2026) audit reports
// across West Virginia County Commissions (31+ counties), County Boards of Education (52+ of 55
// counties), and Municipalities.
//
// Extraction and integrity rules:
// - Skips any report whose title or filename contains `ACEE` (examination papers with no officials).
// - Parses the `Elective` officials page (`County Officials`, `Schedule of Officials`, `Elective`):
//   office title, official name, term first day (`termStart`), and term last day (`termEnd`).
// - When the same office has two lines (e.g., mid-term sheriff change such as Lincoln County on
//   2025-08-22), the later line (`termStart` / `termEnd`) wins.
// - Handles typographical term-date errors cleanly (e.g., a printed `termEnd` earlier than
//   `termStart` as seen in Pocahontas County): nullifies the corrupted `termEnd` rather than
//   falsely expiring a sitting official.
// - Drops officials whose valid `termEnd` is before `today` (departed before the read date) and
//   keeps `termEnd: '2026-12-31'` commissioners explicitly marked so November 2026 election winners
//   supersede the audit paper on handover.
// - Streams PDFs transiently in memory (`transientStream: true`) and strips all personal contact
//   details via `cleanRows`.
import { load } from 'cheerio';
import { extractPdfLines, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  rowCarriesContact,
  words,
} from '../state-local-rosters/types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  HolderName,
} from '../state-local-rosters/types.ts';
import { containsPii, scrubPiiText } from '../state-local-rosters/unopposed-winners.ts';
import { ocrPdfPages } from './officer-page-extract.ts';

export const SOURCE_IDS = ['wv-sao-chief-inspector-audits'] as const;

export const WV_SAO_AUDITS_KEY = 'wv-sao-chief-inspector-audits';
export const WV_SAO_DEFAULT_URL = 'https://www.wvsao.gov/ChiefInspector/Default';

export type WvSaoEntityType = 'county_commission' | 'board_of_education' | 'municipality';

export const WV_SAO_AUDIT_YEARS = [2026, 2025] as const;

export const WV_SAO_AUDITS: DirectorySource = {
  key: WV_SAO_AUDITS_KEY,
  state: 'WV',
  name: 'West Virginia State Auditor Chief Inspector Division Audit Reports',
  publisher: 'West Virginia State Auditor, Chief Inspector Division',
  url: WV_SAO_DEFAULT_URL,
  hosts: ['www.wvsao.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: WV_SAO_DEFAULT_URL,
    sentence:
      'Public county commission, board of education, and municipal audited financial statements published by the West Virginia State Auditor Chief Inspector Division; lists elective officials with exact term start and end dates.',
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Reads FY 2025 and FY 2026 county commission, board of education, and municipal audit PDFs from wvsao.gov/ChiefInspector/Default; skips ACEE filings, parses the Elective officials page with term start/end dates, selects the later line when an office changed mid-year, guards inverted date typos, drops ended terms, and strips PII.',
};

const ALLOWED_WV_HOSTS: ReadonlySet<string> = new Set(['www.wvsao.gov', 'wvsao.gov']);
const MAX_HTML_BYTES = 5_000_000;
const MAX_PDF_BYTES = 20_000_000;

function isAllowedWvUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_WV_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export type WvSaoAuditPaper = {
  readonly entityType: WvSaoEntityType;
  readonly entityName: string;
  readonly county: string;
  readonly fiscalYearEnd: string | null;
  readonly releasedOn: string | null;
  readonly title: string;
  readonly pdfUrl: string;
};

const ACEE_RE = /\bACEE\b/iu;

/** Returns `true` when an audit title or filename is an ACEE examination report (names nobody). */
export function isWvAceePaper(titleOrUrl: string): boolean {
  return ACEE_RE.test(titleOrUrl);
}

function parseUsDate(raw: string): string | null {
  const s = words(raw);
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(s);
  if (iso?.[1] && iso[2] && iso[3]) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/u.exec(s);
  if (!us?.[1] || !us[2] || !us[3]) return null;
  const month = Number(us[1]);
  const day = Number(us[2]);
  const year = us[3].length === 2 ? 2000 + Number(us[3]) : Number(us[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2050) return null;
  const isoOut = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${isoOut}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === isoOut
    ? isoOut
    : null;
}

/**
 * Parses search-result HTML from `https://www.wvsao.gov/ChiefInspector/Default` into audit paper
 * descriptors, skipping all `ACEE` filings and selecting the newest released report per entity.
 */
export function parseWvSaoAuditSearchHtml(
  html: string,
  entityType: WvSaoEntityType,
  baseUrl = WV_SAO_DEFAULT_URL,
): readonly WvSaoAuditPaper[] {
  const $ = load(html);
  const papers: WvSaoAuditPaper[] = [];
  const seen = new Set<string>();

  $('table tr').each((_idx, tr) => {
    const link = $(tr)
      .find('a[href]')
      .toArray()
      .find((a) => /\.pdf(?:$|\?)|Download|Report|GetFile/iu.test($(a).attr('href')?.trim() ?? ''));
    if (!link) return;

    const href = $(link).attr('href')?.trim() ?? '';
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (!ALLOWED_WV_HOSTS.has(resolved.hostname.toLowerCase())) return;

    const cells = $(tr)
      .children('td')
      .toArray()
      .map((td) => words($(td).text()));
    const title = words($(link).text()) || cells.join(' ');
    if (isWvAceePaper(`${title} ${resolved.pathname}`)) return;
    if (seen.has(resolved.href)) return;

    const entityName = words(
      cells[0] ||
        title
          .replace(/^\d+_?/u, '')
          .replace(/\s+\d{2}\s+\d{2}\s+20\d{2}.*$/u, '')
          .replace(/\.pdf$/iu, ''),
    );
    if (entityName === '' || containsPii(entityName)) return;

    const countyCell =
      cells.find((c, i) => i > 0 && /^[A-Za-z][A-Za-z .'-]{2,30}$/u.test(c) && !/\d/u.test(c)) ??
      entityName.replace(/\s+County\s+(?:Commission|Board\s+of\s+Education).*$/iu, '');
    const county = words(countyCell).replace(/\s+County$/iu, '');

    const dates = cells.map(parseUsDate).filter((d): d is string => d !== null);
    const fiscalYearEnd = dates[0] ?? null;
    const releasedOn = dates[1] ?? dates[0] ?? null;

    seen.add(resolved.href);
    papers.push({
      entityType,
      entityName,
      county,
      fiscalYearEnd,
      releasedOn,
      title,
      pdfUrl: resolved.href,
    });
  });

  // Deduplicate by entity keeping newest fiscalYearEnd / releasedOn.
  const best = new Map<string, WvSaoAuditPaper>();
  for (const paper of papers) {
    const key = `${paper.entityType}|${paper.county.toLowerCase()}|${paper.entityName.toLowerCase()}`;
    const prev = best.get(key);
    if (
      prev === undefined ||
      (paper.fiscalYearEnd ?? '') > (prev.fiscalYearEnd ?? '') ||
      ((paper.fiscalYearEnd ?? '') === (prev.fiscalYearEnd ?? '') &&
        (paper.releasedOn ?? '') > (prev.releasedOn ?? ''))
    ) {
      best.set(key, paper);
    }
  }
  return [...best.values()];
}

export type WvElectiveOfficialEntry = {
  readonly officeKey: string;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly holder: HolderName;
  readonly role: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly invertedTermTypo: boolean;
  readonly quote: string;
};

const WV_NON_ELECTIVE_RE =
  /\b(?:county\s+administrator|administrator|superintendent|treasurer\s+of\s+board|finance\s+director|chief\s+school\s+business|director|attorney\s+for|assistant\s+prosecut|deputy\s+clerk|deputy\s+sheriff|secretary|accountant|\bcpa\b|auditor|appointed)\b/iu;

function canonicalizeWvOffice(
  rawOffice: string,
  entityType: WvSaoEntityType,
): {
  readonly officeKey: string;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly isMultiSeat: boolean;
} | null {
  const s = words(rawOffice).toLowerCase();
  if (s === '' || WV_NON_ELECTIVE_RE.test(s)) return null;

  if (entityType === 'county_commission') {
    if (
      /\b(?:county\s+)?commissioner\b|\bpresident\b/iu.test(s) &&
      !/\bboard\s+of\s+education\b/iu.test(s)
    ) {
      return {
        officeKey: 'county-commissioner',
        officeTitle: 'County Commissioner',
        bodyName: 'County Commission',
        role: /\bpresident\b/iu.test(s) ? 'President' : 'Commissioner',
        isMultiSeat: true,
      };
    }
    if (/\bcounty\s+clerk\b|\bclerk\s+of\s+(?:the\s+)?county\s+commission\b/iu.test(s)) {
      return {
        officeKey: 'county-clerk',
        officeTitle: 'County Clerk',
        bodyName: null,
        role: null,
        isMultiSeat: false,
      };
    }
    if (/\bcircuit\s+clerk\b|\bclerk\s+of\s+(?:the\s+)?circuit\s+court\b/iu.test(s)) {
      return {
        officeKey: 'circuit-clerk',
        officeTitle: 'Circuit Clerk',
        bodyName: null,
        role: null,
        isMultiSeat: false,
      };
    }
    if (/\bsheriff\b/iu.test(s)) {
      return {
        officeKey: 'sheriff',
        officeTitle: 'Sheriff',
        bodyName: null,
        role: null,
        isMultiSeat: false,
      };
    }
    if (/\bprosecut(?:ing|or)\s*(?:attorney)?\b/iu.test(s)) {
      return {
        officeKey: 'prosecuting-attorney',
        officeTitle: 'Prosecuting Attorney',
        bodyName: null,
        role: null,
        isMultiSeat: false,
      };
    }
    if (/\bassessor\b/iu.test(s)) {
      return {
        officeKey: 'assessor',
        officeTitle: 'Assessor',
        bodyName: null,
        role: null,
        isMultiSeat: false,
      };
    }
    return null;
  }

  if (entityType === 'board_of_education') {
    if (/\b(?:president|vice\s*[- ]?president|board\s+member|member)\b/iu.test(s)) {
      const role = /\bvice\s*[- ]?president\b/iu.test(s)
        ? 'Vice President'
        : /\bpresident\b/iu.test(s)
          ? 'President'
          : 'Member';
      return {
        officeKey: 'school-board-member',
        officeTitle: 'Board of Education Member',
        bodyName: 'Board of Education',
        role,
        isMultiSeat: true,
      };
    }
    return null;
  }

  // Municipality
  if (/\bmayor\b/iu.test(s)) {
    return {
      officeKey: 'mayor',
      officeTitle: 'Mayor',
      bodyName: null,
      role: 'Mayor',
      isMultiSeat: false,
    };
  }
  if (/\brecorder\b/iu.test(s)) {
    return {
      officeKey: 'recorder',
      officeTitle: 'Recorder',
      bodyName: null,
      role: null,
      isMultiSeat: false,
    };
  }
  if (/\btreasurer\b/iu.test(s)) {
    return {
      officeKey: 'treasurer',
      officeTitle: 'Treasurer',
      bodyName: null,
      role: null,
      isMultiSeat: false,
    };
  }
  if (/\bcouncil\b|\balderm\w*\b|\bward\b|\bat[- ]large\b/iu.test(s)) {
    return {
      officeKey: 'council-member',
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: 'Council Member',
      isMultiSeat: true,
    };
  }
  return null;
}

const TERM_SPAN_RE =
  /(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\s*(?:[-–—]|to|through|thru)\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|present|current|ongoing)/iu;

/**
 * Parses the `Elective` officials section of a West Virginia State Auditor PDF report:
 * - Resolves mid-term single-seat transitions (such as a sheriff changing mid-year) by picking the
 *   line with the later `termStart` / `termEnd`.
 * - Flags and neutralizes inverted date typos (`termEnd < termStart`, e.g. Pocahontas County).
 * - Drops officials whose valid `termEnd` has already passed before `today`.
 */
export function parseWvAuditElectivePage(
  pages: readonly string[],
  meta: {
    readonly entityType: WvSaoEntityType;
    readonly county: string;
    readonly entityName: string;
    readonly fiscalYearEnd: string | null;
    readonly sourceUrl: string;
    readonly today: string;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly entries: readonly WvElectiveOfficialEntry[];
  readonly droppedEndedCount: number;
  readonly invertedTypoCount: number;
} {
  const electivePages = pages.filter((p) => /\bElective\b/iu.test(p));
  if (electivePages.length === 0) {
    return { rows: [], entries: [], droppedEndedCount: 0, invertedTypoCount: 0 };
  }

  const parsedEntries: (WvElectiveOfficialEntry & { readonly isMultiSeat: boolean })[] = [];
  let invertedTypoCount = 0;

  for (const page of electivePages) {
    const lines = page
      .split(/\r?\n/u)
      .map((l) => words(scrubPiiText(l).text))
      .filter(Boolean);

    let inElective = false;
    let currentOfficeHeader: string | null = null;

    for (const line of lines) {
      if (/\bElective\b/iu.test(line)) {
        inElective = true;
        continue;
      }
      if (
        inElective &&
        /\b(?:Appointive|Appointed\s+Officials?|Administrative\s+Staff)\b/iu.test(line)
      ) {
        inElective = false;
        continue;
      }
      if (!inElective) continue;

      const spanMatch = TERM_SPAN_RE.exec(line);
      if (spanMatch === null) {
        // Possible office subheading such as "County Commission:" or "Board of Education:"
        if (canonicalizeWvOffice(line.replace(/:$/u, ''), meta.entityType) !== null) {
          currentOfficeHeader = line.replace(/:$/u, '').trim();
        }
        continue;
      }

      const termStart = parseUsDate(spanMatch[1] ?? '');
      const rawEndToken = (spanMatch[2] ?? '').trim();
      let termEnd = /^(?:present|current|ongoing)$/iu.test(rawEndToken)
        ? null
        : parseUsDate(rawEndToken);
      let invertedTermTypo = false;

      if (termStart !== null && termEnd !== null && termEnd < termStart) {
        // Guard against audit typography errors (e.g. Pocahontas printing end before start).
        invertedTermTypo = true;
        invertedTypoCount += 1;
        termEnd = null;
      }

      const prefix = words(line.slice(0, spanMatch.index));
      if (prefix === '' || containsPii(prefix)) continue;

      // Split prefix into office + person name (either `Office: Name`, `Office - Name`, `Name, Office`, or under subheading).
      let rawOffice = '';
      let rawName = '';

      const colonSplit = /^([^:–—|]+?)\s*[:–—|]\s*(.+)$/u.exec(prefix);
      const knownPrefixOffice =
        /^(County\s+Commissioner|County\s+Commission\s+President|County\s+Clerk|Circuit\s+Clerk|Sheriff|Prosecuting\s+Attorney|Assessor|Board\s+President|Vice\s*[- ]?President|President|Board\s+Member|Member|Mayor|Recorder|Treasurer|Council\s*Member)\s+(.+)$/iu.exec(
          prefix,
        );
      const trailingOffice =
        /^(.+?),\s*(County\s+Commissioner|County\s+Clerk|Circuit\s+Clerk|Sheriff|Prosecuting\s+Attorney|Assessor|President|Vice\s*[- ]?President|Board\s+Member|Member|Mayor|Recorder|Treasurer|Council\s*Member)$/iu.exec(
          prefix,
        );

      if (colonSplit?.[1] && colonSplit[2]) {
        const left = words(colonSplit[1]);
        const right = words(colonSplit[2]);
        if (canonicalizeWvOffice(left, meta.entityType) !== null) {
          rawOffice = left;
          rawName = right;
        } else if (canonicalizeWvOffice(right, meta.entityType) !== null) {
          rawName = left;
          rawOffice = right;
        }
      } else if (knownPrefixOffice?.[1] && knownPrefixOffice[2]) {
        rawOffice = words(knownPrefixOffice[1]);
        rawName = words(knownPrefixOffice[2]);
      } else if (trailingOffice?.[1] && trailingOffice[2]) {
        rawName = words(trailingOffice[1]);
        rawOffice = words(trailingOffice[2]);
      } else if (currentOfficeHeader !== null) {
        rawOffice = currentOfficeHeader;
        rawName = prefix;
      }

      if (rawOffice === '' || rawName === '') continue;
      const office = canonicalizeWvOffice(rawOffice, meta.entityType);
      if (office === null) continue;

      const cleanName = words(
        rawName.replace(/,\s*(?:President|Vice\s*[- ]?President|Member|Commissioner)$/iu, ''),
      );
      if (containsPii(cleanName)) continue;
      const holder = holderName(cleanName);
      if (!holder?.first || !holder.last || hasUnsafeComma(cleanName, holder)) continue;

      parsedEntries.push({
        officeKey: office.officeKey,
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        holder,
        role: office.role,
        termStart,
        termEnd,
        invertedTermTypo,
        isMultiSeat: office.isMultiSeat,
        quote: words(
          `WV SAO Audit (${meta.fiscalYearEnd ?? 'FY2025'}): ${meta.entityName} | Elective | ${office.officeTitle}: ${holder.full} (${termStart ?? '?'} to ${termEnd ?? (invertedTermTypo ? 'date typo held' : 'present')})`,
        ),
      });
    }
  }

  // For single-seat offices (Sheriff, County Clerk, Circuit Clerk, Assessor, Prosecutor, Mayor,
  // Recorder), when two lines appear for the same office, the later termStart/termEnd wins!
  const singleSeatBest = new Map<string, (typeof parsedEntries)[number]>();
  const multiSeatEntries: (typeof parsedEntries)[number][] = [];

  for (const entry of parsedEntries) {
    if (entry.isMultiSeat) {
      multiSeatEntries.push(entry);
      continue;
    }
    const prev = singleSeatBest.get(entry.officeKey);
    if (prev === undefined) {
      singleSeatBest.set(entry.officeKey, entry);
      continue;
    }
    const newerStart = (entry.termStart ?? '') > (prev.termStart ?? '');
    const sameStartNewerEnd =
      (entry.termStart ?? '') === (prev.termStart ?? '') &&
      (entry.termEnd ?? '9999-12-31') > (prev.termEnd ?? '9999-12-31');
    if (newerStart || sameStartNewerEnd) {
      singleSeatBest.set(entry.officeKey, entry);
    }
  }

  const resolvedAll = [...singleSeatBest.values(), ...multiSeatEntries];
  const activeEntries: WvElectiveOfficialEntry[] = [];
  const rawRows: DirectoryRow[] = [];
  let droppedEndedCount = 0;

  const unitKind: DirectoryUnitKind =
    meta.entityType === 'county_commission'
      ? 'county'
      : meta.entityType === 'board_of_education'
        ? 'school_district'
        : 'city';
  const unitName =
    meta.entityType === 'county_commission' ? `${meta.county} County` : meta.entityName;

  for (const entry of resolvedAll) {
    // A valid termEnd before today means the person has left office.
    if (entry.termEnd !== null && entry.termEnd < meta.today) {
      droppedEndedCount += 1;
      continue;
    }

    activeEntries.push(entry);
    const row = directoryRow({
      directory: WV_SAO_AUDITS_KEY,
      unit: {
        state: 'WV',
        kind: unitKind,
        name: unitName,
        county: meta.county,
      },
      officeTitle: entry.officeTitle,
      bodyName: entry.bodyName,
      holder: entry.holder,
      role: entry.role,
      termStart: entry.termStart,
      termEnd: entry.termEnd,
      selection: 'elected',
      asOf: meta.fiscalYearEnd,
      readOn: meta.today,
      sourceUrl: meta.sourceUrl,
      quote: entry.quote,
    });
    if (!rowCarriesContact(row)) {
      rawRows.push(row);
    }
  }

  return {
    rows: cleanRows(rawRows).rows,
    entries: activeEntries,
    droppedEndedCount,
    invertedTypoCount,
  };
}

async function streamWvBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string }
> {
  if (!isAllowedWvUrl(url)) return { kind: 'fetch_error', url };
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'WV',
      maxBytes,
      transientStream: true,
      followRedirect: isAllowedWvUrl,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, bytes: Buffer.concat(chunks) };
}

async function extractWvAuditPages(
  bytes: Uint8Array,
  ocrFallback?: (pdfBytes: Uint8Array) => Promise<readonly string[]>,
): Promise<readonly string[]> {
  let pages: readonly string[] = [];
  try {
    const extracted = await extractPdfLines(bytes);
    pages = extracted.text.split('\f');
  } catch (error) {
    if (!(error instanceof PdfUnreadable)) {
      pages = [];
    }
  }
  if (pages.slice(0, 12).some((p) => /\bElective\b/iu.test(p))) {
    return pages;
  }
  const ocr = await (ocrFallback ?? ocrPdfPages)(bytes).catch(() => []);
  return ocr.length > 0 ? ocr : pages;
}

export type ReadWvSaoAuditsOptions = {
  readonly papers?: readonly WvSaoAuditPaper[];
  readonly maxReports?: number;
  readonly extractPages?: (bytes: Uint8Array) => Promise<readonly string[]>;
};

/**
 * Reads West Virginia State Auditor Chief Inspector Division audit PDFs (County Commissions,
 * Boards of Education, and Municipalities), skipping ACEE papers, extracting the `Elective`
 * officials page with exact term dates, resolving mid-term officer transitions, and returning
 * contact-free `DirectoryRow` records.
 */
export async function readWvSaoAudits(
  ctx: RunContext,
  options: ReadWvSaoAuditsOptions = {},
): Promise<DirectoryRead> {
  const directory = WV_SAO_AUDITS_KEY;
  const extractPages = options.extractPages ?? ((bytes: Uint8Array) => extractWvAuditPages(bytes));

  const targetPapers: WvSaoAuditPaper[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];

  if (options.papers !== undefined) {
    targetPapers.push(...options.papers.filter((p) => !isWvAceePaper(`${p.title} ${p.pdfUrl}`)));
  } else {
    const indexRes = await streamWvBytes(ctx, WV_SAO_DEFAULT_URL, MAX_HTML_BYTES);
    if (indexRes.kind === 'refused') {
      return { kind: 'refused', directory, url: indexRes.url, status: indexRes.status };
    }
    if (indexRes.kind !== 'ok') {
      return { kind: 'fetch_error', directory, url: WV_SAO_DEFAULT_URL };
    }
    const html = Buffer.from(indexRes.bytes).toString('utf8');
    targetPapers.push(...parseWvSaoAuditSearchHtml(html, 'county_commission', indexRes.url));
  }

  const limit = options.maxReports ?? targetPapers.length;
  const allRows: DirectoryRow[] = [];
  let documents = 0;

  for (const paper of targetPapers.slice(0, Math.max(0, limit))) {
    if (isWvAceePaper(`${paper.title} ${paper.pdfUrl}`)) continue;
    const pdfRes = await streamWvBytes(ctx, paper.pdfUrl, MAX_PDF_BYTES);
    if (pdfRes.kind === 'deferred') break;
    if (pdfRes.kind === 'refused') {
      refused.push(pdfRes.url);
      break;
    }
    if (pdfRes.kind !== 'ok') {
      failed.push(paper.pdfUrl);
      continue;
    }

    documents += 1;
    const pages = await extractPages(pdfRes.bytes);
    const parsed = parseWvAuditElectivePage(pages, {
      entityType: paper.entityType,
      county: paper.county,
      entityName: paper.entityName,
      fiscalYearEnd: paper.fiscalYearEnd,
      sourceUrl: pdfRes.url,
      today: ctx.today,
    });
    if (parsed.rows.length > 0) {
      allRows.push(...parsed.rows);
    } else {
      unreadLines.push(`WV ${paper.entityName}: no active Elective officials found`);
    }
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
