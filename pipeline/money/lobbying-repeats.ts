// The state lobbying repeats (PIPE-money-lobbying-state; D-942 O-P): Colorado, Minnesota and Florida,
// read through the same adapter contract as Washington, New York, Texas and California. Every reply
// is read in memory and never stored. A lobbyist's or firm's name, an address, a ZIP code and a
// telephone are never requested where the source lets a query name its columns (Colorado), and are
// never read past the parser where it does not (Minnesota's principal file holds none; Florida's
// compensation files hold all of them). An employer's filed name stays in memory: the run names an
// employer only through a reviewed entry (R1). None of the three sources names an official who was
// paid or given a benefit, so no adapter here has official records, and none publishes a second
// source of the same per-employer totals, so every row is single-source. No name is logged.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { readDelimited } from '../lib/csv.ts';
import { loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import type { FetchRequest, StreamMeta } from '../lib/fetch/types.ts';
import type { RunContext, StageResult } from '../lib/runner.ts';
import { editionsDiffer, storedEditions } from './lobbying-state/editions.ts';
import { LobbyDatasetError } from './lobbying-state/types.ts';
import type {
  LobbyAdapterReport,
  LobbyEmployerYear,
  LobbyOfficialRecord,
  StateLobbyingAdapter,
  StateLobbyingAdapterEntry,
} from './lobbying-state/types.ts';

export const CO_LOBBY_ADAPTER_ID = 'co-lobby';
export const CO_LOBBY_INCOME = 'co-lobby-income';
export const MN_LOBBY_ADAPTER_ID = 'mn-lobby';
export const MN_LOBBY_PRINCIPALS = 'mn-lobby-principal-spending';
export const FL_LOBBY_ADAPTER_ID = 'fl-lobby';
export const FL_LOBBY_COMPENSATION = 'fl-lobby-compensation';

/** The data/sources.yaml entries these readers request. */
export const SOURCE_IDS = [CO_LOBBY_INCOME, MN_LOBBY_PRINCIPALS, FL_LOBBY_COMPENSATION] as const;

/** The fault of a source whose column list is not its data/sources.yaml `fields`. */
export const CO_LOBBY_FIELDS_CHANGED = 'co_lobby_fields_changed';
export const MN_LOBBY_FIELDS_CHANGED = 'mn_lobby_fields_changed';
export const FL_LOBBY_FIELDS_CHANGED = 'fl_lobby_fields_changed';

/** Grouped rows per page of the Colorado query (`$limit`). */
export const CO_LOBBY_PAGE_ROWS = 1000;

const CO_HOST = 'data.colorado.gov';
const FL_HOST = 'www.floridalobbyist.gov';
const PAGE_MAX_BYTES = 20_000_000;
const FILE_MAX_BYTES = 50_000_000;
const SOCRATA_ID = /\/resource\/([a-z0-9]{4}-[a-z0-9]{4})\.json$/;
const NUMERIC_ID = /^\d{1,12}$/;
const HTML = /text\/html/i;
const EMPLOYER_ID_HEX = 16;

/** The only Colorado columns a query names: the client, the date and the amount. */
const CO_NAMED_COLUMNS = ['clientname', 'dateincomereceived', 'incomeamount'] as const;
/** The Minnesota columns read; the five per-purpose amounts add up to the total and are not read. */
const MN_READ_COLUMNS = ['Principal', 'Entity ID', 'Report Year', 'Total spent'] as const;
/** The Florida columns read on a principal line, by name; every other field is passed over. */
const FL_READ_COLUMNS = [
  'REPORT_YEAR',
  'RECORD_TYPE',
  'PRINCIPAL_NAME',
  'PRINCIPAL_COMPENSATION_RANGE',
] as const;
/** A compensation file linked from Florida's download page. */
const FL_FILE = /\/reports\/(\d{4})_Quarter([1-4])_(Legislative|Executive)\.txt$/;
/** Every link target of a page: quoted with either quote, or unquoted as the page writes them. */
const FL_LINK = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

// ---- Shared helpers ---------------------------------------------------------------------------

function oneLine(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * An amount as a source files it, in cents: an optional `$`, thousands commas, and up to four
 * decimals whose third and fourth are zero (Minnesota writes `42000.0000`). A range, words or a
 * fraction of a cent give null.
 */
export function filedCents(text: string): number | null {
  const match = /^(-?)\$?(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d{1,4}))?$/.exec(text.trim());
  if (match === null || (match[2] === '' && match[3] === undefined)) {
    return null;
  }
  const fraction = (match[3] ?? '').padEnd(4, '0');
  if (fraction.slice(2) !== '00') {
    return null;
  }
  const whole = (match[2] ?? '').replaceAll(',', '');
  const cents = Number(`${whole === '' ? '0' : whole}${fraction.slice(0, 2)}`);
  if (!Number.isSafeInteger(cents)) {
    return null;
  }
  return cents === 0 ? 0 : match[1] === '-' ? -cents : cents;
}

/**
 * The key an employer id is made from: NFKD with combining marks removed, upper case, every
 * character that is not a letter or digit as a space, spaces collapsed. Lighter than the review's
 * matching key (`normalisePacName` drops legal-form words and one-letter words), so two employers
 * that differ only by a number ("Local 1", "Local 2") never share an id and a source key.
 */
function employerIdKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The employer id of a source that gives its employers no id: a hash of the filed name's
 * `employerIdKey`, so spellings that differ only in case, accents or punctuation share one id and
 * one source key. Null for a name with no letter or digit.
 */
export function nameEmployerId(name: string): string | null {
  const key = employerIdKey(name);
  return key === '' ? null : sha256(key).slice(0, EMPLOYER_ID_HEX);
}

type Counters = {
  readonly datasets: Record<string, StageResult['datasets'][string]>;
  readonly dropped: Map<string, number>;
  rowsRead: number;
  requests: number;
};

function newCounters(): Counters {
  return { datasets: {}, dropped: new Map(), rowsRead: 0, requests: 0 };
}

function dropIn(counters: Counters, reason: string): void {
  counters.dropped.set(reason, (counters.dropped.get(reason) ?? 0) + 1);
}

function reportOf(counters: Counters): LobbyAdapterReport {
  return {
    datasets: { ...counters.datasets },
    rowsRead: counters.rowsRead,
    requests: counters.requests,
    rowsDropped: [...counters.dropped]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => byteOrder(a.reason, b.reason)),
  };
}

/** The registered entry of `dataset`, with its `fields`; `not_registered` otherwise. */
function entryLoader(
  sources: (() => Promise<readonly SourceEntry[]>) | undefined,
): (dataset: string) => Promise<SourceEntry & { fields: readonly string[] }> {
  let loaded: Promise<readonly SourceEntry[]> | null = null;
  return async (dataset) => {
    loaded ??= (sources ?? (() => loadSources()))();
    const entry = (await loaded).find((source) => source.id === dataset);
    if (entry?.fields === undefined || !entry.url.startsWith('https://')) {
      throw new LobbyDatasetError(dataset, 'not_registered');
    }
    return entry as SourceEntry & { fields: readonly string[] };
  };
}

type Answer = { readonly bytes: Buffer; readonly meta: StreamMeta };

/**
 * One 2xx answer read whole into memory, or only its status and headers when `headersOnly`; a
 * refusal (robots, a challenge or a 403) fails the dataset as `refused`, anything else as `failed`,
 * and a page where a file was expected as `layout_changed`.
 */
async function readAnswer(
  ctx: RunContext,
  counters: Counters,
  dataset: string,
  req: FetchRequest,
  opts: { readonly headersOnly?: boolean; readonly page?: boolean } = {},
): Promise<Answer> {
  counters.requests += 1;
  const kept: { bytes: Buffer | null; meta: StreamMeta | null; fault: string | null } = {
    bytes: null,
    meta: null,
    fault: null,
  };
  const result = await ctx.fetcher.stream(req, async (body, meta) => {
    kept.meta = meta;
    if (meta.status < 200 || meta.status > 299) {
      kept.fault = meta.status === 403 ? 'refused' : 'failed';
      return 'abort';
    }
    if (opts.page !== true && HTML.test(meta.contentType ?? '')) {
      kept.fault = 'layout_changed';
      return 'abort';
    }
    if (opts.headersOnly === true) {
      return 'abort';
    }
    const chunks: Buffer[] = [];
    for await (const chunk of body as AsyncIterable<Buffer | string>) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    kept.bytes = Buffer.concat(chunks);
    return 'done';
  });
  if (kept.fault !== null) {
    throw new LobbyDatasetError(dataset, kept.fault);
  }
  if (result.kind !== 'streamed') {
    const refused =
      result.kind === 'disallowed' ||
      result.kind === 'challenge' ||
      (result.kind === 'error' && result.status === 403);
    throw new LobbyDatasetError(dataset, refused ? 'refused' : 'failed');
  }
  if (
    kept.meta === null ||
    (opts.headersOnly !== true && (result.aborted || kept.bytes === null))
  ) {
    throw new LobbyDatasetError(dataset, 'failed');
  }
  return { bytes: kept.bytes ?? Buffer.alloc(0), meta: kept.meta };
}

/** True when the header is exactly the registered fields and holds every column read. */
function headerMatches(
  header: readonly string[],
  fields: readonly string[],
  read: readonly string[],
): boolean {
  return (
    header.length === fields.length &&
    header.every((name, i) => name === fields[i]) &&
    read.every((name) => fields.includes(name))
  );
}

/** A source that names no official who was employed or given a benefit: nothing, and no request. */
function noOfficials(): AsyncIterable<LobbyOfficialRecord> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.resolve({ done: true, value: undefined }),
    }),
  };
}

export type LobbyRepeatOptions = {
  /** data/sources.yaml's entries; read from the repository when absent. */
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** Colorado: grouped rows per page. */
  readonly pageRows?: number;
};

// ---- Colorado ---------------------------------------------------------------------------------

const CoMetadataSchema = z.looseObject({
  rowsUpdatedAt: z.number().int().positive(),
  columns: z.array(z.looseObject({ fieldName: z.string() })),
});

const Num = z.union([z.string(), z.number()]).transform(String);
const CoGroupRowSchema = z.looseObject({
  clientname: z.string().optional(),
  income_year: Num.optional(),
  income_total: Num.optional(),
});

/** One page of Colorado's grouped query: per client spelling and calendar year, the income summed. */
export function coLobbyUrl(
  socrataId: string,
  years: readonly number[],
  limit: number,
  offset: number,
): string {
  const from = Math.min(...years);
  const to = Math.max(...years);
  const params = [
    `$select=${encodeURIComponent('clientname,date_extract_y(dateincomereceived) as income_year,sum(incomeamount) as income_total')}`,
    `$where=${encodeURIComponent(`dateincomereceived between '${String(from)}-01-01T00:00:00' and '${String(to)}-12-31T23:59:59'`)}`,
    `$group=${encodeURIComponent('clientname,income_year')}`,
    `$order=${encodeURIComponent('clientname,income_year')}`,
    `$limit=${String(limit)}`,
    `$offset=${String(offset)}`,
  ];
  return `https://${CO_HOST}/resource/${socrataId}.json?${params.join('&')}`;
}

/**
 * Colorado's adapter on the professional lobbyists' income set: the employer is the client, and a
 * client-year's compensation is the income its lobbyists reported receiving from it that year.
 */
export function createCoLobbyAdapter(opts: LobbyRepeatOptions = {}): StateLobbyingAdapter {
  const pageRows = opts.pageRows ?? CO_LOBBY_PAGE_ROWS;
  const counters = newCounters();
  const entryOf = entryLoader(opts.sources);
  let opened: Promise<{ socrataId: string; entry: SourceEntry }> | null = null;

  const getJson = async (ctx: RunContext, url: string): Promise<unknown> => {
    const answer = await readAnswer(
      ctx,
      counters,
      CO_LOBBY_INCOME,
      { url, class: 'api', state: 'CO', maxBytes: PAGE_MAX_BYTES },
      { page: true },
    );
    try {
      return JSON.parse(answer.bytes.toString('utf8')) as unknown;
    } catch {
      throw new LobbyDatasetError(CO_LOBBY_INCOME, 'layout_changed');
    }
  };

  const readMetadata = async (
    ctx: RunContext,
  ): Promise<{
    entry: SourceEntry & { fields: readonly string[] };
    socrataId: string;
    edition: string;
    fields: string[];
  }> => {
    const entry = await entryOf(CO_LOBBY_INCOME);
    const socrataId = SOCRATA_ID.exec(entry.url)?.[1];
    if (socrataId === undefined) {
      throw new LobbyDatasetError(CO_LOBBY_INCOME, 'not_registered');
    }
    const parsed = CoMetadataSchema.safeParse(
      await getJson(ctx, `https://${CO_HOST}/api/views/${socrataId}.json`),
    );
    if (!parsed.success) {
      throw new LobbyDatasetError(CO_LOBBY_INCOME, 'layout_changed');
    }
    return {
      entry,
      socrataId,
      edition: new Date(parsed.data.rowsUpdatedAt * 1000).toISOString(),
      fields: parsed.data.columns
        .map((column) => column.fieldName)
        .filter((name) => !name.startsWith(':')),
    };
  };

  const open = (ctx: RunContext): Promise<{ socrataId: string; entry: SourceEntry }> => {
    opened ??= (async () => {
      const meta = await readMetadata(ctx);
      if (!headerMatches(meta.fields, meta.entry.fields, CO_NAMED_COLUMNS)) {
        throw new LobbyDatasetError(CO_LOBBY_INCOME, CO_LOBBY_FIELDS_CHANGED);
      }
      counters.datasets[CO_LOBBY_INCOME] = {
        edition: meta.edition,
        downloaded_on: ctx.today,
        source_url: meta.entry.url,
      };
      return { socrataId: meta.socrataId, entry: meta.entry };
    })();
    return opened;
  };

  return {
    id: CO_LOBBY_ADAPTER_ID,
    state: 'CO',
    datasets: [CO_LOBBY_INCOME],
    keyDatasets: { employerYears: CO_LOBBY_INCOME, officialRecords: CO_LOBBY_INCOME },

    async *employerYears(ctx, years): AsyncIterable<LobbyEmployerYear> {
      if (years.length === 0) return;
      const wanted = new Set(years);
      const { socrataId, entry } = await open(ctx);
      for (let offset = 0; ; offset += pageRows) {
        const page = await getJson(ctx, coLobbyUrl(socrataId, years, pageRows, offset));
        if (!Array.isArray(page)) {
          throw new LobbyDatasetError(CO_LOBBY_INCOME, 'layout_changed');
        }
        counters.rowsRead += page.length;
        for (const raw of page as unknown[]) {
          const parsed = CoGroupRowSchema.safeParse(raw);
          const name = parsed.success ? oneLine(parsed.data.clientname) : '';
          const year = parsed.success ? Number(parsed.data.income_year) : NaN;
          const employerId = nameEmployerId(name);
          if (!parsed.success || employerId === null || !wanted.has(year)) {
            dropIn(counters, 'row_unreadable');
            continue;
          }
          const cents = filedCents(parsed.data.income_total ?? '');
          if (cents === null) {
            dropIn(counters, 'unparsable_amount');
            continue;
          }
          if (cents < 0) {
            dropIn(counters, 'negative_amount');
            continue;
          }
          yield {
            employerId,
            employerNameAsFiled: name,
            year,
            compensationCents: cents,
            expensesCents: null,
            sourceUrl: entry.url,
          };
        }
        if (page.length < pageRows) {
          return;
        }
      }
    },

    officialRecords: noOfficials,

    async changed(ctx): Promise<boolean> {
      const current = { [CO_LOBBY_INCOME]: (await readMetadata(ctx)).edition };
      return editionsDiffer(await storedEditions(ctx, 'CO'), current);
    },

    report: () => reportOf(counters),
  };
}

// ---- Minnesota --------------------------------------------------------------------------------

/**
 * Minnesota's adapter on the principals' annual spending file: the employer is the principal, by
 * its Board id, and a principal-year's expenses are the total it reported spending on lobbying.
 */
export function createMnLobbyAdapter(opts: LobbyRepeatOptions = {}): StateLobbyingAdapter {
  const counters = newCounters();
  const entryOf = entryLoader(opts.sources);

  const download = async (
    ctx: RunContext,
  ): Promise<{ entry: SourceEntry & { fields: readonly string[] }; bytes: Buffer }> => {
    const entry = await entryOf(MN_LOBBY_PRINCIPALS);
    const answer = await readAnswer(ctx, counters, MN_LOBBY_PRINCIPALS, {
      url: entry.url,
      class: 'dataset',
      state: 'MN',
      maxBytes: FILE_MAX_BYTES,
    });
    return { entry, bytes: answer.bytes };
  };

  return {
    id: MN_LOBBY_ADAPTER_ID,
    state: 'MN',
    datasets: [MN_LOBBY_PRINCIPALS],
    keyDatasets: { employerYears: MN_LOBBY_PRINCIPALS, officialRecords: MN_LOBBY_PRINCIPALS },

    async *employerYears(ctx, years): AsyncIterable<LobbyEmployerYear> {
      const wanted = new Set(years);
      const { entry, bytes } = await download(ctx);
      const rows: LobbyEmployerYear[] = [];
      let header: readonly string[] | null = null;
      try {
        for await (const { record } of readDelimited(Readable.from([bytes]), {
          delimiter: ',',
          header: true,
          encoding: 'utf8',
        })) {
          if (header === null) {
            header = record.map((name) => name.trim());
            if (!headerMatches(header, entry.fields, MN_READ_COLUMNS)) {
              throw new LobbyDatasetError(MN_LOBBY_PRINCIPALS, MN_LOBBY_FIELDS_CHANGED);
            }
            continue;
          }
          counters.rowsRead += 1;
          const at = (name: string): string => oneLine(record[header?.indexOf(name) ?? -1]);
          const year = Number(at('Report Year'));
          if (!wanted.has(year)) continue;
          const entityId = at('Entity ID');
          const name = at('Principal');
          if (!NUMERIC_ID.test(entityId) || name === '') {
            dropIn(counters, 'row_unreadable');
            continue;
          }
          const total = at('Total spent');
          const cents = total === '' ? null : filedCents(total);
          if (total !== '' && cents === null) {
            dropIn(counters, 'unparsable_amount');
          }
          if (cents !== null && cents < 0) {
            dropIn(counters, 'negative_amount');
          }
          rows.push({
            employerId: entityId,
            employerNameAsFiled: name,
            year,
            compensationCents: null,
            expensesCents: cents !== null && cents >= 0 ? cents : null,
            sourceUrl: entry.url,
          });
        }
      } catch (error) {
        if (error instanceof LobbyDatasetError) throw error;
        throw new LobbyDatasetError(MN_LOBBY_PRINCIPALS, 'layout_changed');
      }
      if (header === null) {
        throw new LobbyDatasetError(MN_LOBBY_PRINCIPALS, MN_LOBBY_FIELDS_CHANGED);
      }
      counters.datasets[MN_LOBBY_PRINCIPALS] = {
        edition: `sha256:${sha256(bytes)}`,
        downloaded_on: ctx.today,
        source_url: entry.url,
      };
      yield* rows.sort((a, b) => a.year - b.year || Number(a.employerId) - Number(b.employerId));
    },

    officialRecords: noOfficials,

    async changed(ctx): Promise<boolean> {
      const stored = await storedEditions(ctx, 'MN');
      if (stored === null) {
        return true;
      }
      // The file sends no ETag or Last-Modified: its body hash is the edition (D-945).
      const { bytes } = await download(ctx);
      return editionsDiffer(stored, { [MN_LOBBY_PRINCIPALS]: `sha256:${sha256(bytes)}` });
    },

    report: () => reportOf(counters),
  };
}

// ---- Florida ----------------------------------------------------------------------------------

/** The compensation files the download page links, each once, ordered by URL. */
export function flCompensationFiles(
  pageHtml: string,
  pageUrl: string,
): { readonly url: string; readonly year: number }[] {
  const found = new Map<string, number>();
  for (const match of pageHtml.matchAll(FL_LINK)) {
    let url: URL;
    try {
      url = new URL((match[1] ?? match[2] ?? match[3] ?? '').trim(), pageUrl);
    } catch {
      continue;
    }
    const file = FL_FILE.exec(url.pathname);
    if (url.hostname.toLowerCase() !== FL_HOST || file === null) continue;
    url.protocol = 'https:';
    url.search = '';
    url.hash = '';
    found.set(url.href, Number(file[1]));
  }
  return [...found].map(([url, year]) => ({ url, year })).sort((a, b) => byteOrder(a.url, b.url));
}

/**
 * A principal line's compensation as filed: the amount when the firm stated one ($0.00, or $50,000
 * and more), null for a range.
 */
export function flCompensationCents(text: string): number | null {
  const value = oneLine(text);
  if (value.includes('-')) return null;
  const cents = filedCents(value);
  return cents !== null && cents >= 0 ? cents : null;
}

/** The validators of one file, as an edition line; null when it sends neither. */
function validatorLine(url: string, meta: StreamMeta): string | null {
  if (meta.etag === null && meta.lastModified === null) return null;
  return `${url}|${meta.etag ?? ''}|${meta.lastModified ?? ''}`;
}

function flEdition(lines: readonly string[]): string {
  return `sha256:${sha256([...lines].sort(byteOrder).join('\n'))}`;
}

/**
 * Florida's adapter on the lobbying firms' quarterly compensation reports: the employer is the
 * principal, and a principal-year's compensation is what its firms reported receiving from it over
 * the year's quarters in both branches, known only when every line states an amount.
 */
export function createFlLobbyAdapter(opts: LobbyRepeatOptions = {}): StateLobbyingAdapter {
  const counters = newCounters();
  const entryOf = entryLoader(opts.sources);

  const listedFiles = async (
    ctx: RunContext,
  ): Promise<{
    entry: SourceEntry & { fields: readonly string[] };
    files: { url: string; year: number }[];
  }> => {
    const entry = await entryOf(FL_LOBBY_COMPENSATION);
    const page = await readAnswer(
      ctx,
      counters,
      FL_LOBBY_COMPENSATION,
      { url: entry.url, class: 'dataset', state: 'FL', maxBytes: PAGE_MAX_BYTES },
      { page: true },
    );
    const files = flCompensationFiles(page.bytes.toString('utf8'), entry.url);
    if (files.length === 0) {
      throw new LobbyDatasetError(FL_LOBBY_COMPENSATION, 'layout_changed');
    }
    return { entry, files };
  };

  const fileRequest = (url: string): FetchRequest => ({
    url,
    class: 'dataset',
    state: 'FL',
    maxBytes: FILE_MAX_BYTES,
  });

  return {
    id: FL_LOBBY_ADAPTER_ID,
    state: 'FL',
    datasets: [FL_LOBBY_COMPENSATION],
    keyDatasets: { employerYears: FL_LOBBY_COMPENSATION, officialRecords: FL_LOBBY_COMPENSATION },

    async *employerYears(ctx, years): AsyncIterable<LobbyEmployerYear> {
      const wanted = new Set(years);
      const { entry, files } = await listedFiles(ctx);
      const editionLines: string[] = [];
      const groups = new Map<
        string,
        {
          employerId: string;
          year: number;
          spellings: Map<string, number>;
          cents: number;
          known: boolean;
        }
      >();
      for (const file of files) {
        if (!wanted.has(file.year)) {
          // Only the validators of a file outside the window are read, for the edition.
          const { meta } = await readAnswer(
            ctx,
            counters,
            FL_LOBBY_COMPENSATION,
            fileRequest(file.url),
            {
              headersOnly: true,
            },
          );
          editionLines.push(validatorLine(file.url, meta) ?? `${file.url}|unvalidated`);
          continue;
        }
        const { bytes, meta } = await readAnswer(
          ctx,
          counters,
          FL_LOBBY_COMPENSATION,
          fileRequest(file.url),
        );
        editionLines.push(validatorLine(file.url, meta) ?? `${file.url}|sha256:${sha256(bytes)}`);
        const lines = bytes.toString('utf8').split(/\r?\n/);
        const header = (lines[0] ?? '')
          .replace(/^\uFEFF/, '')
          .split('\t')
          .map((name) => name.trim());
        if (!headerMatches(header, entry.fields, FL_READ_COLUMNS)) {
          throw new LobbyDatasetError(FL_LOBBY_COMPENSATION, FL_LOBBY_FIELDS_CHANGED);
        }
        const column = (name: string): number => header.indexOf(name);
        for (const line of lines.slice(1)) {
          if (line.trim() === '') continue;
          counters.rowsRead += 1;
          const fields = line.split('\t');
          if (oneLine(fields[column('RECORD_TYPE')]) !== 'PRINCIPAL') continue;
          const year = Number(oneLine(fields[column('REPORT_YEAR')]));
          const name = oneLine(fields[column('PRINCIPAL_NAME')]);
          const employerId = nameEmployerId(name);
          const filed = oneLine(fields[column('PRINCIPAL_COMPENSATION_RANGE')]);
          if (year !== file.year || employerId === null || filed === '') {
            dropIn(counters, 'row_unreadable');
            continue;
          }
          const cents = flCompensationCents(filed);
          if (cents === null) {
            dropIn(counters, 'compensation_range');
          }
          const key = `${employerId}|${String(year)}`;
          const group = groups.get(key) ?? {
            employerId,
            year,
            spellings: new Map<string, number>(),
            cents: 0,
            known: true,
          };
          group.spellings.set(name, (group.spellings.get(name) ?? 0) + 1);
          group.cents += cents ?? 0;
          group.known &&= cents !== null;
          groups.set(key, group);
        }
      }
      counters.datasets[FL_LOBBY_COMPENSATION] = {
        edition: flEdition(editionLines),
        downloaded_on: ctx.today,
        source_url: entry.url,
      };
      for (const group of [...groups.values()].sort(
        (a, b) => a.year - b.year || byteOrder(a.employerId, b.employerId),
      )) {
        // The spelling filed most often names the group; ties go to the first in byte order.
        const [spelling] = [...group.spellings].sort(
          (a, b) => b[1] - a[1] || byteOrder(a[0], b[0]),
        )[0] ?? [''];
        yield {
          employerId: group.employerId,
          employerNameAsFiled: spelling,
          year: group.year,
          compensationCents: group.known ? group.cents : null,
          expensesCents: null,
          sourceUrl: entry.url,
        };
      }
    },

    officialRecords: noOfficials,

    async changed(ctx): Promise<boolean> {
      const stored = await storedEditions(ctx, 'FL');
      if (stored === null) {
        return true;
      }
      const { files } = await listedFiles(ctx);
      const lines: string[] = [];
      for (const file of files) {
        const { meta } = await readAnswer(
          ctx,
          counters,
          FL_LOBBY_COMPENSATION,
          fileRequest(file.url),
          {
            headersOnly: true,
          },
        );
        const line = validatorLine(file.url, meta);
        if (line === null) {
          // A file without validators cannot be compared without reading it: read it again.
          return true;
        }
        lines.push(line);
      }
      return editionsDiffer(stored, { [FL_LOBBY_COMPENSATION]: flEdition(lines) });
    },

    report: () => reportOf(counters),
  };
}

// ---- Registry ---------------------------------------------------------------------------------

/** The repeats' entries, in the survey's rank order: Colorado, Minnesota, Florida. */
export const LOBBYING_REPEAT_ADAPTERS: readonly StateLobbyingAdapterEntry[] = [
  { id: CO_LOBBY_ADAPTER_ID, state: 'CO', create: () => createCoLobbyAdapter() },
  { id: MN_LOBBY_ADAPTER_ID, state: 'MN', create: () => createMnLobbyAdapter() },
  { id: FL_LOBBY_ADAPTER_ID, state: 'FL', create: () => createFlLobbyAdapter() },
];
