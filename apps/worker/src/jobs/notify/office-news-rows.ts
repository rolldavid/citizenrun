import { holderChangedRow, resultCertifiedRow } from '@citizenrun/db';
import type { Db, NewsSummary, NotificationRowInput, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { NOTIFY_BATCH_SIZE } from './batching.ts';
import type { CertifiedResult, NewHolder } from './office-news.ts';

// Who is told of the news of a load, and with which rows (J-notify.event, `office_news`). A person
// is never told of the same news twice: not by a second run, not by a later load, and not one by
// one after a notice that counted it.

/**
 * The offices of one load that a person is told of one by one, for each type. Of more they get one
 * row, which says how many.
 */
export const NEWS_PER_PERSON_MAX = 5;

/** The news one row counts and names for later; the count goes on beyond it. */
const SUMMARY_KEYS_MAX = 1000;

type NewsType = 'result_certified' | 'holder_changed';

/** One thing to tell of an office. */
export type NewsItem = {
  officeId: string;
  /** `<office>:<election day>`, or `<office>:<person>:<first day>`. */
  key: string;
  row: (summary?: NewsSummary) => NotificationRowInput;
};

export type OfficeNews = { type: NewsType; items: readonly NewsItem[] };

export function resultNews(bundleId: string, results: readonly CertifiedResult[]): OfficeNews {
  return {
    type: 'result_certified',
    items: results.map((news) => ({
      officeId: news.officeId,
      key: `${news.officeId}:${news.electionDate}`,
      row: (summary) => resultCertifiedRow({ ...news, bundleId, summary }),
    })),
  };
}

export function holderNews(bundleId: string, holders: readonly NewHolder[]): OfficeNews {
  return {
    type: 'holder_changed',
    items: holders.map((news) => ({
      officeId: news.officeId,
      key: `${news.officeId}:${news.personId}:${news.since}`,
      row: (summary) => holderChangedRow({ ...news, bundleId, summary }),
    })),
  };
}

/** An active follower with the offices of the news that they follow. */
export type NewsFollower = { userId: string; notificationSettings: unknown; officeIds: string[] };

/** One batch of the active followers of these offices after `after`, by user id. A bookmark is not a follow. */
export async function newsFollowerBatch(
  db: Db | Tx,
  officeIds: readonly string[],
  after: string,
): Promise<NewsFollower[]> {
  const ids = sql.param([...officeIds]);
  // index: follows_target, follows_pkey, users_pkey
  const rows = await db.execute<{
    user_id: string;
    notification_settings: unknown;
    office_ids: string[];
  }>(
    sql`with page as materialized (
          select distinct f.follower_id
          from follows f
          join users u on u.id = f.follower_id and u.status = 'active'
          where f.target_type = 'office' and f.target_id = any(${ids}::uuid[])
            and f.follower_id > ${after}::uuid
          order by f.follower_id
          limit ${NOTIFY_BATCH_SIZE})
        select u.id as user_id, u.notification_settings, array_agg(f.target_id::text) as office_ids
        from page
        join users u on u.id = page.follower_id
        join follows f on f.follower_id = u.id and f.target_type = 'office'
                      and f.target_id = any(${ids}::uuid[])
        group by u.id
        order by u.id`,
    'objects',
  );
  return rows.map((row) => ({
    userId: row.user_id,
    notificationSettings: row.notification_settings,
    officeIds: row.office_ids,
  }));
}

/** What a person was told before by the rows of one type. */
export type Told = {
  /** The offices this load told them of one by one. */
  offices: ReadonlySet<string>;
  /** This load gave them its one row for many offices. */
  summed: boolean;
  /** What they were told of, by any load (`marksOf`). */
  marks: ReadonlySet<string>;
};

const NOTHING: Told = { offices: new Set(), summed: false, marks: new Set() };

/**
 * What makes two pieces of news one: the office with the election day, with the person, or with the
 * first day, whoever is named (a holder whose record was replaced since).
 */
function marksOf(key: string): string[] {
  const [office, ...rest] = key.split(':');
  return rest.map((part) => `${office ?? ''}:${part}`);
}

/** What these people were told before by rows of `type`. */
export async function readTold(
  db: Db | Tx,
  input: { type: NewsType; bundleId: string; userIds: readonly string[] },
): Promise<ReadonlyMap<string, Told>> {
  // index: notifications_user
  const rows = await db.execute<{
    user_id: string;
    office_id: string;
    this_load: boolean;
    keys: string[] | null;
    parts: string[];
  }>(
    sql`select n.user_id, n.target ->> 'id' as office_id,
               n.target ->> 'bundle_id' = ${input.bundleId} as this_load,
               case when n.target ? 'summary'
                    then array(select jsonb_array_elements_text(n.target -> 'summary' -> 'keys')) end as keys,
               array_remove(array[n.target ->> 'election_date', n.target ->> 'person_id',
                                  n.target ->> 'since'], null) as parts
        from notifications n
        where n.user_id = any(${sql.param([...input.userIds])}::uuid[]) and n.type = ${input.type}`,
    'objects',
  );
  const told = new Map<string, { offices: Set<string>; summed: boolean; marks: Set<string> }>();
  for (const row of rows) {
    const mine = told.get(row.user_id) ?? { offices: new Set(), summed: false, marks: new Set() };
    told.set(row.user_id, mine);
    if (row.this_load && row.keys !== null) {
      mine.summed = true;
    } else if (row.this_load) {
      mine.offices.add(row.office_id);
    }
    for (const key of row.keys ?? [[row.office_id, ...row.parts].join(':')]) {
      marksOf(key).forEach((mark) => mine.marks.add(mark));
    }
  }
  return told;
}

/** The rows one person gets, and the offices they are told of only as a number, or not at all. */
export type PersonNews = { rows: NotificationRowInput[]; counted: number; leftOut: number };

/**
 * The rows of one person for the news of the offices they follow: one for each piece of news of up
 * to NEWS_PER_PERSON_MAX offices, or a single row that says how many offices there are. Once a load
 * has told someone of some offices one by one, it never sums the rest up: what is over the limit
 * then (they followed more offices between two runs) is left out.
 */
export function rowsFor(items: readonly NewsItem[], told: Told = NOTHING): PersonNews {
  const fresh = items.filter((item) => !marksOf(item.key).some((mark) => told.marks.has(mark)));
  const offices = [...new Set(fresh.map((item) => item.officeId))];
  const [newest] = fresh;
  if (newest === undefined) {
    return { rows: [], counted: 0, leftOut: 0 };
  }
  if (told.summed) {
    return { rows: [], counted: 0, leftOut: offices.length };
  }
  if (told.offices.size === 0 && offices.length > NEWS_PER_PERSON_MAX) {
    const summary = {
      office_count: offices.length,
      keys: fresh.slice(0, SUMMARY_KEYS_MAX).map((item) => item.key),
    };
    return { rows: [newest.row(summary)], counted: offices.length, leftOut: 0 };
  }
  const named = new Set(offices.slice(0, Math.max(0, NEWS_PER_PERSON_MAX - told.offices.size)));
  return {
    rows: fresh.filter((item) => named.has(item.officeId)).map((item) => item.row()),
    counted: 0,
    leftOut: offices.length - named.size,
  };
}
