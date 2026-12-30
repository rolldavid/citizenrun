// These are county registers of serving officers. Read only the specified columns,
// in memory. The Secretary of State's separate site is never requested.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryRead, DirectoryRow } from './types.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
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
  {
    key: townshipSource('27005'),
    county: 'Becker',
    fips: '27005',
    url: 'https://www.beckercountymn.gov/dept/auditor_treasurer/twp_city_info.aspx?Entity=00&Info=OFF',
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

const MORRISON_CELL_TOLERANCE = 3;

function morrison(pages: readonly Line[]) {
  const entries: Entry[] = [];
  for (const page of pages) {
    const table = lines(page);
    if (
      !page.some((it) => it.str === '2026 ELECTED OFFICERS') ||
      !page.some((it) => it.str === 'MORRISON COUNTY, MN') ||
      !table.some(
        (row) =>
          cell(row, 51, MORRISON_CELL_TOLERANCE) === 'Township/City/County' &&
          cell(row, 168, MORRISON_CELL_TOLERANCE) === 'Election Month' &&
          cell(row, 298, MORRISON_CELL_TOLERANCE) === 'Title' &&
          cell(row, 407, MORRISON_CELL_TOLERANCE) === 'Name' &&
          cell(row, 800, MORRISON_CELL_TOLERANCE) === 'Term',
      )
    )
      return null;
    for (const row of table) {
      const town = cell(row, 36, MORRISON_CELL_TOLERANCE);
      if (!town.endsWith(' Township')) continue;
      entries.push({
        town,
        title: cell(row, 254, MORRISON_CELL_TOLERANCE),
        name: cell(row, 364, MORRISON_CELL_TOLERANCE),
        years:
          cell(row, 165, MORRISON_CELL_TOLERANCE) === 'March'
            ? cell(row, 786, MORRISON_CELL_TOLERANCE)
            : '',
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
        const rawTitle = cell(row, 167);
        const title = /^Chairman\s*\/\s*Sup(?:ervisor)?\s+[A-E1-5]$/iu.test(rawTitle)
          ? 'Chairman'
          : /^Supervisor\s+[A-E1-5]$/iu.test(rawTitle)
            ? 'Supervisor'
            : rawTitle;
        entries.push({ town, title, name, years: cell(row, 361) });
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

// Minnesota town general elections are held on the second Tuesday in March
// (Minn. Stat. 205.075, subd. 1: 2027-03-09, 2028-03-14, 2029-03-13) unless a
// town adopts the November even-year schedule (subd. 2; terms begin the first
// Monday in January under Minn. Stat. 367.03, subd. 4). Stop each officer
// before their own scheduled election instead of dropping all rows on January 1.
function townshipTermStop(years: string): string | null {
  if (years === '3/2025 … 3/2027') return '2027-03-09';
  if (years === '3/2026 … 3/2028') return '2028-03-14';
  if (years === '11/2024 … 11/2028') return '2029-01-01';
  const endYear = /(20\d\d)$/.exec(years)?.[1];
  if (endYear === '2027') return '2027-03-09';
  if (endYear === '2028') return '2028-03-14';
  if (endYear === '2029') return '2029-03-13';
  if (endYear !== undefined && endYear <= '2026') return '2027-01-01';
  return null;
}

export function townshipYear(day: string, years?: string) {
  if (day < '2026-09-29') return false;
  if (years === undefined) return day < '2029-01-01';
  const stop = townshipTermStop(years);
  return stop !== null && day < stop;
}

const unsafe =
  /\b(?:unknown|vacant|vacancy|none|open|unfilled|pending|tbd|appointment|appointed|elect|deceased|acting|resigned|interim|former|clerk|supervisor|treasurer|township|chair|office|deputy|assistant)\b/i;

const MN_NON_BOARD_ROLE_RE =
  /^(?:assessor|road\s+overseer|fire\s+director|deputy[-\s]*clerk|deputy[-\s]*treasurer|weed\s+(?:control|inspector|officer)|zoning(?:\s+administrator)?|constable)$/iu;

const MN_MERGED_CLERK_TREASURER_RE = /^clerk\s*[/&-]\s*treasurer$|^clerk\s+treasurer$/iu;

/**
 * Normalizes a Minnesota township title per line:
 * - Fixes common spelling errors (e.g. `Chariman` -> `Chairman`/`Chairperson`, `Supervisior` -> `Supervisor`).
 * - Strips co-listed non-board duties (`Road Overseer`, `Fire Director`, `Assessor`, etc.) and ignores
 *   pure non-board titles or merged `Clerk-Treasurer` / `Clerk/Treasurer` rows.
 */
export function normalizeMnTownshipTitle(
  rawTitle: string,
  county: Source['county'],
): 'Chairperson' | 'Chairman' | 'Supervisor' | 'Clerk' | 'Treasurer' | null {
  const cleaned = words(rawTitle);
  if (cleaned === '') return null;
  if (MN_MERGED_CLERK_TREASURER_RE.test(cleaned)) return null;

  const chairCanonical: 'Chairperson' | 'Chairman' =
    county === 'Morrison' || county === 'Polk' || county === 'Becker' ? 'Chairperson' : 'Chairman';

  const parts = cleaned
    .split('/')
    .map((p) => words(p))
    .filter((p) => p !== '');
  if (parts.length === 0) return null;

  let hasChair = false;
  let hasSupervisor = false;
  let hasClerk = false;
  let hasTreasurer = false;

  for (const part of parts) {
    if (MN_NON_BOARD_ROLE_RE.test(part)) continue;
    if (/^(?:chair(?:man|woman|person|men)?|chariman|chiarman|chairpeson)$/iu.test(part)) {
      hasChair = true;
    } else if (/^(?:supervis(?:or|ior|er)|suprvisor)$/iu.test(part)) {
      hasSupervisor = true;
    } else if (/^clerk$/iu.test(part)) {
      hasClerk = true;
    } else if (/^(?:treasurer|tresurer|treasuer)$/iu.test(part)) {
      hasTreasurer = true;
    } else {
      return null;
    }
  }

  if (hasClerk && hasTreasurer) return null;
  if (county === 'Mower') {
    if (hasClerk) return 'Clerk';
    if (hasTreasurer) return 'Treasurer';
    return null;
  }
  if (hasChair) return chairCanonical;
  if (hasSupervisor) return 'Supervisor';
  if (hasClerk) return 'Clerk';
  if (hasTreasurer) return 'Treasurer';
  return null;
}

export function townshipOfficer(entry: Entry, s: Source, day: string) {
  const { town, name, years } = entry;
  const title = normalizeMnTownshipTitle(entry.title, s.county);
  if (title === null) return null;
  const holder = holderName(name);
  if (!holder || holder.full !== name || unsafe.test(name) || hasUnsafeComma(name, holder))
    return null;
  const becker = s.county === 'Becker';
  if (becker && (!town.endsWith(' Twp') || !townshipYear(day, years) || day < '2026-12-20'))
    return null;
  const unit = town.replace(becker ? / Twp$/ : / Township$/, '');
  const statedRange = s.county === 'Morrison' || becker;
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
        : !(statedRange ? /^202[4-6]-202[7-9]$/ : /^202[7-9]$/).test(years)
  )
    return null;
  if (!townshipYear(day, years)) return null;
  if (
    statedRange &&
    Number(term[1]) - Number(term[0]) !== (title === 'Clerk' || title === 'Treasurer' ? 2 : 3)
  )
    return null;
  const row = directoryRow({
    directory: s.key,
    unit: { state: 'MN', kind: 'township', county: s.county, name: unit },
    officeTitle: title,
    holder,
    termStart: statedRange ? (term[0] ?? null) : null,
    termEnd: election || s.county === 'Polk' ? null : (year ?? term.at(-1) ?? null),
    asOf: election ? '2026-09-29' : null,
    readOn: day,
    sourceUrl: s.url,
    quote: [town, title, name, years].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

// The complete county table also lists cities. Ignore those rows, assessors
// and deputies. Preserve the exact township suffix and explicitly stated years.
export function beckerOfficers(html: string, day: string): DirectoryRead {
  const source = mnTownships[5];
  const invalid = { kind: 'format', directory: source.key, url: source.url } as const;
  const $ = load(html);
  const table = $('table');
  if (
    !townshipYear(day) ||
    day < '2026-12-20' ||
    table.length !== 1 ||
    $('h1').length !== 1 ||
    words($('h1').text()) !== 'Township & City Information' ||
    $('select option[selected]')
      .toArray()
      .map((el) => [$(el).val(), words($(el).text())].join(':'))
      .join('|') !== '00:All Townships & Cities|OFF:Officials' ||
    table
      .find('th')
      .toArray()
      .map((c) => words($(c).text()))
      .join('|') !== 'Entity|Title|Name|Address|Phone|Email|Term'
  )
    return invalid;
  const entries: Entry[] = [];
  for (const tr of table.find('tr').toArray().slice(1)) {
    const cells = $(tr).children('td');
    const town = words(cells.eq(0).text());
    if (cells.length === 1 && !town) continue;
    if (cells.length !== 7 || !town) return invalid;
    if (!town.endsWith(' Twp')) continue;
    const title = words(cells.eq(1).text());
    if (title === 'Assessor' || title === 'Deputy-Clerk') continue;
    if ([0, 1, 2, 6].some((i) => cells.eq(i).children().length > 0)) return invalid;
    entries.push({
      town,
      title,
      name: words(cells.eq(2).text()),
      years: words(cells.eq(6).text()),
    });
  }
  return registerEntries(entries, source, day);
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
    Becker: () => null,
  }[s.county](pages);
  if (!entries?.length) return invalid;
  return registerEntries(entries, s, day);
}
function acceptMnOfficeBucket(
  candidates: readonly DirectoryRow[],
  maxSeats: number,
): readonly DirectoryRow[] {
  const unique: DirectoryRow[] = [];
  const seenNames = new Set<string>();
  for (const row of candidates) {
    const key = row.holder?.full.toLowerCase();
    if (!key || seenNames.has(key)) continue;
    seenNames.add(key);
    unique.push(row);
  }
  // Final sanity guard: never emit more holders than seats for an office.
  return unique.length <= maxSeats ? unique : [];
}

function registerEntries(entries: readonly Entry[], s: Source, day: string): DirectoryRead {
  const { key: directory, url } = s;
  const invalid = { kind: 'format', directory, url } as const;
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = entry.town.toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  const chairTitle =
    s.county === 'Morrison' || s.county === 'Polk' || s.county === 'Becker'
      ? 'Chairperson'
      : 'Chairman';
  const rows: DirectoryRow[] = [];
  for (const group of groups.values()) {
    // Parse each line independently so an unknown/non-board title, empty cell, expired term, or
    // duplicate person drops only that line instead of the entire township. Two supervisors may
    // share the same end year, and one person may hold two distinct offices (e.g. Supervisor and
    // Clerk). March 2026 turnover holds stay enforced inside `townshipOfficer` / `townshipYear`.
    const boardCandidates: DirectoryRow[] = [];
    const clerkCandidates: DirectoryRow[] = [];
    const treasurerCandidates: DirectoryRow[] = [];

    for (const entry of group) {
      const row = townshipOfficer(entry, s, day);
      if (row === null) continue;
      if (row.officeTitle === 'Clerk') {
        clerkCandidates.push(row);
      } else if (row.officeTitle === 'Treasurer') {
        treasurerCandidates.push(row);
      } else if (s.county !== 'Mower') {
        boardCandidates.push(row);
      }
    }

    if (s.county !== 'Mower') {
      const chairCount = boardCandidates.filter((r) => r.officeTitle === chairTitle).length;
      if (chairCount <= 1) {
        rows.push(...acceptMnOfficeBucket(boardCandidates, 3));
      }
    }
    rows.push(...acceptMnOfficeBucket(clerkCandidates, 1));
    rows.push(...acceptMnOfficeBucket(treasurerCandidates, 1));
  }
  if ((s.county === 'Norman' || s.county === 'Polk' || s.county === 'Becker') && !rows.length)
    return invalid;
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
      ...(s.county === 'Norman' || s.county === 'Polk' || s.county === 'Becker'
        ? { transientStream: true }
        : {}),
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
  if (s.county === 'Becker') return beckerOfficers(bytes.toString('utf8'), ctx.today);
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) return { kind: 'format', directory, url };
  try {
    return parseTownshipPages(await decode(bytes), s, ctx.today);
  } catch {
    return { kind: 'format', directory, url };
  }
}
