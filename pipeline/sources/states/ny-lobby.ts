// New York's state lobbying adapter (PIPE-money-lobbying-state; D-942 O-P) on two datasets of the
// Commission on Ethics and Lobbying in Government on data.ny.gov, each read through PIPE-fetch as
// `api` class: the Client Semi-Annual reports (employer-years, and the itemized expenses a client
// reports for a named person) and the Lobbyist Bi-Monthly reports (the second source of the same
// totals, D-944). Both sets hold one row per combination of a report's lines, so a report's figure
// repeats over many rows: every query groups by the report and the lobbyist relationship and reads
// one row per relationship, over ranges of report ids walked down from the newest, each range split
// in two when the host does not answer in time. Every reply is read in memory and never stored.
//
// The client is the employer (R1): a lobbyist's or a firm's name is never selected from the client
// reports (the relationship is grouped on without being read), and the bi-monthly reports' filer is
// read only to tell one lobbyist's amended report from another's, reduced to a hash at parse. A
// person an itemized expense was for stays in memory for the reviewed match (R3). No name is logged.
//
// The current sets start with 2019. The years before it (2018, D-1024) come from two sets of the
// former Joint Commission on Public Ethics on the same portal, read the same way once each is
// registered in data/sources.yaml: its Lobbying Clients Disclosures (8bmh-tuz3; one row per client
// report and period, the employer-years) and its Registered Lobbyist Disclosures (djsm-9cw7; the
// lobbyists' bi-monthly reports, the second source and the level each relationship lobbied at). A
// lobbyist's name is grouped on and never selected, and no address, phone or responsible person is
// asked for. Those sets name no person a client paid or benefited (its business-relationship sets
// link only a filed form), so the years before 2019 have no official records.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import type { RunContext, StageResult } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { normalisePacName } from '../../money/lobbying.ts';
import { editionsDiffer, storedEditions } from '../../money/lobbying-state/editions.ts';
import { LobbyDatasetError } from '../../money/lobbying-state/types.ts';
import type {
  LobbyAdapterReport,
  LobbyBenefitKind,
  LobbyCrossCheck,
  LobbyEmployerYear,
  LobbyOfficialRecord,
  StateLobbyingAdapter,
} from '../../money/lobbying-state/types.ts';

export const NY_LOBBY_ADAPTER_ID = 'ny-lobby';
export const NY_LOBBY_CLIENT = 'ny-lobby-client-semiannual';
export const NY_LOBBY_BIMONTHLY = 'ny-lobby-bimonthly';
export const NY_LOBBY_DATASETS = [NY_LOBBY_CLIENT, NY_LOBBY_BIMONTHLY] as const;
export type NyLobbyDataset = (typeof NY_LOBBY_DATASETS)[number];

/** The former commission's client semi-annual disclosures (8bmh-tuz3), read for the years before 2019. */
export const NY_LOBBY_JCOPE_CLIENT = 'ny-lobby-jcope-client-semiannual';
/** The former commission's lobbyist bi-monthly disclosures (djsm-9cw7), read for the years before 2019. */
export const NY_LOBBY_JCOPE_BIMONTHLY = 'ny-lobby-jcope-bimonthly';
export const NY_LOBBY_JCOPE_DATASETS = [NY_LOBBY_JCOPE_CLIENT, NY_LOBBY_JCOPE_BIMONTHLY] as const;
export type NyLobbyJcopeDataset = (typeof NY_LOBBY_JCOPE_DATASETS)[number];
type NyDataset = NyLobbyDataset | NyLobbyJcopeDataset;
/** The first reporting year of the current sets; every earlier year is read from the former sets. */
export const NY_LOBBY_CURRENT_FIRST_YEAR = 2019;
/** Counted once per record kind when a year before 2019 is asked for and a former set is not registered. */
export const NY_LOBBY_JCOPE_UNREGISTERED = 'jcope_not_registered';

/** The fault of a dataset whose column list is not its data/sources.yaml `fields`. */
export const NY_LOBBY_FIELDS_CHANGED = 'ny_lobby_fields_changed';
/** Report ids per grouped query of the client reports, and of the bi-monthly reports. */
export const NY_LOBBY_CLIENT_CHUNK = 4000;
export const NY_LOBBY_BIMONTHLY_CHUNK = 300;
/** Report ids per grouped query of bi-monthly lobbying target and bill rows. */
export const NY_LOBBY_TARGET_CHUNK = 300;
/** A range no wider than this that still does not answer fails its dataset. */
export const NY_LOBBY_MIN_CHUNK = 125;
/** Rows per page of the itemized-expense query (`$limit`). */
export const NY_LOBBY_PAGE_ROWS = 1000;

const HOST = 'data.ny.gov';
const PAGE_MAX_BYTES = 20_000_000;
/** A grouped reply this long may be cut short: its range is split instead. */
const GROUP_LIMIT = 50_000;
const ROLE_MAX = 200;
const AMOUNT_TEXT_MAX = 300;
const RECORD_ID = /^[A-Za-z0-9._-]{1,80}$/;
const SOCRATA_ID = /\/resource\/([a-z0-9]{4}-[a-z0-9]{4})\.json$/;
const FORM_ID = /^\d{1,12}$/;

/** The client reports' columns read per lobbyist relationship; `principal_lobbyist` is grouped on, never selected. */
const CLIENT_COLUMNS = [
  'form_submission_id',
  'reporting_year',
  'reporting_period',
  'filing_type',
  'contractual_client_name',
  'beneficial_client',
  'type_of_lobbying_relationship',
  'level_of_government',
  'current_period_compensation',
  'current_period_reimbursement',
] as const;
const CLIENT_GROUP = [...CLIENT_COLUMNS, 'principal_lobbyist'] as const;
/** The itemized expenses a client reports for a named person. */
const DETAIL_COLUMNS = [
  'form_submission_id',
  'reporting_year',
  'reporting_period',
  'filing_type',
  'contractual_client_name',
  'beneficial_client',
  'itemized_expense_details_name',
  'itemized_expense_details_title',
  'itemized_expense_details_amount',
  'itemized_expense_purpose',
  'itemized_expense_date',
] as const;
const BIMONTHLY_COLUMNS = [
  'form_submission_id',
  'reporting_year',
  'reporting_period',
  'filing_type',
  'principal_lobbyist_name',
  'contractual_client_name',
  'beneficial_client_name',
  'level_of_government',
  'compensation',
  'reimbursed_expenses',
] as const;

/** Bi-monthly columns grouped over 300-id ranges to extract legislator and bill targets without timing out. */
export const NY_LOBBY_TARGET_COLUMNS = [
  'form_submission_id',
  'reporting_year',
  'reporting_period',
  'principal_lobbyist_name',
  'contractual_client_name',
  'beneficial_client_name',
  'level_of_government',
  'lobbying_focus_type',
  'focus_identifying_number',
  'government_body',
  'party_name',
  'monitoring_only',
] as const;

/** The former client set's columns read per report; nothing else is asked for. */
const JCOPE_CLIENT_COLUMNS = [
  'client_name',
  'csr_third_party_name',
  'reporting_year',
  'reporting_period',
  'total_compensation',
  'total_expenses',
] as const;
/** The former bi-monthly set's columns read per report; `lobbyist_name` is grouped on, never selected. */
const JCOPE_BIMONTHLY_COLUMNS = [
  'client_name',
  'reporting_year',
  'reporting_period',
  'government_level',
  'total_compensation',
  'total_reimbursed',
] as const;
const JCOPE_BIMONTHLY_GROUP = [...JCOPE_BIMONTHLY_COLUMNS, 'lobbyist_name'] as const;
/** The client set's half-years and the bi-monthly set's periods, as the former sets write them. */
const JCOPE_HALVES: readonly string[] = ['JJ', 'JD'];
const JCOPE_BIMONTHS: readonly string[] = ['JF', 'MA', 'MJ', 'JA', 'SO', 'ND'];
/** The bi-monthly set's level of a relationship that lobbied local bodies only. */
const JCOPE_LOCAL_LEVEL = 'L';

// Every column a query names must be one of the dataset's registered `fields`.
const NAMED_COLUMNS: Readonly<Record<NyDataset, readonly string[]>> = {
  [NY_LOBBY_CLIENT]: [...CLIENT_GROUP, ...DETAIL_COLUMNS, 'unique_id'],
  [NY_LOBBY_BIMONTHLY]: [...new Set([...BIMONTHLY_COLUMNS, ...NY_LOBBY_TARGET_COLUMNS])],
  [NY_LOBBY_JCOPE_CLIENT]: JCOPE_CLIENT_COLUMNS,
  [NY_LOBBY_JCOPE_BIMONTHLY]: JCOPE_BIMONTHLY_GROUP,
};

const Text = z.string();
const Num = z.union([z.string(), z.number()]).transform(String);

// Loose: a column a query did not name is never read, whatever the reply carries.
const ClientRowSchema = z.looseObject({
  form_submission_id: Num,
  reporting_year: Num,
  reporting_period: Text.optional(),
  filing_type: Text.optional(),
  contractual_client_name: Text.optional(),
  beneficial_client: Text.optional(),
  level_of_government: Text.optional(),
  current_period_compensation: Num.optional(),
  current_period_reimbursement: Num.optional(),
});
const DetailRowSchema = z.looseObject({
  form_submission_id: Num,
  reporting_year: Num,
  reporting_period: Text.optional(),
  contractual_client_name: Text.optional(),
  beneficial_client: Text.optional(),
  itemized_expense_details_name: Text.optional(),
  itemized_expense_details_title: Text.optional(),
  itemized_expense_details_amount: Num.optional(),
  itemized_expense_purpose: Text.optional(),
  itemized_expense_date: Text.optional(),
  record_id: Text,
});
const BimonthlyRowSchema = z.looseObject({
  form_submission_id: Num,
  reporting_year: Num,
  reporting_period: Text.optional(),
  principal_lobbyist_name: Text.optional(),
  contractual_client_name: Text.optional(),
  beneficial_client_name: Text.optional(),
  level_of_government: Text.optional(),
  compensation: Num.optional(),
  reimbursed_expenses: Num.optional(),
});
const TargetRowSchema = z.looseObject({
  form_submission_id: Num,
  reporting_year: Num,
  reporting_period: Text.optional(),
  principal_lobbyist_name: Text.optional(),
  contractual_client_name: Text.optional(),
  beneficial_client_name: Text.optional(),
  level_of_government: Text.optional(),
  lobbying_focus_type: Text.optional(),
  focus_identifying_number: Text.optional(),
  government_body: Text.optional(),
  party_name: Text.optional(),
  monitoring_only: Text.optional(),
});
const JcopeClientRowSchema = z.looseObject({
  client_name: Text.optional(),
  csr_third_party_name: Text.optional(),
  reporting_year: Num,
  reporting_period: Text.optional(),
  total_compensation: Num.optional(),
  total_expenses: Num.optional(),
});
const JcopeBimonthlyRowSchema = z.looseObject({
  client_name: Text.optional(),
  reporting_year: Num,
  reporting_period: Text.optional(),
  government_level: Text.optional(),
  total_compensation: Num.optional(),
  total_reimbursed: Num.optional(),
});
const BoundsSchema = z.array(z.looseObject({ lo: Num.optional(), hi: Num.optional() }));

const MetadataSchema = z.looseObject({
  rowsUpdatedAt: z.number().int().positive(),
  columns: z.array(z.looseObject({ fieldName: z.string() })),
});

export type NyLobbyOptions = {
  /** data/sources.yaml's entries; read from the repository when absent. */
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly clientChunk?: number;
  readonly bimonthlyChunk?: number;
  readonly targetChunk?: number;
  readonly minChunk?: number;
  readonly pageRows?: number;
};

/** One deduplicated client-to-legislator or client-to-bill lobbying target row from t9kf-dqbc. */
export type NyLobbyTargetRow = {
  readonly employerId: string;
  readonly employerNameAsFiled: string;
  readonly year: number;
  readonly sessionYear: number;
  readonly targetKind: 'legislator' | 'bill';
  readonly targetName: string;
  readonly billNumber: string | null;
  readonly focusType: string | null;
  readonly governmentBody: string | null;
  readonly monitoringOnly: boolean;
  readonly sourceUrl: string;
};

const STAFF_TARGET_CUE =
  /\b(?:STAFF|AIDE|COUNSEL|CHIEF OF STAFF|DIRECTOR|SECRETARY|CLERK|INTERN|ASSISTANT|ANALYST|OFFICE OF)\b/iu;
const LEGISLATOR_BODY_CUE = /\b(?:SENATE|ASSEMBLY|LEGISLATURE|SENATOR|ASSEMBLYMEMBER)\b/iu;
const BILL_NUMBER_PATTERN = /\b([AS]\.?\s*0*\d{1,6}[A-Z]?)\b/iu;

/** True when a lobbied party label names staff rather than an elected legislator. */
export function isNyLobbyStaffTarget(partyName: string): boolean {
  return STAFF_TARGET_CUE.test(partyName);
}

/** Normalizes a New York bill identifier (e.g. "S. 1234A" -> "S1234A"); null when absent. */
export function normalizeNyBillNumber(raw: string | undefined): string | null {
  const match = BILL_NUMBER_PATTERN.exec(oneLine(raw));
  if (match?.[1] === undefined) return null;
  return match[1].replace(/[.\s]+/gu, '').toUpperCase();
}

/** Public Socrata row link for one bi-monthly filing. */
export function nyBimonthlyReportUrl(formId: number): string {
  return `https://${HOST}/resource/t9kf-dqbc.json?form_submission_id=${String(formId)}`;
}

type Opened = { readonly socrataId: string; readonly entry: SourceEntry; readonly edition: string };

/** One report of the former client set: its client, third party, year, half and figures. */
type JcopeReport = {
  readonly client: string;
  readonly key: string;
  readonly year: number;
  readonly half: number;
  readonly compensation: string | undefined;
  readonly expenses: string | undefined;
};

/** The former sets read once per run for the years before 2019, or null when one is not registered. */
type JcopeIndex = {
  readonly clientSocrataId: string;
  readonly reports: readonly JcopeReport[];
  /** Per employer id and year: the bi-monthly reports' state-level totals, in cents. */
  readonly totals: ReadonlyMap<string, { employerId: string; year: number; cents: number }>;
  /** Per employer id and year: true when every bi-monthly report lobbied local bodies only. */
  readonly localOnly: ReadonlyMap<string, boolean>;
};

/** One lobbyist relationship of one client report, in the window's years. */
type ClientLine = {
  readonly formId: number;
  readonly amendKey: string;
  readonly year: number;
  readonly client: string;
  readonly municipalOnly: boolean;
  readonly compensation: string | undefined;
  readonly reimbursement: string | undefined;
};

type FormIndex = {
  readonly lines: readonly ClientLine[];
  /** Per client, beneficial client, year and period: the newest report's id. */
  readonly latest: ReadonlyMap<string, number>;
};

/** A reply that did not come in time, or was too large: its range is read as two halves. */
class SplitRange extends Error {
  override readonly name = 'SplitRange';
}

function oneLine(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** A filed name: entities the export left encoded are read back, whitespace collapsed. */
function filedName(value: string | undefined): string {
  return oneLine(
    (value ?? '')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&'),
  );
}

/** A verbatim text cut to `max` characters; null when empty. */
function verbatim(value: string | undefined, max: number): string | null {
  const line = oneLine(value);
  return line === '' ? null : line.slice(0, max);
}

function fold(value: string | undefined): string {
  return filedName(value).toUpperCase();
}

/** Municipal lobbying only: the relationship lobbied no state body. */
function municipalOnly(level: string | undefined): boolean {
  const text = oneLine(level).toLowerCase();
  return text.startsWith('municipal') && !text.includes('state');
}

/** The year of a Socrata floating timestamp or date; null otherwise. */
function yearOf(value: string | undefined): number | null {
  const match = /^(\d{4})-\d{2}-\d{2}/.exec(value ?? '');
  return match === null ? null : Number(match[1]);
}

/**
 * The stable id of a client, which the sets do not carry: the first 16 hex digits of the SHA-256
 * of its filed name normalised as PIPE-money-lobbying normalises (the folded name when that is
 * empty), so both sets give one client one id.
 */
export function nyEmployerId(name: string): string {
  const key = normalisePacName(name);
  return createHash('sha256')
    .update(key === '' ? fold(name) : key)
    .digest('hex')
    .slice(0, 16);
}

/** The former set's public rows of one client's reports of one year: the employer-year's source page. */
export function nyJcopeClientUrl(socrataId: string, client: string, year: number): string {
  return `https://${HOST}/resource/${socrataId}.json?reporting_year=${String(year)}&client_name=${encodeURIComponent(client)}`;
}

/** The public rows of one client report: the row's source page. */
export function nyClientReportUrl(formId: number): string {
  return `https://${HOST}/resource/qym9-xzj6.json?form_submission_id=${String(formId)}`;
}

/** The kind of benefit an itemized expense's purpose names. */
export function nyBenefitKind(purpose: string | null): LobbyBenefitKind {
  const text = (purpose ?? '').toLowerCase();
  if (/travel|transportation|airfare|hotel|bus(es)?\b/.test(text)) return 'travel';
  if (/\bgift/.test(text)) return 'gift';
  if (/meal|catering|reception|banquet|entertainment|social event/.test(text)) {
    return 'entertainment';
  }
  return 'other';
}

/** A SoQL query of one reply. */
export function nyLobbyUrl(
  socrataId: string,
  query: {
    select: readonly string[];
    where?: string;
    group?: readonly string[];
    order?: string;
    limit?: number;
    offset?: number;
  },
): string {
  const params = [`$select=${encodeURIComponent(query.select.join(','))}`];
  if (query.where !== undefined) params.push(`$where=${encodeURIComponent(query.where)}`);
  if (query.group !== undefined) params.push(`$group=${encodeURIComponent(query.group.join(','))}`);
  if (query.order !== undefined) params.push(`$order=${encodeURIComponent(query.order)}`);
  if (query.limit !== undefined) params.push(`$limit=${String(query.limit)}`);
  if (query.offset !== undefined) params.push(`$offset=${String(query.offset)}`);
  return `https://${HOST}/resource/${socrataId}.json?${params.join('&')}`;
}

function sumOrNull(values: readonly (number | null)[]): number | null {
  return values.every((value) => value === null)
    ? null
    : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

export type NyLobbyAdapter = StateLobbyingAdapter & {
  /**
   * Streams deduplicated client-to-legislator and client-to-bill targets from the bi-monthly
   * dataset using 300-id grouped Socrata ranges with adaptive splitting on timeout.
   */
  lobbyingTargets(ctx: RunContext, years: readonly number[]): AsyncIterable<NyLobbyTargetRow>;
};

/** New York's adapter; one per run (`report()` counts this instance's requests). */
export function createNyLobbyAdapter(opts: NyLobbyOptions = {}): NyLobbyAdapter {
  const clientChunk = opts.clientChunk ?? NY_LOBBY_CLIENT_CHUNK;
  const bimonthlyChunk = opts.bimonthlyChunk ?? NY_LOBBY_BIMONTHLY_CHUNK;
  const targetChunk = opts.targetChunk ?? NY_LOBBY_TARGET_CHUNK;
  const minChunk = opts.minChunk ?? NY_LOBBY_MIN_CHUNK;
  const pageRows = opts.pageRows ?? NY_LOBBY_PAGE_ROWS;
  const datasets: Record<string, StageResult['datasets'][string]> = {};
  const dropped = new Map<string, number>();
  const counts = { rowsRead: 0, requests: 0 };
  const opened = new Map<NyDataset, Promise<Opened>>();
  const indexes = new Map<string, Promise<FormIndex>>();
  const jcopeIndexes = new Map<string, Promise<JcopeIndex | null>>();
  let sources: Promise<readonly SourceEntry[]> | null = null;

  const drop = (reason: string): void => {
    dropped.set(reason, (dropped.get(reason) ?? 0) + 1);
  };

  /** The dataset's entry when it is registered with its `fields` and a Socrata URL; null otherwise. */
  const registered = async (dataset: NyDataset): Promise<SourceEntry | null> => {
    sources ??= (opts.sources ?? (() => loadSources()))();
    const entry = (await sources).find((source) => source.id === dataset);
    return entry === undefined || entry.fields === undefined || !SOCRATA_ID.test(entry.url)
      ? null
      : entry;
  };

  const entryOf = async (dataset: NyDataset): Promise<SourceEntry> => {
    const entry = await registered(dataset);
    if (entry === null) {
      throw new LobbyDatasetError(dataset, 'not_registered');
    }
    return entry;
  };

  /**
   * One reply read in memory and parsed as JSON. A refusal or an error fails the dataset; a reply
   * that did not come in time, or was too large, throws SplitRange when `splittable`.
   */
  const getJson = async (
    ctx: RunContext,
    dataset: string,
    url: string,
    splittable = false,
  ): Promise<unknown> => {
    counts.requests += 1;
    const answer = await readInMemory(ctx.fetcher, { url, class: 'api' }, PAGE_MAX_BYTES);
    if (answer.kind !== 'read') {
      if (
        splittable &&
        answer.kind === 'error' &&
        (answer.reason === 'timeout' || answer.reason === 'too_large')
      ) {
        throw new SplitRange();
      }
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

  const readMetadata = async (
    ctx: RunContext,
    dataset: NyDataset,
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

  /** The dataset's metadata read once: its edition, and its columns checked against its `fields`. */
  const open = (ctx: RunContext, dataset: NyDataset): Promise<Opened> => {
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
          throw new LobbyDatasetError(dataset, NY_LOBBY_FIELDS_CHANGED);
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

  /** The lowest and highest report id of the dataset. */
  const bounds = async (
    ctx: RunContext,
    dataset: NyLobbyDataset,
    socrataId: string,
  ): Promise<{ lo: number; hi: number } | null> => {
    const reply = BoundsSchema.safeParse(
      await getJson(
        ctx,
        dataset,
        nyLobbyUrl(socrataId, {
          select: ['min(form_submission_id) as lo', 'max(form_submission_id) as hi'],
        }),
      ),
    );
    if (!reply.success) {
      throw new LobbyDatasetError(dataset, 'layout_changed');
    }
    const first = reply.data[0];
    const lo = Number(first?.lo);
    const hi = Number(first?.hi);
    if (first?.lo === undefined || first.hi === undefined) return null;
    if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || lo > hi) {
      throw new LobbyDatasetError(dataset, 'layout_changed');
    }
    return { lo, hi };
  };

  /**
   * Every grouped row of the dataset's reports from the newest down, a range of `chunk` ids at a
   * time; a range that does not answer in time is read as two halves. The walk stops after a range
   * whose rows all belong to years before the window: reports are numbered as they are filed, and a
   * year's first reports are filed in that year.
   */
  const scan = async (
    ctx: RunContext,
    dataset: NyLobbyDataset,
    query: { select: readonly string[]; group: readonly string[] },
    chunk: number,
    firstYear: number,
    onRow: (raw: unknown) => void,
  ): Promise<void> => {
    const { socrataId } = await open(ctx, dataset);
    const range = await bounds(ctx, dataset, socrataId);
    if (range === null) return;
    const readRange = async (from: number, to: number): Promise<unknown[]> => {
      try {
        const page = await getJson(
          ctx,
          dataset,
          nyLobbyUrl(socrataId, {
            ...query,
            where: `form_submission_id between ${String(from)} and ${String(to)}`,
            limit: GROUP_LIMIT,
          }),
          true,
        );
        if (!Array.isArray(page)) {
          throw new LobbyDatasetError(dataset, 'layout_changed');
        }
        if (page.length < GROUP_LIMIT) {
          counts.rowsRead += page.length;
          return page as unknown[];
        }
      } catch (error) {
        if (!(error instanceof SplitRange)) throw error;
      }
      if (to - from + 1 <= minChunk) {
        throw new LobbyDatasetError(dataset, 'failed');
      }
      const mid = Math.floor((from + to) / 2);
      return [...(await readRange(mid + 1, to)), ...(await readRange(from, mid))];
    };
    for (let to = range.hi; to >= range.lo; to -= chunk) {
      const from = Math.max(range.lo, to - chunk + 1);
      const rows = await readRange(from, to);
      let inWindow = false;
      for (const raw of rows) {
        const year = Number((raw as { reporting_year?: unknown } | null)?.reporting_year);
        if (!(year < firstYear)) inWindow = true;
        onRow(raw);
      }
      if (rows.length > 0 && !inWindow) return;
    }
  };

  /** Per client, beneficial client, year and period, the key of the newest report. */
  const amendKey = (row: {
    contractual_client_name?: string | undefined;
    beneficial_client?: string | undefined;
    reporting_year: string;
    reporting_period?: string | undefined;
  }): string =>
    [
      fold(row.contractual_client_name),
      fold(row.beneficial_client),
      row.reporting_year,
      fold(row.reporting_period),
    ].join('|');

  /** The client reports of the window, read once per run and shared by the two record kinds. */
  const formIndex = (ctx: RunContext, years: readonly number[]): Promise<FormIndex> => {
    const key = [...years].sort((a, b) => a - b).join(',');
    let found = indexes.get(key);
    if (found === undefined) {
      found = (async () => {
        const wanted = new Set(years);
        const lines: ClientLine[] = [];
        const latest = new Map<string, number>();
        if (years.length === 0) return { lines, latest };
        await scan(
          ctx,
          NY_LOBBY_CLIENT,
          { select: CLIENT_COLUMNS, group: CLIENT_GROUP },
          clientChunk,
          Math.min(...years),
          (raw) => {
            const parsed = ClientRowSchema.safeParse(raw);
            const year = parsed.success ? Number(parsed.data.reporting_year) : NaN;
            if (!wanted.has(year)) return;
            if (!parsed.success || !FORM_ID.test(parsed.data.form_submission_id)) {
              drop('row_unreadable');
              return;
            }
            const row = parsed.data;
            const formId = Number(row.form_submission_id);
            const keyOf = amendKey(row);
            if ((latest.get(keyOf) ?? -1) < formId) latest.set(keyOf, formId);
            lines.push({
              formId,
              amendKey: keyOf,
              year,
              client: filedName(row.contractual_client_name),
              municipalOnly: municipalOnly(row.level_of_government),
              compensation: row.current_period_compensation,
              reimbursement: row.current_period_reimbursement,
            });
          },
        );
        return { lines, latest };
      })();
      indexes.set(key, found);
    }
    return found;
  };

  /** Every grouped row of a former set for the years, page by page. */
  const jcopeRows = async (
    ctx: RunContext,
    dataset: NyLobbyJcopeDataset,
    query: { select: readonly string[]; group: readonly string[]; where: string },
  ): Promise<{ socrataId: string; rows: unknown[] }> => {
    const { socrataId } = await open(ctx, dataset);
    const rows: unknown[] = [];
    for (let offset = 0; ; offset += pageRows) {
      const page = await getJson(
        ctx,
        dataset,
        nyLobbyUrl(socrataId, {
          select: query.select,
          where: query.where,
          group: query.group,
          order: query.select.join(','),
          limit: pageRows,
          offset,
        }),
      );
      if (!Array.isArray(page)) {
        throw new LobbyDatasetError(dataset, 'layout_changed');
      }
      counts.rowsRead += page.length;
      for (const row of page as unknown[]) rows.push(row);
      if (page.length < pageRows) break;
    }
    return { socrataId, rows };
  };

  /**
   * The former sets for the years before 2019, read once per run: the client reports, and the
   * bi-monthly reports' state-level totals and levels by employer and year. Null, counted, when
   * either set is not registered.
   */
  const jcopeIndex = (ctx: RunContext, years: readonly number[]): Promise<JcopeIndex | null> => {
    const key = [...years].sort((a, b) => a - b).join(',');
    let found = jcopeIndexes.get(key);
    if (found === undefined) {
      found = (async () => {
        for (const dataset of NY_LOBBY_JCOPE_DATASETS) {
          if ((await registered(dataset)) === null) return null;
        }
        const wanted = new Set(years);
        const list = [...wanted].sort((a, b) => a - b).map(String);
        const client = await jcopeRows(ctx, NY_LOBBY_JCOPE_CLIENT, {
          select: JCOPE_CLIENT_COLUMNS,
          group: JCOPE_CLIENT_COLUMNS,
          where: `reporting_year in (${list.join(', ')})`,
        });
        const reports: JcopeReport[] = [];
        for (const raw of client.rows) {
          const parsed = JcopeClientRowSchema.safeParse(raw);
          const year = parsed.success ? Number(parsed.data.reporting_year) : NaN;
          if (!wanted.has(year)) continue;
          const row = parsed.success ? parsed.data : null;
          const half = JCOPE_HALVES.indexOf(oneLine(row?.reporting_period).toUpperCase());
          if (row === null || half < 0) {
            drop('row_unreadable');
            continue;
          }
          const name = filedName(row.client_name);
          if (name === '') {
            drop('no_client');
            continue;
          }
          reports.push({
            client: name,
            key: [fold(name), fold(row.csr_third_party_name), String(year), String(half)].join('|'),
            year,
            half,
            compensation: row.total_compensation,
            expenses: row.total_expenses,
          });
        }
        const bimonthly = await jcopeRows(ctx, NY_LOBBY_JCOPE_BIMONTHLY, {
          select: JCOPE_BIMONTHLY_COLUMNS,
          group: JCOPE_BIMONTHLY_GROUP,
          where: `reporting_year in (${list.map((year) => `'${year}'`).join(', ')})`,
        });
        const totals = new Map<string, { employerId: string; year: number; cents: number }>();
        const localOnly = new Map<string, boolean>();
        for (const raw of bimonthly.rows) {
          const parsed = JcopeBimonthlyRowSchema.safeParse(raw);
          const year = parsed.success ? Number(parsed.data.reporting_year) : NaN;
          if (!wanted.has(year)) continue;
          const row = parsed.success ? parsed.data : null;
          const period = oneLine(row?.reporting_period).toUpperCase();
          if (row === null || !JCOPE_BIMONTHS.includes(period)) {
            drop('cross_check_unreadable');
            continue;
          }
          const name = filedName(row.client_name);
          if (name === '') {
            drop('cross_check_no_client');
            continue;
          }
          const employerId = nyEmployerId(name);
          const keyOf = `${employerId}|${String(year)}`;
          const local = oneLine(row.government_level).toUpperCase() === JCOPE_LOCAL_LEVEL;
          localOnly.set(keyOf, (localOnly.get(keyOf) ?? true) && local);
          if (local) {
            drop('cross_check_municipal_only');
            continue;
          }
          let cents = 0;
          try {
            for (const value of [row.total_compensation, row.total_reimbursed]) {
              if (value !== undefined && value.trim() !== '') cents += parseCents(value);
            }
          } catch (error) {
            if (!(error instanceof AmountFormatError)) throw error;
            drop('cross_check_unreadable');
            continue;
          }
          const total = totals.get(keyOf) ?? { employerId, year, cents: 0 };
          total.cents += cents;
          totals.set(keyOf, total);
        }
        return { clientSocrataId: client.socrataId, reports, totals, localOnly };
      })();
      jcopeIndexes.set(key, found);
    }
    return found.then((index) => {
      if (index === null) drop(NY_LOBBY_JCOPE_UNREGISTERED);
      return index;
    });
  };

  /** The years of a window the current sets hold, and the earlier ones the former sets hold. */
  const split = (years: readonly number[]): { current: number[]; former: number[] } => ({
    current: years.filter((year) => year >= NY_LOBBY_CURRENT_FIRST_YEAR),
    former: years.filter((year) => year < NY_LOBBY_CURRENT_FIRST_YEAR),
  });

  /** Cents of a filed figure; null (counted) when empty, negative or not a decimal amount. */
  const centsOf = (value: string | undefined, reason = 'unparsable_amount'): number | null => {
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
        drop(reason);
        return null;
      }
      throw error;
    }
  };

  /**
   * The employer-years of the former client set: each employer's reports of the year summed, the
   * spelling of its latest half's report. A client whose every bi-monthly report of the year lobbied
   * local bodies only is not state lobbying. The former set carries no report id, so two different
   * reports of one client, third party and half cannot be told apart from an amendment: the year's
   * figures are then not known (null) rather than guessed.
   */
  async function* jcopeEmployerYears(
    ctx: RunContext,
    years: readonly number[],
  ): AsyncIterable<LobbyEmployerYear> {
    const index = await jcopeIndex(ctx, years);
    if (index === null) return;
    const perKey = new Map<string, number>();
    for (const report of index.reports) perKey.set(report.key, (perKey.get(report.key) ?? 0) + 1);
    const groups = new Map<
      string,
      {
        employerId: string;
        year: number;
        name: string;
        half: number;
        ambiguous: boolean;
        compensation: (number | null)[];
        expenses: (number | null)[];
      }
    >();
    for (const report of index.reports) {
      const employerId = nyEmployerId(report.client);
      const key = `${employerId}|${String(report.year)}`;
      if (index.localOnly.get(key) === true) {
        drop('municipal_only');
        continue;
      }
      const group = groups.get(key) ?? {
        employerId,
        year: report.year,
        name: report.client,
        half: report.half,
        ambiguous: false,
        compensation: [],
        expenses: [],
      };
      if (report.half > group.half || (report.half === group.half && report.client > group.name)) {
        group.name = report.client;
        group.half = report.half;
      }
      if ((perKey.get(report.key) ?? 0) > 1) {
        group.ambiguous = true;
      }
      group.compensation.push(centsOf(report.compensation));
      group.expenses.push(centsOf(report.expenses));
      groups.set(key, group);
    }
    for (const group of [...groups.values()].sort(
      (a, b) => a.year - b.year || (a.employerId < b.employerId ? -1 : 1),
    )) {
      if (group.ambiguous) drop('jcope_ambiguous_report');
      yield {
        employerId: group.employerId,
        employerNameAsFiled: group.name,
        year: group.year,
        compensationCents: group.ambiguous ? null : sumOrNull(group.compensation),
        expensesCents: group.ambiguous ? null : sumOrNull(group.expenses),
        sourceUrl: nyJcopeClientUrl(index.clientSocrataId, group.name, group.year),
      };
    }
  }

  return {
    id: NY_LOBBY_ADAPTER_ID,
    state: 'NY',
    datasets: NY_LOBBY_DATASETS,
    keyDatasets: { employerYears: NY_LOBBY_CLIENT, officialRecords: NY_LOBBY_CLIENT },

    async *employerYears(ctx, years): AsyncIterable<LobbyEmployerYear> {
      const window = split(years);
      if (window.former.length > 0) {
        yield* jcopeEmployerYears(ctx, window.former);
      }
      const index = await formIndex(ctx, window.current);
      const groups = new Map<
        string,
        {
          employerId: string;
          year: number;
          name: string;
          nameForm: number;
          formId: number;
          compensation: (number | null)[];
          expenses: (number | null)[];
        }
      >();
      for (const line of index.lines) {
        if (index.latest.get(line.amendKey) !== line.formId) {
          drop('superseded');
          continue;
        }
        if (line.municipalOnly) {
          drop('municipal_only');
          continue;
        }
        if (line.client === '') {
          drop('no_client');
          continue;
        }
        const employerId = nyEmployerId(line.client);
        const key = `${employerId}|${String(line.year)}`;
        const group = groups.get(key) ?? {
          employerId,
          year: line.year,
          name: line.client,
          nameForm: line.formId,
          formId: line.formId,
          compensation: [],
          expenses: [],
        };
        if (line.formId > group.nameForm) {
          group.name = line.client;
          group.nameForm = line.formId;
        }
        group.formId = Math.max(group.formId, line.formId);
        group.compensation.push(centsOf(line.compensation));
        group.expenses.push(centsOf(line.reimbursement));
        groups.set(key, group);
      }
      for (const group of [...groups.values()].sort(
        (a, b) => a.year - b.year || (a.employerId < b.employerId ? -1 : 1),
      )) {
        yield {
          employerId: group.employerId,
          employerNameAsFiled: group.name,
          year: group.year,
          compensationCents: sumOrNull(group.compensation),
          expensesCents: sumOrNull(group.expenses),
          sourceUrl: nyClientReportUrl(group.formId),
        };
      }
    },

    async *crossCheck(ctx, years): AsyncIterable<LobbyCrossCheck> {
      const window = split(years);
      if (window.former.length > 0) {
        const index = await jcopeIndex(ctx, window.former);
        for (const total of [...(index?.totals.values() ?? [])].sort(
          (a, b) => a.year - b.year || (a.employerId < b.employerId ? -1 : 1),
        )) {
          yield { employerId: total.employerId, year: total.year, totalCents: total.cents };
        }
      }
      if (window.current.length === 0) return;
      const wanted = new Set(window.current);
      const latest = new Map<string, number>();
      // One figure per report, client and amounts, however many activity lines repeat it.
      const figures = new Map<
        string,
        {
          formId: number;
          amendKey: string;
          employerId: string;
          year: number;
          cents: number;
          state: boolean;
        }
      >();
      await scan(
        ctx,
        NY_LOBBY_BIMONTHLY,
        { select: BIMONTHLY_COLUMNS, group: BIMONTHLY_COLUMNS },
        bimonthlyChunk,
        Math.min(...window.current),
        (raw) => {
          const parsed = BimonthlyRowSchema.safeParse(raw);
          const year = parsed.success ? Number(parsed.data.reporting_year) : NaN;
          if (!wanted.has(year)) return;
          if (!parsed.success || !FORM_ID.test(parsed.data.form_submission_id)) {
            drop('cross_check_unreadable');
            return;
          }
          const row = parsed.data;
          // The filer is kept only as a hash, to tell one lobbyist's amended report from another's.
          const filer = createHash('sha256')
            .update(fold(row.principal_lobbyist_name))
            .digest('hex')
            .slice(0, 16);
          const client = filedName(row.contractual_client_name);
          if (client === '') {
            drop('cross_check_no_client');
            return;
          }
          const formId = Number(row.form_submission_id);
          const keyOf = [
            filer,
            fold(client),
            fold(row.beneficial_client_name),
            String(year),
            fold(row.reporting_period),
          ].join('|');
          if ((latest.get(keyOf) ?? -1) < formId) latest.set(keyOf, formId);
          let cents = 0;
          try {
            for (const value of [row.compensation, row.reimbursed_expenses]) {
              if (value !== undefined && value.trim() !== '') cents += parseCents(value);
            }
          } catch (error) {
            if (!(error instanceof AmountFormatError)) throw error;
            drop('cross_check_unreadable');
            return;
          }
          const figureKey = [
            String(formId),
            keyOf,
            row.compensation ?? '',
            row.reimbursed_expenses ?? '',
          ].join('|');
          const figure = figures.get(figureKey) ?? {
            formId,
            amendKey: keyOf,
            employerId: nyEmployerId(client),
            year,
            cents,
            state: false,
          };
          figure.state ||= !municipalOnly(row.level_of_government);
          figures.set(figureKey, figure);
        },
      );
      const totals = new Map<string, { employerId: string; year: number; cents: number }>();
      for (const figure of figures.values()) {
        if (latest.get(figure.amendKey) !== figure.formId) {
          drop('cross_check_superseded');
          continue;
        }
        if (!figure.state) {
          drop('cross_check_municipal_only');
          continue;
        }
        const key = `${figure.employerId}|${String(figure.year)}`;
        const total = totals.get(key) ?? {
          employerId: figure.employerId,
          year: figure.year,
          cents: 0,
        };
        total.cents += figure.cents;
        totals.set(key, total);
      }
      for (const total of [...totals.values()].sort(
        (a, b) => a.year - b.year || (a.employerId < b.employerId ? -1 : 1),
      )) {
        if (total.cents < 0) {
          drop('negative_cross_check');
          continue;
        }
        yield { employerId: total.employerId, year: total.year, totalCents: total.cents };
      }
    },

    async *officialRecords(ctx, years): AsyncIterable<LobbyOfficialRecord> {
      // The former sets name no official (see the header): the years before 2019 have no record.
      const window = split(years);
      if (window.current.length === 0) return;
      const wanted = new Set(window.current);
      const index = await formIndex(ctx, window.current);
      const { socrataId } = await open(ctx, NY_LOBBY_CLIENT);
      const records: LobbyOfficialRecord[] = [];
      for (const reportYear of [...wanted].sort((a, b) => a - b)) {
        for (let offset = 0; ; offset += pageRows) {
          const page = await getJson(
            ctx,
            NY_LOBBY_CLIENT,
            nyLobbyUrl(socrataId, {
              select: [...DETAIL_COLUMNS, 'min(unique_id) as record_id'],
              where: `reporting_year = ${String(reportYear)} AND itemized_expense_details_name IS NOT NULL`,
              group: DETAIL_COLUMNS,
              order: 'record_id',
              limit: pageRows,
              offset,
            }),
          );
          if (!Array.isArray(page)) {
            throw new LobbyDatasetError(NY_LOBBY_CLIENT, 'layout_changed');
          }
          counts.rowsRead += page.length;
          for (const raw of page as unknown[]) {
            const parsed = DetailRowSchema.safeParse(raw);
            if (!parsed.success || !FORM_ID.test(parsed.data.form_submission_id)) {
              drop('row_unreadable');
              continue;
            }
            const row = parsed.data;
            const formId = Number(row.form_submission_id);
            const newest = index.latest.get(amendKey(row));
            if (newest === undefined) {
              drop('form_unknown');
              continue;
            }
            if (newest !== formId) {
              drop('superseded');
              continue;
            }
            const client = filedName(row.contractual_client_name);
            const name = oneLine(row.itemized_expense_details_name);
            const dated = yearOf(row.itemized_expense_date);
            const year = dated !== null && wanted.has(dated) ? dated : reportYear;
            if (client === '' || name === '' || !RECORD_ID.test(row.record_id)) {
              drop('row_unreadable');
              continue;
            }
            const purpose = verbatim(row.itemized_expense_purpose, AMOUNT_TEXT_MAX);
            records.push({
              recordId: row.record_id,
              kind: 'official_benefit',
              employerId: nyEmployerId(client),
              employerNameAsFiled: client,
              officialNameAsFiled: name,
              roleText: verbatim(row.itemized_expense_details_title, ROLE_MAX),
              year,
              amountText: verbatim(row.itemized_expense_details_amount, AMOUNT_TEXT_MAX),
              benefitKind: nyBenefitKind(purpose),
              sourceUrl: nyClientReportUrl(formId),
            });
          }
          if (page.length < pageRows) break;
        }
      }
      yield* records;
    },

    async *lobbyingTargets(ctx, years): AsyncIterable<NyLobbyTargetRow> {
      const window = split(years);
      if (window.current.length === 0) return;
      const wanted = new Set(window.current);
      const latest = new Map<string, number>();
      type RawTarget = {
        readonly formId: number;
        readonly amendKey: string;
        readonly employerId: string;
        readonly employerName: string;
        readonly year: number;
        readonly focusType: string | null;
        readonly billNumber: string | null;
        readonly governmentBody: string | null;
        readonly partyName: string | null;
        readonly monitoringOnly: boolean;
      };
      const rawTargets: RawTarget[] = [];

      await scan(
        ctx,
        NY_LOBBY_BIMONTHLY,
        { select: NY_LOBBY_TARGET_COLUMNS, group: NY_LOBBY_TARGET_COLUMNS },
        targetChunk,
        Math.min(...window.current),
        (raw) => {
          const parsed = TargetRowSchema.safeParse(raw);
          const year = parsed.success ? Number(parsed.data.reporting_year) : NaN;
          if (!wanted.has(year)) return;
          if (!parsed.success || !FORM_ID.test(parsed.data.form_submission_id)) {
            drop('target_unreadable');
            return;
          }
          const row = parsed.data;
          if (municipalOnly(row.level_of_government)) {
            drop('target_municipal_only');
            return;
          }
          const client = filedName(row.contractual_client_name);
          if (client === '') {
            drop('target_no_client');
            return;
          }
          const filerHash = createHash('sha256')
            .update(fold(row.principal_lobbyist_name))
            .digest('hex')
            .slice(0, 16);
          const formId = Number(row.form_submission_id);
          const keyOf = [
            filerHash,
            fold(client),
            fold(row.beneficial_client_name),
            String(year),
            fold(row.reporting_period),
          ].join('|');
          if ((latest.get(keyOf) ?? -1) < formId) latest.set(keyOf, formId);
          rawTargets.push({
            formId,
            amendKey: keyOf,
            employerId: nyEmployerId(client),
            employerName: client,
            year,
            focusType: verbatim(row.lobbying_focus_type, 100),
            billNumber: normalizeNyBillNumber(row.focus_identifying_number),
            governmentBody: verbatim(row.government_body, 120),
            partyName: verbatim(row.party_name, 160),
            monitoringOnly: oneLine(row.monitoring_only).toLowerCase() === 'yes',
          });
        },
      );

      const emitted = new Set<string>();
      const out: NyLobbyTargetRow[] = [];
      for (const item of rawTargets) {
        if (latest.get(item.amendKey) !== item.formId) {
          drop('target_superseded');
          continue;
        }
        const sessionYear = item.year % 2 === 1 ? item.year : item.year - 1;
        if (item.billNumber !== null) {
          const billKey = `${item.employerId}|${String(item.year)}|bill|${item.billNumber}`;
          if (!emitted.has(billKey)) {
            emitted.add(billKey);
            out.push({
              employerId: item.employerId,
              employerNameAsFiled: item.employerName,
              year: item.year,
              sessionYear,
              targetKind: 'bill',
              targetName: item.billNumber,
              billNumber: item.billNumber,
              focusType: item.focusType,
              governmentBody: item.governmentBody,
              monitoringOnly: item.monitoringOnly,
              sourceUrl: nyBimonthlyReportUrl(item.formId),
            });
          }
        }
        if (item.partyName !== null) {
          if (isNyLobbyStaffTarget(item.partyName)) {
            drop('target_staff_skipped');
            continue;
          }
          const isLegTarget =
            LEGISLATOR_BODY_CUE.test(item.governmentBody ?? '') ||
            LEGISLATOR_BODY_CUE.test(item.partyName);
          if (!isLegTarget) {
            drop('target_non_legislator');
            continue;
          }
          const memberKey = `${item.employerId}|${String(item.year)}|leg|${fold(item.partyName)}`;
          if (!emitted.has(memberKey)) {
            emitted.add(memberKey);
            out.push({
              employerId: item.employerId,
              employerNameAsFiled: item.employerName,
              year: item.year,
              sessionYear,
              targetKind: 'legislator',
              targetName: item.partyName,
              billNumber: item.billNumber,
              focusType: item.focusType,
              governmentBody: item.governmentBody,
              monitoringOnly: item.monitoringOnly,
              sourceUrl: nyBimonthlyReportUrl(item.formId),
            });
          }
        }
      }
      out.sort(
        (a, b) =>
          a.year - b.year ||
          (a.employerId < b.employerId ? -1 : a.employerId > b.employerId ? 1 : 0) ||
          (a.targetKind < b.targetKind ? -1 : a.targetKind > b.targetKind ? 1 : 0) ||
          (a.targetName < b.targetName ? -1 : a.targetName > b.targetName ? 1 : 0),
      );
      yield* out;
    },

    async changed(ctx): Promise<boolean> {
      const current: Record<string, string> = {};
      for (const dataset of NY_LOBBY_DATASETS) {
        current[dataset] = (await readMetadata(ctx, dataset)).edition;
      }
      for (const dataset of NY_LOBBY_JCOPE_DATASETS) {
        if ((await registered(dataset)) !== null) {
          current[dataset] = (await readMetadata(ctx, dataset)).edition;
        }
      }
      return editionsDiffer(await storedEditions(ctx, 'NY'), current);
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
