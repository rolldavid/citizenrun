import type { Db, Tx } from '@citizenrun/db';
import { readableTitleSql, recordedVoteSql } from '@citizenrun/db/records';
import type { MemberVoteOption } from '@citizenrun/shared';
import type { RollCallKind } from '@citizenrun/shared/record';
import {
  bodyStageShown,
  itemUrl,
  parseLocalMemberVoteKey,
  parseMemberVoteKey,
} from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { MAX_MERGE_HOPS } from '../civic/person-summary.ts';
import { httpsOrNull } from '../funding/figures.ts';
import { loadRecordChanges } from './read-changes.ts';
import { recordSectionsOf, voteInSection } from './section-gate.ts';
import { voteKeyOf } from './votes.ts';

// The votes that shares name (D-1160), under the rules of the Record section: the same switches,
// scopes, stages, holds and corrections decide what a share may say. A whole page of shares is read
// in a fixed number of statements, and holds are read on every request (PC12C-01).

/** The switches and scope rules a share is read under, for callers outside the records code. */
export type ShareRecordContext = RecordContext;

/** A `member_vote` key as it was shared, with the person it was shared about once that is known. */
export type ShareVoteRef = { key: string; personId: string | null };

type ShareVoteHead = {
  /** The person who stands for the voter now: a merged person's survivor. */
  personId: string;
  /** The vote's key under that person. */
  key: string;
  href: string;
};

export type ShareVoteFact =
  /** Kept back while it is looked into: nothing of the vote itself. */
  | (ShareVoteHead & { state: 'under_review' })
  /** Worked out from a result, so no record names it (D-1138). */
  | { state: 'not_recorded' }
  | (ShareVoteHead & {
      state: 'shown';
      option: MemberVoteOption;
      date: string;
      body: string;
      measure: { key: string; slug: string; identifier: string; title: string };
      motion: string;
      yesMeant: 'stopped_measure' | 'procedure' | null;
      /** True when a yes is a yes on the measure itself. */
      onMeasure: boolean;
      result: string | null;
      sourceUrl: string | null;
      checkedAt: Date;
    });

type VoteDbRow = {
  key: string;
  person_id: string;
  person_key: string;
  person_slug: string;
  voter_key: string;
  option: MemberVoteOption;
  named: boolean;
  roll_call_key: string;
  body_id: string;
  body_name: string;
  scope: string;
  stage: 'off' | 'listed' | 'directed';
  audit_status: string;
  vote_date: string;
  kind: RollCallKind;
  yes_relation: 'for_measure' | 'stopped_measure' | 'none';
  motion_text: string;
  result: string;
  source_url: string;
  checked_at: Date | string;
  measure_key: string;
  measure_slug: string;
  identifier: string;
  title: string;
  titled: boolean;
  /** The first topic that lists the measure; null where none does. */
  issue_id: string | null;
};

type ParsedRef = { key: string; personId: string | null; rollCallKey: string; personKey: string };

function parseRef(ref: ShareVoteRef): ParsedRef | null {
  const parts = parseMemberVoteKey(ref.key) ?? parseLocalMemberVoteKey(ref.key);
  return parts === null ? null : { ...ref, ...parts };
}

/**
 * The votes and their people. A merged person is followed to who stands for them now; the vote may
 * still be stored under the earlier one until the next load, so either row counts, the survivor's
 * first.
 */
async function readVotes(tx: Db | Tx, refs: readonly ParsedRef[]): Promise<VoteDbRow[]> {
  // index: people_pkey, people_source_key_key, roll_calls_source_key_key, member_votes primary key,
  // record_bodies_pkey, measures_pkey, measure_labels_measure
  return tx.execute<VoteDbRow>(
    sql`with recursive refs as (
          select * from unnest(${sql.param(refs.map((ref) => ref.key))}::text[],
                               ${sql.param(refs.map((ref) => ref.personId))}::uuid[],
                               ${sql.param(refs.map((ref) => ref.rollCallKey))}::text[],
                               ${sql.param(refs.map((ref) => ref.personKey))}::text[])
            as r(key, person_id, roll_call_key, person_key)
        ),
        chain as (
          select r.key, p.id, p.source_key, p.slug, p.merged_into, 0 as hops
          from refs r
          join people p on p.id = coalesce(r.person_id,
                                           (select k.id from people k where k.source_key = r.person_key))
          union all
          select c.key, p.id, p.source_key, p.slug, p.merged_into, c.hops + 1
          from chain c join people p on p.id = c.merged_into
          where c.hops < ${MAX_MERGE_HOPS}
        )
        select r.key, s.id as person_id, s.source_key as person_key, s.slug as person_slug,
               v.voter_key, v.option, v.named, rc.source_key as roll_call_key, rc.body_id,
               b.name as body_name, b.scope, b.stage, b.audit_status, rc.vote_date::text as vote_date,
               rc.kind, rc.yes_relation, rc.motion_text, rc.result, rc.source_url, rc.checked_at,
               m.source_key as measure_key, m.slug as measure_slug, m.identifier, m.title,
               ${readableTitleSql('m')} as titled,
               (select l.issue_id from measure_labels l join issues i on i.id = l.issue_id
                where l.measure_id = m.id and l.status <> 'withdrawn' and l.method <> 'title_only'
                order by i.sort, l.source_key limit 1) as issue_id
        from refs r
        join chain s on s.key = r.key and s.merged_into is null
        join roll_calls rc on rc.source_key = r.roll_call_key
        join record_bodies b on b.id = rc.body_id and b.retired_at is null
        join measures m on m.id = rc.measure_id
        join lateral (
          select c.source_key as voter_key, mv.option, ${recordedVoteSql('mv', 'rc')} as named
          from chain c join member_votes mv on mv.roll_call_id = rc.id and mv.person_id = c.id
          where c.key = r.key
          order by c.hops desc limit 1
        ) v on true`,
    'objects',
  );
}

/**
 * What the shared votes say now, by the key each was shared under. A key nobody made, a vote whose
 * list does not show and one that left the record have no entry. No statement while `records_on` is
 * off or for no key.
 */
export async function shareVoteFacts(
  tx: Db | Tx,
  ctx: RecordContext,
  refs: readonly ShareVoteRef[],
): Promise<Map<string, ShareVoteFact>> {
  const facts = new Map<string, ShareVoteFact>();
  const parsed = [...new Map(refs.map((ref) => [ref.key, ref])).values()].flatMap(
    (ref) => parseRef(ref) ?? [],
  );
  if (!ctx.switches.recordsOn || parsed.length === 0) {
    return facts;
  }
  const rows = await readVotes(tx, parsed);
  if (rows.length === 0) {
    return facts;
  }
  const sections = await recordSectionsOf(
    tx,
    ctx,
    rows.map((row) => row.person_id),
  );
  // A hold or a correction placed before a merge names the vote by the earlier person's key.
  const keysOf = (row: VoteDbRow): string[] => [
    voteKeyOf(row.roll_call_key, row.person_key),
    voteKeyOf(row.roll_call_key, row.voter_key),
  ];
  const changes = await loadRecordChanges(tx, {
    measureKeys: rows.map((row) => row.measure_key),
    memberVoteKeys: rows.flatMap(keysOf),
    claimKeys: [],
    personKeys: [],
    quoteKeys: [],
  });
  for (const row of rows) {
    const section = sections.get(row.person_id);
    // A vote is listed under its topic, or with a readable title among all votes (E-REC-16); one
    // worked out from the result is under no topic.
    const issueId = row.named ? row.issue_id : null;
    if (
      section === undefined ||
      (issueId === null && !row.titled) ||
      bodyStageShown(ctx, {
        scope: row.scope,
        stage: row.stage,
        auditStatus: row.audit_status,
      }) === 'off' ||
      !voteInSection(section, { bodyId: row.body_id, voteDate: row.vote_date })
    ) {
      continue;
    }
    const keys = keysOf(row);
    const key = voteKeyOf(row.roll_call_key, row.person_key);
    const head: ShareVoteHead = {
      personId: row.person_id,
      key,
      href: itemUrl({
        targetType: 'member_vote',
        targetKey: key,
        personSlug: row.person_slug,
        committeeFecId: null,
        issueId,
      }),
    };
    const override = keys
      .map((each) => changes.voteOverrides.get(each))
      .find((each) => each !== undefined);
    if (
      keys.some((each) => changes.heldMemberVotes.has(each)) ||
      changes.heldMeasures.has(row.measure_key) ||
      override?.action === 'withdraw'
    ) {
      facts.set(row.key, { ...head, state: 'under_review' });
      continue;
    }
    // An option a correction sets rests on a source, and is no longer worked out.
    if (!row.named && override === undefined) {
      facts.set(row.key, { state: 'not_recorded' });
      continue;
    }
    const yesMeant =
      row.yes_relation === 'stopped_measure'
        ? 'stopped_measure'
        : row.kind === 'procedure' || row.kind === 'special_rule'
          ? 'procedure'
          : null;
    facts.set(row.key, {
      ...head,
      state: 'shown',
      option: override?.action === 'set' ? override.option : row.option,
      date: row.vote_date,
      body: row.body_name,
      measure: {
        key: row.measure_key,
        slug: row.measure_slug,
        identifier: row.identifier,
        title: row.title,
      },
      motion: row.motion_text,
      yesMeant,
      onMeasure: yesMeant === null && (row.kind === 'passage' || row.kind === 'fast_track'),
      result: row.result.trim() === '' ? null : row.result,
      sourceUrl: httpsOrNull(row.source_url),
      checkedAt: new Date(row.checked_at),
    });
  }
  return facts;
}
