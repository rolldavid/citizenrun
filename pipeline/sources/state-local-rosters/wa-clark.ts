// The county identifies the current party directory separately from its
// election downloads. Require both. A ballot record cannot supply a holder.
import { createHash } from 'node:crypto';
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
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { inClallamTerm } from './wa-pco.ts';

const county = 'https://clark.wa.gov/elections/precinct-committee-officers';
const current =
  'For a current list of Precinct Committee Officers please follow the links below to the party websites:';
const list = "Clark County Republican Central Committee's PCO List";
const roster = 'https://clarkrepublicans.org/pco-list';
const heading = 'Precinct Committee Officers (PCOs)';
const election = '2026 Primary Precinct Committee Officers elected and deemed elected';
const book =
  'https://clark.wa.gov/sites/default/files/media/document/2026-08/2026-primary-precinct-committee-officers-elected-and-deemed-elected.xlsx';
const directory = 'wa-clark-republican-pcos';
const demDirectory = 'wa-clark-democratic-pcos';
const sheetLink = "Clark County Democratic Central Committee's PCO List";
const publicDocument =
  'https://docs.google.com/spreadsheets/d/16SzJ1VnDPZYuuRbtCNZXgm2DSF_wtyl-CHh1tDuWbq8';
const publicSheet = publicDocument + '/edit?usp=sharing';
const publicTitle = 'Public PCO List 2026 - 2027';
const sheetRole = 'Democratic Precinct Committee Officer - Precinct ';
type Party = 'Democratic' | 'Republican';
const unitName = (party: Party) => 'Clark County ' + party + ' Party';
const demInvalid = { kind: 'format', directory: demDirectory, url: county } as const;
const office = 'Precinct Committee Officer, Precinct ';
const invalid = { kind: 'format', directory, url: county } as const;
export const CLARK_PCOS: DirectorySource = {
  key: directory,
  state: 'WA',
  name: 'Clark County Republican Central Committee PCO List',
  publisher: 'Clark County Elections and Clark County Republican Party',
  url: county,
  hosts: ['clark.wa.gov', 'clarkrepublicans.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://clark.wa.gov/terms-of-use',
    sentence: null,
    readOn: '2026-12-20',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'bodyPage'],
  notes:
    'Only current roster names with an independent exact match on the reviewed 2026 county election list. A full list and one existing matching precinct are mandatory. No inference of personal tenure or boundary continuity.',
};
export const CLARK_DEMOCRATIC_PCOS: DirectorySource = {
  ...CLARK_PCOS,
  key: demDirectory,
  name: sheetLink,
  publisher: 'Clark County Elections and Clark County Democratic Central Committee',
  hosts: ['clark.wa.gov', 'docs.google.com'],
  form: 'csv',
  notes:
    'Read the public roster and its full name and office columns through the documented public spreadsheet interface. Require an identical preview, dated heading and exact corroboration in the county list.',
};
export function currentClarkLinks(html: string, party: Party = 'Republican') {
  const $ = load(html);
  const links = $('a').toArray();
  const find = (text: string) => links.filter((a) => words($(a).text()) === text);
  const dem = party === 'Democratic';
  const officers = find(dem ? sheetLink : list),
    official = find(election);
  const a = officers[0],
    b = official[0];
  if (
    !a ||
    !b ||
    officers.length !== 1 ||
    official.length !== 1 ||
    $(a).attr('href') !== (dem ? publicSheet : roster) ||
    (words($(a).parent().prev().text()) !== current &&
      !(
        dem &&
        words($(a).parent().prev().text()) === list &&
        words($(a).parent().prev().prev().text()) === current
      ))
  )
    return false;
  const href = $(b).attr('href');
  return href === book || href === new URL(book).pathname;
}

async function corroboration(bytes: Buffer) {
  // Only the reviewed public workbook can enter ExcelJS. No contact columns
  // are read. A changed election file requires review, never a looser match.
  if (
    createHash('sha256').update(bytes).digest('hex') !==
    '717bc535a5111749b6c21bcd99f7d4bc0993fe5dab370ab3aa98c9de922ef46d'
  )
    return null;
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  const sheet = workbook.worksheets[0];
  if (
    !sheet ||
    workbook.worksheets.length !== 1 ||
    sheet.rowCount !== 237 ||
    sheet.getCell('A1').text !== 'Ballot Name' ||
    sheet.getCell('B1').text !== 'Office Name'
  )
    return null;
  const matches = { Democratic: new Map<string, string>(), Republican: new Map<string, string>() };
  for (let i = 2; i <= sheet.rowCount; i++) {
    const row = sheet.getRow(i);
    const [, party, seat] =
      /^(Democratic|Republican) Precinct Committee Officer - Precinct ([1-9]\d{2})$/u.exec(
        row.getCell(2).text,
      ) ?? [];
    if (!seat || (party !== 'Democratic' && party !== 'Republican')) continue;
    if (matches[party].has(seat)) return null;
    matches[party].set(seat, words(row.getCell(1).text));
  }
  return matches.Republican.size === 122 && matches.Democratic.size === 94 ? matches : null;
}
const pageCount = 18;
function pageUrl(index: number) {
  return index === 0
    ? roster
    : roster +
        '?letter=&category=&tag=&filter-search=&filter-match=any&filter_order=name&filter_order_Dir=ASC&start=' +
        String(index * 20);
}
type Entry = { seat: string; name: string; page: string };
export function clarkPage(html: string, index: number): Entry[] | null {
  const $ = load(html);
  const table = $('table.table-striped');
  const lines = table.find('tr').toArray();
  const header = lines.shift();
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= pageCount ||
    table.length !== 1 ||
    !header ||
    words($('title').text()) !==
      (index === 0 ? 'PCOs' : 'PCOs - Results from #' + String(index * 20)) ||
    !$('h1,h2,h3')
      .toArray()
      .some((h) => words($(h).text()) === heading) ||
    /Page \d+ of \d+/u.exec(words($('body').text()))?.[0] !==
      'Page ' + String(index + 1) + ' of ' + String(pageCount) ||
    $(header)
      .children()
      .toArray()
      .map((h) => words($(h).text()))
      .join('|') !== '|Precinct|Legislative District|Name' ||
    lines.length !== (index === pageCount - 1 ? 17 : 20)
  )
    return null;
  if (index < pageCount - 1) {
    const next = pageUrl(index + 1).slice('https://clarkrepublicans.org'.length);
    if (
      !$('a')
        .toArray()
        .some((a) => $(a).attr('href') === next)
    )
      return null;
  }
  const rows: Entry[] = [];
  for (const tr of lines) {
    const cells = $(tr).children('td');
    const label = cells.eq(1);
    const seat = /^PCO ([1-9]\d{2})$/u.exec(words(label.text()))?.[1];
    if (!seat || cells.length !== 4 || words(label.find('a').text()) !== 'PCO ' + seat) return null;
    rows.push({ seat, name: words(cells.eq(3).text()), page: pageUrl(index) });
  }
  return rows;
}
// The HTML preview stops at row 100 including the heading. The documented
// public Sheets query below reads exactly the same two columns to the end.
function isPublicTitle(title: string) {
  return [publicTitle + ' - Google Sheets', publicTitle + ' - Google SheetsLoading...'].includes(
    words(title),
  );
}
export function clarkSheet(html: string, csv: string): Entry[] | null {
  const $ = load(html);
  if (!isPublicTitle($('title').text())) return null;
  const preview = $('table')
    .first()
    .find('tr')
    .toArray()
    .slice(1)
    .map((tr) =>
      $(tr)
        .find('td')
        .toArray()
        .slice(0, 2)
        .map((td) => words($(td).text())),
    );
  let rows: string[][];
  try {
    rows = parse(csv, { bom: true, skip_empty_lines: true });
  } catch {
    return null;
  }
  if (
    preview.length !== 100 ||
    rows.length !== 101 ||
    rows[0]?.join('|') !== 'Ballot Name|Office Name' ||
    preview.some(
      (row, i) => row.length !== 2 || row.some((cell, j) => cell !== words(rows[i]?.[j] ?? '')),
    )
  )
    return null;
  const entries: Entry[] = [];
  for (const line of rows.slice(1)) {
    const [name, role] = line;
    const seat = /^Democratic Precinct Committee Officer - Precinct ([1-9]\d{2})$/u.exec(
      role ?? '',
    )?.[1];
    if (!name || !seat || line.length !== 2) return null;
    entries.push({ name: words(name), seat, page: publicSheet });
  }
  return entries;
}
const quote = (seat: string, name: string, dem: boolean) =>
  dem
    ? [publicTitle, name, sheetRole + seat].join(' … ')
    : [heading, 'PCO ' + seat, name].join(' … ');
function agrees(holder: HolderName, ballot: string) {
  const candidate = holderName(ballot);
  if (
    !candidate ||
    !holder.first ||
    !holder.last ||
    !candidate.first ||
    !candidate.last ||
    nameKey(candidate.first, null) !== nameKey(holder.first, null) ||
    nameKey(null, candidate.last) !== nameKey(null, holder.last) ||
    candidate.suffix !== holder.suffix
  )
    return false;
  if (holder.nickname && candidate.nickname) {
    if (nameKey(holder.nickname, null) !== nameKey(candidate.nickname, null)) return false;
  }
  const a = nameKey(holder.middle, null)?.replaceAll(' ', '') ?? '',
    b = nameKey(candidate.middle, null)?.replaceAll(' ', '') ?? '';
  return !a || !b || a === b || ((a.length === 1 || b.length === 1) && a[0] === b[0]);
}
const unavailable =
  /\b(?:vacan\w*|open|unfilled|resigned|deceased|pending|unknown|interim|acting)\b/iu;
export function clarkRoster(
  entries: readonly Entry[],
  matches: ReadonlyMap<string, string>,
  today: string,
  party: Party = 'Republican',
): DirectoryRead {
  const dem = party === 'Democratic';
  const failed = dem ? demInvalid : invalid;
  const source = dem ? demDirectory : directory;
  if (
    entries.length !== (dem ? 100 : 357) ||
    !inClallamTerm(today) ||
    (dem && today >= '2028-01-01')
  )
    return failed;
  const seats = new Set<string>();
  const seen = new Set<string>(),
    repeated = new Set<string>();
  const seenKeys = new Set<string>(),
    repeatedKeys = new Set<string>();
  let last = '';
  for (const [i, { seat, page, name }] of entries.entries()) {
    if (
      !/^[1-9]\d{2}$/u.test(seat) ||
      seats.has(seat) ||
      (!dem && seat <= last) ||
      page !== (dem ? publicSheet : pageUrl(Math.floor(i / 20)))
    )
      return failed;
    seats.add(seat);
    last = seat;
    const lower = name.toLowerCase();
    if (seen.has(lower)) repeated.add(lower);
    seen.add(lower);
    const parsed = name ? holderName(name) : null;
    const personKey = parsed && nameKey(parsed.first, parsed.last);
    if (personKey) {
      if (seenKeys.has(personKey)) repeatedKeys.add(personKey);
      seenKeys.add(personKey);
    }
  }
  const keep: DirectoryRow[] = [];
  let unread = 0;
  for (const { seat, page, name } of entries) {
    if (!name) continue;
    const holder = holderName(name);
    const ballot = matches.get(seat);
    const personKey = holder && nameKey(holder.first, holder.last);
    if (
      !holder ||
      !personKey ||
      holder.full !== name ||
      unavailable.test(name) ||
      !ballot ||
      !agrees(holder, ballot) ||
      repeated.has(name.toLowerCase()) ||
      repeatedKeys.has(personKey)
    ) {
      unread++;
      continue;
    }
    keep.push(
      directoryRow({
        directory: source,
        unit: { name: unitName(party), state: 'WA', kind: null, county: 'Clark County' },
        party,
        seat,
        officeTitle: office + seat,
        sourceUrl: page,
        bodyPage: county,
        quote: quote(seat, name, dem),
        readOn: today,
        holder,
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(keep);
  return rows.length
    ? {
        kind: 'ok',
        directory: source,
        rows,
        counts: countsOf(rows, dem ? 4 : pageCount + 2, droppedContact, unread),
        failed: [],
        refused: [],
        unreadLines: [],
      }
    : failed;
}

export function clarkTitle(name: string, title: string, seat: string | null) {
  return (name === unitName('Democratic') || name === unitName('Republican')) &&
    seat &&
    title === office + seat
    ? name + ' ' + title
    : null;
}
const pages = new Set(Array.from({ length: pageCount }, (_, i) => pageUrl(i)));
export function clarkDistrict(row: DirectoryHolder) {
  const { name, seat } = row;
  return name &&
    seat &&
    /^[1-9]\d{2}$/u.test(seat) &&
    row.office_title === office + seat &&
    row.quote === quote(seat, name, row.directory === demDirectory) &&
    holderName(name)?.full === name
    ? 'tiger:vtd:53011000' + seat
    : null;
}
export function clarkUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'state' | 'source_key'>[],
  today: string,
) {
  const dem = row.directory === demDirectory;
  const party = dem ? 'Democratic' : 'Republican';
  const key = 'party:WA:53011:' + party.toLowerCase();
  const unit = unitName(party);
  if (
    (dem
      ? row.source_url !== publicSheet || today >= '2028-01-01'
      : row.directory !== directory || !pages.has(row.source_url)) ||
    row.body_page !== county ||
    row.unit_kind !== null ||
    row.unit_name !== unit ||
    row.term_start !== null ||
    row.term_end !== null ||
    !inClallamTerm(today) ||
    !inClallamTerm(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86400000) ||
    !clarkDistrict(row)
  )
    return null;
  return units.filter(
    (u) => u.source_key === key && u.kind === 'party' && u.name === unit && u.state === 'WA',
  ).length === 1
    ? key
    : null;
}
async function get(ctx: RunContext, url: string) {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'WA',
      class: 'adapter',
      transientStream: true,
      maxBytes: 750000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url } as const;
  return Buffer.concat(chunks);
}

async function readCounty(ctx: RunContext) {
  const landing = await get(ctx, county);
  if (!Buffer.isBuffer(landing)) return landing;
  const html = landing.toString('utf8');
  const republican = currentClarkLinks(html),
    democratic = currentClarkLinks(html, 'Democratic');
  if (!republican && !democratic) return invalid;
  const bytes = await get(ctx, book);
  if (!Buffer.isBuffer(bytes)) return bytes;
  const matches = await corroboration(bytes);
  if (!matches) return invalid;
  return { republican, democratic, matches };
}
// One per-run read of the two county documents, even if the host refuses.
// Keep only the election cross-checks, never the workbook or any contacts.
const countyReads = new WeakMap<RunContext, ReturnType<typeof readCounty>>();
function sharedCounty(ctx: RunContext) {
  let read = countyReads.get(ctx);
  if (!read) {
    read = readCounty(ctx);
    countyReads.set(ctx, read);
  }
  return read;
}

export async function readClarkDemocratic(ctx: RunContext): Promise<DirectoryRead> {
  if (!inClallamTerm(ctx.today) || ctx.today >= '2028-01-01') return demInvalid;
  const shared = await sharedCounty(ctx);
  if ('kind' in shared) return { ...shared, directory: demDirectory };
  if (!shared.democratic) return demInvalid;
  const page = await get(ctx, publicSheet);
  if (!Buffer.isBuffer(page)) return { ...page, directory: demDirectory };
  const html = page.toString('utf8');
  if (!isPublicTitle(load(html)('title').text())) return demInvalid;
  const bytes = await get(ctx, publicDocument + '/gviz/tq?headers=1&range=A:B&tqx=out:csv');
  if (!Buffer.isBuffer(bytes)) return { ...bytes, directory: demDirectory };
  const entries = clarkSheet(html, bytes.toString('utf8'));
  return entries
    ? clarkRoster(entries, shared.matches.Democratic, ctx.today, 'Democratic')
    : demInvalid;
}

export async function readClark(ctx: RunContext): Promise<DirectoryRead> {
  if (!inClallamTerm(ctx.today)) return invalid;
  const shared = await sharedCounty(ctx);
  if ('kind' in shared) return shared;
  if (!shared.republican) return invalid;
  const entries: Entry[] = [];
  for (let i = 0; i < pageCount; i++) {
    const html = await get(ctx, pageUrl(i));
    if (!Buffer.isBuffer(html)) return html;
    const batch = clarkPage(html.toString('utf8'), i);
    if (!batch) return invalid;
    entries.push(...batch);
  }
  return clarkRoster(entries, shared.matches.Republican, ctx.today);
}
