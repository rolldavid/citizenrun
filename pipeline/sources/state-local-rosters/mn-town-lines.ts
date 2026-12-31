// Rewrites the non-standard layouts of ten Minnesota county lists of town officers into the
// plain line forms the county directory reader parses (`Aurora Township`, `Clerk: Ada Example 2028`).
import { pdfRotatedPageLines } from './batch23-shared.ts';
import type { PdfLine } from './batch23-shared.ts';

type Officer = {
  readonly town: string;
  readonly office: string;
  readonly name: string;
  readonly term?: string;
};

const OFFICE_SRC = String.raw`(?:vice[- ]?chair(?:man|person)?|chair(?:man|person|woman)?|chm|sup(?:ervisor|v)?\.?(?:\s*-?\s*(?:seat\s*)?(?:[1-5]|[A-E])\b\.?)?|(?:town\s+)?clerk\s*[/&-]\s*treas(?:urer)?\.?|(?:town\s+)?clerk|treas(?:urer)?\.?)`;
const OFFICE_START_RE = new RegExp(
  String.raw`^(?:\d{3,6}\s+)?(${OFFICE_SRC})(?=\s|$)[\s:]*(.*)$`,
  'iu',
);
const OFFICE_END_RE = new RegExp(String.raw`^(.*?)\s*(${OFFICE_SRC})$`, 'iu');
const OFFICE_ONLY_RE = new RegExp(String.raw`^${OFFICE_SRC}$`, 'iu');
const CONTACT_RE = /\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}.*$|\S+@\S+/gu;
const YEAR_RE = /\b(20[2-3]\d)\s*$/u;

const title = (s: string): string =>
  s === s.toUpperCase()
    ? s
        .toLowerCase()
        .replace(/(^|[\s.'-])([a-z])/gu, (_m, a: string, b: string) => a + b.toUpperCase())
    : s;

function office(raw: string): string {
  const s = raw.toLowerCase();
  if (s.startsWith('vice')) return 'Supervisor';
  if (s.startsWith('ch')) return 'Chairman';
  if (s.startsWith('sup')) return 'Supervisor';
  if (s.includes('clerk') && s.includes('treas')) return 'Clerk/Treasurer';
  return s.includes('clerk') ? 'Clerk' : 'Treasurer';
}

/** Two to five words of letters; anything with a digit, `vacant` or `appointed` is not a name. */
function person(raw: string): string | null {
  const s = title(
    raw
      .replace(CONTACT_RE, '')
      .replace(/[*#]+/gu, '')
      .replace(/\s+/gu, ' ')
      .replace(/[\s,;-]+$/u, '')
      .trim(),
  );
  if (/\d|\b(?:vacant|vacancy|open|tbd|appointed|po box|mn)\b/iu.test(s)) return null;
  const n = s.split(' ').length;
  return n >= 2 && n <= 5 ? s : null;
}

function emit(officers: readonly Officer[]): string[] {
  const out: string[] = [];
  let town = '';
  for (const o of officers) {
    if (o.town !== town) out.push(`${title(o.town)} Township`);
    town = o.town;
    out.push(`${o.office}: ${o.name}${o.term === undefined ? '' : ` ${o.term}`}`);
  }
  return out;
}

const add = (
  list: Officer[],
  town: string,
  rawOffice: string,
  rawName: string,
  term?: string,
): void => {
  const name = person(rawName);
  if (town !== '' && name !== null) {
    list.push({ town, office: office(rawOffice), name, ...(term === undefined ? {} : { term }) });
  }
};

/** Steele: `AURORA 106-19 23A TERM`, then `SUPV <name> <phone> <street> <zip> 2029`. */
function steele(lines: readonly string[]): Officer[] {
  const list: Officer[] = [];
  let town = '';
  for (const line of lines) {
    const head = /^([A-Z][A-Z .'-]+?)\s+\d{2,3}-\d{2}(?:\s+\d{1,2}[A-Z])?(?:\s+TERM)?$/u.exec(line);
    if (head !== null) town = head[1] ?? '';
    else if (/^(?:CITY OF|MAYOR)\b/u.test(line)) town = '';
    const row = OFFICE_START_RE.exec(line);
    if (row !== null) {
      add(
        list,
        town,
        row[1] ?? '',
        (row[2] ?? '').replace(/\s+\(?\d.*$/u, ''),
        YEAR_RE.exec(line)?.[1],
      );
    }
  }
  return list;
}

/** Pennington: a row of five names under `Chairman | Supervisor | Supervisor | Clerk | Treasurer`. */
function pennington(lines: readonly string[]): Officer[] {
  const list: Officer[] = [];
  let heads: string[] = [];
  for (const line of lines) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length === 5 && cells.every((c) => OFFICE_ONLY_RE.test(c))) heads = cells;
    else if (
      heads.length === 5 &&
      cells.length === 6 &&
      !/^(?:home|cell|e-?mail)\b/iu.test(cells[0] ?? '') &&
      !cells.some((c) => /\d|@/u.test(c))
    ) {
      const town = (cells[0] ?? '')
        .replace(/\*/gu, '')
        .replace(/\s([a-z])$/u, '$1')
        .trim();
      heads.forEach((h, i) => {
        add(list, town, h, cells[i + 1] ?? '');
      });
    }
  }
  return list;
}

/** Winona: the first cell is the kind of place: `TWP | Elba Twp | Clerk | <name> | <phone>`. */
function winona(lines: readonly string[]): Officer[] {
  const list: Officer[] = [];
  for (const line of lines) {
    const [kind, town, raw, name] = line.split('|').map((c) => c.trim());
    if (kind !== 'TWP' || raw === undefined || !OFFICE_ONLY_RE.test(raw)) continue;
    add(list, (town ?? '').replace(/\s+Twp\.?$/iu, ''), raw, name ?? '');
  }
  return list;
}

/** Traverse: a bare town in capitals, then `Sup. 1 <name>`, `Clerk <name> <phone> 2028`. */
function traverse(lines: readonly string[]): Officer[] {
  const list: Officer[] = [];
  let town = '';
  for (const line of lines) {
    const row = OFFICE_START_RE.exec(line);
    if (row !== null) {
      const term = YEAR_RE.exec(line)?.[1];
      add(
        list,
        town,
        row[1] ?? '',
        (row[2] ?? '').replace(/\s+(?:20\d\d(?:\/20\d\d)?)\s*$/u, ''),
        term,
      );
    } else if (/^[A-Z][A-Z .'-]{2,}$/u.test(line) && !/\b(?:OFFICERS|CITY|CITIES)\b/u.test(line)) {
      town = line;
    }
  }
  return list;
}

/** Le Sueur: the hours of the meeting run into the office; a new town starts after a treasurer. */
function leSueur(lines: readonly string[]): Officer[] {
  const list: Officer[] = [];
  let town = '';
  let closed = true;
  for (const line of lines) {
    const cells = line.split('|').map((c) => c.trim());
    const at = cells.findIndex(
      (c, i) => i < 2 && (i === 1 ? OFFICE_ONLY_RE : OFFICE_END_RE).test(c),
    );
    if (at < 0) continue;
    const raw = at === 1 ? (cells[1] ?? '') : (OFFICE_END_RE.exec(cells[0] ?? '')?.[2] ?? '');
    const kind = office(raw);
    if (closed && at === 1 && /^[A-Z][A-Za-z. ]+$/u.test(cells[0] ?? '') && kind !== 'Treasurer') {
      town = cells[0] ?? '';
      closed = false;
    }
    add(list, town, raw, (cells[at + 1] ?? '').replace(/,\s*(?:chair|vice).*$/iu, ''));
    if (kind.endsWith('Treasurer')) closed = true;
  }
  return list;
}

/** Watonwan: `<name>-Chairman | <address> | <phone>` under a bare town and `Name | Address | Phone`. */
function watonwan(lines: readonly string[]): Officer[] {
  const list: Officer[] = [];
  let town = '';
  lines.forEach((line, i) => {
    if (/^Name \| Address/iu.test(line)) town = lines[i - 1] ?? '';
    const row = /^(.+?)\s*-\s*([^|]+?)\s*\|/u.exec(line);
    if (row !== null && OFFICE_ONLY_RE.test(row[2] ?? ''))
      add(list, town, row[2] ?? '', row[1] ?? '');
  });
  return list;
}

/** Mille Lacs: `BorgholmTwp/Range: ...` and five cells whose names run into the house number. */
function milleLacs(lines: readonly string[]): Officer[] {
  const list: Officer[] = [];
  const seen = new Set<string>();
  let heads: string[] = [];
  for (const line of lines) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells[0] === 'Township' && cells.length === 6) heads = cells.slice(1);
    const town = /^(.+?)\s*Twp\/Range:/u.exec(cells[0] ?? '')?.[1];
    if (town === undefined || cells.length !== 6 || seen.has(town)) continue;
    seen.add(town);
    heads.forEach((h, i) => {
      const cell = cells[i + 1] ?? '';
      const chair = /-\s*Chair/iu.test(cell);
      add(
        list,
        town,
        chair ? 'Chairman' : h,
        cell.replace(/(?:P\.?\s*O\.?\s*Box|\d|-\s*(?:Vice|Chair)).*$/iu, ''),
      );
    });
  }
  return list;
}

/** Red Lake: `Equality A | Chairman | <name>`, and below it a seat letter or a month, or nothing. */
function redLake(lines: readonly string[]): Officer[] {
  const list: Officer[] = [];
  let town = '';
  for (const line of lines) {
    const [first, raw, name, , term] = line.split('|').map((c) => c.trim());
    if (raw === undefined || !OFFICE_ONLY_RE.test(raw)) continue;
    if (/^chair/iu.test(raw)) town = (first ?? '').replace(/\s+[A-E]$/u, '');
    const parsedYear = YEAR_RE.exec(term ?? '')?.[1];
    // Red Lake's 2025 workbook includes older terms; keep only 2027+ terms when printed.
    if (parsedYear !== undefined && Number(parsedYear) < 2027) continue;
    add(list, town, raw, name ?? '', parsedYear);
  }
  return list;
}

/** Renville, a page printed sideways and read by its rows: `<town> | <office> | <name> | ... | <term>`. */
function renville(lines: readonly string[]): Officer[] {
  const list: Officer[] = [];
  for (const line of lines) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 4 || !OFFICE_ONLY_RE.test(cells[1] ?? '')) continue;
    add(
      list,
      cells[0] ?? '',
      cells[1] ?? '',
      cells[2] ?? '',
      YEAR_RE.exec(cells.at(-1) ?? '')?.[1],
    );
  }
  return list;
}

/** Wilkin: `Campbell | Clerk | <name>` is the town, and `City of Campbell | Clerk | <name>` the city. */
function townColumn(lines: readonly string[]): Officer[] {
  const list: Officer[] = [];
  for (const line of lines) {
    const [town, raw, name] = line.split('|').map((c) => c.trim());
    if (raw === undefined || !OFFICE_ONLY_RE.test(raw) || /^(?:city of\b|$)/iu.test(town ?? '')) {
      continue;
    }
    add(list, town ?? '', raw, name ?? '');
  }
  return list;
}

const LAYOUTS: Readonly<Record<string, (lines: readonly string[]) => Officer[]>> = {
  'mn-steele-local-directory': steele,
  'mn-pennington-local-directory': pennington,
  'mn-winona-local-directory': winona,
  'mn-traverse-local-directory': traverse,
  'mn-le-sueur-local-directory': leSueur,
  'mn-watonwan-townships-directory': watonwan,
  'mn-mille-lacs-townships-directory': milleLacs,
  'mn-red-lake-local-directory': redLake,
  'mn-renville-local-directory': renville,
  'mn-wilkin-local-directory': townColumn,
};

/** The lists whose pages are printed sideways: read them with `pdfRotatedPageLines`. */
export const MN_TURNED_PAGES: ReadonlySet<string> = new Set(['mn-renville-local-directory']);

/** The rows of a page printed sideways, with the reading direction back on `x`. */
export async function turnedPdfPageLines(
  bytes: Uint8Array,
): Promise<readonly (readonly PdfLine[number][])[][]> {
  const pages = await pdfRotatedPageLines(bytes, 3);
  return pages.map((rows) => rows.map((row) => row.map((it) => ({ ...it, x: it.y, y: it.x }))));
}

/** The list's lines in the plain form, or the lines as they came for every other directory. */
export function tidyMnTownLines(directory: string, lines: string[]): string[] {
  const layout = LAYOUTS[directory];
  if (layout === undefined) return lines;
  const officers = layout(lines);
  return officers.length === 0 ? lines : emit(officers);
}
