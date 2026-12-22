// The Democratic Party of McHenry County publishes a paginated directory of current
// Democratic precinct committeepersons. Keep only verified names and reviewed township
// precinct codes; drop all biographies, phones, emails and social links at parse time.
import { nameKey } from '@citizenrun/shared';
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

const directory = 'il-mchenry-democratic-committeepersons';
const baseUrl = 'https://www.mchenrydems.org/precinct_committeepersons_all';
const pageTitle = 'Precinct Committeepersons';
const unit = 'McHenry County Democratic Party';
const unitKey = 'party:IL:17111:democratic';
const role = 'Precinct Committeeperson, Precinct ';
const maxPages = 10;

export const MCHENRY_DEMOCRATIC_PCS: DirectorySource = {
  key: directory,
  state: 'IL',
  name: 'Precinct Committeepersons',
  publisher: 'Democratic Party of McHenry County',
  url: baseUrl,
  hosts: ['www.mchenrydems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.mchenrydems.org/privacy_policy',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat'],
  notes:
    'Current Democratic precinct committeeperson directory for McHenry County, Illinois. Keep only the 11 townships whose precinct counts match the 2020 voting district inventory and drop all contact or biography text.',
};

// The 11 McHenry County townships whose current precinct ranges match the 2020 VTD
// inventory 1-to-1. Dunham, Grafton, Greenwood, Richmond, Riley and Seneca added
// precincts after 2020 and are intentionally withheld.
const reviewedTownships = new Map<string, { readonly name: string; readonly count: number }>([
  ['ALD', { name: 'Alden', count: 1 }],
  ['ALG', { name: 'Algonquin', count: 68 }],
  ['BUR', { name: 'Burton', count: 3 }],
  ['CHE', { name: 'Chemung', count: 5 }],
  ['COR', { name: 'Coral', count: 3 }],
  ['DOR', { name: 'Dorr', count: 14 }],
  ['HAR', { name: 'Hartland', count: 2 }],
  ['HEB', { name: 'Hebron', count: 2 }],
  ['MAR', { name: 'Marengo', count: 4 }],
  ['MCH', { name: 'McHenry', count: 35 }],
  ['NUN', { name: 'Nunda', count: 29 }],
]);

const byTownshipName = new Map([...reviewedTownships.values()].map((t) => [t.name, t.count]));

const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|appointed|chair|tbd|none|test)\b/iu;

function seatFromCode(code: string): string | null {
  const m = /^([A-Z]{3})(\d{2})$/u.exec(code);
  if (!m?.[1] || !m[2]) return null;
  const twp = reviewedTownships.get(m[1]);
  const num = Number(m[2]);
  if (!twp || num < 1 || num > twp.count) return null;
  return `${twp.name} ${String(num)}`;
}

function supportedSeat(seat: string): boolean {
  const m = /^([A-Za-z]+) (\d{1,2})$/u.exec(seat);
  if (!m?.[1] || !m[2]) return false;
  const max = byTownshipName.get(m[1]);
  const num = Number(m[2]);
  return max !== undefined && num >= 1 && num <= max;
}

export function mchenryPeriod(day: string): boolean {
  return day >= '2026-04-07' && day < '2028-04-07' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export function mchenryTitle(unitName: string, title: string, seat: string | null): string | null {
  return unitName === unit && seat && supportedSeat(seat) && title === role + seat
    ? unitName + ' ' + title
    : null;
}

export function mchenryUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  if (
    row.directory !== directory ||
    row.source_url !== baseUrl ||
    row.unit_kind !== null ||
    row.unit_name !== unit ||
    row.term_start !== null ||
    row.term_end !== null ||
    !row.name ||
    !row.seat ||
    !row.office_title ||
    !mchenryTitle(row.unit_name, row.office_title, row.seat) ||
    !mchenryPeriod(today) ||
    !mchenryPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000)
  )
    return null;
  const [heading, code, printed, ...rest] = row.quote.split(' … ');
  if (
    rest.length ||
    heading !== pageTitle ||
    !code ||
    seatFromCode(code) !== row.seat ||
    !printed ||
    printed !== row.name ||
    unavailable.test(printed) ||
    !holderName(printed)
  )
    return null;
  const found = units.filter(
    (u) => u.source_key === unitKey && u.kind === 'party' && u.state === 'IL' && u.name === unit,
  );
  return found.length === 1 ? unitKey : null;
}

type ParsedPage = {
  readonly entries: readonly { readonly code: string; readonly name: string }[];
  readonly maxPage: number;
};

export function parseMcHenryPage(html: string): ParsedPage | 'refused' | null {
  const $ = load(html);
  if (words($('title').text()) !== pageTitle) return null;
  if (
    $('a[href]')
      .toArray()
      .some((a) => /\b(?:terms of use|terms and conditions|use policy)\b/iu.test($(a).text()))
  )
    return 'refused';

  const cards = $('.people-list .default-directory');
  if (cards.length === 0) return null;

  const entries: { readonly code: string; readonly name: string }[] = [];
  for (const el of cards.toArray()) {
    const card = $(el);
    const name = words(card.find('h4.headline a.linked-signup-name').first().text())
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"');
    const code = words(card.find('p b').first().text()).toUpperCase();
    entries.push({ code, name });
  }

  let discoveredMax = 1;
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href') ?? '';
    const m = /\/precinct_committeepersons_all\?page=(\d+)$/u.exec(href);
    if (m?.[1]) {
      const n = Number(m[1]);
      if (n > discoveredMax && n <= maxPages) discoveredMax = n;
    }
  }
  return { entries, maxPage: discoveredMax };
}

export function parseMcHenryPages(htmlPages: readonly string[], today: string): DirectoryRead {
  const invalid = { kind: 'format', directory, url: baseUrl } as const;
  if (!mchenryPeriod(today) || htmlPages.length === 0 || htmlPages.length > maxPages)
    return invalid;

  const rawEntries: { readonly code: string; readonly name: string }[] = [];
  for (const html of htmlPages) {
    const parsed = parseMcHenryPage(html);
    if (parsed === 'refused') return { kind: 'refused', directory, url: baseUrl, status: 200 };
    if (!parsed) return invalid;
    rawEntries.push(...parsed.entries);
  }

  const codeCounts = new Map<string, number>();
  for (const entry of rawEntries) {
    if (entry.code) codeCounts.set(entry.code, (codeCounts.get(entry.code) ?? 0) + 1);
  }

  const verified: { readonly row: DirectoryRow; readonly id: string }[] = [];
  let unread = 0;

  for (const entry of rawEntries) {
    const seat = seatFromCode(entry.code);
    if (!seat || codeCounts.get(entry.code) !== 1) {
      unread++;
      continue;
    }
    const holder = !unavailable.test(entry.name) ? holderName(entry.name) : null;
    const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
    if (!holder || !id || holder.full !== entry.name) {
      unread++;
      continue;
    }
    verified.push({
      id,
      row: directoryRow({
        directory,
        unit: { state: 'IL', kind: null, name: unit, county: 'McHenry County' },
        holder,
        seat,
        officeTitle: role + seat,
        party: 'democratic',
        readOn: today,
        sourceUrl: baseUrl,
        quote: [pageTitle, entry.code, entry.name].join(' … '),
      }),
    });
  }

  const nameCounts = new Map<string, number>();
  for (const item of verified) nameCounts.set(item.id, (nameCounts.get(item.id) ?? 0) + 1);
  const candidates: DirectoryRow[] = [];
  for (const item of verified) {
    if (nameCounts.get(item.id) === 1) candidates.push(item.row);
    else unread++;
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, htmlPages.length, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchPage(
  ctx: RunContext,
  url: string,
): Promise<{ readonly kind: 'ok'; readonly html: string } | DirectoryRead> {
  const maxBytes = 1_500_000;
  const parts: Uint8Array[] = [];
  let total = 0;
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'IL',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.length) > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(url, r));
  if (r.aborted || r.status !== 200 || r.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  return { kind: 'ok', html: Buffer.concat(parts).toString('utf8') };
}

export async function readMcHenryDemocraticPcs(ctx: RunContext): Promise<DirectoryRead> {
  if (!mchenryPeriod(ctx.today)) return { kind: 'not_found', directory, url: baseUrl };
  const first = await fetchPage(ctx, baseUrl);
  if ('directory' in first) return first;
  const parsedFirst = parseMcHenryPage(first.html);
  if (parsedFirst === 'refused') return { kind: 'refused', directory, url: baseUrl, status: 200 };
  if (!parsedFirst) return { kind: 'format', directory, url: baseUrl };

  const pages = [first.html];
  for (let page = 2; page <= parsedFirst.maxPage; page++) {
    const next = await fetchPage(ctx, `${baseUrl}?page=${String(page)}`);
    if ('directory' in next) return next;
    pages.push(next.html);
  }
  return parseMcHenryPages(pages, ctx.today);
}
