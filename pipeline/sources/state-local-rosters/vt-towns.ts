// Vermont Secretary of State, Elections Division. The three releases are
// dated after the March 2026 annual meetings. Re-review replacements, including
// possible changes in column layout, before using the next edition.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import ExcelJS from 'exceljs';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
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
// Stop before the annual meeting, including the three preceding days
// allowed by 17 V.S.A. § 2640(b). No appointment or election is inferred.
export const vtPeriod = (day: string) => day >= '2026-12-20' && day < '2027-02-27';
const publisher = 'Vermont Secretary of State - Elections Division';
const sep = ' … ';
export function vtMember(
  book: Book,
  town: string,
  county: string | null,
  name: string,
  day: string,
) {
  const holder = holderName(name);
  if (
    !vtPeriod(day) ||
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
    asOf: book.date,
    quote: [book.update, county, town, book.role, name].filter(Boolean).join(sep),
  });
  return rowCarriesContact(row) ? null : row;
}

export function vtOfficers(book: Book, rows: readonly (readonly string[])[], day: string) {
  if (
    book.role === 'Selectboard' ||
    rows.length !== 252 ||
    rows[0]?.[0] !==
      'Vermont Town ' +
        (book.role === 'Town Clerk' ? 'Clerks' : 'Treasurers') +
        "' Contact Information" ||
    rows[1]?.[0] !== publisher ||
    rows[2]?.[0] !== book.update ||
    rows[4]?.slice(0, 5).join('|') !== 'County|Town Name|Title|First Name|Last Name'
  )
    return null;
  const out: DirectoryRow[] = [];
  const seen = new Set<string>();
  for (const [county, town, title, first, last] of rows.slice(5)) {
    if (!town || !county || seen.has(town)) return null;
    seen.add(town);
    if (title !== book.role || !first || !last) continue;
    const row = vtMember(book, town, county, first + ' ' + last, day);
    if (row) out.push(row);
  }
  return out;
}

export function vtBoards(pages: readonly (readonly PdfItem[])[], day: string) {
  const book = vtBooks[0];
  if (
    pages.length !== 12 ||
    pages[0]
      ?.slice(0, 3)
      .map((i) => i.str)
      .join('|') !== ['Vermont Selectboard Members', publisher, book.update].join('|')
  )
    return null;
  const groups = new Map<string, (DirectoryRow | null)[]>();
  let count = 0;
  for (const [index, page] of pages.entries()) {
    const header = index === 0 ? 552 : 587;
    const cols = [44, 107, 238, 322, 372];
    const first = page.filter((c) => c.y === header && cols.includes(c.x));
    if (
      first.map((c) => c.str).join('|') !==
      'Town/City|Legislative Body|Position|First Name|Last Name'
    )
      return null;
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
        given && family && supported ? vtMember(book, town, null, given + ' ' + family, day) : null,
      );
      groups.set(town, group);
    }
  }
  if (count !== 792) return null;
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
  return out;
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
      if (!sheet || wb.worksheets.length !== 1 || sheet.rowCount !== 252) return invalid;
      // Only cells A:E. Neither worksheet nor response bytes enter the cache.
      const fields = Array.from({ length: 252 }, (_, i) =>
        [1, 2, 3, 4, 5].map((j) =>
          sheet
            .getRow(i + 1)
            .getCell(j)
            .text.trim(),
        ),
      );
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
