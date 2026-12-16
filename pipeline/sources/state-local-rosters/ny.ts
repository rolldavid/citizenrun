// New York: the Department of State's Local Government Handbook, the state's published reference on
// its counties, cities, towns and villages. The Department publishes no list of local officeholders;
// its handbook's chapters carry two tables that state unit facts: each county's chief administrative
// official, legislative body and number of members (with the charter counties marked), and each
// city's form of government and number of council members. Those tables are read here, each row as
// written. The county table credits the New York State Association of Counties and the city table
// the 2007 directory of the New York Conference of Mayors, so the rows are older than the read.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

const HANDBOOK = 'https://video.dos.ny.gov/lg/handbook/html/';
export const NY_COUNTY_CHAPTER = `${HANDBOOK}county_government.html`;
export const NY_CITY_CHAPTER = `${HANDBOOK}city_government.html`;

export const NY_DOS_HANDBOOK: DirectorySource = {
  key: 'ny-dos-local-government-handbook',
  state: 'NY',
  name: 'Local Government Handbook: county and city tables',
  publisher: 'New York Department of State',
  url: NY_COUNTY_CHAPTER,
  hosts: ['video.dos.ny.gov'],
  form: 'html',
  cadence: 'on_publication',
  terms: {
    decision: 'no_terms_found',
    url: 'https://dos.ny.gov/disclaimer',
    sentence: null,
    readOn: '2026-12-14',
  },
  fields: ['bodyName', 'formOfGovernment', 'bodySize'],
  notes:
    "Each county's chief administrative official, legislative body and number of members, and each city's form of government and council size. The city table is from a 2007 directory.",
};

const PAGE_MAX_BYTES = 2_000_000;

type Source = { readonly sourceUrl: string; readonly readOn: string };

/** The rows of the table whose header row starts with `first` and includes `needs`, as cell texts. */
function tableRows($: CheerioAPI, first: string, needs: string): string[][] | null {
  let found: string[][] | null = null;
  $('table').each((_, table) => {
    if (found !== null) return;
    const header = $(table)
      .find('thead tr')
      .first()
      .find('th, td')
      .map((__, cell) => words($(cell).text()))
      .get();
    if (header[0] !== first || !header.includes(needs)) return;
    const body: string[][] = [];
    $(table)
      .find('tbody tr')
      .each((__, tr) => {
        body.push(
          $(tr)
            .find('td, th')
            .map((___, cell) => words($(cell).text()))
            .get(),
        );
      });
    found = body;
  });
  return found;
}

/** A footnote mark (`[2]`) taken off a cell. */
function withoutNote(cell: string): string {
  return words(cell.replace(/\[\d+\]/gu, ''));
}

/** A whole count of members, or null. */
function count(cell: string): number | null {
  const match = /^(\d{1,3})\b/u.exec(withoutNote(cell));
  if (match === null) return null;
  const value = Number(match[1]);
  return value > 0 ? value : null;
}

/**
 * The county table (Table 1 of the county chapter): one unit row per county with its chief
 * administrative official as the form of government, its legislative body and its number of members.
 */
export function parseCountyTable(
  html: string,
  source: Source,
): { rows: DirectoryRow[]; unread: string[] } {
  const $ = load(html);
  const found = tableRows($, 'County', 'Chief Administrative Official');
  if (found === null) return { rows: [], unread: [] };
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  for (const cells of found) {
    const [countyCell = '', official = '', body = '', members = ''] = cells;
    const name = withoutNote(countyCell).replace(/\*+$/u, '').trim();
    if (cells.length < 4 || name === '' || /^\*/u.test(countyCell)) {
      if (cells.join(' ').trim() !== '' && !/^\*/u.test(countyCell)) unread.push(cells.join(' | '));
      continue;
    }
    const bodySize = count(members);
    rows.push(
      directoryRow({
        directory: NY_DOS_HANDBOOK.key,
        unit: { state: 'NY', name, kind: 'county', county: null },
        bodyName: withoutNote(body) === '' ? null : withoutNote(body),
        formOfGovernment: withoutNote(official) === '' ? null : withoutNote(official),
        bodySize,
        sourceUrl: source.sourceUrl,
        quote: cells.slice(0, 4).join(' | '),
        readOn: source.readOn,
      }),
    );
  }
  return { rows, unread };
}

/**
 * The city table (Table 1 of the city chapter): one unit row per city with its form of government
 * and the number of council members it states (`6+Mayor` is six members besides the mayor).
 */
export function parseCityTable(
  html: string,
  source: Source,
): { rows: DirectoryRow[]; unread: string[] } {
  const $ = load(html);
  const found = tableRows($, 'City', 'Form of Government');
  if (found === null) return { rows: [], unread: [] };
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  for (const cells of found) {
    const [city = '', , , form = '', members = ''] = cells;
    const name = withoutNote(city);
    if (cells.length < 5 || name === '' || withoutNote(form) === '') {
      if (cells.join(' ').trim() !== '') unread.push(cells.join(' | '));
      continue;
    }
    rows.push(
      directoryRow({
        directory: NY_DOS_HANDBOOK.key,
        unit: { state: 'NY', name, kind: 'city', county: null },
        formOfGovernment: withoutNote(form),
        bodySize: count(members),
        sourceUrl: source.sourceUrl,
        quote: [name, withoutNote(form), withoutNote(members)].join(' | '),
        readOn: source.readOn,
      }),
    );
  }
  return { rows, unread };
}

/** Reads the county and city chapters through the fetcher. */
export async function readNewYorkHandbook(ctx: RunContext): Promise<DirectoryRead> {
  const key = NY_DOS_HANDBOOK.key;
  const chapters = [
    { url: NY_COUNTY_CHAPTER, parse: parseCountyTable },
    { url: NY_CITY_CHAPTER, parse: parseCityTable },
  ];
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  for (const [index, chapter] of chapters.entries()) {
    const page = await fetchBody(ctx, chapter.url, {
      class: 'adapter',
      maxBytes: PAGE_MAX_BYTES,
      state: 'NY',
    });
    if (page.kind !== 'ok') {
      if (index === 0 || page.kind === 'deferred') return readFailure(key, page);
      (page.kind === 'refused' ? refused : failed).push(chapter.url);
      continue;
    }
    documents += 1;
    const parsed = chapter.parse(Buffer.from(page.bytes).toString('utf8'), {
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(chapter.url);
    rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }
  if (rows.length === 0) return { kind: 'not_found', directory: key, url: NY_COUNTY_CHAPTER };
  const clean = cleanRows(rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: unread,
  };
}
