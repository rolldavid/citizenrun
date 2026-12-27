// Puts the Ohio county boards of elections' lists of all officials into the owner-saves folder as
// contact-free JSON, one file for each county. Run locally with
//   pnpm exec tsx pipeline/owner-saves/oh-officials.ts --to "$OWNER_SAVES_DIR" --table rows.csv
// or with --county-files adams.json allen.json ... (the clean blocks a reading wrote), or with
// --official-screens adams.html allen.html ... (the boards' pages with ALL OFFICIALS selected,
// saved by hand and named by county). A page is cleaned in memory; never put one under
// OWNER_SAVES_DIR. Nothing printed holds a name: only counts, line numbers and office codes.
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { z } from 'zod';
import { CsvFormatError, readDelimited } from '../lib/csv.ts';
import { repoRoot } from '../lib/paths.ts';
import {
  OH_BOE_LOOKUP_COUNTIES,
  ohioBoeCountyUrl,
  ohioBoeRows,
  parseUsDate,
  readOhioBoeBlocks,
} from '../sources/state-local-rosters/oh-boe-lookup.ts';
import type { OhioBoeBlock, OhioBoeCounty } from '../sources/state-local-rosters/oh-boe-lookup.ts';
import {
  OHIO_OFFICIALS_FOLDER,
  isCleanOhioBlock,
  projectOhioOfficials,
} from '../sources/state-local-rosters/oh-officials-save.ts';
import type { OhioOfficialsPage } from '../sources/state-local-rosters/oh-officials-save.ts';
import { byteOrder } from '../sources/state-local-rosters/pdf-roster-helpers.ts';
import { words } from '../sources/state-local-rosters/types.ts';

const MAX_INPUT = 20_000_000;
const BLOCK_CELLS = [
  'title',
  'total_seats',
  'term_years',
  'office_code',
  'name',
  'party',
  'term_begin',
  'term_end',
  'next_election',
  'status',
] as const;
/** The columns `rows.csv` must have; it may have others, which are not read. */
export const OHIO_OFFICIALS_COLUMNS = [
  'county_fips',
  'county',
  'read_at',
  'page_date',
  ...BLOCK_CELLS,
] as const;
type Column = (typeof OHIO_OFFICIALS_COLUMNS)[number];
type Cells = Readonly<Record<(typeof BLOCK_CELLS)[number], string>>;

export type OhioOfficialsReport = {
  readonly counties: number;
  readonly blocks: number;
  readonly vacant: number;
  readonly in_office: number;
  readonly no_place: number;
  readonly no_office: number;
  readonly over_seats: number;
  readonly unread: number;
  /** Lines left out because a cell looks like contact data or has no known form. */
  readonly withheld: readonly string[];
  /** Office codes whose place is not known, with their county. */
  readonly unknown_codes: readonly string[];
};

/** A stop with a message that is safe to print: it never holds a cell's text or a path. */
class InputError extends Error {
  override readonly name = 'InputError';
}

type Page = OhioOfficialsPage & { readonly withheld: readonly string[] };

function countOf(cell: string): number | null {
  return /^\d{1,3}$/u.test(cell) && Number(cell) > 0 ? Number(cell) : null;
}

function dayOf(cell: string): string | null {
  return /^20\d\d-\d\d-\d\d$/u.test(cell) ? cell : parseUsDate(cell);
}

/** One row of cells as a block; null when one of them may not be stored. */
function blockOf(cells: Cells): OhioBoeBlock | null {
  const status = cells.status.toLowerCase();
  if (status !== '' && status !== 'vacant' && status !== 'appointed') return null;
  const block: OhioBoeBlock = {
    title: cells.title,
    totalSeats: countOf(cells.total_seats),
    termYears: countOf(cells.term_years),
    officeCode: cells.office_code === '' ? null : cells.office_code.toUpperCase(),
    name: status === 'vacant' ? '' : cells.name,
    party: cells.party === '' ? null : cells.party.toUpperCase(),
    termBegin: dayOf(cells.term_begin),
    termEnd: dayOf(cells.term_end),
    nextElection: dayOf(cells.next_election),
    status,
  };
  return isCleanOhioBlock(block) ? block : null;
}

function countyOf(fips: string, where: string): OhioBoeCounty {
  const county = OH_BOE_LOOKUP_COUNTIES.find((entry) => entry.fips === fips);
  if (county === undefined) throw new InputError(where);
  return county;
}

function instantOf(cell: string, where: string): Date {
  const at = /^20\d\d-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z$/u.test(cell)
    ? Date.parse(cell)
    : NaN;
  if (!Number.isFinite(at)) throw new InputError(where);
  return new Date(at);
}

/** The pages of a table with one line for each person or empty seat; a county's lines share a date. */
async function pagesOfTable(bytes: Buffer): Promise<Page[]> {
  let columns: ReadonlyMap<string, number> | null = null;
  const pages = new Map<
    string,
    OhioOfficialsPage & { readonly blocks: OhioBoeBlock[]; readonly withheld: string[] }
  >();
  const lines = readDelimited(Readable.from([bytes]), {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  });
  for await (const { line, record } of lines) {
    if (columns === null) {
      columns = new Map(record.map((name, i) => [name.trim(), i]));
      const missing = OHIO_OFFICIALS_COLUMNS.filter((name) => !columns?.has(name));
      if (missing.length > 0) throw new InputError(`missing columns: ${missing.join(', ')}`);
      continue;
    }
    const at = columns;
    const cell = (name: Column): string => words(record[at.get(name) ?? -1] ?? '');
    const where = `line ${String(line)}`;
    const county = countyOf(cell('county_fips'), where);
    const pageDate = dayOf(cell('page_date'));
    const capturedAt = instantOf(cell('read_at'), where);
    if (pageDate === null || cell('county').toLowerCase() !== county.county.toLowerCase()) {
      throw new InputError(where);
    }
    let page = pages.get(county.fips);
    if (page === undefined) {
      page = { county, capturedAt, pageDate, blocks: [], withheld: [] };
      pages.set(county.fips, page);
    } else if (page.pageDate !== pageDate || page.capturedAt.getTime() !== capturedAt.getTime()) {
      throw new InputError(where);
    }
    const cells = Object.fromEntries(BLOCK_CELLS.map((name) => [name, cell(name)])) as Cells;
    const block = blockOf(cells);
    if (block === null) page.withheld.push(where);
    else page.blocks.push(block);
  }
  return [...pages.values()];
}

const CellSchema = z
  .union([z.string(), z.number(), z.null()])
  .transform((v) => words(String(v ?? '')));
const CountyFileSchema = z.object({
  county_fips: z.string(),
  county: z.string(),
  read_at: z.string(),
  page_date: z.string(),
  blocks: z.array(z.object(Object.fromEntries(BLOCK_CELLS.map((name) => [name, CellSchema])))),
});

function pageOfCountyFile(bytes: Buffer): Page {
  const file = CountyFileSchema.parse(JSON.parse(bytes.toString('utf8')));
  const county = countyOf(file.county_fips, 'county_fips');
  const pageDate = dayOf(file.page_date);
  if (pageDate === null || file.county !== county.county) throw new InputError('page_date');
  const blocks = file.blocks.map((cells) => blockOf(cells as Cells));
  return {
    county,
    capturedAt: instantOf(file.read_at, 'read_at'),
    pageDate,
    blocks: blocks.filter((block) => block !== null),
    withheld: blocks.flatMap((block, i) =>
      block === null ? [`${county.county} block ${String(i + 1)}`] : [],
    ),
  };
}

function pageOfScreen(name: string, bytes: Buffer, savedAt: Date): Page {
  const county = OH_BOE_LOOKUP_COUNTIES.find((entry) => `${entry.slug}.html` === name);
  if (county === undefined) throw new InputError('file name');
  if (bytes.length > 8_000_000) throw new InputError('screen size');
  const html = new TextDecoder().decode(bytes);
  const $ = load(html);
  const title = words($('title').text()).replace(/\s*,\s*Ohio,?$/u, '');
  const expectedUrl = ohioBoeCountyUrl(county.slug);
  const origin = /<!--\s*saved from url=\(\d+\)(\S+)\s*-->/iu.exec(html)?.[1];
  const bodyText = words(($('body').html() ?? html).replace(/<[^>]+>/gu, ' '));
  if (
    title !== `Elected Officials - ${county.county}` ||
    $('select[name="cmbDistrictCat"] option[selected]').attr('value') !== 'X3' ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text())) ||
    $('base').length > 0 ||
    /\b(?:captcha|access denied)\b/iu.test(bodyText) ||
    (origin !== undefined && origin !== expectedUrl) ||
    (origin === undefined && /saved from url=/iu.test(html))
  ) {
    throw new InputError('not the list of all officials');
  }
  const page = readOhioBoeBlocks(html, { readOn: savedAt.toISOString().slice(0, 10) });
  if (page === null) throw new InputError('page date');
  return {
    county,
    capturedAt: savedAt,
    pageDate: page.asOf,
    blocks: page.blocks.filter(isCleanOhioBlock),
    withheld: page.blocks.flatMap((block, i) =>
      isCleanOhioBlock(block) ? [] : [`${county.county} card ${String(i + 1)}`],
    ),
  };
}

const inside = (path: string, root: string) => path === root || path.startsWith(root + sep);

export type OhioOfficialsInput = 'table' | 'county-files' | 'official-screens';

/** Writes one clean file for each county of the input and reports counts only. */
export async function prepareOhioOfficials(
  kind: OhioOfficialsInput,
  files: readonly string[],
  dir: string,
  now: Date,
): Promise<OhioOfficialsReport> {
  if (files.length === 0 || (kind === 'table' && files.length !== 1) || !isAbsolute(dir)) {
    throw new InputError('usage');
  }
  const root = await realpath(dir);
  const repo = await realpath(repoRoot());
  if (inside(root, repo) || inside(repo, root) || !(await lstat(root)).isDirectory()) {
    throw new InputError('folder');
  }
  const pages: Page[] = [];
  for (const path of files) {
    const file = await realpath(path);
    const info = await lstat(path);
    if (inside(file, root) || inside(file, repo) || !info.isFile() || info.size > MAX_INPUT) {
      throw new InputError('input');
    }
    const bytes = await readFile(file);
    if (kind === 'table') pages.push(...(await pagesOfTable(bytes)));
    else if (kind === 'county-files') pages.push(pageOfCountyFile(bytes));
    else pages.push(pageOfScreen(basename(file).toLowerCase(), bytes, info.mtime));
  }
  if (pages.length === 0) throw new InputError('no rows');
  if (new Set(pages.map((page) => page.county.fips)).size !== pages.length)
    throw new InputError('county');

  const total = { blocks: 0, vacant: 0, in_office: 0, no_place: 0, no_office: 0, over_seats: 0 };
  let unread = 0;
  const unknown: string[] = [];
  const written = pages.map((page) => {
    const file = projectOhioOfficials(page, now);
    if (file === null) throw new InputError(`county ${page.county.fips}`);
    const { counts, unknownCodes } = ohioBoeRows(page.blocks, {
      county: page.county.county,
      sourceUrl: ohioBoeCountyUrl(page.county.slug),
      readOn: page.capturedAt.toISOString().slice(0, 10),
      today: now.toISOString().slice(0, 10),
      asOf: page.pageDate,
    });
    total.blocks += page.blocks.length;
    total.vacant += counts.vacant;
    total.in_office += counts.accepted;
    total.no_place += counts.noPlace;
    total.no_office += counts.noOffice;
    total.over_seats += counts.overSeats;
    unread += counts.invalid;
    unknown.push(...unknownCodes.map((code) => `${page.county.county} ${code}`));
    return file;
  });

  const out = join(root, OHIO_OFFICIALS_FOLDER);
  await mkdir(out, { recursive: true, mode: 0o700 });
  if ((await realpath(out)) !== out) throw new InputError('folder');
  const there = new Set(await readdir(out));
  const again = written.find((file) => there.has(file.name));
  if (again !== undefined) throw new InputError(`${again.name}, which is there already`);
  for (const file of written) {
    await writeFile(join(out, file.name), file.body, { flag: 'wx', mode: 0o600 });
  }
  return {
    counties: pages.length,
    ...total,
    unread,
    withheld: pages.flatMap((page) => page.withheld),
    unknown_codes: unknown.sort(byteOrder),
  };
}

const FLAGS: ReadonlyMap<string, OhioOfficialsInput> = new Map([
  ['--table', 'table'],
  ['--county-files', 'county-files'],
  ['--official-screens', 'official-screens'],
]);

const entry = process.argv[1];
if (entry && resolve(entry) === fileURLToPath(import.meta.url)) {
  const [to, dir, flag, ...files] = process.argv.slice(2);
  const kind = FLAGS.get(flag ?? '');
  if (to !== '--to' || !dir || kind === undefined || files.length === 0) {
    process.stderr.write(
      `Use --to "$OWNER_SAVES_DIR" with --table rows.csv, --county-files <county.json> ... or --official-screens <county.html> ...\nColumns of the table: ${OHIO_OFFICIALS_COLUMNS.join(',')}\n`,
    );
    process.exitCode = 1;
  } else {
    try {
      process.stdout.write(
        `${JSON.stringify(await prepareOhioOfficials(kind, files, dir, new Date()))}\n`,
      );
    } catch (error) {
      const known = error instanceof InputError || error instanceof CsvFormatError;
      process.stderr.write(
        `Could not prepare the lists. Stopped at: ${known ? error.message : 'the input files'}\n`,
      );
      process.exitCode = 1;
    }
  }
}
