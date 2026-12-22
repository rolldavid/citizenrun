// County registers of serving officers. Only read officer columns. The
// November calendar, city officers and combined offices are out of scope.
import type { PdfItem } from './va.ts';

type Line = readonly PdfItem[];
type Entry = { town: string; title: string; name: string; years: string };

function cell(row: Line, x: number) {
  const hits = row.filter((it) => it.x === x);
  return hits.length === 1 ? (hits[0]?.str ?? '') : '';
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

function groups(rows: Line[], x: number) {
  const blocks: Line[][] = [];
  for (const row of rows) {
    const word = cell(row, x);
    if (word && word !== 'November' && word !== 'Election') blocks.push([]);
    blocks.at(-1)?.push(row);
  }
  return blocks;
}

// The 2026 book has six township pages then two city pages. Terms are
// directly below each officer in that officer's column. On this layout the
// second supervisor appears lower in the same column as the first one.
export function norman(pages: readonly Line[]) {
  if (
    pages.length !== 8 ||
    !pages[0]?.some((it) => it.str === 'Norman County Township Officers') ||
    !pages[0].some((it) => it.x === 291 && it.str === '2026') ||
    !pages.slice(6).every((page) => page.some((it) => it.x === 53 && it.str === 'Mayor'))
  )
    return null;
  const entries: Entry[] = [];
  for (const page of pages.slice(0, 6)) {
    const table = lines(page);
    const header = table.findIndex(
      (row) =>
        cell(row, 53) === 'Chairman' &&
        cell(row, 166) === 'Supervisors' &&
        cell(row, 298) === 'Clerk' &&
        cell(row, 437) === 'Treasurer',
    );
    if (header < 0) return null;
    const blocks = groups(table.slice(header + 1), 53);
    if (blocks.length !== 4) return null;
    for (const block of blocks) {
      const town = cell(block[0] ?? [], 53);
      const people: Entry[] = [];
      for (const [x, title] of [
        [52, 'Chairman'],
        [166, 'Supervisor'],
        [298, 'Clerk'],
        [437, 'Treasurer'],
      ] as const) {
        for (const [i, row] of block.entries()) {
          const years = cell(row, x);
          if (!years.startsWith('End of Term:')) continue;
          const previous = block[i - 1] ?? [];
          const gap = (previous[0]?.y ?? 0) - (row[0]?.y ?? 0);
          const name = gap >= 9 && gap <= 12 ? cell(previous, x) : '';
          people.push({ town, title, name, years });
        }
      }
      entries.push(...people);
    }
  }
  return entries;
}

// The township column heads each block. In November-election townships
// the county prints the election month under the name. Never treat that
// marker as another town. The unlabeled year cells are checks only.
export function polk(pages: readonly Line[]) {
  if (pages.length !== 8 || !pages[0]?.some((i) => i.str === 'POLK COUNTY TOWNSHIPS 2026'))
    return null;
  const entries: Entry[] = [];
  const seen = new Set<string>();
  for (const page of pages) {
    const [head = [], ...rows] = lines(page).filter(
      (row) => !row.some((i) => i.str === 'POLK COUNTY TOWNSHIPS 2026'),
    );
    if (
      cell(head, 52) !== 'TOWNSHIP' ||
      cell(head, 100) !== 'CLERK' ||
      cell(head, 240) !== 'TREASURER' ||
      cell(head, 403) !== 'CHAIRPERSON/SUPERVISORS'
    )
      return null;
    const blocks = groups(rows, 52);
    if (!blocks.length) return null;
    for (const block of blocks) {
      const first = block[0] ?? [],
        town = cell(first, 52);
      if (seen.has(town.toLowerCase())) return null;
      seen.add(town.toLowerCase());
      if (block.slice(1).some((row) => cell(row, 52))) continue;
      const board: Entry[] = [];
      for (const row of block) {
        const match = /^(.+) - (Chairperson|Supervisor)$/.exec(cell(row, 403));
        if (!match?.[1] || !match[2]) continue;
        board.push({ town, name: match[1], title: match[2], years: cell(row, 538) });
      }
      if (board.length !== 3) continue;
      entries.push(
        ...board,
        { town, title: 'Clerk', name: cell(first, 100), years: cell(first, 206) },
        { town, title: 'Treasurer', name: cell(first, 240), years: cell(first, 368) },
      );
    }
  }
  return entries;
}

// A complete three-year rotation and two separately identified officers
// on the March schedule (Minn. Stat. 367.03 subds. 1, 4 and 5).
export function registerYear(county: 'Norman' | 'Polk', title: string, years: string) {
  const value = county === 'Norman' ? /^End of Term: 03\/(202[7-9])$/.exec(years)?.[1] : years;
  if (!value) return null;
  if (title === 'Clerk') return value === '2028' ? value : null;
  if (title === 'Treasurer') return value === '2027' ? value : null;
  return (title === 'Supervisor' || title === (county === 'Norman' ? 'Chairman' : 'Chairperson')) &&
    /^202[7-9]$/.test(value)
    ? value
    : null;
}
