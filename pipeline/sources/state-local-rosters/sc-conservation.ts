// S.C. Code §§ 48-9-1220, 1230. Three elected commissioners serve staggered
// terms. November winners enter office on February 1. The two appointed
// commissioners and staff share the same table and are never included.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { scCounties, scDocument } from './sc-county.ts';
import {
  countsOf,
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

export const SC_DNR = { key: 'sc-dnr-conservation', url: 'https://www.dnr.sc.gov/conservation/' };
export const scDnrPeriod = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/u.test(day) &&
  day >= '2026-12-21' &&
  Number.isFinite(Date.parse(day)) &&
  new Date(day).toISOString().slice(0, 10) === day;
export const scDistricts = scCounties.map((county, i) => {
  const area = county.replace(/ County$/u, '');
  return {
    county,
    area,
    fips: String(45001 + 2 * i),
    heading: area + ' Conservation District',
    url: SC_DNR.url + 'districtsdnr/' + area.toLowerCase() + '.html',
  };
});
type District = (typeof scDistricts)[number];
const positions = new Set([
  'Commissioner',
  'Chair',
  'Chairman',
  'Chairperson',
  'Chairwoman',
  'Vice Chair',
  'Vice-Chair',
  'Vice Chairman',
  'Vice-Chairman',
  'Vice Chairperson',
  'Vice-Chairperson',
  'Vice Chairwoman',
  'Vice-Chairwoman',
  'Secretary',
  'Secretary/Treasurer',
  'Secretary-Treasurer',
  'Treasurer',
]);
const unsafe =
  /\b(?:retired|resigned|deceased|vacan\w*|candidate|elect|acting|interim|pending|unknown|staff|appointed|assistant|former|position|open|unfilled|district|office|commissioner|alternate|tbd)\b/iu;
const elected = /^01\/31\/(?:20)?(\d{2}) \(E\)$/u;

/**
 * True when an elected SC soil and water commissioner's `YYYY-01-31` term is active on `day`.
 * Four-year terms run February 1 through January 31 (S.C. Code § 48-9-1220).
 */
export function isActiveScDnrTermEnd(termEnd: string, day: string): boolean {
  if (!scDnrPeriod(day)) return false;
  const m = /^(\d{4})-01-31$/u.exec(termEnd);
  if (m === null) return false;
  const endYear = Number(m[1]);
  if (endYear % 2 !== 1 || endYear < 2025) return false;
  const startDay = `${String(endYear - 4)}-02-01`;
  return day >= startDay && day <= termEnd;
}

/** True for the two-seat cohort (2027, 2031, ...); false for the one-seat cohort (2029, 2033, ...). */
export function isScDnrTwoSeatCohort(termEnd: string): boolean {
  const endYear = Number(termEnd.slice(0, 4));
  return (endYear - 2027) % 4 === 0;
}

export function scDnrFact(d: District, day: string, quote: string) {
  const parts = quote.split(' | '),
    [heading, header, name, position, expires] = parts;
  const year = expires && elected.exec(expires)?.[1];
  const termEnd = year ? '20' + year + '-01-31' : null;
  if (
    !scDnrPeriod(day) ||
    parts.length !== 5 ||
    heading !== d.heading ||
    header !== 'Expiration of Term' ||
    !termEnd ||
    !isActiveScDnrTermEnd(termEnd, day) ||
    !name ||
    !position ||
    !positions.has(position) ||
    unsafe.test(name) ||
    !/^[\p{L}.'’"“”, -]+$/u.test(name) ||
    /,(?! (?:Jr\.?|Sr\.?|II|III|IV|V)$)/iu.test(name)
  )
    return null;
  const holder = holderName(name);
  if (!holder?.first || !holder.last || holder.full !== name || !nameKey(holder.first, holder.last))
    return null;
  const row = directoryRow({
    directory: SC_DNR.key,
    unit: { name: d.heading, state: 'SC', kind: 'special_district', county: d.county },
    officeTitle: 'Commissioner',
    role: position,
    selection: 'elected',
    holder,
    quote,
    readOn: day,
    sourceUrl: d.url,
    termEnd,
  });
  return rowCarriesContact(row) ? null : row;
}

export function scDnrIndex(html: string) {
  const $ = load(html);
  const links = $('a[href*="districtsdnr"]').toArray();
  return (
    links.length === scDistricts.length &&
    scDistricts.every(
      (d) =>
        links.filter((el) => {
          const href = $(el).attr('href');
          return (
            !!href &&
            words($(el).text()) === d.area &&
            URL.canParse(href, SC_DNR.url) &&
            new URL(href, SC_DNR.url).href === d.url
          );
        }).length === 1,
    )
  );
}

export function scDnrPage(html: string, d: District, day: string) {
  const $ = load(html),
    body = words($('body').text()),
    table = $('table'),
    lines = table.find('tr').toArray();
  const header = lines
    .slice(0, 2)
    .map((line) =>
      $(line)
        .children('td,th')
        .map((_, cell) => words($(cell).text()))
        .get()
        .join('|'),
    )
    .join('|');
  if (
    !scDnrPeriod(day) ||
    $('h1').length !== 1 ||
    words($('h1').text()) !== 'Soil and Water Conservation Districts' ||
    $('h2').length !== 1 ||
    words($('h2').text()) !== d.heading ||
    table.length !== 1 ||
    table.is('[hidden]') ||
    header !== 'Commissioners and Staff|Name|Position|Expiration of Term' ||
    !/\(E\) stands? for Elected\./u.test(body) ||
    !/\(A\) stands? for Appointed\./u.test(body)
  )
    return null;
  const rows: DirectoryRow[] = [],
    seen = new Set<string>();
  let early = 0,
    late = 0;
  for (const line of lines.slice(2)) {
    const cells = $(line).children('td,th'),
      name = words(cells.eq(0).text()),
      position = words(cells.eq(1).text()),
      expires = words(cells.eq(2).text());
    if (cells.length !== 3 || cells.is('[rowspan],[colspan]')) return null;
    // A repeated name can refer to an appointee or a staff member. Even
    // where only one occurrence has an elected marker, hold the district.
    const person = holderName(name);
    const identity = person && nameKey(person.first, person.last);
    if (identity && seen.has(identity)) return null;
    if (identity) seen.add(identity);
    if (!/\(E\)/u.test(expires)) continue;
    const year = elected.exec(expires)?.[1];
    const termEnd = year ? '20' + year + '-01-31' : null;
    if (!termEnd || !isActiveScDnrTermEnd(termEnd, day)) continue;
    if (isScDnrTwoSeatCohort(termEnd)) early++;
    else late++;
    if (early > 2 || late > 1) return null;
    if (cells.find('*').length || cells.is('[hidden]') || $(line).is('[hidden]')) continue;
    const row = scDnrFact(
      d,
      day,
      [d.heading, 'Expiration of Term', name, position, expires].join(' | '),
    );
    if (!row?.holder) continue;
    rows.push(row);
  }
  return rows;
}

export async function readScDnr(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = SC_DNR;
  if (!scDnrPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const decoder = new TextDecoder(),
    index = await scDocument(ctx, url, 250000);
  if (!(index instanceof Uint8Array)) return readFailure(directory, index);
  if (!scDnrIndex(decoder.decode(index))) return { kind: 'format', directory, url };
  const rows: DirectoryRow[] = [];
  for (const d of scDistricts) {
    const bytes = await scDocument(ctx, d.url, 250000);
    if (!(bytes instanceof Uint8Array)) return readFailure(directory, bytes);
    const group = scDnrPage(decoder.decode(bytes), d, ctx.today);
    if (group) rows.push(...group);
  }
  if (!rows.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1 + scDistricts.length, 0, scDistricts.length * 3 - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
