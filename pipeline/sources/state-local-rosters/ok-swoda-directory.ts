// Western Oklahoma SWODA (South Western Oklahoma Development Authority) yearly Directory of Local
// Officials PDF reader (`ok-swoda-directory`).
//
// Covers the 8 SWODA counties (Beckham, Custer, Greer, Harmon, Jackson, Kiowa, Roger Mills, and
// Washita) published via Oklahoma Digital Prairie.
//
// Strict freshness and privacy rules:
// - Keeps ONLY seats whose printed term end is in 2027 or later AND on or after `readOn`
//   (`termEnd >= today`); drops expired 2025/2026 terms AND drops undated seats (including undated
//   chairs/mayors whose 2024 book entry may already have changed).
// - Strips ALL phone numbers, mailing addresses, PO boxes, ZIP codes, and emails immediately in
//   memory before constructing rows or quotes.
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ok-swoda-directory'] as const;

export const OK_SWODA_PDF_URL =
  'https://digitalprairie.ok.gov/digital/api/collection/stgovpub/id/699102/download';

export const OK_SWODA_COUNTIES = [
  'Beckham',
  'Custer',
  'Greer',
  'Harmon',
  'Jackson',
  'Kiowa',
  'Roger Mills',
  'Washita',
] as const;

export const OK_SWODA_DIRECTORY: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OK',
  name: 'South Western Oklahoma Development Authority (SWODA) Directory of Local Officials',
  publisher: 'South Western Oklahoma Development Authority / Oklahoma Digital Prairie',
  url: OK_SWODA_PDF_URL,
  hosts: ['digitalprairie.ok.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://digitalprairie.ok.gov/',
    sentence:
      'State government publication archived on Oklahoma Digital Prairie; reader extracts municipal officials with printed terms ending in 2027 or later and strips all contact fields in memory.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Parses SWODA Directory of Local Officials town pages across Beckham, Custer, Greer, Harmon, Jackson, Kiowa, Roger Mills, and Washita counties, keeping only seats with printed term ends in 2027+ and >= readOn while dropping undated chairs and stripping all PII.',
};

const SWODA_COUNTY_BY_LOWER: ReadonlyMap<string, string> = new Map(
  OK_SWODA_COUNTIES.map((county) => [county.toLowerCase(), county]),
);

const MIN_FRESH_TERM_YEAR = 2027;
const MAX_PDF_BYTES = 25_000_000;

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

// Inline PII patterns stripped immediately in memory before creating rows or quotes.
const INLINE_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const INLINE_PHONE_RE =
  /(?:\(\s*(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]?\d{3}[\s.-]?\d{4}\s*\)|(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]?\d{3}[\s.-]?\d{4}\b)/gu;
const INLINE_PO_BOX_RE = /\b(?:P\.?\s*O\.?\s*Box|Box)\s+\d+[A-Za-z0-9-]*/giu;
const INLINE_RURAL_ROUTE_RE = /\b(?:Rt\.?|Route|RR|HC)\s+\d+(?:,?\s*Box\s+\d+)?\b/giu;
const INLINE_STREET_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+|(?:north|south|east|west)\s+)?(?:[A-Za-z0-9'.-]+\s+){0,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?/giu;
const INLINE_CITY_STATE_ZIP_RE = /\b[A-Z][a-zA-Z.\s-]+,\s*OK\s+\d{5}(?:-\d{4})?\b/gu;

/** Strips all phone numbers, mailing addresses, PO boxes, ZIP codes, and emails in memory. */
export function stripOkSwodaInlinePii(text: string): string {
  return text
    .replace(INLINE_EMAIL_RE, ' ')
    .replace(INLINE_PHONE_RE, ' ')
    .replace(INLINE_PO_BOX_RE, ' ')
    .replace(INLINE_RURAL_ROUTE_RE, ' ')
    .replace(INLINE_STREET_RE, ' ')
    .replace(INLINE_CITY_STATE_ZIP_RE, ' ');
}

// --- Newest SWODA Edition Discovery --------------------------------------------------------------

type SwodaSearchCandidate = {
  readonly url: string;
  readonly year: number;
  readonly itemId: number;
};

function extractSwodaEditionYear(text: string): number | null {
  const years = [...text.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
  if (years.length === 0) return null;
  return Math.max(...years);
}

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

/**
 * Discovers the newest SWODA Directory of Local Officials PDF download URL from an Oklahoma
 * Digital Prairie / CONTENTdm search JSON payload.
 */
export function discoverNewestSwodaEditionUrl(searchJson: unknown): string | null {
  if (searchJson === null || typeof searchJson !== 'object') return null;
  const obj = searchJson as Record<string, unknown>;
  const rawItems = Array.isArray(obj['items'])
    ? obj['items']
    : Array.isArray(obj['records'])
      ? obj['records']
      : Array.isArray(obj['results'])
        ? obj['results']
        : Array.isArray(searchJson)
          ? searchJson
          : [];

  const candidates: SwodaSearchCandidate[] = [];

  for (const raw of rawItems) {
    if (raw === null || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const title = asString(rec['title'] ?? rec['Title']);
    const subject = asString(rec['subject'] ?? rec['description']);
    const combined = `${title} ${subject}`;
    if (!/\b(?:swoda|south\s*western\s+oklahoma\s+development\s+authority)\b/iu.test(combined)) {
      continue;
    }
    if (!/\b(?:directory|local\s+officials|officials)\b/iu.test(combined)) {
      continue;
    }

    const collection = asString(rec['collection'] ?? rec['collectionAlias'], 'stgovpub').replace(
      /^\/+/u,
      '',
    );
    const idStr = asString(rec['itemId'] ?? rec['pointer'] ?? rec['id']).trim();
    const directUrl =
      typeof rec['downloadUrl'] === 'string' && rec['downloadUrl'].startsWith('https://')
        ? rec['downloadUrl']
        : typeof rec['url'] === 'string' && rec['url'].includes('/download')
          ? rec['url']
          : /^\d+$/u.test(idStr)
            ? `https://digitalprairie.ok.gov/digital/api/collection/${collection}/id/${idStr}/download`
            : null;
    if (directUrl === null) continue;

    const dateText = asString(rec['date'] ?? rec['year'] ?? rec['publicationDate']);
    const year = extractSwodaEditionYear(`${title} ${dateText}`) ?? 0;
    const numericId = /^\d+$/u.test(idStr) ? Number(idStr) : 0;
    candidates.push({ url: directUrl, year, itemId: numericId });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.year - a.year || b.itemId - a.itemId);
  return candidates[0]?.url ?? null;
}

// --- Term Freshness Guard ------------------------------------------------------------------------

/**
 * Parses a printed term-end date (`YYYY`, `YYYY-MM`, or `YYYY-MM-DD`) from a SWODA official line.
 * Returns `null` when no explicit term end is printed.
 */
export function parseOkSwodaTermEnd(line: string): string | null {
  // 1. Explicit ISO date (`2027-04-06`)
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(line);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }

  // 2. Explicit MM/DD/YYYY (`04/06/2027`)
  const mdy = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(line);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    return `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }

  // 3. Month Day, Year (`April 6, 2027`)
  const monthDayYear = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(20\d{2})\b/u.exec(line);
  if (
    monthDayYear?.[1] !== undefined &&
    monthDayYear[2] !== undefined &&
    monthDayYear[3] !== undefined
  ) {
    const m = MONTHS[monthDayYear[1].toLowerCase()];
    if (m !== undefined) {
      return `${monthDayYear[3]}-${m}-${monthDayYear[2].padStart(2, '0')}`;
    }
  }

  // 4. Month Year (`April 2027`, `Apr 2028`)
  const monthYear = /\b([A-Za-z]{3,9})\.?\s+(20\d{2})\b/u.exec(line);
  if (monthYear?.[1] !== undefined && monthYear[2] !== undefined) {
    const m = MONTHS[monthYear[1].toLowerCase()];
    if (m !== undefined) {
      return `${monthYear[2]}-${m}`;
    }
  }

  // 5. Numeric MM/YYYY or MM-YYYY (`04/2027`, `4-2027`)
  const numMonthYear = /\b(0?[1-9]|1[0-2])[/-](20\d{2})\b/u.exec(line);
  if (numMonthYear?.[1] !== undefined && numMonthYear[2] !== undefined) {
    return `${numMonthYear[2]}-${numMonthYear[1].padStart(2, '0')}`;
  }

  // 6. Year range (`2023-2027`, `2025 - 2029`)
  const range = /\b20\d{2}\s*[-–—]\s*(20\d{2})\b/u.exec(line);
  if (range?.[1] !== undefined) {
    return range[1];
  }

  // 7. Labeled year (`Term Ends: 2027`, `Term Expires 2028`, `Term: 2027`, `Exp. 2027`, `(2027)`)
  const labeled =
    /(?:\b(?:term(?:\s+(?:ends?|expires?|exp\.?|to|through|until))?|expires?|exp\.?|ends?)\s*:?\s*(20\d{2})\b|\(\s*(20\d{2})\s*\)|\s+(20\d{2})\s*$)/iu.exec(
      line,
    );
  const year = labeled?.[1] ?? labeled?.[2] ?? labeled?.[3] ?? null;
  return year;
}

/**
 * Strict SWODA freshness check: returns true ONLY when `printedEnd` is present, its year is 2027
 * or later, AND it is on or after `referenceDate` at the precision printed (`YYYY`, `YYYY-MM`, or
 * `YYYY-MM-DD`), ensuring expired terms and undated 2024 book entries are never emitted.
 */
export function isFreshSwodaTermEnd(
  printedEnd: string | null,
  referenceDate: string,
): printedEnd is string {
  if (printedEnd === null) return false;
  const year = Number(printedEnd.slice(0, 4));
  if (!Number.isInteger(year) || year < MIN_FRESH_TERM_YEAR) return false;

  if (/^\d{4}-\d{2}-\d{2}$/u.test(printedEnd)) {
    return printedEnd.localeCompare(referenceDate) >= 0;
  }
  if (/^\d{4}-\d{2}$/u.test(printedEnd)) {
    return printedEnd.localeCompare(referenceDate.slice(0, 7)) >= 0;
  }
  if (/^\d{4}$/u.test(printedEnd)) {
    return printedEnd.localeCompare(referenceDate.slice(0, 4)) >= 0;
  }
  return false;
}

// --- Town Page & Official Line Parsing -----------------------------------------------------------

const EXCLUDED_STAFF_TITLE_RE =
  /\b(?:fire\s+chief|police\s+chief|city\s+manager|town\s+manager|administrator|attorney|lawyer|engineer|superintendent|maintenance|public\s+works|water\s+operator|sewer|utility\s+billing|deputy\s+clerk|assistant\s+clerk|court\s+clerk|municipal\s+judge|judge|librarian|inspector|emergency\s+management|economic\s+development|treasurer)\b/iu;

type ClassifiedSwodaRole = {
  readonly officeTitle: 'Mayor' | 'Town Trustee' | 'Council Member' | 'Town Clerk' | 'City Clerk';
  readonly bodyName: string | null;
  readonly role: 'Vice Mayor' | null;
  readonly seat: string | null;
};

function extractSwodaSeat(text: string): string | null {
  const ward = /\bWard\s+([1-9]\d*|[IVX]+)\b/iu.exec(text);
  if (ward?.[1] !== undefined) return `Ward ${ward[1]}`;
  const seat = /\b(?:Seat|Position|Pos\.?)\s*#?\s*([1-9]\d*)\b/iu.exec(text);
  if (seat?.[1] !== undefined) return `Seat ${seat[1]}`;
  if (/\bAt[-\s]?Large\b/iu.test(text)) return 'At-Large';
  return null;
}

function classifySwodaRole(rawRole: string, unitKind: 'town' | 'city'): ClassifiedSwodaRole | null {
  const cleaned = words(rawRole);
  if (cleaned === '' || EXCLUDED_STAFF_TITLE_RE.test(cleaned)) return null;
  const seat = extractSwodaSeat(cleaned);

  if (/\bvice\s*mayor\b/iu.test(cleaned)) {
    return {
      officeTitle: unitKind === 'city' ? 'Council Member' : 'Town Trustee',
      bodyName: unitKind === 'city' ? 'City Council' : 'Board of Trustees',
      role: 'Vice Mayor',
      seat,
    };
  }
  if (/\bmayor\b/iu.test(cleaned)) {
    return {
      officeTitle: 'Mayor',
      bodyName: null,
      role: null,
      seat,
    };
  }
  if (/\btrustee\b/iu.test(cleaned)) {
    return {
      officeTitle: 'Town Trustee',
      bodyName: 'Board of Trustees',
      role: null,
      seat,
    };
  }
  if (/\bcouncil\s*(?:member|man|woman|person)?\b/iu.test(cleaned)) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: null,
      seat,
    };
  }
  if (/\b(?:town\s+|city\s+)?clerk\b/iu.test(cleaned)) {
    return {
      officeTitle: unitKind === 'city' ? 'City Clerk' : 'Town Clerk',
      bodyName: null,
      role: null,
      seat: null,
    };
  }
  return null;
}

function titleCasePlace(raw: string): string {
  return words(raw)
    .split(' ')
    .filter((w) => w !== '')
    .map((w) => {
      const lower = w.toLowerCase();
      if (lower === 'of') return lower;
      return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
    })
    .join(' ');
}

type SwodaMunicipalityHeader = {
  readonly name: string;
  readonly kind: 'town' | 'city';
  readonly county: string;
};

function parseSwodaPageHeader(pageText: string): SwodaMunicipalityHeader | null {
  const lines = pageText
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter((l) => l !== '')
    .slice(0, 12);

  let county: string | null = null;
  let name: string | null = null;
  let kind: 'town' | 'city' | null = null;

  for (const line of lines) {
    const countyMatch = /\b([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+County\b/iu.exec(line);
    if (countyMatch?.[1] !== undefined && county === null) {
      const direct = SWODA_COUNTY_BY_LOWER.get(words(countyMatch[1]).toLowerCase());
      if (direct !== undefined) {
        county = direct;
      } else {
        const lastWord = words(countyMatch[1]).split(' ').pop()?.toLowerCase() ?? '';
        const fallback = SWODA_COUNTY_BY_LOWER.get(lastWord);
        if (fallback !== undefined) county = fallback;
      }
    }

    if (name === null) {
      const explicitHeader =
        /^(Town|City)\s+of\s+([A-Za-z][A-Za-z'.\s-]{1,35}?)(?:\s*[-–—,(]|\s+County|\s*$)/iu.exec(
          line,
        );
      if (explicitHeader?.[1] !== undefined && explicitHeader[2] !== undefined) {
        kind = explicitHeader[1].toLowerCase() === 'city' ? 'city' : 'town';
        name = titleCasePlace(explicitHeader[2]);
        continue;
      }

      const suffixedHeader = /^([A-Za-z][A-Za-z'.\s-]{1,30}?)\s*\((Town|City)\)/iu.exec(line);
      if (suffixedHeader?.[1] !== undefined && suffixedHeader[2] !== undefined) {
        kind = suffixedHeader[2].toLowerCase() === 'city' ? 'city' : 'town';
        name = titleCasePlace(suffixedHeader[1]);
      }
    }
  }

  if (name === null || kind === null || county === null) return null;
  return { name, kind, county };
}

function extractNameFromSwodaFragment(raw: string) {
  const cleaned = words(stripOkSwodaInlinePii(raw))
    .replace(
      /\b(?:term(?:\s+(?:ends?|expires?|exp\.?|to|through|until))?|expires?|exp\.?|ends?)\b.*$/iu,
      '',
    )
    .replace(
      /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{0,2},?\s*20\d{2}\b/giu,
      '',
    )
    .replace(/\b(?:0?[1-9]|1[0-2])(?:\/\d{1,2})?[/-]20\d{2}\b/gu, '')
    .replace(/\b20\d{2}(?:\s*[-–—]\s*20\d{2})?\b/gu, '')
    .replace(/\b(?:ward\s+\d+|seat\s*#?\s*\d+|at[-\s]?large)\b/giu, '')
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/^[,;:\-–—\s]+|[,;:\-–—\s]+$/gu, '')
    .trim();

  const holder = holderName(cleaned);
  if (holder === null || holder.full !== cleaned) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

export type ParseOkSwodaOptions = {
  readonly readOn: string;
  readonly sourceUrl?: string;
};

/**
 * Parses pages from the SWODA Directory of Local Officials PDF text.
 * Keeps ONLY seats in the 8 SWODA counties whose printed term end is in 2027 or later AND
 * `termEnd >= readOn`, drops expired 2025/2026 terms and undated chairs/officials, and strips
 * all inline PII in memory before creating rows or quotes.
 */
export function parseOkSwodaDirectoryText(
  pages: readonly string[] | string,
  opts: ParseOkSwodaOptions,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly droppedStaleOrUndated: number;
} {
  const sourceUrl = opts.sourceUrl ?? OK_SWODA_PDF_URL;
  const pageList = typeof pages === 'string' ? pages.split('\f') : pages;

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let droppedStaleOrUndated = 0;

  for (const rawPage of pageList) {
    // Strip all PII immediately in memory before any line parsing or quote construction.
    const sanitizedPage = stripOkSwodaInlinePii(rawPage);
    const header = parseSwodaPageHeader(sanitizedPage);
    if (header === null) continue;

    const lines = sanitizedPage
      .split(/\r?\n/u)
      .map((l) => words(l))
      .filter((l) => l !== '');

    let activeSectionRole: ClassifiedSwodaRole | null = null;

    for (const line of lines) {
      // Detect section headers such as "Trustees:" or "Board of Trustees" or "City Council"
      if (
        /^(?:board\s+of\s+trustees|town\s+trustees|trustees|city\s+council|council\s*members?)\s*:?$/iu.test(
          line,
        )
      ) {
        activeSectionRole = /trustee/iu.test(line)
          ? { officeTitle: 'Town Trustee', bodyName: 'Board of Trustees', role: null, seat: null }
          : { officeTitle: 'Council Member', bodyName: 'City Council', role: null, seat: null };
        continue;
      }

      // Stop section context on staff / contact / non-governing headings.
      if (
        /^(?:staff|employees?|departments?|utilities|mailing\s+address|meeting\s+schedule|municipal\s+staff)\s*:?$/iu.test(
          line,
        ) ||
        EXCLUDED_STAFF_TITLE_RE.test(line)
      ) {
        if (/^(?:staff|employees?|departments?|utilities|mailing|meeting)/iu.test(line)) {
          activeSectionRole = null;
        }
        continue;
      }

      // Pattern 1: "<Role>: <Name> ... <Term>" or "<Role> - <Name> ... <Term>"
      const roleFirst =
        /^((?:vice\s*mayor|mayor|town\s+trustee|trustee(?:\s+(?:ward|seat|pos\.?)\s*#?\s*\d+)?|council\s*(?:member|man|woman|person)?(?:\s+(?:ward|seat|pos\.?)\s*#?\s*\d+)?|town\s+clerk|city\s+clerk|clerk))\s*[:–—-]\s*(.+)$/iu.exec(
          line,
        );

      // Pattern 2: "<Name>, <Role> ... <Term>"
      const nameFirst =
        /^([A-Z][A-Za-z'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’-]+){1,2})\s*[,–—-]\s*((?:vice\s*mayor|mayor|town\s+trustee|trustee|council\s*(?:member|man|woman|person)?|town\s+clerk|city\s+clerk|clerk)[^]*)$/iu.exec(
          line,
        );

      let classified: ClassifiedSwodaRole | null = null;
      let nameCandidate: string | null = null;

      if (roleFirst?.[1] !== undefined && roleFirst[2] !== undefined) {
        classified = classifySwodaRole(roleFirst[1], header.kind);
        nameCandidate = roleFirst[2];
        activeSectionRole = null;
      } else if (nameFirst?.[1] !== undefined && nameFirst[2] !== undefined) {
        classified = classifySwodaRole(nameFirst[2], header.kind);
        nameCandidate = nameFirst[1];
      } else if (activeSectionRole !== null) {
        classified = {
          ...activeSectionRole,
          seat: extractSwodaSeat(line) ?? activeSectionRole.seat,
        };
        nameCandidate = line;
      }

      if (classified === null || nameCandidate === null) continue;

      const holder = extractNameFromSwodaFragment(nameCandidate);
      if (holder === null) continue;

      const termEnd = parseOkSwodaTermEnd(line);
      if (!isFreshSwodaTermEnd(termEnd, opts.readOn)) {
        droppedStaleOrUndated += 1;
        continue;
      }

      const seat = classified.seat ?? extractSwodaSeat(line);
      const dedupeKey = [
        header.county.toLowerCase(),
        header.name.toLowerCase(),
        classified.officeTitle.toLowerCase(),
        holder.full.toLowerCase(),
      ].join('|');
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rawRows.push(
        directoryRow({
          directory: OK_SWODA_DIRECTORY.key,
          unit: {
            state: 'OK',
            name: header.name,
            kind: header.kind,
            county: header.county,
          },
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat,
          holder,
          role: classified.role,
          termEnd,
          selection: 'elected',
          sourceUrl,
          quote: `${header.name} (${header.county} County) | ${classified.officeTitle} | ${holder.full} | term ends ${termEnd}`,
          readOn: opts.readOn,
        }),
      );
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    droppedStaleOrUndated,
  };
}

export type ReadOkSwodaDirectoryOptions = {
  readonly pdfUrl?: string;
  readonly searchUrl?: string;
};

/**
 * Fetches and parses the SWODA Directory of Local Officials PDF (optionally checking a Digital
 * Prairie search endpoint for a newer edition first).
 */
export async function readOkSwodaDirectory(
  ctx: RunContext,
  opts: ReadOkSwodaDirectoryOptions = {},
): Promise<DirectoryRead> {
  const directory = OK_SWODA_DIRECTORY.key;
  let targetUrl = opts.pdfUrl ?? OK_SWODA_PDF_URL;
  let documents = 0;

  if (opts.searchUrl !== undefined) {
    const searchRes = await fetchBody(ctx, opts.searchUrl, {
      class: 'adapter',
      maxBytes: 2_000_000,
      state: 'OK',
    });
    if (searchRes.kind === 'ok') {
      documents += 1;
      try {
        const parsedJson: unknown = JSON.parse(Buffer.from(searchRes.bytes).toString('utf8'));
        const discovered = discoverNewestSwodaEditionUrl(parsedJson);
        if (discovered !== null) {
          targetUrl = discovered;
        }
      } catch {
        // Fall back to default SWODA PDF URL if search JSON is unreadable.
      }
    }
  }

  const pdfRes = await fetchBody(ctx, targetUrl, {
    class: 'dataset',
    maxBytes: MAX_PDF_BYTES,
    state: 'OK',
  });
  if (pdfRes.kind !== 'ok') {
    return readFailure(directory, pdfRes);
  }
  documents += 1;

  let extractedText: string;
  try {
    const extracted = await extractPdfText(pdfRes.bytes, pdfRes.finalUrl);
    if (!extracted.hasTextLayer) {
      return { kind: 'format', directory, url: pdfRes.finalUrl };
    }
    extractedText = extracted.text;
  } catch {
    return { kind: 'format', directory, url: pdfRes.finalUrl };
  }

  const parsed = parseOkSwodaDirectoryText(extractedText, {
    readOn: ctx.today,
    sourceUrl: pdfRes.finalUrl,
  });

  const sorted = [...parsed.rows].sort(
    (a, b) =>
      (a.unit.county ?? '').localeCompare(b.unit.county ?? '') ||
      a.unit.name.localeCompare(b.unit.name) ||
      (a.officeTitle ?? '').localeCompare(b.officeTitle ?? '') ||
      (a.holder?.full ?? '').localeCompare(b.holder?.full ?? ''),
  );

  return {
    kind: 'ok',
    directory,
    rows: sorted,
    counts: countsOf(sorted, documents, parsed.droppedContact, parsed.droppedStaleOrUndated),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
