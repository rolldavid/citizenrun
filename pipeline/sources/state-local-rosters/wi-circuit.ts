// This court roster is distinct from the Elections Commission's county clerk directory.
// Review a changed roster against the court's dated publication before using it.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  acceptEdition,
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  isIsoDate,
  parseMonthDayYear,
  parseSlashDate,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const WI_CIRCUIT_CLERKS: DirectorySource = {
  key: 'wi-courts-circuit-clerks',
  state: 'WI',
  name: 'Circuit court clerk contact information',
  publisher: 'Wisconsin Court System',
  url: 'https://www.wicourts.gov/courts/circuit/clerkcontact.htm',
  hosts: ['www.wicourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.wicourts.gov/disclaimer.htm',
    sentence: null,
    readOn: '2026-12-18',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Read county and circuit clerk only. Recheck the roster for the terms beginning January 4, 2027.',
};

// SHA-256 of the ordered [county, clerk] cells after whitespace normalization.
// The court's 2026-11-16 clerks.pdf differs in Jackson and Monroe. Four more
// counties disagree with existing holdings. Do not publish any of these six.
const REVIEWED = '29ec4feda58aa17f21aeb5018eb8cd2f86bcb8147586ce6f4efdefe03da78552';
const HELD = new Set(['Jackson', 'Monroe', 'Kewaunee', 'Langlade', 'Polk', 'Wood']);
const ROLE = 'Clerk of Circuit Court';

/** Baseline dated edition for forward-date checks; older dated pages are refused. */
export const WI_CIRCUIT_MIN_EDITION_DATE = '2026-11-16';
/** Wisconsin clerks of circuit court 2023-2026 term end (new terms begin Monday, 2027-01-04). */
export const WI_CIRCUIT_TERM_END = '2027-01-03';

export function inWisconsinCircuitPeriod(day: string): boolean {
  return day >= '2026-12-18';
}

export function wisconsinCircuitClerkTitle(
  county: string,
  role: string,
  opts?: { readonly lapseHeld?: boolean } | string | null,
): string | null {
  const lapseHeld = typeof opts === 'object' && opts !== null && opts.lapseHeld === true;
  return role === ROLE &&
    county.endsWith(' County') &&
    (lapseHeld || !HELD.has(county.slice(0, -7)))
    ? county + ' ' + ROLE
    : null;
}

export function inWisconsinCircuitScope(
  row: {
    readonly directory: string;
    readonly unit_name: string;
    readonly unit_kind: string | null;
    readonly office_title: string | null;
    readonly source_url: string;
    readonly read_on: string;
    readonly as_of?: string | undefined;
    readonly seat: string | null;
  },
  today: string,
  opts: { readonly held?: boolean } = {},
): boolean {
  const lapseHeld = row.as_of !== undefined && row.as_of > WI_CIRCUIT_TERM_END;
  const validShape =
    row.directory === WI_CIRCUIT_CLERKS.key &&
    row.source_url === WI_CIRCUIT_CLERKS.url &&
    row.unit_kind === 'county' &&
    row.seat === null &&
    row.office_title === ROLE &&
    wisconsinCircuitClerkTitle(row.unit_name, row.office_title, { lapseHeld }) !== null &&
    inWisconsinCircuitPeriod(row.read_on);
  if (!validShape) return false;
  if (opts.held === true || lapseHeld) {
    return today >= row.read_on;
  }
  const age = Date.parse(today) - Date.parse(row.read_on);
  return (
    inWisconsinCircuitPeriod(today) &&
    today <= WI_CIRCUIT_TERM_END &&
    row.read_on <= WI_CIRCUIT_TERM_END &&
    age >= 0 &&
    age <= 7 * 86400000
  );
}

function parseWiDateValue(raw: string): string | null {
  const trimmed = words(raw);
  if (isIsoDate(trimmed)) return trimmed;
  return parseMonthDayYear(trimmed) ?? parseSlashDate(trimmed);
}

/** Extracts a printed updated/modified date from the WI circuit clerk HTML page when present. */
export function extractWiCircuitEditionDate(html: string): string | null {
  const $ = load(html);
  const metaDate = $('meta[name="last-modified"], meta[property="article:modified_time"]')
    .first()
    .attr('content');
  if (metaDate) {
    const parsed = parseWiDateValue(metaDate.slice(0, 10));
    if (parsed) return parsed;
  }
  const timeAttr = $('time[datetime]').first().attr('datetime');
  if (timeAttr) {
    const parsed = parseWiDateValue(timeAttr.slice(0, 10));
    if (parsed) return parsed;
  }
  const bodyText = words($.text());
  const match =
    /(?:last\s+updated|updated|last\s+modified|modified|revised|as\s+of)\s*:?\s*(20\d{2}-\d{2}-\d{2}|[A-Za-z]+\s+\d{1,2},\s*20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(
      bodyText,
    );
  return match?.[1] ? parseWiDateValue(match[1]) : null;
}

export function readWisconsinCircuitTable(
  html: string,
  readOn: string,
  reviewed: string = REVIEWED,
  onEditionChanged?: (digest: string) => void,
): DirectoryRead {
  const { key: directory, url } = WI_CIRCUIT_CLERKS;
  const invalid = { kind: 'format', directory, url } as const;
  if (!inWisconsinCircuitPeriod(readOn)) return invalid;
  const editionDate = extractWiCircuitEditionDate(html);
  if (editionDate !== null) {
    const dateCheck = acceptEdition({
      today: readOn,
      editionDate,
      minEditionDate: WI_CIRCUIT_MIN_EDITION_DATE,
      requireEditionDate: true,
    });
    if (!dateCheck.ok) return invalid;
  }
  const $ = load(html);
  const table = $('table');
  const headers = table
    .find('thead th')
    .toArray()
    .map((n) => words($(n).text()));
  const entries = table.find('tbody tr').toArray();
  if (
    table.length !== 1 ||
    words($('h1').text()) !== 'Circuit courts' ||
    words($('h2').text()) !== 'Clerk contact information' ||
    headers.join('|') !== 'County|Clerk|Contact' ||
    entries.length !== 72
  )
    return invalid;
  const pairs: [string, string][] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const cells = $(entry).children('td');
    if (cells.length !== 3 || cells.eq(1).children().length !== 0) return invalid;
    const county = words(cells.eq(0).text());
    if (!/^[A-Z][A-Za-z. ]{1,30}$/u.test(county) || seen.has(county)) return invalid;
    seen.add(county);
    pairs.push([county, words(cells.eq(1).text())]);
  }
  const digest = createHash('sha256').update(JSON.stringify(pairs)).digest('hex');
  if (digest !== reviewed) {
    onEditionChanged?.(digest);
  }
  // Held counties from the 2026-11-16 reconciliation lapse once a post-turnover dated edition arrives.
  const lapseHeld = editionDate !== null && editionDate > WI_CIRCUIT_TERM_END;
  const all: DirectoryRow[] = [];
  let nonHeldCount = 0;
  for (const [county, raw] of pairs) {
    if (!lapseHeld && HELD.has(county)) continue;
    nonHeldCount++;
    const parts = raw.split(', ');
    const hasSuffix = parts.length === 3 && /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(parts[2] ?? '');
    const full = hasSuffix
      ? (parts[1] ?? '') + ' ' + (parts[0] ?? '') + ', ' + (parts[2] ?? '')
      : [...parts].reverse().join(' ');
    const holder = holderName(full);
    if (
      !(parts.length === 2 || hasSuffix) ||
      parts.some((p) => p.includes(',')) ||
      !holder ||
      holder.full !== full ||
      /\b(acting|appointed|deputy|interim|vacant|vacancy|unknown|clerk|office|court|county|street|road|avenue|box|and)\b/iu.test(
        full,
      )
    )
      continue;
    all.push(
      directoryRow({
        directory,
        unit: { state: 'WI', kind: 'county', name: county + ' County', county: null },
        officeTitle: ROLE,
        holder,
        sourceUrl: url,
        quote: county + ' ' + raw,
        readOn,
        asOf: editionDate,
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(all);
  const minRows = Math.ceil(nonHeldCount * 0.9);
  const check = acceptEdition({
    today: readOn,
    editionDate,
    minEditionDate: WI_CIRCUIT_MIN_EDITION_DATE,
    rows,
    minRowCount: Math.max(1, minRows),
    units: seen,
    expectedUnitCount: 72,
    knownOfficeTitles: new Set([ROLE]),
  });
  if (!check.ok) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, pairs.length - all.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readWisconsinCircuitClerks(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = WI_CIRCUIT_CLERKS;
  if (!inWisconsinCircuitPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const body = await fetchBody(ctx, url, { state: 'WI', class: 'adapter', maxBytes: 1_000_000 });
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== url) return { kind: 'format', directory, url };
  return readWisconsinCircuitTable(
    decodeHtml(body.bytes, body.contentType),
    ctx.today,
    REVIEWED,
    (digest) => {
      ctx.log.info('local.wi_circuit_edition_changed', { directory, digest });
    },
  );
}
