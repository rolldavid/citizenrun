// Sitting Democratic Precinct Committee Officer roster for Washington's 38th
// Legislative District (Snohomish County, RCW 29A.80.051, 2026-2028 term).
// Reads only LastName, FirstName, and Precinct from the district's published
// public roster spreadsheet; contains zero contact fields.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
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

export const SOURCE_IDS = ['wa-snohomish-ld38-democratic-pcos'] as const;

const DIRECTORY = SOURCE_IDS[0];
const LANDING_URL = 'https://www.38thlddemocrats.com/pco';
const SHEET_PREFIX = 'https://docs.google.com/spreadsheets/';
const UNIT_NAME = 'Snohomish County Democratic Party';
const UNIT_KEY = 'party:WA:53061:democratic';
const ROLE_PREFIX = 'Precinct Committee Officer, Precinct ';
const SEP = ' … ';
const EXPECTED_TITLE = 'Precinct Committee Officers (PCO) — 38th Legislative District Democrats';

export const WA_LD38_DEMOCRATIC_PCOS: DirectorySource = {
  key: DIRECTORY,
  state: 'WA',
  name: '38th Legislative District Democratic Precinct Committee Officers',
  publisher: '38th Legislative District Democrats',
  url: LANDING_URL,
  hosts: ['www.38thlddemocrats.com', 'docs.google.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Sitting Democratic precinct committee officers in Snohomish County (38th LD) published via the district PCO page and its linked public spreadsheet CSV. Contains only LastName, FirstName, and Precinct with zero contact fields.',
};

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|captain)\b/iu;

export function waBatch3Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-12-01' && day < '2028-12-01';
}

function cleanPcoName(first: string, last: string): HolderName | null {
  const full = words(first + ' ' + last);
  if (!full || NON_INCUMBENT.test(full)) return null;
  const holder = holderName(full);
  if (!holder || holder.full !== full || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(full, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

export function waBatch3Title(unitName: string, title: string, seat: string | null): string | null {
  return unitName === UNIT_NAME && seat && title === ROLE_PREFIX + seat
    ? unitName + ' ' + title
    : null;
}

export function waBatch3Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  if (
    row.directory !== DIRECTORY ||
    row.unit_kind !== null ||
    row.unit_name !== UNIT_NAME ||
    row.roster_party !== 'democratic' ||
    row.term_start !== null ||
    row.term_end !== null ||
    !row.name ||
    !row.seat ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    !waBatch3Period(today) ||
    !waBatch3Period(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000)
  )
    return null;

  const found = units.filter(
    (u) =>
      u.source_key === UNIT_KEY && u.kind === 'party' && u.state === 'WA' && u.name === UNIT_NAME,
  );
  return found.length === 1 ? UNIT_KEY : null;
}

export function ld38SheetCsvUrl(
  html: string,
):
  | { readonly kind: 'ok'; readonly csvUrl: string; readonly pubUrl: string }
  | { readonly kind: 'refused' }
  | null {
  const $ = load(html);
  if (
    $('a[href]')
      .toArray()
      .some((a) =>
        /\b(?:terms of use|terms of service|terms and conditions|use policy)\b/iu.test(
          words($(a).text()) + ' ' + ($(a).attr('href') ?? ''),
        ),
      )
  )
    return { kind: 'refused' };
  if (words($('title').text()) !== EXPECTED_TITLE) return null;
  const links = $('a[href]')
    .toArray()
    .map((a) => $(a).attr('href') ?? '')
    .filter((h) => h.startsWith(SHEET_PREFIX) && h.endsWith('/pubhtml'));
  const unique = [...new Set(links)];
  if (unique.length !== 1 || !unique[0]) return null;
  const pubUrl = unique[0];
  return { kind: 'ok', pubUrl, csvUrl: pubUrl.replace(/\/pubhtml$/u, '/pub?output=csv') };
}

export function parseLd38PcoCsv(csvText: string, sourceUrl: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory: DIRECTORY, url: LANDING_URL } as const;
  if (!waBatch3Period(today)) return invalid;

  let records: string[][];
  try {
    records = parse(csvText, { bom: true, skip_empty_lines: true });
  } catch {
    return invalid;
  }

  const header = records.shift()?.map((c) => words(c));
  if (
    header?.join('|') !== 'LastName|FirstName|Precinct' ||
    records.length < 50 ||
    records.length > 300
  ) {
    return invalid;
  }

  const seenSeats = new Set<string>();
  const ambiguousSeats = new Set<string>();
  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  const parsed: { readonly seat: string; readonly holder: HolderName }[] = [];

  for (const cols of records) {
    if (cols.length !== 3) return invalid;
    const [lastRaw, firstRaw, precRaw] = cols;
    const seat = words(precRaw ?? '').toUpperCase();
    if (!seat || !/^[A-Z0-9][A-Z0-9 .'-]{1,40}$/u.test(seat)) return invalid;

    if (seenSeats.has(seat)) ambiguousSeats.add(seat);
    seenSeats.add(seat);

    const first = words(firstRaw ?? '');
    const last = words(lastRaw ?? '');
    if (!first && !last) continue;
    if (!first || !last) continue;

    const holder = cleanPcoName(first, last);
    if (!holder) continue;

    const pk = personId(holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);

    parsed.push({ seat, holder });
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (ambiguousSeats.has(item.seat) || ambiguousPeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: DIRECTORY,
      unit: { state: 'WA', kind: null, name: UNIT_NAME, county: 'Snohomish County' },
      officeTitle: ROLE_PREFIX + item.seat,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      bodyPage: LANDING_URL,
      sourceUrl,
      quote: ['38th Legislative District Democrats PCO Roster', item.seat, item.holder.full].join(
        SEP,
      ),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: DIRECTORY,
    rows,
    counts: countsOf(rows, 2, droppedContact, Math.max(0, records.length - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
  allowGoogleRedirect: boolean,
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'WA',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: (next) => {
        if (!allowGoogleRedirect) return false;
        const parsed = new URL(next);
        return parsed.protocol === 'https:' && parsed.hostname.endsWith('.googleusercontent.com');
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(DIRECTORY, failureOf(url, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory: DIRECTORY, url };
  }
  return Buffer.concat(parts);
}

export async function readWaLd38DemocraticPcos(ctx: RunContext): Promise<DirectoryRead> {
  if (!waBatch3Period(ctx.today)) {
    return { kind: 'not_found', directory: DIRECTORY, url: LANDING_URL };
  }
  const landing = await fetchBytes(ctx, LANDING_URL, 1_500_000, false);
  if (!Buffer.isBuffer(landing)) return landing;
  const lookup = ld38SheetCsvUrl(landing.toString('utf8'));
  if (!lookup) return { kind: 'format', directory: DIRECTORY, url: LANDING_URL };
  if (lookup.kind === 'refused') {
    return { kind: 'refused', directory: DIRECTORY, url: LANDING_URL, status: 200 };
  }
  const csvBytes = await fetchBytes(ctx, lookup.csvUrl, 500_000, true);
  if (!Buffer.isBuffer(csvBytes)) return csvBytes;
  return parseLd38PcoCsv(csvBytes.toString('utf8'), lookup.pubUrl, ctx.today);
}
