// A council or board vote set listed in data/records/socrata-vote-sets.yaml (DATA-records-socrata-
// vote-sets), read into the local model as the body `legistar:socrata-<slug>`. The set's own
// column map names its columns; rows are read by SoQL through the pipeline's fetcher as `api`
// class with no app token (D-331), 1,000 a page, and each item is kept only when every member's
// value is one of the fixed local vote values: an unlisted value drops the item, counted.
import { createHash } from 'node:crypto';
import { IsoDateSchema, RefIdSchema, SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { LocalSourceItemRowSchema, LocalSourceVoteRowSchema } from '../records/rows.ts';
import type { LocalSourceItemRow, LocalSourceVoteRow } from '../records/rows.ts';
import { digitsId, localOption } from './legistar-model.ts';
import type { LocalItem, LocalVoteRow, MemberOption } from './legistar-model.ts';
import { LocalSourceError, apiUrl, fetchLocalJson } from './legistar.ts';
import { SOCRATA_MAX_PAGES, SOCRATA_PAGE, SocrataRequestError, passKey } from './socrata-votes.ts';

const COLUMN = /^[a-z_][a-z0-9_]{0,62}$/;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const DATASET_ID = /^[a-z0-9]{4}-[a-z0-9]{4}$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A jurisdiction key in the forms of B-jurisdictions' `source_key`. */
const JURISDICTION =
  /^(census:\d{6}|coop:\d{1,10}|party:[A-Z]{2}:\d{5}:[a-z][a-z0-9_]{0,39}|state:[A-Z]{2})$/;

const ColumnSchema = z
  .string()
  .regex(COLUMN, 'a Socrata column is lower-case letters, digits and _');

/** The set's column for each role; a role the set does not hold is null. */
export const SocrataVoteSetColumnsSchema = z.strictObject({
  item_id: ColumnSchema.nullable(),
  event_date: ColumnSchema,
  title: ColumnSchema.nullable(),
  motion: ColumnSchema.nullable(),
  member_name: ColumnSchema,
  member_id: ColumnSchema.nullable(),
  vote_value: ColumnSchema,
  result: ColumnSchema.nullable(),
  matter_url: ColumnSchema.nullable(),
});

/** One entry of data/records/socrata-vote-sets.yaml (DATA-records-socrata-vote-sets). */
export const SocrataVoteSetEntrySchema = z
  .strictObject({
    /** The body is `legistar:socrata-<slug>`. */
    slug: z.string().max(50).regex(SLUG, 'not a slug'),
    host: z.string().max(253).regex(HOST, 'not a host name'),
    dataset_id: z.string().regex(DATASET_ID, 'not a Socrata dataset id'),
    jurisdiction: z.string().max(600).regex(JURISDICTION, 'not a jurisdiction key'),
    office_type_ids: z.array(RefIdSchema).min(1).max(10),
    licence: z.string().min(1).max(200),
    terms_url: SafeUrlSchema,
    terms_read_on: IsoDateSchema,
    columns: SocrataVoteSetColumnsSchema,
    from: IsoDateSchema,
  })
  .superRefine((entry, ctx) => {
    if (entry.slug.startsWith('socrata-')) {
      ctx.addIssue({
        code: 'custom',
        path: ['slug'],
        message: 'the slug does not repeat socrata-',
      });
    }
    if (entry.columns.item_id === null && entry.columns.title === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['columns', 'title'],
        message: 'a set with no item id keys its items by date and title',
      });
    }
    const seen = new Set<string>();
    for (const [role, name] of Object.entries(entry.columns)) {
      if (name === null) continue;
      if (seen.has(name)) {
        ctx.addIssue({ code: 'custom', path: ['columns', role], message: 'one column a role' });
      }
      seen.add(name);
    }
    const ids = new Set<string>();
    entry.office_type_ids.forEach((id, i) => {
      if (ids.has(id)) {
        ctx.addIssue({ code: 'custom', path: ['office_type_ids', i], message: 'distinct ids' });
      }
      ids.add(id);
    });
  });
export type SocrataVoteSetEntry = z.infer<typeof SocrataVoteSetEntrySchema>;

/** The local client slug of a listed set: `socrata-<slug>`. */
export function voteSetClient(entry: Pick<SocrataVoteSetEntry, 'slug'>): string {
  return `socrata-${entry.slug}`;
}

/** The body key of a listed set: `legistar:socrata-<slug>`. */
export function voteSetBodyKey(entry: Pick<SocrataVoteSetEntry, 'slug'>): string {
  return `legistar:${voteSetClient(entry)}`;
}

/** The set's SoQL endpoint, `https://<host>/resource/<dataset id>.json`. */
export function voteSetResourceUrl(
  entry: Pick<SocrataVoteSetEntry, 'host' | 'dataset_id'>,
): string {
  if (!HOST.test(entry.host) || !DATASET_ID.test(entry.dataset_id)) {
    throw new SocrataRequestError('a Socrata resource is https://<host>/resource/<id>.json');
  }
  return `https://${entry.host}/resource/${entry.dataset_id}.json`;
}

/** What one read kept and dropped. */
export type VoteSetReadCounts = {
  /** Rows the pages held. */
  rows: number;
  /** Rows before the window, or without a date, a member or the item's key. */
  rowsSkipped: number;
  /** Items yielded, and their vote rows. */
  items: number;
  votes: number;
  /** Items dropped because a member's value is not a listed local vote value. */
  itemsUnlistedValue: number;
  /** Items dropped because one member holds two different options on them. */
  itemsConflicting: number;
};

export function emptyVoteSetCounts(): VoteSetReadCounts {
  return {
    rows: 0,
    rowsSkipped: 0,
    items: 0,
    votes: 0,
    itemsUnlistedValue: 0,
    itemsConflicting: 0,
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The result values that say the item's question carried or did not, as `passKey` writes them.
 * Only the result column is read for the pass flag; any other value gives a null flag.
 */
export const VOTE_SET_RESULTS: Readonly<{ passed: readonly string[]; failed: readonly string[] }> =
  Object.freeze({
    passed: Object.freeze(['pass', 'passed', 'carried', 'adopted', 'approved']),
    failed: Object.freeze(['fail', 'failed', 'defeated', 'lost', 'not passed']),
  });

/** The pass flag of a result value: true, false, or null when the value does not say. */
export function voteSetPassed(result: string | null): boolean | null {
  if (result === null) return null;
  const key = passKey(result);
  if (VOTE_SET_RESULTS.passed.includes(key)) return true;
  if (VOTE_SET_RESULTS.failed.includes(key)) return false;
  return null;
}

/**
 * The SoQL page at `offset`: rows dated on or after `from`, ordered by date, item key (the item
 * column, else the title), member and the row id, 1,000 a page. No app token or key is sent.
 */
export function voteSetPageUrl(entry: SocrataVoteSetEntry, from: string, offset: number): string {
  if (!DATE.test(from)) {
    throw new SocrataRequestError('from is a YYYY-MM-DD date');
  }
  const c = entry.columns;
  const order = [c.event_date, c.item_id ?? c.title, c.member_name].map((name) => {
    if (name === null || !COLUMN.test(name)) {
      throw new SocrataRequestError('a Socrata column is lower-case letters, digits and _');
    }
    return name;
  });
  return apiUrl(voteSetResourceUrl(entry), {
    $where: `${c.event_date} >= '${from}T00:00:00'`,
    $order: [...order, ':id'].join(','),
    $limit: String(SOCRATA_PAGE),
    $offset: String(offset),
  });
}

type Row = Readonly<Record<string, unknown>>;

/** A cell as text: a non-blank string, a number written in decimal, or a URL cell's address. */
function cell(row: Row, name: string | null): string | null {
  if (name === null) {
    return null;
  }
  const value = row[name];
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const url = (value as Readonly<Record<string, unknown>>)['url']; // a Socrata URL cell
    return typeof url === 'string' && url.trim() !== '' ? url.trim() : null;
  }
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** The date part of a Socrata floating timestamp, never converted. */
function datePart(value: string | null): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(value ?? '');
  return match?.[1] ?? null;
}

function httpsUrl(value: string | null): string | null {
  return value !== null && SafeUrlSchema.safeParse(value).success ? value : null;
}

type Group = {
  item: LocalItem;
  votes: LocalVoteRow[];
  options: Map<string, MemberOption>;
  drop: 'unlisted' | 'conflict' | null;
};

/**
 * Groups rows into items and member vote rows, in the order items first appear. An item is keyed
 * by the item column, or, for a set with none, by `<date>|<title>`; its date, motion, result,
 * title and page come from its first row. A row without a date on or after `from`, a member or
 * the item's key is skipped. An item is dropped when a value is not a listed local vote value
 * (`localOption`), or when one member (by id, else by name) holds two different options.
 */
export function groupVoteSetRows(
  entry: SocrataVoteSetEntry,
  rows: readonly Row[],
  from: string,
  counts: VoteSetReadCounts = emptyVoteSetCounts(),
): { item: LocalItem; votes: LocalVoteRow[] }[] {
  const c = entry.columns;
  const groups = new Map<string, Group>();
  for (const row of rows) {
    counts.rows += 1;
    const date = datePart(cell(row, c.event_date));
    const member = cell(row, c.member_name);
    const item = cell(row, c.item_id);
    const title = cell(row, c.title);
    const raw = c.item_id === null ? (title === null ? null : `${date ?? ''}|${title}`) : item;
    if (date === null || date < from || member === null || raw === null) {
      counts.rowsSkipped += 1;
      continue;
    }
    const itemId = digitsId('socrata', raw);
    let group = groups.get(itemId);
    if (group === undefined) {
      const result = cell(row, c.result);
      group = {
        item: {
          itemId,
          eventId: date.replaceAll('-', ''),
          eventDate: date,
          bodyId: null,
          actionName: cell(row, c.motion),
          passed: voteSetPassed(result),
          resultText: result,
          matterId: itemId,
          matterFile: item,
          matterTitle: title,
          matterVersion: null,
          agendaNumber: item,
          // A set's only public page for an item is the page its matter column links.
          eventUrl: httpsUrl(cell(row, c.matter_url)),
          lastModified: null,
        },
        votes: [],
        options: new Map(),
        drop: null,
      };
      groups.set(itemId, group);
    }
    const value = cell(row, c.vote_value) ?? '';
    const option = localOption(value);
    if (option === null) {
      group.drop ??= 'unlisted';
      continue;
    }
    const personId = cell(row, c.member_id);
    const who = personId === null ? `name:${member}` : `id:${personId}`;
    const held = group.options.get(who);
    if (held !== undefined) {
      if (held !== option) group.drop ??= 'conflict';
      continue;
    }
    group.options.set(who, option);
    group.votes.push({ itemId, personId, personName: member, value });
  }
  const kept: { item: LocalItem; votes: LocalVoteRow[] }[] = [];
  for (const group of groups.values()) {
    if (group.drop === 'unlisted') {
      counts.itemsUnlistedValue += 1;
    } else if (group.drop === 'conflict') {
      counts.itemsConflicting += 1;
    } else {
      counts.items += 1;
      counts.votes += group.votes.length;
      kept.push({ item: group.item, votes: group.votes });
    }
  }
  return kept;
}

/**
 * The set's items dated on or after `from` (or the entry's own `from`, whichever is later), each
 * followed by its member vote rows. Pages of 1,000 are read while a page is full; a page that
 * repeats the previous one (a server ignoring `$offset`) or a set larger than SOCRATA_MAX_PAGES
 * pages throws `LocalSourceError` instead of yielding a cut set. `counts`, when given, receives
 * what was kept and dropped.
 */
export async function* readVoteSet(
  ctx: RunContext,
  entry: SocrataVoteSetEntry,
  from: string,
  counts: VoteSetReadCounts = emptyVoteSetCounts(),
): AsyncIterable<LocalItem | LocalVoteRow> {
  if (!DATE.test(from)) {
    throw new SocrataRequestError('from is a YYYY-MM-DD date');
  }
  const start = from > entry.from ? from : entry.from;
  const host = entry.host;
  const rows: Row[] = [];
  let previousFirst: string | null = null;
  let complete = false;
  for (let page = 0; page < SOCRATA_MAX_PAGES; page += 1) {
    const json = await fetchLocalJson(ctx, voteSetPageUrl(entry, start, page * SOCRATA_PAGE));
    if (!Array.isArray(json)) {
      throw new LocalSourceError(host, 200, 'invalid_shape');
    }
    const first = json.length === 0 ? null : JSON.stringify(json[0]);
    if (page > 0 && first !== null && first === previousFirst) {
      throw new LocalSourceError(host, 200, 'paging_ignored');
    }
    previousFirst = first;
    for (const row of json) {
      if (typeof row === 'object' && row !== null && !Array.isArray(row)) {
        rows.push(row as Row); // a JSON object of one row
      }
    }
    if (json.length !== SOCRATA_PAGE) {
      complete = true;
      break;
    }
  }
  if (!complete) {
    throw new LocalSourceError(host, 200, 'too_many_rows');
  }
  for (const { item, votes } of groupVoteSetRows(entry, rows, start, counts)) {
    yield item;
    yield* votes;
  }
  ctx.log.info('socrata_vote_set.read', { set: voteSetClient(entry), ...counts });
}

/** True for a member vote row of `readVoteSet`, false for an item. */
export function isVoteRow(value: LocalItem | LocalVoteRow): value is LocalVoteRow {
  return 'personName' in value;
}

// --- wide (one-column-per-member) Socrata vote sets (e.g. Cambridge 2016-2020 resolutions) ---

/** Configuration for a Socrata vote set with one column per council member and resolution dedup. */
export const WideSocrataVoteSetEntrySchema = z.strictObject({
  slug: z.string().max(50).regex(SLUG, 'not a slug'),
  host: z.string().max(253).regex(HOST, 'not a host name'),
  dataset_id: z.string().regex(DATASET_ID, 'not a Socrata dataset id'),
  from: IsoDateSchema,
  columns: z.strictObject({
    item_id: ColumnSchema.nullable(),
    event_date: ColumnSchema,
    title: ColumnSchema.nullable(),
    motion: ColumnSchema.nullable(),
    result: ColumnSchema.nullable(),
    matter_url: ColumnSchema.nullable(),
  }),
  /** Map from Socrata column name to display member name (`{ councillor_carl_one: 'Carl One' }`). */
  member_columns: z.record(ColumnSchema, z.string().min(1).max(200)),
});
export type WideSocrataVoteSetEntry = z.infer<typeof WideSocrataVoteSetEntrySchema>;

export type WideVoteSetCounts = VoteSetReadCounts & {
  duplicateRowsCollapsed: number;
  droppedPersonalData: number;
};

export function emptyWideVoteSetCounts(): WideVoteSetCounts {
  return {
    ...emptyVoteSetCounts(),
    duplicateRowsCollapsed: 0,
    droppedPersonalData: 0,
  };
}

export type WideVoteSetSnapshot = {
  readonly items: readonly LocalItem[];
  readonly votes: readonly LocalVoteRow[];
  readonly sourceItems: readonly LocalSourceItemRow[];
  readonly sourceVotes: readonly LocalSourceVoteRow[];
  readonly contentSha256: string;
  readonly cursor: { readonly newestVoteDate: string | null };
  readonly counts: WideVoteSetCounts;
};

export type WideVoteSetReadResult =
  | { readonly kind: 'ok'; readonly snapshot: WideVoteSetSnapshot }
  | { readonly kind: 'unchanged'; readonly snapshot: WideVoteSetSnapshot }
  | {
      readonly kind: 'failed' | 'refused';
      readonly reason: string;
      readonly snapshot: WideVoteSetSnapshot;
    };

export function emptyWideVoteSetSnapshot(): WideVoteSetSnapshot {
  return {
    items: [],
    votes: [],
    sourceItems: [],
    sourceVotes: [],
    contentSha256: createHash('sha256').update('').digest('hex'),
    cursor: { newestVoteDate: null },
    counts: emptyWideVoteSetCounts(),
  };
}

/**
 * Parses one-column-per-member Socrata rows (such as Cambridge's 2016-2020 resolutions tables),
 * deduplicating repeated rows by resolution key, validating vote values through `localOption`,
 * and stripping personal contact data.
 */
export function groupWideVoteSetRows(
  entry: WideSocrataVoteSetEntry,
  rows: readonly Row[],
  from: string,
  counts: WideVoteSetCounts = emptyWideVoteSetCounts(),
): { item: LocalItem; votes: LocalVoteRow[] }[] {
  const c = entry.columns;
  const groups = new Map<string, Group>();
  const seenResolutionKeys = new Set<string>();

  for (const row of rows) {
    counts.rows += 1;
    const date = datePart(cell(row, c.event_date));
    const item = cell(row, c.item_id);
    const rawTitle = cell(row, c.title);
    const title = rawTitle !== null && !looksPersonal(rawTitle) ? rawTitle : null;
    const rawKey =
      c.item_id === null ? (rawTitle === null ? null : `${date ?? ''}|${rawTitle}`) : item;
    if (date === null || date < from || rawKey === null) {
      counts.rowsSkipped += 1;
      continue;
    }
    const itemId = digitsId('socrata', `${entry.slug}:${rawKey}`);
    if (seenResolutionKeys.has(itemId)) {
      counts.duplicateRowsCollapsed += 1;
      continue;
    }
    seenResolutionKeys.add(itemId);

    const rawResult = cell(row, c.result);
    const result = rawResult !== null && !looksPersonal(rawResult) ? rawResult : null;
    const rawMotion = cell(row, c.motion);
    const motion = rawMotion !== null && !looksPersonal(rawMotion) ? rawMotion : null;

    const group: Group = {
      item: {
        itemId,
        eventId: date.replaceAll('-', ''),
        eventDate: date,
        bodyId: null,
        actionName: motion ?? result ?? 'Roll Call Vote',
        passed: voteSetPassed(result),
        resultText: result,
        matterId: itemId,
        matterFile: item !== null && !looksPersonal(item) ? item : null,
        matterTitle: title,
        matterVersion: null,
        agendaNumber: item !== null && !looksPersonal(item) ? item : null,
        eventUrl: httpsUrl(cell(row, c.matter_url)),
        lastModified: null,
      },
      votes: [],
      options: new Map(),
      drop: null,
    };

    for (const [col, memberName] of Object.entries(entry.member_columns)) {
      if (looksPersonal(memberName)) {
        counts.droppedPersonalData += 1;
        continue;
      }
      const value = cell(row, col);
      if (value === null) continue;
      const option = localOption(value);
      if (option === null) {
        group.drop ??= 'unlisted';
        break;
      }
      const who = `name:${memberName}`;
      group.options.set(who, option);
      group.votes.push({ itemId, personId: null, personName: memberName, value });
    }

    if (group.votes.length === 0 && group.drop === null) {
      counts.rowsSkipped += 1;
      continue;
    }
    groups.set(itemId, group);
  }

  const kept: { item: LocalItem; votes: LocalVoteRow[] }[] = [];
  for (const group of groups.values()) {
    if (group.drop === 'unlisted') {
      counts.itemsUnlistedValue += 1;
    } else if (group.drop === 'conflict') {
      counts.itemsConflicting += 1;
    } else {
      counts.items += 1;
      counts.votes += group.votes.length;
      kept.push({ item: group.item, votes: group.votes });
    }
  }
  return kept;
}

/**
 * Reads a wide (one-column-per-member) Socrata vote set with paging-ignored protection,
 * resolution-level deduplication, `contentSha256` change gating, and last-good preservation.
 */
export async function readWideVoteSet(
  ctx: RunContext,
  entry: WideSocrataVoteSetEntry,
  from: string,
  previous: WideVoteSetSnapshot = emptyWideVoteSetSnapshot(),
): Promise<WideVoteSetReadResult> {
  if (!DATE.test(from)) {
    throw new SocrataRequestError('from is a YYYY-MM-DD date');
  }
  const start = from > entry.from ? from : entry.from;
  const rows: Row[] = [];
  let previousFirst: string | null = null;
  const c = entry.columns;

  for (let page = 0; page < SOCRATA_MAX_PAGES; page += 1) {
    const order = [c.event_date, c.item_id ?? c.title ?? c.event_date, ':id'].join(',');
    const url = apiUrl(voteSetResourceUrl(entry), {
      $where: `${c.event_date} >= '${start}T00:00:00'`,
      $order: order,
      $limit: String(SOCRATA_PAGE),
      $offset: String(page * SOCRATA_PAGE),
    });
    let json: unknown;
    try {
      json = await fetchLocalJson(ctx, url);
    } catch (error) {
      if (error instanceof LocalSourceError) {
        const refused =
          error.status === 403 || error.reason === 'challenge' || error.reason === 'blocked_host';
        return { kind: refused ? 'refused' : 'failed', reason: error.reason, snapshot: previous };
      }
      throw error;
    }
    if (!Array.isArray(json)) {
      return { kind: 'failed', reason: 'invalid_shape', snapshot: previous };
    }
    const first = json.length === 0 ? null : JSON.stringify(json[0]);
    if (page > 0 && first !== null && first === previousFirst) {
      return { kind: 'failed', reason: 'paging_ignored', snapshot: previous };
    }
    previousFirst = first;
    for (const row of json) {
      if (typeof row === 'object' && row !== null && !Array.isArray(row)) {
        rows.push(row as Row);
      }
    }
    if (json.length !== SOCRATA_PAGE) {
      break;
    }
  }

  const counts = emptyWideVoteSetCounts();
  const grouped = groupWideVoteSetRows(entry, rows, start, counts);
  const items = grouped.map((g) => g.item);
  const votes = grouped.flatMap((g) => g.votes);
  const contentSha256 = createHash('sha256').update(JSON.stringify({ items, votes })).digest('hex');

  if (contentSha256 === previous.contentSha256 && previous.items.length > 0) {
    return { kind: 'unchanged', snapshot: previous };
  }

  const clientSlug = voteSetClient(entry);
  const fetchedAt = ctx.now.toISOString();
  const sourceItems = items.map((item) =>
    LocalSourceItemRowSchema.parse({
      client: clientSlug,
      source: 'socrata',
      item_id: item.itemId,
      event_id: item.eventId,
      event_date: item.eventDate,
      body_id: item.bodyId,
      action_name: item.actionName,
      passed: item.passed,
      result_text: item.resultText,
      matter_id: item.matterId,
      matter_file: item.matterFile,
      matter_title: item.matterTitle,
      matter_version: item.matterVersion,
      agenda_number: item.agendaNumber,
      event_url: item.eventUrl,
      last_modified: item.lastModified,
      fetched_at: fetchedAt,
    }),
  );
  const sourceVotes = votes.map((vote) =>
    LocalSourceVoteRowSchema.parse({
      client: clientSlug,
      item_id: vote.itemId,
      person_id: vote.personId,
      person_name: vote.personName,
      value: vote.value,
    }),
  );
  const newestVoteDate =
    items
      .map((i) => i.eventDate)
      .sort()
      .at(-1) ?? previous.cursor.newestVoteDate;

  return {
    kind: 'ok',
    snapshot: {
      items,
      votes,
      sourceItems,
      sourceVotes,
      contentSha256,
      cursor: { newestVoteDate },
      counts,
    },
  };
}
