// The California State Controller's Government Compensation in California raw exports (PIPE-pay).
// The export page lists one file per calendar year and employer type; the files of every complete
// year from 2018 to the newest (D-1024) are stored as `datasets/ca-gcc/<year>/`. Each file is
// streamed and only the elected positions of cities, counties, special districts and school
// districts are kept. Columns are read by their header names: a person's name, an employee id or a
// department is never read into a record (D-084, D-116).
import type { Readable } from 'node:stream';
import { load } from 'cheerio';
import { bucketKeys } from '../../lib/bucket.ts';
import { readDelimited } from '../../lib/csv.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readZipSequential } from '../../lib/zip-stream.ts';
import { PAY_FIRST_YEAR, loadTitleMap } from '../../pay/data-files.ts';
import type { TitleMapFile } from '../../pay/data-files.ts';
import { noRecords } from '../../pay/register.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import { normalizePosition } from '../../pay/units.ts';
import type { UnitKind } from '../../pay/units.ts';
import { ensureDatasetFile, openDatasetFile, readEditionRecord } from '../dataset.ts';

export const SOURCE_IDS = ['ca-gcc'] as const;

export const CA_GCC_ID = 'ca-gcc';
export const CA_GCC_DATASET = 'ca-gcc';
/** The raw export page of the `ca-gcc` row in data/sources.yaml. */
export const CA_GCC_PAGE_URL = 'https://publicpay.ca.gov/Reports/RawExport.aspx';

/** Records waiting between the zip reader and the stage; the reader pauses when it is full. */
const CHANNEL_CAPACITY = 512;

/** A header that lacks a column the reader needs. Names the column, never a value of the file. */
export class CaGccHeaderError extends Error {
  override readonly name = 'CaGccHeaderError';
  readonly column: string;

  constructor(column: string) {
    super(`the compensation export has no ${column} column`);
    this.column = column;
  }
}

/** No edition of the register is stored: nothing was downloaded or seeded (OI-local-fetches). */
export class CaGccUnavailableError extends Error {
  override readonly name = 'CaGccUnavailableError';

  constructor() {
    super('no edition of the compensation export is stored');
  }
}

/** A header cell as the reader compares it: lower case letters and digits only. */
function headerKey(cell: string): string {
  return cell
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * The header names the reader looks for, each with the names it accepts. The retirement
 * contribution is the sum of the employer's pension, employee-share and deferred compensation
 * contributions that the file states.
 */
const COLUMN_NAMES = {
  employerType: ['employertype', 'entitytype'],
  employerName: ['employername', 'entityname'],
  employerCounty: ['employercounty', 'entitycounty'],
  position: ['position'],
  elected: ['electedofficial'],
  minSalary: ['minpositionsalary'],
  maxSalary: ['maxpositionsalary'],
  totalWages: ['totalwages'],
  health: ['healthdentalvision'],
} as const;
const RETIREMENT_NAMES = [
  'definedbenefitplancontribution',
  'employeesretirementcostcovered',
  'deferredcompensationplan',
] as const;

/** The positions of the columns the reader uses; an optional column the file lacks is null. */
export type CaGccColumns = {
  readonly employerType: number;
  readonly employerName: number;
  readonly employerCounty: number;
  readonly position: number;
  readonly elected: number | null;
  readonly minSalary: number;
  readonly maxSalary: number;
  readonly totalWages: number;
  readonly health: number | null;
  readonly retirement: readonly number[];
};

/** The columns of a header row; throws CaGccHeaderError when a required one is missing. */
export function caGccColumns(header: readonly string[]): CaGccColumns {
  const keys = header.map(headerKey);
  const find = (names: readonly string[]): number | null => {
    const at = keys.findIndex((key) => names.includes(key));
    return at === -1 ? null : at;
  };
  const found: Record<keyof typeof COLUMN_NAMES, number | null> = {
    employerType: find(COLUMN_NAMES.employerType),
    employerName: find(COLUMN_NAMES.employerName),
    employerCounty: find(COLUMN_NAMES.employerCounty),
    position: find(COLUMN_NAMES.position),
    elected: find(COLUMN_NAMES.elected),
    minSalary: find(COLUMN_NAMES.minSalary),
    maxSalary: find(COLUMN_NAMES.maxSalary),
    totalWages: find(COLUMN_NAMES.totalWages),
    health: find(COLUMN_NAMES.health),
  };
  const required = (column: keyof typeof COLUMN_NAMES): number => {
    const at = found[column];
    if (at === null) {
      throw new CaGccHeaderError(COLUMN_NAMES[column][0]);
    }
    return at;
  };
  return {
    employerType: required('employerType'),
    employerName: required('employerName'),
    employerCounty: required('employerCounty'),
    position: required('position'),
    elected: found.elected,
    minSalary: required('minSalary'),
    maxSalary: required('maxSalary'),
    totalWages: required('totalWages'),
    health: found.health,
    retirement: RETIREMENT_NAMES.map((name) => keys.indexOf(name)).filter((at) => at !== -1),
  };
}

/**
 * The unit kind of an employer type, as the export or a file name writes it; null for an
 * employer type whose units are not read (state departments, universities, courts and others).
 */
export function employerKind(employerType: string): UnitKind | null {
  switch (headerKey(employerType)) {
    case 'city':
    case 'cities':
      return 'city';
    case 'county':
    case 'counties':
      return 'county';
    case 'specialdistrict':
    case 'specialdistricts':
      return 'special_district';
    case 'k12':
    case 'k12education':
    case 'schooldistrict':
    case 'schooldistricts':
      return 'school_district';
    default:
      return null;
  }
}

const AMOUNT = /^(\d+)(?:\.(\d{1,2}))?$/;

/** A dollar amount in cents; null when blank, negative or unreadable. */
export function parseCents(cell: string | undefined): number | null {
  const text = (cell ?? '').trim().replace(/^\$/, '').replaceAll(',', '');
  const match = AMOUNT.exec(text);
  if (match === null) {
    return null;
  }
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '0').padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

const YES = new Set(['true', 'yes', 'y', '1', 'x']);

/** The sum of the stated amounts; null when none is stated. */
function sumStated(values: readonly (number | null)[]): number | null {
  const stated = values.filter((value): value is number => value !== null);
  return stated.length === 0 ? null : stated.reduce((total, value) => total + value, 0);
}

/**
 * One export row as a register record, or null when it is not read: an employer type that is not
 * a city, county, special district or school district, an empty position, or a position that is
 * neither flagged elected nor named in the title map (`mapped`, normalised). The rate is the
 * position salary when its minimum equals its maximum and is not zero (annual); otherwise the
 * amount is the total wages reported paid (ruling R2).
 */
export function caGccRecord(
  values: readonly string[],
  columns: CaGccColumns,
  opts: { readonly year: number; readonly sourceUrl: string; readonly mapped: ReadonlySet<string> },
): RegisterRecord | null {
  const cell = (at: number | null): string => (at === null ? '' : (values[at] ?? '').trim());
  const kind = employerKind(cell(columns.employerType));
  const position = cell(columns.position);
  if (kind === null || position === '') {
    return null;
  }
  const elected = YES.has(cell(columns.elected).toLowerCase());
  if (!elected && !opts.mapped.has(normalizePosition(position))) {
    return null;
  }
  const min = parseCents(cell(columns.minSalary));
  const max = parseCents(cell(columns.maxSalary));
  const rated = min !== null && min === max && min > 0;
  return {
    year: opts.year,
    unit: { name: cell(columns.employerName), county: cell(columns.employerCounty), kind },
    position,
    rate: rated ? { kind: 'salary', amount_cents: min, period: 'year' } : null,
    paid_cents: rated ? null : parseCents(cell(columns.totalWages)),
    health_cents: columns.health === null ? null : parseCents(cell(columns.health)),
    retirement_cents: sumStated(columns.retirement.map((at) => parseCents(cell(at)))),
    source_url: opts.sourceUrl,
  };
}

type CsvRow = { readonly first: boolean; readonly record: readonly string[] };

/**
 * A bounded queue between a producer that awaits `put` and a consumer that drains it: the
 * producer waits while it is full, and `put` answers false once the consumer has stopped.
 */
function channel<T extends object>(capacity: number) {
  const items: T[] = [];
  let closed = false;
  let failure: { readonly error: unknown } | null = null;
  let cancelled = false;
  let wakeTaker: (() => void) | null = null;
  let wakePutter: (() => void) | null = null;
  const wake = (which: 'taker' | 'putter') => {
    const fn = which === 'taker' ? wakeTaker : wakePutter;
    if (which === 'taker') wakeTaker = null;
    else wakePutter = null;
    fn?.();
  };
  return {
    async put(value: T): Promise<boolean> {
      while (items.length >= capacity && !cancelled) {
        await new Promise<void>((resolve) => {
          wakePutter = resolve;
        });
      }
      if (cancelled) return false;
      items.push(value);
      wake('taker');
      return true;
    },
    close(error?: { readonly error: unknown }) {
      closed = true;
      failure = error ?? null;
      wake('taker');
    },
    async *drain(): AsyncGenerator<T> {
      try {
        for (;;) {
          const value = items.shift();
          if (value !== undefined) {
            wake('putter');
            yield value;
            continue;
          }
          if (closed) {
            if (failure !== null) throw failure.error;
            return;
          }
          await new Promise<void>((resolve) => {
            wakeTaker = resolve;
          });
        }
      } finally {
        cancelled = true;
        wake('putter');
      }
    },
  };
}

const CSV_OPTIONS = { delimiter: ',', header: true, encoding: 'utf8' } as const;

/**
 * The CSV rows of an export file, streamed: a zip is read front to back and each `.csv` entry is
 * parsed as its bytes arrive, so no file is held whole in memory. `first` marks each header row.
 */
export async function* exportCsvRows(body: Readable, zipped: boolean): AsyncGenerator<CsvRow> {
  if (!zipped) {
    let first = true;
    for await (const { record } of readDelimited(body, CSV_OPTIONS)) {
      yield { first, record };
      first = false;
    }
    return;
  }
  const queue = channel<CsvRow>(CHANNEL_CAPACITY);
  const reading = readZipSequential(body, async (name, open) => {
    if (!/\.csv$/i.test(name)) {
      return 'skip';
    }
    let first = true;
    for await (const { record } of readDelimited(open(), CSV_OPTIONS)) {
      if (!(await queue.put({ first, record }))) {
        return 'stop';
      }
      first = false;
    }
    return 'consume';
  }).then(
    () => {
      queue.close();
    },
    (error: unknown) => {
      queue.close({ error });
    },
  );
  try {
    yield* queue.drain();
    await reading;
  } finally {
    body.destroy();
  }
}

/** The records of one export file: its header is checked, then each row is read or passed over. */
export async function* exportRecords(
  body: Readable,
  opts: {
    readonly zipped: boolean;
    readonly year: number;
    readonly sourceUrl: string;
    readonly mapped: ReadonlySet<string>;
  },
): AsyncGenerator<RegisterRecord> {
  let columns: CaGccColumns | null = null;
  for await (const row of exportCsvRows(body, opts.zipped)) {
    if (row.first) {
      columns = caGccColumns(row.record);
      continue;
    }
    if (columns === null) continue;
    const record = caGccRecord(row.record, columns, opts);
    if (record !== null) {
      yield record;
    }
  }
}

/** One file link of the export page. */
export type ExportLink = {
  readonly url: string;
  /** The stored file name: the link's own, lower case. */
  readonly file: string;
  readonly year: number;
  readonly kind: UnitKind;
};

const FILE_NAME = /^[a-z0-9_-][a-z0-9._-]{0,199}$/;

/**
 * The export page's links to `.zip` files whose name holds a year and an employer type that is
 * read (`employerKind`). Each is resolved against the page's address; other links are ignored.
 */
export function exportLinks(html: string, pageUrl: string): readonly ExportLink[] {
  const $ = load(html);
  const links = new Map<string, ExportLink>();
  $('a[href]').each((_, element) => {
    const href = $(element).attr('href');
    if (href === undefined) return;
    let url: URL;
    try {
      url = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
    const last = decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf('/') + 1));
    const file = last.toLowerCase().replace(/\s+/g, '_');
    if (!file.endsWith('.zip') || !FILE_NAME.test(file)) return;
    const year = /(?:^|[^0-9])((?:19|20)[0-9]{2})(?:[^0-9]|$)/.exec(file)?.[1];
    if (year === undefined) return;
    const kind = employerKind(file.slice(0, -'.zip'.length).replace(year, ''));
    if (kind === null) return;
    url.hash = '';
    links.set(file, { url: url.href, file, year: Number(year), kind });
  });
  return [...links.values()].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** The newest calendar year before `today`'s that the links hold; null when none. */
export function newestCompleteYear(links: readonly ExportLink[], today: string): number | null {
  const current = Number(today.slice(0, 4));
  const years = links.map((link) => link.year).filter((year) => year < current);
  return years.length === 0 ? null : Math.max(...years);
}

const ZIP_TYPE = /^application\/(zip|x-zip|x-zip-compressed|octet-stream)\b/i;

/**
 * PIPE-pay step 1: the export page read through the fetcher, then each file of every complete year
 * from PAY_FIRST_YEAR to the newest, newest first, downloaded (or confirmed by a conditional
 * request) into `datasets/ca-gcc/<year>/` (D-1024). A page that cannot be read, or holds no file
 * link, stores nothing. The edition given is the newest year's.
 */
export async function fetchCaGcc(
  ctx: RunContext,
  pageUrl: string = CA_GCC_PAGE_URL,
): Promise<RegisterEdition | null> {
  const page = await ctx.fetcher.fetch({ url: pageUrl, class: 'dataset' });
  if (page.kind !== 'ok') {
    ctx.log.warn('ca_gcc.page_unreadable', {
      reason: page.kind === 'disallowed' || page.kind === 'error' ? page.reason : page.kind,
    });
    return null;
  }
  const bytes = /^text\/html\b/i.test(page.contentType ?? '')
    ? await ctx.bucket.getBytes(page.cacheKey)
    : null;
  if (bytes === null) {
    ctx.log.warn('ca_gcc.page_unreadable', { reason: 'not_html' });
    return null;
  }
  const links = exportLinks(new TextDecoder('utf-8').decode(bytes), page.finalUrl);
  const newest = newestCompleteYear(links, ctx.today);
  if (newest === null) {
    ctx.log.warn('ca_gcc.no_files', { links: links.length });
    return null;
  }
  let stored = 0;
  let failed = 0;
  for (let year = newest; year >= PAY_FIRST_YEAR; year -= 1) {
    for (const link of links.filter((entry) => entry.year === year)) {
      const result = await ensureDatasetFile(ctx, {
        dataset: CA_GCC_DATASET,
        edition: String(year),
        url: link.url,
        file: link.file,
        sourceUrl: pageUrl,
        expectContentType: ZIP_TYPE,
      });
      if ('key' in result) {
        if (year === newest) stored += 1;
      } else {
        failed += 1;
        ctx.log.warn('ca_gcc.file_failed', {
          year,
          kind: link.kind,
          reason: 'needsSeed' in result ? 'needs_seed' : result.failed,
        });
      }
    }
  }
  ctx.log.info('ca_gcc.fetched', { year: newest, stored, failed });
  if (stored === 0) {
    return null;
  }
  const record = await readEditionRecord(ctx, CA_GCC_DATASET, String(newest));
  return {
    edition: String(newest),
    downloaded_on: record?.downloaded_on ?? ctx.today,
    source_url: pageUrl,
  };
}

const EDITION_KEY = /^datasets\/ca-gcc\/((?:19|20)[0-9]{2})\/_edition\.json$/;

/** The stored editions from PAY_FIRST_YEAR to the year before `today`'s, newest first. */
async function storedYears(ctx: RunContext): Promise<readonly number[]> {
  const current = Number(ctx.today.slice(0, 4));
  const years: number[] = [];
  for await (const object of ctx.bucket.list(bucketKeys.datasetPrefix(CA_GCC_DATASET))) {
    const year = EDITION_KEY.exec(object.key)?.[1];
    if (year !== undefined && Number(year) >= PAY_FIRST_YEAR && Number(year) < current) {
      years.push(Number(year));
    }
  }
  return years.sort((a, b) => b - a);
}

/**
 * The records of every stored file (`.zip` or `.csv`, downloaded or seeded) of every stored year
 * from PAY_FIRST_YEAR, oldest first (D-1024). Throws CaGccUnavailableError when no year is stored,
 * so the stage counts the register failed and keeps its previous rows.
 */
export async function* caGccRows(
  ctx: RunContext,
  titleMap: () => Promise<TitleMapFile | null>,
): AsyncGenerator<RegisterRecord> {
  const years = await storedYears(ctx);
  if (years.length === 0) {
    throw new CaGccUnavailableError();
  }
  const mapped = new Set((await titleMap())?.rows.map((row) => normalizePosition(row.position)));
  for (const year of [...years].sort((a, b) => a - b)) {
    const record = await readEditionRecord(ctx, CA_GCC_DATASET, String(year));
    const files = [...(record?.files ?? [])]
      .filter((file) => /\.(zip|csv)$/i.test(file.name))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const file of files) {
      const body = await openDatasetFile(
        ctx,
        bucketKeys.dataset(CA_GCC_DATASET, String(year), file.name),
      );
      yield* exportRecords(body, {
        zipped: /\.zip$/i.test(file.name),
        year,
        sourceUrl: file.url ?? record?.source_url ?? CA_GCC_PAGE_URL,
        mapped,
      });
    }
  }
}

/** The register over an injectable title map and export page, for tests. */
export function makeCaGccRegister(
  opts: {
    readonly titleMap?: () => Promise<TitleMapFile | null>;
    readonly pageUrl?: string;
  } = {},
): PayRegister {
  const titleMap = opts.titleMap ?? (() => loadTitleMap(CA_GCC_ID));
  return {
    id: CA_GCC_ID,
    states: ['CA'],
    fetch: (ctx) => fetchCaGcc(ctx, opts.pageUrl ?? CA_GCC_PAGE_URL),
    rows: (ctx, state) => (state === 'CA' ? caGccRows(ctx, titleMap) : noRecords()),
  };
}

export const caGccRegister: PayRegister = makeCaGccRegister();
