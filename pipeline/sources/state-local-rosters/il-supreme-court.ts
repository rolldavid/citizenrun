// Supreme Court of Illinois sitting Justices (Judicial Districts 1 through 5) from the Office of
// the Illinois Courts (`www.illinoiscourts.gov`).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['il-supreme-court-justices'] as const;

export const IL_SUPREME_COURT_URL =
  'https://www.illinoiscourts.gov/courts/supreme-court/meet-the-justices/';

export const IL_SUPREME_COURT: DirectorySource = {
  key: 'il-supreme-court-justices',
  state: 'IL',
  name: 'Illinois Courts Meet the Supreme Court Justices',
  publisher: 'Administrative Office of the Illinois Courts',
  url: IL_SUPREME_COURT_URL,
  hosts: ['www.illinoiscourts.gov'],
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
    'Official roster of the seven Justices of the Illinois Supreme Court across Judicial Districts 1-5 (three from the First District and one each from the Second through Fifth Districts).',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_RE =
  /\bSupreme\s+Court\s+Justice,?\s+(First|Second|Third|Fourth|Fifth)\s+District\b/iu;

/** Parses the Illinois Supreme Court Meet the Justices HTML into `DirectoryRow` records. */
export function parseIlSupremeCourtHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const accordions = $('div.accordion').toArray();
  if (accordions.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of accordions) {
    const block = $(el);
    const titleHeading = words(block.find('h2.accordion-title').first().text());
    const contentName = words(block.find('.accordion-content h2').first().text());
    const districtHeading = words(block.find('.accordion-content h3').first().text());

    const match = DISTRICT_RE.exec(districtHeading);
    if (match === null) continue;
    const rawOrdinal = (match[1] ?? '').toLowerCase();
    const ordinal = rawOrdinal.charAt(0).toUpperCase() + rawOrdinal.slice(1);

    const rawName = contentName || titleHeading.replace(/,\s*Chief Justice$/iu, '');
    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${rawName} | ${districtHeading}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /\bChief Justice\b/iu.test(titleHeading) ? 'Chief Justice' : 'Justice';
    const officeTitle = `Illinois Supreme Court Justice, ${ordinal} District`;

    rows.push(
      directoryRow({
        directory: IL_SUPREME_COURT.key,
        unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
        officeTitle,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${holder.full} (${role})`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the Illinois Supreme Court Meet the Justices page through the fetcher. */
export async function readIlSupremeCourt(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IL_SUPREME_COURT.key;
  const file = await fetchBody(ctx, IL_SUPREME_COURT_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIlSupremeCourtHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length > 7) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
