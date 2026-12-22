// Henry County Board of Elections publishes the current Democratic and
// Republican central committee precinct members in official HTML tables.
// Only the precinct label and member name are read; address and phone columns are dropped.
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

const directory = 'oh-henry-central-committee';
const indexUrl = 'https://www.henrycountyohio.gov/299/Central-Committees';
const role = 'County Central Committee Member, Precinct ';

export const HENRY_OH_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'OH',
  name: 'Central Committees',
  publisher: 'Henry County Board of Elections',
  url: indexUrl,
  hosts: ['www.henrycountyohio.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.henrycountyohio.gov/privacy',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat'],
  notes:
    'Current Democratic and Republican central committee precinct rosters published by the Henry County Board of Elections. Drop address and phone columns at parse time and require the complete 23-precinct county set.',
};

type PartyKey = 'democratic' | 'republican';
export const henryPages: readonly {
  readonly key: PartyKey;
  readonly label: string;
  readonly url: string;
  readonly heading: string;
  readonly unit: string;
  readonly unitKey: string;
  readonly firstCol: string;
}[] = [
  {
    key: 'democratic',
    label: 'Democratic',
    url: 'https://www.henrycountyohio.gov/300/Democratic-Central-Committee',
    heading: 'Democratic Central Committee',
    unit: 'Henry County Democratic Party',
    unitKey: 'party:OH:39069:democratic',
    firstCol: 'Precinct',
  },
  {
    key: 'republican',
    label: 'Republican',
    url: 'https://www.henrycountyohio.gov/301/Republican-Central-Committee',
    heading: 'Republican Central Committee',
    unit: 'Henry County Republican Party',
    unitKey: 'party:OH:39069:republican',
    firstCol: 'Ward',
  },
];

// Complete 23-precinct register matching the 2020 voting district inventory (precincts 1-23).
const precincts = new Map<string, { readonly seat: string; readonly district: string }>([
  ['Napoleon - Precinct 1', { seat: 'NAPOLEON CITY 1.0', district: 'tiger:vtd:39069035AAA' }],
  ['Napoleon - Precinct 2', { seat: 'NAPOLEON CITY 2.0', district: 'tiger:vtd:39069035AAB' }],
  ['Napoleon - Precinct 3', { seat: 'NAPOLEON CITY 3.0', district: 'tiger:vtd:39069035AAC' }],
  ['Napoleon - Precinct 4', { seat: 'NAPOLEON CITY 4.0', district: 'tiger:vtd:39069035AAE' }],
  ['Napoleon - Precinct 5', { seat: 'NAPOLEON CITY 5.0', district: 'tiger:vtd:39069035AAH' }],
  ['Napoleon - Precinct 6', { seat: 'NAPOLEON CITY 6.0', district: 'tiger:vtd:39069035AAI' }],
  ['Deshler - Precinct 7', { seat: 'DESHLER VILLAGE 7.0', district: 'tiger:vtd:39069035AAL' }],
  ['Bartlow Township - Precinct 8', { seat: 'BARTLOW TWP 8.0', district: 'tiger:vtd:39069035AAJ' }],
  ['Damascus - Precinct 9', { seat: 'MCCLURE VILL 09.0', district: 'tiger:vtd:39069035AAK' }],
  [
    'Flatrock Township - Precinct 10',
    { seat: 'FLORIDA VILL 10.0', district: 'tiger:vtd:39069035AAO' },
  ],
  [
    'Freedom Township - Precinct 11',
    { seat: 'FREEDOM TWP 11.0', district: 'tiger:vtd:39069035AAP' },
  ],
  [
    'Harrison Township - Precinct 12',
    { seat: 'HARRISON TWP 12.0', district: 'tiger:vtd:39069035AAQ' },
  ],
  [
    'Liberty Village - Precinct 13',
    { seat: 'LIBERTY CENTER VILLAGE 13', district: 'tiger:vtd:39069035AAV' },
  ],
  [
    'Liberty Township - Precinct 14',
    { seat: 'LIBERTY TWP 14.0', district: 'tiger:vtd:39069035AAT' },
  ],
  [
    'Marion Township Hamler - Precinct 15',
    { seat: 'HAMLER VILL 15.0', district: 'tiger:vtd:39069035AAW' },
  ],
  [
    'Monroe Township - Precinct 16',
    { seat: 'MALINTA VILL MONROE TWP 16.0', district: 'tiger:vtd:39069035AAY' },
  ],
  [
    'Napoleon Township - Precinct 17',
    { seat: 'NAPOLEON EAST TWP 17.0', district: 'tiger:vtd:39069035ABA' },
  ],
  [
    'Napoleon Township - Precinct 18',
    { seat: 'NAPOLEON WEST TWP 18.0', district: 'tiger:vtd:39069035ABB' },
  ],
  ['Holgate - Precinct 19', { seat: 'HOLGATE VILLAGE 19.0', district: 'tiger:vtd:39069035AAS' }],
  [
    'Pleasant Township New Bavaria - Precinct 20',
    { seat: 'PLEASANT TWP 20.0', district: 'tiger:vtd:39069035ABC' },
  ],
  [
    'Richfield Township - Precinct 21',
    { seat: 'RICHFIELD TWP 21.0', district: 'tiger:vtd:39069035ABD' },
  ],
  ['Ridgeville - Precinct 22', { seat: 'RIDGEVILLE TWP 22.0', district: 'tiger:vtd:39069035ABE' }],
  [
    'Washington Township - Precinct 23',
    { seat: 'WASHINGTON TWP 23.0', district: 'tiger:vtd:39069035ABF' },
  ],
]);

const bySeat = new Map([...precincts.values()].map((p) => [p.seat, p.district]));

const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|appointed|tbd|none)\b/iu;

function normalizeName(raw: string): string {
  return words(raw.replaceAll('\u00a0', ' ')).replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"');
}

export function henryPeriod(day: string): boolean {
  return day >= '2026-05-06' && day < '2028-05-06' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export function henryTitle(unit: string, title: string, seat: string | null): string | null {
  const config = henryPages.find((c) => c.unit === unit);
  return config && seat && bySeat.has(seat) && title === role + seat ? unit + ' ' + title : null;
}

export function henryDistrict(row: DirectoryHolder): string | null {
  const config = henryPages.find((c) => c.unit === row.unit_name);
  if (!config || !row.seat || row.office_title !== role + row.seat || !row.name) return null;
  const [heading, rawLabel, printed, ...rest] = row.quote.split(' … ');
  if (rest.length || heading !== config.heading || !rawLabel || !printed) return null;
  const target = precincts.get(words(rawLabel.replaceAll('\u00a0', ' ')));
  if (!target || target.seat !== row.seat) return null;
  const cleaned = normalizeName(printed);
  if (cleaned !== row.name || unavailable.test(cleaned) || !holderName(cleaned)) return null;
  return target.district;
}

export function henryUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  const config = henryPages.find((c) => c.unit === row.unit_name);
  if (
    !config ||
    row.directory !== directory ||
    row.source_url !== config.url ||
    row.unit_kind !== null ||
    row.term_start !== null ||
    row.term_end !== null ||
    !henryPeriod(today) ||
    !henryPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000) ||
    !henryDistrict(row)
  )
    return null;
  const found = units.filter(
    (u) =>
      u.source_key === config.unitKey &&
      u.kind === 'party' &&
      u.state === 'OH' &&
      u.name === config.unit,
  );
  return found.length === 1 ? config.unitKey : null;
}

export function parseHenryPage(
  page: (typeof henryPages)[number],
  html: string,
  today: string,
): { readonly rows: readonly DirectoryRow[]; readonly unread: number } | 'refused' | null {
  if (!henryPeriod(today)) return null;
  const $ = load(html);
  const titleText = words($('title').first().text());
  if (titleText !== page.heading + ' | Henry County, OH') return null;
  if (
    $('a[href]')
      .toArray()
      .some((a) => /\b(?:terms of use|terms and conditions|use policy)\b/iu.test($(a).text()))
  )
    return 'refused';

  const headings = $('h2,h3').filter((_, el) => words($(el).text()) === 'Precinct Members');
  if (headings.length !== 1) return null;
  const table = headings.first().nextAll('table').first();
  if (table.length !== 1) return null;

  const headerCells = table
    .find('thead tr')
    .first()
    .children('th,td')
    .toArray()
    .map((c) => words($(c).text()));
  if (headerCells.length !== 4 || headerCells[0] !== page.firstCol || headerCells[1] !== 'Name')
    return null;

  const trs = table.find('tbody tr').toArray();
  if (trs.length !== precincts.size) return null;

  const seen = new Set<string>();
  const entries: { readonly row: DirectoryRow; readonly id: string }[] = [];
  let unread = 0;

  for (const tr of trs) {
    const cells = $(tr).children('td,th');
    if (cells.length !== 4) return null;
    // Read only precinct and name columns; ignore address and phone columns completely.
    const rawLabel = words(cells.eq(0).text().replaceAll('\u00a0', ' '));
    const rawName = normalizeName(cells.eq(1).text());
    const target = precincts.get(rawLabel);
    if (!target || seen.has(target.seat)) return null;
    seen.add(target.seat);

    const holder = !unavailable.test(rawName) ? holderName(rawName) : null;
    const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
    if (!holder || !id) {
      unread++;
      continue;
    }
    entries.push({
      id,
      row: directoryRow({
        directory,
        unit: { state: 'OH', kind: null, name: page.unit, county: 'Henry County' },
        holder: { ...holder, full: rawName },
        seat: target.seat,
        officeTitle: role + target.seat,
        party: page.key,
        readOn: today,
        sourceUrl: page.url,
        quote: [page.heading, rawLabel, rawName].join(' … '),
      }),
    });
  }
  if (seen.size !== precincts.size) return null;

  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
  const rows: DirectoryRow[] = [];
  for (const entry of entries) {
    if (counts.get(entry.id) === 1) rows.push(entry.row);
    else unread++;
  }
  return { rows, unread };
}

export function combineHenryPages(
  pages: readonly {
    readonly page: (typeof henryPages)[number];
    readonly html: string;
  }[],
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory, url: indexUrl } as const;
  if (pages.length !== henryPages.length) return invalid;
  const candidates: DirectoryRow[] = [];
  let unread = 0;
  for (const item of pages) {
    const parsed = parseHenryPage(item.page, item.html, today);
    if (parsed === 'refused')
      return { kind: 'refused', directory, url: item.page.url, status: 200 };
    if (!parsed) return invalid;
    candidates.push(...parsed.rows);
    unread += parsed.unread;
  }
  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, pages.length, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readHenryCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!henryPeriod(ctx.today)) return { kind: 'not_found', directory, url: indexUrl };
  const fetched: { readonly page: (typeof henryPages)[number]; readonly html: string }[] = [];
  for (const page of henryPages) {
    const maxBytes = 1_500_000;
    const parts: Uint8Array[] = [];
    let total = 0;
    const r = await ctx.fetcher.stream(
      {
        url: page.url,
        state: 'OH',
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
    if (r.kind !== 'streamed') return readFailure(directory, failureOf(page.url, r));
    if (r.aborted || r.status !== 200 || r.finalUrl !== page.url)
      return { kind: 'fetch_error', directory, url: page.url };
    fetched.push({ page, html: Buffer.concat(parts).toString('utf8') });
  }
  return combineHenryPages(fetched, ctx.today);
}
