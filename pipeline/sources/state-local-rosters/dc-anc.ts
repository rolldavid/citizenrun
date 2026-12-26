import { load } from 'cheerio';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import type { RunContext } from '../../lib/runner.ts';
import { stripTrailingOfficeRole } from './straighten.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const DC_ANC: DirectorySource = {
  key: 'dc-oanc',
  state: 'DC',
  name: 'Advisory Neighborhood Commissions by ward',
  publisher: 'Office of Advisory Neighborhood Commissions',
  url: 'https://oanc.dc.gov/landing-page/ancs-ward',
  hosts: ['oanc.dc.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dc.gov/page/terms-and-conditions-use',
    sentence: null,
    readOn: '2026-12-18',
  },
  fields: ['officeTitle', 'seat', 'holder'],
  notes:
    'Extract only the single member district and commissioner name. Check the profiles again at the 2027 change of term.',
};

// District counts from the municipal template, including its three separate tenth seats.
const counts: Readonly<Record<string, number>> = {
  '1a': 10,
  '1b': 9,
  '1c': 9,
  '1d': 7,
  '1e': 7,
  '2a': 9,
  '2b': 9,
  '2c': 4,
  '2d': 2,
  '2e': 8,
  '2f': 8,
  '2g': 6,
  '3a': 5,
  '3b': 6,
  '3c': 8,
  '3d': 7,
  '3e': 8,
  '3f': 6,
  '34g': 7,
  '4a': 7,
  '4b': 10,
  '4c': 7,
  '4d': 8,
  '4e': 6,
  '5a': 9,
  '5b': 7,
  '5c': 7,
  '5d': 9,
  '5e': 6,
  '5f': 7,
  '6a': 7,
  '6b': 9,
  '6c': 7,
  '6d': 8,
  '6e': 9,
  '68f': 5,
  '7b': 9,
  '7c': 9,
  '7d': 10,
  '7e': 7,
  '7f': 8,
  '8a': 7,
  '8b': 7,
  '8c': 8,
  '8d': 8,
  '8e': 9,
};
type Profile = { readonly id: string; readonly seats: readonly string[] };
export const ancProfiles: readonly Profile[] = Object.entries(counts).map(([id, n]) => {
  const prefix = id === '34g' ? '3G' : id === '68f' ? '6/8F' : id.toUpperCase();
  return {
    id,
    seats: Array.from({ length: n }, (_, i) => prefix + String(i + 1).padStart(2, '0')),
  };
});
const urlOf = (id: string) => 'https://oanc.dc.gov/anc-profile/anc-' + id;
export const ancTitle = (seat: string): string =>
  'Advisory Neighborhood Commissioner, Single Member District ' + seat;
export const DC_ANC_TERM_END = '2027-01-01';
export const inAncPeriod = (day: string): boolean => day >= '2026-12-18';

export function inAncScope(
  row: {
    readonly unit_kind: string | null;
    readonly seat: string | null;
    readonly office_title: string | null;
    readonly source_url: string;
    readonly read_on: string;
  },
  today: string,
  opts: { readonly held?: boolean } = {},
): boolean {
  const seat = row.seat;
  const validShape =
    seat !== null &&
    row.unit_kind === 'city' &&
    row.office_title === ancTitle(seat) &&
    ancProfiles.some((p) => p.seats.includes(seat) && row.source_url === urlOf(p.id)) &&
    inAncPeriod(row.read_on);
  if (!validShape) return false;
  if (opts.held === true) {
    return today >= row.read_on;
  }
  const age = Date.parse(today) - Date.parse(row.read_on);
  return (
    inAncPeriod(today) &&
    today <= DC_ANC_TERM_END &&
    row.read_on <= DC_ANC_TERM_END &&
    age >= 0 &&
    age <= 7 * 86400000
  );
}

function uniqueNames(rows: readonly DirectoryRow[]): DirectoryRow[] {
  const key = (r: DirectoryRow) => r.holder?.full.toLowerCase() ?? '';
  const seen = new Set<string>(),
    repeated = new Set<string>();
  for (const r of rows) {
    const name = key(r);
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  return rows.filter((r) => !repeated.has(key(r)));
}

export function readAncProfile(
  html: string,
  profile: Profile,
  today: string,
): readonly DirectoryRow[] | null {
  if (!inAncPeriod(today)) return null;
  const $ = load(html);
  const heading = 'ANC ' + profile.id.toUpperCase().replace(/^(\d)(\d)/u, '$1/$2');
  const headings = $('h1,h2')
    .toArray()
    .map((e) => words($(e).text()))
    .filter((t) => /^ANC [1-8](?:\/[1-8])?[A-G]$/u.test(t));
  if (!headings.includes(heading) || headings.some((t) => t !== heading)) return null;
  const table = $('table').filter(
    (_, t) => words($(t).find('tr').first().children().first().text()) === 'SMD',
  );
  const [header, ...entries] = table.find('tr').toArray();
  if (table.length !== 1 || !header || entries.length !== profile.seats.length) return null;
  // ANC 5F uses ordinary cells for the same two labelled columns.
  const fields = $(header).children('th,td');
  if (fields.length !== 5 || words(fields.eq(1).text()) !== 'Name') return null;
  const seats = new Set(profile.seats),
    rows: DirectoryRow[] = [];
  for (const entry of entries) {
    const cells = $(entry).children('td');
    const seat = words(cells.eq(0).text());
    if (cells.length !== 5 || !seats.delete(seat)) return null;
    const rawName = words(cells.eq(1).text());
    const stripped = stripTrailingOfficeRole(rawName);
    const name = stripped.name;
    if (
      /\b(vacant|vacancy|unknown|office|interim|acting|commissioner|pending|unfilled|appointment|unavailable|election|and|street|avenue|road|resigned|deceased)\b/iu.test(
        name,
      )
    )
      continue;
    const holder = holderName(name);
    if (!holder?.first || !holder.last || holder.full !== name) continue;
    rows.push(
      directoryRow({
        directory: DC_ANC.key,
        unit: { state: 'DC', kind: 'city', name: 'Washington city', county: null },
        officeTitle: ancTitle(seat),
        seat,
        holder,
        ...(stripped.role !== null ? { role: stripped.role } : {}),
        sourceUrl: urlOf(profile.id),
        quote: seat + ' ' + rawName,
        readOn: today,
      }),
    );
  }
  return uniqueNames(cleanRows(rows).rows);
}

export async function readAncDirectory(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = DC_ANC;
  // After the term boundary, defer rather than returning not_found so saved ANC rows stay
  // retained under the term hold until the incoming term's profiles are verified.
  if (!inAncPeriod(ctx.today)) return { kind: 'deferred', directory };
  const all: DirectoryRow[] = [],
    failed: string[] = [];
  let documents = 0,
    expected = 0;
  for (const profile of ancProfiles) {
    const page = urlOf(profile.id);
    const body = await fetchBody(ctx, page, { state: 'DC', class: 'adapter', maxBytes: 2000000 });
    if (body.kind !== 'ok') {
      if (body.kind !== 'fetch_error') return readFailure(directory, body);
      failed.push(page);
      continue;
    }
    const read =
      body.finalUrl === page
        ? readAncProfile(decodeHtml(body.bytes, body.contentType), profile, ctx.today)
        : null;
    if (!read) {
      failed.push(page);
      continue;
    }
    documents++;
    expected += profile.seats.length;
    for (const row of read) all.push(row);
  }
  if (!documents) return { kind: 'format', directory, url };
  const rows = uniqueNames(all);
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, 0, expected - rows.length),
    refused: [],
    failed,
    unreadLines: [],
  };
}
