// The Legistar Web API (https://webapi.legistar.com/v1/<client>/): each government client's
// bodies, the office records of a body, persons, events, their agenda items, each acted item's
// member votes, a matter's text at a version, and the matter statuses, matters and matter
// histories mayoral vetoes are read from. Every request goes through the pipeline's fetcher as
// `api` class (D-331, D-796); replies are capped at 1,000 rows, so the list readers page with
// `$top` and `$skip`, ordered by the entity's id. A Legistar "roll call" is attendance, so an
// item's roll calls and a person's whole voting history are never requested
// (PIPE-records-legistar).
import { assertNever } from '@citizenrun/shared';
import { z } from 'zod';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import type {
  LegistarBody,
  LegistarEvent,
  LegistarOfficeRecord,
  LegistarPerson,
  LocalItem,
  LocalMatterText,
  LocalVoteRow,
} from './legistar-model.ts';
import { nycLegistarRequest } from '../lib/fetch/nyc-legistar.ts';
import { appendAll } from '../lib/arrays.ts';

export type {
  LegistarBody,
  LegistarEvent,
  LegistarOfficeRecord,
  LegistarPerson,
  LocalItem,
  LocalMatterText,
  LocalVoteRow,
} from './legistar-model.ts';

export const SOURCE_IDS = ['legistar'] as const;

export const LEGISTAR_HOST = 'webapi.legistar.com';

/** The reply cap: a list holds at most this many rows. */
export const LEGISTAR_PAGE = 1000;

/** Persons are read one request each, at most this many a call. */
export const LEGISTAR_PERSONS_PER_CALL = 50;

/** What the API answered a request. */
export type LegistarAnswer =
  | { readonly kind: 'ok' }
  | { readonly kind: 'not_client' }
  | { readonly kind: 'token_required' }
  | { readonly kind: 'events_not_public' }
  | { readonly kind: 'error'; readonly status: number | null };

const NOT_CLIENT = 'LegistarConnectionString';
const TOKEN_REQUIRED = 'Token is required';
// The second text is the source's own spelling.
const EVENTS_NOT_PUBLIC = ['Agenda Draft Status', 'Agenda Status Not Vievable'] as const;

/** Tells the API's answers apart by status and body together. */
export function classifyLegistarAnswer(status: number, body: string): LegistarAnswer {
  if (status === 200) {
    return { kind: 'ok' };
  }
  if (status === 500 && body.includes(NOT_CLIENT)) {
    return { kind: 'not_client' };
  }
  if (status === 403 && body.includes(TOKEN_REQUIRED)) {
    return { kind: 'token_required' };
  }
  if (status === 400 && EVENTS_NOT_PUBLIC.some((text) => body.includes(text))) {
    return { kind: 'events_not_public' };
  }
  return { kind: 'error', status };
}

type Disallowed = Extract<FetchResult, { kind: 'disallowed' }>['reason'];

/**
 * Why a request gave no rows: `answer` (the API's answer was not `ok`), `paging_ignored` (the
 * server ignored `$skip`), `invalid_json` or `invalid_shape` (the body), `not_cached` (the cached
 * body is gone), `challenge` or a fetcher refusal (the host was not asked, or stopped).
 */
export type LegistarErrorReason =
  | 'answer'
  | 'paging_ignored'
  | 'invalid_json'
  | 'invalid_shape'
  | 'not_cached'
  | 'not_modified'
  | 'challenge'
  | Disallowed;

function describe(answer: LegistarAnswer): string {
  if (answer.kind !== 'error') {
    return answer.kind;
  }
  return answer.status === null ? 'error without a status' : `error ${String(answer.status)}`;
}

/** A request whose answer was not `ok`, or whose body could not be read. */
export class LegistarError extends Error {
  override readonly name = 'LegistarError';
  readonly answer: LegistarAnswer;
  readonly reason: LegistarErrorReason;

  constructor(answer: LegistarAnswer, reason: LegistarErrorReason = 'answer') {
    super(`the Legistar API answered ${describe(answer)} (${reason})`);
    this.answer = answer;
    this.reason = reason;
  }
}

/** A client name, path or query value the readers refuse before any request. */
export class LegistarRequestError extends Error {
  override readonly name = 'LegistarRequestError';
}

const CLIENT = /^[a-z0-9][a-z0-9-]{0,62}$/;
const PATH = /^[A-Za-z]+(?:\/(?:[A-Za-z]+|[0-9]{1,15}))*$/;
const DIGITS = /^[0-9]{1,15}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BYTE_ORDER_MARK = 0xfeff;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/;

/**
 * `https://webapi.legistar.com/v1/<client>/<path>?<query>`: the client name lower-cased (client
 * names are case-insensitive), each value encoded with `encodeURIComponent`, `$` keys written as
 * they are.
 */
export function legistarUrl(
  client: string,
  path: string,
  query: Readonly<Record<string, string>>,
): string {
  const name = client.toLowerCase();
  if (!CLIENT.test(name)) {
    throw new LegistarRequestError('a Legistar client name is lower-case letters, digits and -');
  }
  if (!PATH.test(path)) {
    throw new LegistarRequestError('a Legistar path is endpoint names and numeric ids');
  }
  const pairs = Object.entries(query).map(([key, value]) => {
    const name = key.startsWith('$')
      ? `$${encodeURIComponent(key.slice(1))}`
      : encodeURIComponent(key);
    return `${name}=${encodeURIComponent(value)}`;
  });
  const search = pairs.length === 0 ? '' : `?${pairs.join('&')}`;
  return `https://${LEGISTAR_HOST}/v1/${name}/${path}${search}`;
}

function numericId(value: string, what: string): string {
  if (!DIGITS.test(value)) {
    throw new LegistarRequestError(`a Legistar ${what} id is digits`);
  }
  return value;
}

function calendarDate(value: string, what: string): string {
  if (!DATE.test(value)) {
    throw new LegistarRequestError(`${what} is a YYYY-MM-DD date`);
  }
  return value;
}

function instant(value: string): string {
  if (!INSTANT.test(value)) {
    throw new LegistarRequestError('modifiedSince is an ISO 8601 UTC instant');
  }
  return value;
}

type Got =
  | { readonly answer: { readonly kind: 'ok' }; readonly json: unknown }
  | {
      readonly answer: Exclude<LegistarAnswer, { kind: 'ok' }>;
      readonly reason: LegistarErrorReason;
    };

/**
 * One GET through the fetcher. An answer from the API comes back classified, with the parsed
 * body when it is `ok`; a request the fetcher did not send, or a host it stopped, throws.
 */
async function get(ctx: RunContext, url: string): Promise<Got> {
  const result = await ctx.fetcher.fetch({
    url,
    class: 'api',
    ...nycLegistarRequest(url),
  });
  switch (result.kind) {
    case 'ok':
      break;
    case 'error':
      // An api answer outside 2xx carries its body head (D-984), classified with its status; a
      // transport failure after its retries has neither.
      return {
        answer:
          result.reason === 'http_status' && result.status !== null
            ? nonOk(classifyLegistarAnswer(result.status, result.bodyHead ?? ''), result.status)
            : { kind: 'error', status: result.status },
        reason: 'answer',
      };
    case 'not_modified':
      throw new LegistarError({ kind: 'error', status: 304 }, 'not_modified');
    case 'challenge':
      throw new LegistarError({ kind: 'error', status: result.status }, 'challenge');
    case 'disallowed':
      throw new LegistarError({ kind: 'error', status: null }, result.reason);
    default:
      return assertNever(result);
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new LegistarError({ kind: 'error', status: result.status }, 'not_cached');
  }
  const decoded = Buffer.from(bytes).toString('utf8');
  const text = decoded.charCodeAt(0) === BYTE_ORDER_MARK ? decoded.slice(1) : decoded;
  const answer = classifyLegistarAnswer(result.status, text);
  if (answer.kind !== 'ok') {
    return { answer, reason: 'answer' };
  }
  try {
    const json: unknown = JSON.parse(text);
    return { answer, json };
  } catch {
    return { answer: { kind: 'error', status: result.status }, reason: 'invalid_json' };
  }
}

function nonOk(answer: LegistarAnswer, status: number): Exclude<LegistarAnswer, { kind: 'ok' }> {
  return answer.kind === 'ok' ? { kind: 'error', status } : answer;
}

/** The parsed body of an `ok` answer; any other answer throws `LegistarError`. */
async function getJson(ctx: RunContext, url: string): Promise<unknown> {
  const got = await get(ctx, url);
  if ('json' in got) {
    return got.json;
  }
  throw new LegistarError(got.answer, got.reason);
}

/**
 * Whether `client` is a Legistar client: `GET /v1/<client>/Bodies?$top=1`, classified. A request
 * the fetcher refused or a host it stopped throws `LegistarError`, since nothing was answered.
 */
export async function legistarProbe(ctx: RunContext, client: string): Promise<LegistarAnswer> {
  return (await get(ctx, legistarUrl(client, 'Bodies', { $top: '1' }))).answer;
}

function rowId(row: unknown, key: string): string | null {
  if (typeof row !== 'object' || row === null) {
    return null;
  }
  const value: unknown = (row as Record<string, unknown>)[key]; // a JSON object read by key
  return typeof value === 'number' || typeof value === 'string' ? String(value) : null;
}

/**
 * Every row of a list endpoint, in pages of 1,000: `$skip` 0, 1,000, 2,000 ... while a page holds
 * exactly 1,000 rows. `query` must carry `$orderby`, the entity's id key, so pages are stable; a
 * page whose first id repeats the previous page's (a server ignoring `$skip`) throws
 * `paging_ignored` instead of looping. Exported for the module's tests.
 */
export async function legistarPaged<T>(
  ctx: RunContext,
  client: string,
  path: string,
  query: Readonly<Record<string, string>>,
  parse: (json: unknown) => T[],
): Promise<T[]> {
  const idKey = query['$orderby'];
  if (idKey === undefined) {
    throw new LegistarRequestError('a paged Legistar request is ordered by its id');
  }
  const rows: T[] = [];
  let previousFirst: string | null = null;
  for (let skip = 0; ; skip += LEGISTAR_PAGE) {
    const json = await getJson(
      ctx,
      legistarUrl(client, path, { ...query, $top: String(LEGISTAR_PAGE), $skip: String(skip) }),
    );
    if (!Array.isArray(json)) {
      throw new LegistarError({ kind: 'error', status: 200 }, 'invalid_shape');
    }
    const first = json.length === 0 ? null : rowId(json[0], idKey);
    if (skip > 0 && first !== null && first === previousFirst) {
      throw new LegistarError({ kind: 'error', status: 200 }, 'paging_ignored');
    }
    previousFirst = first;
    appendAll(rows, parse(json));
    if (json.length !== LEGISTAR_PAGE) {
      return rows;
    }
  }
}

// --- parsers: each reads the named keys only; every other key of a reply is dropped ---

const IdSchema = z
  .union([z.number().int().nonnegative(), z.string().regex(DIGITS)])
  .transform((value) => String(value));
const TextSchema = z.string().nullish();

function trimmed(value: string | null | undefined): string | null {
  const text = value?.trim() ?? '';
  return text === '' ? null : text;
}

/** A value kept as the client writes it; null when absent or blank. */
function asWritten(value: string | null | undefined): string | null {
  return value === null || value === undefined || value.trim() === '' ? null : value;
}

/** The date part of a Legistar date (local midnight with no zone): cut, never converted. */
function datePart(value: string | null | undefined): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(value?.trim() ?? '');
  return match?.[1] ?? null;
}

/** A Legistar `...LastModifiedUtc` instant, with `Z` appended when the reply gives no zone. */
function utcInstant(value: string | null | undefined): string | null {
  const text = value?.trim() ?? '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/.test(text)) {
    return null;
  }
  return /(?:Z|[+-]\d{2}:\d{2})$/.test(text) ? text : `${text}Z`;
}

function httpsUrl(value: string | null | undefined): string | null {
  const text = value?.trim() ?? '';
  return text.startsWith('https://') ? text : null;
}

function parseList<S extends z.ZodType, T>(
  json: unknown,
  schema: S,
  map: (row: z.output<S>) => T | null,
): T[] {
  if (!Array.isArray(json)) {
    throw new LegistarError({ kind: 'error', status: 200 }, 'invalid_shape');
  }
  const rows: T[] = [];
  for (const raw of json) {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      continue;
    }
    const row = map(parsed.data);
    if (row !== null) {
      rows.push(row);
    }
  }
  return rows;
}

const BodyRowSchema = z.object({
  BodyId: IdSchema,
  BodyName: z.string(),
  BodyTypeName: TextSchema,
  BodyActiveFlag: z.number().nullish(),
});

/** `Bodies`: id, name, type name and the active flag. */
export function parseLegistarBodies(json: unknown): LegistarBody[] {
  return parseList(json, BodyRowSchema, (row) => {
    const name = trimmed(row.BodyName);
    return name === null
      ? null
      : {
          id: row.BodyId,
          name,
          typeName: trimmed(row.BodyTypeName),
          active: row.BodyActiveFlag === 1,
        };
  });
}

const OfficeRecordRowSchema = z.object({
  OfficeRecordId: IdSchema,
  OfficeRecordPersonId: IdSchema,
  OfficeRecordFullName: z.string(),
  OfficeRecordBodyId: IdSchema,
  OfficeRecordTitle: TextSchema,
  OfficeRecordMemberType: TextSchema,
  OfficeRecordStartDate: TextSchema,
  OfficeRecordEndDate: TextSchema,
  OfficeRecordLastModifiedUtc: TextSchema,
});

/**
 * `Bodies/<id>/OfficeRecords`: the record, its person and body, title, member type, start and
 * end dates (the date part) and last change. The reply's contact fields are never read.
 */
export function parseLegistarOfficeRecords(json: unknown): LegistarOfficeRecord[] {
  return parseList(json, OfficeRecordRowSchema, (row) => {
    const personName = trimmed(row.OfficeRecordFullName);
    return personName === null
      ? null
      : {
          recordId: row.OfficeRecordId,
          personId: row.OfficeRecordPersonId,
          personName,
          bodyId: row.OfficeRecordBodyId,
          title: trimmed(row.OfficeRecordTitle),
          memberType: trimmed(row.OfficeRecordMemberType),
          start: datePart(row.OfficeRecordStartDate),
          end: datePart(row.OfficeRecordEndDate),
          lastModified: utcInstant(row.OfficeRecordLastModifiedUtc),
        };
  });
}

const PersonRowSchema = z.object({
  PersonId: IdSchema,
  PersonFirstName: TextSchema,
  PersonLastName: TextSchema,
  PersonFullName: z.string(),
  PersonActiveFlag: z.number().nullish(),
});

/**
 * `Persons/<id>` (one object) or a list of persons: id, first, last and full name and the active
 * flag only. The reply's contact fields are never read.
 */
export function parseLegistarPersons(json: unknown): LegistarPerson[] {
  if (json === null) {
    return [];
  }
  const list = Array.isArray(json) ? json : typeof json === 'object' ? [json] : json;
  return parseList(list, PersonRowSchema, (row) => {
    const fullName = trimmed(row.PersonFullName);
    return fullName === null
      ? null
      : {
          id: row.PersonId,
          firstName: trimmed(row.PersonFirstName),
          lastName: trimmed(row.PersonLastName),
          fullName,
          active: row.PersonActiveFlag === 1,
        };
  });
}

const EventRowSchema = z.object({
  EventId: IdSchema,
  EventBodyId: IdSchema,
  EventBodyName: TextSchema,
  EventDate: z.string(),
  EventTime: TextSchema,
  EventComment: TextSchema,
  EventLastModifiedUtc: TextSchema,
  EventInSiteURL: TextSchema,
});

/**
 * `Events`: id, body, the meeting date (the date part, never converted), time and comment as
 * written, last change, and the public page when it is https.
 */
export function parseLegistarEvents(json: unknown): LegistarEvent[] {
  return parseList(json, EventRowSchema, (row) => {
    const date = datePart(row.EventDate);
    return date === null
      ? null
      : {
          id: row.EventId,
          bodyId: row.EventBodyId,
          bodyName: trimmed(row.EventBodyName),
          date,
          time: asWritten(row.EventTime),
          comment: asWritten(row.EventComment),
          lastModified: utcInstant(row.EventLastModifiedUtc),
          url: httpsUrl(row.EventInSiteURL),
        };
  });
}

// --- readers ---

/** Whether a row last changed at or after `since`; a row with no last change is kept. */
function changedSince(lastModified: string | null, since: string | null): boolean {
  if (since === null || lastModified === null) {
    return true;
  }
  return Date.parse(lastModified) >= Date.parse(since);
}

/** Every body of `client`. */
export async function legistarBodies(ctx: RunContext, client: string): Promise<LegistarBody[]> {
  return legistarPaged(ctx, client, 'Bodies', { $orderby: 'BodyId' }, parseLegistarBodies);
}

/**
 * The office records of body `bodyId`; with `modifiedSince`, only those changed at or after that
 * instant. The server's filter is checked again on every row.
 */
export async function legistarOfficeRecords(
  ctx: RunContext,
  client: string,
  bodyId: string,
  q?: { readonly modifiedSince: string | null },
): Promise<LegistarOfficeRecord[]> {
  const body = numericId(bodyId, 'body');
  const since =
    q?.modifiedSince === undefined || q.modifiedSince === null ? null : instant(q.modifiedSince);
  const query: Record<string, string> = {};
  if (since !== null) {
    query['$filter'] = `OfficeRecordLastModifiedUtc ge datetime'${since}'`;
  }
  query['$orderby'] = 'OfficeRecordId';
  const rows = await legistarPaged(
    ctx,
    client,
    `Bodies/${body}/OfficeRecords`,
    query,
    parseLegistarOfficeRecords,
  );
  return rows.filter((row) => row.bodyId === body && changedSince(row.lastModified, since));
}

/** The persons `ids` (at most 50, `Persons/<id>` one request each), in the order given. */
export async function legistarPersons(
  ctx: RunContext,
  client: string,
  q: { readonly ids: readonly string[] },
): Promise<LegistarPerson[]> {
  const ids = [...new Set(q.ids)].map((id) => numericId(id, 'person'));
  if (ids.length > LEGISTAR_PERSONS_PER_CALL) {
    throw new LegistarRequestError(
      `at most ${String(LEGISTAR_PERSONS_PER_CALL)} persons are read in one call`,
    );
  }
  const persons: LegistarPerson[] = [];
  for (const id of ids) {
    const json = await getJson(ctx, legistarUrl(client, `Persons/${id}`, {}));
    appendAll(
      persons,
      parseLegistarPersons(json).filter((person) => person.id === id),
    );
  }
  return persons;
}

/**
 * The events dated on or after `from` (and before `before` when set), of body `bodyId` when set,
 * changed at or after `modifiedSince` when set. The server's filter is checked again on every row.
 */
export async function legistarEvents(
  ctx: RunContext,
  client: string,
  q: { bodyId: string | null; from: string; before: string | null; modifiedSince?: string | null },
): Promise<LegistarEvent[]> {
  const from = calendarDate(q.from, 'from');
  const before = q.before === null ? null : calendarDate(q.before, 'before');
  const body = q.bodyId === null ? null : numericId(q.bodyId, 'body');
  const since =
    q.modifiedSince === undefined || q.modifiedSince === null ? null : instant(q.modifiedSince);
  const filter = [`EventDate ge datetime'${from}'`];
  if (before !== null) {
    filter.push(`EventDate lt datetime'${before}'`);
  }
  if (body !== null) {
    filter.push(`EventBodyId eq ${body}`);
  }
  if (since !== null) {
    filter.push(`EventLastModifiedUtc ge datetime'${since}'`);
  }
  const rows = await legistarPaged(
    ctx,
    client,
    'Events',
    { $filter: filter.join(' and '), $orderby: 'EventId' },
    parseLegistarEvents,
  );
  return rows.filter(
    (row) =>
      row.date >= from &&
      (before === null || row.date < before) &&
      (body === null || row.bodyId === body) &&
      changedSince(row.lastModified, since),
  );
}

// --- matters: statuses, matters in a status and their histories (PIPE-records-executive) ---

/** One matter status of a client, named as the client names it. */
export type LegistarMatterStatus = {
  readonly id: string;
  readonly name: string;
  /** The active flag; null when the reply has none. */
  readonly active: boolean | null;
};

/** One matter (a bill, resolution or other item) as the readers keep it. No sponsor is read. */
export type LegistarMatter = {
  readonly id: string;
  /** The matter's GUID when the reply gives one in GUID form; its public page needs it. */
  readonly guid: string | null;
  /** The file number as written. */
  readonly file: string | null;
  readonly name: string | null;
  readonly title: string | null;
  readonly typeName: string | null;
  readonly statusId: string | null;
  readonly statusName: string | null;
  readonly lastModified: string | null;
};

/** One row of a matter's history: an action taken on it, as the client records it. */
export type LegistarMatterHistory = {
  /** The action's name as written; a row without one is dropped. */
  readonly actionName: string;
  /** The date part of the action date, never converted; a row without one is dropped. */
  readonly actionDate: string;
  readonly actionBodyName: string | null;
  readonly actionText: string | null;
};

const GUID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

const MatterStatusRowSchema = z.object({
  MatterStatusId: IdSchema,
  MatterStatusName: z.string(),
  MatterStatusActiveFlag: z.number().nullish(),
});

/** `matterstatuses`: id, the name as written and the active flag. */
export function parseLegistarMatterStatuses(json: unknown): LegistarMatterStatus[] {
  return parseList(json, MatterStatusRowSchema, (row) => {
    const name = asWritten(row.MatterStatusName);
    const flag = row.MatterStatusActiveFlag;
    return name === null
      ? null
      : {
          id: row.MatterStatusId,
          name,
          active: flag === null || flag === undefined ? null : flag === 1,
        };
  });
}

const MatterRowSchema = z.object({
  MatterId: IdSchema,
  MatterGuid: TextSchema,
  MatterFile: TextSchema,
  MatterName: TextSchema,
  MatterTitle: TextSchema,
  MatterTypeName: TextSchema,
  MatterStatusId: IdSchema.nullish(),
  MatterStatusName: TextSchema,
  MatterLastModifiedUtc: TextSchema,
});

/**
 * `matters`: id, GUID (when in GUID form), file number, name and title as written, type, status
 * and last change. Sponsors, texts and attachments are never read.
 */
export function parseLegistarMatters(json: unknown): LegistarMatter[] {
  return parseList(json, MatterRowSchema, (row) => {
    const guid = trimmed(row.MatterGuid);
    return {
      id: row.MatterId,
      guid: guid !== null && GUID.test(guid) ? guid : null,
      file: asWritten(row.MatterFile),
      name: asWritten(row.MatterName),
      title: asWritten(row.MatterTitle),
      typeName: trimmed(row.MatterTypeName),
      statusId: row.MatterStatusId ?? null,
      statusName: asWritten(row.MatterStatusName),
      lastModified: utcInstant(row.MatterLastModifiedUtc),
    };
  });
}

const MatterHistoryRowSchema = z.object({
  MatterHistoryActionName: TextSchema,
  MatterHistoryActionDate: TextSchema,
  MatterHistoryActionBodyName: TextSchema,
  MatterHistoryActionText: TextSchema,
});

/**
 * `matters/<id>/histories`: the action's name, date (the date part), body name and text, as
 * written. Every other key of a row (the mover, the seconder, the tally) is dropped.
 */
export function parseLegistarMatterHistories(json: unknown): LegistarMatterHistory[] {
  return parseList(json, MatterHistoryRowSchema, (row) => {
    const actionName = asWritten(row.MatterHistoryActionName);
    const actionDate = datePart(row.MatterHistoryActionDate);
    return actionName === null || actionDate === null
      ? null
      : {
          actionName,
          actionDate,
          actionBodyName: asWritten(row.MatterHistoryActionBodyName),
          actionText: asWritten(row.MatterHistoryActionText),
        };
  });
}

/** A last-modified bound: a `YYYY-MM-DD` date or an ISO 8601 UTC instant. */
function sinceValue(value: string): string {
  return DATE.test(value) ? value : instant(value);
}

/** Every matter status of `client`: `GET /v1/<client>/matterstatuses`, one request. */
export async function listMatterStatuses(
  ctx: RunContext,
  client: string,
): Promise<LegistarMatterStatus[]> {
  return parseLegistarMatterStatuses(await getJson(ctx, legistarUrl(client, 'matterstatuses', {})));
}

/**
 * The `$filter` of one status: `MatterStatusId eq <id>`, and `MatterLastModifiedUtc ge
 * datetime'<since>'` when `since` is set.
 */
export function matterStatusFilter(statusId: string, since: string | null): string {
  const parts = [`MatterStatusId eq ${numericId(statusId, 'matter status')}`];
  if (since !== null) {
    parts.push(`MatterLastModifiedUtc ge datetime'${sinceValue(since)}'`);
  }
  return parts.join(' and ');
}

/**
 * The matters whose status is one of `statusIds` and, with `since` (a date or a UTC instant),
 * that last changed at or after it: one paged request per status, ordered by `MatterId`. The
 * server's filter is checked again on every row; each matter is kept once, in id order.
 */
export async function listMattersByStatus(
  ctx: RunContext,
  client: string,
  statusIds: readonly string[],
  since: string | null,
): Promise<LegistarMatter[]> {
  const ids = [...new Set(statusIds)].map((id) => numericId(id, 'matter status'));
  const bound = since === null ? null : sinceValue(since);
  const byId = new Map<string, LegistarMatter>();
  for (const id of ids) {
    const rows = await legistarPaged(
      ctx,
      client,
      'matters',
      { $filter: matterStatusFilter(id, bound), $orderby: 'MatterId' },
      parseLegistarMatters,
    );
    for (const row of rows) {
      if (row.statusId === id && changedSince(row.lastModified, bound) && !byId.has(row.id)) {
        byId.set(row.id, row);
      }
    }
  }
  return [...byId.values()].sort((a, b) => Number(a.id) - Number(b.id));
}

/** The history of matter `matterId`: `GET /v1/<client>/matters/<id>/histories`, one request. */
export async function listMatterHistories(
  ctx: RunContext,
  client: string,
  matterId: string,
): Promise<LegistarMatterHistory[]> {
  const id = numericId(matterId, 'matter');
  return parseLegistarMatterHistories(
    await getJson(ctx, legistarUrl(client, `matters/${id}/histories`, {})),
  );
}

/**
 * A matter's public page, `https://<client>.legistar.com/LegislationDetail.aspx?ID=<id>&GUID=<guid>`,
 * when the API gave its GUID; else the matter's API URL.
 */
export function legistarMatterUrl(
  client: string,
  matter: Pick<LegistarMatter, 'id' | 'guid'>,
): string {
  const id = numericId(matter.id, 'matter');
  const matterApiUrl = legistarUrl(client, `matters/${id}`, {});
  if (matter.guid === null || !GUID.test(matter.guid)) {
    return matterApiUrl;
  }
  return `https://${client.toLowerCase()}.legistar.com/LegislationDetail.aspx?ID=${id}&GUID=${matter.guid}`;
}

// --- agenda items, votes and matter texts ---

const FlagSchema = z.union([z.number(), z.string()]).nullish();

/** `EventItemPassedFlag`: 1 passed, 0 failed, anything else unknown. */
function passedFlag(value: number | string | null | undefined): boolean | null {
  const text = value === null || value === undefined ? '' : String(value).trim();
  if (text === '1') {
    return true;
  }
  return text === '0' ? false : null;
}

const EventItemRowSchema = z.object({
  EventItemId: IdSchema,
  EventItemEventId: IdSchema.nullish(),
  EventItemAgendaNumber: TextSchema,
  EventItemVersion: TextSchema,
  EventItemActionName: TextSchema,
  EventItemPassedFlag: FlagSchema,
  EventItemPassedFlagName: TextSchema,
  EventItemTitle: TextSchema,
  EventItemLastModifiedUtc: TextSchema,
  EventItemMatterId: IdSchema.nullish(),
  EventItemMatterFile: TextSchema,
  EventItemMatterName: TextSchema,
});

/**
 * `Events/<id>/EventItems`: one item per row of `event`, with the action name trimmed, the pass
 * flag, the matter's id, file, title and the version the item acted on, as written. A row of
 * another event is not kept. Nothing marks an item final: that is the client's action table's.
 */
export function parseLegistarEventItems(json: unknown, event: LegistarEvent): LocalItem[] {
  return parseList(json, EventItemRowSchema, (row) => {
    const eventId = row.EventItemEventId ?? null;
    if (eventId !== null && eventId !== event.id) {
      return null;
    }
    return {
      itemId: row.EventItemId,
      eventId: event.id,
      eventDate: event.date,
      bodyId: event.bodyId,
      actionName: trimmed(row.EventItemActionName),
      passed: passedFlag(row.EventItemPassedFlag),
      resultText: asWritten(row.EventItemPassedFlagName),
      matterId: row.EventItemMatterId ?? null,
      matterFile: asWritten(row.EventItemMatterFile),
      matterTitle: asWritten(row.EventItemTitle) ?? asWritten(row.EventItemMatterName),
      matterVersion: asWritten(row.EventItemVersion),
      agendaNumber: asWritten(row.EventItemAgendaNumber),
      eventUrl: event.url,
      lastModified: utcInstant(row.EventItemLastModifiedUtc),
    };
  });
}

const VoteRowSchema = z.object({
  VoteEventItemId: IdSchema.nullish(),
  VotePersonId: IdSchema.nullish(),
  VotePersonName: z.string(),
  VoteValueName: TextSchema,
});

/**
 * `EventItems/<id>/Votes`: the member, the person id and the value as written (trimmed; an empty
 * string when the client left it blank, never a guessed value). With `itemId`, a row of another
 * item is not kept and a row without its item takes `itemId`; without it, such a row is dropped.
 */
export function parseLegistarVotes(json: unknown, itemId?: string): LocalVoteRow[] {
  return parseList(json, VoteRowSchema, (row) => {
    const personName = trimmed(row.VotePersonName);
    const rowItem = row.VoteEventItemId ?? null;
    const item = rowItem ?? itemId ?? null;
    if (personName === null || item === null || (itemId !== undefined && item !== itemId)) {
      return null;
    }
    return {
      itemId: item,
      personId: row.VotePersonId ?? null,
      personName,
      value: row.VoteValueName?.trim() ?? '',
    };
  });
}

const VersionRowSchema = z.object({
  Key: IdSchema,
  Value: z.union([z.string(), z.number()]).transform((value) => String(value).trim()),
});

/** `Matters/<id>/Versions`: each text id with its version name, in the order the client lists. */
export function parseLegistarMatterVersions(
  json: unknown,
): { readonly textId: string; readonly version: string }[] {
  return parseList(json, VersionRowSchema, (row) => ({ textId: row.Key, version: row.Value }));
}

/**
 * `Matters/<id>/Texts/<text id>`: `MatterTextPlain` with line ends as LF, in NFC, trimmed; null
 * when it is empty. An RTF-only text is null: no RTF is parsed.
 */
export function parseLegistarMatterText(json: unknown): string | null {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new LegistarError({ kind: 'error', status: 200 }, 'invalid_shape');
  }
  const plain: unknown = (json as Record<string, unknown>)['MatterTextPlain']; // a JSON object read by key
  if (typeof plain !== 'string') {
    return null;
  }
  const text = plain.replace(/\r\n?/g, '\n').normalize('NFC').trim();
  return text === '' ? null : text;
}

/**
 * The agenda items of `event`, without notes and attachments (`AgendaNote=0&MinutesNote=0&
 * Attachments=0`: public-comment speakers can sit in the notes), paged by `EventItemId`.
 */
export async function legistarEventItems(
  ctx: RunContext,
  client: string,
  event: LegistarEvent,
): Promise<LocalItem[]> {
  const id = numericId(event.id, 'event');
  return legistarPaged(
    ctx,
    client,
    `Events/${id}/EventItems`,
    { AgendaNote: '0', MinutesNote: '0', Attachments: '0', $orderby: 'EventItemId' },
    (json) => parseLegistarEventItems(json, event),
  );
}

/** The member votes of item `itemId`, paged by `VoteId`. An item with none was a voice vote. */
export async function legistarItemVotes(
  ctx: RunContext,
  client: string,
  itemId: string,
): Promise<LocalVoteRow[]> {
  const id = numericId(itemId, 'event item');
  return legistarPaged(ctx, client, `EventItems/${id}/Votes`, { $orderby: 'VoteId' }, (json) =>
    parseLegistarVotes(json, id),
  );
}

/**
 * The text of matter `matterId` at `version`: the text id whose version name is `version` (the
 * last one the client lists when `version` is null or not listed), then that text. `sourceUrl` is
 * the text's request; a matter with no version gives a null text at the versions request.
 */
export async function legistarMatterText(
  ctx: RunContext,
  client: string,
  matterId: string,
  version: string | null,
): Promise<LocalMatterText> {
  const id = numericId(matterId, 'matter');
  const versionsUrl = legistarUrl(client, `Matters/${id}/Versions`, {});
  const pairs = parseLegistarMatterVersions(await getJson(ctx, versionsUrl));
  const wanted = version?.trim() ?? null;
  const chosen =
    (wanted === null ? undefined : pairs.find((pair) => pair.version === wanted)) ?? pairs.at(-1);
  if (chosen === undefined) {
    return { matterId: id, version, text: null, sourceUrl: versionsUrl };
  }
  const url = legistarUrl(client, `Matters/${id}/Texts/${chosen.textId}`, {});
  const text = parseLegistarMatterText(await getJson(ctx, url));
  return { matterId: id, version: chosen.version, text, sourceUrl: url };
}

// --- one JSON request to another local vote source (CivicClerk, Socrata) ---

/** A local source request that gave no JSON: an error status, a refusal or an unreadable body. */
export class LocalSourceError extends Error {
  override readonly name = 'LocalSourceError';
  readonly host: string;
  readonly status: number | null;
  readonly reason: string;

  constructor(host: string, status: number | null, reason: string) {
    super(
      `the local source ${host} gave no rows (${reason}${status === null ? '' : ` ${String(status)}`})`,
    );
    this.host = host;
    this.status = status;
    this.reason = reason;
  }
}

/**
 * One GET of `url` through the fetcher as `api` class, parsed as JSON (a leading byte-order mark
 * dropped). Anything but a 2xx JSON body throws `LocalSourceError`; nothing is retried beyond the
 * fetcher's own back-off.
 */
export async function fetchLocalJson(ctx: RunContext, url: string): Promise<unknown> {
  const host = new URL(url).host;
  const result = await ctx.fetcher.fetch({
    url,
    class: 'api',
    headers: { Accept: 'application/json' },
  });
  switch (result.kind) {
    case 'ok':
      break;
    case 'error':
      throw new LocalSourceError(host, result.status, result.reason);
    case 'not_modified':
      throw new LocalSourceError(host, 304, 'not_modified');
    case 'challenge':
      throw new LocalSourceError(host, result.status, 'challenge');
    case 'disallowed':
      throw new LocalSourceError(host, null, result.reason);
    default:
      return assertNever(result);
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new LocalSourceError(host, result.status, 'not_cached');
  }
  const decoded = Buffer.from(bytes).toString('utf8');
  const text = decoded.charCodeAt(0) === BYTE_ORDER_MARK ? decoded.slice(1) : decoded;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new LocalSourceError(host, result.status, 'invalid_json');
  }
}

/**
 * `https://<host>/<path>?<query>` with each value encoded by `encodeURIComponent` and `$` keys
 * written as they are (OData and SoQL parameters).
 */
export function apiUrl(base: string, query: Readonly<Record<string, string>>): string {
  const pairs = Object.entries(query).map(([key, value]) => {
    const name = key.startsWith('$')
      ? `$${encodeURIComponent(key.slice(1))}`
      : encodeURIComponent(key);
    return `${name}=${encodeURIComponent(value)}`;
  });
  return pairs.length === 0 ? base : `${base}?${pairs.join('&')}`;
}
