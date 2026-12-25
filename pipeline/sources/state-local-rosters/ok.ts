// County sites from the public list at https://www.okcounties.org/?countyList=.
// The State Election Board roster supplies a second check, never current
// service on its own. Exclude sites whose individual terms need review.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  words,
  failureOf,
  readFailure,
  holderName,
  type DirectoryRow,
  type DirectoryRead,
  type FetchFailure,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

const source = 'https://oklahoma.gov/content/dam/ok/en/elections/rosters/officer-roster-2024.pdf';
const digest = 'f8e6d97e5a40e13b3d03e4cce6fb75747e6276e1287950bb64890dbbbcb965d3';
export const okCounties = (
  [
    ['40003', 'Alfalfa County'],
    ['40007', 'Beaver County'],
    ['40009', 'Beckham County'],
    ['40011', 'Blaine County'],
    ['40013', 'Bryan County'],
    ['40021', 'Cherokee County'],
    ['40029', 'Coal County'],
    ['40039', 'Custer County'],
    ['40041', 'Delaware County'],
    ['40053', 'Grant County'],
    ['40055', 'Greer County'],
    ['40067', 'Jefferson County'],
    ['40069', 'Johnston County'],
    ['40073', 'Kingfisher County'],
    ['40077', 'Latimer County'],
    ['40085', 'Love County'],
    ['40089', 'McCurtain County'],
    ['40091', 'McIntosh County'],
    ['40095', 'Marshall County'],
    ['40097', 'Mayes County'],
    ['40101', 'Muskogee County'],
    ['40113', 'Osage County'],
    ['40121', 'Pittsburg County'],
    ['40135', 'Sequoyah County'],
    ['40139', 'Texas County'],
    ['40141', 'Tillman County'],
    ['40153', 'Woodward County'],
  ] as const
).map(([fips, county]) => ({
  fips,
  county,
  key: 'ok-' + fips + '-officials',
  url: 'https://' + county.replace(/ County$/u, '').toLowerCase() + '.okcounties.org/',
}));
export type OkCounty = (typeof okCounties)[number];
const roles = new Map([
  ['Court Clerk -', 'Court Clerk'],
  ['Clerk -', 'County Clerk'],
  ['Sheriff -', 'County Sheriff'],
  ['Treasurer -', 'County Treasurer'],
  ['Assessor -', 'County Assessor'],
  ['District 1 -', 'Commissioner District 1'],
  ['District 2 -', 'Commissioner District 2'],
  ['District 3 -', 'Commissioner District 3'],
]);
const titles = new Set(roles.values());
export function okCardRole(site: OkCounty, title: string) {
  // Woodward's card and office link both use the unprefixed title.
  return site.fips === '40153' && title === 'Assessor' ? 'County Assessor' : title;
}
// The four-year cycles in 19 O.S. § 131(A)-(C) match the templates in
// data/templates/ok/counties.yaml. County treasurers serve to July (stop 2027-07-01);
// other 2026-cycle county officers serve through 2027-01-03 before the first Monday in January.
export function okCurrent(title: string, day: string) {
  if (!titles.has(title) || day < '2026-12-20') return false;
  if (
    ['County Clerk', 'Court Clerk', 'County Sheriff', 'Commissioner District 2'].includes(title)
  ) {
    return day < '2029-01-01';
  }
  if (title === 'County Treasurer') {
    return day <= '2027-07-01';
  }
  return day <= '2027-01-03';
}
export function okOfficer(value: string) {
  if (
    /\b(?:office|county|vacant|vacancy|acting|elect|interim|commissioner|clerk|judge|district|sheriff|retired|deputy|temporary|pending|unknown|tbd|resigned|former|contact|treasurer|assessor)\b/iu.test(
      value,
    )
  )
    return null;
  const person = holderName(value);
  return person?.first && person.last && person.full === value ? person : null;
}
export function okQuote(county: string, title: string, name: string, party?: string | null) {
  return [county, name, title, ...(party ? [`(${party})`] : [])].join(' … ');
}
const norm = (s: string) => words(s).replaceAll('’', "'").toLowerCase();
type BookEntry = { readonly name: string; readonly party: string | null };
type Book = ReadonlyMap<string, BookEntry | string | null>;
export function okPrinted(pages: readonly (readonly PdfItem[])[]) {
  const index = new Map<string, BookEntry | null>();
  const counties = new Set<string>();
  for (const page of pages) {
    let county: string | null = null;
    let commissioners = false;
    for (const t of [...page].sort((a, b) => b.y - a.y)) {
      if (t.x === 72 && t.str.endsWith(' County')) {
        if (counties.has(t.str)) return null;
        counties.add(t.str);
        county = t.str;
        commissioners = false;
        continue;
      }
      if (!county) continue;
      if (t.x === 72 && t.str === 'Commissioners:') {
        commissioners = true;
        continue;
      }
      const role = roles.get(t.str);
      if (
        !role ||
        t.x !== (commissioners ? 93 : 72) ||
        role.startsWith('Commissioner ') !== commissioners
      )
        continue;
      const cells = page
        .filter((i) => i.x > t.x && i.x < 312 && Math.abs(t.y - i.y) <= 1)
        .sort((a, b) => a.x - b.x);
      const label = cells[0]?.str;
      const key = county + '|' + role;
      const partyCode = /^,\s*([RDIL])(?:,|\s|$)/u.exec(cells[1]?.str ?? '')?.[1] ?? null;
      index.set(
        key,
        !index.has(key) &&
          cells.length === 2 &&
          cells[1]?.str.startsWith(', ') &&
          label &&
          okOfficer(label)
          ? { name: label, party: partyCode }
          : null,
      );
    }
  }
  return { index, counties };
}
export function okCards(html: string, site: OkCounty, book: Book, today: string): DirectoryRead {
  const { key: directory, url, county } = site;
  const $ = load(html);
  const invalid = { kind: 'format', directory, url } as const;
  if (
    $('a')
      .toArray()
      .some((e) =>
        /\b(?:terms|conditions|disclaimer|use policy)\b/iu.test(
          $(e).text() + ' ' + ($(e).attr('href') ?? ''),
        ),
      )
  )
    return { kind: 'terms_refused', directory, sentence: 'County use policy requires review.' };
  const footer = $('.footer-logo > .tagline');
  const box = $('.card').filter(
    (_, e) => words($(e).children('h3.title_page').text()) === 'Meet the County Officials',
  );
  if (footer.length !== 1 || norm(footer.text()) !== norm(county) || box.length !== 1)
    return invalid;
  const seen = new Set<string>();
  const records: DirectoryRow[] = [];
  for (const el of box.find('.personnel__content').toArray()) {
    const role = $(el).children('.personnel__office');
    if (role.length !== 1) return invalid;
    const title = words(role.text());
    const canonical = okCardRole(site, title);
    if (!titles.has(canonical)) continue;
    if (seen.has(canonical)) return invalid;
    seen.add(canonical);
    if (!okCurrent(canonical, today)) continue;
    const target = $(el).closest('a').attr('href');
    const path = '/offices/' + title.toLowerCase().replaceAll(' ', '-');
    if (target !== path && target !== url.slice(0, -1) + path) continue;
    const label = $(el).children('.personnel__name');
    const entry = book.get(county + '|' + canonical);
    const stated = typeof entry === 'string' ? entry : (entry?.name ?? null);
    const statedParty = typeof entry === 'string' ? null : (entry?.party ?? null);
    if (label.length !== 1 || !stated) continue;
    const holder = okOfficer(words(label.text()));
    if (!holder || norm(holder.full) !== norm(stated)) continue;
    records.push(
      directoryRow({
        directory,
        unit: { state: 'OK', name: county, kind: 'county', county: null },
        officeTitle: title,
        seat: title.startsWith('Commissioner ') ? title.slice('Commissioner '.length) : null,
        holder,
        party: statedParty,
        sourceUrl: url,
        readOn: today,
        quote: okQuote(county, title, holder.full, statedParty),
      }),
    );
  }
  // Kingfisher's official cards omit the sheriff. Never fill the missing
  // office from the election roster or accept other incomplete layouts.
  const seven = site.fips === '40073' && !seen.has('County Sheriff') && seen.size === 7;
  if (!seven && seen.size !== titles.size) return invalid;
  const { rows, droppedContact } = cleanRows(records);
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, seen.size - rows.length),
    unreadLines: [],
    failed: [],
    refused: [],
  };
}
async function download(ctx: RunContext, url: string): Promise<Buffer | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'OK',
      class: 'adapter',
      transientStream: true,
      maxBytes: 700_000,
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
  if (r.kind !== 'streamed') return failureOf(url, r);
  if (r.status !== 200 || r.finalUrl !== url || r.aborted) return { kind: 'fetch_error', url };
  return Buffer.concat(chunks);
}
async function readBook(ctx: RunContext) {
  const bytes = await download(ctx, source);
  if (!Buffer.isBuffer(bytes)) return bytes;
  if (createHash('sha256').update(bytes).digest('hex') !== digest) return null;
  const printed = okPrinted((await pdfItems(bytes)).slice(23, 43));
  return printed?.counties.size === 77 ? printed : null;
}
// One index per run. Each county has its own refresh, refusal and retry.
const books = new WeakMap<RunContext, ReturnType<typeof readBook>>();
export async function readOklahoma(ctx: RunContext, site: OkCounty): Promise<DirectoryRead> {
  const directory = site.key;
  if (!okCurrent('County Clerk', ctx.today)) return { kind: 'not_found', directory, url: site.url };
  const pending = books.get(ctx) ?? readBook(ctx);
  books.set(ctx, pending);
  const result = await pending;
  if (!result || (!('kind' in result) && !result.counties.has(site.county)))
    return { kind: 'format', directory, url: source };
  if ('kind' in result) return readFailure(directory, result);
  const bytes = await download(ctx, site.url);
  if (!Buffer.isBuffer(bytes)) return readFailure(directory, bytes);
  return okCards(bytes.toString('utf8'), site, result.index, ctx.today);
}
