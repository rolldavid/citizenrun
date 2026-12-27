// West Virginia Judiciary public information pages, never a case search.
// The three distinct headings separate judges, magistrates and office staff.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

const root = 'https://www.courtswv.gov/public-resources/court-information-county/';
export const WV_COURTS = { key: 'wv-county-courts', url: root + 'county-map' };
// FIPS order, independently checked against all 55 current map links.
const counties =
  'Barbour Berkeley Boone Braxton Brooke Cabell Calhoun Clay Doddridge Fayette Gilmer Grant Greenbrier Hampshire Hancock Hardy Harrison Jackson Jefferson Kanawha Lewis Lincoln Logan McDowell Marion Marshall Mason Mercer Mineral Mingo Monongalia Monroe Morgan Nicholas Ohio Pendleton Pleasants Pocahontas Preston Putnam Raleigh Randolph Ritchie Roane Summers Taylor Tucker Tyler Upshur Wayne Webster Wetzel Wirt Wood Wyoming'.split(
    ' ',
  );
export const wvPages = counties.map((county, i) => ({
  county,
  fips: String(54001 + 2 * i),
  url: root + county.toLowerCase() + '_county',
}));
export type WvPage = (typeof wvPages)[number];
// The next regular magistrate election is in 2028, family and circuit
// in 2032. Review before the first of those cycles.
export const wvPeriod = (day: string) => day >= '2026-12-20' && day < '2028-01-01';
export const courts = ['Circuit Court', 'Family Court', 'Magistrate Court'] as const;
export type WvCourt = (typeof courts)[number];
export function wvIndex(html: string) {
  const $ = load(html),
    urls = new Set<string>();
  for (const el of $('main [href]').toArray()) {
    const link = URL.parse($(el).attr('href') ?? '', WV_COURTS.url);
    if (link?.href.startsWith(root) && link.href.endsWith('_county')) urls.add(link.href);
  }
  return urls.size === 55 && wvPages.every((p) => urls.has(p.url));
}
const suffix = (court: WvCourt) =>
  court === 'Family Court' ? 'Family Court Circuit' : 'Judicial Circuit';
export const circuitKey = (name: string) => name.toLowerCase().replace(/-/g, ' ');
export function wvMember(
  page: WvPage,
  court: WvCourt,
  area: string | null,
  full: string,
  day: string,
) {
  const p = holderName(full);
  if (
    !wvPeriod(day) ||
    !p?.first ||
    !p.last ||
    p.full !== full ||
    !nameKey(p.first, p.last) ||
    !/^[\p{L} .’'“”"-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(full) ||
    /\b(?:senior|assigned|retir\w*|emeritus|vacan\w*|prior|acting|interim|temporary|former|deceased|resigned|pending|judge|magistrate|clerk|counsel|administrative|court|district|president|honorable|office|staff|tbd|unknown|contact|candidate|elect|bailiff|assistant|probation|pro tem|chief)\b/iu.test(
      full,
    )
  )
    return null;
  if (
    court === 'Magistrate Court'
      ? area !== null
      : !area || !area.endsWith(' ' + suffix(court)) || !/^[A-Za-z -]+$/.test(area)
  )
    return null;
  const title = court === 'Magistrate Court' ? 'Magistrate' : 'Judge';
  const row = directoryRow({
    directory: WV_COURTS.key,
    unit: { state: 'WV', name: page.county, kind: 'county', county: null },
    officeTitle: title,
    bodyName: court,
    seat: area,
    holder: p,
    readOn: day,
    sourceUrl: page.url,
    quote: [page.county + ' County', area, court, title + ' ' + full].filter(Boolean).join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}
export function wvCourtRows(html: string, page: WvPage, day: string) {
  const $ = load(html, { sourceCodeLocationInfo: true }),
    main = $('main');
  if (!wvPeriod(day) || main.length !== 1 || !main[0]?.sourceCodeLocation?.endTag) return null;
  const title = main
    .find('h3')
    .filter((_, e) => words($(e).text()).toUpperCase() === page.county.toUpperCase() + ' COUNTY');
  if (title.length !== 1) return null;
  const names = title
    .parent()
    .find('p strong')
    .map((_, e) => words($(e).text()))
    .get();
  const rows: DirectoryRow[] = [];
  for (const court of courts) {
    const cards = main
      .find('.accordion-item')
      .filter((_, e) => words($(e).children('h2').text()) === court)
      .toArray();
    if (!cards.length || cards.some((card) => $(card).find('[hidden],[aria-hidden=true]').length))
      continue;
    const areas = names.filter((s) => s.endsWith(' ' + suffix(court)));
    const area = court !== 'Magistrate Court' && areas.length === 1 ? (areas[0] ?? null) : null;
    const prefix = court === 'Magistrate Court' ? 'Magistrate ' : 'Judge ';
    const parsedCards: Map<string, DirectoryRow>[] = [];
    for (const card of cards) {
      const members = new Map<string, DirectoryRow>();
      const ambiguous = new Set<string>();
      for (const el of $(card).find('strong').toArray()) {
        const text = words($(el).text());
        if (!text.startsWith(prefix)) continue;
        const normalized = text
          .slice(prefix.length)
          .replace(/,(?=(?:Jr\.?|Sr\.?|II|III|IV|V)$)/iu, ', ');
        const row = wvMember(page, court, area, normalized, day);
        const key = row?.holder && nameKey(row.holder.first, row.holder.last);
        if (!row?.holder || !key) continue;
        const existing = members.get(key);
        if (existing) {
          if (existing.holder?.full !== row.holder.full) {
            ambiguous.add(key);
            members.delete(key);
          }
          continue;
        }
        if (!ambiguous.has(key)) members.set(key, row);
      }
      parsedCards.push(members);
    }
    const firstCard = parsedCards[0];
    if (!firstCard || !firstCard.size) continue;
    const allAgree = parsedCards.every(
      (card) =>
        card.size === firstCard.size &&
        [...firstCard.entries()].every(([k, r]) => card.get(k)?.holder?.full === r.holder?.full),
    );
    if (!allAgree) continue;
    rows.push(...firstCard.values());
  }
  return rows;
}

async function get(ctx: RunContext, url: string) {
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'WV',
      maxBytes: 1_000_000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return failureOf(url, response);
  if (response.aborted || response.status !== 200 || response.finalUrl !== url)
    return { kind: 'fetch_error', url } as const;
  return Buffer.concat(chunks).toString('utf8');
}
export async function readWvCourts(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = WV_COURTS;
  if (!wvPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const index = await get(ctx, url);
  if (typeof index !== 'string') return readFailure(directory, index);
  if (!wvIndex(index)) return { kind: 'format', directory, url };
  const rows: DirectoryRow[] = [];
  const failed: string[] = [];
  const stop = Date.now() + 10 * 60 * 1000;
  for (const page of wvPages) {
    if (Date.now() >= stop) return { kind: 'deferred', directory };
    const html = await get(ctx, page.url);
    if (typeof html !== 'string') {
      if (html.kind !== 'fetch_error' || failed.length >= 2) return readFailure(directory, html);
      failed.push(page.url);
      continue;
    }
    const group = wvCourtRows(html, page, ctx.today);
    if (!group?.length) failed.push(page.url);
    else rows.push(...group);
  }
  if (rows.length < 150) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 56, 0, failed.length),
    refused: [],
    failed,
    unreadLines: [],
  };
}
