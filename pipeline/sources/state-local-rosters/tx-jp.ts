// Texas sitting elected Justices of the Peace from the Texas Office of Court Administration
// live judicial directory (`card.txcourts.gov/ajrdata.aspx`).
//
// Scope:
// - Reads ONLY rows with Court Type `Justice of the Peace` and Title `Judge`.
// - Explicitly skips Municipal judges (mostly appointed), District/County judges (covered by
//   dedicated readers), and non-judge personnel.
// - Never parses or retains street address or phone columns (columns 6–8 of the OCA table).
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { txCourtFile, txCourtName } from './tx-courts.ts';
import { txDistrictUrl, txJudgeTable } from './tx-district.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  hasUnsafeComma,
  holderName,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const SOURCE_IDS = ['tx-oca-justices-of-the-peace'] as const;

export const TX_JP_URL = txDistrictUrl;

export const TX_JP: DirectorySource = {
  key: 'tx-oca-justices-of-the-peace',
  state: 'TX',
  name: 'Texas Judicial Directory: Justices of the Peace',
  publisher: 'Texas Office of Court Administration',
  url: TX_JP_URL,
  hosts: ['card.txcourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.txcourts.gov/site-policies/',
    sentence:
      'Texas Judicial Branch site policies state no limit on automated reading or reuse of published judicial directory listings.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads sitting elected Texas Justices of the Peace from the OCA active judicial directory table (Court Type = Justice of the Peace, Title = Judge). Skips municipal judges and never parses address or phone columns.',
};

const MIN_EXPECTED_JPS = 600;
const IsoDateSchema = z.iso.date();

/**
 * Texas Justice of the Peace seats confirmed on the 2024/2028 presidential-year election cycle
 * (not on the November 2026 general ballot). All other JP seats read before 2027-01-01 receive
 * `termEnd: '2026-12-31'` so December reads do not outlive the January 1, 2027 term rollover.
 */
export const TX_JP_2028_SEATS: ReadonlySet<string> = new Set([
  'bell county|precinct 3, place 1',
  'bell county|precinct 4, place 1',
  'bexar county|precinct 2',
  'bowie county|precinct 1, place 1',
  'brazoria county|precinct 1, place 1',
  'brazoria county|precinct 2, place 1',
  'brazoria county|precinct 3, place 1',
  'brazoria county|precinct 4, place 1',
  'cameron county|precinct 2, place 1',
  'cameron county|precinct 5, place 1',
  'cameron county|precinct 5, place 3',
  'fort bend county|precinct 2, place 2',
  'fort bend county|precinct 4',
  'galveston county|precinct 4',
  'grayson county|precinct 1',
  'harris county|precinct 1, place 1',
  'harris county|precinct 2, place 1',
  'harris county|precinct 3, place 1',
  'harris county|precinct 4, place 1',
  'harris county|precinct 5, place 1',
  'harris county|precinct 6, place 1',
  'harris county|precinct 7, place 1',
  'harris county|precinct 8, place 1',
  'harrison county|precinct 4',
  'hays county|precinct 1, place 1',
  'hays county|precinct 2, place 2',
  'hidalgo county|precinct 1, place 1',
  'hidalgo county|precinct 2, place 1',
  'hidalgo county|precinct 3, place 1',
  'hidalgo county|precinct 4, place 1',
  'hockley county|precinct 1',
  'hood county|precinct 1',
  'hood county|precinct 4',
  'howard county|precinct 1, place 1',
  'hudspeth county|precinct 3',
  'hunt county|precinct 1, place 1',
  'jefferson county|precinct 1, place 1',
  'lamar county|precinct 5, place 1',
  'nueces county|precinct 1, place 1',
  'nueces county|precinct 2, place 1',
  'nueces county|precinct 5, place 1',
  'rockwall county|precinct 3',
  'rockwall county|precinct 4',
  'taylor county|precinct 1, place 1',
  'webb county|precinct 1, place 1',
  'wichita county|precinct 1, place 1',
]);

/**
 * Returns `'2026-12-31'` for any Texas JP seat read before `2027-01-01` unless the seat is
 * confirmed on the 2028 election cycle, and `null` otherwise.
 */
export function txJpPre2027TermEnd(
  countyName: string,
  seat: string,
  readOn: string,
): string | null {
  if (readOn >= '2027-01-01') return null;
  const countyLower = countyName.toLowerCase();
  const seatLower = seat.toLowerCase();
  if (TX_JP_2028_SEATS.has(`${countyLower}|${seatLower}`)) return null;
  // Single-place precincts appear as "Precinct N, Place 1" in OCA listings even when the
  // 2028 cycle list records them as bare "Precinct N". Never match Place 2 or higher.
  if (
    seatLower.endsWith(', place 1') &&
    TX_JP_2028_SEATS.has(`${countyLower}|${seatLower.slice(0, -', place 1'.length)}`)
  ) {
    return null;
  }
  return '2026-12-31';
}

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|judge|justice|precinct|county|appointed)\b/iu;

/**
 * Normalizes an OCA Justice of the Peace court label into a canonical seat label:
 * - `Precinct n, Place m`
 * - `Precincts a & b` (or `Precincts a & b, Place m`) for joint precincts
 * - `Precinct n`
 * - `Countywide` for single-seat countywide JP courts
 */
export function txJpSeatLabel(rawCourt: string): string | null {
  const text = words(rawCourt);
  if (text === '') return null;
  if (/\bmunicipal\b/iu.test(text)) return null;

  // Joint precincts, e.g. "Precincts 1 & 2", "Pct. 1 and 2, Pl. 1", "Precincts 1, 2 & 3", "Precinct 1/2"
  const jointMatch =
    /\b(?:precincts?|pcts?\.?)\s*([1-9]\d?(?:\s*(?:,|&|and|\/|-)\s*[1-9]\d?)+)(?:\s*,?\s*(?:place|pl\.?)\s*([1-9]\d?))?/iu.exec(
      text,
    );
  if (jointMatch?.[1] !== undefined) {
    const nums = jointMatch[1].match(/[1-9]\d?/gu) ?? [];
    if (nums.length >= 2) {
      const joined =
        nums.length === 2
          ? `${nums[0]} & ${nums[1] ?? ''}`
          : `${nums.slice(0, -1).join(', ')} & ${nums[nums.length - 1] ?? ''}`;
      const place = jointMatch[2];
      return place !== undefined ? `Precincts ${joined}, Place ${place}` : `Precincts ${joined}`;
    }
  }

  // Standard single precinct with optional place, e.g. "Precinct 1, Place 2", "Pct. 3 Pl. 1"
  const singleMatch =
    /\b(?:precinct|pct\.?)\s*([1-9]\d?)(?:\s*,?\s*(?:place|pl\.?)\s*([1-9]\d?))?/iu.exec(text);
  if (singleMatch?.[1] !== undefined) {
    const pct = singleMatch[1];
    const place = singleMatch[2];
    return place !== undefined ? `Precinct ${pct}, Place ${place}` : `Precinct ${pct}`;
  }

  // Countywide JP court without precinct subdivision
  if (
    /^(?:justice(?:\s+of\s+the\s+peace|\s+court)?(?:\s*,?\s*(?:countywide|at[- ]large))?|countywide|at[- ]large)$/iu.test(
      text,
    )
  ) {
    return 'Countywide';
  }

  return null;
}

export function txJpQuote(court: string, county: string, name: string): string {
  const formattedCourt = txJpSeatLabel(court) ?? words(court);
  return ['Justice of the Peace', formattedCourt, county, name, 'Judge'].join(' … ');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseJpHolder(rawName: string) {
  const cleaned = words(rawName);
  if (cleaned === '' || BLOCKED_NAME.test(cleaned)) return null;
  const strict = txCourtName(cleaned);
  if (strict !== null) return strict;
  const fallback = holderName(cleaned);
  if (fallback !== null && !hasUnsafeComma(cleaned, fallback)) return fallback;
  return null;
}

/**
 * Parses the OCA `ajrdata.aspx` HTML table into sitting Justice of the Peace `DirectoryRow` entries.
 * Returns null if the expected `#tblSearchResults` table header/columns are missing.
 */
export function parseTxJpHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const tableRows = txJudgeTable(html);
  if (tableRows === null) return null;

  const bySeat = new Map<string, DirectoryRow | null>();
  const unread: string[] = [];

  for (const [type, court, countyRaw, nameRaw, title] of tableRows) {
    if (type !== 'Justice of the Peace' || title !== 'Judge') continue;
    if (!countyRaw || !/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(countyRaw)) {
      unread.push(`invalid_county:${countyRaw ?? ''}`);
      continue;
    }
    const countyName = countyRaw.endsWith(' County') ? countyRaw : `${countyRaw} County`;
    const seat = court ? txJpSeatLabel(court) : null;
    if (seat === null) {
      unread.push(`${countyName} | unknown_seat:${court ?? ''}`);
      continue;
    }
    const holder = nameRaw ? parseJpHolder(nameRaw) : null;
    if (holder === null) {
      if (nameRaw) unread.push(`${countyName} | ${seat} | ${nameRaw}`);
      continue;
    }

    const seatKey = `${countyName.toLowerCase()}|${seat.toLowerCase()}`;
    if (bySeat.has(seatKey)) {
      const existing = bySeat.get(seatKey);
      if (existing !== null && existing !== undefined && existing.holder?.full === holder.full) {
        continue;
      }
      // Conflicting names for the same JP seat fail closed.
      bySeat.set(seatKey, null);
      continue;
    }

    const termEnd = txJpPre2027TermEnd(countyName, seat, source.readOn);
    bySeat.set(
      seatKey,
      directoryRow({
        directory: TX_JP.key,
        unit: { state: 'TX', kind: 'county', name: countyName, county: null },
        officeTitle: 'Justice of the Peace',
        seat,
        holder,
        termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: txJpQuote(seat, countyRaw, words(nameRaw ?? '')),
        readOn: source.readOn,
      }),
    );
  }

  const rows = [...bySeat.values()]
    .filter((row): row is DirectoryRow => row !== null)
    .sort((a, b) =>
      byteOrder(
        `${a.unit.name.toLowerCase()}|${a.seat ?? ''}`,
        `${b.unit.name.toLowerCase()}|${b.seat ?? ''}`,
      ),
    );

  return { rows, unread };
}

/** Reads sitting Texas Justices of the Peace from OCA `ajrdata.aspx` through the fetcher. */
export async function readTexasJusticesOfThePeace(
  ctx: RunContext,
  minRows = MIN_EXPECTED_JPS,
): Promise<DirectoryRead> {
  const directory = TX_JP.key;
  const live = await txCourtFile(ctx, TX_JP_URL, directory);
  if (live.kind !== 'body') return live;

  const parsed = parseTxJpHtml(live.bytes.toString('utf8'), {
    sourceUrl: TX_JP_URL,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < minRows) {
    return { kind: 'format', directory, url: TX_JP_URL };
  }

  const clean = cleanRows(parsed.rows);
  if (clean.rows.length === 0) return { kind: 'format', directory, url: TX_JP_URL };

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    unreadLines: [...parsed.unread],
    failed: [],
    refused: [],
  };
}
