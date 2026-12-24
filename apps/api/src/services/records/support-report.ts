import type { Tx } from '@citizenrun/db';
import { MONEY_TARGET_TYPES, newId } from '@citizenrun/shared';
import type { RecordTargetType } from '@citizenrun/shared';
import { fundingShown, reasonsFor } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { resolveRecordContext } from './context.ts';
import { insertReportAndHold, prepareReport } from './create-report.ts';
import { resolveItemUrl } from './targets.ts';

// The `/support` form's `money` and `record` kinds (E-WEB-31, D-586): a sourced dispute from an
// official, a candidate or a committee without an account. Its limits are the form's and the
// per-sender one, shared by both kinds; no account age or user limit applies. The item link is
// parsed as text against PUBLIC_URL and the cited link is checked as text: neither is ever fetched
// or logged (INV-88).

export type SupportKind = 'money' | 'record';

/** What the form resolves before its transaction and hands on unread. */
export type SupportContext = RecordContext;

export type SupportItemInput = {
  kind: SupportKind;
  fullName: string;
  contact: string;
  description: string;
  itemUrl: string;
  sourceUrl: string;
};

export type SupportItemResult =
  | { ok: true; number: number }
  | { ok: false; field: 'itemUrl' | 'sourceUrl'; errorKey: string }
  | { ok: false; limited: true; retryAfterSeconds: number }
  | { ok: false; duplicateOf: number };

/** The per-sender limit of the money and record kinds together. */
const REQUESTS_PER_SENDER_DAY = 10;
const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;
/** L-public-forms: a resubmission within this window returns the earlier number. */
const DUPLICATE_WINDOW_MS = 10 * 60 * SECOND_MS;
const FEDERAL = 'federal';
const ITEM_URL_ERROR = 'common:legalPages.fieldErrorItemUrl';
const SOURCE_URL_ERROR = 'common:legalPages.fieldErrorSourceUrl';
const SOURCE_NOT_OFFICIAL_ERROR = 'errors:source_not_official';
const MEASURE_RECENTLY_REVIEWED_ERROR = 'errors:measure_recently_reviewed';

/** The targets a `record` request may name; a `money` request names a money target. */
const RECORD_KIND_TARGETS: ReadonlySet<RecordTargetType> = new Set<RecordTargetType>([
  'member_vote',
  'measure_label',
  'claim',
  'person_quote',
  'topic_line',
  'entity_topic_link',
]);
const MONEY_KIND_TARGETS: ReadonlySet<RecordTargetType> = new Set<RecordTargetType>(
  MONEY_TARGET_TYPES,
);

const ITEM_ERROR = { ok: false, field: 'itemUrl', errorKey: ITEM_URL_ERROR } as const;

function kindTakes(kind: SupportKind, targetType: RecordTargetType): boolean {
  return (kind === 'money' ? MONEY_KIND_TARGETS : RECORD_KIND_TARGETS).has(targetType);
}

function sourceErrorKey(
  code: 'link_invalid' | 'source_not_official' | 'measure_recently_reviewed',
) {
  if (code === 'link_invalid') {
    return SOURCE_URL_ERROR;
  }
  return code === 'source_not_official'
    ? SOURCE_NOT_OFFICIAL_ERROR
    : MEASURE_RECENTLY_REVIEWED_ERROR;
}

/** The kinds `ctx` offers: money while funding shows (M14), record while records_on is on. */
export function supportKindsOf(ctx: RecordContext): { money: boolean; record: boolean } {
  return { money: fundingShown(ctx, FEDERAL), record: ctx.switches.recordsOn };
}

/** Which of the two kinds the form offers now. */
export async function supportKindsShown(
  deps: Deps,
  now: Date,
): Promise<{ money: boolean; record: boolean }> {
  return supportKindsOf(await resolveRecordContext(deps, now));
}

/**
 * The money and record kinds' part of `POST /support`, after the form's own checks of
 * L-public-forms: the kind's switch, the per-sender limit, the duplicate check, the item, the cited
 * source, then the request, its report and the hold, and the day's counter, all in the caller's
 * transaction. The caller resolves `ctx` before it opens that transaction: resolving it reads
 * through the pool, and a transaction that waits for a second connection can wait for ever.
 */
export async function createSupportItemRequest(
  tx: Tx,
  deps: Deps,
  ctx: RecordContext,
  input: SupportItemInput,
  now: Date,
): Promise<SupportItemResult> {
  if (!supportKindsOf(ctx)[input.kind]) {
    return ITEM_ERROR;
  }

  // One limit for both kinds: counting each apart would let a sender file twice as many.
  const dayAgo = new Date(now.getTime() - DAY_MS).toISOString();
  const [sent] = await tx.execute<{ n: number; oldest: number | null }>(
    sql`select count(*)::int as n, (extract(epoch from min(received_at)) * 1000)::float8 as oldest
        from removal_requests
        where kind in ('money', 'record') and lower(requester_contact) = lower(${input.contact})
          and received_at > ${dayAgo}::timestamptz`,
    'objects',
  );
  if (sent !== undefined && sent.n >= REQUESTS_PER_SENDER_DAY && sent.oldest !== null) {
    const waitMs = sent.oldest + DAY_MS - now.getTime();
    return {
      ok: false,
      limited: true,
      retryAfterSeconds: Math.max(1, Math.ceil(waitMs / SECOND_MS)),
    };
  }

  const [earlier] = await tx.execute<{ number: string | number }>(
    sql`select number from removal_requests
        where kind = ${input.kind} and lower(requester_contact) = lower(${input.contact})
          and target_url = ${input.itemUrl}
          and received_at > ${new Date(now.getTime() - DUPLICATE_WINDOW_MS).toISOString()}::timestamptz
        order by received_at desc, number desc
        limit 1`,
    'objects',
  );
  if (earlier !== undefined) {
    return { ok: false, duplicateOf: Number(earlier.number) };
  }

  const target = await resolveItemUrl(tx, ctx, input.itemUrl, deps.env.PUBLIC_URL);
  if (target === null || !target.shows || !kindTakes(input.kind, target.targetType)) {
    return ITEM_ERROR;
  }
  // The form has no reason field: the first reason the target takes is stored.
  const reason = reasonsFor(target.targetType)[0];
  if (reason === undefined) {
    return ITEM_ERROR;
  }
  // A claim's item names no measure, so a claim request queues and holds nothing.
  const prepared = await prepareReport(tx, {
    target,
    reason,
    sourceUrl: input.sourceUrl,
    measureKey: null,
    now,
  });
  if (!prepared.ok) {
    return { ok: false, field: 'sourceUrl', errorKey: sourceErrorKey(prepared.code) };
  }

  const requestId = newId();
  const reportId = newId();
  // T-removal_requests: the request points at its report; the report points back.
  const [request] = await tx.execute<{ number: string | number }>(
    sql`insert into removal_requests (
          id, kind, requester_name, requester_contact, target_url, description, statement,
          target_type, target_id, status, received_at, due_at)
        values (
          ${requestId}::uuid, ${input.kind}, ${input.fullName}, ${input.contact}, ${input.itemUrl},
          ${input.description}, null, 'record_report', ${reportId}::uuid, 'open',
          ${now.toISOString()}::timestamptz, ${prepared.report.dueAt.toISOString()}::timestamptz)
        returning number`,
    'objects',
  );
  if (request === undefined) {
    throw new Error('The request insert returned no row.');
  }
  await insertReportAndHold(tx, {
    id: reportId,
    channel: 'support_form',
    reporterId: null,
    removalRequestId: requestId,
    target,
    reason,
    note: null,
    report: prepared.report,
  });
  // T-usage_counters: the forms' daily ceiling (L-public-forms).
  await tx.execute(
    sql`insert into usage_counters (name, period, count)
        values ('removal.public.day', ${now.toISOString().slice(0, 10)}, 1)
        on conflict (name, period) do update set count = usage_counters.count + excluded.count`,
  );
  return { ok: true, number: Number(request.number) };
}

/** The money-kind input under its first name, kept for its callers. */
export type SupportMoneyInput = Omit<SupportItemInput, 'kind'>;
/** The result under its first name, kept for its callers. */
export type SupportMoneyResult = SupportItemResult;

/** The money kind of `createSupportItemRequest`, kept for its money-only callers. */
export function createSupportMoneyRequest(
  tx: Tx,
  deps: Deps,
  ctx: RecordContext,
  input: SupportMoneyInput,
  now: Date,
): Promise<SupportItemResult> {
  return createSupportItemRequest(tx, deps, ctx, { ...input, kind: 'money' }, now);
}
