import type { Tx } from '@citizenrun/db';
import { activeHoldOn } from '@citizenrun/db/records';
import { ApiError, isFirstDay, newId, parseSafeUrl, uuidFloor } from '@citizenrun/shared';
import type {
  RecordReportCreated,
  RecordReportInput,
  RecordReportReason,
} from '@citizenrun/shared';
import {
  HOLD_GUARD_DAYS,
  decideHold,
  disputeDue,
  normaliseSourceUrl,
  reasonsFor,
} from '@citizenrun/shared/record';
import type { HoldDecision } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { upcomingElectionsForBody, upcomingElectionsForPeople } from './clock-elections.ts';
import { resolveRecordContext } from './context.ts';
import { resolveTarget } from './targets.ts';
import type { ResolvedTarget } from './targets.ts';

// A sourced dispute (E-REC-05, the /support form): the item, or for a label or a claim naming a
// measure of its evidence the measure, is held in the caller's transaction, its due date is fixed
// now, and nothing is enqueued. The cited link, the note and the measure key are checked as text,
// never fetched, and never logged, put in an error or a job (INV-88).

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
  /** The measure the report is about: a label's, a vote's, or the evidence measure a claim names. */
  measureId: string | null;
};

/** The lower-cased host of a URL `parseSafeUrl` returned, read as text (L-links). */
function hostOfSafeUrl(url: string): string {
  const authority = /^https:\/\/([^/?#]*)/.exec(url)?.[1] ?? '';
  return authority.replace(/:\d+$/, '').toLowerCase();
}

/** The measure a report names, and whether a claim's report names a measure of its evidence. */
async function reportMeasure(
  tx: Tx,
  target: ResolvedTarget,
  measureKey: string | null,
): Promise<{ key: string | null; id: string | null; inEvidence: boolean }> {
  if (target.targetType === 'measure_label' || target.targetType === 'member_vote') {
    return { key: target.measureKey, id: target.measureId, inEvidence: false };
  }
  if (target.targetType !== 'claim' || measureKey === null) {
    return { key: null, id: null, inEvidence: false };
  }
  if (!target.evidenceMeasureKeys.includes(measureKey)) {
    return { key: measureKey, id: null, inEvidence: false };
  }
  // index: measures_source_key_key
  const [measure] = await tx.execute<{ id: string }>(
    sql`select id from measures where source_key = ${measureKey}`,
    'objects',
  );
  return { key: measureKey, id: measure?.id ?? null, inEvidence: measure !== undefined };
}

/** The normalised pages of the reports on the measure rejected in the last HOLD_GUARD_DAYS days. */
async function rejectedSourcesOf(tx: Tx, measureId: string, now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - HOLD_GUARD_DAYS * DAY_MS).toISOString();
  // index: record_reports_measure
  const rows = await tx.execute<{ source_url: string }>(
    sql`select source_url from record_reports
        where measure_id = ${measureId}::uuid and status = 'rejected'
          and decided_at > ${since}::timestamptz`,
    'objects',
  );
  return rows.flatMap((row) => {
    const normalised = normaliseSourceUrl(row.source_url);
    return normalised === null ? [] : [normalised];
  });
}

/**
 * Checks the cited link, decides the hold and fixes the due date. `link_invalid` when the link is
 * not a safe https link of at most 200 characters; `source_not_official` when its host is not on
 * the target's allow-list; `measure_recently_reviewed` when a measure hold would cite the page a
 * report on the same measure was rejected for in the last 30 days. `measureKey` is the measure a
 * claim's report names; absent, it is read as null.
 */
export async function prepareReport(
  tx: Tx,
  input: {
    target: ResolvedTarget;
    reason: RecordReportReason;
    sourceUrl: string;
    measureKey?: string | null;
    now: Date;
  },
): Promise<
  | { ok: true; report: PreparedReport }
  | { ok: false; code: 'link_invalid' | 'source_not_official' | 'measure_recently_reviewed' }
> {
  const { target, reason, now } = input;
  const safe = parseSafeUrl(input.sourceUrl, CITED_URL_MAX);
  if (safe === null) {
    return { ok: false, code: 'link_invalid' };
  }
  const measure = await reportMeasure(tx, target, input.measureKey ?? null);
  const measureHold =
    target.targetType === 'measure_label' || (target.targetType === 'claim' && measure.inEvidence);
  // A label hold is per measure, keyed by the measure key; every other hold is on the target.
  const holdTarget =
    measureHold && measure.key !== null
      ? { targetType: 'measure_label', targetKey: measure.key }
      : { targetType: target.targetType, targetKey: target.targetKey };
  const hold = await activeHoldOn(tx, holdTarget);
  const rejectedSources =
    measureHold && hold === null && measure.id !== null
      ? await rejectedSourcesOf(tx, measure.id, now)
      : [];
  const decision = decideHold({
    targetType: target.targetType,
    targetKey: target.targetKey,
    reason,
    sourceUrl: safe.url,
    allowedHosts: target.allowedHosts,
    activeHoldId: hold?.id ?? null,
    measureKey: measure.key,
    measureInEvidence: measure.inEvidence,
    rejectedSources,
  });
  if (decision.kind === 'refuse') {
    return { ok: false, code: decision.code };
  }
  let elections: Array<{ date: string; zone: string | null }>;
  if (target.targetType === 'measure_label') {
    elections =
      target.clockBodyId === null
        ? []
        : await upcomingElectionsForBody(tx, target.clockBodyId, now);
  } else {
    elections = await upcomingElectionsForPeople(tx, target.clockPersonIds, now);
  }
  const { dueAt, electionWindow } = disputeDue(now, elections);
  return {
    ok: true,
    report: {
      sourceUrl: safe.url,
      sourceHost: hostOfSafeUrl(safe.url),
      decision,
      dueAt,
      electionWindow,
      measureId: measure.id,
    },
  };
}

type HoldColumns = {
  targetId: string | null;
  personId: string | null;
  issueId: string | null;
  measureId: string | null;
};

/** The target columns of the hold a decision places (12a T-record_holds). */
function holdColumns(
  target: ResolvedTarget,
  holdTargetType: string,
  measureId: string | null,
): HoldColumns {
  if (holdTargetType === 'measure_label') {
    return { targetId: measureId, personId: null, issueId: null, measureId };
  }
  if (target.targetType === 'member_vote') {
    return { targetId: target.targetId, personId: target.personId, issueId: null, measureId };
  }
  if (target.targetType === 'topic_line') {
    return { targetId: null, personId: target.personId, issueId: target.issueId, measureId: null };
  }
  if (target.targetType === 'entity_topic_link') {
    return { targetId: target.targetId, personId: null, issueId: target.issueId, measureId: null };
  }
  // Every other target as the money targets hold it: its row and its person.
  return { targetId: target.targetId, personId: target.personId, issueId: null, measureId: null };
}

/**
 * Writes the report and, for a `hold` decision, its hold, in the caller's transaction. A
 * concurrent report that placed the hold first makes this one join it: the hold insert does
 * nothing on either one-hold index (one per target, one per measure), and a report has no hold
 * column, so nothing more is written. `held` is true for a hold or a join.
 */
export async function insertReportAndHold(
  tx: Tx,
  input: {
    id: string;
    channel: 'app' | 'support_form';
    reporterId: string | null;
    removalRequestId: string | null;
    target: ResolvedTarget;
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
          ${target.targetId}::uuid, ${target.personId}::uuid, ${target.issueId},
          ${report.measureId}::uuid, ${report.sourceUrl}, ${report.sourceHost}, ${input.reason},
          ${input.note}, 'open', ${report.dueAt.toISOString()}::timestamptz,
          ${report.electionWindow})`,
  );
  const { decision } = report;
  if (decision.kind === 'hold') {
    const columns = holdColumns(target, decision.holdTargetType, report.measureId);
    // index: record_holds_one_target, record_holds_one_measure. With no conflict target, a race on
    // either index turns this hold into a join.
    await tx.execute(
      sql`insert into record_holds (
            id, report_id, target_type, target_id, person_id, issue_id, measure_id, target_key,
            status, placed_by)
          values (
            ${newId()}::uuid, ${input.id}::uuid, ${decision.holdTargetType},
            ${columns.targetId}::uuid, ${columns.personId}::uuid, ${columns.issueId},
            ${columns.measureId}::uuid, ${decision.holdTargetKey}, 'active', 'report')
          on conflict do nothing`,
    );
  }
  return { held: decision.kind === 'hold' || decision.kind === 'join' };
}

/** The milliseconds a version 7 uuid holds in its first 48 bits. */
function uuidTimeMs(id: string): number {
  return parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}

/**
 * E-REC-05 for every target type, after the auth gates: the target, the account's age, the cited
 * link with the measure guard, the daily limit, then the report and its hold, in one transaction.
 * `measureKey` names a measure of a claim's evidence and is refused on any other target.
 */
export async function createAppReport(
  deps: Deps,
  input: { viewer: Viewer; body: RecordReportInput; now: Date },
): Promise<RecordReportCreated> {
  const { viewer, body, now } = input;
  if (!reasonsFor(body.targetType).includes(body.reason)) {
    throw new ApiError('invalid_request', { fields: { reason: 'invalid_value' } });
  }
  const measureKey = body.measureKey ?? null;
  if (measureKey !== null && body.targetType !== 'claim') {
    throw new ApiError('invalid_request', { fields: { measureKey: 'not_allowed' } });
  }
  const ctx = await resolveRecordContext(deps, now);
  return deps.db.transaction(async (tx) => {
    const target = await resolveTarget(tx, ctx, {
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
      measureKey,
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
