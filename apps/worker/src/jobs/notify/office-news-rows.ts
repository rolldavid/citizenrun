import { holderChangedRow, resultCertifiedRow } from '@citizenrun/db';
import type { Db, NewsSummary, NotificationRowInput, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { NOTIFY_BATCH_SIZE } from './batching.ts';
import type { FollowTarget } from './followers.ts';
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
  /** Whom it names: their followers hear it too, whichever id they follow them by. */
  people: readonly string[];
  /** False for the news of one holder of several, which only the followers of that person hear. */
  officeHears: boolean;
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
      people: news.people,
      officeHears: true,
      key: `${news.officeId}:${news.electionDate}`,
      row: (summary) => resultCertifiedRow({ ...news, bundleId, summary }),
    })),
  };
}

export function holderNews(bundleId: string, holders: readonly NewHolder[]): OfficeNews {
  return {
    type: 'holder_changed',
    items: holders.flatMap(({ officeId, others, ...named }) =>
      [
        { ...named, moreCount: others.length },
        ...others.map((other) => ({ ...other, moreCount: 0 })),
      ].map((holder, place) => ({
        officeId,
        people: [holder.personId],
        officeHears: place === 0,
        key: `${officeId}:${holder.personId}:${holder.since}`,
        row: (summary?: NewsSummary) =>
          holderChangedRow({ ...holder, officeId, bundleId, summary }),
      })),
    ),
  };
}

/** Whose followers hear which news: the places of the items. `families` are the followed people's ids. */
export type NewsWay = { type: FollowTarget['type']; id: string; place: number };

export function waysOf(
  items: readonly NewsItem[],
  families: ReadonlyMap<string, readonly string[]>,
): NewsWay[] {
  return items.flatMap((item, place) => [
    ...(item.officeHears ? [{ type: 'office' as const, id: item.officeId, place }] : []),
    ...item.people
      .flatMap((person) => families.get(person) ?? [])
      .map((id) => ({ type: 'person' as const, id, place })),
  ]);
}

/**
 * What one person hears, in the order of the news. Whoever hears the news of an office as a whole, with
 * its new holders counted, does not hear of each of them again.
 */
export function heardOf(items: readonly NewsItem[], places: readonly number[]): NewsItem[] {
  const mine = [...places].sort((a, b) => a - b).flatMap((place) => items[place] ?? []);
  const whole = new Set(mine.filter((item) => item.officeHears).map((item) => item.officeId));
  return mine.filter((item) => item.officeHears || !whole.has(item.officeId));
}

/** An active follower with the places of the news they hear, each once. */
export type NewsFollower = { userId: string; notificationSettings: unknown; places: number[] };

/** One batch of the active followers of these ways after `after`, by user id. A bookmark is not a follow. */
export async function newsFollowerBatch(
  db: Db | Tx,
  ways: readonly NewsWay[],
  after: string,
): Promise<NewsFollower[]> {
  // index: follows_target, follows_pkey, users_pkey
  const rows = await db.execute<{
    user_id: string;
    notification_settings: unknown;
    places: number[];
  }>(
    sql`with ways as materialized (
          select * from unnest(${sql.param(ways.map((way) => way.type))}::text[],
                               ${sql.param(ways.map((way) => way.id))}::uuid[],
                               ${sql.param(ways.map((way) => way.place))}::int[]) as w(type, id, place)),
        page as materialized (
          select distinct f.follower_id
          from (select distinct type, id from ways) w
          join follows f on f.target_type = w.type and f.target_id = w.id
          join users u on u.id = f.follower_id and u.status = 'active'
          where f.follower_id > ${after}::uuid
          order by f.follower_id
          limit ${NOTIFY_BATCH_SIZE})
        select u.id as user_id, u.notification_settings, array_agg(distinct w.place) as places
        from page
        join users u on u.id = page.follower_id
        join follows f on f.follower_id = u.id and f.target_type in ('office', 'person')
        join ways w on w.type = f.target_type and w.id = f.target_id
        group by u.id
        order by u.id`,
    'objects',
  );
  return rows.map((row) => ({
    userId: row.user_id,
    notificationSettings: row.notification_settings,
    places: row.places,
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
