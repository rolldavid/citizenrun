// WordPress Ninja Tables public AJAX roster table hydrator:
// Many municipal, county, township, and school-district WordPress sites render their elected
// board / mayor / aldermen rosters via Ninja Tables (`nt_type_ajax_table` / `ninja_footable`
// with `data-footable_id="<id>"`), which leaves `<table id="footable_<id>">` empty in static
// HTML and fetches its public JSON rows from `/wp-admin/admin-ajax.php?action=wp_ajax_ninja_tables_public_action`.
//
// This helper detects empty Ninja Tables on a fetched HTML page, fetches the same-origin public
// JSON endpoint via the run's normal fetcher (strictly respecting robots, rate caps, and
// refusals/challenges), strips every contact/PII column and personal-data cell immediately on
// parse, and injects clean semantic `<thead>`/`<tbody>` markup into the table so the standard
// `readBodyPage` table parser and text extractor read every member cleanly.
import { load } from 'cheerio';
import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../../lib/runner.ts';

export const MAX_NINJA_TABLES_PER_PAGE = 3;
export const MAX_NINJA_TABLE_ROWS = 100;
const MAX_AJAX_BYTES = 1_000_000;

export type NinjaTableTarget = {
  readonly tableId: string;
  readonly ajaxUrl: string;
  readonly ariaLabel: string | null;
};

export type NinjaTableHydrationResult = {
  readonly html: string;
  readonly hydratedTables: number;
  readonly hydratedRows: number;
};

const CONTACT_OR_META_KEY_RE =
  /^_|(?:^|[\s_-])(?:e[-_]?mail|phone|telephone|tel|cell|mobile|fax|address|street|mailing|zip|postal|po[_ ]?box|contact|ext(?:ension)?|photo|image|img|avatar|picture|bio_?url|website|url|link|id)(?:$|[\s_-])/iu;

const COLUMN_ORDER_RULES: readonly (readonly [RegExp, number, string | null])[] = [
  [
    /^(?:member|name|full_?name|official|representative|commissioner|alderman|council)/iu,
    0,
    'Name',
  ],
  [/^(?:title|role|office|position|designation)/iu, 1, 'Title'],
  [/^(?:ward|district|seat|zone|precinct|division|place|post|area|subdistrict)/iu, 2, null],
  [/^(?:term|expires?|expiration|term_?end|term_?start|elected|since|years?)/iu, 3, null],
];

/** Fast substring check before parsing DOM. */
export function hasEmptyNinjaTable(html: string): boolean {
  return (
    (html.includes('data-footable_id') || html.includes('ninja_footable')) &&
    (html.includes('ninja_table') || html.includes('nt_type_ajax_table'))
  );
}

/**
 * Extracts same-origin WordPress Ninja Tables AJAX endpoints for every empty AJAX Ninja Table
 * found in `html`. Tables that already contain `<tbody><tr><td>` cells are skipped.
 */
export function extractNinjaTableTargets(
  html: string,
  pageUrl: string,
): readonly NinjaTableTarget[] {
  if (!hasEmptyNinjaTable(html)) return [];
  let origin: string;
  try {
    const parsed = new URL(pageUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return [];
    parsed.protocol = 'https:';
    origin = parsed.origin;
  } catch {
    return [];
  }

  const $ = load(html);
  const targets: NinjaTableTarget[] = [];
  const seenIds = new Set<string>();

  $('table[data-footable_id]').each((_, el) => {
    if (targets.length >= MAX_NINJA_TABLES_PER_PAGE) return;
    const table = $(el);
    const tableId = (table.attr('data-footable_id') ?? '').trim();
    if (!/^\d{1,10}$/u.test(tableId) || seenIds.has(tableId)) return;

    const classAttr = table.attr('class') ?? '';
    const isNinjaTable =
      /\b(?:ninja_footable|nt_type_ajax_table|foo-table)\b/i.test(classAttr) ||
      table.closest('.ninja_table_wrapper, .footable_parent').length > 0;
    if (!isNinjaTable) return;

    // Skip tables already populated with rendered data cells.
    if (table.find('tbody tr td').length > 0) return;

    const ajaxUrl = `${origin}/wp-admin/admin-ajax.php?action=wp_ajax_ninja_tables_public_action&table_id=${tableId}&target_action=get-all-data&default_sorting=old_first`;
    if (!SafeUrlSchema.safeParse(ajaxUrl).success) return;

    seenIds.add(tableId);
    const ariaLabel = (table.attr('aria-label') ?? '').replace(/\s+/gu, ' ').trim();
    targets.push({
      tableId,
      ajaxUrl,
      ariaLabel: ariaLabel === '' ? null : ariaLabel,
    });
  });

  return targets;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;');
}

function cleanCellValue(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const str =
    typeof raw === 'string'
      ? raw
      : typeof raw === 'number' || typeof raw === 'boolean'
        ? String(raw)
        : '';
  if (str.trim() === '') return '';
  // Strip any embedded HTML (such as mailto/tel anchors or formatting spans) safely.
  const stripped = str.includes('<')
    ? load(`<div>${str}</div>`)('div')
        .find('a[href^="mailto:"], a[href^="tel:"], script, style')
        .remove()
        .end()
        .text()
    : str;
  const normalized = stripped.replace(/\s+/gu, ' ').trim();
  if (normalized === '' || looksPersonal(normalized)) return '';
  return normalized;
}

function formatColumnHeader(key: string): string {
  for (const [pattern, , override] of COLUMN_ORDER_RULES) {
    if (pattern.test(key) && override !== null) return override;
  }
  return key
    .replace(/[_-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\b[a-z]/gu, (ch) => ch.toUpperCase());
}

function columnPriority(key: string): number {
  for (const [pattern, rank] of COLUMN_ORDER_RULES) {
    if (pattern.test(key)) return rank;
  }
  return 10;
}

function extractRowRecords(payload: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(payload)) return [];
  const rows: Record<string, unknown>[] = [];
  for (const item of payload) {
    if (rows.length >= MAX_NINJA_TABLE_ROWS) break;
    if (item === null || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const value = obj['value'];
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      rows.push(value as Record<string, unknown>);
    } else if (!Array.isArray(obj)) {
      rows.push(obj);
    }
  }
  return rows;
}

/**
 * Pure HTML hydrator: injects contact-free `<thead>` and `<tbody>` rows parsed from Ninja Tables
 * JSON payloads into matching empty `<table data-footable_id="...">` elements in `html`.
 */
export function hydrateNinjaTablesHtml(
  html: string,
  payloadsByTableId: ReadonlyMap<string, unknown>,
): NinjaTableHydrationResult {
  if (payloadsByTableId.size === 0 || !hasEmptyNinjaTable(html)) {
    return { html, hydratedTables: 0, hydratedRows: 0 };
  }

  const $ = load(html);
  let hydratedTables = 0;
  let hydratedRows = 0;

  $('table[data-footable_id]').each((_, el) => {
    const table = $(el);
    const tableId = (table.attr('data-footable_id') ?? '').trim();
    if (!payloadsByTableId.has(tableId)) return;
    if (table.find('tbody tr td').length > 0) return;

    const records = extractRowRecords(payloadsByTableId.get(tableId));
    if (records.length === 0) return;

    const keyOrder: string[] = [];
    const seenKeys = new Set<string>();
    for (const record of records) {
      for (const rawKey of Object.keys(record)) {
        const key = rawKey.trim();
        if (key === '' || seenKeys.has(key) || CONTACT_OR_META_KEY_RE.test(key)) continue;
        seenKeys.add(key);
        keyOrder.push(key);
      }
    }
    if (keyOrder.length === 0) return;

    const sortedKeys = [...keyOrder].sort((a, b) => {
      const diff = columnPriority(a) - columnPriority(b);
      return diff !== 0 ? diff : keyOrder.indexOf(a) - keyOrder.indexOf(b);
    });

    const cleanedRows: string[][] = [];
    for (const record of records) {
      const cells = sortedKeys.map((key) => cleanCellValue(record[key]));
      if (cells.some((cell) => cell !== '')) {
        cleanedRows.push(cells);
      }
    }
    if (cleanedRows.length === 0) return;

    // Drop columns that ended up empty across every row (e.g. contact-only columns that were scrubbed).
    const activeIndices = sortedKeys
      .map((_, index) => index)
      .filter((index) => cleanedRows.some((row) => (row[index] ?? '') !== ''));
    if (activeIndices.length === 0) return;

    const headerCells = activeIndices
      .map((index) => `<th>${escapeHtml(formatColumnHeader(sortedKeys[index] ?? ''))}</th>`)
      .join('');
    const bodyRows = cleanedRows
      .map(
        (row) =>
          `<tr>${activeIndices
            .map((index) => `<td>${escapeHtml(row[index] ?? '')}</td>`)
            .join('')}</tr>`,
      )
      .join('');

    table.children('thead, tbody').remove();
    table.append(`<thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody>`);
    hydratedTables += 1;
    hydratedRows += cleanedRows.length;
  });

  if (hydratedTables === 0) {
    return { html, hydratedTables: 0, hydratedRows: 0 };
  }
  return { html: $.html(), hydratedTables, hydratedRows };
}

/**
 * Fetches same-origin public Ninja Tables AJAX JSON payloads for any empty AJAX Ninja Tables in
 * `html` via `ctx.fetcher` (strictly respecting robots, caps, and refusals) and returns the
 * contact-stripped hydrated HTML. Never throws on fetch/parse failures.
 */
export async function fetchAndHydrateNinjaTables(
  ctx: RunContext,
  html: string,
  pageUrl: string,
  state: string,
): Promise<NinjaTableHydrationResult> {
  const targets = extractNinjaTableTargets(html, pageUrl);
  if (targets.length === 0) {
    return { html, hydratedTables: 0, hydratedRows: 0 };
  }

  const payloads = new Map<string, unknown>();
  for (const target of targets) {
    try {
      const result = await ctx.fetcher.fetch({
        url: target.ajaxUrl,
        class: 'crawl',
        state,
      });
      if (result.kind !== 'ok') continue;
      const bytes = await ctx.bucket.getBytes(result.cacheKey);
      if (bytes === null || bytes.byteLength === 0 || bytes.byteLength > MAX_AJAX_BYTES) continue;
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim();
      if (!text.startsWith('[') && !text.startsWith('{')) continue;
      const parsed: unknown = JSON.parse(text);
      payloads.set(target.tableId, parsed);
    } catch {
      // Never fail the parent page fetch when an optional AJAX table endpoint is unavailable.
      continue;
    }
  }

  return hydrateNinjaTablesHtml(html, payloads);
}
