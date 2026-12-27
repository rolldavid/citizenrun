// Kentucky Division of Conservation. The directory identifies seven elected
// supervisors per board. The printed years are term endings, not dates.
// KRS 262.200 and 262.240. Accept any even term-ending year and drop ended
// or not-yet-seated rows individually so continuing cohorts remain active.
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { kyCounties, kyStream } from './ky.ts';
import {
  countsOf,
  directoryRow,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  type DirectoryRow,
  type DirectoryRead,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';
import { readWeeklyGroups } from './weekly.ts';

export const conservationIndex =
  'https://eec.ky.gov/Natural-Resources/Conservation/Pages/Conservation-Districts.aspx';
const root = 'https://eec.ky.gov/Natural-Resources/Conservation/Conservation%20Districts/';
export const conservationGroups = Array.from(
  { length: 7 },
  (_, i) => 'ky-eec-conservation-' + String(i),
);
export const conservationDay = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/u.test(day) &&
  day >= '2026-12-20' &&
  Number.isFinite(Date.parse(day)) &&
  new Date(day).toISOString().slice(0, 10) === day
    ? conservationGroups[Math.floor(Date.parse(day) / 86400000) % 7]
    : undefined;
// Public index checked 2026-12-20. Logan has two districts in the same
// file. Neither is a one-county, one-board match.
export const conservationBooks = kyCounties.flatMap((county, i) => {
  const directory = conservationGroups[i % 7];
  if (!directory || county === 'Logan') return [];
  const label = (county === 'Larue' ? 'LaRue' : county) + ' County';
  return [
    {
      county,
      label,
      directory,
      fips: String(21001 + 2 * i),
      url: root + label.replace(' ', '%20') + '.pdf',
    },
  ];
});
export type ConservationBook = (typeof conservationBooks)[number];
const title = 'Supervisors & Term Ending';
const heights = [263, 231, 199, 166, 134, 101, 69];
const withheld =
  /\b(?:vacan\w*|interim|acting|candidate|elect|retired|resigned|deceased|district|office|staff|supervisors?|board|employee|pending|open|position|tbd|unfilled|term|unknown|former|alternate|appointed)\b/iu;

function firstMondayOfJanuary(year: number): string {
  const jan1Dow = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const dayOfMonth = 1 + ((8 - jan1Dow) % 7);
  return `${String(year)}-01-${String(dayOfMonth).padStart(2, '0')}`;
}

/**
 * True when an even term-ending year represents a currently sitting Kentucky
 * conservation supervisor cohort on `day` (KRS 262.240 four-year terms starting
 * on the first Monday in January and held from November of the election year).
 */
export function isActiveConservationTerm(year: string, day: string): boolean {
  if (!/^\d{4}$/u.test(year) || !conservationDay(day)) return false;
  const endYear = Number(year);
  if (endYear % 2 !== 0 || endYear < 2020) return false;
  const startDay = firstMondayOfJanuary(endYear - 3);
  const stopDay = `${String(endYear)}-11-01`;
  return day >= startDay && day < stopDay;
}

/** Statutory seats per staggered cohort: 4 for 2024/2028/2032, 3 for 2022/2026/2030. */
export function conservationCohortSeats(year: string): number {
  return Number(year) % 4 === 0 ? 4 : 3;
}

function person(name: string) {
  const p = holderName(name);
  return !p?.first || !p.last || p.full !== name || withheld.test(name) || hasUnsafeComma(name, p)
    ? null
    : p;
}
export function conservationMember(
  book: ConservationBook,
  name: string,
  day: string,
  termEnd = '2028',
) {
  const holder = person(name);
  if (!holder || !conservationDay(day) || !isActiveConservationTerm(termEnd, day)) return null;
  const unit = book.label + ' Conservation District';
  const row = directoryRow({
    directory: book.directory,
    unit: { name: unit, county: book.county, state: 'KY', kind: 'special_district' },
    holder,
    officeTitle: 'Supervisor',
    termEnd,
    readOn: day,
    sourceUrl: book.url,
    quote: [unit, title + ':', `${name} (${termEnd})`].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}
export function conservationRows(
  pages: readonly (readonly PdfItem[])[],
  book: ConservationBook,
  day: string,
) {
  const [page] = pages;
  if (pages.length !== 1 || !page || !conservationDay(day)) return null;
  const at = (x: number, y: number) => {
    const r = page.filter((c) => c.x === x && c.y === y);
    return r.length === 0 ? undefined : r.length === 1 ? r[0]?.str : null;
  };
  // Both released layouts put the district heading above the two fixed
  // columns. The colon can be one PDF point to the right in the same row.
  const headings = page.filter((c) => (c.x === 54 && c.y === 466) || (c.x === 49 && c.y === 464));
  const punctuation = page.filter((c) => (c.x === 279 || c.x === 280) && c.y === 296);
  if (
    headings.length !== 1 ||
    headings[0]?.str !== book.label + ' Conservation District' ||
    at(54, 296) !== title ||
    punctuation.length !== 1 ||
    punctuation[0]?.str !== ':' ||
    at(316, 296) !== 'Staff'
  )
    return null;
  const board = page.filter((c) => c.x < 300 && c.y < 296 && c.y > 33);
  if (board.some((c) => !heights.includes(c.y) || ![54, 198].includes(c.x))) return null;
  const seen = new Set<string>();
  const cohortCounts = new Map<string, number>();
  const result: DirectoryRow[] = [];
  for (const y of heights) {
    const first = at(54, y),
      end = at(198, y);
    if (!first || end === null) return null;
    if (end !== undefined && !/^\(\d{4}\)$/u.test(end)) return null;
    const text = end === undefined ? first : first + ' ' + end;
    const match = /^(.*) \((\d{4})\)$/u.exec(text);
    const name = match?.[1] ?? '';
    const year = match?.[2] ?? '';
    const endYear = Number(year);
    if (!match || !name || endYear % 2 !== 0 || endYear < 2020) return null;
    const nextCount = (cohortCounts.get(year) ?? 0) + 1;
    if (nextCount > conservationCohortSeats(year)) return null;
    cohortCounts.set(year, nextCount);
    if (!isActiveConservationTerm(year, day)) continue;
    const p = person(name),
      key = p ? nameKey(p.first, p.last) : null;
    if (!key || seen.has(key)) return null;
    seen.add(key);
    const row = conservationMember(book, name, day, year);
    if (!row) return null;
    result.push(row);
  }
  return result.length > 0 && result.length <= 7 ? result : null;
}

export function readConservation(ctx: RunContext, skip: ReadonlySet<string>) {
  return readWeeklyGroups(
    conservationGroups,
    conservationDay(ctx.today),
    12,
    async (directory, expired): Promise<DirectoryRead> => {
      const books = conservationBooks.filter((b) => b.directory === directory);
      const rows: DirectoryRow[] = [];
      let unread = 0;
      for (const b of books) {
        if (expired()) return { kind: 'deferred', directory };
        const body = await kyStream(ctx, b.url, 750_000);
        if (!Buffer.isBuffer(body)) return readFailure(directory, body);
        const batch = conservationRows(await pdfItems(body), b, ctx.today);
        if (!batch) unread++;
        else rows.push(...batch);
      }
      if (!rows.length) return { kind: 'format', directory, url: conservationIndex };
      return {
        kind: 'ok',
        directory,
        rows,
        counts: countsOf(rows, books.length, 0, unread),
        refused: [],
        failed: [],
        unreadLines: [],
      };
    },
    skip,
  );
}
