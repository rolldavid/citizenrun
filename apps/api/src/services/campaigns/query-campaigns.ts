import { createHash } from 'node:crypto';
import {
  activeOffices,
  activePeople,
  governmentEndedOnSql,
  holdsNowSql,
  offices,
  officeTodaySql,
  people,
  personTakenDown,
  subjectKey,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ApiError, STATE_NAMES } from '@citizenrun/shared';
import type {
  CampaignItem,
  CampaignOffice,
  CampaignsFilter,
  CampaignsOrder,
  CampaignsPage,
  FollowChat,
  OfficeSummary,
  QueryCampaignsBody,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { errorClassOf } from '../../lib/process-errors.ts';
import { feedReadContextOf, loadOfficeSummaries } from '../civic/loaders.ts';
import { personSummaryRows } from '../civic/person-summary.ts';
import { roomGateOf } from '../rooms/gate.ts';
import { discussionStates } from '../rooms/states.ts';
import { personStandings } from './person-standing.ts';

// The Campaigns page (D-1175): the offices and people a person follows, searched, filtered and put in
// order before a page is cut. Only its owner reads it, and the search text is never logged.

type TargetType = 'office' | 'person';

const AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
// The cursor holds the start of a name, short enough for the cursor's own limit.
const KEY_CHARS = 60;
// More words than this say nothing more about which row is meant.
const MAX_WORDS = 12;

const CampaignsCursorSchema = z.strictObject({
  /** The person, filter, order and search the cursor was made for. */
  of: z.string().length(16),
  key: z.string().max(KEY_CHARS),
  at: z.string().regex(AT_PATTERN),
  type: z.enum(['office', 'person']),
  id: z.uuid(),
});

const o = alias(offices, 'o');
const p = alias(people, 'p');

/**
 * SQL: a text as the search compares it: lower case, no accents, apostrophes closed up, every other
 * sign one space. A row is also searched with its apostrophes as spaces, so O'Neill is found as Neill. It holds letters, digits and spaces, so it needs no escaping in a pattern.
 */
function wordsSql(text: SQL): SQL {
  return sql`trim(regexp_replace(translate(lower(os_unaccent(coalesce(${text}, ''))), '''’', ''),
                                 '[^[:alnum:]]+', ' ', 'g'))`;
}

/** SQL: whether the follow `m`, joined to `o`, `j` and `p`, has a page that can still be shown. */
function visibleSql(now: Date): SQL {
  const ended = governmentEndedOnSql('j', officeTodaySql(sql`j.timezone`, now));
  return sql`((m.type = 'office' and ${o.id} is not null
               and (${activeOffices(o)} or (${ended}) is not null))
              or (m.type = 'person' and ${p.id} is not null and ${activePeople(p)}))`;
}

/** SQL: the person's follows of offices and people, `m`, with what each one is joined to. */
function followedSql(userId: string, filter: CampaignsFilter): SQL {
  const types =
    filter === 'all' ? ['office', 'person'] : [filter === 'offices' ? 'office' : 'person'];
  // index: follows_pkey (follower and type), offices_pkey, jurisdictions_pkey, people_pkey
  return sql`(select f.target_type as type, f.target_id as id, f.created_at
              from follows f
              where f.follower_id = ${userId}::uuid
                and f.target_type = any(${sql.param(types)}::text[])) m
             left join ${offices} ${o} on m.type = 'office' and ${o.id} = m.id
             left join jurisdictions j on j.id = ${o.jurisdictionId}
             left join ${people} ${p} on m.type = 'person' and ${p.id} = m.id`;
}

/** SQL: what one office can be found by: its title, kind, place, district and state. */
function officeTextSql(office: string): SQL {
  const of = sql.identifier(office);
  // index: office_types_pkey, jurisdictions_pkey, districts_pkey
  return sql`(select concat_ws(' ', ${of}.title, ot.name, array_to_string(ot.aliases, ' '), tj.name,
                                td.name, ${of}.state, st.name)
              from (select 1) one
              left join office_types ot on ot.id = ${of}.office_type_id
              left join jurisdictions tj on tj.id = ${of}.jurisdiction_id
              left join districts td on td.id = ${of}.district_id
              left join states st on st.code = ${of}.state)`;
}

/** SQL: what a row can be found by. A person is also found by the offices they hold, held or ran for. */
const ROW_TEXT = sql`case when m.type = 'office' then ${officeTextSql('o')}
  else concat_ws(' ', ${p.name},
    (select string_agg(pa.alias, ' ') from person_aliases pa where pa.person_id = m.id),
    (select string_agg(${officeTextSql('po')}, ' ')
     from offices po
     where po.id in (select oh.office_id from officeholders oh where oh.person_id = m.id
                     union
                     select e.office_id from candidacies c join elections e on e.id = c.election_id
                     where c.person_id = m.id))) end`;

/**
 * SQL: whether every word of the search begins a word of the row, or is a common short or long form
 * of the person's given name (Bob, Robert).
 */
const MATCHES = sql`not exists (
  select 1 from unnest((select words from asked)) as w(word)
  where not (' ' || r.text) like ('% ' || w.word || '%')
    and not exists (
      select 1 from forms fm
      where r.type = 'person' and fm.word = w.word
        and (' ' || r.own || ' ') like ('% ' || fm.form || ' %')))`;

function keySql(order: CampaignsOrder): SQL {
  switch (order) {
    case 'recent':
      return sql`''`;
    case 'name':
      return sql`left(${wordsSql(sql`coalesce(${o.title}, ${p.name})`)}, ${KEY_CHARS}::int)`;
    case 'offices_first':
      return sql`case when m.type = 'office' then '0' else '1' end`;
    case 'people_first':
      return sql`case when m.type = 'person' then '0' else '1' end`;
  }
}

/** What a cursor is bound to. It is no secret: the person sent every part of it themselves. */
function boundTo(userId: string, body: QueryCampaignsBody): string {
  return createHash('sha256')
    .update(JSON.stringify([userId, body.filter, body.order, body.q ?? null]), 'utf8')
    .digest('base64url')
    .slice(0, 16);
}

type RowKey = { type: TargetType; id: string; key: string; at: string; followedAt: string };

async function readRows(
  db: Db,
  input: { userId: string; body: QueryCampaignsBody; of: string; now: Date },
): Promise<RowKey[]> {
  const { userId, body, now } = input;
  const cursor =
    body.cursor === undefined ? null : decodeCursor(CampaignsCursorSchema, body.cursor);
  if (cursor !== null && cursor.of !== input.of) {
    throw new ApiError('invalid_cursor');
  }
  const q = body.q ?? null;
  const states = Object.entries(STATE_NAMES);
  // index: follows_pkey; person_aliases_pkey, officeholders_person, candidacies_person_election_key,
  // elections_pkey; given_name_aliases_pkey, given_name_aliases_alias
  return db.execute<RowKey>(
    sql`with states as (
          select * from unnest(${sql.param(states.map(([code]) => code))}::text[],
                               ${sql.param(states.map(([, name]) => name))}::text[]) as s(code, name)),
        asked as (
          select (string_to_array(nullif(${wordsSql(sql`${q}::text`)}, ''), ' '))[1:${MAX_WORDS}::int]
                 as words),
        forms as (
          select w.word, near.form
          from asked, unnest(asked.words) as w(word)
          cross join lateral (
            select g.canonical as form from given_name_aliases g where g.alias = w.word
            union
            select g.alias from given_name_aliases g where g.canonical = w.word
            union
            select b.alias from given_name_aliases a join given_name_aliases b on b.canonical = a.canonical
            where a.alias = w.word) near),
        r as materialized (
          select m.type, m.id, m.created_at, ${keySql(body.order)} as key,
                 case when ${q}::text is null then '' else (
                   select concat_ws(' ', ${wordsSql(sql`row_text.said`)},
                                    ${wordsSql(sql`translate(row_text.said, '''’', '  ')`)})
                   from (select ${ROW_TEXT} as said) row_text) end as text,
                 ${wordsSql(sql`${p.name}`)} as own
          from ${followedSql(userId, body.filter)}
          where ${visibleSql(now)})
        select r.type, r.id, r.key,
               to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
               to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "followedAt"
        from r
        where (${q}::text is null or ((select words from asked) is not null and ${MATCHES}))
          and (${cursor?.key ?? null}::text is null
               or r.key collate "C" > ${cursor?.key ?? null}::text
               or (r.key = ${cursor?.key ?? null}::text
                   and (r.created_at, r.type, r.id)
                       < (${cursor?.at ?? null}::timestamptz, ${cursor?.type ?? null}::text,
                          ${cursor?.id ?? null}::uuid)))
        order by r.key collate "C", r.created_at desc, r.type desc, r.id desc
        limit ${body.limit + 1}`,
    'objects',
  );
}

/** Whether the person follows any office or person, and how many of those can no longer be shown. */
async function countFollows(
  db: Db,
  userId: string,
  now: Date,
): Promise<{ hasFollows: boolean; unavailable: number }> {
  const [row] = await db.execute<{ all: number; shown: number }>(
    sql`select count(*)::int as "all", (count(*) filter (where ${visibleSql(now)}))::int as shown
        from ${followedSql(userId, 'all')}`,
    'objects',
  );
  const { all, shown } = row ?? { all: 0, shown: 0 };
  return { hasFollows: all > 0, unavailable: all - shown };
}

type HolderRow = { officeId: string; personId: string };

/** The people known to hold each office today, one row a person. */
async function readHolders(db: Db, officeIds: readonly string[], now: Date): Promise<HolderRow[]> {
  if (officeIds.length === 0) {
    return [];
  }
  // index: officeholders by office, offices_pkey, jurisdictions_pkey
  return db.execute<HolderRow>(
    sql`select distinct oh.office_id as "officeId", oh.person_id as "personId"
        from officeholders oh
        join offices o on o.id = oh.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where oh.office_id = any(${sql.param([...officeIds])}::uuid[])
          and ${holdsNowSql('oh', 'o', 'j', now)}
          and not ${personTakenDown(sql`oh.person_id`)}`,
    'objects',
  );
}

function toCampaignOffice(
  summary: OfficeSummary,
  holderIds: readonly string[],
  nameOf: (personId: string) => string | null,
): CampaignOffice {
  const single = summary.seatsKnown && summary.seats === 1;
  const [only] = holderIds;
  // Two people on file for one seat: which of them holds it is not known, so neither is named.
  const name = single && only !== undefined && holderIds.length === 1 ? nameOf(only) : null;
  const place = summary.jurisdiction.name;
  return {
    id: summary.id,
    slug: summary.slug,
    title: summary.title,
    officeTypeId: summary.officeTypeId,
    level: summary.level,
    state: summary.state,
    placeName: place,
    districtName: summary.district.name === place ? null : summary.district.name,
    seats: summary.seats,
    seatsKnown: summary.seatsKnown,
    holder: name === null ? null : { name },
    holders: single || holderIds.length === 0 ? null : holderIds.length,
    vacant: summary.openSeat === 'vacant' && holderIds.length === 0,
    ended: summary.endedOn !== null,
  };
}

/**
 * What the person's own discussions of the page's rows are; empty where that cannot be read, since the
 * list of follows does not hang on the chats. It waits for one of the connections rooms may use.
 */
async function readChats(
  deps: Deps,
  userId: string,
  page: readonly { type: TargetType; id: string }[],
  now: Date,
): Promise<Map<string, FollowChat>> {
  if (page.length === 0) {
    return new Map();
  }
  try {
    const joinsOpen = await flagsOf(deps).isOn('room_joins_open');
    const subjects = page.map(({ type, id }) => ({ kind: type, id }));
    return await roomGateOf(deps.db).run('other', `campaigns:${userId}`, () =>
      discussionStates(deps.db, userId, subjects, { joinsOpen, now }),
    );
  } catch (error) {
    deps.logger.warn('campaigns.chats_unread', { errorClass: errorClassOf(error) });
    return new Map();
  }
}

/** One page of the person's Campaigns: a fixed number of statements, whatever the page's length. */
export async function queryCampaigns(
  deps: Deps,
  input: { userId: string; body: QueryCampaignsBody; now: Date },
): Promise<CampaignsPage> {
  const { userId, body, now } = input;
  const { db } = deps;
  const of = boundTo(userId, body);
  const rows = await readRows(db, { userId, body, of, now });
  const page = rows.slice(0, body.limit);
  const last = page.at(-1);
  const idsOf = (type: TargetType): string[] =>
    page.filter((row) => row.type === type).map((row) => row.id);
  const officeIds = idsOf('office');
  const personIds = idsOf('person');
  const ctx = feedReadContextOf(deps);
  const [summaries, holderRows, standings, counts, chats] = await Promise.all([
    officeIds.length === 0
      ? new Map<string, OfficeSummary>()
      : loadOfficeSummaries(db, { ids: officeIds, viewerId: userId, now, ctx }),
    readHolders(db, officeIds, now),
    personStandings(db, personIds, now),
    body.cursor === undefined ? countFollows(db, userId, now) : null,
    readChats(deps, userId, page, now),
  ]);
  const holders = new Map<string, string[]>();
  for (const { officeId, personId } of holderRows) {
    holders.set(officeId, [...(holders.get(officeId) ?? []), personId]);
  }
  const persons = await personSummaryRows(db, {
    ids: [...new Set([...personIds, ...holderRows.map((row) => row.personId)])],
    viewerId: userId,
    // A holder on a roster alone has a name and no page; the row says the name.
    includeRosterOnly: true,
    now,
    ctx,
  });
  const items = page.flatMap((row): CampaignItem[] => {
    const { followedAt } = row;
    const own = chats.get(subjectKey({ kind: row.type, id: row.id }));
    const chat = own === undefined ? {} : { chat: own };
    if (row.type === 'office') {
      const summary = summaries.get(row.id);
      if (summary === undefined) {
        return [];
      }
      const office = toCampaignOffice(
        summary,
        holders.get(row.id) ?? [],
        (id) => persons.get(id)?.name ?? null,
      );
      return [{ kind: 'office', followedAt, office, ...chat }];
    }
    const person = persons.get(row.id);
    if (person === undefined) {
      return [];
    }
    const { id, slug, name, photo } = person;
    return [
      {
        kind: 'person',
        followedAt,
        person: { id, slug, name, photo, ...standings(row.id) },
        ...chat,
      },
    ];
  });
  return {
    items,
    nextCursor:
      last === undefined || rows.length <= body.limit
        ? null
        : encodeCursor(CampaignsCursorSchema, {
            of,
            key: last.key,
            at: last.at,
            type: last.type,
            id: last.id,
          }),
    hasFollows: counts?.hasFollows ?? true,
    unavailable: counts?.unavailable ?? null,
  };
}

/** Removes the follows that queryCampaigns counts as `unavailable`, and no other. */
export async function clearUnavailableCampaigns(
  deps: Deps,
  input: { userId: string; now: Date },
): Promise<{ cleared: number }> {
  const rows = await deps.db.execute<{ id: string }>(
    sql`delete from follows gone
        using (select m.type, m.id from ${followedSql(input.userId, 'all')}
               where not coalesce(${visibleSql(input.now)}, false)) hidden
        where gone.follower_id = ${input.userId}::uuid
          and gone.target_type = hidden.type and gone.target_id = hidden.id
        returning gone.target_id as id`,
    'objects',
  );
  return { cleared: rows.length };
}
