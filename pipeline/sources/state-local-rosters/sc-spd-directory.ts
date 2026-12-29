// South Carolina elected Special Purpose District commissioners from the South Carolina Secretary
// of State's public Special Purpose Districts Biennial Directory PDF
// (`sos.sc.gov/services-and-filings/municipalities/special-purpose-districts`).
//
// Scope & safety guards:
// - Streams the index page and directory PDF strictly in memory (`transientStream: true`) so
//   district address and contact blocks are never cached or written to disk.
// - Strictly keeps ONLY districts whose `Selection Method:` is explicitly voter-elected (for
//   example `Elected by Residents` or `General Election`); rejects all appointed, hybrid/mixed,
//   and board-elected districts.
// - Strictly drops expired terms (`termEnd < readOn`) and undated rows so only active unexpired
//   commissioners are emitted.
// - Stops reading each district block at `Address and Contact Information:`, strips all contact
//   PII via `cleanRows`, and enforces a per-district board seat cap without discarding other
//   valid districts.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['sc-spd-directory'] as const;

export const SC_SPD_INDEX_URL =
  'https://www.sos.sc.gov/services-and-filings/municipalities/special-purpose-districts';
export const SC_SPD_FALLBACK_PDF_URL =
  'https://sos.sc.gov/sites/sos/files/Documents/Mail%20In%20Service/Municipalities/2024%20SPD%20Directory.pdf';

export const SC_SPD_ELECTED_DIRECTORY: DirectorySource = {
  key: 'sc-spd-directory',
  state: 'SC',
  name: 'South Carolina Special Purpose Districts Directory (Elected Boards Only)',
  publisher: 'South Carolina Secretary of State',
  url: SC_SPD_INDEX_URL,
  hosts: ['sos.sc.gov', 'www.sos.sc.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://sos.sc.gov/privacy-policy',
    sentence:
      'A person or private entity shall not knowingly obtain or use personal information obtained from the South Carolina Secretary of State’s Office for commercial solicitation directed to any person in this state.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Streams the South Carolina Secretary of State Special Purpose Districts Biennial Directory PDF in memory (transientStream), retaining only explicitly voter-elected districts and unexpired commissioners while stripping all address and contact blocks.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 45_000_000;
const SAME_LINE_PT = 3;
const FOOTER_Y_MIN = 40;
const HEADING_X_MAX = 70;
const MAX_COMMISSIONERS_PER_DISTRICT = 11;

const IsoDateSchema = z.iso.date();
const PAGE_HEADING = 'Special Purpose Districts by County';
const DISTRICT_RE = /^(.+),\s*SPD\s*#\s*(\d+)$/iu;
const COUNTY_RE = /^(.+)\s+County$/iu;
const US_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/u;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unfilled|open|tbd|unknown|none|pending|interim|acting|expired|deceased|resigned|contact|director|district)\b/iu;

const ALLOWED_PDF_HOSTS: ReadonlySet<string> = new Set(['sos.sc.gov', 'www.sos.sc.gov']);

/**
 * Returns true ONLY when the district's printed `Selection Method:` explicitly states that voters
 * or residents elect the entire governing board. Strictly rejects appointed, hybrid/mixed,
 * delegation-chosen, and board-elected districts.
 */
export function isExplicitlyElectedSpdMethod(method: string): boolean {
  const cleaned = words(method);
  if (cleaned === '') return false;
  if (
    /\b(?:appointed|governor|delegation|senate|council|mixed|combination|board|commission|some|partial|ex\s+officio)\b/iu.test(
      cleaned,
    )
  ) {
    return false;
  }
  if (/\d+\s+elected/iu.test(cleaned)) return false;
  return /^(?:elected\s+by\s+(?:residents|voters|qualified\s+electors|the\s+voters|citizens|district\s+residents)|general\s+election|popular\s+election|public\s+election|elected)$/iu.test(
    cleaned,
  );
}

/** Infers a descriptive elected commissioner office title from the South Carolina SPD name. */
export function scSpdOfficeTitle(districtName: string): string {
  if (/\b(?:fire|rescue)\b/iu.test(districtName)) return 'Fire District Commissioner';
  if (/\b(?:ambulance|ems|emergency\s+medical)\b/iu.test(districtName)) {
    return 'Ambulance District Commissioner';
  }
  if (/\b(?:water|sewer|sanitation|sanitary|public\s+works)\b/iu.test(districtName)) {
    return 'Water and Sewer Commissioner';
  }
  if (/\b(?:recreation|parks?\s+and\s+recreation|playground)\b/iu.test(districtName)) {
    return 'Recreation District Commissioner';
  }
  if (/\b(?:public\s+service)\b/iu.test(districtName))
    return 'Public Service District Commissioner';
  return 'Special Purpose District Commissioner';
}

/** Discovers the newest SPD Directory PDF link on the SC Secretary of State index page. */
export function findNewestScSpdPdfUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  const candidates: { readonly url: string; readonly year: number; readonly order: number }[] = [];
  let order = 0;
  $('a[href]').each((_, el) => {
    const href = words($(el).attr('href') ?? '');
    const text = words($(el).text());
    if (!/\.pdf(?:$|[?#])/iu.test(href)) return;
    if (!/\bspd\b|special\s+purpose\s+district/iu.test(`${href} ${text}`)) return;
    try {
      const resolved = new URL(href, pageUrl);
      if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;
      if (!ALLOWED_PDF_HOSTS.has(resolved.hostname.toLowerCase())) return;
      const yearMatch = /\b(20\d{2})\b/u.exec(`${text} ${resolved.pathname}`);
      const year = yearMatch?.[1] ? Number(yearMatch[1]) : 0;
      candidates.push({ url: resolved.toString().replace(/^http:/u, 'https:'), year, order });
      order += 1;
    } catch {
      return;
    }
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.year - a.year || a.order - b.order);
  return candidates[0]?.url ?? null;
}

function groupLines(items: readonly PdfItem[]): PdfItem[][] {
  const lines: PdfItem[][] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find((l) => Math.abs((l[0]?.y ?? 0) - item.y) <= SAME_LINE_PT);
    if (line === undefined) lines.push([item]);
    else line.push(item);
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x));
}

function parseTermEndIso(raw: string): string | null {
  const cleaned = words(raw);
  const us = US_DATE_RE.exec(cleaned);
  if (us !== null) {
    const month = (us[1] ?? '').padStart(2, '0');
    const day = (us[2] ?? '').padStart(2, '0');
    const year = us[3] ?? '';
    const iso = `${year}-${month}-${day}`;
    const parsed = new Date(`${iso}T00:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
  }
  const isoMatch = ISO_DATE_RE.exec(cleaned);
  if (isoMatch !== null) {
    const iso = isoMatch[0];
    const parsed = new Date(`${iso}T00:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
  }
  return null;
}

type Columns = { readonly term: number; readonly title: number };

/**
 * Parses the South Carolina Special Purpose Districts Directory PDF pages into unexpired elected
 * commissioner rows. Drops appointed/mixed districts, expired terms, and all contact blocks, and
 * enforces a per-district board cap without discarding other valid districts.
 */
export function parseScSpdElectedPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly stats: {
    readonly totalDistricts: number;
    readonly electedDistricts: number;
    readonly droppedExpired: number;
  };
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) return null;

  const unread: string[] = [];
  const byDistrict = new Map<string, DirectoryRow[]>();
  const seenDistrictNames = new Set<string>();
  const electedDistrictNames = new Set<string>();
  let droppedExpired = 0;

  let county: string | null = null;
  let district: { readonly name: string; readonly heading: string; readonly key: string } | null =
    null;
  let method = '';
  let columns: Columns | null = null;

  for (const page of pages) {
    for (const line of groupLines(page)) {
      const texts = line.map((item) => words(item.str)).filter((t) => t !== '');
      const first = texts[0] ?? '';
      if (first === '' || (line[0]?.y ?? 0) < FOOTER_Y_MIN || first === PAGE_HEADING) continue;

      const isLeftHeading = texts.length === 1 && (line[0]?.x ?? 0) < HEADING_X_MAX;
      const districtMatch = isLeftHeading ? DISTRICT_RE.exec(first) : null;
      if (districtMatch !== null) {
        const name = words(districtMatch[1] ?? '');
        const spdNum = districtMatch[2] ?? '';
        const key = `${(county ?? '').toLowerCase()}|${name.toLowerCase()}|${spdNum}`;
        district = { name, heading: first, key };
        seenDistrictNames.add(key);
        method = '';
        columns = null;
        continue;
      }

      const countyMatch = isLeftHeading ? COUNTY_RE.exec(first) : null;
      if (countyMatch !== null) {
        county = words(countyMatch[1] ?? '');
        district = null;
        columns = null;
        continue;
      }

      if (/^Address\s+and\s+Contact\s+Information:/iu.test(first)) {
        columns = null;
        district = null;
        continue;
      }

      if (district === null) continue;

      if (first === 'Board of Directors:' || first === 'Selection Method:') {
        const at = texts.indexOf('Selection Method:');
        method = at >= 0 ? words(texts.slice(at + 1).join(' ')) : '';
        if (isExplicitlyElectedSpdMethod(method)) {
          electedDistrictNames.add(district.key);
        }
        continue;
      }

      if (first === 'Board Member' && texts.includes('Term') && texts.includes('Title')) {
        const term = line.find((item) => words(item.str) === 'Term');
        const title = line.find((item) => words(item.str) === 'Title');
        columns =
          term === undefined || title === undefined ? null : { term: term.x, title: title.x };
        continue;
      }

      if (columns === null) continue;
      if (!isExplicitlyElectedSpdMethod(method)) continue;

      const cols = columns;
      const rawName = words(
        line
          .filter((item) => item.x < cols.term - 10)
          .map((item) => item.str)
          .join(' '),
      );
      const rawTerm = words(
        line
          .filter((item) => item.x >= cols.term - 10 && item.x < cols.title - 10)
          .map((item) => item.str)
          .join(' '),
      );
      const rawRole = words(
        line
          .filter((item) => item.x >= cols.title - 10)
          .map((item) => item.str)
          .join(' '),
      );

      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
        if (rawName !== '') unread.push(`${district.heading}: ${rawName}`);
        continue;
      }

      const holder = holderName(rawName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(rawName, holder) ||
        !nameKey(holder.first, holder.last)
      ) {
        unread.push(`${district.heading}: ${rawName}`);
        continue;
      }

      const termEnd = parseTermEndIso(rawTerm);
      if (termEnd === null) {
        unread.push(`${district.heading}: undated_term:${rawName}`);
        continue;
      }

      // Drop rows whose printed term ended more than one year ago (such as stale 2024 rows),
      // while retaining recently ended terms so stage 9 decides the past-term hold.
      if (isTermEndBeyondReaderFloor(termEnd, source.readOn)) {
        droppedExpired += 1;
        continue;
      }

      const officeTitle = scSpdOfficeTitle(district.name);
      const row = directoryRow({
        directory: SC_SPD_ELECTED_DIRECTORY.key,
        unit: {
          state: 'SC',
          name: district.name,
          kind: 'special_district',
          county,
        },
        officeTitle,
        bodyName: 'Board of Commissioners',
        holder,
        role: rawRole === '' ? null : rawRole,
        termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          `${district.heading} | Selection Method: ${method} | ${holder.full} | ${termEnd}${rawRole ? ` | ${rawRole}` : ''}`,
        ),
        readOn: source.readOn,
      });

      const bucket = byDistrict.get(district.key);
      if (bucket === undefined) byDistrict.set(district.key, [row]);
      else bucket.push(row);
    }
  }

  if (seenDistrictNames.size === 0) return null;

  const rows: DirectoryRow[] = [];
  for (const [districtKey, group] of byDistrict.entries()) {
    const deduped = new Map<string, DirectoryRow>();
    for (const row of group) {
      const pKey = nameKey(row.holder?.first ?? null, row.holder?.last ?? null);
      if (!pKey || deduped.has(pKey)) continue;
      deduped.set(pKey, row);
    }
    if (deduped.size > MAX_COMMISSIONERS_PER_DISTRICT) {
      unread.push(`district_cap_exceeded:${districtKey}:${String(deduped.size)}`);
      continue;
    }
    rows.push(...deduped.values());
  }

  rows.sort((a, b) =>
    byteOrder(
      `${(a.unit.county ?? '').toLowerCase()}|${a.unit.name.toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${(b.unit.county ?? '').toLowerCase()}|${b.unit.name.toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  return {
    rows,
    unread,
    stats: {
      totalDistricts: seenDistrictNames.size,
      electedDistricts: electedDistrictNames.size,
      droppedExpired,
    },
  };
}

async function streamBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<{ readonly bytes: Uint8Array; readonly finalUrl: string } | FetchFailure> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'SC',
      transientStream: true,
      maxBytes,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > maxBytes) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.aborted || result.status !== 200) return { kind: 'fetch_error', url };
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return { bytes: merged, finalUrl: result.finalUrl };
}

/**
 * Streams the South Carolina Special Purpose Districts Directory PDF in memory (`transientStream`)
 * and emits only unexpired commissioners from explicitly voter-elected districts.
 */
export async function readScSpdElectedDirectory(
  ctx: RunContext,
  readPdf: PdfItemsReader = pdfItems,
): Promise<DirectoryRead> {
  const directory = SC_SPD_ELECTED_DIRECTORY.key;
  let pdfUrl = SC_SPD_FALLBACK_PDF_URL;
  let documents = 1;

  const indexResult = await streamBytes(ctx, SC_SPD_INDEX_URL, MAX_HTML_BYTES);
  if ('bytes' in indexResult) {
    const discovered = findNewestScSpdPdfUrl(
      new TextDecoder('utf-8').decode(indexResult.bytes),
      indexResult.finalUrl,
    );
    if (discovered !== null) pdfUrl = discovered;
    documents = 2;
  }

  const pdfResult = await streamBytes(ctx, pdfUrl, MAX_PDF_BYTES);
  if (!('bytes' in pdfResult)) return readFailure(directory, pdfResult);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await readPdf(pdfResult.bytes);
  } catch {
    return { kind: 'format', directory, url: pdfResult.finalUrl };
  }

  const parsed = parseScSpdElectedPages(pages, {
    sourceUrl: pdfResult.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: pdfResult.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
