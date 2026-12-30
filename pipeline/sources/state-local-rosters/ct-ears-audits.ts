// Connecticut Office of Policy and Management (OPM) EARS Municipal Audit Register reader.
//
// Reads the OPM Electronic Audit Reporting System (EARS) public audit register
// (`https://ears.opm.ct.gov/Public/Report.aspx`), tracking ascending upload IDs daily from
// October through June as Connecticut's 169 towns and cities file fiscal-year audits dated
// June 30. Extracts the principal/elected officials page from municipal audit PDFs:
// - Handles single-column and two-column officials pages (including Granby's two-column layout).
// - Skips regional school district and special district audits (which print no officials page).
// - Detects and skips stale officials pages (such as Tolland's prior-cycle list) whose printed
//   date or terms predate the audit's fiscal year end.
// - Emits rows dated to the June 30 fiscal year end (`asOf: YYYY-06-30`) strictly as corroboration
//   or fallback only where no newer official paper names the seat.
// - Strips all phone numbers, email addresses, street addresses, and CPA/auditor names in memory.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const CT_EARS_REGISTER_URL = 'https://ears.opm.ct.gov/Public/Report.aspx';
const CT_EARS_HOST = 'ears.opm.ct.gov';

export const CT_EARS_AUDITS: DirectorySource = {
  key: 'ct-ears-audits',
  state: 'CT',
  name: 'Connecticut OPM EARS Municipal Audits',
  publisher: 'Connecticut Office of Policy and Management',
  url: CT_EARS_REGISTER_URL,
  hosts: [CT_EARS_HOST],
  form: 'pdf',
  cadence: 'daily',
  terms: {
    decision: 'allow',
    url: 'https://portal.ct.gov/Policies/Disclaimer',
    sentence:
      'The State of Connecticut is dedicated to the practice of democracy and strongly believes in the free exchange of ideas.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'holder', 'selection', 'asOf'],
  notes:
    'Daily Oct-Jun scan of Connecticut OPM EARS municipal audit uploads (tracking ascending upload IDs); extracts June 30 fiscal-year-end principal officials pages (handling Granby 2-column layout, skipping stale lists like Tolland and non-municipal district/regional school audits) strictly as corroboration or fallback where no newer paper names the seat, stripping all contact and address text in memory.',
};

const MAX_HTML_BYTES = 5_000_000;
const MAX_PDF_BYTES = 25_000_000;
const SAME_ROW_TOLERANCE = 3;

/** Connecticut's 19 consolidated cities whose Census units are cities rather than towns. */
const CT_CONSOLIDATED_CITIES: ReadonlySet<string> = new Set([
  'Ansonia',
  'Bridgeport',
  'Bristol',
  'Danbury',
  'Derby',
  'Hartford',
  'Meriden',
  'Middletown',
  'Milford',
  'New Britain',
  'New Haven',
  'New London',
  'Norwalk',
  'Norwich',
  'Shelton',
  'Stamford',
  'Torrington',
  'Waterbury',
  'West Haven',
]);

export type CtEarsEntityKind = 'town' | 'city' | 'district' | 'regional_school';

export type CtEarsUploadEntry = {
  readonly uploadId: number;
  readonly entityName: string;
  readonly entityKind: CtEarsEntityKind;
  /** Fiscal year end ISO date (`YYYY-06-30`). */
  readonly fiscalYearEnd: string;
  readonly pdfUrl: string;
};

export type CtEarsRegisterParseResult = {
  readonly entries: readonly CtEarsUploadEntry[];
  readonly skippedNonMunicipal: number;
  readonly highestUploadId: number | null;
};

export type CtEarsAuditParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly staleReason: string | null;
  readonly unread: readonly string[];
  readonly twoColumnDetected: boolean;
};

export type ReadCtEarsAuditsOptions = {
  /** Only process uploads strictly newer than this ascending upload ID watermark. */
  readonly minUploadId?: number | undefined;
  /** Maximum number of municipal audit PDFs to fetch in one run. */
  readonly maxReports?: number | undefined;
  /** Optional custom PDF item extractor for deterministic unit tests. */
  readonly pdfItems?: PdfItemsReader | undefined;
};

/**
 * True during EARS's active municipal audit filing season (October through June).
 * Most Connecticut municipal FY audits arrive from October through June (peaking Dec-Mar).
 */
export function isCtEarsActiveSeason(isoDate: string): boolean {
  const m = /^\d{4}-(\d{2})-\d{2}$/u.exec(isoDate.trim());
  if (m?.[1] === undefined) return false;
  const month = Number(m[1]);
  return month >= 10 || (month >= 1 && month <= 6);
}

const REGIONAL_SCHOOL_RE =
  /\b(?:regional\s+school\s+district|region\s+#?\d+|rsd\s*#?\d+|regional\s+board\s+of\s+education|regional\s+education(?:al)?\s+service)\b/iu;

const SPECIAL_DISTRICT_RE =
  /\b(?:fire\s+district|water\s+district|sewer\s+district|tax(?:ing)?\s+district|lighting\s+district|improvement\s+(?:district|association)|beach\s+association|lake\s+(?:district|association)|housing\s+authority|transit\s+district|water\s+pollution\s+control\s+authority|resource\s+recovery\s+authority|metropolitan\s+district|water\s+authority|borough\s+of\b|special\s+services\s+district|regional\s+council\s+of\s+governments)\b/iu;

/** Classifies an EARS register entity name into town, city, regional school, or special district. */
export function classifyCtEarsEntity(rawName: string): {
  readonly name: string;
  readonly kind: CtEarsEntityKind;
} | null {
  const cleaned = words(rawName);
  if (cleaned === '') return null;
  if (REGIONAL_SCHOOL_RE.test(cleaned)) {
    return { name: cleaned, kind: 'regional_school' };
  }
  if (SPECIAL_DISTRICT_RE.test(cleaned)) {
    return { name: cleaned, kind: 'district' };
  }
  const stripped = words(
    cleaned
      .replace(/^(?:Town|City)\s+of\s+/iu, '')
      .replace(/,\s*(?:Connecticut|CT)$/iu, '')
      .replace(/\s+(?:Town|City)$/iu, ''),
  );
  if (stripped === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(stripped)) return null;
  const kind: CtEarsEntityKind = CT_CONSOLIDATED_CITIES.has(stripped) ? 'city' : 'town';
  return { name: stripped, kind };
}

function normalizeCtFiscalYearEnd(raw: string): string | null {
  const text = words(raw);
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(text);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const us = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(text);
  if (us?.[1] !== undefined && us[2] !== undefined && us[3] !== undefined) {
    return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  }
  const fyYear = /\b(?:FY\s*|June\s+30,?\s*)(20\d{2})\b/iu.exec(text)?.[1];
  if (fyYear !== undefined) return `${fyYear}-06-30`;
  const bareYear = /\b(20\d{2})\b/u.exec(text)?.[1];
  return bareYear !== undefined ? `${bareYear}-06-30` : null;
}

function resolveEarsPdfUrl(rawHref: string, pageUrl: string): string | null {
  const trimmed = rawHref.trim();
  if (trimmed === '') return null;
  try {
    const resolved = new URL(trimmed, pageUrl);
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== CT_EARS_HOST) {
      return null;
    }
    return resolved.href;
  } catch {
    return null;
  }
}

function extractUploadId(rawText: string, href: string): number | null {
  const fromHref =
    /(?:uploadId|reportId|documentId|fileId|id)=(\d{3,8})\b/iu.exec(href)?.[1] ??
    /\/(?:download|report|audit|file)\/(\d{3,8})(?:\.pdf)?(?:$|\?)/iu.exec(href)?.[1];
  if (fromHref !== undefined) {
    const n = Number(fromHref);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  const fromCell = /^\s*(\d{3,8})\s*$/u.exec(rawText)?.[1];
  if (fromCell !== undefined) {
    const n = Number(fromCell);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

/**
 * Parses the CT OPM EARS public report register HTML into municipal audit upload entries sorted by
 * ascending upload ID. Automatically skips regional school district and special district audits.
 */
export function parseCtEarsRegister(
  html: string,
  pageUrl: string = CT_EARS_REGISTER_URL,
  options?: { readonly minUploadId?: number | undefined },
): CtEarsRegisterParseResult {
  const $ = load(html);
  const byId = new Map<number, CtEarsUploadEntry>();
  let skippedNonMunicipal = 0;
  let highestUploadId: number | null = null;
  const minUploadId = options?.minUploadId;

  $('tr').each((_, tr) => {
    const cells = $(tr)
      .children('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length < 2) return;
    const anchor = $(tr).find('a[href]').first();
    const rawHref = anchor.attr('href') ?? '';
    const pdfUrl = resolveEarsPdfUrl(rawHref, pageUrl);
    if (pdfUrl === null) return;

    const uploadId =
      cells.map((c) => extractUploadId(c, rawHref)).find((id) => id !== null) ??
      extractUploadId('', rawHref);
    if (uploadId === null) return;

    if (highestUploadId === null || uploadId > highestUploadId) {
      highestUploadId = uploadId;
    }
    if (minUploadId !== undefined && uploadId <= minUploadId) {
      return;
    }

    const rowText = cells.join(' ');
    const fyEnd = normalizeCtFiscalYearEnd(rowText) ?? null;
    if (fyEnd === null) return;

    // Locate the entity name cell (first non-numeric, non-date, non-download text cell).
    const entityCell = cells.find(
      (c) =>
        c !== '' &&
        !/^\d+$/u.test(c) &&
        !/^(?:view|download|pdf|audit|report|municipal|town|city|district|regional\s+school)$/iu.test(
          c,
        ) &&
        !/^(?:\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|FY\s*20\d{2})$/iu.test(c),
    );
    if (entityCell === undefined) return;

    const classified = classifyCtEarsEntity(entityCell);
    if (classified === null) return;
    if (classified.kind === 'regional_school' || classified.kind === 'district') {
      skippedNonMunicipal += 1;
      return;
    }

    if (!byId.has(uploadId)) {
      byId.set(uploadId, {
        uploadId,
        entityName: classified.name,
        entityKind: classified.kind,
        fiscalYearEnd: fyEnd,
        pdfUrl,
      });
    }
  });

  const entries = [...byId.values()].sort((a, b) => a.uploadId - b.uploadId);
  return { entries, skippedNonMunicipal, highestUploadId };
}

// --- PDF Officials Page Extraction (Single-Column + Granby Two-Column) ---------------------------

const OFFICIALS_PAGE_HEADING_RE =
  /\b(?:(?:list\s+of\s+|directory\s+of\s+)?(?:principal|elected|municipal|town|city)\s+officials|officials\s+of\s+the\s+(?:town|city))\b/iu;

const APPOINTED_OR_STAFF_RE =
  /\b(?:town\s+manager|city\s+manager|borough\s+manager|chief\s+administrative\s+officer|director\s+of\s+finance|finance\s+director|controller|comptroller|superintendent\s+of\s+schools|assistant\s+superintendent|chief\s+of\s+police|police\s+chief|fire\s+chief|town\s+attorney|city\s+attorney|corporation\s+counsel|building\s+official|town\s+planner|public\s+works|director\s+of\s+|assessor|auditor|independent\s+auditor|certified\s+public\s+accountants?|cpa\b|llp\b|p\.?c\.?\b|human\s+resources|information\s+technology|parks?\s+and\s+recreation|library\s+director|health\s+director|social\s+services)\b/iu;

const STREET_ADDRESS_RE =
  /\b\d{1,5}\s+[A-Za-z0-9 .'-]+\s+(?:st(?:reet)?|rd|road|ave(?:nue)?|dr(?:ive)?|ln|lane|ct|court|way|blvd|boulevard|cir(?:cle)?|pl(?:ace)?|ter(?:race)?|pkwy|parkway|hwy|highway|tpke|turnpike|trail|trl)\b/iu;

const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+\b/iu;
const CONTACT_RE =
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/iu;
const STREET_ADDRESS_GLOBAL_RE = new RegExp(STREET_ADDRESS_RE.source, 'giu');
const PO_BOX_GLOBAL_RE = new RegExp(PO_BOX_RE.source, 'giu');
const CONTACT_GLOBAL_RE = new RegExp(CONTACT_RE.source, 'giu');

const VACANT_RE =
  /\b(?:vacant|vacancy|unfilled|open\s+seat|to\s+be\s+filled|tbd|none|n\/a|acting|interim|resigned|deceased)\b/iu;

const ELECTED_SECTION_RULES: readonly { readonly pattern: RegExp; readonly officeTitle: string }[] =
  [
    {
      pattern: /^(?:board\s+of\s+selectm[ae]n|select\s+board|selectm[ae]n)$/iu,
      officeTitle: 'Selectman',
    },
    {
      pattern:
        /^(?:town\s+council|city\s+council|common\s+council|court\s+of\s+common\s+council|board\s+of\s+alder(?:m[ae]n|persons?)|representative\s+town\s+meeting)$/iu,
      officeTitle: 'Council Member',
    },
    { pattern: /^board\s+of\s+finance$/iu, officeTitle: 'Board of Finance' },
    { pattern: /^(?:board\s+of\s+education|school\s+board)$/iu, officeTitle: 'Board of Education' },
    {
      pattern: /^board\s+of\s+assessment\s+appeals$/iu,
      officeTitle: 'Board of Assessment Appeals',
    },
    {
      pattern:
        /^(?:planning\s+(?:and|&)\s+zoning(?:\s+commission)?|zoning\s+commission|planning\s+commission)$/iu,
      officeTitle: 'Planning and Zoning Commission',
    },
    { pattern: /^zoning\s+board\s+of\s+appeals$/iu, officeTitle: 'Zoning Board of Appeals' },
    { pattern: /^registrars?\s+of\s+voters$/iu, officeTitle: 'Registrar of Voters' },
  ];

const ELECTED_SINGLE_ROLE_RULES: readonly {
  readonly pattern: RegExp;
  readonly officeTitle: string;
}[] = [
  { pattern: /^first\s+select(?:man|woman|person)$/iu, officeTitle: 'First Selectman' },
  { pattern: /^mayor$/iu, officeTitle: 'Mayor' },
  { pattern: /^(?:town|city|town\s*\/\s*city)\s+clerk$/iu, officeTitle: 'Town Clerk' },
  {
    pattern: /^(?:tax\s+collector|collector\s+of\s+(?:taxes|revenue))$/iu,
    officeTitle: 'Tax Collector',
  },
  { pattern: /^(?:town|city|town\s*\/\s*city)\s+treasurer$/iu, officeTitle: 'Town Treasurer' },
  { pattern: /^registrar\s+of\s+voters(?:\s*\([DRU]\))?$/iu, officeTitle: 'Registrar of Voters' },
  { pattern: /^(?:selectman|selectwoman|selectperson)$/iu, officeTitle: 'Selectman' },
  {
    pattern:
      /^(?:town\s+council(?:or|member)?|city\s+council(?:or|member)?|council(?:or|member|man|woman)|alder(?:man|woman|person))$/iu,
    officeTitle: 'Council Member',
  },
  {
    pattern: /^(?:board\s+of\s+finance(?:\s+(?:member|chair(?:man|woman|person)?))?)$/iu,
    officeTitle: 'Board of Finance',
  },
  {
    pattern: /^(?:board\s+of\s+education(?:\s+(?:member|chair(?:man|woman|person)?))?)$/iu,
    officeTitle: 'Board of Education',
  },
];

function groupItemsIntoLines(items: readonly PdfItem[]): readonly string[] {
  const rows: { y: number; cells: PdfItem[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const text = words(item.str);
    if (text === '') continue;
    const existing = rows.find((r) => Math.abs(r.y - item.y) <= SAME_ROW_TOLERANCE);
    if (existing === undefined) {
      rows.push({ y: item.y, cells: [{ ...item, str: text }] });
    } else {
      existing.cells.push({ ...item, str: text });
    }
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) =>
      row.cells
        .sort((a, b) => a.x - b.x)
        .map((c) => c.str)
        .join('  '),
    );
}

/**
 * Detects a two-column officials page (such as Granby's audit officials layout) by finding a clear
 * horizontal gutter separating two multi-row columns that each carry distinct section/office lines.
 * Returns the column split x-coordinate when a true two-column layout is detected, else null.
 */
export function detectTwoColumnSplitX(page: readonly PdfItem[]): number | null {
  const nonEmpty = page.filter((it) => words(it.str) !== '');
  if (nonEmpty.length < 10) return null;

  const xs = nonEmpty.map((it) => it.x);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const span = maxX - minX;
  if (span < 220) return null;

  // Test candidate mid-page gutters between 40% and 65% of the horizontal span.
  let bestSplit: number | null = null;
  let bestScore = 0;
  for (let frac = 0.4; frac <= 0.65; frac += 0.05) {
    const splitX = minX + span * frac;
    const left = nonEmpty.filter((it) => it.x < splitX);
    const right = nonEmpty.filter((it) => it.x >= splitX);
    if (left.length < 4 || right.length < 4) continue;
    // Require a clear horizontal gap around splitX.
    const leftMaxX = Math.max(...left.map((it) => it.x));
    const rightMinX = Math.min(...right.map((it) => it.x));
    if (rightMinX - leftMaxX < 25) continue;

    // Require that the right column itself contains at least one elected section heading (so a
    // single-column "Title ... Name" table is never misclassified as two independent columns).
    const rightLines = groupItemsIntoLines(right);
    const rightHasSection = rightLines.some((line) => {
      const clean = words(line).replace(/:$/u, '');
      return (
        ELECTED_SECTION_RULES.some((r) => r.pattern.test(clean)) ||
        APPOINTED_OR_STAFF_RE.test(clean)
      );
    });
    if (!rightHasSection) continue;

    const score = Math.min(left.length, right.length) + (rightMinX - leftMaxX) / 10;
    if (score > bestScore) {
      bestScore = score;
      bestSplit = (leftMaxX + rightMinX) / 2;
    }
  }

  return bestSplit;
}

/**
 * Extracts reading-order text lines from an audit officials page, splitting two-column pages
 * (such as Granby) into left column followed by right column so entries never interleave.
 */
export function extractCtEarsOfficialsLines(page: readonly PdfItem[]): {
  readonly lines: readonly string[];
  readonly twoColumnDetected: boolean;
} {
  const splitX = detectTwoColumnSplitX(page);
  if (splitX === null) {
    return { lines: groupItemsIntoLines(page), twoColumnDetected: false };
  }
  // Keep full-width title headers above both columns in order, then left column, then right column.
  const left = page.filter((it) => it.x < splitX);
  const right = page.filter((it) => it.x >= splitX);
  return {
    lines: [...groupItemsIntoLines(left), ...groupItemsIntoLines(right)],
    twoColumnDetected: true,
  };
}

/** Checks whether an officials page prints a stale as-of date or stale term cycle predating FY end. */
export function detectStaleOfficialsPage(
  lines: readonly string[],
  fiscalYearEnd: string,
): string | null {
  const fyYear = Number(fiscalYearEnd.slice(0, 4));
  if (!Number.isInteger(fyYear)) return null;

  const headerWindow = lines.slice(0, 12).join(' ');
  const asOfMatch =
    /\b(?:as\s+of|ended|ending)\s+(?:june\s+30,?\s*|december\s+31,?\s*|november\s+\d{1,2},?\s*)?(20\d{2})\b/iu.exec(
      headerWindow,
    );
  if (asOfMatch?.[1] !== undefined) {
    const printedYear = Number(asOfMatch[1]);
    if (printedYear < fyYear) {
      return `stale_as_of_date_${String(printedYear)}_for_fy_${String(fyYear)}`;
    }
  }

  // Catch prior-cycle headings like "2023-2025 Elected Officials" inside a FY2026 audit.
  const cycleMatch =
    /\b(20\d{2})\s*[-–—]\s*(20\d{2})\s+(?:elected|town|city|principal)\s+officials\b/iu.exec(
      headerWindow,
    );
  if (cycleMatch?.[2] !== undefined) {
    const cycleEnd = Number(cycleMatch[2]);
    if (cycleEnd < fyYear) {
      return `stale_cycle_heading_${String(cycleEnd)}_for_fy_${String(fyYear)}`;
    }
  }

  // If multiple explicit term-expiration dates appear on the page and EVERY printed expiration
  // precedes the audit's fiscal year end (e.g., Tolland printing an old roster whose terms ended
  // in 2023 or 2025 inside a June 30, 2026 audit), treat the list as stale.
  const termEndYears: number[] = [];
  for (const line of lines) {
    const m =
      /\b(?:term\s+expires?|exp(?:ires?)?\.?|until)\s*:?\s*(?:\d{1,2}\/\d{1,2}\/(20\d{2})|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+(20\d{2})|(20\d{2}))\b/iu.exec(
        line,
      );
    const yStr = m?.[1] ?? m?.[2] ?? m?.[3];
    if (yStr !== undefined) {
      termEndYears.push(Number(yStr));
    }
  }
  if (termEndYears.length >= 2 && termEndYears.every((y) => y < fyYear)) {
    return `expired_terms_only_max_${String(Math.max(...termEndYears))}_for_fy_${String(fyYear)}`;
  }

  return null;
}

function cleanAuditPersonName(raw: string): string {
  return words(
    raw
      .replace(CONTACT_GLOBAL_RE, ' ')
      .replace(STREET_ADDRESS_GLOBAL_RE, ' ')
      .replace(PO_BOX_GLOBAL_RE, ' ')
      .replace(
        /\s*\((?:[DRUI]|Dem(?:ocratic)?|Rep(?:ublican)?|Ind(?:ependent)?|Unaffiliated|Chair(?:man|woman|person)?|Vice\s+Chair(?:man|woman|person)?|Secretary|Clerk|Treasurer|Member|First\s+Select(?:man|woman|person)|Mayor)\)\s*/giu,
        ' ',
      )
      .replace(
        /,?\s*(?:Chair(?:man|woman|person)?|Vice[- ]?Chair(?:man|woman|person)?|President|Vice[- ]?President|Secretary|Deputy\s+Mayor|Mayor\s+Pro\s+Tem|First\s+Select(?:man|woman|person)|Select(?:man|woman|person)|Member|Clerk|Treasurer)\s*$/iu,
        '',
      )
      .replace(
        /\s*[-–—,]?\s*(?:term\s+expires?|exp(?:ires?)?\.?)\s*:?\s*(?:\d{1,2}\/\d{1,2}\/20\d{2}|[A-Za-z]+\s+\d{1,2},?\s+20\d{2}|20\d{2})\s*$/iu,
        '',
      )
      .replace(/\s*[-–—,:]\s*$/u, ''),
  );
}

function matchElectedSingleRole(rawRole: string): string | null {
  const clean = words(rawRole).replace(/:$/u, '');
  if (clean === '' || APPOINTED_OR_STAFF_RE.test(clean)) return null;
  for (const rule of ELECTED_SINGLE_ROLE_RULES) {
    if (rule.pattern.test(clean)) return rule.officeTitle;
  }
  return null;
}

function matchElectedSection(rawHeading: string): string | null {
  const clean = words(rawHeading).replace(/:$/u, '');
  if (clean === '' || APPOINTED_OR_STAFF_RE.test(clean)) return null;
  for (const rule of ELECTED_SECTION_RULES) {
    if (rule.pattern.test(clean)) return rule.officeTitle;
  }
  return null;
}

/**
 * Parses the principal/elected officials page of a Connecticut EARS municipal audit PDF into
 * `DirectoryRow` records dated to `entry.fiscalYearEnd` (`YYYY-06-30`).
 */
export function parseCtEarsAuditOfficials(
  pages: readonly (readonly PdfItem[])[],
  entry: CtEarsUploadEntry,
  source: { readonly readOn: string },
): CtEarsAuditParseResult {
  if (entry.entityKind === 'regional_school' || entry.entityKind === 'district') {
    return { rows: [], staleReason: null, unread: [], twoColumnDetected: false };
  }

  const unit: DirectoryUnit = {
    state: 'CT',
    name: entry.entityName,
    kind: entry.entityKind,
    county: null,
  };

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let twoColumnDetected = false;

  for (const page of pages) {
    const rawPreview = page.map((it) => it.str).join(' ');
    if (!OFFICIALS_PAGE_HEADING_RE.test(rawPreview)) continue;

    const extracted = extractCtEarsOfficialsLines(page);
    if (extracted.twoColumnDetected) twoColumnDetected = true;

    const staleReason = detectStaleOfficialsPage(extracted.lines, entry.fiscalYearEnd);
    if (staleReason !== null) {
      return { rows: [], staleReason, unread: [], twoColumnDetected };
    }

    let currentSection: string | null = null;
    let inAppointedSection = false;

    for (const rawLine of extracted.lines) {
      const line = rawLine.trim();
      if (line === '') continue;
      if (OFFICIALS_PAGE_HEADING_RE.test(line)) continue;
      if (
        /^(?:as\s+of|june\s+30|fiscal\s+year|page\s+\d+|town\s+of|city\s+of|state\s+of\s+connecticut|comprehensive\s+annual|annual\s+comprehensive)/iu.test(
          line,
        )
      ) {
        continue;
      }
      if (CONTACT_RE.test(line) || STREET_ADDRESS_RE.test(line) || PO_BOX_RE.test(line)) {
        continue;
      }

      // Check for an explicit "Role: Name" or "Role  Name" pair first.
      const pairMatch = /^(?<role>[^:]{3,50}?)(?:\s*:\s*|\s{2,})(?<person>.+)$/u.exec(line);
      if (pairMatch?.groups?.['role'] !== undefined && pairMatch.groups['person'] !== undefined) {
        const rolePart = words(pairMatch.groups['role']);
        const personPart = words(pairMatch.groups['person']);
        if (APPOINTED_OR_STAFF_RE.test(rolePart)) {
          continue;
        }
        const singleOffice = matchElectedSingleRole(rolePart);
        if (singleOffice !== null) {
          if (VACANT_RE.test(personPart)) continue;
          const cleanName = cleanAuditPersonName(personPart);
          const holder = holderName(cleanName);
          if (
            holder === null ||
            holder.first === null ||
            holder.last === null ||
            hasUnsafeComma(cleanName, holder)
          ) {
            unread.push(`${entry.entityName} | ${singleOffice}`);
            continue;
          }
          const dedupeKey = `${singleOffice.toLowerCase()}|${cleanName.toLowerCase()}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          rows.push(
            directoryRow({
              directory: CT_EARS_AUDITS.key,
              unit,
              officeTitle: singleOffice,
              holder,
              selection: 'elected',
              sourceUrl: entry.pdfUrl,
              quote: `${entry.entityName} EARS audit FY ${entry.fiscalYearEnd} (upload ${String(entry.uploadId)}): ${singleOffice} - ${cleanName}`,
              readOn: source.readOn,
              asOf: entry.fiscalYearEnd,
            }),
          );
          continue;
        }
      }

      // Check for a section heading (either elected or appointed).
      const electedSection = matchElectedSection(line);
      if (electedSection !== null) {
        currentSection = electedSection;
        inAppointedSection = false;
        continue;
      }
      if (
        /^(?:appointed\s+officials|administration|administrative\s+officials|department\s+heads|staff|independent\s+auditors?)$/iu.test(
          words(line).replace(/:$/u, ''),
        ) ||
        APPOINTED_OR_STAFF_RE.test(line)
      ) {
        currentSection = null;
        inAppointedSection = true;
        continue;
      }

      if (inAppointedSection || currentSection === null) continue;
      if (VACANT_RE.test(line)) continue;

      // Inside an elected board section: handle "First Selectman" inline override if printed.
      const officeTitle = /\bfirst\s+select(?:man|woman|person)\b/iu.test(line)
        ? 'First Selectman'
        : /\bmayor\b/iu.test(line) && !/\bdeputy\s+mayor\b/iu.test(line)
          ? 'Mayor'
          : currentSection;

      const cleanName = cleanAuditPersonName(line);
      if (cleanName === '' || /\d/u.test(cleanName)) continue;
      const holder = holderName(cleanName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanName, holder)
      ) {
        unread.push(`${entry.entityName} | ${officeTitle}`);
        continue;
      }
      const dedupeKey = `${officeTitle.toLowerCase()}|${cleanName.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      rows.push(
        directoryRow({
          directory: CT_EARS_AUDITS.key,
          unit,
          officeTitle,
          holder,
          selection: 'elected',
          sourceUrl: entry.pdfUrl,
          quote: `${entry.entityName} EARS audit FY ${entry.fiscalYearEnd} (upload ${String(entry.uploadId)}): ${officeTitle} - ${cleanName}`,
          readOn: source.readOn,
          asOf: entry.fiscalYearEnd,
        }),
      );
    }
  }

  return { rows, staleReason: null, unread, twoColumnDetected };
}

/**
 * Strips residential street addresses, P.O. boxes, ZIP codes, emails, and phone numbers from
 * Connecticut municipal / Norwalk 2nd Taxing District / New Milford roster lines so only name,
 * office, and term metadata are retained.
 */
export function stripCtHomeAddress(raw: string): string {
  return words(
    raw
      .replace(CONTACT_GLOBAL_RE, ' ')
      .replace(STREET_ADDRESS_GLOBAL_RE, ' ')
      .replace(PO_BOX_GLOBAL_RE, ' ')
      .replace(/,?\s*(?:CT|Connecticut)\s+\d{5}(?:-\d{4})?\b/giu, ' ')
      .replace(/\b06\d{3}(?:-\d{4})?\b/gu, ' ')
      .replace(/\s*,\s*(?:,\s*)+/gu, ', ')
      .replace(/\s+,/gu, ',')
      .replace(/,\s*\(/gu, ' (')
      .replace(/\s*,\s*$/u, ''),
  );
}

/**
 * Reads the Connecticut OPM EARS municipal audit register and extracts June 30 fiscal-year-end
 * elected officials from newly uploaded municipal audit PDFs.
 */
export async function readCtEarsAudits(
  ctx: RunContext,
  options: ReadCtEarsAuditsOptions = {},
): Promise<DirectoryRead> {
  const key = CT_EARS_AUDITS.key;
  const page = await fetchBody(ctx, CT_EARS_REGISTER_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'CT',
  });
  if (page.kind !== 'ok') return readFailure(key, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const register = parseCtEarsRegister(html, page.finalUrl, {
    minUploadId: options.minUploadId,
  });
  if (register.entries.length === 0) {
    return { kind: 'not_found', directory: key, url: page.finalUrl };
  }

  const limit = options.maxReports ?? register.entries.length;
  const targets = register.entries.slice(0, Math.max(0, limit));
  const extractPdf = options.pdfItems ?? pdfItems;

  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const failed: { readonly url: string; readonly reason: string }[] = [];
  let pagesRead = 1;

  for (const entry of targets) {
    const file = await fetchBody(ctx, entry.pdfUrl, {
      class: 'adapter',
      maxBytes: MAX_PDF_BYTES,
      state: 'CT',
    });
    if (file.kind !== 'ok') {
      failed.push({ url: entry.pdfUrl, reason: file.kind });
      continue;
    }
    pagesRead += 1;

    let pdfPages: PdfItem[][];
    try {
      pdfPages = await extractPdf(file.bytes);
    } catch {
      failed.push({ url: entry.pdfUrl, reason: 'pdf_parse_error' });
      continue;
    }

    const parsed = parseCtEarsAuditOfficials(pdfPages, entry, { readOn: ctx.today });
    if (parsed.staleReason !== null) {
      allUnread.push(`${entry.entityName} | skipped:${parsed.staleReason}`);
      continue;
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  const clean = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, clean.droppedContact, unreadLines.length),
    refused: [],
    failed,
    unreadLines,
  };
}
