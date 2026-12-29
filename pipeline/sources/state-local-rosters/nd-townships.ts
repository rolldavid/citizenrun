// County registers of serving officers after the March meeting. Never split the
// merged clerk-treasurer office (NDCC 58-05-02). The chairman is a supervisor
// (58-06-07), and the two blank-title rows under each chairman in McHenry County
// are the two remaining township supervisors (58-06-01).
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
} from './types.ts';
import type { DirectoryRead, DirectoryRow } from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

function countySource(fips: string) {
  return { fips, key: 'nd-' + fips + '-townships' };
}

export const ndTownships = [
  {
    ...countySource('38093'),
    county: 'Stutsman',
    url: 'https://www.stutsmancounty.gov/files/township-officers.pdf',
    heading: 'Stutsman County Township Officers 2026-2027',
  },
  {
    ...countySource('38049'),
    county: 'McHenry',
    url: 'https://www.mchenrycountynd.gov/boards/township-boards/',
    heading: 'McHenry County TOWNSHIP Officers List 2026-2027',
  },
] as const;
type Source = (typeof ndTownships)[number];
type Entry = { town: string; title: string; name: string; years: string };
type Line = readonly PdfItem[];

// Stop before any March 2027 township meeting (NDCC 58-04-01).
export function ndPeriod(day: string) {
  return day >= '2026-12-20' && day < '2027-03-01';
}

function cell(line: Line, x: number) {
  const found = line.filter((c) => c.x === x);
  return found.length === 1 ? (found[0]?.str ?? '') : '';
}

function stutsman(pages: readonly Line[]) {
  const [s] = ndTownships;
  const first = pages[0];
  if (
    !first?.some((i) => i.str === s.heading) ||
    cell(first, 33) !== 'TOWNSHIP' ||
    cell(first, 160) !== 'FULL NAME & POSITION' ||
    cell(first, 478) !== 'TERM'
  )
    return null;
  const entries: Entry[] = [];
  for (const page of pages) {
    const lines = new Map<number, PdfItem[]>();
    for (const item of page) {
      if (![8, 105, 471].includes(item.x)) continue;
      const row = lines.get(item.y) ?? [];
      row.push(item);
      lines.set(item.y, row);
    }
    for (const row of lines.values()) {
      const label = cell(row, 8),
        person = cell(row, 105);
      if (!label.endsWith(' Township')) return null;
      const parts = person.split(', ');
      const [first = '', second = '', third = ''] = parts;
      const hasSuffix = parts.length === 3 && /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(second);
      const rawTitle = hasSuffix ? third : parts.length === 2 ? second : '';
      const compound =
        /^(Chairman|Supervisor)(?:\s*\/\s*(?:Supervisor|Road Overseer|Weed Control|Fire Director|Zoning(?: Administrator)?))+$/iu.exec(
          rawTitle,
        );
      const title = compound?.[1]
        ? compound[1].toLowerCase() === 'chairman'
          ? 'Chairman'
          : 'Supervisor'
        : rawTitle;
      entries.push({
        town: label.slice(0, -9),
        name: hasSuffix ? first + ', ' + second : first,
        title,
        years: cell(row, 471),
      });
    }
  }
  return entries;
}

function mchenry(html: string) {
  const $ = load(html);
  const entries: Entry[] = [];
  let town = '',
    found = false;
  for (const tr of $('tr').toArray()) {
    const cells = $(tr).children('td,th');
    if (cells.find('tr').length) continue;
    const title = words(cells.eq(0).text()),
      name = words(cells.eq(1).text());
    if (cells.length === 3 && name === ndTownships[1].heading) {
      if (found) return null;
      found = true;
      continue;
    }
    if (!found) continue;
    if (cells.length !== 5) {
      town = '';
      continue;
    }
    if (!name) {
      town = title && !words(cells.slice(2).text()) ? title : '';
      continue;
    }
    if (town) entries.push({ town, title, name, years: '' });
  }
  return entries;
}

export function ndOfficer(s: Source, entry: Entry, day: string) {
  const { town, title, name, years } = entry;
  const pdf = s.county === 'Stutsman';
  const single = title === 'Clerk' || title === 'Treasurer';
  if (
    !ndPeriod(day) ||
    !town ||
    !/^[A-Za-z.' -]+$/.test(town) ||
    (!single && title !== 'Chairman' && title !== 'Supervisor')
  )
    return null;
  const term = pdf ? /^(202[456])-(202[789])$/.exec(years) : null;
  if (pdf && (!term || Number(term[2]) - Number(term[1]) !== (single ? 2 : 3))) return null;
  if (!pdf && years) return null;
  const holder = holderName(name);
  if (
    !holder?.first ||
    !holder.last ||
    holder.full !== name ||
    !/^[\p{L}.'’ -]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(name) ||
    /\b(?:county|township|clerk|chairman|supervisor|treasurer|assessor|vacant|interim|appointed|open|former|acting|vacancy|deceased|resigned|unknown|none|unfilled|unorganized)\b/i.test(
      name,
    )
  )
    return null;
  const quote = pdf
    ? [s.heading, town + ' Township', name + ', ' + title, years]
    : [s.heading, town, title, name];
  const row = directoryRow({
    directory: s.key,
    unit: { state: 'ND', kind: 'township', county: s.county, name: town },
    officeTitle: title,
    holder,
    termStart: term?.[1] ?? null,
    termEnd: term?.[2] ?? null,
    sourceUrl: s.url,
    readOn: day,
    quote: quote.join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function parseNdTownships(
  s: Source,
  data: string | readonly Line[],
  day: string,
): DirectoryRead {
  const { key: directory, url } = s;
  const bad = { kind: 'format', directory, url } as const;
  if (!ndPeriod(day)) return bad;
  const pdf = s.county === 'Stutsman';
  const entries =
    typeof data === 'string' ? (pdf ? null : mchenry(data)) : pdf ? stutsman(data) : null;
  if (!entries?.length) return bad;
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const k = entry.town.toLowerCase(),
      group = groups.get(k) ?? [];
    group.push(entry);
    groups.set(k, group);
  }
  const rows: DirectoryRow[] = [];
  for (const group of groups.values()) {
    const chairIdx = !pdf ? group.findIndex((e) => e.title === 'Chairman') : -1;
    const resolvedGroup =
      !pdf && chairIdx >= 0
        ? group.map((e, idx) =>
            e.title === '' && idx > chairIdx ? { ...e, title: 'Supervisor' } : e,
          )
        : group;
    const named = resolvedGroup.map((e) => ndOfficer(s, e, day)).filter((r) => r !== null);
    if (
      new Set(named.map((r) => nameKey(r.holder?.first ?? null, r.holder?.last ?? null))).size !==
      named.length
    )
      continue;
    // Keep clear per-role rows with strict capacity caps (at most one chair,
    // three supervisors in Stutsman or one named chair in McHenry, one clerk,
    // one treasurer). Never split a merged Clerk/Treasurer office (NDCC 58-05-02).
    const rawChairs = group.filter((e) => e.title === 'Chairman').length;
    const rawBoard = group.filter(
      (e) => e.title === 'Chairman' || (pdf && e.title === 'Supervisor'),
    ).length;
    const rawClerks = group.filter((e) => e.title === 'Clerk').length;
    const rawTreasurers = group.filter((e) => e.title === 'Treasurer').length;
    const allowBoard = rawChairs <= 1 && rawBoard <= (pdf ? 3 : 1);
    const allowClerk = rawClerks === 1;
    const allowTreasurer = rawTreasurers === 1;
    for (const row of named) {
      if (row.officeTitle === 'Chairman' || row.officeTitle === 'Supervisor') {
        if (allowBoard) rows.push(row);
      } else if (row.officeTitle === 'Clerk') {
        if (allowClerk) rows.push(row);
      } else if (row.officeTitle === 'Treasurer') {
        if (allowTreasurer) rows.push(row);
      }
    }
  }
  if (!rows.length) return bad;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, entries.length - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readNdTownships(ctx: RunContext, s: Source): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!ndTownships.includes(s) || !ndPeriod(ctx.today))
    return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'ND',
      maxBytes: 2_000_000,
      followRedirect: () => false,
      transientStream: true,
    },
    async (body) => {
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return readFailure(directory, failureOf(url, response));
  if (response.aborted || response.status !== 200 || response.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  const bytes = Buffer.concat(chunks);
  try {
    const data = bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))
      ? await pdfItems(bytes)
      : bytes.toString('utf8');
    return parseNdTownships(s, data, ctx.today);
  } catch {
    return { kind: 'format', directory, url };
  }
}
