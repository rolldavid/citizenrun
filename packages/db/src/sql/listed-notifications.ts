import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { CandidacyNews, CandidacyStatus } from '@citizenrun/shared';
import { alias } from 'drizzle-orm/pg-core';
import { feedOpen } from '../feed-gate.ts';
import type { StoredNotificationType } from '../notifications/storage.ts';
import { users } from '../schema/accounts.ts';
import { roomMessages } from '../schema/rooms.ts';
import { comments, posts } from '../schema/social.ts';
import { personTakenDown } from './taken-down.ts';
import { governmentEndSourceSql } from './ended-government.ts';
import { openInvitationSql, openRoomSql } from './open-room.ts';
import {
  ownComment,
  ownPost,
  visibleComment,
  visiblePost,
  visibleRoomMessage,
  visibleTo,
} from './visibility.ts';

// Which notification rows Activity lists (L-notification-groups): the one rule of the list, the
// unread count and the push. A row it leaves out is in none of the three, so the badge never holds
// a row nobody can open. The vote and the total of a `new_vote` and a `new_money` row are the
// alert reads' part (hiddenAlertIds): this rule names no record or money table (INV-85).

const lstP = alias(posts, 'lst_p');
const lstPu = alias(users, 'lst_pu');
const lstC = alias(comments, 'lst_c');
const lstCu = alias(users, 'lst_cu');
const lstM = alias(roomMessages, 'lst_m');
const lstMu = alias(users, 'lst_mu');

// The survivor of a merged person is at most this many steps away (PersonSummary).
const MAX_MERGE_HOPS = 5;

// A target id is read as a uuid only when it is one, so a malformed target is left out instead of
// failing the statement.
const UUID_PATTERN =
  '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

function targetId(
  key: 'id' | 'office_id' | 'person_id' | 'post_id' | 'candidacy_id' | 'room_id',
): SQL {
  return sql`(case when n.target ->> ${sql.raw(`'${key}'`)} ~ ${UUID_PATTERN}
                   then (n.target ->> ${sql.raw(`'${key}'`)})::uuid end)`;
}

/** The post exists and the viewer may see it, or wrote it. */
function postShown(viewerId: string, id: SQL): SQL {
  return sql`exists (select 1 from ${posts} ${lstP} join ${users} ${lstPu} on ${lstPu.id} = ${lstP.authorId}
    where ${lstP.id} = ${id} and (${visiblePost(viewerId, lstP, lstPu)} or ${ownPost(viewerId, lstP)}))`;
}

/** The comment is on the target's post, and the viewer may see it, or wrote it. */
function commentShown(viewerId: string): SQL {
  return sql`exists (select 1 from ${comments} ${lstC} join ${users} ${lstCu} on ${lstCu.id} = ${lstC.authorId}
    where ${lstC.id} = ${targetId('id')} and ${lstC.postId} = ${targetId('post_id')}
      and (${visibleComment(viewerId, lstC, lstCu)} or ${ownComment(viewerId, lstC)}))`;
}

/** What a row about an office tells of: the office, the person, and the election day as text. */
type News = { office: SQL; person: SQL; day: SQL };

const OWN_NEWS: News = {
  office: targetId('id'),
  person: targetId('person_id'),
  day: sql`n.target ->> 'election_date'`,
};

/** The office still has a certified result of the election day: an undone load takes it away. */
function resultStands(news: News): SQL {
  // index: results_contest_key
  return sql`exists (select 1 from results lst_r
    where lst_r.office_id = ${news.office} and lst_r.certified
      and lst_r.election_date::text = ${news.day})`;
}

/**
 * The office still has a holder row of the person, or of whom they were merged into, whose
 * first day is not one long before the notice: a day corrected to years ago was no news.
 */
function holderStands(news: News): SQL {
  // index: people_pkey, officeholders_person
  return sql`exists (
    with recursive lst_holder(id, merged_into, hops) as (
      select p.id, p.merged_into, 0 from people p where p.id = ${news.person}
      union all
      select p.id, p.merged_into, c.hops + 1 from lst_holder c join people p on p.id = c.merged_into
      where c.hops < ${sql.raw(String(MAX_MERGE_HOPS))}
    )
    select 1 from lst_holder c join officeholders lst_h on lst_h.person_id = c.id
    where lst_h.office_id = ${news.office}
      and (lst_h.since is null or lst_h.since >= (n.created_at - interval '90 days')::date))`;
}

function officeLive(id: SQL): SQL {
  return sql`exists (select 1 from offices lst_o where lst_o.id = ${id} and lst_o.retired_at is null)`;
}

/** The person, or the one they were merged into, has a page: not retired, roster-only or taken down. */
function personLive(id: SQL): SQL {
  return sql`exists (
    with recursive lst_chain(id, merged_into, retired_at, roster_only, hops) as (
      select p.id, p.merged_into, p.retired_at, p.roster_only, 0 from people p where p.id = ${id}
      union all
      select p.id, p.merged_into, p.retired_at, p.roster_only, c.hops + 1
      from lst_chain c join people p on p.id = c.merged_into
      where c.hops < ${sql.raw(String(MAX_MERGE_HOPS))}
    )
    select 1 from lst_chain lc
    where lc.merged_into is null and lc.retired_at is null and not lc.roster_only
      and not ${personTakenDown(sql`lc.id`)})`;
}

function resultNewsStands(news: News): SQL {
  return sql`${officeLive(news.office)} and ${resultStands(news)}`;
}

function holderNewsStands(news: News): SQL {
  return sql`${officeLive(news.office)} and ${personLive(news.person)} and ${holderStands(news)}`;
}

const SUMMARY_KEYS = sql`case when jsonb_typeof(n.target -> 'summary' -> 'keys') = 'array'
  then n.target -> 'summary' -> 'keys' else '[]'::jsonb end`;

function keyId(part: 1 | 2): SQL {
  const text = sql`split_part(lst_k.key, ':', ${sql.raw(String(part))})`;
  return sql`(case when ${text} ~ ${UUID_PATTERN} then ${text}::uuid end)`;
}

const KEY_NEWS: News = {
  office: keyId(1),
  person: keyId(2),
  day: sql`split_part(lst_k.key, ':', 2)`,
};

/**
 * The news a row `n` for many offices keeps (`NewsSummarySchema`) that still stands, the newest
 * first, as `select key, place`; empty for a row of one office.
 */
export function standingNewsSql(): SQL {
  // index: offices_pkey, results_contest_key, people_pkey, officeholders_person
  return sql`(select lst_k.key, lst_k.place
    from jsonb_array_elements_text(${SUMMARY_KEYS}) with ordinality as lst_k(key, place)
    where case n.type when 'result_certified' then ${resultNewsStands(KEY_NEWS)}
                      when 'holder_changed' then ${holderNewsStands(KEY_NEWS)} else false end)`;
}

/** The row's news stands; of a row for many offices, that of any of them. */
function newsStands(own: SQL): SQL {
  return sql`case when n.target ? 'summary' then exists ${standingNewsSql()} else ${own} end`;
}

/** The notices of the feed: they leave Activity, its count and the pushes with it. */
export const FEED_NOTIFICATION_TYPES = [
  'like',
  'comment',
  'reply',
  'repost',
  'tag',
] as const satisfies readonly StoredNotificationType[];

/** The types an app from before Chats has no words for: it would count them and draw nothing. */
const NEWER_TYPES = [
  'candidacy_changed',
  'new_chat',
  'group_invited',
  'discussion_added',
  'room_reply',
] as const satisfies readonly StoredNotificationType[];

/** Which notices the reading app can draw. */
export type NoticeReader = { hasChats: boolean };

/** An app from before Chats, or one that names no version. */
export const OLDER_APP: NoticeReader = { hasChats: false };

/**
 * False for what only an app with Chats draws, so that no older device gets a push of it: the types above,
 * and the push of a group, which has no row.
 */
export function drawnByEveryApp(type: string): boolean {
  return type !== 'group_active' && !(NEWER_TYPES as readonly string[]).includes(type);
}

/** The types Activity does not list for the app: an admin alert goes by email only (D-801). */
export function unlistedNotificationTypes(
  reader: NoticeReader,
  feedListed: boolean = feedOpen(),
): readonly StoredNotificationType[] {
  return [
    'admin_alert',
    ...(feedListed ? [] : FEED_NOTIFICATION_TYPES),
    ...(reader.hasChats ? [] : NEWER_TYPES),
  ];
}

/** True when Activity lists rows of the type for the app at all; `type` is the column. */
export function listedTypeSql(type: SQL, reader: NoticeReader): SQL {
  return sql`${type} <> all(${sql.param(unlistedNotificationTypes(reader))}::text[])`;
}

/** The candidacy stands in an election that was not taken back, and no report on it is open. */
function candidacyLive(id: SQL, also: SQL = sql``): SQL {
  // index: candidacies_pkey, elections_pkey, reports_target
  return sql`exists (select 1 from candidacies lst_cl join elections lst_el on lst_el.id = lst_cl.election_id
    where lst_cl.id = ${id} and lst_el.retired_at is null ${also}
      and not exists (select 1 from reports lst_rp
                      where lst_rp.target_type = 'candidacy' and lst_rp.target_id = lst_cl.id
                        and lst_rp.status = 'open'))`;
}

// A list may take a filing back and leave the committee, which nobody is told of as a filing.
const IS_FILED = sql`lst_cl.status <> 'committee_registered'`;

// The statuses with which each news of a candidacy still holds; a certified result takes none back.
const HOLDS_WITH: Readonly<Record<CandidacyNews, readonly CandidacyStatus[]>> = {
  withdrawn: ['withdrawn'],
  disqualified: ['disqualified'],
  qualified: ['qualified', 'on_ballot', 'advanced', 'won', 'lost'],
  on_ballot: ['on_ballot', 'advanced', 'won', 'lost'],
  advanced: ['advanced', 'won', 'lost'],
  again: ['filed', 'qualified', 'on_ballot', 'advanced', 'won', 'lost'],
};

/**
 * What the row says of the candidacy is so now: its status has not gone on to say otherwise, and who
 * left the race stands on no other party line of it. A withdrawal that is only an absence is none.
 */
function candidacyNewsStands(): SQL {
  const news = sql`n.target ->> 'news'`;
  const holds = Object.entries(HOLDS_WITH).map(
    ([name, statuses]) =>
      sql`when ${name} then lst_cy.status = any(${sql.param([...statuses])}::text[])`,
  );
  // index: candidacies_pkey, candidacies_person_election_key
  return sql`exists (select 1 from candidacies lst_cy
    where lst_cy.id = ${targetId('id')}
      and case ${news} ${sql.join(holds, sql` `)} else false end
      and (${news} not in ('withdrawn', 'disqualified')
           or ((lst_cy.status_history -> -1 ->> 'absent') is distinct from 'true'
               and not exists (select 1 from candidacies lst_cz
                               where lst_cz.person_id = lst_cy.person_id
                                 and lst_cz.election_id = lst_cy.election_id
                                 and lst_cz.status not in ('withdrawn', 'disqualified')))))`;
}

/**
 * The conversation goes on with a message to see in it, and the viewer has neither muted nor deleted it.
 * Its other member is the actor.
 */
function conversationShown(viewerId: string): SQL {
  // index: conversations_pkey, conversation_members_pkey, messages_thread
  return sql`exists (select 1 from conversations lst_cv
    join conversation_members lst_cm on lst_cm.conversation_id = lst_cv.id
                                    and lst_cm.user_id = ${viewerId}::uuid
    where lst_cv.id = ${targetId('id')} and lst_cv.status = 'active'
      and not lst_cm.muted and lst_cm.cleared_at is null
      and exists (select 1 from messages lst_dm
                  where lst_dm.conversation_id = lst_cv.id
                    and lst_dm.status in ('sent', 'hidden') and lst_dm.deleted_at is null))`;
}

/** The viewer can still accept the invitation. */
function invitationOpen(viewerId: string): SQL {
  // index: room_invitations_pkey, rooms_pkey
  return sql`exists (select 1 from room_invitations lst_i join rooms lst_rm on lst_rm.id = lst_i.room_id
    where lst_i.id = ${targetId('id')} and ${openInvitationSql(viewerId)})`;
}

/**
 * The discussions that the viewer's follows of the UTC day `<day>` brought, that they are still in, have not
 * muted and can open, as `select room_id, joined_at`; `day` is text.
 */
export function addedDiscussionsSql(viewerId: string, day: SQL): SQL {
  // index: room_members_user, rooms_pkey
  return sql`(select lst_me.room_id, lst_me.joined_at
    from room_members lst_me join rooms lst_rm on lst_rm.id = lst_me.room_id
    where lst_me.user_id = ${viewerId}::uuid and lst_me.status = 'active' and lst_me.entry = 'follow'
      and not lst_me.muted and lst_rm.kind = 'discussion' and ${openRoomSql('lst_rm')}
      and to_char(lst_me.joined_at at time zone 'UTC', 'YYYY-MM-DD') = ${day})`;
}

/** The viewer is in the room, has not muted it, and may see the message, which was not removed. */
function roomMessageShown(viewerId: string): SQL {
  // index: room_messages_pkey, room_members_pkey, rooms_pkey, users_pkey
  return sql`exists (select 1 from ${roomMessages} ${lstM}
    join room_members lst_me on lst_me.room_id = ${lstM.roomId} and lst_me.user_id = ${viewerId}::uuid
    join rooms lst_rm on lst_rm.id = ${lstM.roomId}
    left join ${users} ${lstMu} on ${lstMu.id} = ${lstM.senderId}
    where ${lstM.id} = ${targetId('id')} and ${lstM.roomId} = ${targetId('room_id')}
      and ${lstM.deletedAt} is null and lst_me.status = 'active' and not lst_me.muted
      and ${openRoomSql('lst_rm')}
      and ${visibleRoomMessage(viewerId, lstM, lstMu, sql`lst_me.history_floor`)})`;
}

/**
 * True when Activity lists the row `n` of `notifications` for the viewer: of a type it lists
 * and the reading app can draw (unlistedNotificationTypes), its actor active and not blocked either
 * way, and what its target names still shown. A row with no target names nothing to hide. Callers
 * alias the table as `n`.
 */
export function listedNotificationSql(viewerId: string, reader: NoticeReader): SQL {
  // index: users_pkey, blocks_pkey, posts_pkey, comments_pkey, offices_pkey, people_pkey,
  // declarations_pkey, candidacies_pkey, elections_pkey, reports_target, jurisdictions_pkey, results_contest_key, officeholders_person,
  // conversations_pkey, messages_thread, room_members_user, room_messages_pkey, room_invitations_pkey
  // A post that failed is told to nobody who can post no other.
  const failedPost = feedOpen()
    ? sql``
    : sql`and (n.type <> 'account_notice' or (n.target ->> 'notice') is distinct from 'post_failed')`;
  return sql`(${listedTypeSql(sql`n.type`, reader)} ${failedPost}
    and (n.actor_id is null
         or (exists (select 1 from users lst_a where lst_a.id = n.actor_id and lst_a.status = 'active')
             and ${visibleTo(viewerId, sql`n.actor_id`)}))
    and (n.target is null or case
      when n.type in ('like', 'tag', 'repost') then ${postShown(viewerId, targetId('id'))}
      when n.type in ('comment', 'reply')
        then ${postShown(viewerId, targetId('post_id'))} and ${commentShown(viewerId)}
      when n.type = 'public_declaration'
        then n.actor_id is not null and ${officeLive(targetId('office_id'))}
          and exists (select 1 from declarations lst_d
                      where lst_d.id = ${targetId('id')} and lst_d.is_public
                        and lst_d.ended_at is null and lst_d.hidden_at is null)
      when n.type in ('deadline_reminder', 'deadline_changed')
        then ${officeLive(targetId('office_id'))}
      when n.type = 'government_ends'
        then exists (select 1 from offices lst_o join jurisdictions lst_j on lst_j.id = lst_o.jurisdiction_id
                     where lst_o.id = ${targetId('office_id')}
                       and (${governmentEndSourceSql('lst_j')}) is not null)
      when n.type in ('new_vote', 'new_money')
        then ${officeLive(targetId('id'))} and ${personLive(targetId('person_id'))}
      when n.type = 'new_filing'
        then ${officeLive(targetId('id'))} and ${personLive(targetId('person_id'))}
          and ${candidacyLive(targetId('candidacy_id'), sql`and ${IS_FILED}`)}
      when n.type = 'candidacy_changed'
        then ${officeLive(targetId('office_id'))} and ${personLive(targetId('person_id'))}
          and ${candidacyLive(targetId('id'))} and ${candidacyNewsStands()}
      when n.type = 'result_certified'
        then ${newsStands(resultNewsStands(OWN_NEWS))}
      when n.type = 'holder_changed'
        then ${newsStands(holderNewsStands(OWN_NEWS))}
      when n.type = 'claim_prompt'
        then ${officeLive(targetId('office_id'))} and ${personLive(targetId('id'))}
          and not exists (select 1 from candidacies lst_cl
                          where lst_cl.id = ${targetId('candidacy_id')} and not (${IS_FILED}))
      when n.type = 'claim_decision' then ${personLive(targetId('person_id'))}
      when n.type = 'new_registration'
        then ${officeLive(targetId('office_id'))} and ${personLive(targetId('person_id'))}
          and ${candidacyLive(targetId('id'))}
          and exists (select 1 from candidacies lst_cy
                      where lst_cy.id = ${targetId('id')}
                        and lst_cy.status not in ('withdrawn', 'disqualified'))
      when n.type = 'new_chat' then n.actor_id is not null and ${conversationShown(viewerId)}
      when n.type = 'group_invited' then n.actor_id is not null and ${invitationOpen(viewerId)}
      when n.type = 'discussion_added'
        then exists ${addedDiscussionsSql(viewerId, sql`n.target ->> 'day'`)}
      when n.type = 'room_reply' then n.actor_id is not null and ${roomMessageShown(viewerId)}
      else true end))`;
}
