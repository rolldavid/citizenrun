// Florida Seventh Judicial Circuit (Flagler, Putnam, St. Johns, and Volusia Counties) sitting
// elected Circuit Judges from the official Seventh Judicial Circuit Judges Overview page
// (`https://www.circuit7.org/judges-overview/`).
//
// Under Fla. Const. art. V, §§ 10-11, Seventh Judicial Circuit Judges are elected in nonpartisan
// elections to six-year terms. Reads only the `<h2>` judge headings inside the `Circuit Judges`
// section before `County Court Judges`; judicial assistant names and phone numbers are never parsed.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-7cir-judges'] as const;

export const FL_7CIR_JUDGES_URL = 'https://www.circuit7.org/judges-overview/';

export const FL_7CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Seventh Judicial Circuit Judges Directory',
  publisher: 'Seventh Judicial Circuit Court of Florida',
  url: FL_7CIR_JUDGES_URL,
  hosts: ['www.circuit7.org'],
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
    'Official Seventh Judicial Circuit Court of Florida directory of sitting elected Circuit Judges serving Flagler, Putnam, St. Johns, and Volusia Counties. Reads only judge name headings under Circuit Judges; judicial assistant names and contact details are never parsed.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();
const OFFICE_TITLE = 'Circuit Judge, Judicial Circuit 7';

/** Parses the Seventh Judicial Circuit Judges Overview HTML page into `DirectoryRow` entries. */
export function parseFl7CirJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let inCircuit = false;
  let pendingChief = false;

  $('h2').each((_, el) => {
    const text = words($(el).text());
    if (text === '') return;

    if (/^Circuit\s+Judges$/iu.test(text)) {
      inCircuit = true;
      pendingChief = false;
      return;
    }
    if (/^County\s+Court\s+Judges$/iu.test(text)) {
      inCircuit = false;
      pendingChief = false;
      return;
    }
    if (!inCircuit) return;

    if (/^Chief$/iu.test(text)) {
      pendingChief = true;
      return;
    }
    if (!/^(?:Chief\s+)?Judge\s+/iu.test(text)) return;

    const holder = parseJudgeName(text);
    if (holder === null) {
      pendingChief = false;
      unread.push(text);
      return;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) {
      pendingChief = false;
      return;
    }
    seen.add(key);

    const role = pendingChief || /^Chief\s+Judge\b/iu.test(text) ? 'Chief Judge' : 'Circuit Judge';
    pendingChief = false;

    rows.push(
      directoryRow({
        directory: FL_7CIR_JUDGES.key,
        unit: { state: 'FL', name: 'Florida', kind: null, county: null },
        officeTitle: OFFICE_TITLE,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${OFFICE_TITLE} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads the Florida Seventh Judicial Circuit judges directory through the fetcher. */
export async function readFl7CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_7CIR_JUDGES.key;
  const file = await fetchBody(ctx, FL_7CIR_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFl7CirJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 20 || parsed.rows.length > 40) {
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
