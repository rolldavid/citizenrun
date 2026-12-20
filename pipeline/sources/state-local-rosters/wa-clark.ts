// The county identifies the current party directory separately from its
// election downloads. Require both. A ballot record cannot supply a holder.
import { createHash } from 'node:crypto';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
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
const unit = 'Clark County Republican Party';
const key = 'party:WA:53011:republican';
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
export function currentClarkLinks(html: string) {
  const $ = load(html);
  const links = $('a').toArray();
  const find = (text: string) => links.filter((a) => words($(a).text()) === text);
  const officers = find(list),
    official = find(election);
  const a = officers[0],
    b = official[0];
  if (
    !a ||
    !b ||
    officers.length !== 1 ||
    official.length !== 1 ||
    $(a).attr('href') !== roster ||
    words($(a).parent().prev().text()) !== current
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
  const matches = new Map<string, string>();
  for (let i = 2; i <= sheet.rowCount; i++) {
    const row = sheet.getRow(i);
    const seat = /^Republican Precinct Committee Officer - Precinct ([1-9]\d{2})$/u.exec(
      row.getCell(2).text,
    )?.[1];
    if (!seat) continue;
    if (matches.has(seat)) return null;
    matches.set(seat, words(row.getCell(1).text));
  }
  return matches.size === 122 ? matches : null;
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
const quote = (seat: string, name: string) => [heading, 'PCO ' + seat, name].join(' … ');
export function clarkRoster(
  entries: readonly Entry[],
  matches: ReadonlyMap<string, string>,
  today: string,
): DirectoryRead {
  if (entries.length !== 357 || !inClallamTerm(today)) return invalid;
  const seen = new Set<string>(),
    repeated = new Set<string>();
  let last = '';
  for (const [i, { seat, page, name }] of entries.entries()) {
    if (!/^[1-9]\d{2}$/u.test(seat) || seat <= last || page !== pageUrl(Math.floor(i / 20)))
      return invalid;
    last = seat;
    const lower = name.toLowerCase();
    if (seen.has(lower)) repeated.add(lower);
    seen.add(lower);
  }
  const keep: DirectoryRow[] = [];
  let unread = 0;
  for (const { seat, page, name } of entries) {
    if (!name) continue;
    const holder = holderName(name);
    if (
      !holder ||
      holder.full !== name ||
      matches.get(seat) !== name ||
      repeated.has(name.toLowerCase())
    ) {
      unread++;
      continue;
    }
    keep.push(
      directoryRow({
        directory,
        unit: { name: unit, state: 'WA', kind: null, county: 'Clark County' },
        party: 'Republican',
        seat,
        officeTitle: office + seat,
        sourceUrl: page,
        bodyPage: county,
        quote: quote(seat, name),
        readOn: today,
        holder,
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(keep);
  return rows.length
    ? {
        kind: 'ok',
        directory,
        rows,
        counts: countsOf(rows, pageCount + 2, droppedContact, unread),
        failed: [],
        refused: [],
        unreadLines: [],
      }
    : invalid;
}

export function clarkTitle(name: string, title: string, seat: string | null) {
  return name === unit && seat && title === office + seat ? name + ' ' + title : null;
}
const pages = new Set(Array.from({ length: pageCount }, (_, i) => pageUrl(i)));
export function clarkDistrict(row: DirectoryHolder) {
  const { name, seat } = row;
  return name &&
    seat &&
    /^[1-9]\d{2}$/u.test(seat) &&
    row.office_title === office + seat &&
    row.quote === quote(seat, name) &&
    holderName(name)?.full === name
    ? 'tiger:vtd:53011000' + seat
    : null;
}
export function clarkUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'state' | 'source_key'>[],
  today: string,
) {
  if (
    row.directory !== directory ||
    !pages.has(row.source_url) ||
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

export async function readClark(ctx: RunContext): Promise<DirectoryRead> {
  if (!inClallamTerm(ctx.today)) return invalid;
  const landing = await get(ctx, county);
  if (!Buffer.isBuffer(landing)) return landing;
  if (!currentClarkLinks(landing.toString('utf8'))) return invalid;
  const bytes = await get(ctx, book);
  if (!Buffer.isBuffer(bytes)) return bytes;
  const matches = await corroboration(bytes);
  if (!matches) return invalid;
  const entries: Entry[] = [];
  for (let i = 0; i < pageCount; i++) {
    const html = await get(ctx, pageUrl(i));
    if (!Buffer.isBuffer(html)) return html;
    const batch = clarkPage(html.toString('utf8'), i);
    if (!batch) return invalid;
    entries.push(...batch);
  }
  return clarkRoster(entries, matches, ctx.today);
}
