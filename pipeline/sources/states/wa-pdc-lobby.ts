// Washington's state lobbying adapter (PIPE-money-lobbying-state; D-942 O-P) on three Public
// Disclosure Commission datasets of data.wa.gov, each read through PIPE-fetch as `api` class:
// the lobbyist employers summary (employer-years), the compensation and expenses by source (the
// second source of the same totals, D-944) and L7, a lobbyist or employer employing a state
// official. Every reply is read in memory and never stored. Only the columns named here are
// requested; a lobbyist's or firm's name, an address and `user_data` are never asked for and,
// were a reply to carry them, are never read past the parser. An employer's and an official's
// filed names stay in memory: the run names an employer only through a reviewed entry and links
// an official only through a reviewed match. No name is logged.
//
// The employers and the sources are read for every year the run asks for, from 2018 (D-1024).
// L7 starts on WA_LOBBY_L7_FIRST_DAY: no official-employment report is published before it, so the
// years before it stay "not known yet" and are never asked for.
import { z } from 'zod';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import type { RunContext, StageResult } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { editionsDiffer, storedEditions } from '../../money/lobbying-state/editions.ts';
import { LobbyDatasetError } from '../../money/lobbying-state/types.ts';
import type {
  LobbyAdapterReport,
  LobbyCrossCheck,
  LobbyEmployerYear,
  LobbyOfficialRecord,
  StateLobbyingAdapter,
} from '../../money/lobbying-state/types.ts';

export const WA_LOBBY_ADAPTER_ID = 'wa-pdc-lobby';
export const WA_LOBBY_EMPLOYERS = 'wa-pdc-lobby-employers';
export const WA_LOBBY_SOURCES = 'wa-pdc-lobby-sources';
export const WA_LOBBY_L7 = 'wa-pdc-lobby-l7';
export const WA_LOBBY_DATASETS = [WA_LOBBY_EMPLOYERS, WA_LOBBY_SOURCES, WA_LOBBY_L7] as const;
export type WaLobbyDataset = (typeof WA_LOBBY_DATASETS)[number];

/** Rows per page of every query (`$limit`). */
export const WA_LOBBY_PAGE_ROWS = 1000;
/** The first day of the L7 reports the Commission publishes (D-1024 ruling 4). */
export const WA_LOBBY_L7_FIRST_DAY = '2023-11-28';
/** The fault of a dataset whose column list is not its data/sources.yaml `fields`. */
export const WA_LOBBY_FIELDS_CHANGED = 'wa_pdc_lobby_fields_changed';

const HOST = 'data.wa.gov';
const REPORT_HOST = 'my.pdc.wa.gov';
const PAGE_MAX_BYTES = 20_000_000;
const ROLE_MAX = 200;
const AMOUNT_TEXT_MAX = 300;
const NUMERIC_ID = /^\d{1,12}$/;
const SOCRATA_ID = /\/resource\/([a-z0-9]{4}-[a-z0-9]{4})\.json$/;

/** The columns each query names; nothing else is requested. */
const EMPLOYER_COLUMNS = [
  'id',
  'year',
  'employer_nid',
  'employer_name',
  'compensation',
  'expenditures',
  'url',
] as const;
const SOURCE_COLUMNS = [
  'id',
  'report_number',
  'type',
  'filing_period',
  'employer_id',
  'compensation',
  'total_expenses',
] as const;
const L7_COLUMNS = [
  'id',
  'report_number',
  'amended_by',
  'amends',
  'receipt_date',
  'client_id',
  'lobbyist_type',
  'employee_name',
  'lobbyist_employment_compensation',
  'public_employment_description',
  'pdc_report_url',
] as const;
const EMPLOYER_NAME_COLUMNS = ['employer_nid', 'employer_name', 'year'] as const;

// Every column a query names must be one of the dataset's registered `fields`.
const NAMED_COLUMNS: Readonly<Record<WaLobbyDataset, readonly string[]>> = {
  [WA_LOBBY_EMPLOYERS]: [...EMPLOYER_COLUMNS, ...EMPLOYER_NAME_COLUMNS],
  [WA_LOBBY_SOURCES]: SOURCE_COLUMNS,
  [WA_LOBBY_L7]: L7_COLUMNS,
};

const Text = z.string();
const Num = z.union([z.string(), z.number()]).transform(String);
const UrlField = z.looseObject({ url: z.string() }).nullish();

// Loose: a column a query did not name is never read, whatever the reply carries.
const EmployerRowSchema = z.looseObject({
  year: Num,
  employer_nid: Num,
  employer_name: Text.optional(),
  compensation: Num.optional(),
  expenditures: Num.optional(),
  url: UrlField,
});
const SourceRowSchema = z.looseObject({
  type: Text.optional(),
  filing_period: Text.optional(),
  employer_id: Num.optional(),
  compensation: Num.optional(),
  total_expenses: Num.optional(),
});
const L7RowSchema = z.looseObject({
  id: Num,
  amended_by: Text.optional(),
  receipt_date: Text.optional(),
  client_id: Num.optional(),
  lobbyist_type: Text.optional(),
  employee_name: Text.optional(),
  lobbyist_employment_compensation: Text.optional(),
  public_employment_description: Text.optional(),
  pdc_report_url: UrlField,
});
const NameRowSchema = z.looseObject({ employer_nid: Num, employer_name: Text, year: Num });

const MetadataSchema = z.looseObject({
  rowsUpdatedAt: z.number().int().positive(),
  columns: z.array(z.looseObject({ fieldName: z.string() })),
});

export type WaLobbyOptions = {
  /** data/sources.yaml's entries; read from the repository when absent. */
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly pageRows?: number;
};

type Opened = { readonly socrataId: string; readonly entry: SourceEntry; readonly edition: string };

function oneLine(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** A verbatim text cut to `max` characters; null when empty. */
function verbatim(value: string | undefined, max: number): string | null {
  const line = oneLine(value);
  return line === '' ? null : line.slice(0, max);
}

/** An https report link on the PDC's lobbying site; null otherwise. */
function reportUrl(field: { url: string } | null | undefined): string | null {
  if (field === null || field === undefined) {
    return null;
  }
  try {
    const url = new URL(field.url.trim());
    return url.protocol === 'https:' && url.hostname.toLowerCase() === REPORT_HOST
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** The year of a Socrata floating timestamp or date; null otherwise. */
function yearOf(value: string | undefined): number | null {
  const match = /^(\d{4})-\d{2}-\d{2}/.exec(value ?? '');
  return match === null ? null : Number(match[1]);
}

/** A SoQL query of one page, naming only `select`. */
export function waLobbyUrl(
  socrataId: string,
  query: { select: readonly string[]; where: string; order: string; limit: number; offset: number },
): string {
  const params = [
    `$select=${encodeURIComponent(query.select.join(','))}`,
    `$where=${encodeURIComponent(query.where)}`,
    `$order=${encodeURIComponent(query.order)}`,
    `$limit=${String(query.limit)}`,
    `$offset=${String(query.offset)}`,
  ];
  return `https://${HOST}/resource/${socrataId}.json?${params.join('&')}`;
}

/** The years as a SoQL list of numbers; every year is an integer. */
function yearList(years: readonly number[]): string {
  return years.map((year) => String(Math.trunc(year))).join(', ');
}

/** The window's years as a range of the column, starting no earlier than `firstDay` when given. */
function dateRange(column: string, years: readonly number[], firstDay?: string): string {
  const from = `${String(Math.min(...years))}-01-01`;
  const to = Math.max(...years);
  const start = firstDay !== undefined && firstDay > from ? firstDay : from;
  return `${column} between '${start}T00:00:00' and '${String(to)}-12-31T23:59:59'`;
}

/** True when the window ends before L7's first day, so no L7 report can be in it. */
function beforeL7(years: readonly number[]): boolean {
  return `${String(Math.max(...years))}-12-31` < WA_LOBBY_L7_FIRST_DAY;
}

/** Washington's adapter; one per run (`report()` counts this instance's requests). */
export function createWaPdcLobbyAdapter(opts: WaLobbyOptions = {}): StateLobbyingAdapter {
  const pageRows = opts.pageRows ?? WA_LOBBY_PAGE_ROWS;
  const datasets: Record<string, StageResult['datasets'][string]> = {};
  const dropped = new Map<string, number>();
  const counts = { rowsRead: 0, requests: 0 };
  const opened = new Map<WaLobbyDataset, Promise<Opened>>();
  let sources: Promise<readonly SourceEntry[]> | null = null;

  const drop = (reason: string): void => {
    dropped.set(reason, (dropped.get(reason) ?? 0) + 1);
  };

  const entryOf = async (dataset: WaLobbyDataset): Promise<SourceEntry> => {
    sources ??= (opts.sources ?? (() => loadSources()))();
    const entry = (await sources).find((source) => source.id === dataset);
    if (entry === undefined || entry.fields === undefined || !SOCRATA_ID.test(entry.url)) {
      throw new LobbyDatasetError(dataset, 'not_registered');
    }
    return entry;
  };

  /** One reply read in memory and parsed as JSON; a refusal or error fails the dataset. */
  const getJson = async (ctx: RunContext, dataset: string, url: string): Promise<unknown> => {
    counts.requests += 1;
    const answer = await readInMemory(ctx.fetcher, { url, class: 'api' }, PAGE_MAX_BYTES);
    if (answer.kind !== 'read') {
      const refused =
        answer.kind === 'disallowed' ||
        answer.kind === 'challenge' ||
        (answer.kind === 'error' && answer.status === 403);
      throw new LobbyDatasetError(dataset, refused ? 'refused' : 'failed');
    }
    if (answer.status < 200 || answer.status > 299) {
      throw new LobbyDatasetError(dataset, 'failed');
    }
    try {
      return JSON.parse(Buffer.from(answer.bytes).toString('utf8')) as unknown;
    } catch {
      throw new LobbyDatasetError(dataset, 'layout_changed');
    }
  };

  /** The dataset's metadata: its edition, and its columns checked against its `fields`. */
  const readMetadata = async (
    ctx: RunContext,
    dataset: WaLobbyDataset,
  ): Promise<{ entry: SourceEntry; socrataId: string; edition: string; fields: string[] }> => {
    const entry = await entryOf(dataset);
    const socrataId = SOCRATA_ID.exec(entry.url)?.[1] ?? '';
    const parsed = MetadataSchema.safeParse(
      await getJson(ctx, dataset, `https://${HOST}/api/views/${socrataId}.json`),
    );
    if (!parsed.success) {
      throw new LobbyDatasetError(dataset, 'layout_changed');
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

  const open = (ctx: RunContext, dataset: WaLobbyDataset): Promise<Opened> => {
    let found = opened.get(dataset);
    if (found === undefined) {
      found = (async () => {
        const meta = await readMetadata(ctx, dataset);
        const expected = meta.entry.fields ?? [];
        if (
          meta.fields.length !== expected.length ||
          meta.fields.some((name, i) => name !== expected[i]) ||
          NAMED_COLUMNS[dataset].some((name) => !expected.includes(name))
        ) {
          throw new LobbyDatasetError(dataset, WA_LOBBY_FIELDS_CHANGED);
        }
        datasets[dataset] = {
          edition: meta.edition,
          downloaded_on: ctx.today,
          source_url: meta.entry.url,
        };
        return { socrataId: meta.socrataId, entry: meta.entry, edition: meta.edition };
      })();
      opened.set(dataset, found);
    }
    return found;
  };

  /** Every row of a query, page by page, until a page holds fewer than `pageRows` rows. */
  async function* rowsOf(
    ctx: RunContext,
    dataset: WaLobbyDataset,
    query: { select: readonly string[]; where: string; order: string },
  ): AsyncIterable<unknown> {
    const { socrataId } = await open(ctx, dataset);
    for (let offset = 0; ; offset += pageRows) {
      const page = await getJson(
        ctx,
        dataset,
        waLobbyUrl(socrataId, { ...query, limit: pageRows, offset }),
      );
      if (!Array.isArray(page)) {
        throw new LobbyDatasetError(dataset, 'layout_changed');
      }
      counts.rowsRead += page.length;
      for (const row of page as unknown[]) {
        yield row;
      }
      if (page.length < pageRows) {
        return;
      }
    }
  }

  /** Cents of a filed figure; null (counted) when empty, negative or not a decimal amount. */
  const centsOf = (value: string | undefined): number | null => {
    if (value === undefined || value.trim() === '') {
      return null;
    }
    try {
      const cents = parseCents(value);
      if (cents < 0) {
        drop('negative_amount');
        return null;
      }
      return cents;
    } catch (error) {
      if (error instanceof AmountFormatError) {
        drop('unparsable_amount');
        return null;
      }
      throw error;
    }
  };

  /** The newest filed name of each employer id, from the employers summary. */
  const employerNames = async (
    ctx: RunContext,
    ids: readonly string[],
  ): Promise<Map<string, string>> => {
    const names = new Map<string, { name: string; year: number }>();
    if (ids.length === 0) {
      return new Map();
    }
    for await (const raw of rowsOf(ctx, WA_LOBBY_EMPLOYERS, {
      select: EMPLOYER_NAME_COLUMNS,
      where: `employer_nid in (${ids.join(', ')})`,
      order: 'id',
    })) {
      const parsed = NameRowSchema.safeParse(raw);
      if (!parsed.success) continue;
      const name = oneLine(parsed.data.employer_name);
      const year = Number(parsed.data.year);
      const known = names.get(parsed.data.employer_nid);
      if (name !== '' && (known === undefined || year > known.year)) {
        names.set(parsed.data.employer_nid, { name, year });
      }
    }
    return new Map([...names].map(([id, { name }]) => [id, name]));
  };

  return {
    id: WA_LOBBY_ADAPTER_ID,
    state: 'WA',
    datasets: WA_LOBBY_DATASETS,
    keyDatasets: { employerYears: WA_LOBBY_EMPLOYERS, officialRecords: WA_LOBBY_L7 },

    async *employerYears(ctx, years): AsyncIterable<LobbyEmployerYear> {
      const wanted = new Set(years);
      for await (const raw of rowsOf(ctx, WA_LOBBY_EMPLOYERS, {
        select: EMPLOYER_COLUMNS,
        where: `year in (${yearList(years)})`,
        order: 'id',
      })) {
        const parsed = EmployerRowSchema.safeParse(raw);
        if (!parsed.success) {
          drop('row_unreadable');
          continue;
        }
        const row = parsed.data;
        const year = Number(row.year);
        const name = oneLine(row.employer_name);
        const sourceUrl = reportUrl(row.url);
        if (!NUMERIC_ID.test(row.employer_nid) || !wanted.has(year) || name === '') {
          drop('row_unreadable');
          continue;
        }
        if (sourceUrl === null) {
          drop('no_source_url');
          continue;
        }
        yield {
          employerId: row.employer_nid,
          employerNameAsFiled: name,
          year,
          compensationCents: centsOf(row.compensation),
          expensesCents: centsOf(row.expenditures),
          sourceUrl,
        };
      }
    },

    async *crossCheck(ctx, years): AsyncIterable<LobbyCrossCheck> {
      const wanted = new Set(years);
      const totals = new Map<string, { employerId: string; year: number; cents: number }>();
      for await (const raw of rowsOf(ctx, WA_LOBBY_SOURCES, {
        select: SOURCE_COLUMNS,
        where: `type = 'Employer' and ${dateRange('filing_period', years)}`,
        order: 'id',
      })) {
        const parsed = SourceRowSchema.safeParse(raw);
        const row = parsed.success ? parsed.data : null;
        const year = yearOf(row?.filing_period);
        const employerId = row?.employer_id ?? '';
        if (row === null || year === null || !wanted.has(year) || !NUMERIC_ID.test(employerId)) {
          drop('cross_check_unreadable');
          continue;
        }
        if (oneLine(row.type) !== 'Employer') {
          drop('cross_check_not_client');
          continue;
        }
        let cents = 0;
        try {
          for (const value of [row.compensation, row.total_expenses]) {
            if (value !== undefined && value.trim() !== '') cents += parseCents(value);
          }
        } catch (error) {
          if (!(error instanceof AmountFormatError)) throw error;
          drop('cross_check_unreadable');
          continue;
        }
        const key = `${employerId}|${String(year)}`;
        const total = totals.get(key) ?? { employerId, year, cents: 0 };
        total.cents += cents;
        totals.set(key, total);
      }
      for (const total of [...totals.values()].sort(
        (a, b) => a.year - b.year || Number(a.employerId) - Number(b.employerId),
      )) {
        if (total.cents < 0) {
          drop('negative_cross_check');
          continue;
        }
        yield { employerId: total.employerId, year: total.year, totalCents: total.cents };
      }
    },

    async *officialRecords(ctx, years): AsyncIterable<LobbyOfficialRecord> {
      if (years.length === 0 || beforeL7(years)) return;
      const wanted = new Set(years);
      const kept: {
        recordId: string;
        employerId: string;
        name: string;
        roleText: string | null;
        year: number;
        amountText: string | null;
        sourceUrl: string;
      }[] = [];
      for await (const raw of rowsOf(ctx, WA_LOBBY_L7, {
        select: L7_COLUMNS,
        where: dateRange('receipt_date', years, WA_LOBBY_L7_FIRST_DAY),
        order: 'id',
      })) {
        const parsed = L7RowSchema.safeParse(raw);
        if (!parsed.success) {
          drop('row_unreadable');
          continue;
        }
        const row = parsed.data;
        if (oneLine(row.amended_by) !== '') {
          drop('superseded');
          continue;
        }
        // The employer is the client: a client's own report, or a firm's report naming its client.
        const type = oneLine(row.lobbyist_type).toLowerCase();
        const clientId = oneLine(row.client_id);
        if ((type !== 'client' && type !== 'firm') || !NUMERIC_ID.test(clientId)) {
          drop('no_client');
          continue;
        }
        const year = yearOf(row.receipt_date);
        const name = oneLine(row.employee_name);
        const sourceUrl = reportUrl(row.pdc_report_url);
        if (
          year === null ||
          !wanted.has(year) ||
          name === '' ||
          !/^[A-Za-z0-9._-]{1,80}$/.test(row.id)
        ) {
          drop('row_unreadable');
          continue;
        }
        if (sourceUrl === null) {
          drop('no_source_url');
          continue;
        }
        kept.push({
          recordId: row.id,
          employerId: clientId,
          name,
          roleText: verbatim(row.public_employment_description, ROLE_MAX),
          year,
          amountText: verbatim(row.lobbyist_employment_compensation, AMOUNT_TEXT_MAX),
          sourceUrl,
        });
      }
      const names = await employerNames(ctx, [...new Set(kept.map((row) => row.employerId))]);
      for (const row of kept) {
        const employerName = names.get(row.employerId);
        if (employerName === undefined) {
          drop('employer_unknown');
          continue;
        }
        yield {
          recordId: row.recordId,
          kind: 'official_employment',
          employerId: row.employerId,
          employerNameAsFiled: employerName,
          officialNameAsFiled: row.name,
          roleText: row.roleText,
          year: row.year,
          amountText: row.amountText,
          benefitKind: 'employment',
          sourceUrl: row.sourceUrl,
        };
      }
    },

    async changed(ctx): Promise<boolean> {
      const current: Record<string, string> = {};
      for (const dataset of WA_LOBBY_DATASETS) {
        current[dataset] = (await readMetadata(ctx, dataset)).edition;
      }
      return editionsDiffer(await storedEditions(ctx, 'WA'), current);
    },

    report(): LobbyAdapterReport {
      return {
        datasets: { ...datasets },
        rowsRead: counts.rowsRead,
        requests: counts.requests,
        rowsDropped: [...dropped]
          .map(([reason, count]) => ({ reason, count }))
          .sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0)),
      };
    },
  };
}
