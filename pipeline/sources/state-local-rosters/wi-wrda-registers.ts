// Wisconsin Register of Deeds Association (WRDA) county roster reader.
// Reads one page per county (`https://wrdaonline.org/find-your-rod/<slug>-county`) across all
// 72 Wisconsin counties, extracting ONLY the county name, Register of Deeds name, and optional
// `Serving since <YYYY>` year (`termStart`).
//
// Strict privacy and rate-limit safeguards:
// - WRDA county pages frequently print private mobile/cell phone numbers and personal emails;
//   every phone, email, and street address line is stripped at parse and verified via `cleanRows`.
// - Because 72 county requests exceed the 60-request daily host cap, `selectWrdaBatch` partitions
//   the 72 counties into two balanced daily batches (36 + 36) while merging/preserving last-good
//   rows for counties outside the current day's batch or on transient failure.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const SOURCE_IDS = ['wi-wrda-registers'] as const;

export const WI_WRDA_BASE_URL = 'https://wrdaonline.org/find-your-rod';
export const WI_WRDA_DAILY_BATCH_LIMIT = 36;
const MAX_PAGE_BYTES = 1_500_000;

/** All 72 Wisconsin counties in alphabetical order. */
export const WI_COUNTIES: readonly string[] = [
  'Adams',
  'Ashland',
  'Barron',
  'Bayfield',
  'Brown',
  'Buffalo',
  'Burnett',
  'Calumet',
  'Chippewa',
  'Clark',
  'Columbia',
  'Crawford',
  'Dane',
  'Dodge',
  'Door',
  'Douglas',
  'Dunn',
  'Eau Claire',
  'Florence',
  'Fond du Lac',
  'Forest',
  'Grant',
  'Green',
  'Green Lake',
  'Iowa',
  'Iron',
  'Jackson',
  'Jefferson',
  'Juneau',
  'Kenosha',
  'Kewaunee',
  'La Crosse',
  'Lafayette',
  'Langlade',
  'Lincoln',
  'Manitowoc',
  'Marathon',
  'Marinette',
  'Marquette',
  'Menominee',
  'Milwaukee',
  'Monroe',
  'Oconto',
  'Oneida',
  'Outagamie',
  'Ozaukee',
  'Pepin',
  'Pierce',
  'Polk',
  'Portage',
  'Price',
  'Racine',
  'Richland',
  'Rock',
  'Rusk',
  'Sauk',
  'Sawyer',
  'Shawano',
  'Sheboygan',
  'St. Croix',
  'Taylor',
  'Trempealeau',
  'Vernon',
  'Vilas',
  'Walworth',
  'Washburn',
  'Washington',
  'Waukesha',
  'Waupaca',
  'Waushara',
  'Winnebago',
  'Wood',
];

export const WI_WRDA_REGISTERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WI',
  name: 'Wisconsin Register of Deeds Association County Directory',
  publisher: 'Wisconsin Register of Deeds Association',
  url: `${WI_WRDA_BASE_URL}/adams-county`,
  hosts: ['wrdaonline.org', 'www.wrdaonline.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'holder', 'termStart'],
  notes:
    'Reads one page per Wisconsin county (72 total, split across two daily batches of 36 to stay below the 60/day per-host limit). Extracts only Register of Deeds name and Serving since year; strictly discards cell phone, email, and address lines.',
};

/** Builds `https://wrdaonline.org/find-your-rod/<slug>-county` for a Wisconsin county name. */
export function wrdaCountyUrl(countyBaseName: string): string {
  const slug = countyBaseName
    .toLowerCase()
    .replace(/\./gu, '')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return `${WI_WRDA_BASE_URL}/${slug}-county`;
}

/**
 * Selects a <=36-county daily slice of Wisconsin's 72 counties so the reader stays strictly under
 * the 60-request-per-host-per-day cap, cycling over two consecutive days.
 */
export function selectWrdaDailyBatch(
  isoDay: string,
  counties: readonly string[] = WI_COUNTIES,
  batchSize = WI_WRDA_DAILY_BATCH_LIMIT,
): readonly string[] {
  const clamped = Math.max(1, Math.min(batchSize, 60));
  const dayOrdinal = Math.floor(Date.parse(`${isoDay}T00:00:00Z`) / 86_400_000);
  const totalBatches = Math.max(1, Math.ceil(counties.length / clamped));
  const batchIndex =
    (((Number.isFinite(dayOrdinal) ? dayOrdinal : 0) % totalBatches) + totalBatches) % totalBatches;
  const start = batchIndex * clamped;
  return counties.slice(start, start + clamped);
}

export type WrdaCountyParseOutcome =
  | {
      readonly kind: 'ok';
      readonly row: DirectoryRow;
      readonly contentHash: string;
    }
  | {
      readonly kind: 'format';
      readonly county: string;
      readonly reason: string;
    };

function stripContactSubstrings(text: string): string {
  return words(
    text
      .replace(/\b(?:cell|mobile|phone|fax|office|tel|email|e-mail)\s*:.*$/iu, '')
      .replace(/\b\d{3}[-.)\s]+\d{3}[-\s]+\d{4}\b/gu, '')
      .replace(/\S+@\S+/gu, ''),
  );
}

/**
 * Parses a single WRDA county page (`wrdaonline.org/find-your-rod/<slug>-county`), keeping ONLY
 * the Register of Deeds name and optional `Serving since <YYYY>` year. Never retains cell phones,
 * office phones, emails, or street addresses.
 */
export function parseWrdaCountyPage(
  html: string,
  countyBaseName: string,
  readOn: string,
): WrdaCountyParseOutcome {
  const county = `${countyBaseName.replace(/\s+County$/iu, '')} County`;
  const sourceUrl = wrdaCountyUrl(countyBaseName);
  const $ = load(html);

  // Remove script/style/nav/footer/contact link nodes up front.
  $('script, style, noscript, nav, footer, a[href^="mailto:"], a[href^="tel:"]').remove();

  const candidateTexts: string[] = [];
  $('h1, h2, h3, h4, p, li, td, div').each((_, el) => {
    const directText = words($(el).text());
    if (directText !== '' && directText.length <= 240) {
      candidateTexts.push(directText);
    }
  });

  let rawName: string | null = null;
  let servingSinceYear: string | null = null;

  for (const text of candidateTexts) {
    if (servingSinceYear === null) {
      const since = /\bserving\s+since\s*:?\s*(19[7-9]\d|20[0-2]\d)\b/iu.exec(text);
      if (since?.[1]) servingSinceYear = since[1];
    }

    if (rawName === null) {
      const labelled =
        /^(?:Register\s+of\s+Deeds(?:\s+Name)?|County\s+Register\s+of\s+Deeds)\s*[:–—-]\s*(.+)$/iu.exec(
          text,
        );
      if (labelled?.[1]) {
        const cleaned = stripContactSubstrings(labelled[1]).replace(/\bserving\s+since.*$/iu, '');
        if (cleaned !== '' && !looksPersonal(cleaned)) {
          rawName = words(cleaned);
        }
      }
    }
  }

  // Fallback pattern: "Jane Doe, Register of Deeds" or heading immediately followed by Register of Deeds
  if (rawName === null) {
    for (const text of candidateTexts) {
      const beforeTitle = /^([A-Z][A-Za-z.' -]{2,60}?)\s*[,–—-]\s*Register\s+of\s+Deeds\b/u.exec(
        text,
      );
      if (beforeTitle?.[1]) {
        const cleaned = stripContactSubstrings(beforeTitle[1]);
        if (cleaned !== '' && !looksPersonal(cleaned)) {
          rawName = words(cleaned);
          break;
        }
      }
    }
  }

  if (rawName === null) {
    return { kind: 'format', county, reason: 'register_name_not_found' };
  }

  const holder = parseRosterPerson(rawName);
  if (holder === null) {
    return { kind: 'format', county, reason: 'unreadable_register_name' };
  }

  const sincePart = servingSinceYear !== null ? ` (Serving since ${servingSinceYear})` : '';
  const row = directoryRow({
    directory: WI_WRDA_REGISTERS.key,
    unit: { state: 'WI', name: county, kind: 'county', county: null },
    officeTitle: 'Register of Deeds',
    holder,
    termStart: servingSinceYear,
    selection: 'elected',
    sourceUrl,
    quote: `${county} | Register of Deeds | ${holder.full}${sincePart}`,
    readOn,
  });

  const cleaned = cleanRows([row]);
  const safeRow = cleaned.rows[0];
  if (safeRow === undefined) {
    return { kind: 'format', county, reason: 'contact_data_refused' };
  }

  const contentHash = createHash('sha256')
    .update(JSON.stringify([county, holder.full, servingSinceYear]))
    .digest('hex');

  return { kind: 'ok', row: safeRow, contentHash };
}

export type WiWrdaReadResult = DirectoryRead & {
  readonly hashesByCounty?: Readonly<Record<string, string>>;
  readonly preservedCounties?: readonly string[];
  readonly batchCounties?: readonly string[];
};

/**
 * Fetches today's daily batch of Wisconsin WRDA county pages (<=36 counties per run), merges
 * with preserved last-good rows for the other half of the state and for any failed county, and
 * emits per-county SHA-256 digests for change detection.
 */
export async function readWiWrdaRegisters(
  ctx: RunContext,
  opts: {
    readonly counties?: readonly string[];
    readonly previousRowsByCounty?: Readonly<Record<string, DirectoryRow>>;
  } = {},
): Promise<WiWrdaReadResult> {
  const targetCounties = opts.counties ?? selectWrdaDailyBatch(ctx.today);
  const previousByCounty = opts.previousRowsByCounty ?? {};

  const rowsByCounty = new Map<string, DirectoryRow>();
  for (const [countyKey, prevRow] of Object.entries(previousByCounty)) {
    rowsByCounty.set(countyKey, prevRow);
  }

  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  const preservedCounties: string[] = [];
  const hashesByCounty: Record<string, string> = {};
  let documents = 0;

  for (const countyBase of targetCounties) {
    const countyName = `${countyBase.replace(/\s+County$/iu, '')} County`;
    const url = wrdaCountyUrl(countyBase);
    const res = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'WI',
    });

    if (res.kind !== 'ok') {
      if (res.kind === 'refused') refused.push(url);
      else failed.push(url);
      if (rowsByCounty.has(countyName)) preservedCounties.push(countyName);
      continue;
    }

    documents += 1;
    const html = Buffer.from(res.bytes).toString('utf8');
    const parsed = parseWrdaCountyPage(html, countyBase, ctx.today);
    if (parsed.kind !== 'ok') {
      failed.push(url);
      unreadLines.push(`${countyName}: ${parsed.reason}`);
      if (rowsByCounty.has(countyName)) preservedCounties.push(countyName);
      continue;
    }

    rowsByCounty.set(countyName, parsed.row);
    hashesByCounty[countyName] = parsed.contentHash;
  }

  const cleaned = cleanRows([...rowsByCounty.values()]);
  const sorted = [...cleaned.rows].sort((a, b) => byteOrder(a.unit.name, b.unit.name));

  if (sorted.length === 0) {
    return {
      kind: documents === 0 ? 'fetch_error' : 'format',
      directory: WI_WRDA_REGISTERS.key,
      url: WI_WRDA_REGISTERS.url,
    };
  }

  return {
    kind: 'ok',
    directory: WI_WRDA_REGISTERS.key,
    rows: sorted,
    counts: countsOf(sorted, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
    hashesByCounty,
    preservedCounties: preservedCounties.sort(byteOrder),
    batchCounties: targetCounties,
  };
}
