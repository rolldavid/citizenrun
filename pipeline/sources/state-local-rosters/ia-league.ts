// City clerks submit updates after elections and can amend the public register
// throughout the year. https://iowaleague.org/cities-in-iowa/updating-city-information/
// No member portal, mailing lists, personal contacts, or raw page cache.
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

export const IA_LEAGUE = 'https://iowaleague.org/cities-in-iowa/';
export const leagueDays = Array.from({ length: 7 }, (_, i) => 'ia-league-' + String(i));
export const isIaLeague = (id: string) => leagueDays.includes(id);
export const leagueGroup = (place: string) =>
  /^19\d{5}$/.test(place) ? leagueDays[Number(place.slice(-5)) % 7] : undefined;
// Hold at the start of the next regular election month (Iowa Code 376.1).
// The directory does not state individual terms or election outcomes.
export const leagueDay = (day: string) =>
  day >= '2026-12-20' && day < '2027-11-01'
    ? leagueDays[Math.floor(Date.parse(day) / 86400000) % 7]
    : undefined;
export type LeagueTarget = { city: string; county: string; place: string };
const profilePattern = /^https:\/\/iowaleague\.org\/cities\/[1-9]\d{0,5}\/$/;
export function leagueProfiles(html: string, targets: readonly LeagueTarget[]) {
  const $ = load(html);
  const table = $('table');
  const headers = table
    .find('thead th')
    .toArray()
    .map((e) => words($(e).text()));
  if (
    table.length !== 1 ||
    headers.length !== 6 ||
    headers.slice(0, 3).join('|') !== 'City|Organization|County'
  )
    return [];
  const chosen = new Map(targets.map((t) => [t.city, t]));
  if (chosen.size !== targets.length) return [];
  const used = new Set<string>(),
    seen = new Set<string>(),
    ambiguous = new Set<string>();
  const links: { target: LeagueTarget; url: string }[] = [];
  for (const tr of table.children('tbody').children('tr')) {
    const cells = $(tr).children('td'),
      city = words(cells.eq(0).text());
    const link = cells.eq(0).find('a');
    const path = link.attr('href') ?? '';
    if (seen.has(city)) ambiguous.add(city);
    seen.add(city);
    if (!/^\/cities\/[1-9]\d{0,5}$/.test(path) || link.length !== 1) continue;
    if (used.has(path)) return [];
    used.add(path);
    const target = chosen.get(city);
    if (
      !target ||
      cells.length !== 6 ||
      words(link.text()) !== city ||
      words(cells.eq(1).text()) !== city ||
      words(cells.eq(2).text()) !== target.county
    )
      continue;
    links.push({ target, url: 'https://iowaleague.org' + path + '/' });
  }
  return links.filter(({ target }) => !ambiguous.has(target.city));
}

const reject =
  /\b(?:interim|acting|former|elect|deputy|assistant|vacan\w*|pending|tbd|appointed|appointment|resigned|open|mayor|city|council|clerk|office|contact|email|address|phone|fax|manager|deceased|retired|unknown|none|unfilled|term|candidate|street|road|box|board|county)\b/i;
export function leagueFact(t: LeagueTarget, url: string, name: string, day: string) {
  const directory = leagueDay(day);
  const holder = holderName(name);
  if (
    !directory ||
    leagueGroup(t.place) !== directory ||
    !profilePattern.test(url) ||
    !holder ||
    holder.full !== name ||
    name.includes(',') ||
    reject.test(name)
  )
    return null;
  const row = directoryRow({
    directory,
    unit: { kind: 'city', state: 'IA', name: t.city, county: t.county },
    holder,
    officeTitle: 'Mayor',
    formOfGovernment: 'Mayor-council',
    readOn: day,
    sourceUrl: url,
    quote: [
      t.city,
      'City Officials',
      'Mayor',
      name,
      'Type of Government',
      'Mayor-council',
      'County',
      t.county,
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function leagueMayor(html: string, t: LeagueTarget, url: string, day: string) {
  const $ = load(html);
  const title = $('h1.city-title');
  const field = (label: string) => {
    const keys = $('div.group-col > strong').filter((_, e) => words($(e).text()) === label);
    return keys.length === 1 ? words(keys.next('p').text()) : '';
  };
  // Iowa Code 372.4 and 372.13(11). A mayor-council city can use
  // wards, so a plain list of council members cannot establish their seats.
  if (
    title.length !== 1 ||
    words(title.text()) !== t.city ||
    field('County') !== t.county ||
    field('Type of Government') !== 'Mayor-council'
  )
    return null;
  const headings = $('div.group-tbl-col > h4').filter(
    (_, e) => words($(e).text()) === 'City Officials',
  );
  if (headings.length !== 1 || headings.next('table').length !== 1) return null;
  const officials = headings.next('table').children('tbody').children('tr');
  const mayors = officials.filter((_, r) =>
    /\bmayor\b/i.test(words($(r).children().first().text())),
  );
  const cells = mayors.children('td');
  if (
    mayors.length !== 1 ||
    cells.length !== 2 ||
    cells.children().length ||
    words(cells.eq(0).text()) !== 'Mayor'
  )
    return null;
  return leagueFact(t, url, words(cells.eq(1).text()), day);
}

async function page(
  ctx: RunContext,
  directory: string,
  url: string,
): Promise<string | DirectoryRead | null> {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'IA',
      transientStream: true,
      maxBytes: 1_500_000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (
    result.kind === 'error' &&
    (result.status === 401 || result.status === 403 || result.status === 429)
  )
    return { kind: 'refused', directory, url, status: result.status };
  if (
    url !== IA_LEAGUE &&
    result.kind === 'error' &&
    (result.status === 404 ||
      result.status === 410 ||
      result.reason === 'network' ||
      result.reason === 'timeout')
  )
    return null;
  if (result.kind === 'disallowed' && result.reason === 'terms_unread')
    return { kind: 'refused', directory, url, status: null };
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.status !== 200 || result.aborted || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  return Buffer.concat(chunks).toString('utf8');
}
export async function readIaLeague(
  ctx: RunContext,
  targets: readonly LeagueTarget[],
): Promise<DirectoryRead> {
  const directory = leagueDay(ctx.today);
  if (!directory) return { kind: 'not_found', directory: 'ia-league-0', url: IA_LEAGUE };
  const due = targets.filter((t) => leagueGroup(t.place) === directory);
  const format = { kind: 'format', directory, url: IA_LEAGUE } as const;
  if (!due.length || due.length > 120 || new Set(due.map((t) => t.place)).size !== due.length)
    return format;
  const index = await page(ctx, directory, IA_LEAGUE);
  if (typeof index !== 'string') return index ?? format;
  const profiles = leagueProfiles(index, due);
  if (profiles.length < due.length / 2) return format;
  const rows: DirectoryRow[] = [],
    failed: string[] = [];
  let consecutive = 0;
  for (const { target, url } of profiles) {
    const body = await page(ctx, directory, url);
    if (typeof body !== 'string') {
      if (body) return body;
      if (++consecutive >= 3) return { kind: 'fetch_error', directory, url };
      failed.push(url);
      continue;
    }
    consecutive = 0;
    const row = leagueMayor(body, target, url, ctx.today);
    if (row) rows.push(row);
  }
  if (!rows.length || rows.length < profiles.length / 2) return format;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(
      rows,
      1 + profiles.length - failed.length,
      0,
      profiles.length - failed.length - rows.length,
    ),
    failed,
    refused: [],
    unreadLines: [],
  };
}
