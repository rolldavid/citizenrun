import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { texasKey } from '../tx-precincts.ts';
import {
  bexarChairs,
  bexarStamp,
  currentTxChair,
  txChairPeriod,
  txChairs,
  txChairPage,
  type TxChair,
} from './tx-precinct-scope.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

const unitName = (s: TxChair) => s.county + ' County ' + s.party + ' Party';
const unitKey = (s: TxChair) => 'party:TX:' + s.fips + ':' + s.party.toLowerCase();
const role = 'Precinct Chair, Precinct ';
const sep = ' … ';
export const txChairSource = (key: string) => txChairs.find((s) => s.key === key);

// A public directory link, not a campaign form or the separate leads tab.
// Never follow query parameters identifying the original link sharer.
export function txChairLink(s: TxChair, html: string) {
  const $ = load(html);
  const links = $('a[href]')
    .toArray()
    .filter((a) => words($(a).text()) === s.label);
  const page = words($('body').text());
  if (
    links.length !== 1 ||
    !links[0] ||
    !page.includes(
      s === bexarChairs ? 'Current 2026 - 2028 Term' : 'Harris County GOP Precinct Chairs',
    )
  )
    return false;
  const href = $(links[0]).attr('href') ?? '';
  if (!href.startsWith(s.book + '/edit?')) return false;
  const link = new URL(href);
  return (
    link.searchParams.get('usp') === 'sharing' &&
    !link.hash &&
    [...link.searchParams.keys()].every((k) => ['usp', 'ouid', 'rtpof', 'sd'].includes(k))
  );
}

function identity(name: string) {
  if (
    /\b(?:vacan\w*|appointed|pending|application|applicant|resigned|lead|unknown|unfilled|open|inactive|position|chair|tbd|deceased|removed)\b/iu.test(
      name,
    )
  )
    return null;
  const holder = holderName(name);
  return holder?.full === name ? holder : null;
}
const keyOf = (name: string) =>
  name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}]/gu, '');

export function txChairRows(s: TxChair, html: string, csv: string, today: string): DirectoryRead {
  const directory = s.key;
  const failed = { kind: 'format', directory, url: s.url } as const;
  const $ = load(html);
  const dem = s === bexarChairs;
  const title = s.title + ' - Google Sheets';
  const tabs = $('.docs-sheet-tab-caption')
    .toArray()
    .map((t) => words($(t).text()));
  if (
    ![title, title + 'Loading...'].includes(words($('title').text())) ||
    tabs[0] !== s.tab ||
    tabs.filter((t) => t === s.tab).length !== 1
  )
    return failed;
  const preview = $('table')
    .first()
    .find('tr')
    .toArray()
    .slice(1)
    .map((tr) => {
      const c = $(tr).find('td');
      return [0, 1, dem ? 5 : 2].map((i) => words(c.eq(i).text()));
    });
  const heading = dem ? (preview[0]?.[0] ?? '') : s.title;
  if (!currentTxChair(s, today, today, heading)) return failed;
  const cols = dem ? 'Ballot Name|STATUS' : 'First Name|Last Name';
  if (preview[dem ? 4 : 0]?.join('|') !== (dem ? 'Precinct|' : '|') + cols) return failed;
  const first = preview.slice(dem ? 5 : 2);
  let csvRows: string[][];
  try {
    csvRows = parse(csv, { bom: true, skip_empty_lines: true });
  } catch {
    return failed;
  }
  const header = csvRows.shift()?.map(words).join('|');
  // Google types the first column as numeric and omits its text heading.
  // Compare every data row in the visible preview with the selected columns.
  if (
    header !== '|' + cols ||
    first.length !== (dem ? 95 : 99) ||
    csvRows.length < (dem ? 245 : 450) ||
    csvRows.length > (dem ? 806 : 1224) ||
    first.some((r, i) => r.some((v, j) => v !== words(csvRows[i]?.[j] ?? '')))
  )
    return failed;
  const seen = new Set<string>(),
    ambiguous = new Set<string>();
  const entries = [];
  for (const r of csvRows) {
    const [code, a, b] = r.map(words);
    if (r.length !== 3 || !code || !/^\d{3,4}$/u.test(code)) return failed;
    const seat = code.padStart(4, '0');
    const name = dem ? (a ?? '') : words((a ?? '') + ' ' + (b ?? ''));
    const status = dem ? b : null;
    for (const key of [seat, keyOf(name)]) {
      if (seen.has(key)) ambiguous.add(key);
      seen.add(key);
    }
    if (!a || !b || code !== seat || (dem && status !== 'ELECTED' && status !== 'APPOINTED'))
      continue;
    const holder = identity(name);
    if (holder) entries.push({ holder, seat, status });
  }
  const keep: DirectoryRow[] = [];
  for (const { holder, seat, status } of entries) {
    if (ambiguous.has(seat) || ambiguous.has(keyOf(holder.full))) continue;
    keep.push(
      directoryRow({
        directory,
        unit: { state: 'TX', name: unitName(s), county: s.county + ' County', kind: null },
        officeTitle: role + seat,
        seat,
        holder,
        readOn: today,
        asOf: dem ? bexarStamp(heading) : null,
        bodyPage: s.url,
        sourceUrl: txChairPage(s),
        quote: [heading, s.tab, seat, holder.full, ...(status ? [status] : [])].join(sep),
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(keep);
  return rows.length
    ? {
        kind: 'ok',
        directory,
        rows,
        refused: [],
        failed: [],
        unreadLines: [],
        counts: countsOf(rows, 3, droppedContact, csvRows.length - keep.length),
      }
    : failed;
}

export function txChairDistrict(row: DirectoryHolder) {
  const s = txChairSource(row.directory);
  return row.seat && s ? texasKey(s.fips, row.seat) : null;
}
export function txChairTitle(name: string, title: string, seat: string | null) {
  return seat && title === role + seat ? name + ' ' + title : null;
}
export function txChairUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[],
  today: string,
  carried = false,
) {
  const s = txChairSource(row.directory);
  if (
    !s ||
    !row.name ||
    !identity(row.name) ||
    !row.seat ||
    !txChairDistrict(row) ||
    row.body_page !== s.url ||
    row.source_url !== txChairPage(s) ||
    row.unit_kind !== null ||
    row.unit_name !== unitName(s) ||
    row.office_title !== role + row.seat ||
    row.term_start !== null ||
    row.term_end !== null
  )
    return null;
  const [heading] = row.quote.split(sep);
  if (!heading || !currentTxChair(s, today, row.read_on, heading, carried)) return null;
  const base = [heading, s.tab, row.seat, row.name].join(sep);
  if (
    s === bexarChairs
      ? row.as_of !== bexarStamp(heading) ||
        ![base + sep + 'ELECTED', base + sep + 'APPOINTED'].includes(row.quote)
      : row.as_of !== undefined || row.quote !== base
  )
    return null;
  const k = unitKey(s);
  const matches = units.filter((u) => u.source_key === k);
  return matches.length === 1 &&
    matches[0]?.state === 'TX' &&
    matches[0].kind === 'party' &&
    matches[0].name === unitName(s)
    ? k
    : null;
}
// One exact expanded precinct per party. Neither an older VTD nor the
// alternate county form is eligible. Never derive personal affiliation.
export function txChairOffices(refs: readonly OfficeRefRow[] | undefined) {
  const found = new Map<string, string | null>();
  for (const r of refs ?? []) {
    const s = txChairs.find((c) => r.jurisdiction_key === unitKey(c));
    if (!s || !r.district_key.startsWith('precinct:TX:')) continue;
    const k = r.jurisdiction_key + '|' + r.district_key;
    const ok =
      !found.has(k) &&
      r.ramp === 'precinct' &&
      r.origin === 's04-expand' &&
      r.office_type_id === 'party-precinct-committee' &&
      r.jurisdiction_kind === 'party' &&
      r.county_geoid === s.fips &&
      r.party === s.party.toLowerCase() &&
      r.template_key === 'precinct-chair' &&
      r.seats === 1 &&
      r.template_seats === 1 &&
      r.partisan === true &&
      r.party_selection === 'primary_ballot' &&
      r.schedule === 'tx_party_primary' &&
      r.track_set === 'tx_party_office';
    found.set(k, ok ? r.slug : null);
  }
  return found;
}
async function read(ctx: RunContext, s: TxChair, url: string) {
  const parts: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      class: 'adapter',
      state: 'TX',
      url,
      maxBytes: 800000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        parts.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(s.key, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url)
    return { kind: 'fetch_error', directory: s.key, url } as const;
  return Buffer.concat(parts).toString('utf8');
}

export async function readTxChair(ctx: RunContext, s: TxChair): Promise<DirectoryRead> {
  const invalid = { kind: 'format', directory: s.key, url: s.url } as const;
  if (!txChairPeriod(ctx.today)) return invalid;
  const landing = await read(ctx, s, s.url);
  if (typeof landing !== 'string') return landing;
  if (!txChairLink(s, landing)) return invalid;
  const page = await read(ctx, s, txChairPage(s));
  if (typeof page !== 'string') return page;
  const csv = await read(ctx, s, s.book + '/gviz/tq?' + s.query);
  return typeof csv === 'string' ? txChairRows(s, page, csv, ctx.today) : csv;
}
