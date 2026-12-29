// Texas County Democratic Party sitting Precinct Chair rosters (Tex. Elec. Code §§ 171.022-.023)
// for Denton County (published Google Sheet CSV embedded on dentondemocrats.org/precinct-chairs)
// and Williamson County (HTML tables on wilcodems.org/precinct-chairs-and-officers).
// Drops all emails, house-district codes, vacancies, and duplicates at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import { texasKey } from '../tx-precincts.ts';
import {
  cleanChairIdentity,
  fetchStreamBytes,
  hasUnexpectedTermsLink,
  isExplicitPrintedVacant,
  txCountyPartyPeriod,
} from './tx-county-party.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = [
  'tx-denton-democratic-precinct-chairs',
  'tx-williamson-democratic-precinct-chairs',
] as const;

const DENTON_PAGE = 'https://www.dentondemocrats.org/precinct-chairs';
const DENTON_SHEET_PREFIX =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vR9CM74EYRLzycQVZUhXrXBxo8QY3B-h9BsNpIxxiZueIAngEV0QT3jqqc71MVjoOQIFMTI-UFxw_QJ/';
const DENTON_CSV_URL = DENTON_SHEET_PREFIX + 'pub?gid=0&single=true&output=csv';

const WILLIAMSON_PAGE = 'https://wilcodems.org/precinct-chairs-and-officers';
const ROLE_PREFIX = 'Precinct Chair, Precinct ';
const SEP = ' … ';

export const TX_DENTON_DEMOCRATIC_CHAIRS: DirectorySource = {
  key: 'tx-denton-democratic-precinct-chairs',
  state: 'TX',
  name: 'Precinct Chairs - Denton County Democratic Party',
  publisher: 'Denton County Democratic Party',
  url: DENTON_PAGE,
  hosts: ['www.dentondemocrats.org', 'docs.google.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'bodyPage'],
  notes:
    'Current Denton County Democratic precinct chair roster via the public Google Sheet embedded on dentondemocrats.org/precinct-chairs. Reads only Precinct, First, and Last columns; drops Email and HD columns at parse time.',
};

export const TX_WILLIAMSON_DEMOCRATIC_CHAIRS: DirectorySource = {
  key: 'tx-williamson-democratic-precinct-chairs',
  state: 'TX',
  name: 'Precinct Chairs - Williamson County Democratic Party',
  publisher: 'Williamson County Democratic Party',
  url: WILLIAMSON_PAGE,
  hosts: ['wilcodems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['holder', 'role', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Williamson County Democratic precinct chair directory on wilcodems.org/precinct-chairs-and-officers. Reads only precinct number, chair name, and explicit Vacant rows with dated quotes from the precinct tables.',
};

function personKey(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

export function dentonDemCsvUrlFromHtml(html: string): string | null {
  const $ = load(html);
  const iframes = $('iframe[src]')
    .toArray()
    .map((el) => ($(el).attr('src') ?? '').trim())
    .filter((src) => src.startsWith(DENTON_SHEET_PREFIX + 'pubhtml'));
  return iframes.length === 1 ? DENTON_CSV_URL : null;
}

export function parseDentonDemCsv(csv: string, today: string): DirectoryRead {
  const directory = TX_DENTON_DEMOCRATIC_CHAIRS.key;
  const invalid = { kind: 'format', directory, url: DENTON_CSV_URL } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  let records: string[][];
  try {
    records = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true });
  } catch {
    return invalid;
  }
  const header = (records.shift() ?? []).slice(0, 4).map((c) => words(c));
  if (header.join('|') !== 'HD|Precinct|First|Last') return invalid;
  if (records.length === 0 || records.length > 400) return invalid;

  const seenSeats = new Set<string>();
  const seenPeople = new Set<string>();
  const ambiguousSeats = new Set<string>();
  const ambiguousPeople = new Set<string>();
  const parsed: { seat: string; rawCode: string; holder: HolderName }[] = [];

  for (const rec of records) {
    const rawCode = words(rec[1] ?? '');
    if (!/^\d{1,4}$/u.test(rawCode)) continue;
    const seat = rawCode.padStart(4, '0');
    if (!texasKey('48121', seat)) continue;

    if (seenSeats.has(seat)) ambiguousSeats.add(seat);
    seenSeats.add(seat);

    const rawName = words(`${rec[2] ?? ''} ${rec[3] ?? ''}`.replaceAll('\u00a0', ' '));
    const holder = cleanChairIdentity(rawName);
    if (!holder) continue;

    const pk = personKey(holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);

    parsed.push({ seat, rawCode, holder });
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (ambiguousSeats.has(item.seat) || ambiguousPeople.has(personKey(item.holder))) continue;
    const row = directoryRow({
      directory,
      unit: { state: 'TX', kind: null, name: 'Denton County Democratic Party', county: null },
      officeTitle: ROLE_PREFIX + item.seat,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      bodyPage: DENTON_CSV_URL,
      sourceUrl: DENTON_PAGE,
      quote: [
        'Precinct Chairs - Denton County Democratic Party',
        'Precinct ' + item.rawCode,
        item.holder.full,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, droppedContact, Math.max(0, records.length - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function parseWilliamsonDemHtml(html: string, today: string): DirectoryRead {
  const directory = TX_WILLIAMSON_DEMOCRATIC_CHAIRS.key;
  const invalid = { kind: 'format', directory, url: WILLIAMSON_PAGE } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory, url: WILLIAMSON_PAGE, status: 200 };
  }
  if (!words($('title').text()).includes('Williamson County Democratic Party')) return invalid;

  const tables = $('table').toArray();
  if (tables.length < 1) return invalid;

  const seenSeats = new Set<string>();
  const seenPeople = new Set<string>();
  const ambiguousSeats = new Set<string>();
  const ambiguousPeople = new Set<string>();
  const parsed: { seat: string; rawCode: string; holder: HolderName }[] = [];
  const printedVacancies: { seat: string; rawCode: string }[] = [];
  let totalRows = 0;

  for (const table of tables) {
    for (const tr of $(table).find('tr').toArray()) {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text().replaceAll('\u00a0', ' ')));
      if (cells.length < 2) continue;
      const pctMatch = /^Pct\.?\s*(\d{1,4})$/iu.exec(cells[0] ?? '');
      if (!pctMatch?.[1]) continue;
      totalRows++;

      const rawCode = pctMatch[1];
      const seat = rawCode.padStart(4, '0');
      if (seenSeats.has(seat)) ambiguousSeats.add(seat);
      seenSeats.add(seat);

      const rawName = words(cells.slice(1).join(' '));
      if (isExplicitPrintedVacant(rawName)) {
        printedVacancies.push({ seat, rawCode });
        continue;
      }
      const holder = cleanChairIdentity(rawName);
      if (!holder) continue;

      const pk = personKey(holder);
      if (seenPeople.has(pk)) ambiguousPeople.add(pk);
      seenPeople.add(pk);

      parsed.push({ seat, rawCode, holder });
    }
  }

  if (totalRows < 50) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (ambiguousSeats.has(item.seat) || ambiguousPeople.has(personKey(item.holder))) continue;
    const row = directoryRow({
      directory,
      unit: {
        state: 'TX',
        kind: null,
        name: 'Williamson County Democratic Party',
        county: 'Williamson County',
      },
      officeTitle: ROLE_PREFIX + item.seat,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: WILLIAMSON_PAGE,
      quote: [
        'Precinct Chairs - Williamson County Democratic Party',
        'Precinct ' + item.rawCode,
        item.holder.full,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  for (const item of printedVacancies) {
    if (ambiguousSeats.has(item.seat)) continue;
    const row = directoryRow({
      directory,
      unit: {
        state: 'TX',
        kind: null,
        name: 'Williamson County Democratic Party',
        county: 'Williamson County',
      },
      officeTitle: ROLE_PREFIX + item.seat,
      seat: item.seat,
      holder: null,
      role: 'Vacant',
      party: 'democratic',
      sourceUrl: WILLIAMSON_PAGE,
      quote: [
        'Precinct Chairs - Williamson County Democratic Party',
        'Precinct ' + item.rawCode,
        'Vacant',
        today,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalRows - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchGoogleSheetCsv(
  ctx: RunContext,
  directory: string,
  url: string,
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 500_000;
  const result = await ctx.fetcher.stream(
    {
      class: 'adapter',
      state: 'TX',
      url,
      maxBytes,
      transientStream: true,
      followRedirect: (to) => {
        const u = URL.parse(to);
        return (
          u?.protocol === 'https:' &&
          (u.hostname === 'docs.google.com' || u.hostname.endsWith('.googleusercontent.com'))
        );
      },
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array) || (total += part.length) > maxBytes) return 'abort';
        parts.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

export async function readTxDentonDemocraticChairs(ctx: RunContext): Promise<DirectoryRead> {
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: TX_DENTON_DEMOCRATIC_CHAIRS.key, url: DENTON_PAGE };
  }
  const htmlBytes = await fetchStreamBytes(
    ctx,
    TX_DENTON_DEMOCRATIC_CHAIRS.key,
    DENTON_PAGE,
    1_500_000,
  );
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  const csvUrl = dentonDemCsvUrlFromHtml(htmlBytes.toString('utf8'));
  if (!csvUrl) {
    return { kind: 'format', directory: TX_DENTON_DEMOCRATIC_CHAIRS.key, url: DENTON_PAGE };
  }
  const csvBytes = await fetchGoogleSheetCsv(ctx, TX_DENTON_DEMOCRATIC_CHAIRS.key, csvUrl);
  if (!Buffer.isBuffer(csvBytes)) return csvBytes;
  return parseDentonDemCsv(csvBytes.toString('utf8'), ctx.today);
}

export async function readTxWilliamsonDemocraticChairs(ctx: RunContext): Promise<DirectoryRead> {
  if (!txCountyPartyPeriod(ctx.today)) {
    return {
      kind: 'not_found',
      directory: TX_WILLIAMSON_DEMOCRATIC_CHAIRS.key,
      url: WILLIAMSON_PAGE,
    };
  }
  const htmlBytes = await fetchStreamBytes(
    ctx,
    TX_WILLIAMSON_DEMOCRATIC_CHAIRS.key,
    WILLIAMSON_PAGE,
    1_000_000,
  );
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  return parseWilliamsonDemHtml(htmlBytes.toString('utf8'), ctx.today);
}
