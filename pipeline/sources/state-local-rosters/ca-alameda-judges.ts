// Superior Court of California, County of Alameda sitting elected Superior Court Judges from the
// official Alameda County Superior Court Judicial Directory and Assignments PDF linked from
// `www.alameda.courts.ca.gov/general-information/judicial-directory-and-assignments`.
//
// Reads ONLY the `Judicial Officer` column from the PDF directory; skips appointed Court
// Commissioners (`Comm.`), `UNASSIGNED`, `VACANT`, and `TBD` entries, and never reads or retains
// courtroom phone numbers, emails, or street addresses.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  flipLastFirst,
  isBlockedJudgeText,
  parseJudgeName,
} from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['ca-alameda-judges'] as const;

export const CA_ALAMEDA_INDEX_URL =
  'https://www.alameda.courts.ca.gov/general-information/judicial-directory-and-assignments';
export const CA_ALAMEDA_ORIGIN = 'https://www.alameda.courts.ca.gov';

export const CA_ALAMEDA_JUDGES: DirectorySource = {
  key: 'ca-alameda-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Alameda Judicial Directory',
  publisher: 'Superior Court of California, County of Alameda',
  url: CA_ALAMEDA_INDEX_URL,
  hosts: ['www.alameda.courts.ca.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.courts.ca.gov/11529.htm',
    sentence:
      'California Judicial Branch terms of use contain no restriction on automated reading or noncommercial civic reuse of public court directories.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Discovers the current Alameda County Superior Court Judicial Directory and Assignments PDF from alameda.courts.ca.gov and extracts sitting elected Superior Court Judges. Skips appointed Commissioners (Comm.), unassigned departments, and all phone, email, and address columns.',
};

const MAX_HTML_BYTES = 1_500_000;
const MAX_PDF_BYTES = 20_000_000;
const SAME_LINE_PT = 3.5;
const COMM_RE =
  /\bComm(?:issioner)?\.?(?=\s|$|,)|\bTemp\.?\s*Judge\b|\bPro\s+Tem\b|\bUnassigned\b/iu;
const IsoDateSchema = z.iso.date();

/** Finds the current Judicial Directory PDF link on the Alameda Superior Court assignments page. */
export function findCaAlamedaPdfUrl(html: string): string | null {
  const $ = load(html);
  const links = $('a[href$=".pdf"], a[href*=".pdf?"]').toArray();
  for (const el of links) {
    const href = words($(el).attr('href') ?? '');
    if (!/judicial-directory/iu.test(href)) continue;
    try {
      const resolved = new URL(href, CA_ALAMEDA_ORIGIN);
      if (resolved.hostname.toLowerCase() !== 'www.alameda.courts.ca.gov') continue;
      return resolved.href;
    } catch {
      continue;
    }
  }
  return null;
}

/** Parses the Alameda County Superior Court Judicial Directory PDF pages into `DirectoryRow`s. */
export function parseCaAlamedaPdfPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const officeTitle = 'Alameda County Superior Court Judge';

  for (const page of pages) {
    const items = [...page].filter((it) => words(it.str) !== '');
    if (items.length === 0) continue;

    // Detect whether this PDF page is rotated 90 degrees (Alameda's landscape directory stores
    // table columns along the `y` axis and rows along the `x` axis, with `Judicial Officer` at
    // `y ≈ 406` and `Calendar Type` at `y ≈ 613`).
    const joHeaders = items.filter((it) => /^Judicial\s+Officer$/iu.test(words(it.str)));
    const calHeaders = items.filter((it) => /^Calendar\s+Type$/iu.test(words(it.str)));
    const isRotated =
      joHeaders.length > 0 &&
      calHeaders.length > 0 &&
      Math.abs((joHeaders[0]?.y ?? 0) - (calHeaders[0]?.y ?? 0)) > 50;

    const officerTexts: string[] = [];

    if (isRotated) {
      // Columns lie on `y`, rows lie on `x`. Collect items in the `Judicial Officer` y-band
      // (strictly below the `Calendar Type` data column at `y ≈ 520` and above Contact/Email).
      const joY = joHeaders[0]?.y ?? 406;
      const calY = calHeaders[0]?.y ?? 613;
      const minY = Math.min(joY, calY) - 85;
      const maxY = Math.max(joY, calY) - 120;
      const colItems = items
        .filter((it) => it.y >= minY && it.y <= maxY)
        .sort((a, b) => a.x - b.x || a.y - b.y);
      const rowGroups: PdfItem[][] = [];
      for (const item of colItems) {
        const grp = rowGroups.find((g) => Math.abs((g[0]?.x ?? 0) - item.x) <= SAME_LINE_PT);
        if (grp === undefined) rowGroups.push([item]);
        else grp.push(item);
      }
      for (const grp of rowGroups) {
        grp.sort((a, b) => a.y - b.y);
        officerTexts.push(words(grp.map((it) => it.str).join(' ')));
      }
    } else {
      const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
      const lines: PdfItem[][] = [];
      for (const item of sorted) {
        const line = lines.find((g) => Math.abs((g[0]?.y ?? 0) - item.y) <= SAME_LINE_PT);
        if (line === undefined) lines.push([item]);
        else line.push(item);
      }
      let officerMinX = 240;
      let officerMaxX = 460;
      for (const line of lines) {
        line.sort((a, b) => a.x - b.x);
        const jo = line.find((it) => /Judicial\s+Officer/iu.test(it.str));
        const cal = line.find((it) => /Calendar\s+Type/iu.test(it.str));
        if (jo) {
          officerMinX = jo.x - 10;
          if (cal) officerMaxX = cal.x - 6;
          break;
        }
      }
      for (const line of lines) {
        line.sort((a, b) => a.x - b.x);
        officerTexts.push(
          words(
            line
              .filter((it) => it.x >= officerMinX && it.x < officerMaxX)
              .map((it) => it.str)
              .join(' '),
          ),
        );
      }
    }

    for (const colText of officerTexts) {
      if (colText === '' || /^Judicial\s+Officer$/iu.test(colText)) continue;
      if (COMM_RE.test(colText) || isBlockedJudgeText(colText)) continue;
      // Skip non-person strings (emails, phone numbers, courthouse headers).
      if (colText.includes('@') || /\d{3}/u.test(colText)) continue;

      // Some shared departments list two judges separated by `and` (e.g. `DELLA-PIANA, ELISA and HAWK, JESSICA`).
      const parts = colText.split(/\s+and\s+/iu);
      for (const rawPart of parts) {
        const part = words(rawPart);
        if (part === '' || COMM_RE.test(part) || isBlockedJudgeText(part)) continue;
        // Require a comma (`LAST, FIRST`) so partial single-word fragments like `DICKINSON (PJ` are skipped.
        if (!part.includes(',')) continue;

        const isPresiding = /\(Presiding\s+Judge\)/iu.test(part);
        const cleanPart = words(part.replace(/\([^)]*\)/gu, ' '));
        const flipped = flipLastFirst(cleanPart);
        const holder = parseJudgeName(flipped);
        if (holder === null) {
          unread.push(part);
          continue;
        }

        const key = holder.full.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push(
          directoryRow({
            directory: CA_ALAMEDA_JUDGES.key,
            unit: { state: 'CA', name: 'Alameda County', kind: 'county', county: null },
            officeTitle,
            bodyName: 'Superior Court of California, County of Alameda',
            holder,
            role: isPresiding ? 'Presiding Judge' : null,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${officeTitle}: ${holder.full}`,
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Fetches the Alameda Superior Court directory page, downloads the current PDF, and parses judges. */
export async function readCaAlamedaJudges(
  ctx: RunContext,
  opts?: {
    readonly indexUrl?: string;
    readonly readPdf?: PdfItemsReader;
  },
): Promise<DirectoryRead> {
  const indexUrl = opts?.indexUrl ?? CA_ALAMEDA_INDEX_URL;
  const readPdf = opts?.readPdf ?? pdfItems;

  const indexBody = await fetchBody(ctx, indexUrl, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'CA',
  });
  if (indexBody.kind !== 'ok') {
    return readFailure(CA_ALAMEDA_JUDGES.key, indexBody);
  }

  const pdfUrl = findCaAlamedaPdfUrl(new TextDecoder().decode(indexBody.bytes));
  if (pdfUrl === null) {
    return { kind: 'not_found', directory: CA_ALAMEDA_JUDGES.key, url: indexUrl };
  }

  const fetched = await ctx.fetcher.fetch({
    url: pdfUrl,
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'CA',
    transientStream: true,
  });
  if (fetched.kind === 'not_modified') {
    return { kind: 'fetch_error', directory: CA_ALAMEDA_JUDGES.key, url: pdfUrl };
  }
  if (fetched.kind !== 'ok') {
    const failure: FetchFailure = failureOf(pdfUrl, fetched);
    return readFailure(CA_ALAMEDA_JUDGES.key, failure);
  }
  const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
  if (bytes === null) {
    return { kind: 'fetch_error', directory: CA_ALAMEDA_JUDGES.key, url: pdfUrl };
  }

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await readPdf(bytes);
  } catch {
    return { kind: 'format', directory: CA_ALAMEDA_JUDGES.key, url: pdfUrl };
  }

  const parsed = parseCaAlamedaPdfPages(pages, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: CA_ALAMEDA_JUDGES.key, url: pdfUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_ALAMEDA_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 2, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
