// These are county registers of serving officers. Read only the specified columns,
// in memory. The Secretary of State's separate site is never requested.
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryRead, DirectoryRow } from './types.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
} from './types.ts';
import { norman, polk, registerYear } from './mn-registers.ts';
import { pdfItems, type PdfItem, type PdfItemsReader } from './va.ts';

function townshipSource<F extends string>(fips: F) {
  return ('mn-' + fips + '-townships') as `mn-${F}-townships`;
}
export const mnTownships = [
  {
    key: townshipSource('27097'),
    county: 'Morrison',
    fips: '27097',
    url: 'https://www.morrisoncountymn.gov/DocumentCenter/View/1146/2026-Elected-Officials',
  },
  {
    key: townshipSource('27099'),
    county: 'Mower',
    fips: '27099',
    url: 'https://www.co.mower.mn.us/DocumentCenter/View/4434/Township-Officials-2026',
  },
  {
    key: townshipSource('27149'),
    county: 'Stevens',
    fips: '27149',
    url: 'https://www.stevenscountymn.gov/DocumentCenter/View/5016/2026-Township-and-City-Officers-list-PDF',
  },
  {
    key: townshipSource('27107'),
    county: 'Norman',
    fips: '27107',
    url: 'https://cms8.revize.com/revize/normancounty/Documents%20Center/Department/Township%20Officers.pdf',
  },
  {
    key: townshipSource('27119'),
    county: 'Polk',
    fips: '27119',
    url: 'https://www.polkcountymn.gov/DocumentCenter/View/3712/Township-Officers-2026',
  },
] as const;
type Source = (typeof mnTownships)[number];
type Line = readonly PdfItem[];
type Entry = { town: string; title: string; name: string; years: string };
function cell(line: Line, x: number, tolerance = 0) {
  const items = line.filter((it) => Math.abs(it.x - x) <= tolerance);
  return items.length === 1 ? (items[0]?.str ?? '') : '';
}
function lines(page: Line) {
  const result: PdfItem[][] = [];
  for (const item of [...page].sort((a, b) => b.y - a.y)) {
    const last = result.at(-1);
    if (last?.[0] && last[0].y - item.y <= 1) last.push(item);
    else result.push([item]);
  }
  return result;
}

function morrison(pages: readonly Line[]) {
  const entries: Entry[] = [];
  for (const page of pages) {
    const table = lines(page);
    if (
      !page.some((it) => it.str === '2026 ELECTED OFFICERS') ||
      !page.some((it) => it.str === 'MORRISON COUNTY, MN') ||
      !table.some(
        (row) =>
          cell(row, 51) === 'Township/City/County' &&
          cell(row, 168) === 'Election Month' &&
          cell(row, 298) === 'Title' &&
          cell(row, 407) === 'Name' &&
          cell(row, 800) === 'Term',
      )
    )
      return null;
    for (const row of table) {
      const town = cell(row, 36);
      if (!town.endsWith(' Township')) continue;
      entries.push({
        town,
        title: cell(row, 254),
        name: cell(row, 364),
        years: cell(row, 165) === 'March' ? cell(row, 786) : '',
      });
    }
  }
  return entries;
}

function stevens(pages: readonly Line[]) {
  const entries: Entry[] = [];
  let town = '';
  for (const page of pages) {
    const table = lines(page);
    if (
      !page.some((it) => it.str === 'STEVENS COUNTY TOWNSHIP & CITY OFFICERS') ||
      !page.some((it) => it.str === '2026') ||
      !table.some(
        (row) =>
          cell(row, 72) === 'TOWNSHIP' && cell(row, 196) === 'OFFICE' && cell(row, 355) === 'TERM',
      )
    )
      return null;
    for (const row of table) {
      const name = cell(row, 35);
      if (name === 'CITIES') return entries;
      if (row.length === 1 && /^[A-Z][A-Z .'-]*$/.test(name)) {
        town = name;
      } else if (town && (name || cell(row, 167))) {
        entries.push({ town, title: cell(row, 167), name, years: cell(row, 361) });
      }
    }
  }
  return null;
}

// Mower distinguishes a past election from a future one. Neither is a term date.
// Supervisor letters do not correspond to individual seats in the modeled pool.
function mower(pages: readonly Line[]) {
  const first = pages[0] ?? [];
  if (
    !first.some((it) => it.str === 'Mower County Township Officials') ||
    !first.some(
      (it) => it.str === '(As of 9/29/2026, based on information provided by township clerks)',
    )
  )
    return null;
  const entries: Entry[] = [];
  for (const page of pages) {
    const table = lines(page);
    for (const [i, row] of table.entries()) {
      const town = cell(row, 56);
      if (!town.endsWith(' Township')) continue;
      const labels = table[i + 1] ?? [];
      if (
        cell(row, 598) !== 'Last' ||
        cell(row, 629) !== 'Next Up for' ||
        cell(labels, 70) !== 'Title' ||
        cell(labels, 150) !== 'Name' ||
        cell(labels, 593) !== 'Elected' ||
        cell(labels, 632) !== 'Election'
      )
        continue;
      for (const line of table.slice(i + 2)) {
        const title = cell(line, 56);
        if (!/^(?:Supervisor(?: [A-E])?|Clerk|Treasurer)$/.test(title)) break;
        if (title.startsWith('Supervisor')) continue;
        const last = cell(line, 593, 1),
          next = cell(line, 633, 1);
        entries.push({ town, title, name: cell(line, 125), years: last + ' … ' + next });
      }
    }
  }
  return entries;
}

export function townshipYear(day: string) {
  return day >= '2026-09-29' && day < '2027-01-01';
}

const unsafe =
  /\b(?:unknown|vacant|vacancy|none|open|unfilled|pending|tbd|appointment|appointed|elect|deceased|acting|resigned|interim|former|clerk|supervisor|treasurer|township|chair|office|deputy|assistant)\b/i;

export function townshipOfficer(entry: Entry, s: Source, day: string) {
  const { town, title, name, years } = entry;
  const holder = holderName(name);
  if (!holder || holder.full !== name || unsafe.test(name) || name.includes(',')) return null;
  const unit = town.replace(/ Township$/, '');
  if (!/^[A-Z][a-zA-Z .'-]*$/.test(unit)) return null;
  const term = years.split('-');
  const election = s.county === 'Mower';
  const register = s.county === 'Norman' || s.county === 'Polk';
  const year = register ? registerYear(s.county, title, years) : null;
  if (
    register
      ? !year || day < '2026-12-20'
      : election
        ? !/^(?:3\/2026 … 3\/2028|3\/2025 … 3\/2027|11\/2024 … 11\/2028)$/.test(years)
        : !(s.county === 'Morrison' ? /^202[4-6]-202[7-9]$/ : /^202[7-9]$/).test(years)
  )
    return null;
  if (
    s.county === 'Morrison' &&
    Number(term[1]) - Number(term[0]) !== (title === 'Clerk' || title === 'Treasurer' ? 2 : 3)
  )
    return null;
  const row = directoryRow({
    directory: s.key,
    unit: { state: 'MN', kind: 'township', county: s.county, name: unit },
    officeTitle: title,
    holder,
    termStart: s.county === 'Morrison' ? (term[0] ?? null) : null,
    termEnd: election || s.county === 'Polk' ? null : (year ?? term.at(-1) ?? null),
    asOf: election ? '2026-09-29' : null,
    readOn: day,
    sourceUrl: s.url,
    quote: [town, title, name, years].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function parseTownshipPages(pages: readonly Line[], s: Source, day: string): DirectoryRead {
  const { key: directory, url } = s;
  const invalid = { kind: 'format', directory, url } as const;
  if (!townshipYear(day)) return invalid;
  const entries = {
    Morrison: morrison,
    Mower: mower,
    Stevens: stevens,
    Norman: norman,
    Polk: polk,
  }[s.county](pages);
  if (!entries?.length) return invalid;
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = entry.town.toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  const rows: DirectoryRow[] = [];
  for (const group of groups.values()) {
    const officers = group.map((e) => townshipOfficer(e, s, day));
    if (s.county === 'Norman' || s.county === 'Polk') {
      const years = group
        .filter((e) => e.title !== 'Clerk' && e.title !== 'Treasurer')
        .map((e) => e.years.slice(-4))
        .sort();
      if (years.join(',') !== '2027,2028,2029' || officers.some((r) => !r)) continue;
    }
    const names = new Set(officers.map((x) => x?.holder?.full.toLowerCase()).filter(Boolean));
    if (names.size !== officers.filter(Boolean).length) continue;
    const titles = group
      .map((e) => e.title)
      .sort()
      .join('|');
    if (s.county === 'Mower') {
      if (titles !== 'Clerk|Treasurer') continue;
    } else {
      // Minn. Stat. 366.01 subd. 1: the town supervisors constitute the town board.
      // Require one chair, two supervisors and two separate town officers.
      if (
        titles !==
        (s.county === 'Morrison' || s.county === 'Polk' ? 'Chairperson' : 'Chairman') +
          '|Clerk|Supervisor|Supervisor|Treasurer'
      )
        continue;
    }
    const board = officers.filter(
      (o) => o && o.officeTitle !== 'Clerk' && o.officeTitle !== 'Treasurer',
    );
    for (const row of officers)
      if (
        row &&
        (row.officeTitle === 'Clerk' || row.officeTitle === 'Treasurer' || board.length === 3)
      )
        rows.push(row);
  }
  if ((s.county === 'Norman' || s.county === 'Polk') && !rows.length) return invalid;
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

export async function readTownships(
  ctx: RunContext,
  s: Source,
  decode: PdfItemsReader = pdfItems,
): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!mnTownships.includes(s) || !townshipYear(ctx.today))
    return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  // Morrison's published file sometimes answers 302 back to the same URL.
  // Allow that exact hop once. Keep the final URL and 2026 document checks.
  let redirected = false;
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'MN',
      maxBytes: 3_000_000,
      ...(s.county === 'Norman' || s.county === 'Polk' ? { transientStream: true } : {}),
      followRedirect: (next) => {
        if (s.county !== 'Morrison' || redirected || next !== url) return false;
        redirected = true;
        return true;
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return readFailure(directory, failureOf(url, response));
  if (response.aborted || response.status !== 200 || response.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  const bytes = Buffer.concat(chunks);
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) return { kind: 'format', directory, url };
  try {
    return parseTownshipPages(await decode(bytes), s, ctx.today);
  } catch {
    return { kind: 'format', directory, url };
  }
}
