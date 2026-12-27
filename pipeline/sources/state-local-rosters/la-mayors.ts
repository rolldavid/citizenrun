// Louisiana sitting municipal Mayors from the Louisiana Secretary of State Elected Officials
// Office CSV export (`https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=300_0`).
//
// Only the municipality name and kind, parish, incumbent name, party, and expiration date are read;
// street addresses, cities, states, ZIP codes, phone numbers, race, and gender columns are ignored
// at parse and every output row passes `cleanRows`.
import { parse } from 'csv-parse/sync';
import { LA_FOUR_YEAR_TERM_END_MAX } from '../../lib/la-seat-label.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  LA_MUNICIPAL_MAYORS_KEY,
  loadLaAutumnWinners,
  mergeLaAutumnWinners,
} from './la-officials.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const LA_MAYORS_URL =
  'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=300_0';

export const LA_MUNICIPAL_MAYORS: DirectorySource = {
  key: LA_MUNICIPAL_MAYORS_KEY,
  state: 'LA',
  name: 'Louisiana Secretary of State Elected Officials Export (Municipal Mayors)',
  publisher: 'Louisiana Secretary of State',
  url: LA_MAYORS_URL,
  hosts: ['voterportal.sos.la.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://voterportal.sos.la.gov/Disclaimer',
    sentence:
      'The Louisiana Secretary of State Voter Portal disclaimer states no restriction on automated access or reuse of public elected-official rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'party', 'termEnd'],
  notes:
    'Direct CSV export of sitting Louisiana municipal Mayors across cities, towns, and villages in all 64 parishes in one HTTP request; addresses, phone numbers, race, and gender columns are dropped at parse.',
};

const MAX_CSV_BYTES = 2_000_000;

const EXPECTED_HEADER = [
  'OfficeTitle',
  'OfficeTitleDescription',
  'FirstName',
  'LastName',
  'Suffix',
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Party',
  'Race',
  'Gender',
  'ExpDate',
  'Parish',
] as const;

const UNIT_DESC_RE = /^(City|Town|Village)\s+of\s+(.+)$/iu;

const NON_INCUMBENT_WORDS =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deputy|assistant|office|none|n\/a|unknown)\b/iu;

function parseExpiryDate(raw: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/u.exec(words(raw));
  if (match === null) return null;
  const [, month = '', day = '', year = ''] = match;
  const iso = `${year}-${month}-${day}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

function normalizeParty(raw: string): string | null {
  const value = words(raw);
  if (value === '' || /^none$/iu.test(value)) return null;
  if (/^democrat(?:ic)?$/iu.test(value)) return 'Democratic';
  if (/^republican$/iu.test(value)) return 'Republican';
  if (/^independent$/iu.test(value)) return 'Independent';
  if (/^no\s+party$/iu.test(value)) return 'No Party';
  return value;
}

function titleCaseParish(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+parish$/iu, '')
    .trim();
  if (cleaned === '') return null;
  const titled = cleaned
    .toLowerCase()
    .replace(/\b([a-z])/gu, (_, ch: string) => ch.toUpperCase())
    .replace(/\bSt\.?(?=\s)/gu, 'St.')
    .replace(/\bDe\s+Soto\b/gu, 'De Soto')
    .replace(/\bDesoto\b/gu, 'De Soto')
    .replace(/\bLasalle\b/gu, 'LaSalle')
    .replace(/\bLa\s+Salle\b/gu, 'LaSalle');
  return `${titled} Parish`;
}

function parseUnitDescription(raw: string): {
  readonly kind: DirectoryUnitKind;
  readonly name: string;
} | null {
  const match = UNIT_DESC_RE.exec(words(raw));
  if (match === null) return null;
  const rawKind = (match[1] ?? '').toLowerCase();
  const kind: DirectoryUnitKind =
    rawKind === 'city' ? 'city' : rawKind === 'town' ? 'town' : 'village';
  const name = words(match[2] ?? '').replace(/,+$/u, '');
  if (!/^[\p{L}][\p{L}.' -]{1,50}$/u.test(name)) return null;
  return { kind, name };
}

function stripLeadingFirstNameQuotes(first: string): string {
  if (/^['‘]([\p{L}'’.-]+)['’]$/u.test(first)) return first.slice(1, -1);
  if (/^["“]([\p{L}'’.-]+)["”]$/u.test(first)) return first.slice(1, -1);
  return first.replace(/^(?:['‘]([^'’]+)['’]|["“]([^"”]+)["”])(?=$|\s)/u, '$1$2');
}

function parseLaName(firstRaw: string, lastRaw: string, suffixRaw: string) {
  const first = words(firstRaw);
  const last = words(lastRaw);
  const suffix = words(suffixRaw);
  if (first === '' || last === '') return null;
  if (suffix !== '' && !/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(suffix)) return null;

  // Strip outer quotes wrapping the first name (`'Chuck'` -> `Chuck`) in the displayed full name,
  // while leaving any middle nickname (`Ryan 'Spanky' Meche`) intact.
  const displayFirst = stripLeadingFirstNameQuotes(first);
  const full = [displayFirst, last, suffix].filter(Boolean).join(' ');
  if (NON_INCUMBENT_WORDS.test(full)) return null;

  // Normalize middle nicknames such as `Ryan 'Spanky' Meche` for the shared name parser
  // while preserving the middle nickname in the published full name.
  const normalized = full.replace(/\s+['‘]([\p{L}.-]+)['’]\s+/gu, ' "$1" ');
  const parsed = holderName(normalized);
  if (parsed === null || hasUnsafeComma(parsed.full, parsed)) return null;
  return { ...parsed, full };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const LA_MAYOR_TERM_HOLD_DAYS = 60;

function laMayorHoldFloor(readOn: string): string {
  const ms = Date.parse(`${readOn}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return readOn;
  return new Date(ms - LA_MAYOR_TERM_HOLD_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Parses the Louisiana Secretary of State municipal Mayor CSV export into directory rows, keeping
 * terms ended within 60 days so the placer can hold them when no current row exists for the town.
 */
export function parseLouisianaMunicipalMayors(csv: string, readOn: string): DirectoryRead {
  let records: string[][];
  try {
    records = parse(csv, {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
      trim: true,
    });
  } catch {
    return { kind: 'format', directory: LA_MUNICIPAL_MAYORS.key, url: LA_MAYORS_URL };
  }

  const header = records[0]?.map((cell) => words(cell)) ?? [];
  if (
    header.length < EXPECTED_HEADER.length ||
    EXPECTED_HEADER.some((col, idx) => header[idx] !== col)
  ) {
    return { kind: 'format', directory: LA_MUNICIPAL_MAYORS.key, url: LA_MAYORS_URL };
  }

  const holdFloor = laMayorHoldFloor(readOn);
  const byTown = new Map<
    string,
    { readonly row: DirectoryRow; readonly termEnd: string | null }[]
  >();
  let unread = 0;

  for (const row of records.slice(1)) {
    const officeTitle = words(row[0] ?? '');
    const description = words(row[1] ?? '');
    const first = row[2] ?? '';
    const last = row[3] ?? '';
    const suffix = row[4] ?? '';
    const partyRaw = row[10] ?? '';
    const expRaw = row[13] ?? '';
    const parishRaw = row[14] ?? '';

    if (officeTitle !== 'Mayor') continue;

    const unit = parseUnitDescription(description);
    const parish = titleCaseParish(parishRaw);
    if (unit === null || parish === null) {
      unread += 1;
      continue;
    }

    const parsedTermEnd = parseExpiryDate(expRaw);
    if (parsedTermEnd !== null && parsedTermEnd < holdFloor) continue;
    // Hold suspect four-year term ends later than 2031-01-15: keep the mayor without the date.
    const termEnd =
      parsedTermEnd !== null && parsedTermEnd > LA_FOUR_YEAR_TERM_END_MAX ? null : parsedTermEnd;

    const holder = parseLaName(first, last, suffix);
    if (holder === null) {
      if (!NON_INCUMBENT_WORDS.test(`${first} ${last}`)) unread += 1;
      continue;
    }

    const dedupeKey = `${unit.kind}|${unit.name.toLowerCase()}|${parish.toLowerCase()}`;
    const party = normalizeParty(partyRaw);
    const quoteParts = [description, parish, `Mayor: ${holder.full}`];
    if (party !== null) quoteParts.push(party);
    if (termEnd !== null) quoteParts.push(`exp ${termEnd}`);

    const list = byTown.get(dedupeKey) ?? [];
    list.push({
      termEnd,
      row: directoryRow({
        directory: LA_MUNICIPAL_MAYORS.key,
        unit: { state: 'LA', name: unit.name, kind: unit.kind, county: parish },
        officeTitle: 'Mayor',
        holder,
        party,
        termEnd,
        selection: 'elected',
        sourceUrl: LA_MAYORS_URL,
        quote: quoteParts.join(' | '),
        readOn,
      }),
    });
    byTown.set(dedupeKey, list);
  }

  // Prefer a current row for each town; fall back to a recently ended row only when no current
  // row exists for that municipality.
  const rawRows: DirectoryRow[] = [];
  for (const list of byTown.values()) {
    const current = list.filter((entry) => entry.termEnd === null || entry.termEnd >= readOn);
    if (current.length > 0) {
      current.sort((a, b) => {
        if (a.termEnd === null && b.termEnd === null) return 0;
        if (a.termEnd === null) return 1;
        if (b.termEnd === null) return -1;
        return a.termEnd.localeCompare(b.termEnd);
      });
      const chosen = current[0];
      if (chosen !== undefined) rawRows.push(chosen.row);
    } else {
      list.sort((a, b) => (b.termEnd ?? '').localeCompare(a.termEnd ?? ''));
      const chosen = list[0];
      if (chosen !== undefined) rawRows.push(chosen.row);
    }
  }

  rawRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.unit.kind ?? ''}|${a.unit.county ?? ''}`,
      `${b.unit.name}|${b.unit.kind ?? ''}|${b.unit.county ?? ''}`,
    ),
  );
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: LA_MUNICIPAL_MAYORS.key, url: LA_MAYORS_URL };
  }

  return {
    kind: 'ok',
    directory: LA_MUNICIPAL_MAYORS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the Louisiana Secretary of State municipal Mayor CSV export through the fetcher. */
export async function readLouisianaMunicipalMayors(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, LA_MAYORS_URL, {
    class: 'adapter',
    maxBytes: MAX_CSV_BYTES,
    state: 'LA',
  });
  if (res.kind !== 'ok') return readFailure(LA_MUNICIPAL_MAYORS.key, res);
  const csv = Buffer.from(res.bytes).toString('utf8');
  const parsed = parseLouisianaMunicipalMayors(csv, ctx.today);
  if (parsed.kind !== 'ok') return parsed;
  const autumnWinners = await loadLaAutumnWinners(ctx, LA_MUNICIPAL_MAYORS.key);
  const mergedRows = mergeLaAutumnWinners(parsed.rows, autumnWinners, ctx.today);
  return {
    ...parsed,
    rows: mergedRows,
    counts: countsOf(
      mergedRows,
      parsed.counts.documents,
      parsed.counts.droppedContact,
      parsed.counts.unread,
    ),
  };
}
