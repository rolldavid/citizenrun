// Sonoma County Superior Court sitting judges from the Superior Court of California, County of
// Sonoma Judicial Assignments directory
// (`sonoma.courts.ca.gov/general-information/judicial-assignments`).
//
// Reads only `.usa-card__heading` and the first role line inside `.usa-card__body`, retaining
// strictly sitting Judges while excluding Superior Court Commissioners, telephone numbers, and
// courthouse names.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-sonoma-judges'] as const;

export const CA_SONOMA_JUDGES_URL =
  'https://sonoma.courts.ca.gov/general-information/judicial-assignments';
export const CA_SONOMA_MAX_JUDGES = 20;

export const CA_SONOMA_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Superior Court of California, County of Sonoma Judicial Assignments',
  publisher: 'Superior Court of California, County of Sonoma',
  url: CA_SONOMA_JUDGES_URL,
  hosts: ['sonoma.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Sonoma County Superior Court Judicial Assignments cards. Retains strictly sitting Judges while excluding Superior Court Commissioners, phone numbers, and building names.',
};

const MAX_BYTES = 1_500_000;
const OFFICE_TITLE = 'Sonoma County Superior Court Judge';
const IsoDateSchema = z.iso.date();

/**
 * Parses the Sonoma County Superior Court Judicial Assignments HTML into sitting Judge
 * `DirectoryRow` entries.
 */
export function parseCaSonomaJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.usa-card').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of cards) {
    const card = $(el);
    const rawHeading = words(card.find('.usa-card__heading').first().text());
    const bodyHtml = card.find('.usa-card__body p').first().html() ?? '';
    const firstLine = words(load(bodyHtml.split(/<br\s*\/?>/iu)[0] ?? '').text());
    if (rawHeading === '' || firstLine === '') continue;

    if (isBlockedJudgeText(rawHeading) || isBlockedJudgeText(firstLine)) continue;
    if (!/\bjudge\b/iu.test(firstLine)) continue;

    // Strip any trailing division suffix after a dash (e.g. "Hon. Jane Doe – Civil")
    const nameOnly = words(rawHeading.split(/\s+[–—-]\s+/u)[0] ?? rawHeading);
    const holder = parseJudgeName(nameOnly);
    if (holder === null) {
      unread.push(`${rawHeading} | ${firstLine}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: CA_SONOMA_JUDGES.key,
        unit: { state: 'CA', name: 'Sonoma County', kind: 'county', county: null },
        officeTitle: OFFICE_TITLE,
        holder,
        role: firstLine,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${OFFICE_TITLE} | ${nameOnly} (${firstLine})`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > CA_SONOMA_MAX_JUDGES) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads Sonoma County Superior Court sitting judges through the fetcher. */
export async function readCaSonomaJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SONOMA_JUDGES.key;
  const file = await fetchBody(ctx, CA_SONOMA_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaSonomaJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 12) {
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
