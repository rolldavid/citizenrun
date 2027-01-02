// Four small public roster readers covering targeted county, municipal bond, civic guide, and
// special-district seats:
// 1. `sd-charles-mix-townships` — Charles Mix County, SD township supervisors (2 named supervisors
//    per township across 23 townships, leaving the 3rd township seat open).
// 2. `nj-munihub-bonds` — MuniHub New Jersey issuer sitemap (`munihub.com` host-only downloads,
//    10-second request pacing, delegating Official Statement Mayor & Council parsing to
//    `parseBondOfficialStatementRoster`).
// 3. `ny-lwv-east-nassau` — League of Women Voters of East Nassau 2026 "They Represent You" PDF
//    (`asOf: '2026-03-18'`) for Nassau County village mayors, explicitly tagged as private-guide
//    secondary proof so official county/village sources always win.
// 4. `nv-mcgill-ruth-water` — McGill Ruth Consolidated Sewer and Water General Improvement
//    District (White Pine County, NV) 5-member elected board of trustees.
//
// All four readers strip phone numbers, emails, street addresses, and PO boxes immediately in
// memory before constructing any row or quote.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { PdfUnreadable, extractPdfText, isHtmlAtPdfUrl } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  extractSaleDateFromOsText,
  parseBondOfficialStatementRoster,
} from '../bond-official-statements.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  isNonPersonDirectoryPhrase,
  readFailure,
  selectRotatingSlice,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = [
  'sd-charles-mix-townships',
  'nj-munihub-bonds',
  'ny-lwv-east-nassau',
  'nv-mcgill-ruth-water',
] as const;

export const SD_CHARLES_MIX_TOWNSHIPS_URL = 'https://charlesmixcounty.gov/township/';
export const NJ_MUNIHUB_SITEMAP_URL = 'https://munihub.com/wp-sitemap-posts-municard-1.xml';
export const MUNIHUB_PACE_MS = 10_000;
/** Default nightly rotating slice of NJ MuniHub issuers (~40 × 2 reqs × 10s ≈ 13 min/night). */
export const DEFAULT_MAX_MUNIHUB_ISSUERS = 40;
export const NY_LWV_EAST_NASSAU_URL =
  'https://lwveastnassau.org/wp-content/uploads/2026/08/TRY-2026-corrected.pdf';
export const NY_LWV_EAST_NASSAU_AS_OF = '2026-03-18';
export const NV_MCGILL_RUTH_WATER_URL = 'https://www.mcgillruthwater.com/board-members';

export const SD_CHARLES_MIX_TOWNSHIPS: DirectorySource = {
  key: 'sd-charles-mix-townships',
  state: 'SD',
  name: 'Charles Mix County Township Supervisors',
  publisher: 'Charles Mix County, South Dakota',
  url: SD_CHARLES_MIX_TOWNSHIPS_URL,
  hosts: ['charlesmixcounty.gov', 'www.charlesmixcounty.gov'],
  form: 'html',
  cadence: 'monthly',
  coverage: 'partial',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'County-published directory naming two supervisors for each of 23 townships in Charles Mix County, SD (leaving the 3rd township seat open). Drops all phone/address contact data in memory and skips rows naming "County".',
};

export const NJ_MUNIHUB_BONDS: DirectorySource = {
  key: 'nj-munihub-bonds',
  state: 'NJ',
  name: 'MuniHub New Jersey Municipal Bond Official Statements',
  publisher: 'MuniHub (Public Municipal Bond Official Statements)',
  url: NJ_MUNIHUB_SITEMAP_URL,
  hosts: ['munihub.com', 'www.munihub.com'],
  form: 'xml',
  cadence: 'monthly',
  coverage: 'partial',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection', 'asOf'],
  notes:
    'Reads the MuniHub NJ issuer sitemap using strict munihub.com host-only downloads with 10-second request pacing and delegates Official Statement Mayor & Council parsing to the shared bond Official Statement parser.',
};

export const NY_LWV_EAST_NASSAU: DirectorySource = {
  key: 'ny-lwv-east-nassau',
  state: 'NY',
  name: 'League of Women Voters of East Nassau They Represent You (2026)',
  publisher: 'League of Women Voters of East Nassau',
  url: NY_LWV_EAST_NASSAU_URL,
  hosts: ['lwveastnassau.org', 'www.lwveastnassau.org'],
  form: 'pdf',
  cadence: 'on_publication',
  coverage: 'partial',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection', 'asOf'],
  notes:
    'Private-guide secondary proof (`asOf: 2026-03-18`) for Nassau County village mayors. Official county and village sources always take precedence; rows fill open village mayor seats only where no official source names a holder.',
};

export const NV_MCGILL_RUTH_WATER: DirectorySource = {
  key: 'nv-mcgill-ruth-water',
  state: 'NV',
  name: 'McGill Ruth Consolidated Sewer and Water GID Board of Trustees',
  publisher: 'McGill Ruth Consolidated Sewer and Water General Improvement District',
  url: NV_MCGILL_RUTH_WATER_URL,
  hosts: ['www.mcgillruthwater.com', 'mcgillruthwater.com'],
  form: 'html',
  cadence: 'monthly',
  coverage: 'full',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'bodySize', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Official special-district board page naming all five elected trustees of the McGill Ruth Consolidated Sewer and Water General Improvement District in White Pine County, NV.',
};

export const SMALL_PUBLIC_ROSTER_SOURCES: readonly DirectorySource[] = [
  SD_CHARLES_MIX_TOWNSHIPS,
  NJ_MUNIHUB_BONDS,
  NY_LWV_EAST_NASSAU,
  NV_MCGILL_RUTH_WATER,
];

const MAX_HTML_BYTES = 4_000_000;
const MAX_XML_BYTES = 4_000_000;
const MAX_PDF_BYTES = 20_000_000;
const IsoDateSchema = z.iso.date();

const INLINE_EMAIL_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/giu;
const INLINE_PHONE_RE =
  /(?:\b(?:tel|telephone|phone|ph|fax|cell|home|work|office)\s*[:.]?\s*)?(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?:\s*(?:ext\.?|x)\s*\d{1,5})?/giu;
const INLINE_URL_RE = /\b(?:https?:\/\/|www\.)\S+/giu;
const INLINE_PO_BOX_RE =
  /\bp\.?\s*o\.?\s*box\s+\d+(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
const INLINE_STREET_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:(?:[A-Za-z'.-]+|\d+(?:st|nd|rd|th))\s+){1,4}(?:street|st\.?|avenue|ave\.?|road|rd\.?|drive|dr\.?|lane|ln\.?|boulevard|blvd\.?|court|ct\.?|place|pl\.?|way|highway|hwy\.?|parkway|pkwy\.?|circle|cir\.?|terrace|ter\.?|trail|trl\.?|loop|pike|route|rt\.?)\b(?:,?\s*(?:suite|ste\.?|apt\.?|unit|#)\s*[A-Za-z0-9-]+)?(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
const INLINE_CITY_STATE_ZIP_RE = /,?\s+[A-Za-z.\s'-]+,\s*(?:SD|NJ|NY|NV)\s+\d{5}(?:-\d{4})?\b/gu;

const HONORIFIC_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Mayor|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

function stripContactPii(raw: string): string {
  return words(
    raw
      .replace(INLINE_EMAIL_RE, ' ')
      .replace(INLINE_URL_RE, ' ')
      .replace(INLINE_PO_BOX_RE, ' ')
      .replace(INLINE_STREET_RE, ' ')
      .replace(INLINE_CITY_STATE_ZIP_RE, ' ')
      .replace(INLINE_PHONE_RE, ' '),
  );
}

// =============================================================================================
// 1. South Dakota — Charles Mix County Townships (`sd-charles-mix-townships`)

const SD_COUNTY_WORD_RE = /\bcounty\b/iu;
const SD_TOWNSHIP_SUFFIX_RE = /\s+(?:township|twp\.?)$/iu;
const SD_NON_SUPERVISOR_ROLE_RE = /\b(?:clerk|treasurer|assessor|constable|road\s+boss|staff)\b/iu;
const SD_SUPERVISOR_LABEL_RE =
  /^(?:(?:chairman|chair(?:person)?|supervisor(?:\s*(?:#?\d|1|2))?|board\s+member)\s*[:–—-]\s*)/iu;

function normalizeSdTownshipName(raw: string): string {
  return words(stripContactPii(raw))
    .replace(SD_TOWNSHIP_SUFFIX_RE, '')
    .replace(/[:–—-]+$/u, '')
    .trim();
}

function parseSdSupervisorName(raw: string): ReturnType<typeof holderName> {
  const cleaned = stripContactPii(raw)
    .replace(SD_SUPERVISOR_LABEL_RE, '')
    .replace(/\s*\([^)]*\)\s*$/u, '')
    .replace(/\s*[-–—]\s*(?:chairman|chair|supervisor|member).*$/iu, '')
    .replace(HONORIFIC_RE, '')
    .replace(/[,;]+$/u, '')
    .trim();
  if (cleaned === '' || SD_COUNTY_WORD_RE.test(cleaned)) return null;
  if (
    isExplicitVacancyText(cleaned) ||
    isNonPersonDirectoryPhrase(cleaned) ||
    looksPersonal(cleaned)
  ) {
    return null;
  }
  const parsed = holderName(cleaned);
  if (parsed === null || hasUnsafeComma(cleaned, parsed)) return null;
  return parsed;
}

/**
 * Parses the Charles Mix County, SD township directory HTML into clean `DirectoryRow`s.
 * - Drops all phones, addresses, PO boxes, and emails immediately in memory.
 * - Skips any entry whose name mentions `"County"` (not a person).
 * - Emits at most the 2 named supervisors per township, leaving the 3rd township seat open.
 */
export function parseSdCharlesMixTownshipsHtml(
  html: string,
  opts: { readonly sourceUrl?: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], unread: [] };
  }
  const sourceUrl = opts.sourceUrl ?? SD_CHARLES_MIX_TOWNSHIPS_URL;
  const $ = load(html);
  $('script, style, noscript, nav, footer, aside').remove();

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const countsByTownship = new Map<string, number>();
  const seenPersonByTownship = new Map<string, Set<string>>();

  const addSupervisor = (townshipRaw: string, rawPerson: string, roleHint: string | null) => {
    const township = normalizeSdTownshipName(townshipRaw);
    if (township === '' || SD_COUNTY_WORD_RE.test(township) || looksPersonal(township)) return;
    if (/^(?:township|township\s+name|name|supervisor|officers?)$/iu.test(township)) return;

    const cleanRaw = stripContactPii(rawPerson);
    if (cleanRaw === '' || SD_COUNTY_WORD_RE.test(cleanRaw)) return;

    const holder = parseSdSupervisorName(cleanRaw);
    if (holder === null) {
      if (!isExplicitVacancyText(cleanRaw) && /[A-Za-z]{3,}/u.test(cleanRaw)) {
        unread.push(`SD Charles Mix ${township}: unreadable supervisor`);
      }
      return;
    }

    const twpKey = township.toLowerCase();
    const currentCount = countsByTownship.get(twpKey) ?? 0;
    // Charles Mix County lists 2 supervisors per township (3rd seat intentionally left open).
    if (currentCount >= 2) return;

    let seenSet = seenPersonByTownship.get(twpKey);
    if (seenSet === undefined) {
      seenSet = new Set<string>();
      seenPersonByTownship.set(twpKey, seenSet);
    }
    const pKey = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (seenSet.has(pKey)) return;
    seenSet.add(pKey);
    countsByTownship.set(twpKey, currentCount + 1);

    const role = roleHint !== null && /\bchair/iu.test(roleHint) ? 'Chairman' : null;
    rawRows.push(
      directoryRow({
        directory: SD_CHARLES_MIX_TOWNSHIPS.key,
        unit: {
          state: 'SD',
          name: township,
          kind: 'township',
          county: 'Charles Mix',
        },
        officeTitle: 'Township Supervisor',
        bodyName: 'Board of Supervisors',
        holder,
        role,
        selection: 'elected',
        sourceUrl,
        quote: words([`${township} Township`, role ?? 'Supervisor', holder.full].join(' | ')),
        readOn: opts.readOn,
      }),
    );
  };

  // Pass 1: HTML tables (`Township | Supervisor 1 | Supervisor 2` or `Township | Role | Name`)
  $('table').each((_, tableEl) => {
    const headerCells = $(tableEl)
      .find('tr')
      .first()
      .children('th, td')
      .toArray()
      .map((c) => words($(c).text()).toLowerCase());
    const hasClerkCol = headerCells.findIndex((h) => SD_NON_SUPERVISOR_ROLE_RE.test(h));
    const supCols: number[] = [];
    headerCells.forEach((h, idx) => {
      if (
        idx > 0 &&
        /\b(?:supervisor|chair|board|member)\b/u.test(h) &&
        !SD_NON_SUPERVISOR_ROLE_RE.test(h)
      ) {
        supCols.push(idx);
      }
    });

    $(tableEl)
      .find('tr')
      .each((rowIdx, trEl) => {
        const cells = $(trEl)
          .children('th, td')
          .toArray()
          .map((c) => {
            const rawHtml = $(c).html() ?? '';
            if (rawHtml.includes('<br')) {
              return rawHtml
                .split(/<br\s*\/?>/iu)
                .map((frag) => stripContactPii(load(frag).text()))
                .filter(Boolean);
            }
            const t = stripContactPii($(c).text());
            return t ? [t] : [];
          });
        if (cells.length < 2) return;
        const firstLine = cells[0]?.[0] ?? '';
        if (rowIdx === 0 && /^(?:township|township\s+name|name)$/iu.test(firstLine)) {
          return;
        }
        const townshipRaw = firstLine;
        if (townshipRaw === '') return;

        if (supCols.length > 0) {
          for (const colIdx of supCols) {
            const headerHint = headerCells[colIdx] ?? null;
            for (const line of cells[colIdx] ?? []) {
              addSupervisor(townshipRaw, line, headerHint);
            }
          }
          return;
        }

        // Generic 2- or 3-column table: column 0 is township, columns 1..2 are supervisors
        // (skipping any column explicitly identified as Clerk/Treasurer or contact).
        for (let c = 1; c < cells.length; c += 1) {
          if (c === hasClerkCol) continue;
          const cellLines = cells[c] ?? [];
          for (const line of cellLines) {
            if (SD_NON_SUPERVISOR_ROLE_RE.test(line)) continue;
            // Handle "Name 1 / Name 2" or "Name 1, Name 2" if two supervisors share one cell
            const parts = line.split(/\s*[;/]\s*|\s+and\s+/iu).filter(Boolean);
            for (const part of parts) {
              const roleHint = /\bchair/iu.test(part) ? 'Chairman' : null;
              addSupervisor(townshipRaw, part, roleHint);
            }
          }
        }
      });
  });

  // Pass 2: Heading + paragraph/list blocks (`<h3>Castalia Township</h3><p>Supervisor: ...</p>`)
  if (rawRows.length === 0) {
    let currentTownship = '';
    const root = $('main, article, [role="main"], .entry-content, #content, body').first();
    root.find('h2, h3, h4, strong, p, li').each((_, el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'strong' && $(el).closest('h2, h3, h4').length > 0) return;
      const rawHtml = $(el).html() ?? '';
      const lines = rawHtml.includes('<br')
        ? rawHtml
            .split(/<br\s*\/?>/iu)
            .map((f) => stripContactPii(load(f).text()))
            .filter(Boolean)
        : [stripContactPii($(el).text())].filter(Boolean);

      for (const line of lines) {
        if (
          (/\btownship\b/iu.test(line) &&
            line.length <= 50 &&
            !SD_SUPERVISOR_LABEL_RE.test(line) &&
            !SD_COUNTY_WORD_RE.test(line)) ||
          ((tag === 'h2' || tag === 'h3' || tag === 'h4') && !SD_COUNTY_WORD_RE.test(line))
        ) {
          currentTownship = line;
          continue;
        }
        if (currentTownship === '' || SD_NON_SUPERVISOR_ROLE_RE.test(line)) continue;
        if (SD_COUNTY_WORD_RE.test(line)) continue;
        const roleHint = /\bchair/iu.test(line) ? 'Chairman' : null;
        addSupervisor(currentTownship, line, roleHint);
      }
    });
  }

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, unread: withoutContact(unread) };
}

/** Fetches and parses Charles Mix County, SD township supervisors. */
export async function readSdCharlesMixTownships(
  ctx: RunContext,
  opts: { readonly url?: string } = {},
): Promise<DirectoryRead> {
  const url = opts.url ?? SD_CHARLES_MIX_TOWNSHIPS_URL;
  const fetched = await fetchBody(ctx, url, {
    class: 'crawl',
    maxBytes: MAX_HTML_BYTES,
    state: 'SD',
  });
  if (fetched.kind !== 'ok') {
    return readFailure(SD_CHARLES_MIX_TOWNSHIPS.key, fetched);
  }
  const html = new TextDecoder('utf-8').decode(fetched.bytes);
  const parsed = parseSdCharlesMixTownshipsHtml(html, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
  if (parsed.rows.length === 0) {
    return { kind: 'format', directory: SD_CHARLES_MIX_TOWNSHIPS.key, url: fetched.finalUrl };
  }
  return {
    kind: 'ok',
    directory: SD_CHARLES_MIX_TOWNSHIPS.key,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, 0, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
    fetchedBytes: fetched.bytes.byteLength,
  };
}

// =============================================================================================
// 2. New Jersey — MuniHub Official Statements (`nj-munihub-bonds`)

export type MuniHubSitemapEntry = {
  readonly url: string;
  readonly lastmod: string | null;
};

export type NjMuniHubMergeRow =
  | Pick<DirectoryRow, 'sourceUrl' | 'unit'>
  | {
      readonly source_url: string;
      readonly unit_name: string;
      readonly unit_kind?: DirectoryUnitKind | null | undefined;
      readonly unit_county?: string | null | undefined;
    };

function njMuniHubRowUrl(row: NjMuniHubMergeRow): string {
  return ('sourceUrl' in row ? row.sourceUrl : row.source_url).trim().toLowerCase();
}

function njMuniHubRowUnitKey(row: NjMuniHubMergeRow): string {
  const name = words('unit' in row ? row.unit.name : row.unit_name).toLowerCase();
  if (name === '') return `url:${njMuniHubRowUrl(row)}`;
  const kind = ('unit' in row ? row.unit.kind : (row.unit_kind ?? null)) ?? '';
  const county = words(
    ('unit' in row ? row.unit.county : (row.unit_county ?? null)) ?? '',
  ).toLowerCase();
  return `unit:${name}|${kind}|${county}`;
}

/**
 * Merges freshly read NJ MuniHub Official Statement slice rows into previously stored rows:
 * replaces only issuers updated in `freshRows` (by normalized unit name/kind/county or PDF URL)
 * and preserves all stored rows for unvisited issuers across nightly rotating slices.
 */
export function mergeNjMuniHubBondRows<T extends NjMuniHubMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
  replacedKeys?: ReadonlySet<string>,
): T[] {
  const replacedUnits = new Set<string>(replacedKeys ?? []);
  const replacedUrls = new Set<string>();
  for (const row of freshRows) {
    replacedUnits.add(njMuniHubRowUnitKey(row));
    const url = njMuniHubRowUrl(row);
    if (url !== '') replacedUrls.add(url);
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (replacedUnits.has(njMuniHubRowUnitKey(row)) || replacedUrls.has(njMuniHubRowUrl(row))) {
      continue;
    }
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

/**
 * Strictly validates that a URL is HTTPS on `munihub.com` (or a subdomain of `munihub.com`).
 * Off-host links are ALWAYS rejected so `readNjMuniHubBonds` never leaves `munihub.com`.
 */
export function isAllowedMuniHubUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return host === 'munihub.com' || host.endsWith('.munihub.com');
}

/** Parses `https://munihub.com/wp-sitemap-posts-municard-1.xml` into host-validated issuer URLs. */
export function parseMuniHubSitemapXml(xml: string): readonly MuniHubSitemapEntry[] {
  const entries: MuniHubSitemapEntry[] = [];
  const seen = new Set<string>();
  const urlBlockRe = /<url\b[^>]*>([\s\S]*?)<\/url>/giu;
  let match: RegExpExecArray | null;
  while ((match = urlBlockRe.exec(xml)) !== null) {
    const block = match[1] ?? '';
    const locMatch = /<loc\b[^>]*>([\s\S]*?)<\/loc>/iu.exec(block);
    const rawLoc = locMatch?.[1]?.trim() ?? '';
    if (rawLoc === '' || !isAllowedMuniHubUrl(rawLoc)) continue;
    const normalizedUrl = new URL(rawLoc).href;
    if (seen.has(normalizedUrl)) continue;
    seen.add(normalizedUrl);
    const modMatch = /<lastmod\b[^>]*>([\s\S]*?)<\/lastmod>/iu.exec(block);
    const rawMod = modMatch?.[1]?.trim() ?? '';
    const lastmod = /^(\d{4}-\d{2}-\d{2})/u.exec(rawMod)?.[1] ?? null;
    entries.push({ url: normalizedUrl, lastmod });
  }
  return entries;
}

/** Extracts `munihub.com`-hosted Official Statement PDF links from a MuniHub issuer card page. */
export function extractMuniHubOfficialStatementUrls(
  html: string,
  baseUrl: string,
): readonly string[] {
  const $ = load(html);
  const found: string[] = [];
  const seen = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') continue;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).href;
    } catch {
      continue;
    }
    if (!isAllowedMuniHubUrl(resolved)) continue;
    const linkText = words($(el).text());
    const looksLikeOsPdf =
      /\.pdf(?:$|\?)/iu.test(resolved) &&
      (/\b(?:official\s+statement|preliminary|pos\b|os\b|bond|note)/iu.test(
        `${linkText} ${resolved}`,
      ) ||
        /\/wp-content\/uploads\//iu.test(resolved));
    if (!looksLikeOsPdf || seen.has(resolved)) continue;
    seen.add(resolved);
    found.push(resolved);
  }
  return found;
}

const NJ_COVER_BOARD_HEADING_RE =
  /^(\s*)(?:(?:the\s+)?(?:mayor\s*(?:and|&)\s*(?:(?:borough|city|town|township)\s+)?(?:council|committee)|borough\s+council|township\s+council|township\s+committee|governing\s+body))(?:\s*[:–—-]\s*)?$/imu;

function inferNjUnitFromIssuer(issuerName: string): {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly county: string | null;
} {
  const cleanIssuer = stripContactPii(issuerName)
    .replace(/,\s*(?:New\s+Jersey|NJ)\b.*$/iu, '')
    .trim();
  const countyMatch = /\b(?:in\s+the\s+)?County\s+of\s+([A-Z][A-Za-z.\s'-]{1,25}?)(?:,|$)/iu.exec(
    cleanIssuer,
  );
  const county = countyMatch?.[1] ? words(countyMatch[1]) : null;
  const withoutCounty = cleanIssuer
    .replace(/,?\s*(?:in\s+the\s+)?County\s+of\s+[A-Z][A-Za-z.\s'-]+$/iu, '')
    .trim();

  let kind: DirectoryUnitKind = 'municipality';
  let name = withoutCounty;
  if (/^Borough\s+of\s+/iu.test(withoutCounty)) {
    kind = 'borough';
    name = withoutCounty.replace(/^Borough\s+of\s+/iu, '').trim();
  } else if (/\s+Borough$/iu.test(withoutCounty)) {
    kind = 'borough';
    name = withoutCounty.replace(/\s+Borough$/iu, '').trim();
  } else if (/^Township\s+of\s+/iu.test(withoutCounty)) {
    kind = 'township';
    name = withoutCounty.replace(/^Township\s+of\s+/iu, '').trim();
  } else if (/\s+Township$/iu.test(withoutCounty)) {
    kind = 'township';
    name = withoutCounty.replace(/\s+Township$/iu, '').trim();
  } else if (/^City\s+of\s+/iu.test(withoutCounty)) {
    kind = 'city';
    name = withoutCounty.replace(/^City\s+of\s+/iu, '').trim();
  } else if (/\s+City$/iu.test(withoutCounty)) {
    kind = 'city';
    name = withoutCounty.replace(/\s+City$/iu, '').trim();
  } else if (/^Town\s+of\s+/iu.test(withoutCounty)) {
    kind = 'town';
    name = withoutCounty.replace(/^Town\s+of\s+/iu, '').trim();
  } else if (/^Village\s+of\s+/iu.test(withoutCounty)) {
    kind = 'village';
    name = withoutCounty.replace(/^Village\s+of\s+/iu, '').trim();
  } else if (/\b(?:Board\s+of\s+Education|School\s+District)\b/iu.test(withoutCounty)) {
    kind = 'school_district';
  } else if (/\b(?:Fire\s+District|Authority|Commission|Utility)\b/iu.test(withoutCounty)) {
    kind = 'special_district';
  }

  return { name: words(name) || cleanIssuer, kind, county };
}

function issuerNameFromMuniHubUrl(url: string): string {
  try {
    const slug = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
    return words(
      slug
        .replace(/\.pdf$/iu, '')
        .replace(/[-_]+/gu, ' ')
        .replace(/\b\w/gu, (ch) => ch.toUpperCase()),
    );
  } catch {
    return 'New Jersey Issuer';
  }
}

/**
 * Delegates Official Statement cover-page Mayor & Council / governing-body extraction to
 * `parseBondOfficialStatementRoster` in `../bond-official-statements.ts` and maps verified elected
 * rows to `DirectoryRow` records.
 */
export function parseNjMuniHubOfficialStatementText(
  pdfText: string,
  opts: {
    readonly issuerName: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly lastElectionDate?: string | null;
    readonly saleDate?: string | null;
  },
): { readonly rows: readonly DirectoryRow[]; readonly saleDate: string | null } {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], saleDate: null };
  }
  const headingMatch = NJ_COVER_BOARD_HEADING_RE.exec(pdfText);
  const originalBodyHeading = headingMatch ? words(headingMatch[0].replace(/[:–—-]+$/u, '')) : null;

  // Normalize NJ cover-page headings (`MAYOR AND COUNCIL`, `BOROUGH COUNCIL`, `TOWNSHIP COMMITTEE`)
  // and NJ role labels (`Council President`, `Council Member`) so `parseBondOfficialStatementRoster`
  // recognizes NJ municipal rosters cleanly without false organization-word rejections on "Council".
  const normalizedText = pdfText
    .replace(
      /^(\s*)(?:(?:the\s+)?(?:mayor\s*(?:and|&)\s*(?:(?:borough|city|town|township)\s+)?(?:council|committee)|borough\s+council|township\s+council|township\s+committee|governing\s+body))(?:\s*[:–—-]\s*)?$/gimu,
      '$1CITY COUNCIL',
    )
    .replace(/\bCouncil\s+(Vice[\s-]+)?President\b/giu, (_, vice: string | undefined) =>
      vice ? 'Vice President' : 'President',
    )
    .replace(/\bCouncil\s+Members?\b/giu, 'Councilmember');

  const detectedSaleDate = opts.saleDate ?? extractSaleDateFromOsText(normalizedText);
  const result = parseBondOfficialStatementRoster(normalizedText, {
    today: opts.readOn,
    issuerName: opts.issuerName,
    state: 'NJ',
    documentUrl: opts.sourceUrl,
    ...(opts.lastElectionDate === undefined ? {} : { lastElectionDate: opts.lastElectionDate }),
    ...(detectedSaleDate === null ? {} : { saleDate: detectedSaleDate }),
  });

  const NJ_EXCLUDED_STAFF_ROLE_RE =
    /\b(?:borough\s+administrator|municipal\s+administrator|township\s+administrator|business\s+administrator|administrator|borough\s+clerk|municipal\s+clerk|township\s+clerk|city\s+clerk|clerk|attorney|solicitor|counsel|engineer|auditor|advisor|cfo|chief\s+financial\s+officer|tax\s+collector|manager)\b/iu;

  const unit = inferNjUnitFromIssuer(opts.issuerName);
  const rawRows: DirectoryRow[] = [];
  for (const record of result.records) {
    if (record.role !== null && NJ_EXCLUDED_STAFF_ROLE_RE.test(record.role)) continue;
    const holder = holderName(record.name);
    if (holder === null) continue;
    const isMayor =
      record.role !== null &&
      /\bmayor\b/iu.test(record.role) &&
      !/\b(?:deputy|vice|pro\s+tem)\b/iu.test(record.role);
    const bodyName = originalBodyHeading ?? record.bodyName;
    rawRows.push(
      directoryRow({
        directory: NJ_MUNIHUB_BONDS.key,
        unit: {
          state: 'NJ',
          name: unit.name,
          kind: unit.kind,
          county: unit.county,
        },
        officeTitle: isMayor ? 'Mayor' : 'Council Member',
        bodyName,
        holder,
        role: record.role,
        termEnd: record.termEnd,
        selection: 'elected',
        asOf: result.saleDate,
        sourceUrl: opts.sourceUrl,
        quote: words(
          [
            opts.issuerName,
            bodyName,
            record.role,
            holder.full,
            record.termEnd ? `Term ends ${record.termEnd}` : null,
          ]
            .filter(Boolean)
            .join(' | '),
        ),
        readOn: opts.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, saleDate: result.saleDate };
}

/**
 * Fetches the MuniHub NJ issuer sitemap, selects a deterministic daily rotating slice of up to
 * `maxIssuers` (default `DEFAULT_MAX_MUNIHUB_ISSUERS = 40`), follows ONLY `munihub.com` links
 * with strict `MUNIHUB_PACE_MS` (10s) spacing between requests, and extracts Mayor & Council
 * rosters from Official Statement PDFs via `parseBondOfficialStatementRoster`.
 */
export async function readNjMuniHubBonds(
  ctx: RunContext,
  opts: {
    readonly sitemapUrl?: string;
    readonly maxIssuers?: number;
    readonly rotateByDay?: boolean;
    readonly priorRows?: readonly DirectoryRow[];
    readonly paceMs?: number;
    readonly lastElectionDate?: string | null;
    readonly sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<DirectoryRead> {
  const sitemapUrl = opts.sitemapUrl ?? NJ_MUNIHUB_SITEMAP_URL;
  if (!isAllowedMuniHubUrl(sitemapUrl)) {
    return { kind: 'refused', directory: NJ_MUNIHUB_BONDS.key, url: sitemapUrl, status: null };
  }
  const paceMs = Math.max(MUNIHUB_PACE_MS, opts.paceMs ?? MUNIHUB_PACE_MS);
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const sitemapRes = await fetchBody(ctx, sitemapUrl, {
    class: 'crawl',
    maxBytes: MAX_XML_BYTES,
    state: 'NJ',
  });
  if (sitemapRes.kind !== 'ok') {
    return readFailure(NJ_MUNIHUB_BONDS.key, sitemapRes);
  }
  const xml = new TextDecoder('utf-8').decode(sitemapRes.bytes);
  const sitemapEntries = parseMuniHubSitemapXml(xml);
  if (sitemapEntries.length === 0) {
    return { kind: 'format', directory: NJ_MUNIHUB_BONDS.key, url: sitemapRes.finalUrl };
  }

  const limit = opts.maxIssuers ?? DEFAULT_MAX_MUNIHUB_ISSUERS;
  const targets =
    opts.rotateByDay === false
      ? sitemapEntries.slice(0, Math.max(0, limit))
      : selectRotatingSlice(sitemapEntries, limit, ctx.today);
  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;
  let fetchedBytes = sitemapRes.bytes.byteLength;

  for (const entry of targets) {
    if (!isAllowedMuniHubUrl(entry.url)) continue;
    await sleep(paceMs);
    const pageRes = await fetchBody(ctx, entry.url, {
      class: 'crawl',
      maxBytes: MAX_HTML_BYTES,
      state: 'NJ',
    });
    if (pageRes.kind === 'refused') {
      refused.push(entry.url);
      continue;
    }
    if (pageRes.kind === 'deferred') {
      return { kind: 'deferred', directory: NJ_MUNIHUB_BONDS.key };
    }
    if (pageRes.kind !== 'ok') {
      failed.push(entry.url);
      continue;
    }
    documents += 1;
    fetchedBytes += pageRes.bytes.byteLength;

    const html = new TextDecoder('utf-8').decode(pageRes.bytes);
    const $ = load(html);
    const issuerTitle =
      words($('h1').first().text()) ||
      words($('title').first().text())
        .replace(/\s*[|–—-]\s*MuniHub.*$/iu, '')
        .trim() ||
      issuerNameFromMuniHubUrl(entry.url);
    const pdfUrls = extractMuniHubOfficialStatementUrls(html, pageRes.finalUrl);

    // Fetch only the newest/first on-host Official Statement PDF per issuer card.
    const pdfUrl = pdfUrls[0];
    if (pdfUrl === undefined || !isAllowedMuniHubUrl(pdfUrl)) continue;
    await sleep(paceMs);
    const pdfRes = await fetchBody(ctx, pdfUrl, {
      class: 'crawl',
      maxBytes: MAX_PDF_BYTES,
      state: 'NJ',
    });
    if (pdfRes.kind === 'refused') {
      refused.push(pdfUrl);
      continue;
    }
    if (pdfRes.kind === 'deferred') {
      return { kind: 'deferred', directory: NJ_MUNIHUB_BONDS.key };
    }
    if (pdfRes.kind !== 'ok') {
      failed.push(pdfUrl);
      continue;
    }
    if (isHtmlAtPdfUrl(pdfRes.finalUrl, pdfRes.contentType, pdfRes.bytes, true)) {
      failed.push(pdfUrl);
      continue;
    }
    documents += 1;
    fetchedBytes += pdfRes.bytes.byteLength;

    try {
      const extracted = await extractPdfText(pdfRes.bytes);
      const parsed = parseNjMuniHubOfficialStatementText(extracted.text, {
        issuerName: issuerTitle,
        sourceUrl: pdfRes.finalUrl,
        readOn: ctx.today,
        lastElectionDate: opts.lastElectionDate ?? null,
      });
      allRows.push(...parsed.rows);
    } catch (err) {
      if (err instanceof PdfUnreadable) {
        failed.push(pdfUrl);
        continue;
      }
      throw err;
    }
  }

  const mergedRows =
    opts.priorRows !== undefined && opts.priorRows.length > 0
      ? mergeNjMuniHubBondRows(opts.priorRows, allRows)
      : allRows;
  const cleaned = cleanRows(mergedRows);
  return {
    kind: 'ok',
    directory: NJ_MUNIHUB_BONDS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
    fetchedBytes,
  };
}

// =============================================================================================
// 3. New York — LWV East Nassau "They Represent You" 2026 (`ny-lwv-east-nassau`)

const LWV_VILLAGE_HEADING_RE =
  /^(?:Incorporated\s+)?Village\s+of\s+([A-Z][A-Za-z.\s'-]{2,45}?)(?:\s*[-–—:(].*)?$/iu;
const LWV_MAYOR_LINE_RE = /^(?:Village\s+)?Mayor\s*[:–—-]\s*(.+)$/iu;
const LWV_INLINE_VILLAGE_MAYOR_RE =
  /^(?:Inc\.?\s+)?(?:Village\s+of\s+)?([A-Z][A-Za-z.\s'-]{2,40}?)\s*(?:\t|\s{2,}|\s*[|–—-]\s*)\s*(?:Mayor\s*[:–—-]?\s*)?([A-Z][A-Za-z.'’-]+(?:\s+[A-Z][A-Za-z.'’-]+){1,3})(?:\s*\([^)]*\))?(?:\s*(?:Term\s*(?:ends?|exp\.?)\s*:?\s*)?(20\d{2}))?$/u;

const LWV_STOP_SECTION_RE =
  /^(?:Town\s+of\s+|City\s+of\s+|Nassau\s+County\s+|New\s+York\s+State\s+|U\.?S\.?\s+(?:Senate|House|Congress)|School\s+Districts?)/iu;

function cleanVillageMayorName(raw: string): {
  readonly holder: ReturnType<typeof holderName>;
  readonly termEnd: string | null;
} {
  const termMatch =
    /(?:\b(?:term\s*(?:ends?|expires?|exp\.?)?|through|thru)\s*:?\s*|[-–—(]\s*)(20\d{2})\b/iu.exec(
      raw,
    );
  const termEnd = termMatch?.[1] ?? null;
  const cleaned = stripContactPii(raw)
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\s*(?:term\s*(?:ends?|expires?|exp\.?)|expires?)\b.*$/iu, '')
    .replace(/\s*(?:[-–—,|])\s*(?:20\d{2}|[DRIC]|Dem|Rep|Ind).*$/iu, '')
    .replace(HONORIFIC_RE, '')
    .replace(/[,;]+$/u, '')
    .trim();
  if (cleaned === '' || isExplicitVacancyText(cleaned) || isNonPersonDirectoryPhrase(cleaned)) {
    return { holder: null, termEnd };
  }
  const parsed = holderName(cleaned);
  if (parsed === null || hasUnsafeComma(cleaned, parsed)) {
    return { holder: null, termEnd };
  }
  return { holder: parsed, termEnd };
}

/**
 * Parses Nassau County village mayors from the 2026 LWV East Nassau "They Represent You" PDF text.
 * Every emitted row carries `asOf: '2026-03-18'` and explicit private-guide secondary-proof marking
 * in `quote`, and all phone/address/email PII is stripped immediately in memory.
 */
export function parseNyLwvEastNassauText(
  text: string,
  opts: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly asOf?: string;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], unread: [] };
  }
  const sourceUrl = opts.sourceUrl ?? NY_LWV_EAST_NASSAU_URL;
  const asOf = opts.asOf ?? NY_LWV_EAST_NASSAU_AS_OF;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenVillages = new Set<string>();
  let currentVillage: string | null = null;
  let inVillageSection = false;

  const pushVillageMayor = (villageRaw: string, rawMayor: string) => {
    const village = words(stripContactPii(villageRaw))
      .replace(/^(?:Incorporated|Inc\.?)\s+/iu, '')
      .replace(/^Village\s+of\s+/iu, '')
      .replace(/\s+Village$/iu, '')
      .trim();
    if (village === '' || looksPersonal(village)) return;
    const key = village.toLowerCase();
    if (seenVillages.has(key)) return;

    const { holder, termEnd } = cleanVillageMayorName(rawMayor);
    if (holder === null) {
      if (!isExplicitVacancyText(rawMayor) && /[A-Za-z]{3,}/u.test(stripContactPii(rawMayor))) {
        unread.push(`NY Nassau ${village}: unreadable mayor`);
      }
      return;
    }
    seenVillages.add(key);
    rawRows.push(
      directoryRow({
        directory: NY_LWV_EAST_NASSAU.key,
        unit: {
          state: 'NY',
          name: village,
          kind: 'village',
          county: 'Nassau',
        },
        officeTitle: 'Mayor',
        bodyName: 'Village Mayor',
        holder,
        role: 'Mayor',
        termEnd,
        selection: 'elected',
        asOf,
        sourceUrl,
        quote: words(
          [
            `[secondary: private civic guide, LWV East Nassau TRY 2026 as of ${asOf}]`,
            `Village of ${village}`,
            `Mayor: ${holder.full}`,
            termEnd ? `Term ends ${termEnd}` : null,
          ]
            .filter(Boolean)
            .join(' | '),
        ),
        readOn: opts.readOn,
      }),
    );
  };

  for (const rawLine of text.replace(/\r\n?/gu, '\n').split('\n')) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;

    if (/^(?:Incorporated\s+)?Villages\b/iu.test(trimmed)) {
      inVillageSection = true;
      currentVillage = null;
      continue;
    }
    if (LWV_STOP_SECTION_RE.test(trimmed)) {
      inVillageSection = false;
      currentVillage = null;
      continue;
    }

    const heading = LWV_VILLAGE_HEADING_RE.exec(trimmed);
    if (heading?.[1] !== undefined) {
      inVillageSection = true;
      currentVillage = heading[1].trim();
      // Check if Mayor appears on the same line after a dash/colon
      const inlineMayor = /\bMayor\s*[:–—-]\s*(.+)$/iu.exec(trimmed);
      if (inlineMayor?.[1] !== undefined) {
        pushVillageMayor(currentVillage, inlineMayor[1]);
        currentVillage = null;
      }
      continue;
    }

    const mayorLine = LWV_MAYOR_LINE_RE.exec(trimmed);
    if (mayorLine?.[1] !== undefined && currentVillage !== null) {
      pushVillageMayor(currentVillage, mayorLine[1]);
      currentVillage = null;
      continue;
    }

    if (inVillageSection) {
      const sanitizedLine = stripContactPii(rawLine);
      const tabular = LWV_INLINE_VILLAGE_MAYOR_RE.exec(sanitizedLine);
      if (tabular?.[1] !== undefined && tabular[2] !== undefined) {
        const villageName = tabular[1].trim();
        if (
          !/^(?:village|municipality|mayor|name|office|trustee|clerk|phone|address)$/iu.test(
            villageName,
          )
        ) {
          pushVillageMayor(villageName, `${tabular[2]} ${tabular[3] ?? ''}`);
        }
      }
    }
  }

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, unread: withoutContact(unread) };
}

/** Fetches and parses the LWV East Nassau 2026 "They Represent You" PDF for Nassau County village mayors. */
export async function readNyLwvEastNassau(
  ctx: RunContext,
  opts: { readonly url?: string; readonly asOf?: string } = {},
): Promise<DirectoryRead> {
  const url = opts.url ?? NY_LWV_EAST_NASSAU_URL;
  const fetched = await fetchBody(ctx, url, {
    class: 'crawl',
    maxBytes: MAX_PDF_BYTES,
    state: 'NY',
  });
  if (fetched.kind !== 'ok') {
    return readFailure(NY_LWV_EAST_NASSAU.key, fetched);
  }
  if (isHtmlAtPdfUrl(fetched.finalUrl, fetched.contentType, fetched.bytes, true)) {
    return { kind: 'format', directory: NY_LWV_EAST_NASSAU.key, url: fetched.finalUrl };
  }

  let pdfText: string;
  try {
    const extracted = await extractPdfText(fetched.bytes);
    pdfText = extracted.text;
  } catch (err) {
    if (err instanceof PdfUnreadable) {
      return { kind: 'format', directory: NY_LWV_EAST_NASSAU.key, url: fetched.finalUrl };
    }
    throw err;
  }

  const parsed = parseNyLwvEastNassauText(pdfText, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    ...(opts.asOf === undefined ? {} : { asOf: opts.asOf }),
  });
  if (parsed.rows.length === 0) {
    return { kind: 'format', directory: NY_LWV_EAST_NASSAU.key, url: fetched.finalUrl };
  }

  return {
    kind: 'ok',
    directory: NY_LWV_EAST_NASSAU.key,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, 0, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
    fetchedBytes: fetched.bytes.byteLength,
  };
}

// =============================================================================================
// 4. Nevada — McGill Ruth Consolidated Sewer and Water GID (`nv-mcgill-ruth-water`)

export const NV_MCGILL_RUTH_DISTRICT_NAME =
  'McGill Ruth Consolidated Sewer and Water General Improvement District';

const NV_STAFF_ROLE_RE =
  /\b(?:general\s+manager|district\s+manager|office\s+manager|manager|operator|water\s+operator|maintenance|clerk\s+to|recording\s+secretary|bookkeeper|accountant|attorney|counsel|engineer|billing|staff|administrator)\b/iu;

const NV_BOARD_ROLE_RE =
  /\b(?:chair(?:man|woman|person)?|vice[\s-]?chair(?:man|woman|person)?|president|vice[\s-]?president|secretary(?:\s*[/&]\s*treasurer)?|treasurer|trustee|board\s+member|director|member)\b/iu;

function classifyNvBoardRole(raw: string): string | null {
  const cleaned = stripContactPii(raw);
  if (cleaned === '' || NV_STAFF_ROLE_RE.test(cleaned)) return null;
  if (/\bvice[\s-]?chair/iu.test(cleaned)) return 'Vice Chair';
  if (/\bchair/iu.test(cleaned)) return 'Chair';
  if (/\bvice[\s-]?president/iu.test(cleaned)) return 'Vice President';
  if (/\bpresident/iu.test(cleaned)) return 'President';
  if (/\bsecretary\s*[/&]\s*treasurer/iu.test(cleaned)) return 'Secretary/Treasurer';
  if (/\bsecretary\b/iu.test(cleaned)) return 'Secretary';
  if (/\btreasurer\b/iu.test(cleaned)) return 'Treasurer';
  if (/\b(?:trustee|board\s+member|director|member)\b/iu.test(cleaned)) return 'Trustee';
  return null;
}

/**
 * Parses the McGill Ruth Consolidated Sewer and Water GID board-members page (`White Pine County, NV`)
 * into clean `DirectoryRow`s for its 5-member elected Board of Trustees while stripping all PII
 * and excluding administrative/operator staff.
 */
export function parseNvMcgillRuthWaterHtml(
  html: string,
  opts: { readonly sourceUrl?: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], unread: [] };
  }
  const sourceUrl = opts.sourceUrl ?? NV_MCGILL_RUTH_WATER_URL;
  const $ = load(html);
  $('script, style, noscript, nav, footer, aside').remove();

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const pushMember = (rawName: string, rawRole: string | null, rawTerm: string | null) => {
    if (rawRole !== null && NV_STAFF_ROLE_RE.test(rawRole)) return;
    const cleanName = stripContactPii(rawName)
      .replace(/\s*\([^)]*\)\s*$/u, '')
      .replace(HONORIFIC_RE, '')
      .replace(/[,;]+$/u, '')
      .trim();
    if (
      cleanName === '' ||
      isExplicitVacancyText(cleanName) ||
      isNonPersonDirectoryPhrase(cleanName)
    ) {
      return;
    }
    const holder = holderName(cleanName);
    if (holder === null || hasUnsafeComma(cleanName, holder)) return;

    const pKey = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (seen.has(pKey)) return;
    seen.add(pKey);

    const role = rawRole !== null ? classifyNvBoardRole(rawRole) : null;
    const termMatch = rawTerm ? /\b(20\d{2})\b/u.exec(rawTerm) : null;
    const termEnd = termMatch?.[1] ?? null;

    rawRows.push(
      directoryRow({
        directory: NV_MCGILL_RUTH_WATER.key,
        unit: {
          state: 'NV',
          name: NV_MCGILL_RUTH_DISTRICT_NAME,
          kind: 'special_district',
          county: 'White Pine',
        },
        officeTitle: 'Board of Trustees',
        bodyName: 'Board of Trustees',
        bodySize: 5,
        holder,
        role,
        termEnd,
        selection: 'elected',
        sourceUrl,
        quote: words(
          [
            NV_MCGILL_RUTH_DISTRICT_NAME,
            role ?? 'Board Member',
            holder.full,
            termEnd ? `Term ends ${termEnd}` : null,
          ]
            .filter(Boolean)
            .join(' | '),
        ),
        readOn: opts.readOn,
      }),
    );
  };

  // Pass 1: Tables
  $('table').each((_, tableEl) => {
    $(tableEl)
      .find('tr')
      .each((__, trEl) => {
        const cells = $(trEl)
          .children('th, td')
          .toArray()
          .map((c) => stripContactPii($(c).text()))
          .filter(Boolean);
        if (cells.length < 2) return;
        if (cells.some((c) => NV_STAFF_ROLE_RE.test(c))) return;
        let nameCell: string | null = null;
        let roleCell: string | null = null;
        let termCell: string | null = null;
        for (const cell of cells) {
          if (/\b20\d{2}\b/u.test(cell)) termCell = termCell ?? cell;
          if (NV_BOARD_ROLE_RE.test(cell)) {
            roleCell = roleCell ?? cell;
            continue;
          }
          if (nameCell === null && holderName(cell.replace(HONORIFIC_RE, '')) !== null) {
            nameCell = cell;
          }
        }
        if (nameCell !== null) {
          pushMember(nameCell, roleCell, termCell);
        }
      });
  });

  // Pass 2: Cards / member blocks / plain lines
  if (rawRows.length === 0) {
    const root = $('main, article, [role="main"], #content, .content, body').first();
    const lines: string[] = [];
    root.find('h2, h3, h4, p, li, div').each((_, el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'div' && $(el).children('h2, h3, h4, p, li, div, table').length > 0) return;
      if (tag === 'p' && $(el).closest('li').length > 0) return;
      const rawHtml = $(el).html() ?? '';
      const frags = rawHtml.includes('<br')
        ? rawHtml
            .split(/<br\s*\/?>/iu)
            .map((f) => stripContactPii(load(f).text()))
            .filter(Boolean)
        : [stripContactPii($(el).text())].filter(Boolean);
      for (const f of frags) lines.push(f);
    });

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      if (line === '') continue;
      if (/^(?:staff|employees|district\s+staff|management|operators?)$/iu.test(line)) {
        if (rawRows.at(0) !== undefined) break;
        continue;
      }

      // Label: Value (`Chairman: Avery Brook`, `Trustee: Jordan Lee (Term ends 2028)`)
      const colon = /^([^:]{2,45}):\s*(.+)$/u.exec(line);
      if (colon?.[1] !== undefined && colon[2] !== undefined) {
        const left = colon[1].trim();
        const right = colon[2].trim();
        if (NV_STAFF_ROLE_RE.test(left)) continue;
        if (NV_BOARD_ROLE_RE.test(left)) {
          const termMatch = /\b20\d{2}\b/u.exec(right);
          const nameOnly = right
            .replace(/\s*\([^)]*\)\s*$/u, '')
            .replace(/\s*[-–—]\s*term.*$/iu, '')
            .trim();
          pushMember(nameOnly, left, termMatch ? right : null);
          continue;
        }
      }

      // Dash/comma separated (`Avery Brook - Chair`, `Jordan Lee, Trustee - Term ends 2028`)
      const sep = /^([^,|–—-]+?)\s*(?:,|[-–—|])\s*(.+)$/u.exec(line);
      if (sep?.[1] !== undefined && sep[2] !== undefined) {
        const left = sep[1].trim();
        const right = sep[2].trim();
        if (NV_STAFF_ROLE_RE.test(left) || NV_STAFF_ROLE_RE.test(right)) continue;
        if (NV_BOARD_ROLE_RE.test(right) && holderName(left.replace(HONORIFIC_RE, '')) !== null) {
          pushMember(left, right, right);
          continue;
        }
        if (NV_BOARD_ROLE_RE.test(left) && holderName(right.replace(HONORIFIC_RE, '')) !== null) {
          pushMember(right, left, line);
          continue;
        }
      }

      // Two-line (`Avery Brook` followed by `Chairman` or `Board Member` or `Term ends 2028`)
      const maybeName = line.replace(/\s*\([^)]*\)\s*$/u, '').trim();
      if (holderName(maybeName.replace(HONORIFIC_RE, '')) !== null) {
        const next = lines[i + 1] ?? '';
        if (NV_STAFF_ROLE_RE.test(next)) {
          i += 1;
          continue;
        }
        if (NV_BOARD_ROLE_RE.test(next)) {
          const after = lines[i + 2] ?? '';
          const termLine = /\b20\d{2}\b/u.test(next)
            ? next
            : /\b20\d{2}\b/u.test(after)
              ? after
              : null;
          pushMember(maybeName, next, termLine);
          i += termLine === after ? 2 : 1;
          continue;
        }
        if (/\b20\d{2}\b/u.test(line)) {
          pushMember(maybeName, 'Trustee', line);
        }
      }
    }
  }

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, unread: withoutContact(unread) };
}

/** Fetches and parses the McGill Ruth Consolidated Sewer and Water GID board members page. */
export async function readNvMcgillRuthWater(
  ctx: RunContext,
  opts: { readonly url?: string } = {},
): Promise<DirectoryRead> {
  const url = opts.url ?? NV_MCGILL_RUTH_WATER_URL;
  const fetched = await fetchBody(ctx, url, {
    class: 'crawl',
    maxBytes: MAX_HTML_BYTES,
    state: 'NV',
  });
  if (fetched.kind !== 'ok') {
    return readFailure(NV_MCGILL_RUTH_WATER.key, fetched);
  }
  const html = new TextDecoder('utf-8').decode(fetched.bytes);
  const parsed = parseNvMcgillRuthWaterHtml(html, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
  if (parsed.rows.length === 0) {
    return { kind: 'format', directory: NV_MCGILL_RUTH_WATER.key, url: fetched.finalUrl };
  }
  return {
    kind: 'ok',
    directory: NV_MCGILL_RUTH_WATER.key,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, 0, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
    fetchedBytes: fetched.bytes.byteLength,
  };
}
