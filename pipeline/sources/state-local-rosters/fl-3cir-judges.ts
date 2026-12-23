// Florida Third Judicial Circuit sitting elected Circuit Judges from the official Third Judicial
// Circuit website (`https://thirdcircuitfl.org/judges-page/`).
//
// Under Fla. Const. art. V, §§ 10-11, Third Judicial Circuit Judges (serving Columbia, Dixie,
// Hamilton, Lafayette, Madison, Suwannee, and Taylor Counties) are elected in nonpartisan
// elections to six-year terms. Reads only the `Circuit Judges` section headings before `County
// Judges`; no contact information is parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-3cir-judges'] as const;

export const FL_3CIR_JUDGES_URL = 'https://thirdcircuitfl.org/judges-page/';

export const FL_3CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Third Judicial Circuit Judges Directory',
  publisher: 'Third Judicial Circuit of Florida',
  url: FL_3CIR_JUDGES_URL,
  hosts: ['thirdcircuitfl.org'],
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
    'Official Third Judicial Circuit of Florida directory of sitting elected Circuit Judges. Reads only headings within the Circuit Judges section; no personal contact fields are parsed.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();
const OFFICE_TITLE = 'Circuit Judge, Judicial Circuit 3';

/** Parses the Third Judicial Circuit judges page into `DirectoryRow` entries. */
export function parseFl3CirJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let inCircuit = false;

  $('h2, h3, h4').each((_, el) => {
    const text = words($(el).text());
    if (text === '') return;

    if (/^Circuit\s+Judges$/iu.test(text)) {
      inCircuit = true;
      return;
    }
    if (/^(?:County|Senior)\s+Judges$/iu.test(text) || /^Disclaimer$/iu.test(text)) {
      inCircuit = false;
      return;
    }
    if (!inCircuit) return;

    const cleaned = words(text.replace(/[“”"][^“”"]+[“”"]/gu, ' '));
    const holder = parseJudgeName(cleaned);
    if (holder === null) {
      unread.push(text);
      return;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const role = /\bChief\s+Judge\b/iu.test(text) ? 'Chief Judge' : 'Circuit Judge';
    rows.push(
      directoryRow({
        directory: FL_3CIR_JUDGES.key,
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

/** Reads the Florida Third Judicial Circuit judges directory through the fetcher. */
export async function readFl3CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_3CIR_JUDGES.key;
  const file = await fetchBody(ctx, FL_3CIR_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFl3CirJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 4 || parsed.rows.length > 15) {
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
