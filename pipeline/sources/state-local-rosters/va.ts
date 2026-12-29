// Virginia: the Department of Elections' election schedules for local offices (its "Calendars &
// Schedules" page). Each schedule is a PDF table of every county, city or town with the seats,
// districts or wards of one kind of office and, for each upcoming year, how many seats are elected
// there and, where the schedule prints it, the term. The schedules name no officeholder; they give
// each seat's election years and term, the seat labels and the council's size, and the city council
// schedule the mayor's term. Tables are read by the position of each figure under its year's
// column, since the text alone loses which year a figure belongs to. The Department's address and
// phone in each page's heading are never read (D-084).
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const VA_SCHEDULES_PAGE =
  'https://www.elections.virginia.gov/casting-a-ballot/calendars-schedules/';

export const VA_ELECT_SCHEDULES: DirectorySource = {
  key: 'va-elect-local-schedules',
  state: 'VA',
  name: 'Election schedules for local offices',
  publisher: 'Virginia Department of Elections',
  url: VA_SCHEDULES_PAGE,
  hosts: ['www.elections.virginia.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://www.elections.virginia.gov/privacy-policy/',
    sentence: null,
    readOn: '2026-12-05',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'termYears',
    'selection',
    'electionMonth',
    'electionYears',
    'seatsByYear',
  ],
  notes:
    'One PDF table per kind of local office; seats, districts and election years for every locality, read by column position.',
};

/** The schedules read, by the link text the schedules page gives each. */
export type ScheduleKind = {
  readonly link: string;
  readonly office: string;
  readonly unitKind: DirectoryUnitKind;
  /** The table has a mayor's term column beside the council's. */
  readonly mayor: boolean;
};

export const VA_SCHEDULE_KINDS: readonly ScheduleKind[] = [
  {
    link: 'Board of Supervisors',
    office: 'Board of Supervisors',
    unitKind: 'county',
    mayor: false,
  },
  { link: 'City Council', office: 'City Council', unitKind: 'city', mayor: true },
  { link: 'Town Council', office: 'Town Council', unitKind: 'town', mayor: true },
  { link: 'County School Board', office: 'School Board', unitKind: 'county', mayor: false },
  { link: 'City School Board', office: 'School Board', unitKind: 'city', mayor: false },
  { link: 'Town School Board Schedule', office: 'School Board', unitKind: 'town', mayor: false },
  {
    link: 'Soil and Water Directors',
    office: 'Soil and Water Conservation District Directors',
    unitKind: 'special_district',
    mayor: false,
  },
];

const PAGE_MAX_BYTES = 2_000_000;
const PDF_MAX_BYTES = 20_000_000;

/** The schedules the page links, by kind; each link's first https PDF target. */
export function findSchedules(
  html: string,
  base: string = VA_SCHEDULES_PAGE,
): { readonly kind: ScheduleKind; readonly url: string }[] {
  const $ = load(html);
  const found = new Map<string, string>();
  $('a[href]').each((_, element) => {
    const text = words($(element).text());
    const kind = VA_SCHEDULE_KINDS.find((k) => k.link === text);
    if (kind === undefined || found.has(kind.link)) return;
    let url: URL;
    try {
      url = new URL(($(element).attr('href') ?? '').trim(), base);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' || !/\.pdf$/iu.test(url.pathname)) return;
    found.set(kind.link, url.toString());
  });
  return VA_SCHEDULE_KINDS.flatMap((kind) => {
    const url = found.get(kind.link);
    return url === undefined ? [] : [{ kind, url }];
  });
}

/** A piece of text on a PDF page: its left edge, baseline and width in page units. */
export type PdfItem = {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
};

/** The text pieces of every page, in the order the PDF holds them. */
export async function pdfItems(bytes: Uint8Array): Promise<PdfItem[][]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const pages: PdfItem[][] = [];
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const items: PdfItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = words(item.str);
      if (str === '') continue;
      const transform = item.transform as readonly number[];
      items.push({
        str,
        x: Math.round(transform[4] ?? 0),
        y: Math.round(transform[5] ?? 0),
        width: Math.round(item.width),
      });
    }
    pages.push(items);
  }
  return pages;
}

type Field = 'seats' | 'term' | 'mayorTerm';
type Column = { readonly year: number; readonly field: Field; readonly center: number };

const SAME_LINE = 3;
const COLUMN_REACH = 18;
/** Page furniture below this baseline (page numbers) is not table content. */
const FOOTER_Y = 60;

const center = (item: PdfItem): number => item.x + item.width / 2;

/** The baselines of a page's table headers (rows of two or more years), top first. */
function headerRows(items: readonly PdfItem[]): number[] {
  const years = items.filter((item) => /^20\d\d$/u.test(item.str));
  const rows: number[] = [];
  for (const year of years) {
    const sameLine = years.filter((y) => Math.abs(y.y - year.y) <= SAME_LINE).length;
    if (sameLine >= 2 && !rows.some((y) => Math.abs(y - year.y) <= SAME_LINE)) rows.push(year.y);
  }
  return rows.sort((a, b) => b - a);
}

/** The year and figure columns under one header, and the baseline below which its rows start. */
function columnsOf(items: readonly PdfItem[], headerY: number): { columns: Column[]; top: number } {
  const years = items.filter((item) => /^20\d\d$/u.test(item.str));
  const yearCols = years
    .filter((y) => Math.abs(y.y - headerY) <= SAME_LINE)
    .map((y) => ({ year: Number(y.str), center: center(y) }))
    .sort((a, b) => a.center - b.center);
  const subs = items
    .filter((item) => item.y < headerY - 1 && item.y >= headerY - 45)
    .filter((item) => item.str === 'Term' || item.str === 'No.' || item.str === '# of Seats');
  const nearestYear = (x: number): number => {
    let best = yearCols[0];
    for (const col of yearCols) {
      if (best === undefined || Math.abs(col.center - x) < Math.abs(best.center - x)) best = col;
    }
    return best?.year ?? 0;
  };
  const columns: Column[] = [];
  if (subs.length === 0) {
    for (const col of yearCols)
      columns.push({ year: col.year, field: 'seats', center: col.center });
    return { columns, top: headerY - SAME_LINE };
  }
  for (const col of yearCols) {
    const mine = subs
      .filter((sub) => nearestYear(center(sub)) === col.year)
      .sort((a, b) => a.x - b.x);
    const names = mine.map((sub) => sub.str);
    const fields: Field[] =
      names.join('|') === 'Term|No.|Term'
        ? ['mayorTerm', 'seats', 'term']
        : names.join('|') === 'No.|Term'
          ? ['seats', 'term']
          : names.map((name): Field => (name === 'Term' ? 'term' : 'seats'));
    mine.forEach((sub, i) => {
      const field = fields[i];
      if (field !== undefined) columns.push({ year: col.year, field, center: center(sub) });
    });
  }
  const top = Math.min(...subs.map((sub) => sub.y)) - SAME_LINE;
  return { columns, top };
}

/** One figure of a table: the seats or term of one locality's seat in one year. */
export type ScheduleFact = {
  readonly unit: string;
  /** The county a town lies in, where the table states it. */
  readonly county: string | null;
  readonly seat: string | null;
  /** A name printed to the right of the figures: the soil and water district a locality is in. */
  readonly district: string | null;
  /** Whether the table's localities are counties or cities, where its header says. */
  readonly area: 'county' | 'city' | null;
  readonly year: number;
  readonly field: Field;
  readonly value: number;
  readonly line: string;
};

type Layout = { readonly columns: Column[]; readonly top: number };

/** The column a figure sits under, if it sits under one. */
function columnFor(layout: Layout, item: PdfItem): Column | null {
  const c = center(item);
  let nearest: Column | null = null;
  for (const col of layout.columns) {
    const distance = Math.abs(col.center - c);
    if (distance <= COLUMN_REACH && (nearest === null || distance < Math.abs(nearest.center - c))) {
      nearest = col;
    }
  }
  return nearest;
}

const isFigure = (item: PdfItem): boolean => /^\d{1,2}$/u.test(item.str);
const byPosition = (a: PdfItem, b: PdfItem): number => b.y - a.y || a.x - b.x;

/** Items grouped into lines that share a baseline, top first. */
function linesOf(items: readonly PdfItem[]): PdfItem[][] {
  const lines: PdfItem[][] = [];
  for (const item of [...items].sort(byPosition)) {
    const line = lines.find((l) => Math.abs((l[0]?.y ?? 0) - item.y) <= SAME_LINE);
    if (line === undefined) lines.push([item]);
    else line.push(item);
  }
  return lines.map((line) => [...line].sort((a, b) => a.x - b.x));
}

const lineText = (items: readonly PdfItem[]): string =>
  words(items.map((item) => item.str).join(' '));

/**
 * A table of localities: a locality's name at the left edge, then either its figures on the
 * same line or, indented beneath it, one line of figures per district, ward or seat.
 */
function localityFacts(
  body: readonly PdfItem[],
  layout: Layout,
  start: string | null,
  area: ScheduleFact['area'],
  headerUnitX: number | null = null,
): { facts: ScheduleFact[]; unit: string | null } {
  const facts: ScheduleFact[] = [];
  const firstColumn = Math.min(...layout.columns.map((col) => col.center));
  const lastColumn = Math.max(...layout.columns.map((col) => col.center));
  const labels = (line: readonly PdfItem[]) =>
    line.filter((item) => center(item) < firstColumn - 30 && !/^\d+$/u.test(item.str));
  const hasFigure = (line: readonly PdfItem[]) =>
    line.some((item) => isFigure(item) && columnFor(layout, item) !== null);
  const isFootnote = (line: readonly PdfItem[], labelItems: readonly PdfItem[]) => {
    if (labelItems.some((item) => item.str.includes(':') || item.str.length > 60)) return true;
    if (headerUnitX !== null && labelItems.some((item) => item.x < headerUnitX - 2)) return true;
    return !hasFigure(line) && lineText(labelItems).endsWith('.');
  };
  const lines = linesOf(body);
  const dataLines = lines.filter((line) => !isFootnote(line, labels(line)));
  const unitLevel =
    headerUnitX ?? Math.min(...dataLines.flatMap((line) => labels(line).map((item) => item.x)));
  let unit = start;
  for (const line of dataLines) {
    const labelItems = labels(line);
    const unitText = lineText(labelItems.filter((item) => item.x <= unitLevel + 8));
    const seatText = lineText(labelItems.filter((item) => item.x > unitLevel + 8));
    if (unitText !== '') unit = unitText;
    if (unit === null) continue;
    const district = lineText(
      line.filter((item) => item.x > lastColumn + COLUMN_REACH && !isFigure(item)),
    );
    for (const item of line) {
      const column = isFigure(item) ? columnFor(layout, item) : null;
      if (column === null) continue;
      facts.push({
        unit,
        county: null,
        seat: seatText === '' ? null : seatText,
        district: district === '' ? null : district,
        area,
        year: column.year,
        field: column.field,
        value: Number(item.str),
        line: lineText(line),
      });
    }
  }
  return { facts, unit };
}

const TOWN_CODE = /^\d{4}$/u;
const BRACKETED = /\[[^\]]*\]?/gu;
/** How far above or below its code a town's wrapped name or note may print. */
const ROW_REACH = 12;

/**
 * A table of towns: each town's four-digit code anchors its row, and the county is printed on the
 * county's first town. A town's name and any bracketed note may wrap a little above or below the
 * code. A town whose name ends in a colon has its figures on the lines beneath it, one line for
 * the mayor and one for each ward or district.
 */
function townFacts(
  body: readonly PdfItem[],
  layout: Layout,
  codeX: number,
  start: string | null,
): { facts: ScheduleFact[]; notes: string[]; county: string | null } {
  const facts: ScheduleFact[] = [];
  const notes: string[] = [];
  const firstColumn = Math.min(...layout.columns.map((col) => col.center));
  const isLabel = (item: PdfItem): boolean =>
    item.x > codeX + 6 && center(item) < firstColumn - 30 && !isFigure(item);
  const anchors = body
    .filter((item) => TOWN_CODE.test(item.str) && Math.abs(item.x - codeX) <= 12)
    .sort(byPosition);
  const topOf = (i: number): number => {
    const anchor = anchors[i];
    if (anchor === undefined) return Number.NEGATIVE_INFINITY;
    const previous = anchors[i - 1];
    return Math.min(
      anchor.y + ROW_REACH,
      previous === undefined ? Infinity : (previous.y + anchor.y) / 2,
    );
  };
  let county = start;
  anchors.forEach((anchor, i) => {
    const bottom = Math.max(anchor.y - ROW_REACH, topOf(i + 1));
    const own = body.filter((item) => item.y <= topOf(i) && item.y >= bottom && item !== anchor);
    const below = body.filter((item) => item.y < bottom && item.y > topOf(i + 1));
    const countyText = lineText(own.filter((item) => item.x < codeX - 6).sort(byPosition));
    if (countyText !== '') county = countyText;
    const nameText = lineText(own.filter(isLabel).sort(byPosition));
    const name = words(nameText.replace(BRACKETED, ' ')).replace(/:$/u, '');
    if (name === '') return;
    const lines = linesOf(below);
    let note = nameText.includes('[') ? nameText.slice(nameText.indexOf('[')) : '';
    while (note !== '' && !note.includes(']') && lines.length > 0) {
      const next = lines.shift() ?? [];
      note = words(`${note} ${lineText(next.filter(isLabel))}`);
    }
    if (note !== '') notes.push(`${name}: ${note}`);
    const push = (figures: readonly PdfItem[], seat: string | null, line: string): void => {
      for (const item of figures) {
        const column = columnFor(layout, item);
        if (column === null) continue;
        facts.push({
          unit: name,
          county,
          seat,
          district: null,
          area: null,
          year: column.year,
          field: column.field,
          value: Number(item.str),
          line,
        });
      }
    };
    const figures = own
      .filter((item) => isFigure(item) && Math.abs(item.y - anchor.y) <= SAME_LINE)
      .sort((a, b) => a.x - b.x);
    // The quote leaves out the town's code: a code before a name such as "St. Paul" reads as a
    // street address.
    push(figures, null, `${name} ${lineText(figures)}`);
    for (const line of lines) {
      const seat = lineText(line.filter(isLabel));
      if (seat === '') continue;
      push(line.filter(isFigure), seat, `${name}: ${lineText(line)}`);
    }
  });
  return { facts, notes, county };
}

/** The figures of a schedule's pages, each under its locality, seat, year and column. */
export function scheduleFacts(pages: readonly (readonly PdfItem[])[]): {
  facts: ScheduleFact[];
  notes: string[];
  month: number | null;
  pagesRead: number;
} {
  const facts: ScheduleFact[] = [];
  const notes: string[] = [];
  let month: number | null = null;
  let unit: string | null = null;
  let county: string | null = null;
  let pagesRead = 0;
  for (const items of pages) {
    const headers = headerRows(items);
    if (headers.length === 0) continue;
    pagesRead += 1;
    const heading = lineText(items.filter((item) => item.y > (headers[0] ?? 0)).sort(byPosition));
    if (month === null && /\bNovember\b/u.test(heading)) month = 11;
    if (month === null && /\bMay\b/u.test(heading)) month = 5;
    headers.forEach((headerY, h) => {
      const layout = columnsOf(items, headerY);
      if (layout.columns.length === 0) return;
      const floor = Math.max(FOOTER_Y, (headers[h + 1] ?? 0) + SAME_LINE);
      const body = items.filter((item) => item.y < layout.top && item.y > floor);
      const code = items.find(
        (item) => item.str === 'Code' && item.y < headerY && item.y >= layout.top - SAME_LINE,
      );
      if (code === undefined) {
        const firstColumn = Math.min(...layout.columns.map((col) => col.center));
        const headerLabels = items.filter(
          (item) =>
            Math.abs(item.y - headerY) <= SAME_LINE &&
            !/^20\d\d$/u.test(item.str) &&
            center(item) < firstColumn - 30,
        );
        const label = lineText(headerLabels);
        const headerUnitX =
          headerLabels.length > 0 ? Math.min(...headerLabels.map((item) => item.x)) : null;
        const area = /^Count(?:y|ies)\b/iu.test(label)
          ? 'county'
          : /^Cit(?:y|ies)\b/iu.test(label)
            ? 'city'
            : null;
        const read = localityFacts(body, layout, unit, area, headerUnitX);
        facts.push(...read.facts);
        unit = read.unit;
      } else {
        const read = townFacts(body, layout, code.x, county);
        facts.push(...read.facts);
        notes.push(...read.notes);
        county = read.county;
      }
    });
  }
  return { facts, notes, month, pagesRead };
}

/** The separately elected office a figure belongs to (the mayor, a vice mayor), or null for a seat. */
function officeOf(fact: ScheduleFact): string | null {
  if (fact.seat === 'Mayor') return 'Mayor';
  if (fact.field !== 'mayorTerm') return null;
  return fact.seat ?? 'Mayor';
}

/** A schedule's rows: one per locality and seat, and one per mayor where the table gives one. */
export function scheduleRows(
  facts: readonly ScheduleFact[],
  kind: ScheduleKind,
  month: number | null,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRow[] {
  const groups = new Map<string, ScheduleFact[]>();
  for (const fact of facts) {
    const office = officeOf(fact);
    const key = JSON.stringify([
      fact.unit,
      fact.area,
      fact.county,
      fact.district,
      office,
      office === null ? fact.seat : null,
    ]);
    groups.set(key, [...(groups.get(key) ?? []), fact]);
  }
  const rows: DirectoryRow[] = [];
  for (const group of groups.values()) {
    const first = group[0];
    if (first === undefined) continue;
    const office = officeOf(first);
    const seatFacts = office === null ? group.filter((f) => f.field === 'seats') : group;
    const termFacts = office === null ? group.filter((f) => f.field === 'term') : group;
    const seatsByYear: Record<string, number> = {};
    if (office === null) for (const fact of seatFacts) seatsByYear[String(fact.year)] = fact.value;
    const years = [...new Set(seatFacts.map((f) => f.year))].sort((a, b) => a - b);
    const terms = [...new Set(termFacts.map((f) => f.value))];
    // A soil and water district spans localities: the district is the unit, and the county or
    // city whose voters elect these directors is the seat.
    const district = kind.unitKind === 'special_district' ? first.district : null;
    const districtSeat =
      district === null
        ? null
        : first.unit === 'Roanoke' && first.area !== null
          ? first.area === 'county'
            ? 'Roanoke County'
            : 'Roanoke City'
          : first.unit;
    rows.push(
      directoryRow({
        directory: VA_ELECT_SCHEDULES.key,
        unit: {
          state: 'VA',
          name: district ?? first.unit,
          kind: kind.unitKind,
          county: district === null ? first.county : first.area === 'county' ? first.unit : null,
        },
        officeTitle: office ?? kind.office,
        bodyName: office === null ? kind.office : null,
        seat: districtSeat ?? (office === null ? first.seat : null),
        selection: 'elected',
        termYears: terms.length === 1 ? (terms[0] ?? null) : null,
        electionMonth: month,
        electionYears: years,
        seatsByYear: Object.keys(seatsByYear).length === 0 ? null : seatsByYear,
        sourceUrl: source.sourceUrl,
        quote: [...new Set(group.map((f) => f.line))].join(' / '),
        readOn: source.readOn,
      }),
    );
  }
  return rows;
}

/** Reads a schedule's pages; tests pass their own. */
export type PdfItemsReader = (bytes: Uint8Array) => Promise<PdfItem[][]>;

/** Reads the schedules page, then every schedule it links, through the fetcher. */
export async function readVirginiaSchedules(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = VA_ELECT_SCHEDULES.key;
  const readItems = deps.pdfItems ?? pdfItems;
  const page = await fetchBody(ctx, VA_SCHEDULES_PAGE, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'VA',
  });
  if (page.kind !== 'ok') return readFailure(key, page);
  const schedules = findSchedules(Buffer.from(page.bytes).toString('utf8'), page.finalUrl);
  if (schedules.length === 0) return { kind: 'not_found', directory: key, url: page.finalUrl };
  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unread: string[] = [];
  let documents = 1;
  for (const { kind, url } of schedules) {
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: PDF_MAX_BYTES,
      state: 'VA',
    });
    if (file.kind === 'deferred') return readFailure(key, file);
    if (file.kind === 'refused') {
      refused.push(url);
      continue;
    }
    if (file.kind === 'fetch_error') {
      failed.push(url);
      continue;
    }
    documents += 1;
    let pages: PdfItem[][];
    try {
      pages = await readItems(file.bytes);
    } catch {
      failed.push(url);
      continue;
    }
    const { facts, notes, month } = scheduleFacts(pages);
    unread.push(...notes.map((note) => `${kind.link}: ${note}`));
    if (facts.length === 0) {
      unread.push(`${kind.link}: no table read`);
      continue;
    }
    rows.push(...scheduleRows(facts, kind, month, { sourceUrl: file.finalUrl, readOn: ctx.today }));
  }
  const clean = cleanRows(rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
