import type { Tx } from '@citizenrun/db';
import { activeHoldOn } from '@citizenrun/db/records';
import { ApiError, isFirstDay, newId, parseSafeUrl, uuidFloor } from '@citizenrun/shared';
import type {
  RecordReportCreated,
  RecordReportInput,
  RecordReportReason,
} from '@citizenrun/shared';
import { decideHold, disputeDue, reasonsFor } from '@citizenrun/shared/record';
import type { HoldDecision } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { upcomingElectionsForPeople } from './clock-elections.ts';
import { resolveRecordContext } from './context.ts';
import { resolveMoneyTarget } from './targets.ts';
import type { ResolvedMoneyTarget } from './targets.ts';

// A sourced dispute on a money target (E-REC-05, the /support money kind): the item is held in
// the caller's transaction, its due date is fixed now, and nothing is enqueued. The cited link and
// the note are checked as text, never fetched, and never logged, put in an error or a job (INV-88).

/** The cited link of a dispute: https, no IP literal, no credentials (L-links). */
const CITED_URL_MAX = 200;
/** The daily product limit of reports per user (`record.report`). */
const REPORTS_PER_DAY = 10;
const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;

export type PreparedReport = {
  sourceUrl: string;
  sourceHost: string;
  decision: HoldDecision;
  dueAt: Date;
  electionWindow: boolean;
};

/** The lower-cased host of a URL `parseSafeUrl` returned, read as text (L-links). */
function hostOfSafeUrl(url: string): string {
  const authority = /^https:\/\/([^/?#]*)/.exec(url)?.[1] ?? '';
  return authority.replace(/:\d+$/, '').toLowerCase();
}

/**
 * Checks the cited link, decides the hold and fixes the due date. `link_invalid` when the link is
 * not a safe https link of at most 200 characters; `source_not_official` when its host is not on
 * the target's allow-list.
 */
export async function prepareReport(
  tx: Tx,
  input: {
    target: ResolvedMoneyTarget;
    reason: RecordReportReason;
    sourceUrl: string;
    now: Date;
  },
): Promise<
  { ok: true; report: PreparedReport } | { ok: false; code: 'link_invalid' | 'source_not_official' }
> {
  const { target, reason, now } = input;
  const safe = parseSafeUrl(input.sourceUrl, CITED_URL_MAX);
  if (safe === null) {
    return { ok: false, code: 'link_invalid' };
  }
  const hold = await activeHoldOn(tx, {
    targetType: target.targetType,
    targetKey: target.targetKey,
  });
  const decision = decideHold({
    targetType: target.targetType,
    targetKey: target.targetKey,
    reason,
    sourceUrl: safe.url,
    allowedHosts: target.allowedHosts,
    activeHoldId: hold?.id ?? null,
    // A money target names no measure, so the measure guard never applies to it.
    measureKey: null,
    measureInEvidence: false,
    rejectedSources: [],
  });
  if (decision.kind === 'refuse') {
    // With no measure, the only refusal is source_not_official.
    return { ok: false, code: 'source_not_official' };
  }
  const elections = await upcomingElectionsForPeople(tx, target.clockPersonIds, now);
  const { dueAt, electionWindow } = disputeDue(now, elections);
  return {
    ok: true,
    report: {
      sourceUrl: safe.url,
      sourceHost: hostOfSafeUrl(safe.url),
      decision,
      dueAt,
      electionWindow,
    },
  };
}

/**
 * Writes the report and, for a `hold` decision, its hold, in the caller's transaction. A
 * concurrent report that placed the hold first makes this one join it: a report has no hold
 * column, so nothing more is written. `held` is true for a hold or a join.
 */
export async function insertReportAndHold(
  tx: Tx,
  input: {
    id: string;
    channel: 'app' | 'support_form';
    reporterId: string | null;
    removalRequestId: string | null;
    target: ResolvedMoneyTarget;
    reason: RecordReportReason;
    note: string | null;
    report: PreparedReport;
  },
): Promise<{ held: boolean }> {
  const { target, report } = input;
  // T-record_reports; resolution, source_check and source_official_value stay null.
  await tx.execute(
    sql`insert into record_reports (
          id, reporter_id, channel, removal_request_id, target_type, target_key, target_id,
          person_id, issue_id, measure_id, source_url, source_host, reason, note, status, due_at,
          election_window)
        values (
          ${input.id}::uuid, ${input.reporterId}::uuid, ${input.channel},
          ${input.removalRequestId}::uuid, ${target.targetType}, ${target.targetKey},
          ${target.targetId}::uuid, ${target.personId}::uuid, null, null, ${report.sourceUrl},
          ${report.sourceHost}, ${input.reason}, ${input.note}, 'open', ${report.dueAt.toISOString()}::timestamptz,
          ${report.electionWindow})`,
  );
  const { decision } = report;
  if (decision.kind === 'hold') {
    // index: record_holds_one_target. No row back: a concurrent report placed the hold first.
    await tx.execute(
      sql`insert into record_holds (
            id, report_id, target_type, target_id, person_id, target_key, status, placed_by)
          values (
            ${newId()}::uuid, ${input.id}::uuid, ${decision.holdTargetType}, ${target.targetId}::uuid,
            ${target.personId}::uuid, ${decision.holdTargetKey}, 'active', 'report')
          on conflict (target_type, target_key) where status = 'active' do nothing
          returning id`,
    );
  }
  return { held: decision.kind === 'hold' || decision.kind === 'join' };
}

/** The milliseconds a version 7 uuid holds in its first 48 bits. */
function uuidTimeMs(id: string): number {
  return parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}

/**
 * E-REC-05 for the money targets, after the auth gates: the target, the account's age, the cited
 * link, the daily limit, then the report and its hold, in one transaction.
 */
export async function createAppReport(
  deps: Deps,
  input: { viewer: Viewer; body: RecordReportInput; now: Date },
): Promise<RecordReportCreated> {
  const { viewer, body, now } = input;
  if (!reasonsFor(body.targetType).includes(body.reason)) {
    throw new ApiError('invalid_request', { fields: { reason: 'invalid_value' } });
  }
  const ctx = await resolveRecordContext(deps, now);
  return deps.db.transaction(async (tx) => {
    const target = await resolveMoneyTarget(tx, ctx, {
      targetType: body.targetType,
      targetKey: body.targetKey,
    });
    if (target === null || !target.shows) {
      throw new ApiError('not_found');
    }
    if (isFirstDay(viewer.createdAt, now)) {
      throw new ApiError('account_too_new');
    }
    const prepared = await prepareReport(tx, {
      target,
      reason: body.reason,
      sourceUrl: body.sourceUrl,
      now,
    });
    if (!prepared.ok) {
      const fieldCode = prepared.code === 'link_invalid' ? 'invalid_format' : 'not_allowed';
      throw new ApiError(prepared.code, { fields: { sourceUrl: fieldCode } });
    }
    // Two requests of one user count in turn.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`record_report:${viewer.userId}`}))`,
    );
    // index: record_reports_reporter
    const [counted] = await tx.execute<{ n: number; oldest: string | null }>(
      sql`select count(*)::int as n, min(id::text) as oldest from record_reports
          where reporter_id = ${viewer.userId}::uuid
            and id >= ${uuidFloor(new Date(now.getTime() - DAY_MS))}::uuid`,
      'objects',
    );
    if (counted !== undefined && counted.n >= REPORTS_PER_DAY && counted.oldest !== null) {
      const waitMs = uuidTimeMs(counted.oldest) + DAY_MS - now.getTime();
      throw new ApiError('daily_limit_reached', {
        retryAfterSeconds: Math.max(1, Math.ceil(waitMs / SECOND_MS)),
      });
    }
    const id = newId();
    const note = body.note === null || body.note === undefined ? null : body.note.trim();
    const { held } = await insertReportAndHold(tx, {
      id,
      channel: 'app',
      reporterId: viewer.userId,
      removalRequestId: null,
      target,
      reason: body.reason,
      note: note === '' ? null : note,
      report: prepared.report,
    });
    return { id, held, dueAt: prepared.report.dueAt.toISOString() };
  });
}
