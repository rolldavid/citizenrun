// Supreme Court of Ohio sitting Chief Justice and six Justices from the Court's official Justices
// Overview page (`www.supremecourt.ohio.gov`). Complements `oh-courts.ts`, which covers Ohio's
// District Courts of Appeals, Common Pleas, Municipal, and County Courts.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['oh-supreme-court-justices'] as const;

export const OH_SUPREME_COURT_URL =
  'https://www.supremecourt.ohio.gov/courts/judicial-system/supreme-court-of-ohio/justices-overview/';

export const OH_SUPREME_COURT: DirectorySource = {
  key: 'oh-supreme-court-justices',
  state: 'OH',
  name: 'Supreme Court of Ohio Justices Overview',
  publisher: 'Supreme Court of Ohio',
  url: OH_SUPREME_COURT_URL,
  hosts: ['www.supremecourt.ohio.gov'],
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
    'Official roster of the Chief Justice and six Justices of the Supreme Court of Ohio. Reads only justice bio links prefixed with Chief Justice or Justice.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const JUSTICE_LINK_RE = /^(Chief Justice|Justice)\s+(.+)$/u;
const BIO_HREF_RE = /\/justices-overview\/[a-z0-9-]+\/?$/iu;

/** Parses the Supreme Court of Ohio Justices Overview HTML into `DirectoryRow` records. */
export function parseOhSupremeCourtHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('a').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    if (!BIO_HREF_RE.test(href)) return;
    const text = words($(el).text());
    const match = JUSTICE_LINK_RE.exec(text);
    if (match === null) return;

    const role = match[1] ?? '';
    const rawName = words(match[2] ?? '');
    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(text);
      return;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const officeTitle =
      role === 'Chief Justice'
        ? 'Chief Justice of the Supreme Court of Ohio'
        : 'Justice of the Supreme Court of Ohio';

    rows.push(
      directoryRow({
        directory: OH_SUPREME_COURT.key,
        unit: { state: 'OH', name: 'Ohio', kind: null, county: null },
        officeTitle,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${text}`,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the Supreme Court of Ohio Justices Overview page through the fetcher. */
export async function readOhSupremeCourt(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OH_SUPREME_COURT.key;
  const file = await fetchBody(ctx, OH_SUPREME_COURT_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseOhSupremeCourtHtml(html, {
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
