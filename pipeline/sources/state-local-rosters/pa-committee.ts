// The Commissioners' *Current* list is the service evidence. The archived
// winners, write-ins and election result files are never fallback inputs.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRow, DirectoryRead, DirectorySource } from './types.ts';

const page =
  'https://vote.phila.gov/resources-data/election-resources/election-resources/committee-people/';
const directory = 'pa-philadelphia-current-committee';
export const PHILADELPHIA_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'PA',
  name: 'Current Committee People',
  publisher: 'Philadelphia City Commissioners',
  url: page,
  hosts: ['vote.phila.gov'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://metadata.phila.gov/#help/help-faqs/what-are-the-terms-of-use/',
    sentence: null,
    readOn: '2026-12-20',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'bodyPage', 'asOf'],
  notes:
    'OpenDataPhilly lists these files as city open data. Check the live Current section before reading the reviewed edition in memory. Keep only committee membership facts. The workbook modification date is separate from the live review date.',
};

// Last modification of the published workbook, not a personal term date.
// A different file or a changed target requires rechecking the edition.
export const philadelphiaFiles = {
  democratic: {
    unit: 'Philadelphia County Democratic Party',
    link: 'Democratic',
    code: 'DEM',
    url: 'https://vote.phila.gov/media/2026_DEMOCRATIC_COMMITTEEPEOPLE_10_06.xlsx',
    hash: 'e1f58b6c205a0f2bb02c1890d6d8b9d2103eb750a549864aec66b3c362f98b85',
    modified: '2026-10-06',
    rows: 2545,
  },
  republican: {
    unit: 'Philadelphia County Republican Party',
    link: 'Republican',
    code: 'REP',
    url: 'https://vote.phila.gov/media/2026_REPUBLICAN_COMMITTEEPEOPLE.xlsx',
    hash: '26a540fed170b1d075dc065c60fbfaae6a6c0d32b4a833deb0c68c40bbb64803',
    modified: '2026-06-08',
    rows: 304,
  },
} as const;
const parties = ['democratic', 'republican'] as const;
type Party = (typeof parties)[number];
export function currentPhiladelphiaLinks(html: string) {
  const $ = load(html);
  const heading = $('main h4').filter((_, el) => words($(el).text()) === 'Current:');
  const list = heading.next();
  if (
    heading.length !== 1 ||
    words(heading.prevAll('h3').first().text()) !== 'Committee People' ||
    !list.is('ul') ||
    list.find('a').length !== 2
  )
    return false;
  return parties.every((party) => {
    const file = philadelphiaFiles[party];
    const link = list.find('a').filter((_, el) => words($(el).text()) === file.link);
    return link.length === 1 && link.attr('href') === file.url;
  });
}

// No worksheet address, contact, annotation or other cell enters a stored read.
export function philadelphiaMember(
  party: Party,
  race: string,
  label: string,
  name: string,
  day: string,
): DirectoryRow | null {
  const file = philadelphiaFiles[party];
  const holder = holderName(name);
  if (
    !holder ||
    /\b(?:vacant|vacancy|vacancies|unfilled|unknown|pending|resigned|withdrawn|disputed|elected|winner|nominee|candidate|write[- ]in)\b/iu.test(
      name,
    ) ||
    holder.full !== words(name) ||
    !/^\d{2}-\d{2} (DEM|REP)$/u.test(race) ||
    !race.endsWith(' ' + file.code) ||
    label !== file.link.toUpperCase()
  )
    return null;
  const row = directoryRow({
    directory,
    unit: { state: 'PA', name: file.unit, kind: null, county: null },
    officeTitle: 'Committee People',
    seat: race,
    holder,
    party,
    readOn: day,
    asOf: file.modified,
    sourceUrl: page,
    bodyPage: file.url,
    quote: ['Committee People', 'Current:', file.link, race, label, holder.full].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

async function readFileRows(bytes: Buffer, party: Party, day: string) {
  const file = philadelphiaFiles[party];
  if (createHash('sha256').update(bytes).digest('hex') !== file.hash) return null;
  // Only hash-verified, small spreadsheets enter the in-memory reader.
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  const sheet = book.worksheets[0];
  if (
    book.worksheets.length !== 1 ||
    !sheet ||
    sheet.rowCount !== file.rows + 1 ||
    book.modified.toISOString().slice(0, 10) !== file.modified
  )
    return null;
  const values = (i: number) =>
    [1, 2, 3].map((column) => words(sheet.getRow(i).getCell(column).text));
  if (values(1).join('|') !== 'Race|Party|Name') return null;
  const rows: DirectoryRow[] = [];
  for (let i = 2; i <= sheet.rowCount; i++) {
    const [race, label, name] = values(i);
    const row = philadelphiaMember(party, race ?? '', label ?? '', name ?? '', day);
    if (!row) return null;
    rows.push(row);
  }
  return rows;
}

async function get(ctx: RunContext, url: string) {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'PA',
      class: 'adapter',
      transientStream: true,
      maxBytes: 750000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url } as const;
  return Buffer.concat(chunks);
}

export async function readPhiladelphiaCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const html = await get(ctx, page);
  if (!Buffer.isBuffer(html)) return html;
  if (!currentPhiladelphiaLinks(html.toString('utf8')))
    return { kind: 'format', directory, url: page };
  const rows: DirectoryRow[] = [];
  for (const party of parties) {
    const { url } = philadelphiaFiles[party];
    const bytes = await get(ctx, url);
    if (!Buffer.isBuffer(bytes)) return bytes;
    const batch = await readFileRows(bytes, party, ctx.today);
    if (!batch) return { kind: 'format', directory, url };
    rows.push(...batch);
  }
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 3, 0, 0),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
