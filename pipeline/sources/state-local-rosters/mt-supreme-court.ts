// Chief Justice of the Montana Supreme Court from the Montana Judicial Branch Supreme Court
// Biographies page (`courts.mt.gov`). Associate Justice seat numbers (Justice No. 1-6) are not
// stated on the biographies page, so only the unambiguous Chief Justice seat is emitted.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mt-supreme-court-chief'] as const;

export const MT_SUPREME_COURT_URL = 'https://courts.mt.gov/Courts/Supreme/About/bios/';

export const MT_SUPREME_COURT: DirectorySource = {
  key: 'mt-supreme-court-chief',
  state: 'MT',
  name: 'Montana Supreme Court Justice Biographies (Chief Justice)',
  publisher: 'Montana Judicial Branch',
  url: MT_SUPREME_COURT_URL,
  hosts: ['courts.mt.gov'],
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
    'Official Montana Supreme Court Justice Biographies page. Extracts the sitting Chief Justice of the Montana Supreme Court; associate justices are omitted because the page does not state their numbered seats (Justice No. 1-6).',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const CHIEF_RE = /\bChief\s+Justice\s+([A-Z][\p{L}'’.-]+(?:\s+[A-Z][\p{L}'’.-]+){1,4})\b/u;

/** Parses the Montana Supreme Court Biographies HTML for the sitting Chief Justice. */
export function parseMtSupremeCourtHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  $('script, style, nav, header, footer').remove();
  const paragraphs = $('p, h2, h3, h4, div')
    .toArray()
    .map((el) => words($(el).text()))
    .filter((t) => t.startsWith('Chief Justice '));

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  for (const text of paragraphs) {
    const match = CHIEF_RE.exec(text);
    if (match === null) continue;
    const candidate = words(match[1] ?? '').replace(
      /\s+(?:is|was|has|graduated|earned)\b.*$/iu,
      '',
    );
    const holder = parseJudgeName(candidate);
    if (holder === null) continue;
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const officeTitle = 'Chief Justice of the Montana Supreme Court';
    rows.push(
      directoryRow({
        directory: MT_SUPREME_COURT.key,
        unit: { state: 'MT', name: 'Montana', kind: null, county: null },
        officeTitle,
        holder,
        role: 'Chief Justice',
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | Chief Justice ${holder.full}`,
        readOn: source.readOn,
      }),
    );
    break;
  }

  if (rows.length !== 1) return null;
  return { rows, unread: [] };
}

/** Reads the Montana Supreme Court Biographies page through the fetcher. */
export async function readMtSupremeCourt(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MT_SUPREME_COURT.key;
  const file = await fetchBody(ctx, MT_SUPREME_COURT_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MT',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMtSupremeCourtHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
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
