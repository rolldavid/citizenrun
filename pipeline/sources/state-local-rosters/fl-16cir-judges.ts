// Florida Sixteenth Judicial Circuit (Monroe County) sitting elected Circuit Judges and County
// Court Judges from the official Sixteenth Judicial Circuit website
// (`https://keyscourts.net/judges-of-the-16th-circuit/`).
//
// Under Fla. Const. art. V, §§ 10-11, Monroe County's four Circuit Judges and four County Court
// Judges are elected in nonpartisan elections to six-year terms. Reads only the WordPress
// category classes (`judge-category-circuit`, `judge-category-county`, `judge-category-chief`)
// and judge name headings inside each `[data-elementor-type="loop-item"]` card; judicial
// assistant names, emails, phones, and fax numbers are never parsed.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-16cir-judges'] as const;

export const FL_16CIR_JUDGES_URL = 'https://keyscourts.net/judges-of-the-16th-circuit/';

export const FL_16CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Sixteenth Judicial Circuit Judges Directory (Monroe County)',
  publisher: 'Sixteenth Judicial Circuit of Florida',
  url: FL_16CIR_JUDGES_URL,
  hosts: ['keyscourts.net'],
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
    'Official Sixteenth Judicial Circuit of Florida (Monroe County) directory of sitting elected Circuit Judges and County Court Judges. Excludes Senior Judges and General Magistrates; judicial assistant names, emails, and phones are dropped at parse.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

/** Parses the Sixteenth Judicial Circuit judges HTML page into `DirectoryRow` entries. */
export function parseFl16CirJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('[data-elementor-type="loop-item"]').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const classAttr = $(card).attr('class') ?? '';
    if (/\bjudge-category-(?:senior|magistrate)\b/iu.test(classAttr)) continue;

    const isCircuit = /\bjudge-category-circuit\b/iu.test(classAttr);
    const isCounty = /\bjudge-category-county\b/iu.test(classAttr);
    if (!isCircuit && !isCounty) continue;

    const isChief = /\bjudge-category-chief\b/iu.test(classAttr);

    // Find the heading/text element starting with "Judge ".
    let rawName = '';
    $(card)
      .find('h1, h2, h3, h4, p')
      .each((_, el) => {
        if (rawName !== '') return;
        const text = words($(el).text());
        if (/^(?:Chief\s+)?Judge\s+[A-Z]/u.test(text)) {
          rawName = text;
        }
      });

    if (rawName === '') {
      unread.push(classAttr);
      continue;
    }

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(rawName);
      continue;
    }

    const officeTitle = isCircuit
      ? 'Circuit Judge, Judicial Circuit 16'
      : 'County Court Judge, Monroe County';
    const unit = isCircuit
      ? { state: 'FL', name: 'Florida', kind: null, county: null }
      : { state: 'FL', name: 'Monroe County', kind: 'county' as const, county: null };

    const key = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const role = isChief ? 'Chief Judge' : isCircuit ? 'Circuit Judge' : 'County Court Judge';

    rows.push(
      directoryRow({
        directory: FL_16CIR_JUDGES.key,
        unit,
        officeTitle,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${holder.full}`,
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

/** Reads the Florida Sixteenth Judicial Circuit judges directory through the fetcher. */
export async function readFl16CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_16CIR_JUDGES.key;
  const file = await fetchBody(ctx, FL_16CIR_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFl16CirJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 6 || parsed.rows.length > 14) {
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
