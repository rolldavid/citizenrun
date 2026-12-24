// The searchable OCA register is updated between published editions.
// https://card.txcourts.gov/directorysearch.aspx
// Two views of the same agency, no inference of a term or a start date.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { txCourtFile, txCourtName, txDistrictCourtPeriod } from './tx-courts.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

export const TX_DISTRICT = 'tx-oca-district-judges';
export const txDistrictUrl = 'https://card.txcourts.gov/ajrdata.aspx';
const april = 'https://www.txcourts.gov/media/1462770/district-judges-by-judicial-district.pdf';
const digest = '293a494a6a723a3432dd19bede3d587ff1d7802008665198629ac06014eb5e5a';

// The county pages and OCA use different given names here. Leave these
// seats open until independently verified. Checked 2026-12-20.
// https://www.tarrantcountytx.gov/en/civil-courts/district-courts.html
// https://www.collincountytx.gov/courts/district-courts/
const review = new Set(['48', '67', '96', '236', '366', '401', '471']);
export function txDistrictId(seat: string) {
  const m = /^([1-9]\d{0,2})(st|nd|rd|th) District Court$/u.exec(seat);
  const id = m?.[1];
  if (!id || review.has(id)) return null;
  const suffix = /1[123]$/u.test(id)
    ? 'th'
    : id.endsWith('1')
      ? 'st'
      : id.endsWith('2')
        ? 'nd'
        : id.endsWith('3')
          ? 'rd'
          : 'th';
  return suffix === m[2] ? id : null;
}
export function txDistrictQuote(seat: string, county: string, name: string) {
  return ['District', seat, county, name, 'Judge'].join(' … ');
}
type Judge = { name: string; counties: string[] };
export function txPrintedJudges(pages: readonly (readonly PdfItem[])[]) {
  const index = new Map<string, Judge | null>();
  for (const page of pages)
    for (const x of [22, 324]) {
      // Even alphanumeric district labels terminate the preceding county list.
      const labels = page.filter((i) => i.x === x).sort((a, b) => b.y - a.y);
      for (const [n, i] of labels.entries()) {
        if (!/^[1-9]\d{0,2}$/u.test(i.str)) continue;
        const bottom = labels[n + 1]?.y ?? 0;
        const counties = page
          .filter((t) => t.x === x + 33 && t.y <= i.y + 1 && t.y > bottom + 1)
          .map((t) => t.str);
        const names = page.filter((t) => t.x === x + 95 && Math.abs(t.y - i.y) <= 1);
        const name = names[0]?.str;
        index.set(
          i.str,
          !index.has(i.str) && names.length === 1 && name && txCourtName(name)
            ? { name, counties }
            : null,
        );
      }
    }
  return index;
}
const norm = (s: string) =>
  words(s)
    .replaceAll('’', "'")
    .replace(/,?\s+(jr|sr|ii|iii|iv|v)\.?$/iu, ' $1')
    .toLowerCase();
export function txJudgeTable(html: string) {
  const $ = load(html),
    tables = $('[id="tblSearchResults"]');
  if (tables.length !== 1) return null;
  const rows: string[][] = [];
  for (const [i, tr] of tables.find('tr').toArray().entries()) {
    const cells = $(tr).children('td');
    if (cells.length !== 8) return null;
    const fields = cells
      .slice(0, 5)
      .toArray()
      .map((cell) => words($(cell).text()));
    if (i === 0) {
      if (fields.join('|') !== 'Court Type|Court|County|Name|Title') return null;
      continue;
    }
    rows.push(fields);
  }
  return rows;
}
export function txCurrentJudges(
  html: string,
  book: ReadonlyMap<string, Judge | null>,
  today: string,
) {
  const source = txJudgeTable(html);
  if (!source) return null;
  const rows = new Map<string, DirectoryRow | null>();
  for (const fields of source) {
    const [type, seat, county, value, title] = fields;
    if (type !== 'District' || title !== 'Judge' || !seat) continue;
    const id = txDistrictId(seat);
    if (!id) continue;
    const found = book.get(id);
    const conflict = rows.has(id);
    rows.set(id, null);
    if (
      conflict ||
      !found ||
      !county ||
      !found.counties.includes(county) ||
      !value ||
      norm(value) !== norm(found.name)
    )
      continue;
    const holder = txCourtName(value);
    if (holder)
      rows.set(
        id,
        directoryRow({
          directory: TX_DISTRICT,
          unit: { state: 'TX', kind: 'county', name: county, county: null },
          officeTitle: title,
          seat,
          holder,
          sourceUrl: txDistrictUrl,
          readOn: today,
          quote: txDistrictQuote(seat, county, value),
        }),
      );
  }
  return rows;
}
export async function readTexasDistrictJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_DISTRICT,
    url = txDistrictUrl;
  if (!txDistrictCourtPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const pdf = await txCourtFile(ctx, april, directory, digest);
  if (pdf.kind !== 'body') return pdf;
  const book = txPrintedJudges(await pdfItems(pdf.bytes));
  if (book.size !== 495) return { kind: 'format', directory, url: april };
  const live = await txCourtFile(ctx, url, directory);
  if (live.kind !== 'body') return live;
  const records = txCurrentJudges(live.bytes.toString('utf8'), book, ctx.today);
  // The reviewed register has 504 or 505 numbered courts, including the held seats.
  const totalDistricts = records ? records.size + review.size : 0;
  if (!records || (totalDistricts !== 504 && totalDistricts !== 505))
    return { kind: 'format', directory, url };
  const { rows, droppedContact } = cleanRows([...records.values()].filter((r) => r !== null));
  if (!rows.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, droppedContact, totalDistricts - rows.length),
    unreadLines: [],
    failed: [],
    refused: [],
  };
}
