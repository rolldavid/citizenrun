// Reviewed county directories. Accept a replacement only after checking its
// vintage, town boundaries and board columns against the published edition.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  type DirectoryRow,
  type DirectoryRead,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

export const wiTownBooks = [
  {
    key: 'wi-55053-town-boards',
    county: 'Jackson',
    fips: '55053',
    url: 'https://co.jackson.wi.us/vertical/sites/%7B4C09F8F2-A8A2-4929-9E2A-A836851B00CC%7D/uploads/2026-2027_County_Directory.pdf',
    asOf: null,
    edition: '47387a4f461bfbf63aafc9fa01c6bd52fa0565f0eb9cf08b3127f110ac18f43d',
  },
  {
    key: 'wi-55083-town-boards',
    county: 'Oconto',
    fips: '55083',
    url: 'https://www.ocontocountywi.gov/DocumentCenter/View/278/2026-to-2027-Oconto-County-Directory-PDF',
    asOf: '2026-11-23',
    edition: '77af87c3179ef16c4fcbaa0dbb684d41f1b469ffee56c41f95d65557fade8505',
  },
] as const;
type Book = (typeof wiTownBooks)[number];
type Pages = readonly (readonly PdfItem[])[];
export function wiTownBook(key: string) {
  return wiTownBooks.find((b) => b.key === key);
}

// Review before the spring election. No term endpoints or election results
// are attributed to the people named in the directory.
export function wiTownPeriod(day: string) {
  return day >= '2026-12-20' && day < '2027-04-01';
}

export function wiTownMember(book: Book, town: string, title: string, name: string, day: string) {
  const holder = holderName(name);
  if (
    !wiTownPeriod(day) ||
    !/^[A-Z]+(?: [A-Z]+)*$/.test(town) ||
    !(
      book.county === 'Jackson'
        ? /^(?:Chairman|Chairperson|Supervisor)$/
        : /^(?:Chair|Chairperson|Supervisor)$/
    ).test(title) ||
    !holder ||
    holder.full !== name ||
    name.includes(',') ||
    /\b(?:unknown|open|vacant|vacancy|acting|interim|unfilled|former|resigned|deceased|pending|tbd|appointed|elect|chairman|chairperson|supervisor|clerk|treasurer|deputy|office)\b/i.test(
      name,
    )
  )
    return null;
  const row = directoryRow({
    directory: book.key,
    unit: { state: 'WI', kind: 'township', county: book.county, name: town },
    officeTitle: title,
    holder,
    sourceUrl: book.url,
    readOn: day,
    asOf: book.asOf,
    quote: [town, title, name].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

function complete(board: DirectoryRow[]) {
  const names = new Set(board.map((r) => nameKey(r.holder?.first ?? null, r.holder?.last ?? null)));
  return board.length === 3 && names.size === 3 && !names.has(null);
}
function jacksonTownBoards(pages: Pages, day: string): DirectoryRead {
  const book = wiTownBooks[0];
  const { key: directory, url } = book;
  const invalid = { kind: 'format', directory, url } as const;
  if (
    !wiTownPeriod(day) ||
    pages.length !== 48 ||
    !pages[16]?.some((i) => i.x === 220 && i.y === 416 && i.str === 'TOWN OFFICIALS')
  )
    return invalid;
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let current = '';
  let board: DirectoryRow[] = [];
  let ambiguous = false;
  for (const [index, page] of pages.slice(16, 28).entries()) {
    const labels = page
      .filter((i) => i.x === 29 && (index > 0 || i.y < 416))
      .sort((a, b) => b.y - a.y);
    // The one board that crosses pages repeats the exact town name.
    if (current && labels[0]?.str !== current) return invalid;
    for (const [i, label] of labels.entries()) {
      const title = label.str;
      if (title === 'Chairman' || title === 'Chairperson') {
        const town = labels[i - 1]?.str;
        if (!town || current || seen.has(town)) return invalid;
        current = town;
        seen.add(town);
      } else if (title === 'Clerk' || title === 'Clerk/Treasurer') {
        // One board includes a comma-delimited name. Withhold that entire
        // board instead of assuming a name order or dropping a suffix.
        if (ambiguous) {
          if (board.length !== 2) return invalid;
        } else {
          if (!complete(board)) return invalid;
          rows.push(...board);
        }
        ambiguous = false;
        current = '';
        board = [];
        continue;
      } else if (title !== 'Supervisor') {
        if (current && !(i === 0 && title === current)) return invalid;
        continue;
      }
      const names = page.filter((it) => it.x === 173 && it.y === label.y);
      const name = names[0]?.str;
      if (!name || !current || names.length !== 1) return invalid;
      if (name.includes(',')) {
        ambiguous = true;
        continue;
      }
      const row = wiTownMember(book, current, title, name, day);
      if (!row) return invalid;
      board.push(row);
    }
  }
  if (current || seen.size !== 21 || rows.length !== 60) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, 3),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// One page per town. Do not collapse numbered seats or five-member
// boards into the three-member at-large office. Skip incomplete pages.
function ocontoTownBoards(pages: Pages, day: string): DirectoryRead {
  const book = wiTownBooks[1];
  const { key: directory, url } = book;
  const invalid = { kind: 'format', directory, url } as const;
  if (!wiTownPeriod(day) || pages.length !== 85) return invalid;
  const seen = new Set<string>(),
    rows: DirectoryRow[] = [];
  for (const page of pages.slice(47, 70)) {
    const headings = page.filter(
      (it) => it.x >= 200 && it.x < 280 && it.y >= 680 && it.str.startsWith('TOWN OF '),
    );
    const town = headings[0]?.str.slice('TOWN OF '.length);
    if (!town || headings.length !== 1 || seen.has(town)) return invalid;
    seen.add(town);
    const roles = page
      .filter((it) => it.x >= 37 && it.x <= 42 && /^(?:chair|superv)/i.test(it.str))
      .sort((a, b) => b.y - a.y);
    if (!/^Chair(?:person)?\|Supervisor\|Supervisor$/.test(roles.map((i) => i.str).join('|')))
      continue;
    const board: DirectoryRow[] = [];
    for (const it of roles) {
      const names = page.filter((cell) => cell.y === it.y && cell.x >= 106 && cell.x <= 148);
      const row = wiTownMember(book, town, it.str, names[0]?.str ?? '', day);
      if (names.length === 1 && row) board.push(row);
    }
    if (complete(board)) rows.push(...board);
  }
  if (rows.length !== 45) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, 28),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
export function parseWiTownBoards(pages: Pages, book: Book, day: string) {
  return book.county === 'Jackson' ? jacksonTownBoards(pages, day) : ocontoTownBoards(pages, day);
}
export async function readWiTownBoards(
  ctx: RunContext,
  book: Book,
  parsePdf: (bytes: Uint8Array) => Promise<PdfItem[][]> = pdfItems,
): Promise<DirectoryRead> {
  const { key: directory, url, edition } = book;
  if (!wiTownBooks.includes(book) || !wiTownPeriod(ctx.today))
    return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'WI',
      maxBytes: 1_000_000,
      transientStream: true,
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
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  const bytes = Buffer.concat(chunks);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== edition) {
    ctx.log.info('local.wi_towns_edition_changed', { directory, digest });
  }
  let pages: PdfItem[][];
  try {
    pages = await parsePdf(bytes);
  } catch {
    return { kind: 'format', directory, url };
  }
  return parseWiTownBoards(pages, book, ctx.today);
}
