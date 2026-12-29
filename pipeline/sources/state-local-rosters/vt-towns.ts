// Vermont Secretary of State, Elections Division. Town selectboard, clerk,
// and treasurer rosters accepted by structural shape and forward-moving date.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import ExcelJS from 'exceljs';
import type { RunContext } from '../../lib/runner.ts';
import {
  acceptEdition,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  parseMonthDayYear,
  readFailure,
  rowCarriesContact,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

const base = 'https://outside.vermont.gov/dept/sos/Elections_Division/';
const officeUpdate = 'Last Updated: June 12, 2026';
export const vtBooks = [
  {
    key: 'vt-sos-selectboard',
    role: 'Selectboard',
    title: 'Selectboard member',
    template: 'selectboard',
    date: '2026-06-05',
    update: 'Last Updated: June 5, 2026',
    url: base + 'election_info_resources/town_meeting_local_elections/selectboardinformation.pdf',
    sha: 'b1f10e29a1bbc0210446d8520a659bff56faadcc4619bf64e9fd48e782572ded',
  },
  {
    key: 'vt-sos-town-clerks',
    role: 'Town Clerk',
    title: 'Town clerk',
    template: 'clerk',
    date: '2026-06-12',
    update: officeUpdate,
    url: base + 'voters/vermont_town_clerk_contact_information.xlsx',
    sha: '3334d2fc9efe4e780af17eddf84020a164101a81aa8d5b7f58633ea95065c6f3',
  },
  {
    key: 'vt-sos-town-treasurers',
    role: 'Treasurer',
    title: 'Town treasurer',
    template: 'treasurer',
    date: '2026-06-12',
    update: officeUpdate,
    url: base + 'voters/vermont_town_treasurer_contact_information.xlsx',
    sha: 'd860372af06b07435a1857e1caddf86e84e4811aa0564d99349cbd226fa8b933',
  },
] as const;
type Book = (typeof vtBooks)[number];
export const vtBook = (id: string) => vtBooks.find((b) => b.key === id);
/** Last pre-meeting day before the 2027 annual town meeting window (17 V.S.A. § 2640(b)). */
export const VT_TOWN_TERM_END = '2027-02-26';
/** Reading period stays open past annual town meeting so post-meeting editions are accepted. */
export const vtPeriod = (day: string) => day >= '2026-12-20';
const publisher = 'Vermont Secretary of State - Elections Division';
const sep = ' … ';
const BASELINE_OFFICER_ROWS = 247;
const BASELINE_SELECTBOARD_ROWS = 792;

/** Parses a Vermont SOS `Last Updated: Month D, YYYY` line into ISO `YYYY-MM-DD`. */
export function parseVtUpdateDate(text: string): string | null {
  const m = /^Last Updated:\s*(.+)$/u.exec(text.trim());
  if (!m?.[1]) return null;
  return parseMonthDayYear(m[1]);
}

export function vtMember(
  book: Book,
  town: string,
  county: string | null,
  name: string,
  day: string,
  edition: { readonly update: string; readonly asOf: string } = {
    update: book.update,
    asOf: book.date,
  },
) {
  const holder = holderName(name);
  if (
    !vtPeriod(day) ||
    edition.asOf < book.date ||
    edition.asOf > day ||
    parseVtUpdateDate(edition.update) !== edition.asOf ||
    !holder?.first ||
    !holder.last ||
    holder.full !== name ||
    !/^[A-Za-z][A-Za-z .'-]+$/.test(town) ||
    (book.role === 'Selectboard' ? county !== null : !county || !/^[A-Za-z ]+$/.test(county)) ||
    (name.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(name)) ||
    /\b(?:deputy|acting|vacant|vacancy|unknown|interim|appointment|elect|unfilled|appointed|pending|selectboard|clerk|treasurer|assistant|resigned|office|deceased|former|board|town|contact|open|none|tbd)\b/i.test(
      name,
    )
  )
    return null;
  const row = directoryRow({
    directory: book.key,
    unit: { name: town, kind: 'township', county, state: 'VT' },
    officeTitle: book.role,
    holder,
    sourceUrl: book.url,
    readOn: day,
    asOf: edition.asOf,
    quote: [edition.update, county, town, book.role, name].filter(Boolean).join(sep),
  });
  return rowCarriesContact(row) ? null : row;
}

export function vtOfficers(book: Book, rows: readonly (readonly string[])[], day: string) {
  const update = rows[2]?.[0] ?? '';
  const asOf = parseVtUpdateDate(update);
  if (
    book.role === 'Selectboard' ||
    !vtPeriod(day) ||
    rows.length < 6 ||
    rows[0]?.[0] !==
      'Vermont Town ' +
        (book.role === 'Town Clerk' ? 'Clerks' : 'Treasurers') +
        "' Contact Information" ||
    rows[1]?.[0] !== publisher ||
    !asOf ||
    rows[4]?.slice(0, 5).join('|') !== 'County|Town Name|Title|First Name|Last Name'
  )
    return null;
  const dataRows = rows.slice(5);
  const countCheck = acceptEdition({
    today: day,
    editionDate: asOf,
    minEditionDate: book.date,
    requireEditionDate: true,
    rowCount: dataRows.length,
    expectedRowCount: BASELINE_OFFICER_ROWS,
    maxRowDeltaRatio: 0.1,
  });
  if (!countCheck.ok) return null;
  const edition = { update, asOf };
  const out: DirectoryRow[] = [];
  const seen = new Set<string>();
  for (const [county, town, title, first, last] of dataRows) {
    if (!town || !county || seen.has(town)) return null;
    seen.add(town);
    if (title !== book.role || !first || !last) continue;
    const row = vtMember(book, town, county, first + ' ' + last, day, edition);
    if (row) out.push(row);
  }
  const shapeCheck = acceptEdition({
    today: day,
    editionDate: asOf,
    minEditionDate: book.date,
    requireEditionDate: true,
    rows: out,
    knownOfficeTitles: new Set([book.role]),
  });
  return shapeCheck.ok ? out : null;
}

export function vtBoards(pages: readonly (readonly PdfItem[])[], day: string) {
  const book = vtBooks[0];
  const titleLine = pages[0]?.[0]?.str ?? '';
  const pubLine = pages[0]?.[1]?.str ?? '';
  const updateLine = pages[0]?.[2]?.str ?? '';
  const asOf = parseVtUpdateDate(updateLine);
  if (
    !vtPeriod(day) ||
    !pages.length ||
    titleLine !== 'Vermont Selectboard Members' ||
    pubLine !== publisher ||
    !asOf
  )
    return null;
  const dateCheck = acceptEdition({
    today: day,
    editionDate: asOf,
    minEditionDate: book.date,
    requireEditionDate: true,
  });
  if (!dateCheck.ok) return null;
  const edition = { update: updateLine, asOf };
  const groups = new Map<string, (DirectoryRow | null)[]>();
  let count = 0;
  for (const [index, page] of pages.entries()) {
    const expectedY = index === 0 ? 552 : 587;
    const cols = [44, 107, 238, 322, 372];
    const headerRowAt = (y: number) =>
      page
        .filter((c) => c.y === y && cols.includes(c.x))
        .sort((a, b) => a.x - b.x)
        .map((c) => c.str)
        .join('|') === 'Town/City|Legislative Body|Position|First Name|Last Name';
    const header = headerRowAt(expectedY)
      ? expectedY
      : page.find((c) => c.str === 'Town/City' && headerRowAt(c.y))?.y;
    if (header === undefined) return null;
    for (const item of page) {
      if (item.x !== 107 || item.y >= header || item.str !== 'Selectboard') continue;
      count++;
      const cells = page.filter((c) => c.y === item.y && cols.includes(c.x));
      const at = (x: number) => cells.find((c) => c.x === x)?.str;
      const town = at(44),
        given = at(322),
        family = at(372),
        position = at(238);
      if (!town || new Set(cells.map((c) => c.x)).size !== cells.length) return null;
      const group = groups.get(town) ?? [];
      // The body column identifies membership. Never infer chairmanship,
      // a numbered office, a term or a service start from the optional note.
      const supported =
        !position ||
        /^(?:Select ?board|Select(?:man|woman|person| Man| Woman| Person)|Member|Chair(?:man|woman|person)?|Vice[ -]Chair(?:man|woman|person)?|Select ?board (?:Chair(?:man|woman|person)?|Vice[ -]Chair(?:man|woman|person)?|Member)|Vice[ -]Chair(?:man|woman|person)? (?:of )?Select ?board)$/i.test(
          position,
        );
      group.push(
        given && family && supported
          ? vtMember(book, town, null, given + ' ' + family, day, edition)
          : null,
      );
      groups.set(town, group);
    }
  }
  const out: DirectoryRow[] = [];
  for (const group of groups.values()) {
    // 17 V.S.A. §§ 2649–2650: Vermont town selectboards have 3, 5, or 7 members.
    // Leave term dates empty so multi-seat rotations are never guessed.
    const size = group.length;
    if ((size !== 3 && size !== 5 && size !== 7) || !group.every((r) => r !== null)) continue;
    const names = new Set(
      group.map((r) => nameKey(r.holder?.first ?? null, r.holder?.last ?? null)),
    );
    if (names.size === size && !names.has(null)) out.push(...group);
  }
  const shapeCheck = acceptEdition({
    today: day,
    editionDate: asOf,
    minEditionDate: book.date,
    requireEditionDate: true,
    rows: out,
    rowCount: count,
    expectedRowCount: BASELINE_SELECTBOARD_ROWS,
    maxRowDeltaRatio: 0.1,
    knownOfficeTitles: new Set(['Selectboard']),
  });
  return shapeCheck.ok ? out : null;
}

export async function readVtTown(
  ctx: RunContext,
  book: Book,
  parsePdf: (bytes: Uint8Array) => Promise<PdfItem[][]> = pdfItems,
): Promise<DirectoryRead> {
  const { key: directory, url } = book;
  if (!vtBooks.includes(book) || !vtPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const parts: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      transientStream: true,
      state: 'VT',
      maxBytes: 3000000,
      followRedirect: () => false,
    },
    async (stream) => {
      for await (const c of stream) {
        if (!(c instanceof Uint8Array)) return 'abort';
        parts.push(c);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return readFailure(directory, failureOf(url, res));
  if (res.status !== 200 || res.finalUrl !== url || res.aborted)
    return { kind: 'fetch_error', directory, url };
  const bytes = Buffer.concat(parts);
  const invalid = { kind: 'format', directory, url } as const;
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== book.sha) {
    ctx.log.info('local.vt_town_edition_changed', { directory, digest });
  }
  let rows: DirectoryRow[] | null;
  try {
    if (book.role === 'Selectboard') rows = vtBoards(await parsePdf(bytes), ctx.today);
    else {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(Uint8Array.from(bytes).buffer);
      const sheet = wb.worksheets[0];
      if (!sheet || wb.worksheets.length !== 1 || sheet.rowCount < 6) return invalid;
      // Only cells A:E. Neither worksheet nor response bytes enter the cache.
      const fields = Array.from({ length: sheet.rowCount }, (_, i) =>
        [1, 2, 3, 4, 5].map((j) =>
          sheet
            .getRow(i + 1)
            .getCell(j)
            .text.trim(),
        ),
      );
      while (fields.length > 5 && fields[fields.length - 1]?.every((v) => v === '')) {
        fields.pop();
      }
      rows = vtOfficers(book, fields, ctx.today);
    }
  } catch {
    return invalid;
  }
  if (!rows?.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
