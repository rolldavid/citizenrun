import type { Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { fundingShown, reasonsFor } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { resolveRecordContext } from './context.ts';
import { insertReportAndHold, prepareReport } from './create-report.ts';
import { resolveItemUrl } from './targets.ts';

// The `/support` form's `money` kind (E-WEB-31, D-586): a sourced dispute from an official,
// a candidate or a committee without an account. Its limits are the form's and the per-sender one;
// no account age or user limit applies. The item link is parsed as text against PUBLIC_URL and the
// cited link is checked as text: neither is ever fetched or logged (INV-88).

export type SupportMoneyInput = {
  fullName: string;
  contact: string;
  description: string;
  itemUrl: string;
  sourceUrl: string;
};

export type SupportMoneyResult =
  | { ok: true; number: number }
  | { ok: false; field: 'itemUrl' | 'sourceUrl'; errorKey: string }
  | { ok: false; limited: true; retryAfterSeconds: number }
  | { ok: false; duplicateOf: number };

/** The per-sender limit of the money and record kinds (PC12C-45). */
const REQUESTS_PER_SENDER_DAY = 10;
const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;
/** L-public-forms: a resubmission within this window returns the earlier number. */
const DUPLICATE_WINDOW_MS = 10 * 60 * SECOND_MS;
const FEDERAL = 'federal';
const ITEM_URL_ERROR = 'common:legalPages.fieldErrorItemUrl';
const SOURCE_URL_ERROR = 'common:legalPages.fieldErrorSourceUrl';
const SOURCE_NOT_OFFICIAL_ERROR = 'errors:source_not_official';

/** True while the money kind is offered: Funding shows in the federal scope. */
export async function supportMoneyKindShown(deps: Deps, now: Date): Promise<boolean> {
  return fundingShown(await resolveRecordContext(deps, now), FEDERAL);
}

/**
 * The money kind's part of `POST /support`, after the checks of L-public-forms: the per-sender
 * limit, the duplicate check, the item, the cited source, then the request, its report and the
 * hold, and the day's counter, all in the caller's transaction.
 */
export async function createSupportMoneyRequest(
  tx: Tx,
  deps: Deps,
  input: SupportMoneyInput,
  now: Date,
): Promise<SupportMoneyResult> {
  const dayAgo = new Date(now.getTime() - DAY_MS).toISOString();
  const [sent] = await tx.execute<{ n: number; oldest: number | null }>(
    sql`select count(*)::int as n, (extract(epoch from min(received_at)) * 1000)::float8 as oldest
        from removal_requests
        where kind = 'money' and lower(requester_contact) = lower(${input.contact})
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
        where kind = 'money' and lower(requester_contact) = lower(${input.contact})
          and target_url = ${input.itemUrl}
          and received_at > ${new Date(now.getTime() - DUPLICATE_WINDOW_MS).toISOString()}::timestamptz
        order by received_at desc, number desc
        limit 1`,
    'objects',
  );
  if (earlier !== undefined) {
    return { ok: false, duplicateOf: Number(earlier.number) };
  }

  const ctx = await resolveRecordContext(deps, now);
  const target = await resolveItemUrl(tx, ctx, input.itemUrl, deps.env.PUBLIC_URL);
  if (target === null || !target.shows) {
    return { ok: false, field: 'itemUrl', errorKey: ITEM_URL_ERROR };
  }
  const reason = reasonsFor(target.targetType)[0];
  if (reason === undefined) {
    return { ok: false, field: 'itemUrl', errorKey: ITEM_URL_ERROR };
  }
  const prepared = await prepareReport(tx, {
    target,
    reason,
    sourceUrl: input.sourceUrl,
    now,
  });
  if (!prepared.ok) {
    return {
      ok: false,
      field: 'sourceUrl',
      errorKey: prepared.code === 'link_invalid' ? SOURCE_URL_ERROR : SOURCE_NOT_OFFICIAL_ERROR,
    };
  }

  const requestId = newId();
  const reportId = newId();
  // T-removal_requests: the request points at its report; the report points back.
  const [request] = await tx.execute<{ number: string | number }>(
    sql`insert into removal_requests (
          id, kind, requester_name, requester_contact, target_url, description, statement,
          target_type, target_id, status, received_at, due_at)
        values (
          ${requestId}::uuid, 'money', ${input.fullName}, ${input.contact}, ${input.itemUrl},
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
