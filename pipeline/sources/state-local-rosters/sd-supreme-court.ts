// South Dakota Supreme Court sitting Justices (Districts 1 through 5) from the South Dakota
// Unified Judicial System (`ujs.sd.gov`). Reads the Supreme Court roster page for justice links
// and each justice's biography page to extract their exact Supreme Court District (First through
// Fifth).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['sd-supreme-court-justices'] as const;

export const SD_SUPREME_COURT_URL = 'https://ujs.sd.gov/supreme-court/';

export const SD_SUPREME_COURT: DirectorySource = {
  key: 'sd-supreme-court-justices',
  state: 'SD',
  name: 'South Dakota Unified Judicial System Supreme Court Justices',
  publisher: 'South Dakota Unified Judicial System',
  url: SD_SUPREME_COURT_URL,
  hosts: ['ujs.sd.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official South Dakota Unified Judicial System roster of the five Supreme Court Justices and their Supreme Court Districts (First through Fifth) for retention elections.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const JUSTICE_HEADING_RE = /^(Chief Justice|Justice)\s+(.+)$/u;
const DISTRICT_RE =
  /\b(?:Supreme\s+Court\s+(First|Second|Third|Fourth|Fifth)\s+District|(First|Second|Third|Fourth|Fifth)\s+Supreme\s+Court\s+District)\b/iu;

export type SdJusticeLink = {
  readonly role: string;
  readonly name: string;
  readonly bioUrl: string;
};

/** Extracts the sitting justice bio links from the South Dakota Supreme Court index HTML. */
export function parseSdSupremeIndexHtml(html: string, baseUrl: string): SdJusticeLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const links: SdJusticeLink[] = [];

  $('a[href*="/sd-unified-judicial-system-directory/"]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    let abs: string;
    try {
      abs = new URL(href, baseUrl).href;
    } catch {
      return;
    }
    if (!abs.startsWith('https://ujs.sd.gov/')) return;
    const text = words($(el).text());
    const match = JUSTICE_HEADING_RE.exec(text);
    if (match === null) return;
    if (seen.has(abs)) return;
    seen.add(abs);
    links.push({
      role: match[1] ?? 'Justice',
      name: words(match[2] ?? ''),
      bioUrl: abs,
    });
  });

  return links;
}

/** Parses one South Dakota Supreme Court Justice biography page for their Supreme Court District. */
export function parseSdJusticeBioHtml(
  html: string,
  entry: SdJusticeLink,
  readOn: string,
): DirectoryRow | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;
  const $ = load(html);
  $('script, style, nav, header, footer').remove();
  const body = words($('main, #content, body').first().text());
  const match = DISTRICT_RE.exec(body);
  if (match === null) return null;

  const rawOrdinal = (match[1] ?? match[2] ?? '').toLowerCase();
  const ordinal = rawOrdinal.charAt(0).toUpperCase() + rawOrdinal.slice(1);
  if (!['First', 'Second', 'Third', 'Fourth', 'Fifth'].includes(ordinal)) return null;

  const holder = parseJudgeName(entry.name);
  if (holder === null) return null;

  const officeTitle = `South Dakota Supreme Court Justice, ${ordinal} District (retention)`;
  return directoryRow({
    directory: SD_SUPREME_COURT.key,
    unit: { state: 'SD', name: 'South Dakota', kind: null, county: null },
    officeTitle,
    holder,
    role: entry.role,
    selection: 'elected',
    sourceUrl: entry.bioUrl,
    quote: `${officeTitle} | ${entry.role} ${holder.full} | ${match[0]}`,
    readOn,
  });
}

/** Reads the South Dakota Supreme Court Justices index and biography pages through the fetcher. */
export async function readSdSupremeCourt(ctx: RunContext): Promise<DirectoryRead> {
  const directory = SD_SUPREME_COURT.key;
  const indexFile = await fetchBody(ctx, SD_SUPREME_COURT_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'SD',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const links = parseSdSupremeIndexHtml(
    new TextDecoder('utf-8').decode(indexFile.bytes),
    indexFile.finalUrl,
  );
  if (links.length === 0 || links.length > 5) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const link of links) {
    const bioFile = await fetchBody(ctx, link.bioUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'SD',
    });
    if (bioFile.kind !== 'ok') {
      failed.push(link.bioUrl);
      continue;
    }
    documents += 1;
    const row = parseSdJusticeBioHtml(
      new TextDecoder('utf-8').decode(bioFile.bytes),
      link,
      ctx.today,
    );
    if (row === null) {
      unread.push(`${link.role} ${link.name}`);
      continue;
    }
    rows.push(row);
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }
  rows.sort((a, b) => byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''));
  const clean = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused: [],
    failed,
    unreadLines: unread,
  };
}
