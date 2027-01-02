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
export const WV_SAO_RESULTS_URL = 'https://www.wvsao.gov/ChiefInspector/pdfauditResults';

export type WvSaoEntityType = 'county_commission' | 'board_of_education' | 'municipality';

/** Entity-type form option values used by `wvsao.gov/ChiefInspector/Default`. */
export const WV_SAO_ENTITY_TYPE_CODES: Readonly<Record<WvSaoEntityType, string>> = {
  board_of_education: '1',
  county_commission: '2',
  municipality: '4',
};

export const WV_SAO_AUDIT_YEARS = [2026, 2025] as const;

/** Default nightly paper cap for live WV SAO Chief Inspector searches (counties prioritized first). */
export const DEFAULT_WV_SAO_MAX_REPORTS = 80;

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

export type WvSaoPostback = {
  readonly actionUrl: string;
  readonly fields: Readonly<Record<string, string>>;
};

export type WvSaoAuditPaper = {
  readonly entityType: WvSaoEntityType;
  readonly entityName: string;
  readonly county: string;
  readonly fiscalYearEnd: string | null;
  readonly releasedOn: string | null;
  readonly title: string;
  readonly pdfUrl: string;
  /** Present when the Chief Inspector results card downloads the PDF via an ASP.NET WebForms postback. */
  readonly postback?: WvSaoPostback;
};

const ACEE_RE = /\bACEE\b/iu;

/** Returns `true` when an audit title or filename is an ACEE examination report (names nobody). */
export function isWvAceePaper(titleOrUrl: string): boolean {
  return ACEE_RE.test(titleOrUrl);
}

const MONTH_NAME_MAP: Readonly<Record<string, number>> = {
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

function makeIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2050) return null;
  const isoOut = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${isoOut}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === isoOut
    ? isoOut
    : null;
}

function parseUsDate(raw: string): string | null {
  const s = words(raw);
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(s);
  if (iso?.[1] && iso[2] && iso[3]) {
    return makeIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const named =
    /\b(January|Jan\.?|February|Feb\.?|March|Mar\.?|April|Apr\.?|May|June|Jun\.?|July|Jul\.?|August|Aug\.?|September|Sept?\.?|October|Oct\.?|November|Nov\.?|December|Dec\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      s,
    );
  if (named?.[1] && named[2] && named[3]) {
    const month = MONTH_NAME_MAP[named[1].replace(/\.$/u, '').toLowerCase()];
    if (month !== undefined) {
      return makeIsoDate(Number(named[3]), month, Number(named[2]));
    }
  }
  const us = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/u.exec(s);
  if (!us?.[1] || !us[2] || !us[3]) return null;
  const month = Number(us[1]);
  const day = Number(us[2]);
  const year = us[3].length === 2 ? 2000 + Number(us[3]) : Number(us[3]);
  return makeIsoDate(year, month, day);
}

/** Extracts ASP.NET WebForms hidden form fields and action URL from a Chief Inspector HTML page. */
export function extractWvSaoFormState(
  html: string,
  pageUrl: string,
): {
  readonly actionUrl: string;
  readonly hiddenFields: Readonly<Record<string, string>>;
  readonly entitySelectName: string;
  readonly yearSelectName: string;
  readonly submitName: string | null;
  readonly submitValue: string | null;
} {
  const $ = load(html);
  const form = $('form').first();
  const rawAction = form.attr('action')?.trim() ?? '';
  let actionUrl = pageUrl;
  if (rawAction !== '') {
    try {
      const resolved = new URL(rawAction, pageUrl);
      if (isAllowedWvUrl(resolved.href)) actionUrl = resolved.href;
    } catch {
      // Keep pageUrl fallback.
    }
  }

  const hiddenFields: Record<string, string> = {};
  $('input[type="hidden"][name]').each((_idx, el) => {
    const name = $(el).attr('name')?.trim() ?? '';
    if (name !== '') hiddenFields[name] = $(el).attr('value') ?? '';
  });

  let entitySelectName = 'ctl00$MainContent$ddlEntityType';
  let yearSelectName = 'ctl00$MainContent$ddlFiscalYear';
  $('select[name]').each((_idx, el) => {
    const name = $(el).attr('name')?.trim() ?? '';
    const id = $(el).attr('id')?.trim() ?? '';
    const combined = `${name} ${id}`.toLowerCase();
    const optionValues = new Set(
      $(el)
        .find('option')
        .toArray()
        .map((opt) => ($(opt).attr('value') ?? '').trim()),
    );
    if (
      /entity.*type|gov.*type|subdivision/u.test(combined) ||
      (optionValues.has('1') && optionValues.has('2') && optionValues.has('4'))
    ) {
      entitySelectName = name;
    } else if (
      /fiscal|year|fy/u.test(combined) ||
      optionValues.has('2025') ||
      optionValues.has('2026')
    ) {
      yearSelectName = name;
    }
  });

  let submitName: string | null = null;
  let submitValue: string | null = null;
  $('input[type="submit"][name], button[type="submit"][name]').each((_idx, el) => {
    if (submitName !== null) return;
    const name = $(el).attr('name')?.trim() ?? '';
    const val = ($(el).attr('value') ?? words($(el).text())).trim();
    if (/search|submit|find|view/iu.test(`${name} ${val}`)) {
      submitName = name;
      submitValue = val || 'Search';
    }
  });

  return {
    actionUrl,
    hiddenFields,
    entitySelectName,
    yearSelectName,
    submitName,
    submitValue,
  };
}

/** Builds the URL-encoded ASP.NET WebForms search POST body for `wvsao.gov/ChiefInspector/Default`. */
export function buildWvSaoSearchBody(
  formState: ReturnType<typeof extractWvSaoFormState>,
  opts: { readonly entityType: WvSaoEntityType; readonly fiscalYear: number },
): Uint8Array {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(formState.hiddenFields)) {
    params.set(k, v);
  }
  params.set(formState.entitySelectName, WV_SAO_ENTITY_TYPE_CODES[opts.entityType]);
  params.set(formState.yearSelectName, String(opts.fiscalYear));
  if (formState.submitName !== null) {
    params.set(formState.submitName, formState.submitValue ?? 'Search');
  }
  return new TextEncoder().encode(params.toString());
}

function parseDoPostBackCall(
  raw: string,
): { readonly target: string; readonly arg: string } | null {
  const match = /__doPostBack\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]*)['"]\s*\)/iu.exec(raw);
  if (match?.[1] === undefined) return null;
  return { target: match[1], arg: match[2] ?? '' };
}

function extractDatesFromText(text: string): readonly string[] {
  const dates: string[] = [];
  const re =
    /\b(?:20\d{2}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|(?:January|Jan\.?|February|Feb\.?|March|Mar\.?|April|Apr\.?|May|June|Jun\.?|July|Jul\.?|August|Aug\.?|September|Sept?\.?|October|Oct\.?|November|Nov\.?|December|Dec\.?)\s+\d{1,2},?\s+20\d{2})\b/giu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const parsed = parseUsDate(m[0]);
    if (parsed !== null) dates.push(parsed);
  }
  return dates;
}

/**
 * Parses search-result HTML from `https://www.wvsao.gov/ChiefInspector/pdfauditResults` (or
 * `Default`) into audit paper descriptors, handling both live section cards with ASP.NET
 * WebForms postbacks and direct PDF link tables, skipping all `ACEE` filings and selecting the
 * newest released report per entity.
 */
export function parseWvSaoAuditSearchHtml(
  html: string,
  entityType: WvSaoEntityType,
  baseUrl = WV_SAO_RESULTS_URL,
): readonly WvSaoAuditPaper[] {
  const $ = load(html);
  const formState = extractWvSaoFormState(html, baseUrl);
  const papers: WvSaoAuditPaper[] = [];
  const seen = new Set<string>();

  const cleanEntityAndCounty = (
    rawEntity: string,
    rawCounty: string | null,
  ): { readonly entityName: string; readonly county: string } | null => {
    const entityName = words(
      rawEntity
        .replace(/^\d+_?/u, '')
        .replace(/\s+\d{2}\s+\d{2}\s+20\d{2}.*$/u, '')
        .replace(/\.pdf$/iu, ''),
    );
    if (entityName === '' || containsPii(entityName)) return null;
    const countyRaw =
      rawCounty && rawCounty.trim() !== ''
        ? rawCounty
        : entityName.replace(/\s+County\s+(?:Commission|Board\s+of\s+Education).*$/iu, '');
    const county = words(countyRaw).replace(/\s+County$/iu, '');
    return { entityName, county };
  };

  // 1. Live section cards / result panels carrying ASP.NET postbacks (or direct PDF links).
  const cardSelector =
    'section, article, .card, .audit-card, .result-card, .panel, .list-group-item';
  $(cardSelector).each((_idx, cardEl) => {
    const card = $(cardEl);
    // Avoid double-matching an outer container wrapping inner cards.
    if (card.find(cardSelector).length > 0) return;

    const trigger = card
      .find('a[href], input[type="submit"][name], button[name], button[onclick]')
      .toArray()
      .find((el) => {
        const href = $(el).attr('href')?.trim() ?? '';
        const onclick = $(el).attr('onclick')?.trim() ?? '';
        const name = $(el).attr('name')?.trim() ?? '';
        const label = words($(el).text() || $(el).attr('value') || '');
        if (/__doPostBack\(/iu.test(href) || /__doPostBack\(/iu.test(onclick)) return true;
        if (/\.pdf(?:$|\?)|Download|Report|GetFile/iu.test(href)) return true;
        if (
          name !== '' &&
          /view|download|pdf|report|audit|open/iu.test(`${name} ${label}`) &&
          !/search|reset|back|new/iu.test(`${name} ${label}`)
        ) {
          return true;
        }
        return false;
      });
    if (!trigger) return;

    const cardText = words(card.text());
    const headingText = words(
      card.find('h1, h2, h3, h4, h5, .card-title, .entity-name, strong').first().text(),
    );
    const triggerLabel = words($(trigger).text() || $(trigger).attr('value') || '');
    const title = headingText || triggerLabel || cardText;
    if (isWvAceePaper(`${title} ${cardText}`)) return;

    const href = $(trigger).attr('href')?.trim() ?? '';
    const onclick = $(trigger).attr('onclick')?.trim() ?? '';
    const pb = parseDoPostBackCall(href) ?? parseDoPostBackCall(onclick);

    let pdfUrl: string;
    let postback: WvSaoPostback | undefined;
    if (pb !== null) {
      const fields: Record<string, string> = {
        ...formState.hiddenFields,
        __EVENTTARGET: pb.target,
        __EVENTARGUMENT: pb.arg,
      };
      postback = { actionUrl: formState.actionUrl, fields };
      pdfUrl = `${formState.actionUrl}#postback=${encodeURIComponent(`${pb.target}:${pb.arg}`)}`;
    } else if (href !== '' && !href.startsWith('javascript:')) {
      try {
        const resolved = new URL(href, baseUrl);
        if (!ALLOWED_WV_HOSTS.has(resolved.hostname.toLowerCase())) return;
        if (isWvAceePaper(resolved.pathname)) return;
        pdfUrl = resolved.href;
      } catch {
        return;
      }
    } else {
      const submitName = $(trigger).attr('name')?.trim() ?? '';
      if (submitName === '') return;
      const submitVal = ($(trigger).attr('value') ?? triggerLabel) || 'View';
      const fields: Record<string, string> = {
        ...formState.hiddenFields,
        [submitName]: submitVal,
      };
      postback = { actionUrl: formState.actionUrl, fields };
      pdfUrl = `${formState.actionUrl}#submit=${encodeURIComponent(submitName)}`;
    }

    if (seen.has(pdfUrl)) return;

    const countyMatch =
      /\bCounty\s*:\s*([A-Za-z][A-Za-z .'-]{1,30}?)(?=\s+(?:Fiscal|FY|Period|Release|Report|Audit|View|Download|\d)|$)/iu.exec(
        cardText,
      );
    const entityMatch =
      /\bEntity(?:\s+Name)?\s*:\s*([^|]+?)(?=\s+(?:County|Fiscal|FY|Period|Release|Report|Audit)\s*:|$)/iu.exec(
        cardText,
      );
    const cleaned = cleanEntityAndCounty(
      entityMatch?.[1] || headingText || triggerLabel,
      countyMatch?.[1] ?? null,
    );
    if (cleaned === null) return;

    const fyMatch =
      /\b(?:Fiscal\s+Year\s*(?:End(?:ed|ing)?)?|FYE?|Period\s+End(?:ed|ing)?)\s*[:#]?\s*([A-Za-z0-9,./ -]{6,24})/iu.exec(
        cardText,
      );
    const relMatch =
      /\b(?:Released?|Issued|Filed|Posted|Date\s+Released)\s*[:#]?\s*([A-Za-z0-9,./ -]{6,24})/iu.exec(
        cardText,
      );
    const allDates = extractDatesFromText(cardText);
    const fiscalYearEnd = (fyMatch?.[1] ? parseUsDate(fyMatch[1]) : null) ?? allDates[0] ?? null;
    const releasedOn =
      (relMatch?.[1] ? parseUsDate(relMatch[1]) : null) ?? allDates[1] ?? allDates[0] ?? null;

    seen.add(pdfUrl);
    papers.push({
      entityType,
      entityName: cleaned.entityName,
      county: cleaned.county,
      fiscalYearEnd,
      releasedOn,
      title,
      pdfUrl,
      ...(postback !== undefined ? { postback } : {}),
    });
  });

  // 2. Table rows carrying direct PDF links or ASP.NET postback links/buttons.
  $('table tr').each((_idx, tr) => {
    const link = $(tr)
      .find('a[href], input[type="submit"][name], button[name]')
      .toArray()
      .find((el) => {
        const href = $(el).attr('href')?.trim() ?? '';
        const onclick = $(el).attr('onclick')?.trim() ?? '';
        return (
          /\.pdf(?:$|\?)|Download|Report|GetFile/iu.test(href) ||
          /__doPostBack\(/iu.test(href) ||
          /__doPostBack\(/iu.test(onclick)
        );
      });
    if (!link) return;

    const href = $(link).attr('href')?.trim() ?? '';
    const onclick = $(link).attr('onclick')?.trim() ?? '';
    const pb = parseDoPostBackCall(href) ?? parseDoPostBackCall(onclick);

    const cells = $(tr)
      .children('td')
      .toArray()
      .map((td) => words($(td).text()));
    const title = words($(link).text()) || cells.join(' ');

    let pdfUrl: string;
    let postback: WvSaoPostback | undefined;
    if (pb !== null) {
      if (isWvAceePaper(`${title} ${cells.join(' ')}`)) return;
      const fields: Record<string, string> = {
        ...formState.hiddenFields,
        __EVENTTARGET: pb.target,
        __EVENTARGUMENT: pb.arg,
      };
      postback = { actionUrl: formState.actionUrl, fields };
      pdfUrl = `${formState.actionUrl}#postback=${encodeURIComponent(`${pb.target}:${pb.arg}`)}`;
    } else {
      let resolved: URL;
      try {
        resolved = new URL(href, baseUrl);
      } catch {
        return;
      }
      if (!ALLOWED_WV_HOSTS.has(resolved.hostname.toLowerCase())) return;
      if (isWvAceePaper(`${title} ${resolved.pathname}`)) return;
      pdfUrl = resolved.href;
    }

    if (seen.has(pdfUrl)) return;

    const countyCell =
      cells.find((c, i) => i > 0 && /^[A-Za-z][A-Za-z .'-]{2,30}$/u.test(c) && !/\d/u.test(c)) ??
      null;
    const cleaned = cleanEntityAndCounty(cells[0] || title, countyCell);
    if (cleaned === null) return;

    const dates = cells.map(parseUsDate).filter((d): d is string => d !== null);
    const fiscalYearEnd = dates[0] ?? null;
    const releasedOn = dates[1] ?? dates[0] ?? null;

    seen.add(pdfUrl);
    papers.push({
      entityType,
      entityName: cleaned.entityName,
      county: cleaned.county,
      fiscalYearEnd,
      releasedOn,
      title,
      pdfUrl,
      ...(postback !== undefined ? { postback } : {}),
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

const WV_DATE_TOKEN =
  '(?:\\d{1,2}[/-]\\d{1,2}[/-]\\d{2,4}|(?:January|Jan\\.?|February|Feb\\.?|March|Mar\\.?|April|Apr\\.?|May|June|Jun\\.?|July|Jul\\.?|August|Aug\\.?|September|Sept?\\.?|October|Oct\\.?|November|Nov\\.?|December|Dec\\.?)\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+20\\d{2})';

const TERM_SPAN_RE = new RegExp(
  `(${WV_DATE_TOKEN})\\s*(?:[-–—/]|\\bto\\b|\\bthrough\\b|\\bthru\\b)\\s*(${WV_DATE_TOKEN}|present|current|ongoing)`,
  'iu',
);

const SINGLE_TERM_END_RE = new RegExp(
  `(?:(?:term\\s+)?(?:expires?|ending|ends?)\\s*[:#-]?\\s*)?(${WV_DATE_TOKEN})\\s*$`,
  'iu',
);

const ELECTIVE_PAGE_HEADING_RE =
  /\b(?:elective(?:\s+officials?)?|elected\s+officials?|schedule\s+of\s+(?:county\s+|municipal\s+|city\s+|town\s+)?officials)\b/iu;

/**
 * Parses the `Elective` officials section of a West Virginia State Auditor PDF report:
 * - Supports both date ranges (`01/01/2025 - 12/31/2028`, `01-01-25 / 12-31-30`) and single term
 *   expiration dates (`June 30, 2027`).
 * - Carries the active office title down to subsequent continuation lines (successors or further
 *   commission/council/board members printed without repeating the office column).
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
  const electivePages = pages.filter((p) => ELECTIVE_PAGE_HEADING_RE.test(p));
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
      if (/\b(?:elective(?:\s+officials?)?|elected\s+officials?)\b/iu.test(line)) {
        inElective = true;
        continue;
      }
      if (
        !inElective &&
        /\bschedule\s+of\s+(?:county\s+|municipal\s+|city\s+|town\s+)?officials\b/iu.test(line)
      ) {
        inElective = true;
        continue;
      }
      if (
        inElective &&
        /\b(?:appointive|appointed\s+officials?|administrative\s+staff)\b/iu.test(line)
      ) {
        inElective = false;
        currentOfficeHeader = null;
        continue;
      }
      if (!inElective) continue;

      const spanMatch = TERM_SPAN_RE.exec(line);
      const singleEndMatch = spanMatch === null ? SINGLE_TERM_END_RE.exec(line) : null;
      if (spanMatch === null && singleEndMatch === null) {
        // Possible office subheading such as "County Commission:" or "Board of Education:"
        const strippedHeader = line.replace(/:$/u, '').trim();
        if (canonicalizeWvOffice(strippedHeader, meta.entityType) !== null) {
          currentOfficeHeader = strippedHeader;
        }
        continue;
      }

      let termStart: string | null = null;
      let termEnd: string | null = null;
      let dateMatchIndex = 0;

      if (spanMatch !== null) {
        termStart = parseUsDate(spanMatch[1] ?? '');
        const rawEndToken = (spanMatch[2] ?? '').trim();
        termEnd = /^(?:present|current|ongoing)$/iu.test(rawEndToken)
          ? null
          : parseUsDate(rawEndToken);
        dateMatchIndex = spanMatch.index;
      } else if (singleEndMatch !== null) {
        termStart = null;
        termEnd = parseUsDate(singleEndMatch[1] ?? '');
        dateMatchIndex = singleEndMatch.index;
        if (termEnd === null) continue;
      }

      let invertedTermTypo = false;

      if (termStart !== null && termEnd !== null && termEnd < termStart) {
        // Guard against audit typography errors (e.g. Pocahontas printing end before start).
        invertedTermTypo = true;
        invertedTypoCount += 1;
        termEnd = null;
      }

      const prefix = words(line.slice(0, dateMatchIndex))
        .replace(/[,;:\-–—]+$/u, '')
        .trim();
      if (prefix === '' || containsPii(prefix)) continue;

      // Split prefix into office + person name (either `Office: Name`, `Office - Name`, `Name, Office`, or carried-down office).
      let rawOffice = '';
      let rawName = '';

      const colonSplit = /^([^:–—|]+?)\s*[:–—|]\s*(.+)$/u.exec(prefix);
      const knownPrefixOffice =
        /^(County\s+Commission(?:er|\s+President)?|County\s+Clerk|Circuit\s+Clerk|Sheriff|Prosecuting\s+Attorney|Prosecutor|Assessor|Board\s+President|Vice\s*[- ]?President|President|Board\s+Member|Member|Mayor|Recorder|Treasurer|Council\s*Member|Councilman|Councilwoman|Council|Alderman)\s+(.+)$/iu.exec(
          prefix,
        );
      const trailingOffice =
        /^(.+?),\s*(County\s+Commissioner|County\s+Clerk|Circuit\s+Clerk|Sheriff|Prosecuting\s+Attorney|Assessor|President|Vice\s*[- ]?President|Board\s+Member|Member|Mayor|Recorder|Treasurer|Council\s*Member|Council)$/iu.exec(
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
      // Carry office down so a successor or further member printed on the next line without an
      // office label inherits the active office.
      currentOfficeHeader = rawOffice;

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

function mergeSessionCookies(
  jar: Map<string, string>,
  setCookies: readonly string[] | undefined,
): string | undefined {
  for (const header of setCookies ?? []) {
    const pair = header.split(';')[0]?.trim() ?? '';
    const eq = pair.indexOf('=');
    if (eq > 0) {
      jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
  if (jar.size === 0) return undefined;
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function streamWvBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
  opts: {
    readonly method?: 'GET' | 'POST';
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: Uint8Array;
    readonly cookieJar?: Map<string, string>;
  } = {},
): Promise<
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string }
> {
  if (!isAllowedWvUrl(url)) return { kind: 'fetch_error', url };
  const chunks: Uint8Array[] = [];
  const sessionCookie =
    opts.cookieJar && opts.cookieJar.size > 0
      ? [...opts.cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
      : undefined;
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'WV',
      maxBytes,
      transientStream: true,
      anonymousSession: true,
      followRedirect: isAllowedWvUrl,
      ...(opts.method !== undefined ? { method: opts.method } : {}),
      ...(opts.headers !== undefined ? { headers: opts.headers } : {}),
      ...(opts.body !== undefined ? { body: opts.body } : {}),
      ...(sessionCookie !== undefined ? { sessionCookie } : {}),
    },
    async (body, meta) => {
      if (opts.cookieJar !== undefined) {
        mergeSessionCookies(opts.cookieJar, meta.setCookies);
      }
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
  if (pages.slice(0, 12).some((p) => ELECTIVE_PAGE_HEADING_RE.test(p))) {
    return pages;
  }
  const ocr = await (ocrFallback ?? ocrPdfPages)(bytes).catch(() => []);
  return ocr.length > 0 ? ocr : pages;
}

export type WvSaoSearchQuery = {
  readonly entityType: WvSaoEntityType;
  readonly fiscalYear: number;
};

/** Default search plan: county commissions first, then school boards, then FY 2026 cities. */
export const DEFAULT_WV_SAO_SEARCH_QUERIES: readonly WvSaoSearchQuery[] = [
  { entityType: 'county_commission', fiscalYear: 2026 },
  { entityType: 'county_commission', fiscalYear: 2025 },
  { entityType: 'board_of_education', fiscalYear: 2026 },
  { entityType: 'board_of_education', fiscalYear: 2025 },
  { entityType: 'municipality', fiscalYear: 2026 },
];

export type ReadWvSaoAuditsOptions = {
  readonly papers?: readonly WvSaoAuditPaper[];
  readonly queries?: readonly WvSaoSearchQuery[];
  readonly maxReports?: number;
  readonly extractPages?: (bytes: Uint8Array) => Promise<readonly string[]>;
};

/**
 * Reads West Virginia State Auditor Chief Inspector Division audit PDFs (County Commissions,
 * Boards of Education, and Municipalities): submits the search form on `ChiefInspector/Default`
 * with an anonymous in-memory session cookie, opens `pdfauditResults`, triggers each report card's
 * WebForms postback (or direct PDF link), skips ACEE papers, extracts active `Elective` officials
 * with carried-down office headings and exact term dates, and returns contact-free `DirectoryRow`s.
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
  const cookieJar = new Map<string, string>();

  if (options.papers !== undefined) {
    targetPapers.push(...options.papers.filter((p) => !isWvAceePaper(`${p.title} ${p.pdfUrl}`)));
  } else {
    const startRes = await streamWvBytes(ctx, WV_SAO_DEFAULT_URL, MAX_HTML_BYTES, { cookieJar });
    if (startRes.kind === 'refused') {
      return { kind: 'refused', directory, url: startRes.url, status: startRes.status };
    }
    if (startRes.kind !== 'ok') {
      return { kind: 'fetch_error', directory, url: WV_SAO_DEFAULT_URL };
    }
    let searchHtml = Buffer.from(startRes.bytes).toString('utf8');
    let searchUrl = startRes.url;

    // If the landing page already carries direct audit listings (e.g. static fixture), capture them.
    const directPapers = parseWvSaoAuditSearchHtml(searchHtml, 'county_commission', searchUrl);
    if (directPapers.length > 0 && !/<form\b/iu.test(searchHtml)) {
      targetPapers.push(...directPapers);
    } else {
      const queries = options.queries ?? DEFAULT_WV_SAO_SEARCH_QUERIES;
      const seenEntity = new Set<string>();
      for (const query of queries) {
        const formState = extractWvSaoFormState(searchHtml, searchUrl);
        const searchBody = buildWvSaoSearchBody(formState, query);
        const postRes = await streamWvBytes(ctx, formState.actionUrl, MAX_HTML_BYTES, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            Accept: 'text/html',
          },
          body: searchBody,
          cookieJar,
        });
        if (postRes.kind === 'refused') {
          refused.push(postRes.url);
          break;
        }
        if (postRes.kind !== 'ok') {
          failed.push(formState.actionUrl);
          continue;
        }

        let resultsHtml = Buffer.from(postRes.bytes).toString('utf8');
        let resultsUrl = postRes.url;
        let parsedPapers = parseWvSaoAuditSearchHtml(resultsHtml, query.entityType, resultsUrl);

        if (parsedPapers.length === 0 && !/pdfauditResults/iu.test(resultsUrl)) {
          const resultsRes = await streamWvBytes(ctx, WV_SAO_RESULTS_URL, MAX_HTML_BYTES, {
            cookieJar,
          });
          if (resultsRes.kind === 'ok') {
            resultsHtml = Buffer.from(resultsRes.bytes).toString('utf8');
            resultsUrl = resultsRes.url;
            parsedPapers = parseWvSaoAuditSearchHtml(resultsHtml, query.entityType, resultsUrl);
          }
        }

        for (const paper of parsedPapers) {
          const entityKey = `${paper.entityType}|${paper.county.toLowerCase()}|${paper.entityName.toLowerCase()}`;
          if (seenEntity.has(entityKey)) continue;
          seenEntity.add(entityKey);
          targetPapers.push(paper);
        }

        // Refresh form state from Default before the next entity-type/year query if more remain.
        if (query !== queries[queries.length - 1]) {
          const nextStart = await streamWvBytes(ctx, WV_SAO_DEFAULT_URL, MAX_HTML_BYTES, {
            cookieJar,
          });
          if (nextStart.kind === 'ok') {
            searchHtml = Buffer.from(nextStart.bytes).toString('utf8');
            searchUrl = nextStart.url;
          }
        }
      }
    }
  }

  const limit = options.maxReports ?? DEFAULT_WV_SAO_MAX_REPORTS;
  const allRows: DirectoryRow[] = [];
  let documents = 0;

  for (const paper of targetPapers.slice(0, Math.max(0, limit))) {
    if (isWvAceePaper(`${paper.title} ${paper.pdfUrl}`)) continue;
    const pdfRes =
      paper.postback !== undefined
        ? await streamWvBytes(ctx, paper.postback.actionUrl, MAX_PDF_BYTES, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              Accept: 'application/pdf,application/octet-stream,*/*',
            },
            body: new TextEncoder().encode(new URLSearchParams(paper.postback.fields).toString()),
            cookieJar,
          })
        : await streamWvBytes(ctx, paper.pdfUrl, MAX_PDF_BYTES, { cookieJar });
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
      sourceUrl: paper.postback !== undefined ? WV_SAO_RESULTS_URL : pdfRes.url,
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
