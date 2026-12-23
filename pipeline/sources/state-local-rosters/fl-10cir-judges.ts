// Florida Tenth Judicial Circuit (Polk, Highlands, and Hardee Counties) sitting elected Circuit
// Judges from the official Tenth Judicial Circuit Judges Gallery
// (`https://www.jud10.flcourts.org/gallery/judges`).
//
// Under Fla. Const. art. V, §§ 10-11, Tenth Judicial Circuit Judges are elected in nonpartisan
// elections to six-year terms. Reads only the `h2` judge name and `.judge_type` label in each
// `li.views-row` card; judicial assistant names, email addresses, phone numbers, and fax numbers
// are discarded at parse.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-10cir-judges'] as const;

export const FL_10CIR_JUDGES_URL = 'https://www.jud10.flcourts.org/gallery/judges';

export const FL_10CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Tenth Judicial Circuit Judges Directory',
  publisher: 'Tenth Judicial Circuit of Florida',
  url: FL_10CIR_JUDGES_URL,
  hosts: ['www.jud10.flcourts.org'],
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
    'Official Tenth Judicial Circuit of Florida directory of sitting elected Circuit Judges serving Polk, Highlands, and Hardee Counties. Reads only judge names and court types; judicial assistant emails, phones, and fax numbers are never parsed.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();
const OFFICE_TITLE = 'Circuit Judge, Judicial Circuit 10';

/** Parses the Tenth Judicial Circuit Judges Gallery HTML into `DirectoryRow` entries. */
export function parseFl10CirJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('li.views-row').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const rawName = words($(card).find('h2').first().text());
    const judgeType = words($(card).find('.judge_type').first().text());
    if (rawName === '' || !/^Circuit$/iu.test(judgeType)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${rawName} | ${judgeType}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: FL_10CIR_JUDGES.key,
        unit: { state: 'FL', name: 'Florida', kind: null, county: null },
        officeTitle: OFFICE_TITLE,
        holder,
        role: 'Circuit Judge',
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${OFFICE_TITLE} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads the Florida Tenth Judicial Circuit judges gallery through the fetcher. */
export async function readFl10CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_10CIR_JUDGES.key;
  const file = await fetchBody(ctx, FL_10CIR_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFl10CirJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 20 || parsed.rows.length > 45) {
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
