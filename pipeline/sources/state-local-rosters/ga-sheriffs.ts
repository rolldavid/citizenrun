// Cross-check two editions of one publisher. The term directory is a veto,
// never an independent confirmation or an individual's service start date.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type FetchFailure,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

export const GA_SHERIFFS = {
  key: 'ga-gsa-sheriffs',
  url: 'https://georgiasheriffs.org/resources/sheriffs-by-county/',
  book: 'https://georgiasheriffs.org/wp-content/uploads/2026/01/2026-directory.pdf',
};
const heading = 'Sheriffs by County';
// Georgia sheriffs, superior court clerks, and tax commissioners serve four-year terms
// elected in presidential years (2025-2028 term, ending 2028-12-31). The article's
// modification time is a freshness check on the page, not an individual service start date.
export const gaCurrent = (day: string) => day >= '2026-12-20' && day < '2029-01-01';
const stamp = z.iso.datetime({ offset: true });
// Georgia county FIPS order, with the retired numbers left empty.
export const gaCounties =
  'Appling|Atkinson|Bacon|Baker|Baldwin|Banks|Barrow|Bartow|Ben Hill|Berrien|Bibb|Bleckley|Brantley|Brooks|Bryan|Bulloch|Burke|Butts|Calhoun|Camden||Candler|Carroll|Catoosa|Charlton|Chatham|Chattahoochee|Chattooga|Cherokee|Clarke|Clay|Clayton|Clinch|Cobb|Coffee|Colquitt|Columbia|Cook|Coweta|Crawford|Crisp|Dade|Dawson|Decatur|DeKalb|Dodge|Dooly|Dougherty|Douglas|Early|Echols|Effingham|Elbert|Emanuel|Evans|Fannin|Fayette|Floyd|Forsyth|Franklin|Fulton|Gilmer|Glascock|Glynn|Gordon|Grady|Greene|Gwinnett|Habersham|Hall|Hancock|Haralson|Harris|Hart|Heard|Henry|Houston|Irwin|Jackson|Jasper|Jeff Davis|Jefferson|Jenkins|Johnson|Jones|Lamar|Lanier|Laurens|Lee|Liberty|Lincoln|Long|Lowndes|Lumpkin|McDuffie|McIntosh|Macon|Madison|Marion|Meriwether|Miller||Mitchell|Monroe|Montgomery|Morgan|Murray|Muscogee|Newton|Oconee|Oglethorpe|Paulding|Peach|Pickens|Pierce|Pike|Polk|Pulaski|Putnam|Quitman|Rabun|Randolph|Richmond|Rockdale|Schley|Screven|Seminole|Spalding|Stephens|Stewart|Sumter|Talbot|Taliaferro|Tattnall|Taylor|Telfair|Terrell|Thomas|Tift|Toombs|Towns|Treutlen|Troup|Turner|Twiggs|Union|Upson|Walker|Walton|Ware|Warren|Washington|Wayne|Webster|Wheeler|White|Whitfield|Wilcox|Wilkes|Wilkinson|Worth'.split(
    '|',
  );
const codes = new Map(
  gaCounties.map((n, i) => [
    n.toUpperCase(),
    { county: n + ' County', fips: String(13001 + 2 * i) },
  ]),
);
// Counties merged with their city: the elected county officers sit on the city unit. The keys and
// names are the Census unit's, the districts the unit's own boundary.
export const gaMerged: ReadonlyMap<string, { unit: string; name: string; district: string }> =
  new Map([
    ['BIBB', { unit: 'census:102163', name: 'Macon-Bibb County', district: 'tiger:place:1349008' }],
    [
      'CLARKE',
      {
        unit: 'census:161834',
        name: 'Athens-Clarke County unified government',
        district: 'tiger:concity:1303436',
      },
    ],
    ['MUSCOGEE', { unit: 'census:161944', name: 'Columbus city', district: 'tiger:place:1319000' }],
    [
      'RICHMOND',
      {
        unit: 'census:194679',
        name: 'Augusta-Richmond County consolidated government (balance)',
        district: 'tiger:place:1304204',
      },
    ],
  ]);
// Three small consolidated governments are not placed. Hold reported suspensions
// (https://gov.georgia.gov/executive-action/executive-orders/2026), successors
// under review, and the three offices already covered at first collection.
const excluded = new Set([
  'CHATTAHOOCHEE',
  'QUITMAN',
  'WEBSTER',
  'TOWNS',
  'HALL',
  'BURKE',
  'BLECKLEY',
  'MADISON',
  'DOUGHERTY',
  'HOUSTON',
  'SPALDING',
  'SUMTER',
  'WHITFIELD',
]);

export function gaSheriff(parts: readonly string[], day: string) {
  const [title, modified, printed, role] = parts;
  const area = printed?.toUpperCase();
  if (
    parts.length !== 4 ||
    title !== heading ||
    !area ||
    excluded.has(area) ||
    !role?.startsWith('Sheriff ') ||
    !modified ||
    !stamp.safeParse(modified).success ||
    !gaCurrent(day)
  )
    return null;
  const code = codes.get(area);
  const asOf = modified.slice(0, 10);
  if (!code || asOf < '2026-08-26' || asOf > day) return null;
  const name = role.slice(8);
  if (
    /\b(?:acting|appointed|interim|elect|retired|late|chief|vacancy|vacant|deputy|sheriff|county|unknown|former|new|temporary|unfilled|resigned|suspended|office|pending|tbd)\b/iu.test(
      name,
    )
  )
    return null;
  const holder = holderName(name);
  if (!holder?.first || holder.full !== name || !holder.last || !nameKey(holder.first, holder.last))
    return null;
  const merged = gaMerged.get(area);
  const row = directoryRow({
    directory: GA_SHERIFFS.key,
    unit: {
      kind: merged ? 'city' : 'county',
      name: merged?.name ?? code.county,
      state: 'GA',
      county: null,
    },
    sourceUrl: GA_SHERIFFS.url,
    officeTitle: 'Sheriff',
    holder,
    readOn: day,
    asOf,
    quote: parts.join(' … '),
  });
  return rowCarriesContact(row) ? null : { row, holder, fips: code.fips };
}

function yearbook(pages: readonly (readonly PdfItem[])[]) {
  if (
    pages.length !== 100 ||
    !pages[0]?.some((r) => r.str === '2026') ||
    !pages[17]?.some((r) => r.str === 'Sheriffs of Georgia') ||
    !pages[17].some((r) => r.str === '(2025-2028 Term)')
  )
    return null;
  const book = new Map<string, string>();
  for (const page of pages.slice(17, 50)) {
    for (const cell of page) {
      if (cell.x !== 158 || !cell.str.endsWith(' County')) continue;
      const area = cell.str.slice(0, -7).toUpperCase();
      const lines = page.filter((r) => r.x === 158 && r.y === cell.y - 17);
      const line = lines.length === 1 ? lines[0]?.str : null;
      if (!area || !codes.has(area) || book.has(area)) return null;
      if (line?.startsWith('Sheriff ')) book.set(area, line);
    }
  }
  return book.size >= 150 ? book : null;
}

function normalizeGaNameLetters(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z]/giu, '')
    .toLowerCase();
}

/**
 * Compares a live directory `Sheriff <Name>` string against the annual directory book's
 * `Sheriff <Name>` string for the same county. Accepts an exact match or the same normalized
 * surname with the same first letter of the given name (covering middle initials, suffixes,
 * and quoted nicknames), while rejecting different people or nickname-only mismatches.
 */
export function gaSheriffNamesMatch(pageRole: string, bookRole: string | undefined): boolean {
  if (!bookRole) return false;
  if (pageRole === bookRole) return true;
  if (!pageRole.startsWith('Sheriff ') || !bookRole.startsWith('Sheriff ')) return false;
  const stripNick = (s: string) =>
    words(s.replace(/\s*["'“”‘’][^"'“”‘’]+["'“”‘’]\s*/gu, ' ').replace(/\s*\([^)]*\)\s*/gu, ' '));
  const pageHolder = holderName(stripNick(pageRole.slice(8)));
  const bookHolder = holderName(stripNick(bookRole.slice(8)));
  if (!pageHolder?.first || !pageHolder.last || !bookHolder?.first || !bookHolder.last) {
    return false;
  }
  const pageLast = normalizeGaNameLetters(pageHolder.last);
  const bookLast = normalizeGaNameLetters(bookHolder.last);
  const pageFirst = normalizeGaNameLetters(pageHolder.first);
  const bookFirst = normalizeGaNameLetters(bookHolder.first);
  if (pageLast === '' || pageFirst === '' || bookLast === '' || bookFirst === '') return false;
  return pageLast === bookLast && pageFirst[0] === bookFirst[0];
}

export function parseGaSheriffs(
  html: string,
  pages: readonly (readonly PdfItem[])[],
  day: string,
): DirectoryRead {
  const { url, key: directory } = GA_SHERIFFS;
  const invalid = { kind: 'format', url, directory } as const;
  const $ = load(html);
  const article = $('meta[property="article:modified_time"]');
  const modified = article.attr('content') ?? '';
  const entries = $('table tr').toArray();
  if (
    !gaCurrent(day) ||
    article.length !== 1 ||
    words($('h1').text()) !== heading ||
    $('table').length !== 1 ||
    entries.length !== 160 ||
    $('table tr')
      .first()
      .children()
      .toArray()
      .map((n) => words($(n).text()))
      .join('|') !== 'County|Sheriff|Address|Phone Number'
  )
    return invalid;
  const book = yearbook(pages);
  if (!book) return invalid;
  const seen = new Set<string>(),
    facts = [];
  for (const e of entries.slice(1)) {
    const cells = $(e).children('td');
    if (cells.length !== 4) return invalid;
    const printed = words(cells.eq(0).text());
    const area = printed.toUpperCase();
    if (!area || seen.has(area)) return invalid;
    seen.add(area);
    const role = words(cells.eq(1).text());
    if (!codes.has(area) || !gaSheriffNamesMatch(role, book.get(area))) continue;
    const fact = gaSheriff([heading, modified, printed, role], day);
    if (fact) facts.push(fact);
  }
  const names = facts.map((f) => nameKey(f.holder.first, f.holder.last));
  const rows: DirectoryRow[] = facts
    .filter((_, i) => names.indexOf(names[i] ?? null) === names.lastIndexOf(names[i] ?? null))
    .map((f) => f.row);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, 0, 159 - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
async function pull(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<Buffer | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'GA',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return failureOf(url, r);
  if (r.status !== 200 || r.aborted || r.finalUrl !== url) return { kind: 'fetch_error', url };
  return Buffer.concat(chunks);
}
export async function readGaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url, book } = GA_SHERIFFS;
  if (!gaCurrent(ctx.today)) return { kind: 'not_found', directory, url };
  const live = await pull(ctx, url, 1_000_000);
  if (!Buffer.isBuffer(live)) return readFailure(directory, live);
  const file = await pull(ctx, book, 13_000_000);
  if (!Buffer.isBuffer(file)) return readFailure(directory, file);
  try {
    if (file.subarray(0, 5).toString() !== '%PDF-') return { kind: 'format', directory, url: book };
    return parseGaSheriffs(live.toString('utf8'), await pdfItems(file), ctx.today);
  } catch {
    return { kind: 'format', directory, url: book };
  }
}
