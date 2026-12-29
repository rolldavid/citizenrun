// St. Charles County, Missouri Election Authority Republican and Democratic Township Central
// Committee rosters (RSMo 115.607). Reads only Township, Position, Last Name, and First Name
// columns by PDF x-coordinate; drops the E-Mail column and footer phone number at parse time;
// uses the "as of MM/DD/YYYY" date printed inside the PDF rather than the upload filename; and
// preserves explicitly printed VACANT seats with dated quotes.
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = [
  'mo-st-charles-republican-committee',
  'mo-st-charles-democratic-committee',
] as const;

const ST_CHARLES_PAGE_URL = 'https://www.sccmo.org/410/Political-Parties';
const ST_CHARLES_REP_PDF_URL =
  'https://sccmo.org/DocumentCenter/View/20605/Republican-Party-Township-Committee-PDF';
const ST_CHARLES_DEM_PDF_URL =
  'https://www.sccmo.org/DocumentCenter/View/21574/Democratic-Party-Township-Committee-2022_9-6-23';
const MAX_PDF_BYTES = 5_000_000;
const SEP = ' … ';
const EXPECTED_SEATS_PER_PARTY = 28;

const FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'role',
  'party',
  'selection',
  'asOf',
  'bodyPage',
] as const;

export const MO_ST_CHARLES_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MO',
  name: 'St. Charles County Republican Central Committee Roster',
  publisher: 'St. Charles County Election Authority',
  url: ST_CHARLES_REP_PDF_URL,
  hosts: ['sccmo.org', 'www.sccmo.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official St. Charles County Election Authority roster of Republican Township Committeemen and Committeewomen across all 14 townships (28 seats). Drops E-Mail column and phone footer at parse time and retains explicit printed VACANT rows with the PDF as-of date.',
};

export const MO_ST_CHARLES_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MO',
  name: 'St. Charles County Democratic Central Committee Roster',
  publisher: 'St. Charles County Election Authority',
  url: ST_CHARLES_DEM_PDF_URL,
  hosts: ['sccmo.org', 'www.sccmo.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...FIELDS],
  notes:
    'Official St. Charles County Election Authority roster of Democratic Township Committeemen and Committeewomen across all 14 townships (28 seats). Reads the internal as-of date rather than the upload filename, drops E-Mail column and phone footer at parse time, and retains explicit printed VACANT rows.',
};

export const MO_ST_CHARLES_PARTY_SOURCES: readonly DirectorySource[] = [
  MO_ST_CHARLES_REPUBLICAN_COMMITTEE,
  MO_ST_CHARLES_DEMOCRATIC_COMMITTEE,
] as const;

type PartyKind = 'democratic' | 'republican';

const NON_INCUMBENT_RE =
  /\b(?:vacan\w*|unfilled|open|unknown|pending|resigned|deceased|interim|acting|tbd|none)\b/iu;

function validIsoDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const ts = Date.parse(day);
  return Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === day;
}

export function moStCharlesPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-05' && day < '2028-09-01';
}

function parseAsOfDate(text: string): string | null {
  const m = /\bas\s+of\s+(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/iu.exec(text);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return validIsoDay(iso) ? iso : null;
}

function cleanStCharlesHolder(firstRaw: string, lastRaw: string): HolderName | null {
  const combined = words(
    `${firstRaw} ${lastRaw}`
      .replaceAll('\u00a0', ' ')
      .replace(/[“”]/gu, '"')
      .replace(/[‘’]/gu, "'"),
  );
  if (!combined || combined.includes('@') || NON_INCUMBENT_RE.test(combined)) return null;
  const holder = holderName(combined);
  if (!holder || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(combined, holder)) return null;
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

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function groupPdfRows(page: readonly PdfItem[]): { y: number; items: PdfItem[] }[] {
  const rows: { y: number; items: PdfItem[] }[] = [];
  for (const item of page) {
    if (!words(item.str)) continue;
    let bucket = rows.find((r) => Math.abs(r.y - item.y) <= 2.5);
    if (!bucket) {
      bucket = { y: item.y, items: [] };
      rows.push(bucket);
    }
    bucket.items.push(item);
  }
  rows.sort((a, b) => b.y - a.y);
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
  }
  return rows;
}

type CommitteeSpec = {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly party: PartyKind;
  readonly partyLabel: 'Democratic' | 'Republican';
  readonly headingPattern: RegExp;
  readonly minFilled: number;
};

const ST_CHARLES_SPECS: Readonly<Record<PartyKind, CommitteeSpec>> = {
  republican: {
    key: SOURCE_IDS[0],
    party: 'republican',
    partyLabel: 'Republican',
    headingPattern: /St\.\s*Charles\s+County,\s*MO\s+Republican\s+Central\s+Committee/iu,
    minFilled: 15,
  },
  democratic: {
    key: SOURCE_IDS[1],
    party: 'democratic',
    partyLabel: 'Democratic',
    headingPattern: /St\.\s*Charles\s+County,\s*MO\s+Democratic\s+Central\s+Committee/iu,
    minFilled: 12,
  },
};

/**
 * Parses positioned PDF items from a St. Charles County Election Authority Township Central
 * Committee PDF. Strictly drops the E-Mail column by x-coordinate and preserves explicit
 * printed VACANT seats with the internal PDF as-of date.
 */
export function parseMoStCharlesCommitteePages(
  party: PartyKind,
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const spec = ST_CHARLES_SPECS[party];
  const invalid = { kind: 'format', directory: spec.key, url: sourceUrl } as const;
  if (!moStCharlesPeriod(day) || pages.length === 0) return invalid;

  const allRows = pages.flatMap((page) => groupPdfRows(page));
  const fullText = allRows.map((r) => words(r.items.map((i) => i.str).join(' '))).join('\n');
  if (!spec.headingPattern.test(fullText)) return invalid;

  const asOf = parseAsOfDate(fullText);
  // Reject stale pre-August-2026 lists (e.g. January 2024 lists).
  if (asOf === null || asOf < '2026-08-05') return invalid;

  let inTable = false;
  let positionX = 140;
  let lastX = 235;
  let emailX = 390;

  type ParsedSeat =
    | {
        readonly kind: 'filled';
        readonly township: string;
        readonly officeTitle: 'Central Committeeman' | 'Central Committeewoman';
        readonly holder: HolderName;
      }
    | {
        readonly kind: 'vacant';
        readonly township: string;
        readonly officeTitle: 'Central Committeeman' | 'Central Committeewoman';
      };

  const parsedSeats: ParsedSeat[] = [];
  const seenSeats = new Set<string>();
  const unreadLines: string[] = [];

  for (const row of allRows) {
    const lineText = words(row.items.map((i) => i.str).join(' '));
    if (/^Township\s+Position\b/iu.test(lineText)) {
      inTable = true;
      const posItem = row.items.find((i) => /^Position$/iu.test(words(i.str)));
      const lastItem = row.items.find((i) => /^Last\s+Name/iu.test(words(i.str)));
      const emailItem = row.items.find((i) => /^E-?Mail$/iu.test(words(i.str)));
      if (posItem) positionX = posItem.x;
      if (lastItem) lastX = lastItem.x;
      if (emailItem) emailX = emailItem.x;
      continue;
    }
    if (!inTable) continue;

    const townshipRaw = words(
      row.items
        .filter((i) => i.x < positionX - 8)
        .map((i) => i.str)
        .join(' '),
    );
    const position = words(
      row.items
        .filter((i) => i.x >= positionX - 8 && i.x < lastX - 8)
        .map((i) => i.str)
        .join(' '),
    );
    const twpMatch = /^\d{2}\s*-\s*(.+)$/u.exec(townshipRaw);
    if (!twpMatch?.[1]) continue;
    const township = `${words(twpMatch[1])} Township`;
    const posMatch = /^Committee(man|woman)$/iu.exec(position);
    if (!posMatch?.[1]) continue;

    const officeTitle: 'Central Committeeman' | 'Central Committeewoman' =
      posMatch[1].toLowerCase() === 'woman' ? 'Central Committeewoman' : 'Central Committeeman';

    const seatKey = `${township.toLowerCase()}|${officeTitle}`;
    if (seenSeats.has(seatKey)) return invalid;
    seenSeats.add(seatKey);

    // Strictly drop every token at or to the right of the E-Mail column or containing '@'.
    const nameItems = row.items.filter(
      (i) => i.x >= lastX - 8 && i.x < emailX - 10 && !i.str.includes('@'),
    );
    const nameText = words(nameItems.map((i) => i.str).join(' '));
    if (/^VACANT(?:\s+VACANT)?$/iu.test(nameText)) {
      parsedSeats.push({ kind: 'vacant', township, officeTitle });
      continue;
    }

    if (nameItems.length < 2 || nameItems[0] === undefined) {
      unreadLines.push(`${township} ${position}`);
      continue;
    }

    const lastRaw = words(nameItems[0].str);
    const firstRaw = words(
      nameItems
        .slice(1)
        .map((i) => i.str)
        .join(' '),
    );
    const holder = cleanStCharlesHolder(firstRaw, lastRaw);
    if (!holder) {
      unreadLines.push(`${township} ${position}`);
      continue;
    }
    parsedSeats.push({ kind: 'filled', township, officeTitle, holder });
  }

  if (parsedSeats.length !== EXPECTED_SEATS_PER_PARTY) return invalid;

  const filledCount = parsedSeats.filter((s) => s.kind === 'filled').length;
  if (filledCount < spec.minFilled) return invalid;

  const personCounts = new Map<string, number>();
  for (const item of parsedSeats) {
    if (item.kind !== 'filled') continue;
    const pid = personId(item.holder);
    personCounts.set(pid, (personCounts.get(pid) ?? 0) + 1);
  }

  const unitName = `St. Charles County ${spec.partyLabel} Party`;
  const bodyName = `St. Charles County ${spec.partyLabel} Central Committee`;
  const candidates: DirectoryRow[] = [];

  for (const item of parsedSeats) {
    if (item.kind === 'vacant') {
      const row = directoryRow({
        directory: spec.key,
        unit: {
          state: 'MO',
          kind: null,
          name: unitName,
          county: 'St. Charles County',
        },
        officeTitle: item.officeTitle,
        bodyName,
        seat: item.township,
        holder: null,
        role: 'Vacant',
        party: spec.party,
        selection: 'elected',
        asOf,
        bodyPage: ST_CHARLES_PAGE_URL,
        sourceUrl,
        quote: [
          `St. Charles County Election Authority (as of ${asOf})`,
          `${item.township} ${item.officeTitle}`,
          'VACANT',
        ].join(SEP),
        readOn: day,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
      continue;
    }

    if ((personCounts.get(personId(item.holder)) ?? 0) > 1) continue;
    const row = directoryRow({
      directory: spec.key,
      unit: {
        state: 'MO',
        kind: null,
        name: unitName,
        county: 'St. Charles County',
      },
      officeTitle: item.officeTitle,
      bodyName,
      seat: item.township,
      holder: item.holder,
      party: spec.party,
      selection: 'elected',
      asOf,
      bodyPage: ST_CHARLES_PAGE_URL,
      sourceUrl,
      quote: [
        `St. Charles County Election Authority (as of ${asOf})`,
        `${item.township} ${item.officeTitle}`,
        item.holder.full,
      ].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.seat ?? ''}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  if (rows.filter((r) => r.holder !== null).length < spec.minFilled) return invalid;

  return {
    kind: 'ok',
    directory: spec.key,
    rows,
    counts: countsOf(rows, 1, droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

async function readStCharlesPdf(
  ctx: RunContext,
  party: PartyKind,
  url: string,
  deps: { readonly pdfItems?: PdfItemsReader },
): Promise<DirectoryRead> {
  const key = ST_CHARLES_SPECS[party].key;
  if (!moStCharlesPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url };
  }
  const fetched = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'MO',
  });
  if (fetched.kind !== 'ok') return readFailure(key, fetched);
  if (Buffer.from(fetched.bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
    return { kind: 'format', directory: key, url: fetched.finalUrl };
  }
  try {
    const pages = await (deps.pdfItems ?? pdfItems)(fetched.bytes);
    return parseMoStCharlesCommitteePages(party, pages, fetched.finalUrl, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: fetched.finalUrl };
  }
}

export function readMoStCharlesRepublicanCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  return readStCharlesPdf(ctx, 'republican', ST_CHARLES_REP_PDF_URL, deps);
}

export function readMoStCharlesDemocraticCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  return readStCharlesPdf(ctx, 'democratic', ST_CHARLES_DEM_PDF_URL, deps);
}
