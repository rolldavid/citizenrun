// Michigan County Clerk certified 2026 Precinct Delegate rosters (MCL 168.623a,
// August 4, 2026 Primary Election) for Washtenaw, Clinton, and Grand Traverse counties.
// Reads only jurisdiction, ward/precinct, and delegate name; street addresses, cities,
// ZIP codes, and at-large ex-officio candidate lists are dropped at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'mi-washtenaw-democratic-delegates',
  'mi-washtenaw-republican-delegates',
  'mi-clinton-democratic-delegates',
  'mi-grand-traverse-democratic-delegates',
] as const;

const WASHTENAW_PAGE = 'https://www.washtenaw.org/election-results';
const CLINTON_PAGE = 'https://www.clinton-county.org/1165/Precinct-Delegates';
const GRAND_TRAVERSE_PAGE = 'https://www.gtcountymi.gov/256/Elections';
const MAX_HTML_BYTES = 4_000_000;
const MAX_DOC_BYTES = 2_000_000;
const SEP = ' … ';

export const MI_WASHTENAW_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: 'mi-washtenaw-democratic-delegates',
  state: 'MI',
  name: 'Washtenaw County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Washtenaw County Clerk / Register of Deeds',
  url: WASHTENAW_PAGE,
  hosts: ['www.washtenaw.org', 'content.civicplus.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.washtenaw.org/4390',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection', 'bodyPage'],
  notes:
    'Official certified list of Democratic Precinct Delegates elected at the August 4, 2026 Primary Election. Reads only delegate name, jurisdiction, ward, and precinct; drops mailing address, city, state, and ZIP at parse time.',
};

export const MI_WASHTENAW_REPUBLICAN_DELEGATES: DirectorySource = {
  key: 'mi-washtenaw-republican-delegates',
  state: 'MI',
  name: 'Washtenaw County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Washtenaw County Clerk / Register of Deeds',
  url: WASHTENAW_PAGE,
  hosts: ['www.washtenaw.org', 'content.civicplus.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.washtenaw.org/4390',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection', 'bodyPage'],
  notes:
    'Official certified list of Republican Precinct Delegates elected at the August 4, 2026 Primary Election. Reads only delegate name, jurisdiction, ward, and precinct; drops mailing address, city, state, and ZIP at parse time.',
};

export const MI_CLINTON_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: 'mi-clinton-democratic-delegates',
  state: 'MI',
  name: 'Clinton County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Clinton County Clerk',
  url: CLINTON_PAGE,
  hosts: ['www.clinton-county.org'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.clinton-county.org/site/copyright',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection', 'bodyPage'],
  notes:
    'Official Clinton County Clerk XLSX workbook of Democratic Precinct Delegates elected at the August 4, 2026 Primary Election. Reads only the Elected Delegates sheet (jurisdiction, precinct, name); omits At-Large ex-officio candidate rows and drops address, city, state, and ZIP columns.',
};

export const MI_GRAND_TRAVERSE_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: 'mi-grand-traverse-democratic-delegates',
  state: 'MI',
  name: 'Grand Traverse County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Grand Traverse County Clerk',
  url: GRAND_TRAVERSE_PAGE,
  hosts: ['www.gtcountymi.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.gtcountymi.gov/site/copyright',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection', 'bodyPage'],
  notes:
    'Official Grand Traverse County Clerk Certificate of Democratic Delegates Elected at the August 4, 2026 Primary Election. Reads only precinct header and delegate name; drops mailing addresses (x >= 230) at parse time.',
};

const NON_INCUMBENT =
  /\b(?:no candidates?|vacan\w*|unfilled|none|open|pending|deceased|resigned|write[- ]?in|candidate|name of delegate)\b/iu;

function miDelegatePeriod(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-08-05' && day < '2028-09-01';
}

function cleanDelegateName(raw: string): HolderName | null {
  const s = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!s || NON_INCUMBENT.test(s) || /\d|@/u.test(s)) return null;
  const normalized = s.replace(/\s+(Jr\.?|Sr\.?)$/u, ', $1');
  const holder = holderName(normalized);
  if (!holder || !holder.first || !holder.last || holder.full !== normalized) return null;
  if (hasUnsafeComma(normalized, holder)) return null;
  return holder;
}

function groupLines(items: readonly PdfItem[]): { y: number; cols: PdfItem[] }[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; cols: PdfItem[] }[] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= 3) last.cols.push(item);
    else lines.push({ y: item.y, cols: [item] });
  }
  for (const line of lines) line.cols.sort((a, b) => a.x - b.x);
  return lines;
}

function titleCasePlace(raw: string): string {
  return words(raw)
    .toLowerCase()
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function washtenawDelegatePdfUrl(
  html: string,
  party: 'democratic' | 'republican',
): string | null {
  const $ = load(html);
  const want =
    party === 'democratic'
      ? /^Dem Precinct Delegates August 2026/iu
      : /^Rep Precinct Delegates August 2026/iu;
  const links = $('a[href]')
    .toArray()
    .filter((a) => want.test(words($(a).text())))
    .map((a) => URL.parse(($(a).attr('href') ?? '').trim(), WASHTENAW_PAGE)?.href ?? '')
    .filter((href) => {
      const u = URL.parse(href);
      return (
        u?.protocol === 'https:' &&
        (u.hostname === 'content.civicplus.com' || u.hostname === 'www.washtenaw.org')
      );
    });
  const unique = [...new Set(links)];
  return unique.length === 1 ? (unique[0] ?? null) : null;
}

export function parseWashtenawDelegatePages(
  pages: readonly (readonly PdfItem[])[],
  party: 'democratic' | 'republican',
  bodyPage: string,
  today: string,
): DirectoryRead {
  const source =
    party === 'democratic' ? MI_WASHTENAW_DEMOCRATIC_DELEGATES : MI_WASHTENAW_REPUBLICAN_DELEGATES;
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const expectedBanner = `OFFICIAL RESULTS OF ${partyLabel.toUpperCase()} PRECINCT DELEGATES ELECTED AT AUGUST 4, 2026 PRIMARY ELECTION`;
  const invalid = { kind: 'format', directory: source.key, url: bodyPage } as const;
  if (!miDelegatePeriod(today) || pages.length === 0) return invalid;

  const page1Text = words((pages[0] ?? []).map((i) => i.str).join(' ')).toUpperCase();
  if (!page1Text.includes(expectedBanner)) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let unread = 0;

  for (const page of pages) {
    for (const line of groupLines(page)) {
      const nameRaw = words(
        line.cols
          .filter((c) => c.x < 215)
          .map((c) => c.str)
          .join(' '),
      );
      const jurisRaw = words(
        line.cols
          .filter((c) => c.x >= 215 && c.x < 310)
          .map((c) => c.str)
          .join(' '),
      );
      const wardRaw = words(
        line.cols
          .filter((c) => c.x >= 310 && c.x < 345)
          .map((c) => c.str)
          .join(' '),
      );
      const pctRaw = words(
        line.cols
          .filter((c) => c.x >= 345 && c.x < 390)
          .map((c) => c.str)
          .join(' '),
      );
      if (
        !nameRaw ||
        !jurisRaw ||
        !pctRaw ||
        nameRaw.toUpperCase() === 'NAME' ||
        jurisRaw.toUpperCase() === 'JURISDICTION' ||
        nameRaw.toUpperCase().startsWith('OFFICIAL RESULTS')
      ) {
        continue;
      }
      if (!/^\d{1,3}$/u.test(pctRaw) || (wardRaw !== '' && !/^\d{1,2}$/u.test(wardRaw))) {
        unread++;
        continue;
      }
      const holder = cleanDelegateName(nameRaw);
      if (!holder) {
        unread++;
        continue;
      }
      const seat = wardRaw
        ? `${jurisRaw} Ward ${wardRaw} Precinct ${pctRaw}`
        : `${jurisRaw} Precinct ${pctRaw}`;
      const pk = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const dedupeKey = `${seat}|${pk}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const row = directoryRow({
        directory: source.key,
        unit: {
          state: 'MI',
          kind: null,
          name: `Washtenaw County ${partyLabel} Party`,
          county: 'Washtenaw County',
        },
        officeTitle: 'Precinct Delegate',
        seat,
        holder,
        party,
        selection: 'elected',
        bodyPage,
        sourceUrl: WASHTENAW_PAGE,
        quote: [expectedBanner, seat, holder.full].join(SEP),
        readOn: today,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: source.key,
    rows,
    counts: countsOf(rows, pages.length + 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function clintonDelegateXlsxUrl(html: string): string | null {
  const $ = load(html);
  const links = $('a[href]')
    .toArray()
    .filter((a) => /Democratic Party Precinct Delegates Elected 2026/iu.test(words($(a).text())))
    .map((a) => URL.parse(($(a).attr('href') ?? '').trim(), CLINTON_PAGE)?.href ?? '')
    .filter((href) => {
      const u = URL.parse(href);
      return (
        u?.protocol === 'https:' &&
        u.hostname === 'www.clinton-county.org' &&
        u.pathname.startsWith('/DocumentCenter/View/')
      );
    });
  const unique = [...new Set(links)];
  return unique.length === 1 ? (unique[0] ?? null) : null;
}

export function parseClintonDelegateRows(
  tableRows: readonly (readonly string[])[],
  bodyPage: string,
  today: string,
): DirectoryRead {
  const source = MI_CLINTON_DEMOCRATIC_DELEGATES;
  const invalid = { kind: 'format', directory: source.key, url: bodyPage } as const;
  if (!miDelegatePeriod(today) || tableRows.length < 2) return invalid;

  const header = (tableRows[0] ?? []).slice(0, 4).map((c) => words(c).toUpperCase());
  if (header.join('|') !== 'JURISDICTION|PRECINCT|POSITIONS|NAME') return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let unread = 0;

  for (let i = 1; i < tableRows.length; i++) {
    const rawRow = tableRows[i] ?? [];
    const juris = words(rawRow[0] ?? '');
    const pct = words(rawRow[1] ?? '');
    const nameRaw = words(rawRow[3] ?? '');
    if (!juris || !pct || !nameRaw) continue;
    if (NON_INCUMBENT.test(nameRaw)) continue;
    if (!/^\d{1,3}$/u.test(pct)) {
      unread++;
      continue;
    }
    const holder = cleanDelegateName(nameRaw);
    if (!holder) {
      unread++;
      continue;
    }
    const seat = `${titleCasePlace(juris)} Precinct ${pct}`;
    const pk = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const dedupeKey = `${seat}|${pk}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const row = directoryRow({
      directory: source.key,
      unit: {
        state: 'MI',
        kind: null,
        name: 'Clinton County Democratic Party',
        county: 'Clinton County',
      },
      officeTitle: 'Precinct Delegate',
      seat,
      holder,
      party: 'democratic',
      selection: 'elected',
      bodyPage,
      sourceUrl: CLINTON_PAGE,
      quote: [
        'Clinton County Democratic Precinct Delegates Elected August 4, 2026',
        seat,
        holder.full,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: source.key,
    rows,
    counts: countsOf(rows, 2, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function grandTraverseDelegatePdfUrl(html: string): string | null {
  const $ = load(html);
  const links = $('a[href]')
    .toArray()
    .map((a) => URL.parse(($(a).attr('href') ?? '').trim(), GRAND_TRAVERSE_PAGE)?.href ?? '')
    .filter((href) => {
      const u = URL.parse(href);
      return (
        u?.protocol === 'https:' &&
        u.hostname === 'www.gtcountymi.gov' &&
        /\/DocumentCenter\/View\/\d+\/Certificate-of-Democrat-Delegates-Elected-2026/iu.test(
          u.pathname,
        )
      );
    });
  const unique = [...new Set(links)];
  return unique.length === 1 ? (unique[0] ?? null) : null;
}

export function parseGrandTraverseDelegatePages(
  pages: readonly (readonly PdfItem[])[],
  bodyPage: string,
  today: string,
): DirectoryRead {
  const source = MI_GRAND_TRAVERSE_DEMOCRATIC_DELEGATES;
  const invalid = { kind: 'format', directory: source.key, url: bodyPage } as const;
  if (!miDelegatePeriod(today) || pages.length === 0) return invalid;

  const page1Text = words((pages[0] ?? []).map((i) => i.str).join(' ')).toUpperCase();
  if (
    !page1Text.includes('GRAND TRAVERSE') ||
    !page1Text.includes('DEMOCRATIC') ||
    !page1Text.includes('AUGUST 4, 2026')
  ) {
    return invalid;
  }

  let currentSeat: string | null = null;
  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let unread = 0;

  for (const page of pages) {
    for (const line of groupLines(page)) {
      const fullLine = words(line.cols.map((c) => c.str).join(' '));
      const precMatch = /^([A-Z][A-Z .'-]+),\s*PRECINCT\s+(\d{1,3})(?:\s*\([^)]*\))?$/iu.exec(
        fullLine,
      );
      if (precMatch?.[1] && precMatch[2]) {
        currentSeat = `${titleCasePlace(precMatch[1])} Precinct ${precMatch[2]}`;
        continue;
      }
      if (!currentSeat) continue;
      // Delegate name sits at x < 230; (Mailing) ADDRESS sits at x >= 230 and is never read.
      const nameRaw = words(
        line.cols
          .filter((c) => c.x >= 45 && c.x < 230)
          .map((c) => c.str)
          .join(' '),
      );
      if (!nameRaw || /^NAME OF DELEGATE$/iu.test(nameRaw)) continue;
      if (NON_INCUMBENT.test(nameRaw)) continue;

      const holder = cleanDelegateName(nameRaw);
      if (!holder) {
        unread++;
        continue;
      }
      const pk = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const dedupeKey = `${currentSeat}|${pk}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const row = directoryRow({
        directory: source.key,
        unit: {
          state: 'MI',
          kind: null,
          name: 'Grand Traverse County Democratic Party',
          county: 'Grand Traverse County',
        },
        officeTitle: 'Precinct Delegate',
        seat: currentSeat,
        holder,
        party: 'democratic',
        selection: 'elected',
        bodyPage,
        sourceUrl: GRAND_TRAVERSE_PAGE,
        quote: [
          'Grand Traverse County Clerk Certificate of Democratic Delegates Elected August 4, 2026',
          currentSeat,
          holder.full,
        ].join(SEP),
        readOn: today,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: source.key,
    rows,
    counts: countsOf(rows, pages.length + 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchMiBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<Buffer | DirectoryRead> {
  const expectedHost = URL.parse(url)?.hostname;
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'MI',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: (to) => {
        const u = URL.parse(to);
        return u?.protocol === 'https:' && u.hostname === expectedHost;
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.length) > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  const finalParsed = URL.parse(result.finalUrl);
  if (
    result.aborted ||
    result.status !== 200 ||
    finalParsed?.protocol !== 'https:' ||
    finalParsed.hostname !== expectedHost
  ) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

async function readWashtenaw(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const source =
    party === 'democratic' ? MI_WASHTENAW_DEMOCRATIC_DELEGATES : MI_WASHTENAW_REPUBLICAN_DELEGATES;
  if (!miDelegatePeriod(ctx.today)) {
    return { kind: 'not_found', directory: source.key, url: WASHTENAW_PAGE };
  }
  const htmlBytes = await fetchMiBytes(ctx, source.key, WASHTENAW_PAGE, MAX_HTML_BYTES);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  const pdfUrl = washtenawDelegatePdfUrl(htmlBytes.toString('utf8'), party);
  if (!pdfUrl) return { kind: 'format', directory: source.key, url: WASHTENAW_PAGE };

  const pdfBytes = await fetchMiBytes(ctx, source.key, pdfUrl, MAX_DOC_BYTES);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  let pages: PdfItem[][];
  try {
    pages = await pdfItems(pdfBytes);
  } catch {
    return { kind: 'format', directory: source.key, url: pdfUrl };
  }
  return parseWashtenawDelegatePages(pages, party, pdfUrl, ctx.today);
}

export function readMiWashtenawDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readWashtenaw(ctx, 'democratic');
}

export function readMiWashtenawRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readWashtenaw(ctx, 'republican');
}

export async function readMiClintonDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  const source = MI_CLINTON_DEMOCRATIC_DELEGATES;
  if (!miDelegatePeriod(ctx.today)) {
    return { kind: 'not_found', directory: source.key, url: CLINTON_PAGE };
  }
  const htmlBytes = await fetchMiBytes(ctx, source.key, CLINTON_PAGE, MAX_HTML_BYTES);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  const xlsxUrl = clintonDelegateXlsxUrl(htmlBytes.toString('utf8'));
  if (!xlsxUrl) return { kind: 'format', directory: source.key, url: CLINTON_PAGE };

  const docBytes = await fetchMiBytes(ctx, source.key, xlsxUrl, MAX_DOC_BYTES);
  if (!Buffer.isBuffer(docBytes)) return docBytes;

  let tableRows: string[][];
  try {
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Uint8Array.from(docBytes).buffer);
    const ws = wb.getWorksheet('Elected Delegates');
    if (!ws) return { kind: 'format', directory: source.key, url: xlsxUrl };
    tableRows = [];
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      tableRows.push([1, 2, 3, 4].map((c) => words(row.getCell(c).text)));
    }
  } catch {
    return { kind: 'format', directory: source.key, url: xlsxUrl };
  }
  return parseClintonDelegateRows(tableRows, xlsxUrl, ctx.today);
}

export async function readMiGrandTraverseDemocraticDelegates(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const source = MI_GRAND_TRAVERSE_DEMOCRATIC_DELEGATES;
  if (!miDelegatePeriod(ctx.today)) {
    return { kind: 'not_found', directory: source.key, url: GRAND_TRAVERSE_PAGE };
  }
  const htmlBytes = await fetchMiBytes(ctx, source.key, GRAND_TRAVERSE_PAGE, MAX_HTML_BYTES);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  const pdfUrl = grandTraverseDelegatePdfUrl(htmlBytes.toString('utf8'));
  if (!pdfUrl) return { kind: 'format', directory: source.key, url: GRAND_TRAVERSE_PAGE };

  const pdfBytes = await fetchMiBytes(ctx, source.key, pdfUrl, MAX_DOC_BYTES);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  let pages: PdfItem[][];
  try {
    pages = await pdfItems(pdfBytes);
  } catch {
    return { kind: 'format', directory: source.key, url: pdfUrl };
  }
  return parseGrandTraverseDelegatePages(pages, pdfUrl, ctx.today);
}
