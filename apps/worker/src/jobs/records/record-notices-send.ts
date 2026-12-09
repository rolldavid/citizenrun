import { gunzipSync } from 'node:zlib';
import { BRAND, createI18n, newId } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { basisLine, basisOf } from '@citizenrun/shared/funding';
import { RecordNoticeContactRowSchema } from '@citizenrun/shared/kinds';
import type { RecordNoticeContactRow } from '@citizenrun/shared/kinds';
import { renderLine } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { TFunction } from '../../lib/email/ops-alert.ts';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, getObjectBytes, headObject } from '../../lib/bucket-ops.ts';
import { renderLayout, renderLayoutText } from '../../lib/email/layout.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-record-notices.send (CTL-106, CTL-107; D-588): built and idle. Only an admin's start
// (E-RADM-12) enqueues it, and no run is started by default. It is the one job that reads
// `notices-private/` (INV-86): an address lives in this job's memory for one send and is never in a
// table, a log line, a payload or an error.

type Payload = JobPayload<'record-notices.send'>;
type Kind = Payload['kind'];

/** Where the pipeline's private notice list of a run lives in the `data` bucket. */
export const NOTICES_PRIVATE_PREFIX = 'notices-private/';

/** `notices-private/<kind>/<listRunId>.ndjson.gz`, the list one notice run reads. */
export function noticeListKey(kind: Kind, listRunId: string): string {
  return `${NOTICES_PRIVATE_PREFIX}${kind}/${listRunId}.ndjson.gz`;
}

// A notice list holds one line per member, clerk or committee: far below this.
const NOTICE_LIST_MAX_BYTES = 20_000_000;
// The rows sent between heartbeats.
const TOUCH_EVERY = 25;

/** What one kept line resolves to: the row's columns and, for an email, the address and text. */
type KeptLine = {
  line: number;
  addressee: RecordNoticeContactRow['addressee'];
  delivery: RecordNoticeContactRow['delivery'];
  personId: string | null;
  entityId: string | null;
  issueId: string | null;
  /** The address, held for this run's sends only; null unless the delivery is `email`. */
  email: string | null;
  /** The committee notice's values; null for a go-live line. */
  committee: { committee: string; topicName: string; basisSentence: string } | null;
};

type Resolved = {
  bodyId: string | null;
  bodyName: string | null;
  kept: KeptLine[];
  skipped: number;
};

// The brand's public support address (03e section 9.9): null until the owner gives it.
function supportAddress(): string | null {
  return BRAND.contacts.supportEmail;
}

// One instance per process, made on first use: importing this file starts nothing.
let i18n: ReturnType<typeof createI18n> | null = null;

// The notices are written in English, the same text for every recipient of a run (12c 5.6).
function english(): TFunction {
  i18n ??= createI18n({ lng: 'en' });
  return i18n.getFixedT('en');
}

/** The list's lines, each parsed strictly; a line that fails is named by its number only. */
function parseList(bytes: Uint8Array): RecordNoticeContactRow[] {
  let text: string;
  try {
    text = gunzipSync(bytes).toString('utf8');
  } catch {
    throw new PermanentJobError('The notice list is not a gzip file.');
  }
  const rows: RecordNoticeContactRow[] = [];
  const lines = text.split('\n');
  for (const [index, raw] of lines.entries()) {
    if (raw.trim() === '') {
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
    const parsed = RecordNoticeContactRowSchema.safeParse(value);
    if (!parsed.success) {
      throw new PermanentJobError(`Line ${String(index + 1)} of the notice list does not parse.`);
    }
    rows.push(parsed.data);
  }
  return rows;
}

function keptLine(
  row: RecordNoticeContactRow,
): Omit<KeptLine, 'personId' | 'entityId' | 'issueId' | 'committee'> {
  return {
    line: row.line,
    addressee: row.addressee,
    delivery: row.delivery,
    email: row.delivery === 'email' ? row.email : null,
  };
}

// A go-live run keeps the current members of the body and its first clerk line.
async function resolveGoLive(
  ctx: JobContext,
  payload: Payload,
  rows: readonly RecordNoticeContactRow[],
): Promise<Resolved | null> {
  if (payload.bodyKey === null) {
    return null;
  }
  // index: record_bodies_source_key_key
  const [body] = await ctx.db.execute<{ id: string; name: string }>(
    sql`select id::text as id, name from record_bodies where source_key = ${payload.bodyKey}`,
    'objects',
  );
  if (body === undefined) {
    return null;
  }
  const memberKeys = [
    ...new Set(
      rows.flatMap((row) =>
        row.addressee === 'member' && row.person_key !== null ? [row.person_key] : [],
      ),
    ),
  ];
  const current = new Map<string, string>();
  if (memberKeys.length > 0) {
    // index: people_source_key_key, record_body_members_body_person_key
    const found = await ctx.db.execute<{ source_key: string; id: string }>(
      sql`select p.source_key, p.id::text as id
          from people p
          join record_body_members m on m.person_id = p.id
          where m.body_id = ${body.id}::uuid and m.is_current
            and p.source_key = any(${sql.param(memberKeys)}::text[])`,
      'objects',
    );
    for (const person of found) {
      current.set(person.source_key, person.id);
    }
  }
  const clerk = rows
    .filter((row) => row.addressee === 'clerk')
    .reduce<RecordNoticeContactRow | null>(
      (first, row) => (first === null || row.line < first.line ? row : first),
      null,
    );
  const kept: KeptLine[] = [];
  for (const row of rows) {
    const personId = row.person_key === null ? undefined : current.get(row.person_key);
    if (row.addressee === 'member' && personId !== undefined) {
      kept.push({ ...keptLine(row), personId, entityId: null, issueId: null, committee: null });
    } else if (row === clerk) {
      kept.push({
        ...keptLine(row),
        personId: null,
        entityId: null,
        issueId: null,
        committee: null,
      });
    }
  }
  return { bodyId: body.id, bodyName: body.name, kept, skipped: rows.length - kept.length };
}

type Placement = {
  entity_key: string;
  issue_id: string;
  entity_id: string;
  committee: string;
  status: string;
  basis: string | null;
  term: string | null;
  quote: string | null;
  quote_url: string | null;
  quote_read_on: string | null;
  connected_org_name: string | null;
  topic_name: string | null;
};

// The committee's basis sentence, or null when the stored placement cannot give one.
function basisSentence(placement: Placement, t: TFunction): string | null {
  try {
    const basis = basisOf({
      status: placement.status,
      basis: placement.basis,
      term: placement.term,
      quote: placement.quote,
      quoteUrl: placement.quote_url,
      quoteReadOn: placement.quote_read_on,
      connectedOrgName: placement.connected_org_name,
    });
    return basis === null ? null : renderLine(basisLine(basis), t);
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }
    throw error;
  }
}

// A committee run keeps the committees whose placement on the line's issue is listed.
async function resolveCommittees(
  ctx: JobContext,
  rows: readonly RecordNoticeContactRow[],
  t: TFunction,
): Promise<Resolved> {
  const wanted = rows.flatMap((row) =>
    row.addressee === 'committee' && row.entity_key !== null && row.issue_id !== null
      ? [{ entityKey: row.entity_key, issueId: row.issue_id }]
      : [],
  );
  const placements = new Map<string, Placement>();
  if (wanted.length > 0) {
    // index: donor_entities_source_key_key, entity_topic_links_entity_issue_key
    const found = await ctx.db.execute<Placement>(
      sql`select e.source_key as entity_key, l.issue_id, e.id::text as entity_id,
                 coalesce(e.display_name, e.name_as_filed) as committee, l.status, l.basis, l.term,
                 l.quote, l.quote_url, l.quote_read_on::text as quote_read_on, l.connected_org_name,
                 (select f.issue_topic_name from issue_families f
                  where f.issue_id = l.issue_id
                  order by f.retired_at nulls first, f.sort limit 1) as topic_name
          from unnest(${sql.param(wanted.map((w) => w.entityKey))}::text[],
                      ${sql.param(wanted.map((w) => w.issueId))}::text[]) as w(entity_key, issue_id)
          join donor_entities e on e.source_key = w.entity_key
          join entity_topic_links l on l.entity_id = e.id and l.issue_id = w.issue_id
          where l.status = 'listed'`,
      'objects',
    );
    for (const placement of found) {
      placements.set(`${placement.entity_key}|${placement.issue_id}`, placement);
    }
  }
  const kept: KeptLine[] = [];
  for (const row of rows) {
    const placement =
      row.addressee === 'committee'
        ? placements.get(`${row.entity_key ?? ''}|${row.issue_id ?? ''}`)
        : undefined;
    if (placement === undefined || placement.topic_name === null) {
      continue;
    }
    const sentence = basisSentence(placement, t);
    if (sentence === null) {
      continue;
    }
    kept.push({
      ...keptLine(row),
      personId: null,
      entityId: placement.entity_id,
      issueId: placement.issue_id,
      committee: {
        committee: placement.committee,
        topicName: placement.topic_name,
        basisSentence: sentence,
      },
    });
  }
  return { bodyId: null, bodyName: null, kept, skipped: rows.length - kept.length };
}

// One statement for every kept line; a line already written for this run is left as it is.
async function insertRows(ctx: JobContext, payload: Payload, resolved: Resolved): Promise<number> {
  if (resolved.kept.length === 0) {
    return 0;
  }
  const values = resolved.kept.map(
    (line) =>
      sql`(${newId()}::uuid, ${payload.runId}::uuid, ${payload.kind}, ${resolved.bodyId}::uuid,
           ${line.entityId}::uuid, ${line.issueId}, ${line.personId}::uuid, ${line.addressee},
           ${line.delivery},
           ${line.delivery === 'no_address' ? null : `${payload.listRunId}/${String(line.line)}`})`,
  );
  const inserted = await ctx.db.execute<{ id: string }>(
    sql`insert into record_notices
          (id, run_id, kind, body_id, entity_id, issue_id, person_id, addressee, delivery, contact_ref)
        values ${sql.join(values, sql`, `)}
        on conflict on constraint record_notices_one_key do nothing
        returning id::text as id`,
    'objects',
  );
  return inserted.length;
}

type RunCounts = { email: number; manual: number; noAddress: number };

// The run's rows by delivery, whichever attempt wrote them.
async function runCounts(ctx: JobContext, runId: string): Promise<RunCounts> {
  // index: record_notices_run
  const [counts] = await ctx.db.execute<{ email: number; manual: number; no_address: number }>(
    sql`select count(*) filter (where delivery = 'email' and sent_at is null and failure is null)::int as email,
               count(*) filter (where delivery in ('web_form', 'post') and sent_at is null)::int as manual,
               count(*) filter (where delivery = 'no_address')::int as no_address
        from record_notices where run_id = ${runId}::uuid`,
    'objects',
  );
  return {
    email: counts?.email ?? 0,
    manual: counts?.manual ?? 0,
    noAddress: counts?.no_address ?? 0,
  };
}

type Rendered = { subject: string; text: string; html: string };

function rendered(subject: string, body: string): Rendered {
  // The layout removal_outcome uses: the subject as heading, the notice as one paragraph, no footer
  // and no unsubscribe header.
  const layout = { title: subject, heading: subject, paragraphs: [body], footer: null };
  return { subject, text: renderLayoutText(layout), html: renderLayout(layout) };
}

// The email of one kept line, with the URLs and the support address of 12c 5.6.
function noticeEmail(
  ctx: JobContext,
  kind: Kind,
  bodyName: string | null,
  line: KeptLine,
  supportEmail: string,
  t: TFunction,
): Rendered | null {
  const appName = BRAND.displayName;
  const disputeUrl = `${ctx.env.PUBLIC_URL}/support`;
  if (kind === 'body_go_live') {
    if (bodyName === null) {
      return null;
    }
    const methodUrl = `${ctx.env.PUBLIC_URL}/how-we-count`;
    return rendered(
      t('notifications:email.recordGoLive.subject', { body: bodyName, appName }),
      t('notifications:email.recordGoLive.body', {
        body: bodyName,
        appName,
        methodUrl,
        disputeUrl,
        supportEmail,
      }),
    );
  }
  if (line.committee === null) {
    return null;
  }
  return rendered(
    t('notifications:email.committeeListed.subject', {
      committee: line.committee.committee,
      appName,
    }),
    t('notifications:email.committeeListed.body', {
      committee: line.committee.committee,
      topicName: line.committee.topicName,
      appName,
      basisSentence: line.committee.basisSentence,
      disputeUrl,
      supportEmail,
    }),
  );
}

type SendCounts = { sent: number; failed: number; unsent: number };

// Sends each pending email row of the run once; a refusal that can never pass marks the row
// `send_failed`, any other error is thrown so the job retries (each send keyed by its row).
async function sendPending(
  ctx: JobContext,
  payload: Payload,
  resolved: Resolved,
  supportEmail: string,
): Promise<SendCounts> {
  const t = english();
  const byLine = new Map(resolved.kept.map((line) => [line.line, line]));
  // index: record_notices_run
  const pending = await ctx.db.execute<{ id: string; contact_ref: string }>(
    sql`select id::text as id, contact_ref from record_notices
        where run_id = ${payload.runId}::uuid and delivery = 'email'
          and sent_at is null and failure is null
        order by id`,
    'objects',
  );
  const counts: SendCounts = { sent: 0, failed: 0, unsent: 0 };
  for (const [index, row] of pending.entries()) {
    const line = byLine.get(Number(row.contact_ref.slice(row.contact_ref.indexOf('/') + 1)));
    const email =
      line?.email === null || line === undefined
        ? null
        : noticeEmail(ctx, payload.kind, resolved.bodyName, line, supportEmail, t);
    if (line?.email === null || line === undefined || email === null) {
      counts.unsent += 1;
      continue;
    }
    try {
      await ctx.mailer.sendEmail({
        to: line.email,
        subject: email.subject,
        text: email.text,
        html: email.html,
        idempotencyKey: `record-notice:${row.id}`,
      });
    } catch (error) {
      if (!(error instanceof PermanentJobError)) {
        throw error;
      }
      await ctx.db.execute(
        sql`update record_notices set failure = 'send_failed'
            where id = ${row.id}::uuid and sent_at is null and failure is null`,
      );
      counts.failed += 1;
      continue;
    }
    await ctx.db.execute(
      sql`update record_notices set sent_at = now() where id = ${row.id}::uuid and sent_at is null`,
    );
    counts.sent += 1;
    if ((index + 1) % TOUCH_EVERY === 0) {
      await ctx.touch();
    }
  }
  return counts;
}

/**
 * Reads the run's private list, writes one `record_notices` row per kept line (a current member and
 * the first clerk line of the body, or a committee listed on the line's issue), then sends each
 * pending email row while the brand has a support address. A missing list or body logs and
 * returns; a line that does not parse fails the job for good, naming its number only. Logs counts.
 */
export const recordNoticesSend: JobDefinition<'record-notices.send'> = {
  name: 'record-notices.send',
  queue: QUEUE_OPTIONS['record-notices.send'].queue,
  work: QUEUE_OPTIONS['record-notices.send'].work,
  async handle(payload, ctx) {
    const { runId, kind } = payload;
    const key = noticeListKey(kind, payload.listRunId);
    if ((await headObject(ctx.storage.data, key, ctx.signal)) === null) {
      ctx.log.warn('record_notices.list_missing', { runId, kind });
      return;
    }
    let bytes: Uint8Array;
    try {
      bytes = await getObjectBytes(ctx.storage.data, key, NOTICE_LIST_MAX_BYTES, ctx.signal);
    } catch (error) {
      if (error instanceof ObjectTooLargeError) {
        throw new PermanentJobError('The notice list is larger than allowed.');
      }
      throw error;
    }
    const rows = parseList(bytes);

    let resolved: Resolved;
    if (kind === 'body_go_live') {
      const goLive = await resolveGoLive(ctx, payload, rows);
      if (goLive === null) {
        ctx.log.warn('record_notices.body_missing', { runId });
        return;
      }
      resolved = goLive;
    } else {
      resolved = await resolveCommittees(ctx, rows, english());
    }
    const inserted = await insertRows(ctx, payload, resolved);
    await ctx.touch();

    const before = await runCounts(ctx, runId);
    const supportEmail = supportAddress();
    if (supportEmail === null) {
      // The email rows stay pending: E-RADM-12 refuses a start without the address.
      ctx.log.info('record_notices.skipped', {
        runId,
        reason: 'no_support_email',
        count: before.email,
      });
      return;
    }
    const sent = await sendPending(ctx, payload, resolved, supportEmail);
    ctx.log.info('record_notices.sent', {
      runId,
      kind,
      inserted,
      sent: sent.sent,
      failed: sent.failed,
      manual: before.manual,
      noAddress: before.noAddress,
      skipped: resolved.skipped + sent.unsent,
    });
  },
};
