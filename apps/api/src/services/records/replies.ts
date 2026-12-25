import type { FlagsAhead, Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import type { PersonReply } from '@citizenrun/shared';
import { recordShownForScope, replyShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { matchKeywordLists } from '../moderation/text-gate.ts';
import { resolvePerson } from '../people/resolve-person.ts';
import { resolveRecordContext } from './context.ts';
import { ownScopeOf, resolveRecordSection } from './section-gate.ts';

// The right of reply (E-REC-09, E-REC-10; INV-85, INV-89): the claimed owner's plain-text reply on
// one topic. A reply raises no notification, feed event or job, and no ranking, search or card
// reads it. Its text is never logged or put in an error.

export type ReplyResult =
  | { ok: true; reply: PersonReply }
  | {
      ok: false;
      status: 403 | 404 | 422;
      code: 'forbidden' | 'candidate_tools_off' | 'not_found' | 'text_not_allowed';
    };

const NOT_FOUND = { ok: false, status: 404, code: 'not_found' } as const;
const FORBIDDEN = { ok: false, status: 403, code: 'forbidden' } as const;

type ReplyDbRow = { issue_id: string; body: string; updated_at: string | Date };

/** True when the issue is a row of `issues`; any of them may hold a reply, record or not. */
async function issueExists(tx: Tx, issueId: string): Promise<boolean> {
  // index: issues_pkey
  const [row] = await tx.execute<{ found: boolean }>(
    sql`select exists (select 1 from issues where id = ${issueId}) as found`,
    'objects',
  );
  return row?.found === true;
}

/** Whether the person's tools state has candidate tools on; no tools state is off. */
async function candidateToolsOn(flags: FlagsAhead, toolsState: string | null): Promise<boolean> {
  if (toolsState === null) {
    return false;
  }
  const rule = await flags.stateRule(toolsState);
  return rule?.candidateTools === true;
}

/** What putPersonReply reads on the pool, so it is read before the caller's transaction opens. */
export type ReplyAhead = { ctx: RecordContext; flags: FlagsAhead };

/** Reads the record context and the state rules for putPersonReply; call it outside a transaction. */
export async function readReplyAhead(deps: Deps, now: Date): Promise<ReplyAhead> {
  const [ctx, flags] = await Promise.all([
    resolveRecordContext(deps, now),
    flagsOf(deps).readAhead(),
  ]);
  return { ctx, flags };
}

/**
 * E-REC-09: the claimed owner writes or replaces the reply on one topic, behind the Record
 * section and the tools state's `candidate_tools`, through the keyword filter. `text` is the
 * validated, trimmed body.
 */
export async function putPersonReply(
  tx: Tx,
  { ctx, flags }: ReplyAhead,
  input: { viewerId: string; personId: string; issueId: string; text: string; now: Date },
): Promise<ReplyResult> {
  // L-person-resolve inside: unknown and roster-only are not found, a merged id is its survivor.
  const section = await resolveRecordSection(tx, ctx, input.personId);
  // The seat's or candidacy's own scope decides the reply; an earlier office opens none.
  if (
    section === 'not_found' ||
    !recordShownForScope(ctx, ownScopeOf(section)) ||
    !(await issueExists(tx, input.issueId))
  ) {
    return NOT_FOUND;
  }
  if (section.person.claimedBy !== input.viewerId) {
    return FORBIDDEN;
  }
  const toolsOn = await candidateToolsOn(flags, section.person.toolsState);
  if (!replyShown(ctx, ownScopeOf(section), toolsOn)) {
    return { ok: false, status: 403, code: 'candidate_tools_off' };
  }
  // L-text-gate: a keyword hit refuses, and nothing is stored; no held state, no AI call (PC12C-41).
  if (matchKeywordLists(input.text) !== null) {
    return { ok: false, status: 422, code: 'text_not_allowed' };
  }
  // T-person_replies; one row per person and issue.
  // index: person_replies_person_issue_key
  const [row] = await tx.execute<ReplyDbRow>(
    sql`insert into person_replies (id, person_id, issue_id, author_id, body, updated_at)
        values (${newId()}::uuid, ${section.person.id}::uuid, ${input.issueId},
                ${input.viewerId}::uuid, ${input.text}, ${input.now.toISOString()}::timestamptz)
        on conflict (person_id, issue_id) do update
          set author_id = excluded.author_id, body = excluded.body, updated_at = excluded.updated_at
        returning issue_id, body, updated_at`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('The reply upsert returned no row.');
  }
  return {
    ok: true,
    reply: {
      issueId: row.issue_id,
      text: row.body,
      updatedAt: new Date(row.updated_at).toISOString(),
    },
  };
}

/**
 * E-REC-10: the claimed owner removes the reply on one topic. It reads no switch or state flag, so
 * the owner can always remove a reply; a missing reply is removed already. An admin who is not the
 * claimed owner is any other viewer here (D-801).
 */
export async function deletePersonReply(
  tx: Tx,
  _deps: Deps,
  input: { viewer: Viewer; personId: string; issueId: string; now: Date },
): Promise<{ ok: true } | { ok: false; status: 403 | 404; code: 'forbidden' | 'not_found' }> {
  const person = await resolvePerson(tx, input.personId);
  if (person === null) {
    return NOT_FOUND;
  }
  // index: people_pkey
  const [owner] = await tx.execute<{ claimed_by: string | null }>(
    sql`select claimed_by from people where id = ${person.id}::uuid`,
    'objects',
  );
  if (owner?.claimed_by !== input.viewer.userId) {
    return FORBIDDEN;
  }
  // index: person_replies_person_issue_key
  await tx.execute(
    sql`delete from person_replies
        where person_id = ${person.id}::uuid and issue_id = ${input.issueId}
        returning id`,
  );
  return { ok: true };
}
