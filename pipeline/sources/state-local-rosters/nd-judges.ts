// North Dakota sitting judges from the official North Dakota Court System (`www.ndcourts.gov`):
// - North Dakota Supreme Court (`/supreme-court/justices`): 5 sitting justices.
// - North Dakota District Court Judgeships (`/Media/Default/district-courts/DESIGNATION%20OF%20JUDGESHIPS.pdf`
//   linked from `/district-court/district-court-judges`): all 8 judicial districts mapped 1-to-1
//   by `Judgeship No. N`. Vacant seats are skipped.
//
// Reads only district headings, judgeship numbers, and sitting judge names; courthouse addresses,
// phone numbers, and judicial referees are never retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['nd-courts-judges'] as const;

export const ND_SUPREME_URL = 'https://www.ndcourts.gov/supreme-court/justices';
export const ND_DISTRICT_INDEX_URL =
  'https://www.ndcourts.gov/district-court/district-court-judges';
export const ND_JUDGESHIPS_PDF_URL =
  'https://www.ndcourts.gov/Media/Default/district-courts/DESIGNATION%20OF%20JUDGESHIPS.pdf';
export const ND_COURTS_HOST = 'www.ndcourts.gov';

export const ND_JUDGES: DirectorySource = {
  key: 'nd-courts-judges',
  state: 'ND',
  name: 'North Dakota Court System: Supreme Court Justices and District Court Judges',
  publisher: 'North Dakota Court System',
  url: ND_DISTRICT_INDEX_URL,
  hosts: [ND_COURTS_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ndcourts.gov/disclaimer',
    sentence:
      'North Dakota Court System disclaimer places no restriction on automated reading or civic reuse of published judicial rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role'],
  notes:
    'Official North Dakota Court System rosters for the Supreme Court and all 8 Judicial Districts (by Judgeship No.). Skips vacant seats and referees; omits all chambers contact info.',
};

const MAX_HTML_BYTES = 500_000;
const MAX_PDF_BYTES = 2_000_000;
const MIN_EXPECTED_JUDGES = 45;
const IsoDateSchema = z.iso.date();

const ND_DISTRICTS: ReadonlySet<string> = new Set([
  'Northwest Judicial District',
  'North Central Judicial District',
  'Northeast Judicial District',
  'Northeast Central Judicial District',
  'East Central Judicial District',
  'Southeast Judicial District',
  'South Central Judicial District',
  'Southwest Judicial District',
]);

/** Discovers the Designation of Judgeships PDF URL from the ND District Court Judges page. */
export function findNdJudgeshipsPdfUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const label = words($(el).text());
    if (
      !/designation[\s%20_-]+of[\s%20_-]+judgeships/iu.test(href) &&
      !/designation of judgeships/iu.test(label)
    ) {
      continue;
    }
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== ND_COURTS_HOST) {
      continue;
    }
    if (!resolved.pathname.toLowerCase().endsWith('.pdf')) continue;
    return resolved.href;
  }
  return null;
}

/** Parses the North Dakota Supreme Court justices HTML page into `DirectoryRow` records. */
export function parseNdSupremeHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const container = $('main').length > 0 ? $('main') : $('body');
  container.find('h2, h3, h4, h5, strong, p, a').each((_, el) => {
    const text = words($(el).text()).replace(/\s*View bio\s*$/iu, '');
    const match = /^(Chief Justice|Justice)\s+([A-Z][\p{L}.'’ -]{3,70})$/u.exec(text);
    if (match === null) return;
    const role = match[1] ?? 'Justice';
    const rawName = words(match[2] ?? '');
    if (rawName.split(' ').length < 2) return;
    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(text);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(
      directoryRow({
        directory: ND_JUDGES.key,
        unit: { state: 'ND', name: 'North Dakota', kind: null, county: null },
        officeTitle: 'Justice of the North Dakota Supreme Court',
        bodyName: 'North Dakota Supreme Court',
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote: text,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Parses text items from the ND Designation of Judgeships PDF into `DirectoryRow` records. */
export function parseNdJudgeshipsPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentDistrict: string | null = null;

  for (const items of pages) {
    // Group items into horizontal lines (within 3pt y tolerance), top-to-bottom.
    const lines: PdfItem[][] = [];
    for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
      const text = words(item.str);
      if (text === '') continue;
      const line = lines.find((l) => Math.abs((l[0]?.y ?? 0) - item.y) <= 3);
      if (line === undefined) lines.push([item]);
      else line.push(item);
    }

    for (const line of lines) {
      line.sort((a, b) => a.x - b.x);
      const fullLine = words(line.map((it) => it.str).join(' '));
      if (ND_DISTRICTS.has(fullLine)) {
        currentDistrict = fullLine;
        continue;
      }
      if (currentDistrict === null) continue;
      if (/^Judgeship Number\b/iu.test(fullLine)) continue;

      const seatItem = line.find((it) => /^Judgeship No\.\s*[1-9]\d*$/iu.test(words(it.str)));
      if (seatItem === undefined) continue;
      const seatLabel = words(seatItem.str).replace(/^Judgeship No\.\s*/iu, 'Judgeship No. ');
      // Judge Name sits in the rightmost column (x >= 350).
      const nameText = words(
        line
          .filter((it) => it.x >= 350)
          .map((it) => it.str)
          .join(' '),
      );
      if (nameText === '' || /^vacant$/iu.test(nameText)) continue;

      const holder = parseJudicialHolder(nameText);
      if (holder === null) {
        unread.push(`${currentDistrict} | ${seatLabel} | ${nameText}`);
        continue;
      }
      const officeTitle = `District Judge, ${currentDistrict}, ${seatLabel}`;
      const key = `${officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: ND_JUDGES.key,
          unit: { state: 'ND', name: 'North Dakota', kind: null, county: null },
          officeTitle,
          bodyName: currentDistrict,
          seat: seatLabel,
          holder,
          sourceUrl: source.sourceUrl,
          quote: `${currentDistrict} | ${seatLabel} | ${nameText}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''));
  return { rows, unread };
}

/** Fetches and parses the North Dakota Supreme Court and District Court Judge rosters. */
export async function readNdJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ND_JUDGES.key;
  const indexFile = await fetchBody(ctx, ND_DISTRICT_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'ND',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const indexHtml = new TextDecoder('utf-8').decode(indexFile.bytes);
  const pdfUrl = findNdJudgeshipsPdfUrl(indexHtml, indexFile.finalUrl) ?? ND_JUDGESHIPS_PDF_URL;

  const pdfFile = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'ND',
  });
  if (pdfFile.kind !== 'ok') return readFailure(directory, pdfFile);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await pdfItems(pdfFile.bytes);
  } catch {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const districtParsed = parseNdJudgeshipsPdf(pages, {
    sourceUrl: pdfFile.finalUrl,
    readOn: ctx.today,
  });
  if (districtParsed === null) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const allRows: DirectoryRow[] = [...districtParsed.rows];
  const allUnread: string[] = [...districtParsed.unread];
  let documents = 2;
  const failed: string[] = [];

  const supremeFile = await fetchBody(ctx, ND_SUPREME_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'ND',
  });
  if (supremeFile.kind === 'ok') {
    documents += 1;
    const supremeParsed = parseNdSupremeHtml(new TextDecoder('utf-8').decode(supremeFile.bytes), {
      sourceUrl: supremeFile.finalUrl,
      readOn: ctx.today,
    });
    if (supremeParsed !== null) {
      allRows.push(...supremeParsed.rows);
      allUnread.push(...supremeParsed.unread);
    } else {
      failed.push(ND_SUPREME_URL);
    }
  } else {
    failed.push(ND_SUPREME_URL);
  }

  const clean = cleanRows(allRows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, allUnread.length),
    refused: [],
    failed,
    unreadLines: allUnread,
  };
}
