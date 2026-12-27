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
import { chooseOneRow, voteKeyOf } from './votes.ts';
import type { LabelChoice } from './votes.ts';

// The votes that shares name (D-1160), under the rules of the Record section: the same switches,
// scopes, stages, holds and corrections decide what a share may say. A whole page of shares is read
// in a fixed number of statements, and holds are read on every request (PC12C-01).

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
      /** Null where the record names no body. */
      body: string | null;
      measure: { key: string; slug: string; identifier: string; title: string | null };
      /** The topic the list of all votes shows the vote under (E-REC-16). */
      issueId: string | null;
      motion: string;
      yesMeant: 'stopped_measure' | 'procedure' | null;
      /** True when the vote is known to have been on a motion or an amendment, not on the measure. */
      onMotion: boolean;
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
  roll_call_id: string;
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
};

/** The kinds whose yes is no yes on the measure itself. An unknown kind says nothing either way. */
const MOTION_KINDS: ReadonlySet<RollCallKind> = new Set<RollCallKind>([
  'procedure',
  'special_rule',
  'amendment',
  'killing',
]);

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
  // record_bodies_pkey, measures_pkey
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
               v.voter_key, v.option, v.named, rc.id as roll_call_id, rc.source_key as roll_call_key, rc.body_id,
               b.name as body_name, b.scope, b.stage, b.audit_status, rc.vote_date::text as vote_date,
               rc.kind, rc.yes_relation, rc.motion_text, rc.result, rc.source_url, rc.checked_at,
               m.source_key as measure_key, m.slug as measure_slug, m.identifier, m.title,
               ${readableTitleSql('m')} as titled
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
 * The topic each roll call is listed under, by its id: the labels a topic lists (E-REC-02), and of
 * them the one the list of all votes shows (chooseOneRow).
 */
async function topicsOf(tx: Db | Tx, rollCallIds: readonly string[]): Promise<Map<string, string>> {
  // index: roll_calls_pkey, measure_labels_measure, measure_versions_pkey, issue_families_pkey
  const labels = await tx.execute<LabelChoice>(
    sql`select rc.id as "rollCallId", rc.source_key as "rollCallKey",
               rc.vote_date::text as "voteDate", rc.measure_version_id as "votedVersionId",
               l.issue_id as "issueId", l.id as "labelId", l.measure_version_id as "labelVersionId",
               v.version_date::text as "labelVersionDate", v.version_code as "labelVersionCode",
               f.sort as "familySort"
        from roll_calls rc
        join measure_labels l on l.measure_id = rc.measure_id
          and l.status in ('tagged', 'audited') and l.method <> 'title_only'
        join measure_versions v on v.id = l.measure_version_id
        left join issue_families f on f.id = l.family_id
        where rc.id = any(${sql.param([...new Set(rollCallIds)])}::uuid[])`,
    'objects',
  );
  return new Map([...chooseOneRow(labels)].map(([id, label]) => [id, label.issueId]));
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
  const topics = await topicsOf(
    tx,
    rows.map((row) => row.roll_call_id),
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
    const issueId = row.named ? (topics.get(row.roll_call_id) ?? null) : null;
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
      body: row.body_name.trim() === '' ? null : row.body_name,
      measure: {
        key: row.measure_key,
        slug: row.measure_slug,
        identifier: row.identifier,
        title: row.titled ? row.title : null,
      },
      // A label that was withdrawn since names no topic any more.
      issueId: changes.labelOverrides.get(row.measure_key)?.action === 'withdraw' ? null : issueId,
      motion: row.motion_text,
      yesMeant,
      onMotion: yesMeant !== null || MOTION_KINDS.has(row.kind),
      result: row.result.trim() === '' ? null : row.result,
      sourceUrl: httpsOrNull(row.source_url),
      checkedAt: new Date(row.checked_at),
    });
  }
  return facts;
}
