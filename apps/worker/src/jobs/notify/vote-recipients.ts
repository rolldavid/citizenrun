import { personTakenDown, readableTitleSql, recordedVoteSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { NOTIFY_BATCH_SIZE } from './batching.ts';
import { FIRST_USER_ID, followerBatchSql } from './followers.ts';
import type { FollowerBatch } from './followers.ts';

// The recipients of a `new_votes` event (J-notify.event, `new_vote`; D-945 item 4, D-948): the
// followers of each office whose current holder has a recorded vote in the roll calls a records load
// inserted. A vote worked out from the result is no notice and is counted in none (D-1180). The one
// reader of the record tables on the notification path (INV-85): its statement opens with the
// `alert-new-vote` marker and reads no money table. A held member vote, a held or withdrawn label
// of the measure, a body shown `off` or a scope whose lists are off sends nothing (L-record-hold,
// L-record-visibility). Nor does a vote on a measure with no readable title, which no list shows
// (D-1137).

/** The marker the record statements of the vote alert open with. */
export const ALERT_NEW_VOTE_MARKER = '/* alert-new-vote */';

const UUID = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

/** One unheld vote of a current holder of the office, with the issues its measure is labelled on. */
export type OfficeVote = {
  rollCallId: string;
  personId: string;
  voteDate: string;
  issueIds: readonly string[];
};

/** An office whose holders voted in the event's roll calls; its votes newest first. */
export type VoteOffice = { officeId: string; votes: readonly OfficeVote[] };

/** What one follower's row carries (03c 4.4 `new_vote`). */
export type VotePlan = {
  personId: string;
  voteDate: string;
  rollCallCount: number;
  issueIds: string[];
  headlineRollCallId: string;
};

/** A follower of an office with the issues they chose, in the issues' `sort` order. */
export type VoteFollower = { userId: string; notificationSettings: unknown; issueIds: string[] };

/** One recipient of the event: a follower, an office and the row it gets. */
export type VoteRecipient = VoteFollower & { officeId: string; plan: VotePlan };

type VoteDbRow = {
  office_id: string;
  person_id: string;
  roll_call_id: string;
  vote_date: string;
  issue_ids: string[] | null;
};

/** No active hold and no active withdrawal on the target (L-record-hold). */
function notHeld(targetType: string, targetKey: SQL): SQL {
  return sql`not exists (
      select 1 from record_holds h
      where h.status = 'active' and h.target_type = ${targetType} and h.target_key = ${targetKey})
    and not exists (
      select 1 from record_overrides o
      where o.status = 'active' and o.target_type = ${targetType} and o.action = 'withdraw'
        and o.target_key = ${targetKey})`;
}

/**
 * The offices of the event's roll calls: for each roll call id in `stats.new_roll_calls[bodyKey]`
 * of the bundle, each current holder (`officeholders.until` null) of an office the body covers
 * (the office rule of T-record_bodies) who has a vote on it that the record names. One statement.
 */
export async function readVoteOffices(
  db: Db | Tx,
  input: { bundleId: string; bodyKey: string },
): Promise<VoteOffice[]> {
  // index: data_bundles_pkey, roll_calls_pkey, member_votes_pkey, officeholders_person,
  // record_holds_one_target, record_overrides_one_target, measure_labels_measure
  const rows = await db.execute<VoteDbRow>(
    sql`/* alert-new-vote */
        with ids as (
          select distinct v::uuid as id
          from data_bundles d
          cross join lateral jsonb_array_elements_text(
            case when jsonb_typeof(d.stats -> 'new_roll_calls' -> ${input.bodyKey}) = 'array'
                 then d.stats -> 'new_roll_calls' -> ${input.bodyKey} else '[]'::jsonb end) as v
          where d.id = ${input.bundleId}::uuid and v ~ ${UUID}
        )
        select o.id as office_id, mv.person_id, rc.id as roll_call_id,
               rc.vote_date::text as vote_date,
               (select array_agg(distinct l.issue_id) from measure_labels l
                where l.measure_id = rc.measure_id and l.status in ('tagged', 'audited')) as issue_ids
        from ids
        join roll_calls rc on rc.id = ids.id
        join record_bodies b on b.id = rc.body_id and b.source_key = ${input.bodyKey}
                            and b.stage <> 'off' and b.retired_at is null
        join record_scope_rules sr on sr.scope = b.scope and sr.lists = 'on'
        join measures m on m.id = rc.measure_id and ${readableTitleSql('m')}
        join member_votes mv on mv.roll_call_id = rc.id and ${recordedVoteSql('mv', 'rc')}
        join people p on p.id = mv.person_id
        join officeholders oh on oh.person_id = mv.person_id and oh.until is null
        join offices o on o.id = oh.office_id and o.retired_at is null
                      and o.office_type_id = any(b.office_type_ids)
                      and (b.state is null or b.state = o.state)
                      and (b.jurisdiction_id is null or b.jurisdiction_id = o.jurisdiction_id)
        where not ${personTakenDown(sql`mv.person_id`)}
          and ${notHeld('member_vote', sql`rc.source_key || '|' || p.source_key`)}
          and ${notHeld('measure_label', sql`m.source_key`)}
        order by o.id, rc.vote_date desc, length(rc.roll_number) desc, rc.roll_number desc,
                 rc.id, mv.person_id`,
    'objects',
  );
  const offices = new Map<string, OfficeVote[]>();
  for (const row of rows) {
    const votes = offices.get(row.office_id) ?? [];
    votes.push({
      rollCallId: row.roll_call_id,
      personId: row.person_id,
      voteDate: row.vote_date,
      issueIds: row.issue_ids ?? [],
    });
    offices.set(row.office_id, votes);
  }
  return [...offices].map(([officeId, votes]) => ({ officeId, votes }));
}

/**
 * The row one follower gets for one office, or null when none of the office's votes reaches them. A
 * follower with chosen issues is kept only for the votes on a measure labelled with one of them, and
 * gets nothing when there is none (D-943 item 2); one with none gets every vote. The headline is the newest
 * vote on a measure of the follower's first matching issue in `issues.sort` order, else the newest
 * vote; the row names the headline's holder, and counts and dates that holder's votes, with the
 * matching issues among them.
 */
export function planVote(office: VoteOffice, userIssueIds: readonly string[]): VotePlan | null {
  const chosen = new Set(userIssueIds);
  const matching =
    chosen.size === 0
      ? office.votes
      : office.votes.filter((vote) => vote.issueIds.some((issue) => chosen.has(issue)));
  let headline: OfficeVote | undefined;
  for (const issue of userIssueIds) {
    headline = matching.find((vote) => vote.issueIds.includes(issue));
    if (headline !== undefined) {
      break;
    }
  }
  headline ??= matching[0];
  if (headline === undefined) {
    return null;
  }
  const personId = headline.personId;
  const own = matching.filter((vote) => vote.personId === personId);
  const issuesOfOwn = new Set(own.flatMap((vote) => vote.issueIds));
  return {
    personId,
    voteDate: own.reduce((latest, vote) => (vote.voteDate > latest ? vote.voteDate : latest), ''),
    rollCallCount: new Set(own.map((vote) => vote.rollCallId)).size,
    issueIds: userIssueIds.filter((issue) => issuesOfOwn.has(issue)),
    headlineRollCallId: headline.rollCallId,
  };
}

type FollowerDbRow = {
  user_id: string;
  notification_settings: unknown;
  issue_ids: string[];
  told: boolean;
};

/**
 * One batch of active followers, each with their chosen issues in `issues.sort` order, and whether they
 * have a notice of one of `toldKeys`: such a follower keeps their place in the batch, so that a second
 * run of a job reads the same pages.
 */
export async function voteFollowerBatch(
  db: Db | Tx,
  batch: FollowerBatch,
  toldKeys: readonly string[] = [],
): Promise<(VoteFollower & { told: boolean })[]> {
  // index: user_issues_pkey; notifications_one_dedupe; followerBatchSql
  const rows = await db.execute<FollowerDbRow>(
    sql`select u.id as user_id, u.notification_settings,
               array(select ui.issue_id from user_issues ui join issues i on i.id = ui.issue_id
                     where ui.user_id = u.id order by i.sort) as issue_ids,
               exists (select 1 from notifications n where n.user_id = u.id
                         and n.dedupe_key = any(${sql.param([...toldKeys])}::text[])) as told
        from ${followerBatchSql(batch)}
        order by u.id
        limit ${NOTIFY_BATCH_SIZE}`,
    'objects',
  );
  return rows.map((row) => ({
    userId: row.user_id,
    notificationSettings: row.notification_settings,
    issueIds: row.issue_ids,
    told: row.told,
  }));
}

/** The votes of each office as far as they are of one person; the offices with none are left out. */
export function votesOf(offices: readonly VoteOffice[], personId: string): VoteOffice[] {
  return offices
    .map(({ officeId, votes }) => ({
      officeId,
      votes: votes.filter((vote) => vote.personId === personId),
    }))
    .filter(({ votes }) => votes.length > 0);
}

/**
 * Every follower of an office a `new_votes` event tells, per follower and office: the offices of
 * readVoteOffices, their followers, and each follower's row by planVote. J-notify.event walks the
 * same readers a batch at a time; this reads them whole.
 */
export async function voteRecipients(
  db: Db | Tx,
  input: { bundleId: string; bodyKey: string },
): Promise<VoteRecipient[]> {
  const out: VoteRecipient[] = [];
  for (const office of await readVoteOffices(db, input)) {
    let after = FIRST_USER_ID;
    for (;;) {
      const batch = await voteFollowerBatch(db, {
        targetType: 'office',
        targetIds: [office.officeId],
        after,
        notTold: [],
      });
      for (const follower of batch) {
        const plan = planVote(office, follower.issueIds);
        if (plan !== null) {
          out.push({ ...follower, officeId: office.officeId, plan });
        }
      }
      const last = batch.at(-1);
      if (batch.length < NOTIFY_BATCH_SIZE || last === undefined) {
        break;
      }
      after = last.userId;
    }
  }
  return out;
}
