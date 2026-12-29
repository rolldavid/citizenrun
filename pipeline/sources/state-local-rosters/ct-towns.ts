// The two SOTS downloads still have 2024 filenames. Both are the September
// 22, 2026 lists. Review replacements before trusting their dates or layout.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  acceptEdition,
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

export const ctBooks = [
  {
    key: 'ct-sots-town-clerks',
    url: 'https://portal.ct.gov/-/media/sots/electionservices/town-clerk/2024/tc-list-5-3-2024.pdf',
    sha: '8cb69135bd33211bbdd221472cd9d137f54fdc1a469f69f803eea035b6afb049',
    header: 'Town Clerks List',
    stamp: 'Tuesday, September 22, 2026 at 12:17:22 PM',
    title: 'Town Clerk',
    pages: 16,
    size: 1,
  },
  {
    key: 'ct-sots-registrars',
    url: 'https://portal.ct.gov/-/media/sots/electionservices/registrar-of-voters/2024/2024-general-election-rov-list.pdf',
    sha: '5e3e1ae59340c1bcd24633c6964c2076b1307de415e44569cd4ab7d832cbe0b5',
    header: 'Registrar of Voters List',
    stamp: 'Tuesday, September 22, 2026 at 12:17:34 PM',
    title: 'Registrar Of Voters',
    pages: 30,
    size: 2,
  },
] as const;
export type CtBook = (typeof ctBooks)[number];
export const ctDate = '2026-09-22';
// Registrars of voters elected in November 2026 take office January 6, 2027 (CGS § 9-190a).
// Town clerks elected in odd-numbered municipal years take office July 1, 2027 in Union (May election)
// and January 3, 2028 in November-election towns (CGS § 9-189).
export const CT_REGISTRAR_TERM_END = '2027-01-05';
export const CT_UNION_CLERK_TERM_END = '2027-06-30';
export const CT_TOWN_CLERK_TERM_END = '2028-01-02';

export function ctTermEnd(book: CtBook | string, town?: string): string {
  const key = typeof book === 'string' ? book : book.key;
  if (key === 'ct-sots-registrars') return CT_REGISTRAR_TERM_END;
  if (town === 'Union') return CT_UNION_CLERK_TERM_END;
  return CT_TOWN_CLERK_TERM_END;
}

const CT_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** Parses a Connecticut SOTS cover timestamp (e.g. `Tuesday, September 22, 2026 at 12:17:22 PM`) into ISO `YYYY-MM-DD`. */
export function parseCtStampDate(stamp: string): string | null {
  const m =
    /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), ([A-Z][a-z]+) (\d{1,2}), (20\d{2}) at \d{1,2}:\d{2}:\d{2} [AP]M$/u.exec(
      stamp,
    );
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const monthIdx = CT_MONTHS.indexOf(m[1] as (typeof CT_MONTHS)[number]);
  if (monthIdx < 0) return null;
  const year = Number(m[3]);
  const dayNum = Number(m[2]);
  const check = new Date(Date.UTC(year, monthIdx, dayNum));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== monthIdx ||
    check.getUTCDate() !== dayNum
  )
    return null;
  return `${String(year)}-${String(monthIdx + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
}

export function ctPeriod(day: string, book?: CtBook | string): boolean {
  const key = typeof book === 'string' ? book : book?.key;
  return day >= '2026-12-20' && (key === undefined || isCtBook(key));
}

/** Active term window plus the 60-day post-term-end hold window for pre-turnover editions. */
export function ctHoldPeriod(
  day: string,
  book?: CtBook | string,
  town?: string,
  holdDays = 60,
): boolean {
  if (day < '2026-12-20') return false;
  const termEnd = book === undefined ? CT_TOWN_CLERK_TERM_END : ctTermEnd(book, town);
  if (day <= termEnd) return true;
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${termEnd}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}
export const isCtBook = (id: string) => ctBooks.some((b) => b.key === id);

export function ctOfficer(
  book: CtBook,
  town: string,
  name: string,
  tag: string,
  day: string,
  partyCode?: string | null,
  edition: { readonly stamp: string; readonly asOf: string } = {
    stamp: book.stamp,
    asOf: ctDate,
  },
) {
  const holder = holderName(name);
  // An appointed clerk does not establish that the elected template applies.
  // § 9-192 provides for an appointed replacement in the registrar office.
  // Neither deputy registrars nor assistants have the listed registrar title.
  if (
    !ctPeriod(day, book) ||
    edition.asOf < ctDate ||
    edition.asOf > day ||
    parseCtStampDate(edition.stamp) !== edition.asOf ||
    !/^[A-Za-z]+(?: [A-Za-z]+)*$/.test(town) ||
    !(tag === 'Elec' || tag === 'Re-e' || (book.size === 2 && tag === 'Appo')) ||
    !holder?.first ||
    !holder.last ||
    holder.full !== name ||
    (name.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(name)) ||
    /\b(?:deputy|vacant|vacancy|interim|acting|associate|assistant|unknown|election|registrar|clerk|elect|pending|former|resigned|deceased|office|tbd|open|unfilled|unavailable)\b/i.test(
      name,
    )
  )
    return null;
  const party = partyCode === 'D' || partyCode === 'R' || partyCode === 'U' ? partyCode : null;
  const townLabel = party ? `${town} (${party})` : town;
  const row = directoryRow({
    directory: book.key,
    unit: { state: 'CT', kind: null, name: town, county: null },
    officeTitle: book.title,
    holder,
    party,
    asOf: edition.asOf,
    readOn: day,
    sourceUrl: book.url,
    // Omit contact lines. Keep the printed party code (when known) and election qualifier.
    quote: [book.header, edition.stamp, name, townLabel, book.title + ' ' + tag].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

// CGS § 9-190a speaks of municipalities which elect registrars. A pair
// tagged Appo alone does not establish an elective office in this town.
export function hasElection(group: readonly { quote: string }[]) {
  return group.some((r) => / (?:Elec|Re-e)$/.test(r.quote));
}

export function ctPages(book: CtBook, pages: readonly (readonly PdfItem[])[], day: string) {
  const cover = pages[0];
  const stampItem = cover?.find((p) => p.y === 54 && parseCtStampDate(p.str) !== null);
  const asOf = stampItem ? parseCtStampDate(stampItem.str) : null;
  const dateCheck = acceptEdition({
    today: day,
    editionDate: asOf,
    minEditionDate: ctDate,
    requireEditionDate: true,
  });
  if (
    !ctPeriod(day, book) ||
    pages.length < 2 ||
    !cover?.some((p) => p.str === 'State of Connecticut' && p.y === 713) ||
    !cover.some((p) => p.str === book.header && p.y === 569) ||
    !stampItem ||
    !asOf ||
    !dateCheck.ok
  )
    return null;
  const edition = { stamp: stampItem.str, asOf };
  const towns = new Map<string, (DirectoryRow | null)[]>();
  for (const page of pages.slice(1)) {
    for (const [index, cell] of page.entries()) {
      if (!/\b(?:Town Clerk|Registrar Of Voters)\b/i.test(cell.str)) continue;
      const m =
        /^([A-Za-z ]+) \(([A-Z]{1,2})\) (Town Clerk|Registrar Of Voters) (Elec|Re-e|Appo|Unkn)$/.exec(
          cell.str,
        );
      const name = page[index - 1];
      if (
        !m?.[1] ||
        !m[2] ||
        !m[4] ||
        m[3] !== book.title ||
        !name ||
        ![32, 331].includes(cell.x) ||
        cell.x !== name.x ||
        ![10, 11].includes(name.y - cell.y)
      )
        return null;
      const town = m[1];
      const partyCode = m[2];
      const group = towns.get(town) ?? [];
      group.push(ctOfficer(book, town, name.str, m[4], day, partyCode, edition));
      towns.set(town, group);
    }
  }
  if (towns.size !== 169) return null;
  const out: DirectoryRow[] = [];
  for (const group of towns.values()) {
    if (group.length !== book.size) return null;
    if (!group.every((r) => r !== null) || !hasElection(group)) continue;
    const keys = new Set(
      group.map((r) => nameKey(r.holder?.first ?? null, r.holder?.last ?? null)),
    );
    if (!keys.has(null) && keys.size === book.size) out.push(...group);
  }
  const shapeCheck = acceptEdition({
    today: day,
    editionDate: asOf,
    minEditionDate: ctDate,
    requireEditionDate: true,
    units: [...towns.keys()],
    expectedUnitCount: 169,
    rows: out,
    knownOfficeTitles: new Set([book.title]),
  });
  return shapeCheck.ok ? out : null;
}

export async function readCtTown(
  ctx: RunContext,
  book: CtBook,
  parsePdf: (bytes: Uint8Array) => Promise<PdfItem[][]> = pdfItems,
): Promise<DirectoryRead> {
  const { key: directory, url } = book;
  if (!ctBooks.includes(book) || !ctPeriod(ctx.today, book))
    return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      state: 'CT',
      class: 'adapter',
      transientStream: true,
      followRedirect: () => false,
      maxBytes: 750000,
    },
    async (stream) => {
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return readFailure(directory, failureOf(url, response));
  if (response.aborted || response.finalUrl !== url || response.status !== 200)
    return { kind: 'fetch_error', directory, url };
  const bytes = Buffer.concat(chunks);
  const invalid = { kind: 'format', directory, url } as const;
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== book.sha) {
    ctx.log.info('local.ct_town_edition_changed', { directory, digest });
  }
  let pages: PdfItem[][];
  try {
    pages = await parsePdf(bytes);
  } catch {
    return invalid;
  }
  const rows = ctPages(book, pages, ctx.today);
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
