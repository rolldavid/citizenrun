// Florida Thirteenth Judicial Circuit (Hillsborough County) sitting elected Circuit Judges and
// County Court Judges from the official Thirteenth Judicial Circuit Judges Directory
// (`https://www.fljud13.org/Directory/Judges`) and its dynamically linked Printable Alphabetical
// Directory PDF (`directory-alpha*.pdf`).
//
// Under Fla. Const. art. V, §§ 10-11, Circuit Judges and County Court Judges in Hillsborough
// County are elected in nonpartisan elections to six-year terms. Reads only the `JUDGE NAME` and
// `DIVISION` columns from the official PDF; office/room numbers, telephone numbers, and judicial
// assistant names are discarded at parse.
import { load } from 'cheerio';
import { getDocumentProxy, extractText } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, flipLastFirst, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-13cir-judges'] as const;

export const FL_13CIR_JUDGES_INDEX_URL = 'https://www.fljud13.org/Directory/Judges';

export const FL_13CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Thirteenth Judicial Circuit Judges Directory (Hillsborough County)',
  publisher: 'Thirteenth Judicial Circuit of Florida',
  url: FL_13CIR_JUDGES_INDEX_URL,
  hosts: ['www.fljud13.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Thirteenth Judicial Circuit of Florida (Hillsborough County) printable alphabetical judicial directory PDF discovered from /Directory/Judges. Retains only sitting Circuit Judges and Hillsborough County Court Judges; judicial assistant names, office numbers, and telephone numbers are discarded at parse.',
};

const MAX_HTML_BYTES = 1_000_000;
const MAX_PDF_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

const JUDGE_ROW_RE =
  /^([A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þ'\-\s]+,\s*[A-Za-zÀ-ÖØ-öø-ÿ.\-'\s]+?)\s+\d{2,4}[A-Z]?\s+.*?\b\d{3}-\d{4}\b\s+(.+)$/u;

/** Finds the current Printable Alphabetical Directory PDF link on the 13th Circuit Judges page. */
export function findFl13AlphaPdfUrl(
  html: string,
  baseUrl: string = FL_13CIR_JUDGES_INDEX_URL,
): string | null {
  const $ = load(html);
  const candidates: string[] = [];
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    const label = words($(el).text()).toLowerCase();
    if (
      /\.pdf(?:\?|$)/iu.test(href) &&
      (/directory-alpha/iu.test(href) || label.includes('alphabetical'))
    ) {
      candidates.push(href);
    }
  });
  const first = candidates[0];
  if (!first) return null;
  try {
    const resolved = new URL(first, baseUrl);
    if (resolved.origin !== new URL(FL_13CIR_JUDGES_INDEX_URL).origin) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

/** Parses extracted page texts of the 13th Circuit Printable Alphabetical Directory PDF. */
export function parseFl13AlphaPages(
  pages: readonly string[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  // First merge wrapped `LAST,\nFirst` lines before matching the judge table rows.
  const mergedLines: string[] = [];
  for (const page of pages) {
    const lines = page
      .split(/\r?\n/u)
      .map((l) => words(l))
      .filter(Boolean);
    for (let i = 0; i < lines.length; i += 1) {
      const cur = lines[i] ?? '';
      const next = lines[i + 1] ?? '';
      if (/^[A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þ'\-\s]+,$/u.test(cur) && next !== '') {
        mergedLines.push(words(`${cur} ${next}`));
        i += 1;
      } else {
        mergedLines.push(cur);
      }
    }
  }

  let chiefJudgeName: string | null = null;
  for (const line of mergedLines) {
    const chiefMatch = /^([A-Za-z.\-'\s]+?),\s*Chief\s+Judge$/iu.exec(line);
    if (chiefMatch?.[1]) {
      const h = parseJudgeName(chiefMatch[1]);
      if (h !== null) chiefJudgeName = h.full.toLowerCase();
    }

    const match = JUDGE_ROW_RE.exec(line);
    if (match === null || !match[1] || !match[2]) continue;

    const rawName = words(match[1]);
    const tail = words(match[2]);
    if (/\b(?:SENIOR|MAGISTRATE|HEARING\s+OFFICER|VACANT)\b/iu.test(tail)) continue;

    const holder = parseJudgeName(flipLastFirst(rawName));
    if (holder === null) {
      unread.push(`${rawName} | ${tail}`);
      continue;
    }

    const isCounty = /\bCOUNTY\b/iu.test(tail) && !/\bCIRCUIT\b/iu.test(tail);
    const officeTitle = isCounty
      ? 'County Court Judge, Hillsborough County'
      : 'Circuit Judge, Judicial Circuit 13';
    const unit = isCounty
      ? { state: 'FL', name: 'Hillsborough County', kind: 'county' as const, county: null }
      : { state: 'FL', name: 'Florida', kind: null, county: null };

    const dedupeKey = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const role =
      chiefJudgeName !== null && holder.full.toLowerCase() === chiefJudgeName
        ? 'Chief Judge'
        : isCounty
          ? 'County Court Judge'
          : 'Circuit Judge';

    rows.push(
      directoryRow({
        directory: FL_13CIR_JUDGES.key,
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

/** Reads the Thirteenth Judicial Circuit judges index and linked alphabetical PDF through the fetcher. */
export async function readFl13CirJudges(
  ctx: RunContext,
  extractPages?: (bytes: Uint8Array) => Promise<readonly string[]>,
): Promise<DirectoryRead> {
  const directory = FL_13CIR_JUDGES.key;
  const indexFile = await fetchBody(ctx, FL_13CIR_JUDGES_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'FL',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const indexHtml = new TextDecoder('utf-8').decode(indexFile.bytes);
  const pdfUrl = findFl13AlphaPdfUrl(indexHtml, indexFile.finalUrl);
  if (pdfUrl === null) return { kind: 'format', directory, url: indexFile.finalUrl };

  const pdfFile = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'FL',
  });
  if (pdfFile.kind !== 'ok') return readFailure(directory, pdfFile);

  let pages: readonly string[];
  try {
    if (extractPages) {
      pages = await extractPages(pdfFile.bytes);
    } else {
      const doc = await getDocumentProxy(new Uint8Array(pdfFile.bytes));
      const extracted = await extractText(doc, { mergePages: false });
      pages = extracted.text;
    }
  } catch {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const parsed = parseFl13AlphaPages(pages, {
    sourceUrl: pdfFile.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 40 || parsed.rows.length > 90) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
