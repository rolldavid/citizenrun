// Indiana sitting elected County Assessors from the Indiana County Assessors Association (ICAA)
// (`https://www.inassessors.com/assessor-list-page?format=json`). Under Ind. Code § 36-2-15-2,
// each of Indiana's 92 counties elects a County Assessor to a four-year term.
//
// Reads the paginated Squarespace collection JSON (`?format=json` + `pagination.nextPageUrl`),
// extracting only the county name from `item.title` and the sitting Assessor name from the top of
// `item.body` (skipping township assessor entries and discarding all addresses, phones, faxes, and
// email addresses at parse time).
import { load } from 'cheerio';
import { z } from 'zod';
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

export const SOURCE_IDS = ['in-icaa-assessors'] as const;

export const IN_ICAA_JSON_URL = 'https://www.inassessors.com/assessor-list-page?format=json';
export const IN_ICAA_BASE_ORIGIN = 'https://www.inassessors.com';
export const IN_ICAA_MIN_COUNTIES = 85;

export const IN_ICAA_ASSESSORS: DirectorySource = {
  key: 'in-icaa-assessors',
  state: 'IN',
  name: 'Indiana County Assessors Association: County Assessor Directory',
  publisher: 'Indiana County Assessors Association',
  url: 'https://www.inassessors.com/assessor-list',
  hosts: ['www.inassessors.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official Indiana County Assessors Association directory covering sitting elected County Assessors across Indiana counties via paginated JSON. Drops all addresses, phones, faxes, and emails at parse time.',
};

const MAX_BYTES = 2_000_000;
const MAX_PAGES = 10;
const REGION_RE =
  /^(?:Northeast|Northwest|North\s+Central|East\s+Central|West\s+Central|Central|Southeast|Southwest|South\s+Central|North|South|East|West)$/iu;
const STOP_LINE_RE =
  /^(?:Level\s+[I1-4V]+|Term\s*:|Work\s*:|Office\s*:|Phone\s*:|Fax\s*:|Cell\s*:|Email\s*:|Address\s*:|Total\s+|CAMA\s+|Population\s*:|Parcels\s*:|County\s+Code|Assessor\s+Since|\d)/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|pending|none|tbd|open|office|assessor|county|township|level|term|cama|population|parcels|email|phone|fax|street|avenue|road|suite|box)\b/iu;
const IsoDateSchema = z.iso.date();

const ItemSchema = z.object({
  title: z.string(),
  body: z.string().optional().default(''),
  fullUrl: z.string().optional(),
});

const PageSchema = z.object({
  items: z.array(ItemSchema),
  pagination: z
    .object({
      nextPage: z.boolean().optional(),
      nextPageUrl: z.string().optional(),
    })
    .optional(),
});

/** Maps an Indiana ICAA county assessor row to its canonical IN county template title. */
export function inIcaaAssessorTitle(unitName: string, role: string): string | null {
  if (role !== 'Assessor') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,35} County$/u.test(unitName)) return null;
  return `${unitName} Assessor`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeCountyTitle(raw: string): string | null {
  const clean = words(raw);
  if (clean === '' || /[-–—]/u.test(clean) || /\bTownship\b/iu.test(clean)) return null;
  const fixed = clean.replace(/^St\s+/u, 'St. ').replace(/\s+County$/iu, '');
  if (!/^[A-Za-z][A-Za-z .'-]{1,30}$/u.test(fixed)) return null;
  return `${fixed} County`;
}

/** Extracts the sitting County Assessor name from one Squarespace item HTML body. */
export function extractInAssessorName(bodyHtml: string): string | null {
  const $ = load(bodyHtml);
  $('script, style, svg').remove();

  const lines: string[] = [];
  $('h1, h2, h3, h4, p').each((_, el) => {
    const html = $(el).html() ?? '';
    for (const part of html.split(/<br\s*\/?>/iu)) {
      const txt = words(load(`<div>${part}</div>`).text());
      if (txt !== '') lines.push(txt);
    }
  });

  for (const line of lines) {
    if (REGION_RE.test(line)) continue;
    if (STOP_LINE_RE.test(line)) break;
    const candidate = words(line.replace(/,\s*(?:Level\s+[I1-4V]+|Assessor.*)$/iu, ''));
    if (candidate === '' || BLOCKED_NAME_RE.test(candidate)) continue;
    const h = holderName(candidate);
    if (h !== null && !hasUnsafeComma(candidate, h)) return h.full;
  }
  return null;
}

/** Parses an array of Squarespace assessor items into Indiana County Assessor rows. */
export function parseInIcaaAssessorItems(
  items: readonly z.infer<typeof ItemSchema>[],
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = IN_ICAA_MIN_COUNTIES,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const item of items) {
    const countyName = normalizeCountyTitle(item.title);
    if (countyName === null) continue;
    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;

    const rawName = extractInAssessorName(item.body);
    if (rawName === null) {
      unread.push(`${countyName} | assessor_not_found`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | invalid_name`);
      continue;
    }

    seen.add(key);
    const pageUrl =
      item.fullUrl !== undefined && item.fullUrl.startsWith('/')
        ? `${IN_ICAA_BASE_ORIGIN}${item.fullUrl}`
        : source.sourceUrl;

    rows.push(
      directoryRow({
        directory: IN_ICAA_ASSESSORS.key,
        unit: { state: 'IN', name: countyName, kind: 'county', county: null },
        officeTitle: 'Assessor',
        holder,
        selection: 'elected',
        sourceUrl: pageUrl,
        quote: `${countyName} Assessor | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Fetches and parses all paginated JSON pages of the Indiana County Assessors directory. */
export async function readInIcaaAssessors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IN_ICAA_ASSESSORS.key;
  const allItems: z.infer<typeof ItemSchema>[] = [];
  let nextUrl: string | null = IN_ICAA_JSON_URL;
  let documents = 0;

  while (nextUrl !== null && documents < MAX_PAGES) {
    const file = await fetchBody(ctx, nextUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'IN',
    });
    if (file.kind !== 'ok') {
      if (documents === 0) return readFailure(directory, file);
      break;
    }
    documents += 1;
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder('utf-8').decode(file.bytes));
    } catch {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    const parsedPage = PageSchema.safeParse(json);
    if (!parsedPage.success) {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    allItems.push(...parsedPage.data.items);
    const pag = parsedPage.data.pagination;
    if (
      pag?.nextPage === true &&
      pag.nextPageUrl !== undefined &&
      pag.nextPageUrl.startsWith('/')
    ) {
      const sep = pag.nextPageUrl.includes('?') ? '&' : '?';
      nextUrl = `${IN_ICAA_BASE_ORIGIN}${pag.nextPageUrl}${sep}format=json`;
    } else {
      nextUrl = null;
    }
  }

  const parsed = parseInIcaaAssessorItems(allItems, {
    sourceUrl: IN_ICAA_ASSESSORS.url,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: IN_ICAA_JSON_URL };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
