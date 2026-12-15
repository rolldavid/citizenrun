// City council vote sets published on Socrata (SoQL over `https://<host>/resource/<id>.json`): one
// row per member per agenda item. Rows are read through the pipeline's fetcher as `api` class,
// with no app token (D-331), 1,000 a page, and grouped into the source-neutral items, member vote
// rows and matter texts. Each set's column names live in its own module; no other file names one.
import type { RunContext } from '../lib/runner.ts';
import { AUSTIN_VOTES } from './austin-votes.ts';
import { DALLAS_VOTES } from './dallas-votes.ts';
import { digitsId } from './legistar-model.ts';
import type { LocalItem, LocalMatterText, LocalVoteRow } from './legistar-model.ts';
import { LocalSourceError, apiUrl, fetchLocalJson } from './legistar.ts';

/** One city's vote set: its resource and the column that holds each role (null when absent). */
export type SocrataVoteSet = {
  readonly source: 'austin-council-votes' | 'dallas-council-votes';
  /** `https://<host>/resource/<id>.json`. */
  readonly resourceUrl: string;
  readonly columns: {
    readonly date: string;
    readonly item: string;
    readonly meeting: string | null;
    readonly member: string;
    readonly value: string;
    readonly action: string | null;
    readonly result: string | null;
    readonly title: string;
    readonly text: string | null;
    readonly matter: string | null;
  };
  /**
   * The action or result values, as `passKey` writes them, that say the item's question carried
   * (`passed`) or did not (`failed`); every other value gives a null pass flag. Each list holds
   * only values the set's own columns were read to hold.
   */
  readonly passFlags: {
    readonly passed: readonly string[];
    readonly failed: readonly string[];
  };
};

/** The vote sets by client slug; the local stage and intake find a set here by its slug. */
export const SOCRATA_SETS: Readonly<Record<string, SocrataVoteSet>> = Object.freeze({
  'socrata-austin': AUSTIN_VOTES,
  'socrata-dallas': DALLAS_VOTES,
});

/**
 * The first month each set publishes rows for (D-1024 ruling 4). Dallas's record starts in
 * 2016-09, so it reads from the 2018 floor; Austin's starts in 2023 and cannot reach 2018, so its
 * backfill stops at 2023-01 instead of asking for months the set does not hold.
 */
export const SOCRATA_FIRST_MONTHS: Readonly<Record<SocrataVoteSet['source'], string>> =
  Object.freeze({
    'austin-council-votes': '2023-01',
    'dallas-council-votes': '2016-09',
  });

/** The first day of the set's first published month. */
export function socrataFirstDay(set: SocrataVoteSet): string {
  return `${SOCRATA_FIRST_MONTHS[set.source]}-01`;
}

/** Rows a SoQL page holds. */
export const SOCRATA_PAGE = 1000;

/** Pages read at most in one call. */
export const SOCRATA_MAX_PAGES = 200;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COLUMN = /^[a-z_][a-z0-9_]{0,62}$/;

/** A set, column or date the reader refuses before any request. */
export class SocrataRequestError extends Error {
  override readonly name = 'SocrataRequestError';
}

function calendarDate(value: string, what: string): string {
  if (!DATE.test(value)) {
    throw new SocrataRequestError(`${what} is a YYYY-MM-DD date`);
  }
  return value;
}

function column(name: string): string {
  if (!COLUMN.test(name)) {
    throw new SocrataRequestError('a Socrata column is lower-case letters, digits and _');
  }
  return name;
}

function resource(set: SocrataVoteSet): string {
  const url = new URL(set.resourceUrl);
  if (
    url.protocol !== 'https:' ||
    !/^\/resource\/[a-z0-9]{4}-[a-z0-9]{4}\.json$/.test(url.pathname)
  ) {
    throw new SocrataRequestError('a Socrata resource is https://<host>/resource/<id>.json');
  }
  return url.href;
}

/**
 * The SoQL page at `offset`: rows dated on or after `from` (before `before` when set), ordered by
 * date, item and member, 1,000 a page. No app token or key is sent.
 */
export function socrataPageUrl(
  set: SocrataVoteSet,
  q: { from: string; before: string | null },
  offset: number,
): string {
  const date = column(set.columns.date);
  const from = calendarDate(q.from, 'from');
  const where = [`${date} >= '${from}T00:00:00'`];
  if (q.before !== null) {
    where.push(`${date} < '${calendarDate(q.before, 'before')}T00:00:00'`);
  }
  return apiUrl(resource(set), {
    $where: where.join(' AND '),
    $order: [date, column(set.columns.item), column(set.columns.member)].join(','),
    $limit: String(SOCRATA_PAGE),
    $offset: String(offset),
  });
}

function cell(row: Readonly<Record<string, unknown>>, name: string | null): string | null {
  if (name === null) {
    return null;
  }
  const value = row[name];
  if (typeof value === 'number') {
    return String(value);
  }
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** An action or result value as the pass-flag lists hold it: trimmed, spaces collapsed, lower case, no final full stop. */
export function passKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase().replace(/\.$/, '');
}

/**
 * The pass flag of an item from its result and action values (the result first, when the set has
 * a result column): true or false when the set's lists name the value, else null (the columns do
 * not say).
 */
export function socrataPassed(
  set: SocrataVoteSet,
  action: string | null,
  result: string | null,
): boolean | null {
  for (const value of [result, action]) {
    if (value === null) continue;
    const key = passKey(value);
    if (set.passFlags.passed.includes(key)) return true;
    if (set.passFlags.failed.includes(key)) return false;
  }
  return null;
}

/** The date part of a Socrata floating timestamp, never converted. */
function datePart(value: string | null): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(value?.trim() ?? '');
  return match?.[1] ?? null;
}

/**
 * Groups a set's rows by the item column, in the order items first appear: one item per item
 * value (its date, meeting, action, result and title from the item's first row), one member vote
 * row per row (names only), and one text per item, the text column's value or, when the set has
 * none, the title's. The item's pass flag is `socrataPassed` of its result and action. A row without a date, item, member or value is not kept. The item value is
 * also the matter's (each row describes its own item), unless the set has a matter column.
 */
export function groupSocrataRows(
  set: SocrataVoteSet,
  rows: readonly Readonly<Record<string, unknown>>[],
): { items: LocalItem[]; votes: LocalVoteRow[]; texts: LocalMatterText[] } {
  const c = set.columns;
  const items = new Map<string, LocalItem>();
  const texts = new Map<string, LocalMatterText>();
  const votes: LocalVoteRow[] = [];
  for (const row of rows) {
    const date = datePart(cell(row, c.date));
    const item = cell(row, c.item);
    const member = cell(row, c.member);
    const value = cell(row, c.value);
    if (date === null || item === null || member === null || value === null) {
      continue;
    }
    const itemId = digitsId('socrata', item);
    if (!items.has(item)) {
      const meeting = cell(row, c.meeting);
      const matter = cell(row, c.matter);
      const matterId = digitsId('socrata', matter ?? item);
      const title = cell(row, c.title);
      const action = cell(row, c.action)?.trim() ?? null;
      const result = cell(row, c.result);
      items.set(item, {
        itemId,
        eventId: meeting === null ? date.replaceAll('-', '') : digitsId('socrata', meeting),
        eventDate: date,
        bodyId: null,
        actionName: action,
        passed: socrataPassed(set, action, result),
        resultText: result,
        matterId,
        matterFile: matter ?? item,
        matterTitle: title,
        matterVersion: null,
        agendaNumber: item,
        eventUrl: null,
        lastModified: null,
      });
      if (!texts.has(matterId)) {
        texts.set(matterId, {
          matterId,
          version: null,
          text: cell(row, c.text) ?? title,
          sourceUrl: set.resourceUrl,
        });
      }
    }
    votes.push({ itemId, personId: null, personName: member, value: value.trim() });
  }
  return { items: [...items.values()], votes, texts: [...texts.values()] };
}

/**
 * The set's rows dated on or after `from` (and before `before` when set), paged by `$offset` in
 * steps of 1,000 while a page is full, grouped by `groupSocrataRows`. The server's date filter is
 * checked again on every row; a page that repeats the previous page (a server ignoring `$offset`)
 * throws instead of looping.
 */
export async function socrataVoteRows(
  ctx: RunContext,
  set: SocrataVoteSet,
  q: { from: string; before: string | null },
): Promise<{ items: LocalItem[]; votes: LocalVoteRow[]; texts: LocalMatterText[] }> {
  const host = new URL(resource(set)).host;
  const rows: Readonly<Record<string, unknown>>[] = [];
  let previousFirst: string | null = null;
  for (let page = 0; page < SOCRATA_MAX_PAGES; page += 1) {
    const json = await fetchLocalJson(ctx, socrataPageUrl(set, q, page * SOCRATA_PAGE));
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
        rows.push(row as Readonly<Record<string, unknown>>); // a JSON object of one row
      }
    }
    if (json.length !== SOCRATA_PAGE) {
      break;
    }
  }
  const from = calendarDate(q.from, 'from');
  const kept = rows.filter((row) => {
    const date = datePart(cell(row, set.columns.date));
    return date !== null && date >= from && (q.before === null || date < q.before);
  });
  return groupSocrataRows(set, kept);
}
