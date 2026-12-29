// Vertical, two-panel Illinois county clerk registers. Keep only title, name,
// election and term columns. Contact columns are adjacent to the name.
// Review a new byte digest and the dated report before adding a new edition.
import { createHash } from 'node:crypto';
import type { RunContext } from '../../lib/runner.ts';
import {
  acceptEdition,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  parseSlashDate,
  readFailure,
  rowCarriesContact,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

export const rockIsland = {
  key: 'il-17161-elected-officials',
  url: 'https://www.rockislandcountyil.gov/DocumentCenter/View/291/Elected-Officials-Listing-PDF',
  fips: '17161',
  county: 'Rock Island',
  digest: '751f3534337fc4fcba046b198690e098f05d28bf3270b9db7883275e1c2ad9b4',
  pages: 49,
  date: '8/28/2026',
  asOf: '2026-08-28',
  first: '2026-12-21',
  until: '2027-05-01',
};
export type IllinoisRegister = typeof rockIsland;
export const registerPeriod = (book: IllinoisRegister, day: string, termEnd?: string | null) => {
  if (day < book.first) return false;
  if (termEnd === '2029') return day <= '2029-04-30';
  if (termEnd === '2027') return day <= '2027-04-30';
  return day < book.until;
};

const rules = [
  ['Twp', 'Supervisor', 'township-supervisor', 'township-board', 'Supervisor', 1],
  ['Twp', 'Clerk', 'township-clerk', 'township-officer', 'Clerk', 1],
  ['Twp', 'Trustee', 'township-trustees', 'township-board', 'Board of Trustees', 4],
  ['Twp', 'Rd Comm', 'highway-commissioner', 'township-officer', 'Highway Commissioner', 1],
  ['Twp', 'Road Comm', 'highway-commissioner', 'township-officer', 'Highway Commissioner', 1],
  [
    'Twp',
    'Road Commissioner',
    'highway-commissioner',
    'township-officer',
    'Highway Commissioner',
    1,
  ],
  ['Village', 'President', 'village-president', 'mayor', 'President', 1],
  ['Village', 'Trustee', 'village-trustees', 'city-council', 'Board of Trustees', 6],
  ['City', 'Mayor', 'mayor', 'mayor', 'Mayor', 1],
] as const;

export function registerRole(heading: string, title: string) {
  const m = /^([A-Z][A-Za-z .'-]+) (Twp|Village|City)$/.exec(heading);
  const rule = rules.find(([type, role]) => type === m?.[2] && role === title);
  if (!m?.[1] || !rule) return null;
  const [type, , template, officeType, office, size] = rule;
  const kind = type === 'Twp' ? 'township' : 'city';
  const label = type === 'Twp' ? 'township' : type.toLowerCase();
  return { unit: m[1] + ' ' + label, kind, template, officeType, office, size } as const;
}

const unsafe =
  /\b(?:vacant|vacancy|open|unfilled|not|none|pending|tbd|unknown|elect|former|acting|retired|resigned|deceased|interim|deputy|assistant|appointed|appointment|commissioner|clerk|trustee|supervisor|township|office|and|or)\b/i;
export function registerOfficer(
  book: IllinoisRegister,
  heading: string,
  title: string,
  name: string,
  election: string,
  end: string,
  day: string,
  edition: { readonly date: string; readonly asOf: string } = {
    date: book.date,
    asOf: book.asOf,
  },
) {
  const rule = registerRole(heading, title);
  const holder = holderName(name);
  const minAsOf = (() => {
    const parsedBookDate = parseSlashDate(book.date);
    return parsedBookDate && parsedBookDate > book.asOf ? parsedBookDate : book.asOf;
  })();
  if (
    !rule ||
    !registerPeriod(book, day, end) ||
    edition.asOf < minAsOf ||
    edition.asOf > day ||
    parseSlashDate(edition.date) !== edition.asOf ||
    !holder?.first ||
    !holder.last ||
    holder.full !== name ||
    unsafe.test(name) ||
    hasUnsafeComma(name, holder) ||
    !(
      (election === '04/01/2025' && end === '2029') ||
      (rule.size === 6 && election === '04/04/2023' && end === '2027')
    )
  )
    return null;
  const row = directoryRow({
    directory: book.key,
    unit: { state: 'IL', kind: rule.kind, county: book.county, name: heading },
    officeTitle: title,
    holder,
    sourceUrl: book.url,
    termEnd: end,
    asOf: edition.asOf,
    readOn: day,
    quote: [heading, title, name, 'Elected', election, 'Term Up:', end, edition.date].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

// Coordinates are in the source PDF's rotated coordinate system. Roles
// spanning several rows use one title at the beginning of the group.
const slots = [70, 134, 198, 262, 325, 389, 453, 517];
export function registerPanel(
  book: IllinoisRegister,
  page: readonly PdfItem[],
  right: boolean,
  day: string,
  edition: { readonly date: string; readonly asOf: string } = {
    date: book.date,
    asOf: book.asOf,
  },
) {
  const at = (x: number, y: number) => {
    const cells = page.filter((t) => Math.abs(t.x - x) <= 1 && Math.abs(t.y - y) <= 1);
    return cells.length === 1 ? cells[0]?.str : null;
  };
  const heading = at(55, right ? 423 : 19);
  const rows: DirectoryRow[] = [];
  if (!heading) return rows;
  const roleY = right ? 435 : 32,
    nameY = right ? 449 : 45,
    labelY = right ? 690 : 286,
    dataY = right ? 718 : 314;
  for (const [start, x] of slots.entries()) {
    const title = at(x, roleY);
    if (!title) continue;
    const rule = registerRole(heading, title);
    if (!rule || (rule.size > 1 && start + rule.size > slots.length)) continue;
    if (
      rule.size > 1 &&
      slots.slice(start + rule.size).some((c) => at(c + 12, nameY) || at(c, roleY))
    )
      continue;
    const group: DirectoryRow[] = [];
    for (const pos of slots.slice(start, start + rule.size)) {
      const printed = at(pos, roleY);
      // The next line carries appointment details. A vacancy or appointment
      // can keep the election date of the seat, so the date alone is insufficient.
      if (
        page.some((i) => Math.abs(i.x - (pos + 41)) <= 1 && Math.abs(i.y - dataY) <= 3) ||
        page.filter((i) => Math.abs(i.x - pos) <= 1 && Math.abs(i.y - roleY) <= 1).length > 1
      )
        break;
      if (
        (printed !== null && printed !== title) ||
        at(pos + 31, labelY) !== 'Elected' ||
        at(pos + 49, labelY) !== 'Term Up:'
      )
        break;
      const name = at(pos + 12, nameY),
        election = at(pos + 31, dataY),
        term = at(pos + 50, dataY);
      if (!name || !election || !term) break;
      const row = registerOfficer(book, heading, title, name, election, term, day, edition);
      if (!row) break;
      group.push(row);
    }
    if (
      group.length === rule.size &&
      (rule.size !== 6 || group.filter((r) => r.termEnd === '2027').length === 3)
    )
      rows.push(...group);
  }
  return rows;
}

export function parseIllinoisRegister(
  book: IllinoisRegister,
  pages: readonly (readonly PdfItem[])[],
  day: string,
) {
  if (!registerPeriod(book, day) || !pages.length) return null;
  const parsedBookDate = parseSlashDate(book.date);
  const minAsOf = parsedBookDate && parsedBookDate > book.asOf ? parsedBookDate : book.asOf;
  const expectedHeading = book.county.toUpperCase() + ' COUNTY - ELECTED OFFICIALS BY JURISDICTION';
  let edition: { readonly date: string; readonly asOf: string } | null = null;
  const rows: DirectoryRow[] = [];
  for (const page of pages) {
    if (!page.some((i) => i.x === 30 && i.y === 19 && i.str === expectedHeading)) return null;
    const dateItems = page.filter(
      (i) => Math.abs(i.x - 591) <= 2 && Math.abs(i.y - 19) <= 2 && parseSlashDate(i.str) !== null,
    );
    const printedDate = dateItems[0]?.str;
    const parsedDate = printedDate ? parseSlashDate(printedDate) : null;
    if (dateItems.length !== 1 || !printedDate || !parsedDate) return null;
    if (edition === null) {
      edition = { date: printedDate, asOf: parsedDate };
      const dateCheck = acceptEdition({
        today: day,
        editionDate: edition.asOf,
        minEditionDate: minAsOf,
        requireEditionDate: true,
        rowCount: pages.length,
        expectedRowCount: book.pages,
        maxRowDeltaRatio: book.pages > 1 ? 0.1 : 0,
      });
      if (!dateCheck.ok) return null;
    } else if (edition.asOf !== parsedDate || edition.date !== printedDate) {
      return null;
    }
    rows.push(
      ...registerPanel(book, page, false, day, edition),
      ...registerPanel(book, page, true, day, edition),
    );
  }
  if (!edition || !rows.length) return null;
  const check = acceptEdition({
    today: day,
    editionDate: edition.asOf,
    minEditionDate: minAsOf,
    requireEditionDate: true,
    rows,
    minRowCount: 1,
    knownOfficeTitles: new Set(rules.map((r) => r[1])),
  });
  return check.ok ? rows : null;
}

export async function readIllinoisRegister(
  ctx: RunContext,
  book: IllinoisRegister,
  parsePdf: (bytes: Uint8Array) => Promise<PdfItem[][]> = pdfItems,
): Promise<DirectoryRead> {
  const { key: directory, url } = book;
  if (book !== rockIsland || !registerPeriod(book, ctx.today))
    return { kind: 'not_found', directory, url };
  const bad = { kind: 'format', directory, url } as const;
  const parts: Uint8Array[] = [];
  try {
    const res = await ctx.fetcher.stream(
      {
        url,
        state: 'IL',
        class: 'adapter',
        maxBytes: 1000000,
        transientStream: true,
        followRedirect: () => false,
      },
      async (body) => {
        for await (const part of body) {
          if (!(part instanceof Uint8Array)) return 'abort';
          parts.push(part);
        }
        return 'done';
      },
    );
    if (res.kind !== 'streamed') return readFailure(directory, failureOf(url, res));
    if (res.aborted || res.status !== 200 || res.finalUrl !== url)
      return { kind: 'fetch_error', directory, url };
    const bytes = Buffer.concat(parts);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== book.digest) {
      ctx.log.info('local.il_register_edition_changed', { directory, digest });
    }
    const rows = parseIllinoisRegister(book, await parsePdf(bytes), ctx.today);
    if (!rows) return bad;
    return {
      kind: 'ok',
      directory,
      rows,
      counts: countsOf(rows, 1, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  } catch {
    return bad;
  }
}
