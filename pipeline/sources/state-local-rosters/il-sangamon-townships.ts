// The clerk publishes township-specific reports on transient links. Resolve only links
// on the public index, in memory. Never use a download address as public evidence.
import { load } from 'cheerio';
import { words } from './types.ts';
import type { PdfItem } from './va.ts';

export function sangamonTownLinks(html: Buffer | string) {
  const $ = load(html);
  if ($('h1').length !== 1 || words($('h1').text()) !== 'Township Officials') return null;
  const links = new Map<string, string>();
  const paths = new Set<string>();
  for (const a of $('a').toArray()) {
    const label = words($(a).text());
    if (!label.endsWith(' Township Officials')) continue;
    const town = label.slice(0, -' Township Officials'.length);
    const target = URL.parse($(a).attr('href') ?? '');
    if (
      !/^[A-Z][A-Za-z .'-]*$/.test(town) ||
      links.has(town) ||
      !target ||
      target.origin !== 'https://sangamondepartments.blob.core.windows.net' ||
      target.username ||
      target.password ||
      target.hash ||
      !/^\/dnnfiles\/Clerk\/Elected-Officials\/(?:documents\/_notes|Local\/(?:2026%20Updates|documents))\/(?:[a-zA-Z0-9_.-]|%20)+\.pdf$/i.test(
        target.pathname,
      ) ||
      paths.has(target.pathname) ||
      [...target.searchParams.keys()].sort().join(',') !== 'si,sig,sr,sv' ||
      [...target.searchParams.values()].some((v) => !v)
    )
      return null;
    paths.add(target.pathname);
    links.set(town, target.href);
  }
  return links.size === 26 && new Set([...links.keys()].map((t) => t.toLowerCase())).size === 26
    ? links
    : null;
}

const roles = ['Clerk', 'Supervisor', 'Highway Commissioner', 'Trustee'];
function unique(items: readonly PdfItem[], label: string) {
  const cells = items.filter((i) => i.str === label);
  return cells.length === 1 ? cells[0] : undefined;
}
const YEAR_CELL_RE = /^(20\d{2})(\*)?$/u;

function nearestTermCell(
  line: readonly PdfItem[],
  target: PdfItem,
  leftBound: number,
  rightBound: number,
): PdfItem | undefined {
  let best: PdfItem | undefined;
  let bestDist = Infinity;
  for (const item of line) {
    if (item.x <= leftBound || item.x >= rightBound) continue;
    if (!YEAR_CELL_RE.test(item.str.trim())) continue;
    const dist = Math.abs(item.x - target.x);
    if (dist < bestDist) {
      bestDist = dist;
      best = item;
    } else if (dist === bestDist) {
      best = undefined;
    }
  }
  return best;
}

export type SangamonTownEntry = {
  readonly role: string;
  readonly first: string;
  readonly last: string;
  readonly appointed: boolean;
};

// A reformatted register can move columns. Use both heading text and positions,
// not the PDF text stream order. Omit vacancies and extra notes; recognize trailing `*`
// on a term year (e.g. `2025*`) as an appointed fill-in and drop only a bad single line.
export function sangamonTownEntries(
  pages: readonly PdfItem[][],
  town: string,
): SangamonTownEntry[] | null {
  const page = pages[0];
  if (pages.length !== 1 || !page) return null;
  const title = unique(page, town + ' Township Officials');
  const office = unique(page, 'Office');
  if (
    !title ||
    !office ||
    title.y <= office.y ||
    page.filter((i) => /Township Officials$/i.test(i.str)).length !== 1
  )
    return null;
  const headers = page.filter((i) => Math.abs(i.y - office.y) <= 2);
  const first = unique(headers, 'First Name'),
    mdl = unique(headers, 'Mdl'),
    last = unique(headers, 'Last Name'),
    address = unique(headers, 'Address'),
    begin = unique(headers, 'Begins'),
    end = unique(headers, 'Ends') ?? unique(headers, 'Term Ends'),
    party = unique(headers, 'Party');
  if (
    !first ||
    !last ||
    !address ||
    !begin ||
    !end ||
    !party ||
    !(
      office.x < first.x &&
      first.x + 36 < last.x &&
      last.x + 36 < address.x &&
      address.x < begin.x &&
      begin.x + 20 < end.x &&
      end.x + 20 < party.x
    )
  )
    return null;
  for (const col of [begin, end]) {
    if (
      col.str !== 'Term Ends' &&
      page.filter(
        (i) =>
          i.str === 'Term' && i.y > office.y && i.y < office.y + 18 && Math.abs(i.x - col.x) < 6,
      ).length !== 1
    )
      return null;
  }
  const beginEndMid = (begin.x + end.x) / 2;
  const endPartyMid = (end.x + party.x) / 2;
  const entries: SangamonTownEntry[] = [];
  for (const role of roles) {
    const members = page.filter((i) => i.str === role && i.y < office.y && i.x < first.x - 18);
    const maxSeats = role === 'Trustee' ? 4 : 1;
    if (members.length === 0 || members.length > maxSeats) continue;
    for (const member of members) {
      const line = page.filter((i) => Math.abs(i.y - member.y) < 2);
      const at = (header: PdfItem, tolerance: number) => {
        const found = line.filter((i) => Math.abs(i.x - header.x) <= tolerance);
        return found.length === 1 ? found[0] : undefined;
      };
      const given = at(first, 18),
        family = at(last, 18);
      const beginCell = nearestTermCell(line, begin, address.x, beginEndMid);
      const endCell = nearestTermCell(line, end, beginEndMid, endPartyMid);
      const beginMatch = beginCell ? YEAR_CELL_RE.exec(beginCell.str.trim()) : null;
      const endMatch = endCell ? YEAR_CELL_RE.exec(endCell.str.trim()) : null;
      const appointed = beginMatch?.[2] === '*' || endMatch?.[2] === '*';
      const extraRight = line.filter((i) => i.x > party.x + 20);
      const hasDisallowedRight = extraRight.some(
        (i) => !(appointed && /^Appointed\s+202[56]$/iu.test(i.str.trim())),
      );
      const unexpectedBetweenNames = line.some(
        (i) =>
          i.x > (given?.x ?? 0) &&
          i.x < (family?.x ?? 0) &&
          !(mdl !== undefined && Math.abs(i.x - mdl.x) <= 18),
      );
      if (
        !given ||
        !family ||
        given.x >= family.x ||
        unexpectedBetweenNames ||
        beginMatch?.[1] !== '2025' ||
        endMatch?.[1] !== '2029' ||
        hasDisallowedRight
      )
        continue;
      entries.push({ role, first: given.str, last: family.str, appointed });
    }
  }
  return entries;
}
