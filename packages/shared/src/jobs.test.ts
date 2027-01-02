import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { marker } from './testing/marker.ts';
import {
  AccountNoticeKindSchema,
  AdminAlertKindSchema,
  AiLedgerSyncPayloadSchema,
  DeadlineChangeSchema,
  GroupedPushTypeSchema,
  JOB_NAMES,
  JOB_PAYLOADS,
  JOB_POLICIES,
  LegalDestroyPayloadSchema,
  LegalHoldPayloadSchema,
  MediaProcessVideoPayloadSchema,
  ModeratePhotoPayloadSchema,
  ModerateReleasePayloadSchema,
  ModerateSweepPayloadSchema,
  ModerateTextPayloadSchema,
  ModeratedTextKindSchema,
  NotifyEventSchema,
  NotifyPushSchema,
  OpsAlertKindSchema,
  ReplayLogPayloadSchema,
  ReportsSlaPayloadSchema,
} from './jobs.ts';
import type { JobName, JobPayload } from './jobs.ts';

// Payloads hold ids only (INV-37): every leaf of a payload schema is a uuid, an ISO date, an
// `HH:MM` time, an enum, a literal, a number or a boolean. Two named exceptions: `ops.dead`, a
// copy of the failed job's payload, and the `values` record of `ops.alert`.

type Leaf = { path: string; schema: z.core.$ZodType; isId: boolean };
type Walk = { leaves: Leaf[]; violations: string[] };

const TIME_OF_DAY = /^\d{2}:\d{2}$/.source;
// The fixed-pattern keys of J-record-notices.send's payload: a notice list's UTC run stamp, and a
// body's source key of at most 80 characters (12c 11.1).
const PATTERN_KEYS: ReadonlySet<string> = new Set([
  /^\d{8}T\d{6}Z$/.source,
  /^[a-z0-9:_-]{1,80}$/.source,
  // J-replay.log: the hash of a session's token, and the hash an identity goes by.
  /^[0-9a-f]{64}$/.source,
  /^[0-9a-f]{96}$/.source,
  // A money scope of the new_money event: federal, a state's code or a local scope.
  /^(federal|[A-Z]{2}(-[A-Z0-9]{2,8})?)$/.source,
  // What a passkey is named by in the email about it: half a hash of its id.
  /^[0-9a-f]{32}$/.source,
]);
// Leaves whose pattern allows more than 64 characters, with the bound their schema keeps.
const LONGER_BOUND: Readonly<Record<string, number>> = {
  'replay.log|2.identity': 96,
  'record-notices.send.bodyKey': 80,
  // The body key of the new_votes event.
  'notify.event|14.bodyKey': 80,
  'notify.walk|1.load|0.bodyKey': 80,
};

const EXCEPTIONS: ReadonlySet<string> = new Set(['ops.dead', 'ops.alert.values']);

function hasPattern(schema: z.ZodString, sources: ReadonlySet<string>): boolean {
  return (schema._zod.def.checks ?? []).some((check) => {
    const def = check._zod.def;
    return (
      def.check === 'string_format' &&
      'format' in def &&
      def.format === 'regex' &&
      'pattern' in def &&
      def.pattern instanceof RegExp &&
      sources.has(def.pattern.source)
    );
  });
}

function isTimeOfDay(schema: z.ZodString): boolean {
  return hasPattern(schema, new Set([TIME_OF_DAY]));
}

function walk(schema: z.core.$ZodType, path: string, out: Walk): void {
  if (EXCEPTIONS.has(path)) {
    return;
  }
  if (schema instanceof z.ZodObject) {
    for (const [key, value] of Object.entries(schema.shape)) {
      walk(value, `${path}.${key}`, out);
    }
    return;
  }
  if (schema instanceof z.ZodArray) {
    walk(schema.element, `${path}[]`, out);
    return;
  }
  if (schema instanceof z.ZodUnion) {
    schema.options.forEach((option, index) => {
      walk(option, `${path}|${String(index)}`, out);
    });
    return;
  }
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    walk(schema.unwrap(), path, out);
    return;
  }
  if (schema instanceof z.ZodUUID) {
    out.leaves.push({ path, schema, isId: true });
    return;
  }
  if (
    schema instanceof z.ZodISODate ||
    schema instanceof z.ZodEnum ||
    schema instanceof z.ZodLiteral ||
    (schema instanceof z.ZodString && (isTimeOfDay(schema) || hasPattern(schema, PATTERN_KEYS)))
  ) {
    out.leaves.push({ path, schema, isId: false });
    return;
  }
  if (schema instanceof z.ZodNumber || schema instanceof z.ZodBoolean) {
    return;
  }
  out.violations.push(path);
}

function walkSchema(name: string, schema: z.core.$ZodType): Walk {
  const out: Walk = { leaves: [], violations: [] };
  walk(schema, name, out);
  return out;
}

const SAMPLE_ID = '0195d2c4-7a10-7c3e-9a51-2f4c8b6d1e07';

const SAMPLE_PAYLOADS: { [N in JobName]: JobPayload<N> } = {
  'ops.dead': { exportId: SAMPLE_ID },
  'ops.alert': {
    kind: 'job_failed',
    values: { queue: 'cost.check', jobId: SAMPLE_ID, errorClass: 'TypeError' },
  },
  'ops.heartbeat': {},
  'backup.check': {},
  'db.connections-check': {},
  'cost.check': {},
  'account.delete': { userId: SAMPLE_ID, skipDeferral: false },
  'account.export': { exportId: SAMPLE_ID },
  'cleanup.retention': { scope: 'hourly' },
  'uploads.cleanup': { scope: 'avatar', userId: SAMPLE_ID, uploadId: SAMPLE_ID },
  'media.process.image': { target: 'avatar', userId: SAMPLE_ID, uploadId: SAMPLE_ID },
  'notify.email': { template: 'signin_method_added', userId: SAMPLE_ID, provider: 'apple' },
  'bundle.poll': {},
  'bundle.load': { bundleId: SAMPLE_ID, mode: 'new' },
  'bundle.revert': { bundleId: SAMPLE_ID, adminId: SAMPLE_ID },
  'score.issues': { scope: 'offices', officeIds: [SAMPLE_ID] },
  'db.size-check': {},
  'field-reports.export': {},
  'score.offices': { scope: 'all', reason: 'nightly' },
  'tiles.prewarm': { reason: 'score' },
  'places.overlaps': {},
  'rooms.sweep-joins': {},
  'rooms.reconcile': {},
  'activity.read': {},
  'notify.walk': {
    walkId: SAMPLE_ID,
    about: { event: 'new_candidacy', candidacyId: SAMPLE_ID, bundleId: SAMPLE_ID },
    targetType: 'office',
    targetId: SAMPLE_ID,
    before: 1_830_000_000_000_000,
  },
  'rooms.refresh-author': { userId: SAMPLE_ID },
  'rooms.fill': {},
  'media.process.file': { target: 'chat', attachmentId: SAMPLE_ID, heldBy: null },
  'keylog.run': {},
  'zip-shares.load': {},
  'bundle.keep': {},
  'notify.event': { event: 'public_declaration', declarationId: SAMPLE_ID },
  'notify.push': { kind: 'notification', notificationId: SAMPLE_ID, sessionIds: null },
  'notify.push-receipts': { ticketRowIds: [SAMPLE_ID], attempt: 1 },
  'notify.deadlines': {},
  'media.process.video': { target: 'post_media', mediaId: SAMPLE_ID },
  'moderate.text': { kind: 'comment', targetId: SAMPLE_ID, reason: 'new_account' },
  'moderate.release': { kind: 'bio', targetId: SAMPLE_ID },
  'moderate.photo': { target: 'post_media', mediaId: SAMPLE_ID },
  'moderate.sweep': {},
  'legal.hold': {
    holdId: SAMPLE_ID,
    reason: 'ncmec_report',
    targetType: 'post_media',
    targetId: SAMPLE_ID,
    adminId: null,
  },
  'legal.destroy': { holdId: SAMPLE_ID, adminId: SAMPLE_ID },
  'reports.sla': { scope: 'digest' },
  'ai.ledger-sync': {},
  'replay.log': {
    kind: 'user_suspended',
    targetId: SAMPLE_ID,
    adminActionId: null,
    reason: 'under_18',
  },
  'suggestions.build': {},
  'affinity.decay': {},
  'ml.export': {},
  'models.poll': {},
  'partitions.ensure': {},
  'filings.poll': {},
  'filings.match': { bundleId: SAMPLE_ID, approved: false },
  'sitemap.build': {},
  'money.poll': {},
  'money.load': { bundleId: SAMPLE_ID, mode: 'reload' },
  'record-reports.export': {},
  'record-overrides.export': {},
  'record-reports.sla': {},
  'data-ops.ingest': {},
  'data-ops.save-copy': { uploadId: SAMPLE_ID },
  'data-ops.digest': {},
  'data-engine.sync': {},
  'records.poll': {},
  'records.load': { bundleId: SAMPLE_ID, mode: 'new' },
  'record-notices.send': {
    runId: SAMPLE_ID,
    kind: 'body_go_live',
    listRunId: '20270301T120000Z',
    bodyKey: 'us-house',
  },
};

const LONG = 'a'.repeat(65);

// Replaces the value at a dotted top-level path of `payload` (paths of this list are one key deep).
function withValueAt(payload: unknown, path: string, value: unknown): unknown {
  const key = path.split('.').slice(-1)[0] ?? '';
  return typeof payload === 'object' && payload !== null ? { ...payload, [key]: value } : payload;
}

describe('the job list', () => {
  it('every payload field is a uuid, an enum, a number, a boolean or an ISO date', () => {
    const violations = JOB_NAMES.flatMap((name) => walkSchema(name, JOB_PAYLOADS[name]).violations);
    expect(violations).toEqual([]);
  });

  it('reports a free string leaf with its job name and path', () => {
    const found = walkSchema(
      'fixture.job',
      z.object({ id: z.uuid(), nested: z.object({ note: z.string() }) }).strict(),
    );
    expect(found.violations).toEqual(['fixture.job.nested.note']);
  });

  it('no payload string is longer than 64 characters except ids', () => {
    const refusedAtLeaf: string[] = [];
    const refusedInPayload: string[] = [];
    const nonIdPaths: string[] = [];
    for (const name of JOB_NAMES) {
      for (const leaf of walkSchema(name, JOB_PAYLOADS[name]).leaves) {
        if (leaf.isId) {
          continue;
        }
        nonIdPaths.push(leaf.path);
        const bound = LONGER_BOUND[leaf.path];
        const long = bound === undefined ? LONG : 'a'.repeat(bound + 1);
        if (!z.safeParse(leaf.schema, long).success) {
          refusedAtLeaf.push(leaf.path);
        }
        const payload = withValueAt(SAMPLE_PAYLOADS[name], leaf.path, long);
        if (!JOB_PAYLOADS[name].safeParse(payload).success) {
          refusedInPayload.push(leaf.path);
        }
      }
    }
    expect(nonIdPaths).toContain('ops.alert.kind');
    expect(refusedAtLeaf).toEqual(nonIdPaths);
    expect(refusedInPayload).toEqual(nonIdPaths);
  });

  it('every job name has exactly one payload schema', () => {
    expect(Object.keys(JOB_PAYLOADS).sort()).toEqual([...JOB_NAMES].sort());
  });

  it('sample payloads parse and hold no marker', () => {
    expect(Object.keys(SAMPLE_PAYLOADS).sort()).toEqual([...JOB_NAMES].sort());
    for (const name of JOB_NAMES) {
      const parsed = JOB_PAYLOADS[name].safeParse(SAMPLE_PAYLOADS[name]);
      expect(parsed.success, name).toBe(true);
      expect(JSON.stringify(SAMPLE_PAYLOADS[name])).not.toContain(marker());
    }
  });

  it('ops.alert values refuse a bad key and a long string', () => {
    const alert = JOB_PAYLOADS['ops.alert'];
    expect(alert.safeParse({ kind: 'job_failed', values: { 'Bad-Key': 1 } }).success).toBe(false);
    expect(
      alert.safeParse({ kind: 'job_failed', values: { queue: 'x'.repeat(121) } }).success,
    ).toBe(false);
    expect(
      alert.safeParse({ kind: 'job_failed', values: { queue: 'x'.repeat(120) } }).success,
    ).toBe(true);
    expect(
      alert.safeParse({
        kind: 'job_failed',
        values: { queue: 'x', count: 3, ok: true, none: null },
      }).success,
    ).toBe(true);
  });

  it('ops.alert refuses an unknown kind and an extra key', () => {
    const alert = JOB_PAYLOADS['ops.alert'];
    expect(alert.safeParse({ kind: 'bundle_unknown', values: {} }).success).toBe(false);
    expect(alert.safeParse({ kind: 'job_failed', values: {}, extra: 1 }).success).toBe(false);
  });

  it('the partition alert kind', () => {
    const kinds = OpsAlertKindSchema.options;
    expect(kinds.slice(kinds.indexOf('db_size_high'), kinds.indexOf('db_size_high') + 3)).toEqual([
      'db_size_high',
      'db_logging_paused',
      'partition_missing',
    ]);
    expect(
      JOB_PAYLOADS['ops.alert'].safeParse({
        kind: 'partition_missing',
        values: { table: 'feed_events' },
      }).success,
    ).toBe(true);
  });

  it('the feed job names take an empty payload', () => {
    for (const name of ['suggestions.build', 'affinity.decay', 'partitions.ensure'] as const) {
      expect(JOB_POLICIES[name], name).toBe('stately');
      expect(JOB_PAYLOADS[name].safeParse({}).success, name).toBe(true);
      expect(JOB_PAYLOADS[name].safeParse({ x: 1 }).success, name).toBe(false);
    }
  });

  it('ml.export takes an empty payload', () => {
    expect(
      JOB_NAMES.slice(JOB_NAMES.indexOf('affinity.decay'), JOB_NAMES.indexOf('affinity.decay') + 3),
    ).toEqual(['affinity.decay', 'ml.export', 'models.poll']);
    expect(JOB_POLICIES['ml.export']).toBe('stately');
    expect(JOB_PAYLOADS['ml.export'].safeParse({}).success).toBe(true);
    // The permanent-failure path of the job: any key is refused.
    expect(JOB_PAYLOADS['ml.export'].safeParse({ x: 1 }).success).toBe(false);
  });

  it('models.poll takes an empty payload', () => {
    expect(
      JOB_NAMES.slice(JOB_NAMES.indexOf('ml.export'), JOB_NAMES.indexOf('ml.export') + 3),
    ).toEqual(['ml.export', 'models.poll', 'partitions.ensure']);
    expect(JOB_POLICIES['models.poll']).toBe('stately');
    expect(JOB_PAYLOADS['models.poll'].safeParse({}).success).toBe(true);
    // The permanent-failure path of the job: any key is refused.
    expect(JOB_PAYLOADS['models.poll'].safeParse({ x: 1 }).success).toBe(false);
  });

  it('the model rejected alert kind', () => {
    const kinds = OpsAlertKindSchema.options;
    const at = kinds.indexOf('model_rejected');
    expect(kinds.slice(at - 1, at + 2)).toEqual([
      'filings_withdrawal_gate',
      'model_rejected',
      'push_credentials',
    ]);
    expect(
      JOB_PAYLOADS['ops.alert'].safeParse({
        kind: 'model_rejected',
        values: { name: 'feed_engage', version: '20270104-aaaaaaa', reason: 'parity_failed' },
      }).success,
    ).toBe(true);
  });

  it('the visitor reading alert kind', () => {
    expect(
      JOB_PAYLOADS['ops.alert'].safeParse({
        kind: 'visitor_reading_high',
        values: { reading: 'list', value: 250_000, usual: 40_000, threshold: 200_000 },
      }).success,
    ).toBe(true);
  });

  it('the degraded reads alert kind', () => {
    expect(
      JOB_PAYLOADS['ops.alert'].safeParse({
        kind: 'reads_degraded',
        values: { read: 'last_good', minutes: 15, threshold: 15 },
      }).success,
    ).toBe(true);
  });

  it('the pipeline job alarm alert kind', () => {
    expect(
      JOB_PAYLOADS['ops.alert'].safeParse({
        kind: 'pipeline_job_alarm',
        values: {
          workflow: 'pipeline-results.yml',
          job: 'results (TX, weekly)',
          reason: 'failed',
          conclusion: 'failure',
          hoursSince: 31,
        },
      }).success,
    ).toBe(true);
  });

  it('the push credentials alert kind', () => {
    const kinds = OpsAlertKindSchema.options;
    const at = kinds.indexOf('push_credentials');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(kinds.slice(at + 1, at + 3)).toEqual(['email_refused', 'cost_projection']);
    expect(kinds.slice(-15)).toEqual([
      'moderation_digest',
      'stuck_items',
      'data_digest',
      'protected_chats_growing',
      'protected_answer_left_out',
      'key_log_unset',
      'key_log_stopped',
      'key_log_late',
      'key_log_refused',
      'key_log_dump_stale',
      'database_put_back',
      'restore_mark_stuck',
      'worker_away_at_start',
      'store_key_changed',
      'key_log_damaged',
    ]);
    expect(
      JOB_PAYLOADS['ops.alert'].safeParse({ kind: 'push_credentials', values: {} }).success,
    ).toBe(true);
  });

  it('a signin_method_added payload parses', () => {
    const parsed = JOB_PAYLOADS['notify.email'].safeParse({
      template: 'signin_method_added',
      userId: SAMPLE_ID,
      provider: 'google',
    });
    expect(parsed.success).toBe(true);
    expect(
      JOB_PAYLOADS['notify.email'].safeParse({
        template: 'signin_method_added',
        userId: SAMPLE_ID,
        provider: 'github',
      }).success,
    ).toBe(false);
    const passkey = { template: 'signin_method_added', userId: SAMPLE_ID, provider: 'passkey' };
    const schema = JOB_PAYLOADS['notify.email'];
    expect(schema.safeParse({ ...passkey, passkeyRef: 'a'.repeat(32) }).success).toBe(true);
    expect(schema.safeParse({ ...passkey, passkeyRef: 'bmV3' }).success).toBe(false);
    // A job from before the id was there.
    expect(schema.safeParse(passkey).success).toBe(true);
    expect(
      JOB_PAYLOADS['notify.email'].safeParse({
        template: 'signin_method_added',
        userId: 'not-a-uuid',
        provider: 'google',
      }).success,
    ).toBe(false);
  });

  it('a signin_code payload names the challenge, neither the code nor the address', () => {
    const schema = JOB_PAYLOADS['notify.email'];
    const payload = { template: 'signin_code', challengeId: SAMPLE_ID };
    expect(schema.parse(payload)).toEqual(payload);
    for (const extra of [{ code: '123456' }, { email: 'reader@example.test' }]) {
      expect(schema.safeParse({ ...payload, ...extra }).success).toBe(false);
    }
  });

  it('a signin_method_removed payload names Google or a passkey, never an address', () => {
    const schema = JOB_PAYLOADS['notify.email'];
    const payload = { template: 'signin_method_removed', userId: SAMPLE_ID };
    expect(schema.safeParse({ ...payload, provider: 'passkey' }).success).toBe(true);
    expect(schema.safeParse({ ...payload, provider: 'google' }).success).toBe(true);
    expect(schema.safeParse({ ...payload, provider: 'email' }).success).toBe(false);
  });

  it('a chats_fresh_start payload names the account and nothing else', () => {
    const schema = JOB_PAYLOADS['notify.email'];
    const payload = { template: 'chats_fresh_start', userId: SAMPLE_ID };
    expect(schema.parse(payload)).toEqual(payload);
    expect(schema.safeParse({ template: 'chats_fresh_start' }).success).toBe(false);
    expect(schema.safeParse({ ...payload, device: SAMPLE_ID }).success).toBe(false);
  });

  it('a chats_copy_aside payload names the account and nothing else', () => {
    const schema = JOB_PAYLOADS['notify.email'];
    const payload = { template: 'chats_copy_aside', userId: SAMPLE_ID };
    expect(schema.parse(payload)).toEqual(payload);
    expect(schema.safeParse({ ...payload, copy: SAMPLE_ID }).success).toBe(false);
  });

  it('a chats_returned payload names the account and nothing else', () => {
    const schema = JOB_PAYLOADS['notify.email'];
    const payload = { template: 'chats_returned', userId: SAMPLE_ID };
    expect(schema.parse(payload)).toEqual(payload);
    expect(schema.safeParse({ ...payload, device: SAMPLE_ID }).success).toBe(false);
    expect(schema.safeParse({ ...payload, passkey: 'x' }).success).toBe(false);
  });

  it('an account.delete payload parses without skipDeferral as false', () => {
    const schema = JOB_PAYLOADS['account.delete'];
    expect(schema.parse({ userId: SAMPLE_ID })).toEqual({ userId: SAMPLE_ID, skipDeferral: false });
    expect(schema.parse({ userId: SAMPLE_ID, skipDeferral: true })).toEqual({
      userId: SAMPLE_ID,
      skipDeferral: true,
    });
    expect(schema.safeParse({ userId: 'not-a-uuid' }).success).toBe(false);
    expect(schema.safeParse({ userId: SAMPLE_ID, skipDeferral: 'yes' }).success).toBe(false);
    expect(schema.safeParse({ userId: SAMPLE_ID, email: 'x@example.test' }).success).toBe(false);
  });

  it('an account.export payload holds the export id only', () => {
    const schema = JOB_PAYLOADS['account.export'];
    expect(schema.safeParse({ exportId: SAMPLE_ID }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ exportId: SAMPLE_ID, userId: SAMPLE_ID }).success).toBe(false);
  });

  it('a media.process.image payload names an avatar upload or a post medium by its ids', () => {
    const schema = JOB_PAYLOADS['media.process.image'];
    const avatar = { target: 'avatar', userId: SAMPLE_ID, uploadId: SAMPLE_ID };
    expect(schema.safeParse(avatar).success).toBe(true);
    expect(schema.safeParse({ ...avatar, uploadId: 'not-a-uuid' }).success).toBe(false);
    expect(schema.safeParse({ ...avatar, key: 'incoming/x.jpg' }).success).toBe(false);
    const postMedia = { target: 'post_media', mediaId: SAMPLE_ID };
    expect(schema.parse(postMedia)).toEqual(postMedia);
    expect(schema.safeParse({ ...postMedia, mediaId: 'not-a-uuid' }).success).toBe(false);
    expect(schema.safeParse({ ...postMedia, postId: SAMPLE_ID }).success).toBe(false);
    expect(schema.safeParse({ target: 'post_media' }).success).toBe(false);
    const message = { target: 'message', messageId: SAMPLE_ID };
    expect(schema.parse(message)).toEqual(message);
    expect(schema.safeParse({ ...message, messageId: 'not-a-uuid' }).success).toBe(false);
    expect(schema.safeParse({ ...message, conversationId: SAMPLE_ID }).success).toBe(false);
    expect(schema.safeParse({ ...message, key: 'incoming/x.jpg' }).success).toBe(false);
    const person = { target: 'person_photo', personId: SAMPLE_ID, uploadId: SAMPLE_ID };
    expect(schema.parse(person)).toEqual(person);
    expect(walkSchema('media.process.image', schema).violations).toEqual([]);
  });

  it('an uploads.cleanup payload names a post, an avatar upload or an upload by its ids', () => {
    const schema = JOB_PAYLOADS['uploads.cleanup'];
    const avatar = { scope: 'avatar', userId: SAMPLE_ID, uploadId: SAMPLE_ID };
    expect(schema.safeParse(avatar).success).toBe(true);
    expect(schema.safeParse({ scope: 'avatar', userId: SAMPLE_ID }).success).toBe(false);
    expect(schema.safeParse({ ...avatar, prefix: 'avatars/' }).success).toBe(false);
    const post = { scope: 'post', postId: SAMPLE_ID, uploadIds: [SAMPLE_ID] };
    expect(schema.parse(post)).toEqual(post);
    expect(schema.parse({ ...post, uploadIds: [] })).toEqual({ ...post, uploadIds: [] });
    expect(schema.safeParse({ scope: 'post', postId: SAMPLE_ID }).success).toBe(false);
    expect(schema.safeParse({ ...post, uploadIds: ['not-a-uuid'] }).success).toBe(false);
    expect(schema.safeParse({ ...post, prefix: 'posts/' }).success).toBe(false);
    const upload = { scope: 'upload', uploadId: SAMPLE_ID };
    expect(schema.parse(upload)).toEqual(upload);
    expect(schema.safeParse({ ...upload, userId: SAMPLE_ID }).success).toBe(false);
    expect(schema.safeParse({ scope: 'upload' }).success).toBe(false);
    const person = { scope: 'person_photo', personId: SAMPLE_ID, uploadId: SAMPLE_ID };
    expect(schema.parse(person)).toEqual(person);
    expect(walkSchema('uploads.cleanup', schema).violations).toEqual([]);
  });

  it('a post cleanup names at most ten uploads', () => {
    const schema = JOB_PAYLOADS['uploads.cleanup'];
    const ids = (count: number): string[] =>
      Array.from(
        { length: count },
        (_, index) => `0195d2c4-7a10-7c3e-9a51-${index.toString(16).padStart(12, '0')}`,
      );
    expect(schema.safeParse({ scope: 'post', postId: SAMPLE_ID, uploadIds: ids(10) }).success).toBe(
      true,
    );
    expect(schema.safeParse({ scope: 'post', postId: SAMPLE_ID, uploadIds: ids(11) }).success).toBe(
      false,
    );
  });

  it('a cleanup.retention payload names its scope only', () => {
    const schema = JOB_PAYLOADS['cleanup.retention'];
    expect(schema.safeParse({ scope: 'hourly' }).success).toBe(true);
    expect(schema.safeParse({ scope: 'nightly' }).success).toBe(true);
    expect(schema.safeParse({ scope: 'weekly' }).success).toBe(true);
    expect(schema.safeParse({ scope: 'monthly' }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ scope: 'hourly', rule: 'H1' }).success).toBe(false);
  });

  it('only a weekly cleanup.retention may be let past its brake, in one place and up to a number', () => {
    const schema = JOB_PAYLOADS['cleanup.retention'];
    const allow = { place: 'incoming', objects: 501 };
    expect(schema.parse({ scope: 'weekly', allow })).toEqual({ scope: 'weekly', allow });
    expect(schema.safeParse({ scope: 'hourly', allow }).success).toBe(false);
    for (const wrong of [
      { place: 'posts', objects: 501 },
      { place: 'incoming', objects: 0 },
      { place: 'incoming', objects: 1.5 },
      { place: 'incoming' },
      { ...allow, key: 'a' },
    ]) {
      expect(schema.safeParse({ scope: 'weekly', allow: wrong }).success).toBe(false);
    }
  });

  it('an unknown email template is refused', () => {
    expect(
      JOB_PAYLOADS['notify.email'].safeParse({
        template: 'newsletter',
        notificationId: SAMPLE_ID,
      }).success,
    ).toBe(false);
  });

  it('the deadline email payloads', () => {
    const schema = JOB_PAYLOADS['notify.email'];
    expect(
      schema.safeParse({ template: 'deadline_reminder', notificationId: SAMPLE_ID }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        template: 'deadline_changed',
        notificationId: SAMPLE_ID,
        fields: ['closes_on'],
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({ template: 'deadline_changed', notificationId: SAMPLE_ID, fields: [] })
        .success,
    ).toBe(false);
    expect(
      schema.safeParse({
        template: 'deadline_changed',
        notificationId: SAMPLE_ID,
        fields: Array.from({ length: 12 }, () => 'closes_on'),
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        template: 'deadline_changed',
        notificationId: SAMPLE_ID,
        fields: ['closes_on'],
        office: 'Fixture Office',
      }).success,
    ).toBe(false);
    expect(schema.safeParse({ template: 'deadline_reminder' }).success).toBe(false);
    const ends = { template: 'government_ends', notificationId: SAMPLE_ID };
    expect(schema.safeParse(ends).success).toBe(true);
    // The day and the source are read when the email is built, never carried.
    expect(schema.safeParse({ ...ends, endsOn: '2027-12-31' }).success).toBe(false);
  });

  it('the removal outcome email payload holds the request id only', () => {
    const schema = JOB_PAYLOADS['notify.email'];
    expect(schema.safeParse({ template: 'removal_outcome', requestId: SAMPLE_ID }).success).toBe(
      true,
    );
    expect(schema.safeParse({ template: 'removal_outcome' }).success).toBe(false);
    expect(
      schema.safeParse({ template: 'removal_outcome', requestId: SAMPLE_ID, userId: SAMPLE_ID })
        .success,
    ).toBe(false);
  });

  it('the account notice email payload holds the notification id only', () => {
    const schema = JOB_PAYLOADS['notify.email'];
    const payload = { template: 'account_notice', notificationId: SAMPLE_ID };
    expect(schema.safeParse(payload).success).toBe(true);
    expect(schema.safeParse({ template: 'account_notice' }).success).toBe(false);
    expect(schema.safeParse({ ...payload, kind: 'suspended' }).success).toBe(false);
  });

  it('extra payload keys are refused', () => {
    expect(
      JOB_PAYLOADS['notify.email'].safeParse({
        ...SAMPLE_PAYLOADS['notify.email'],
        email: 'x@example.test',
      }).success,
    ).toBe(false);
  });

  it('a bundle.load payload holds the bundle id and its mode only', () => {
    const schema = JOB_PAYLOADS['bundle.load'];
    for (const mode of ['new', 'approved', 'reload'] as const) {
      expect(schema.safeParse({ bundleId: SAMPLE_ID, mode }).success, mode).toBe(true);
    }
    expect(schema.safeParse({ bundleId: SAMPLE_ID, mode: 'force' }).success).toBe(false);
    expect(schema.safeParse({ bundleId: SAMPLE_ID }).success).toBe(false);
    expect(
      schema.safeParse({ bundleId: SAMPLE_ID, mode: 'new', version: '20270101T000000Z-full' })
        .success,
    ).toBe(false);
    expect(
      JOB_PAYLOADS['bundle.revert'].safeParse({ bundleId: SAMPLE_ID, adminId: SAMPLE_ID }).success,
    ).toBe(true);
    expect(JOB_PAYLOADS['bundle.revert'].safeParse({ bundleId: SAMPLE_ID }).success).toBe(false);
  });

  it('a score.issues payload is every office or 1 to 5,000 office ids', () => {
    const schema = JOB_PAYLOADS['score.issues'];
    expect(schema.safeParse({ scope: 'all' }).success).toBe(true);
    expect(schema.safeParse({ scope: 'all', officeIds: [SAMPLE_ID] }).success).toBe(false);
    expect(schema.safeParse({ scope: 'offices', officeIds: [] }).success).toBe(false);
    const many = Array.from({ length: 5000 }, () => SAMPLE_ID);
    expect(schema.safeParse({ scope: 'offices', officeIds: many }).success).toBe(true);
    expect(schema.safeParse({ scope: 'offices', officeIds: [...many, SAMPLE_ID] }).success).toBe(
      false,
    );
    expect(schema.safeParse({ scope: 'offices', officeIds: ['not-a-uuid'] }).success).toBe(false);
  });

  it('a score.offices payload is every office with a reason, or those a load listed', () => {
    const schema = JOB_PAYLOADS['score.offices'];
    for (const reason of ['nightly', 'bundle', 'revert', 'manual']) {
      expect(schema.safeParse({ scope: 'all', reason }).success, reason).toBe(true);
    }
    expect(schema.safeParse({ scope: 'some', reason: 'nightly' }).success).toBe(false);
    expect(schema.safeParse({ scope: 'all', reason: 'weekly' }).success).toBe(false);
    expect(schema.safeParse({ scope: 'all' }).success).toBe(false);
    expect(schema.safeParse({ scope: 'all', reason: 'nightly', extra: 1 }).success).toBe(false);
    expect(schema.safeParse({ scope: 'offices', reason: 'bundle' }).success).toBe(true);
    // The list is a table: one in a payload would be lost with a send the queue drops.
    expect(
      schema.safeParse({ scope: 'offices', reason: 'bundle', officeIds: [SAMPLE_ID] }).success,
    ).toBe(false);
    expect(schema.safeParse({ scope: 'offices', reason: 'nightly' }).success).toBe(false);
  });

  it('the tiles.prewarm payload', () => {
    expect(JOB_NAMES.indexOf('tiles.prewarm')).toBe(JOB_NAMES.indexOf('score.offices') + 1);
    const schema = JOB_PAYLOADS['tiles.prewarm'];
    // The table above holds one sample per queue; the second reason is checked the same way here.
    for (const sample of [{ reason: 'score' }, { reason: 'manual' }]) {
      expect(schema.safeParse(sample).success, sample.reason).toBe(true);
      expect(JSON.stringify(sample)).not.toContain(marker());
    }
    expect(schema.safeParse({ reason: 'nightly' }).success).toBe(false);
    expect(schema.safeParse({ reason: 'score', version: 'abc123' }).success).toBe(false);
    expect(schema.safeParse({}).success).toBe(false);
  });

  it('empty payloads refuse extra keys', () => {
    expect(JOB_PAYLOADS['cost.check'].safeParse({ a: 1 }).success).toBe(false);
    for (const name of [
      'ops.heartbeat',
      'backup.check',
      'db.connections-check',
      'bundle.poll',
      'db.size-check',
      'field-reports.export',
      'bundle.keep',
    ] as const) {
      expect(JOB_PAYLOADS[name].safeParse({ a: 1 }).success, name).toBe(false);
      expect(JOB_PAYLOADS[name].safeParse({}).success, name).toBe(true);
    }
  });

  it('each new job takes an empty payload and refuses a key', () => {
    for (const name of [
      'record-reports.export',
      'record-overrides.export',
      'record-reports.sla',
    ] as const) {
      expect(JOB_NAMES, name).toContain(name);
      expect(JOB_POLICIES[name], name).toBe('stately');
      expect(JOB_PAYLOADS[name].safeParse({}).success, name).toBe(true);
      expect(JOB_PAYLOADS[name].safeParse({ reportId: SAMPLE_ID }).success, name).toBe(false);
    }
    // The money load's names come first, then the two exports and the dispute clock.
    expect(
      JOB_NAMES.slice(JOB_NAMES.indexOf('money.load'), JOB_NAMES.indexOf('money.load') + 4),
    ).toEqual([
      'money.load',
      'record-reports.export',
      'record-overrides.export',
      'record-reports.sla',
    ]);
  });

  it('records.load takes a bundle id and a mode', () => {
    expect(JOB_POLICIES['records.load']).toBe('singleton');
    for (const mode of ['new', 'approved', 'reload'] as const) {
      const payload: JobPayload<'records.load'> = { bundleId: SAMPLE_ID, mode };
      expect(JOB_PAYLOADS['records.load'].parse(payload), mode).toEqual(payload);
    }
    for (const sample of [
      { bundleId: SAMPLE_ID },
      { mode: 'new' },
      { bundleId: SAMPLE_ID, mode: 'revert' },
      { bundleId: 'not-a-uuid', mode: 'new' },
      { bundleId: SAMPLE_ID, mode: 'new', version: '20261116T070000Z-records' },
    ]) {
      expect(JOB_PAYLOADS['records.load'].safeParse(sample).success, JSON.stringify(sample)).toBe(
        false,
      );
    }
    expect(walkSchema('records.load', JOB_PAYLOADS['records.load']).violations).toEqual([]);
  });

  it('records.poll refuses a payload with a key', () => {
    expect(JOB_POLICIES['records.poll']).toBe('singleton');
    expect(JOB_PAYLOADS['records.poll'].safeParse({}).success).toBe(true);
    expect(JOB_PAYLOADS['records.poll'].safeParse({ x: 1 }).success).toBe(false);
    // The two names arrive with their handlers, after the money, record report and data operations
    // names; the go-live notice job follows them with its own handler.
    expect(JOB_NAMES.slice(JOB_NAMES.indexOf('records.poll'))).toEqual([
      'records.poll',
      'records.load',
      'record-notices.send',
      'places.overlaps',
      'rooms.sweep-joins',
      'rooms.reconcile',
      'rooms.refresh-author',
      'rooms.fill',
      'activity.read',
      'notify.walk',
      'media.process.file',
      'keylog.run',
      'zip-shares.load',
      'bundle.keep',
    ]);
  });

  it('record-notices.send takes a run, its kind, the list run id and a body key', () => {
    expect(JOB_POLICIES['record-notices.send']).toBe('singleton');
    const schema = JOB_PAYLOADS['record-notices.send'];
    const goLive: JobPayload<'record-notices.send'> = {
      runId: SAMPLE_ID,
      kind: 'body_go_live',
      listRunId: '20270301T120000Z',
      bodyKey: 'zz-fixture-house',
    };
    const committee: JobPayload<'record-notices.send'> = {
      runId: SAMPLE_ID,
      kind: 'committee_listed',
      listRunId: '20270301T120000Z',
      bodyKey: null,
    };
    expect(schema.parse(goLive)).toEqual(goLive);
    expect(schema.parse(committee)).toEqual(committee);
    expect(schema.safeParse({ ...goLive, kind: 'member' }).success).toBe(false);
    expect(schema.safeParse({ ...goLive, email: 'fixture@example.test' }).success).toBe(false);
    expect(schema.safeParse({ ...goLive, runId: 'not-a-uuid' }).success).toBe(false);
    expect(walkSchema('record-notices.send', schema).violations).toEqual([]);
  });

  it('a notice payload refuses a list run id of another form', () => {
    const base = {
      runId: SAMPLE_ID,
      kind: 'committee_listed',
      listRunId: '20270301T120000Z',
      bodyKey: null,
    };
    for (const listRunId of [
      '2027-03-01T12:00:00Z',
      '20270301T120000',
      '20270301T120000Z-records',
      '20270301t120000z',
      '',
    ]) {
      expect(
        JOB_PAYLOADS['record-notices.send'].safeParse({ ...base, listRunId }).success,
        listRunId,
      ).toBe(false);
    }
  });

  it('a notice payload with a body key of 81 characters is refused', () => {
    const base = {
      runId: SAMPLE_ID,
      kind: 'body_go_live',
      listRunId: '20270301T120000Z',
    };
    const schema = JOB_PAYLOADS['record-notices.send'];
    expect(schema.safeParse({ ...base, bodyKey: 'a'.repeat(80) }).success).toBe(true);
    expect(schema.safeParse({ ...base, bodyKey: 'a'.repeat(81) }).success).toBe(false);
    expect(schema.safeParse({ ...base, bodyKey: '' }).success).toBe(false);
    expect(schema.safeParse({ ...base, bodyKey: 'US House' }).success).toBe(false);
  });

  it('the names the media jobs send before their handlers take ids only', () => {
    // In the job list's order: the moderation names, then the legal holds, the moderation clock,
    // the AI ledger and the replay log.
    expect(JOB_NAMES.slice(JOB_NAMES.indexOf('notify.deadlines'))).toEqual([
      'notify.deadlines',
      'media.process.video',
      'moderate.text',
      'moderate.release',
      'moderate.photo',
      'moderate.sweep',
      'legal.hold',
      'legal.destroy',
      'reports.sla',
      'ai.ledger-sync',
      'replay.log',
      'suggestions.build',
      'affinity.decay',
      'ml.export',
      'models.poll',
      'partitions.ensure',
      'filings.poll',
      'filings.match',
      'sitemap.build',
      'money.poll',
      'money.load',
      'record-reports.export',
      'record-overrides.export',
      'record-reports.sla',
      'data-ops.ingest',
      'data-ops.save-copy',
      'data-ops.digest',
      'data-engine.sync',
      'records.poll',
      'records.load',
      'record-notices.send',
      'places.overlaps',
      'rooms.sweep-joins',
      'rooms.reconcile',
      'rooms.refresh-author',
      'rooms.fill',
      'activity.read',
      'notify.walk',
      'media.process.file',
      'keylog.run',
      'zip-shares.load',
      'bundle.keep',
    ]);
    expect(JOB_POLICIES['moderate.photo']).toBe('standard');
    expect(JOB_POLICIES['legal.hold']).toBe('exclusive');
    expect(JOB_PAYLOADS['moderate.photo']).toBe(ModeratePhotoPayloadSchema);
    expect(JOB_PAYLOADS['legal.hold']).toBe(LegalHoldPayloadSchema);
    const photos: JobPayload<'moderate.photo'>[] = [
      { target: 'post_media', mediaId: SAMPLE_ID },
      { target: 'avatar', userId: SAMPLE_ID, uploadId: SAMPLE_ID },
      { target: 'person_photo', personId: SAMPLE_ID, uploadId: SAMPLE_ID },
    ];
    for (const photo of photos) {
      expect(JOB_PAYLOADS['moderate.photo'].parse(photo), photo.target).toEqual(photo);
    }
    expect(
      JOB_PAYLOADS['moderate.photo'].safeParse({ target: 'message', messageId: SAMPLE_ID }).success,
    ).toBe(false);
    const hold: JobPayload<'legal.hold'> = {
      holdId: SAMPLE_ID,
      reason: 'ncmec_report',
      targetType: 'user',
      targetId: SAMPLE_ID,
      adminId: null,
    };
    expect(JOB_PAYLOADS['legal.hold'].parse(hold)).toEqual(hold);
    expect(JOB_PAYLOADS['legal.hold'].safeParse({ ...hold, adminId: undefined }).success).toBe(
      false,
    );
    expect(JOB_PAYLOADS['legal.hold'].safeParse({ ...hold, note: 'x' }).success).toBe(false);
    for (const name of ['moderate.photo', 'legal.hold'] as const) {
      expect(walkSchema(name, JOB_PAYLOADS[name]).violations, name).toEqual([]);
    }
  });

  it('the data operations jobs, their payloads and policies', () => {
    expect(
      JOB_NAMES.slice(
        JOB_NAMES.indexOf('record-reports.sla') + 1,
        JOB_NAMES.indexOf('data-ops.digest') + 1,
      ),
    ).toEqual(['data-ops.ingest', 'data-ops.save-copy', 'data-ops.digest']);
    expect(JOB_POLICIES['data-ops.ingest']).toBe('stately');
    expect(JOB_POLICIES['data-ops.save-copy']).toBe('standard');
    expect(JOB_POLICIES['data-ops.digest']).toBe('stately');
    for (const name of ['data-ops.ingest', 'data-ops.digest', 'data-engine.sync'] as const) {
      expect(JOB_PAYLOADS[name].safeParse({}).success, name).toBe(true);
      expect(JOB_PAYLOADS[name].safeParse({ uploadId: SAMPLE_ID }).success, name).toBe(false);
    }
    const copy = JOB_PAYLOADS['data-ops.save-copy'];
    expect(copy.safeParse({ uploadId: SAMPLE_ID }).success).toBe(true);
    expect(copy.safeParse({}).success).toBe(false);
    expect(copy.safeParse({ uploadId: 'owner-saves/zz/u-x.pdf' }).success).toBe(false);
    expect(copy.safeParse({ uploadId: SAMPLE_ID, fileName: 'x.pdf' }).success).toBe(false);
  });

  it('the data digest alert takes flat short values', () => {
    const schema = JOB_PAYLOADS['ops.alert'];
    expect(OpsAlertKindSchema.options).toContain('data_digest');
    const values = {
      since: '2027-01-04',
      failures: 2,
      failure1: 'pipeline-crawl.yml · crawl: failure 2027-01-08',
      owner1: 'ZZ · Fixture item',
      ownerOpen: 7,
      link: 'https://admin.example.test/admin/data',
    };
    expect(schema.safeParse({ kind: 'data_digest', values }).success).toBe(true);
    expect(
      schema.safeParse({ kind: 'data_digest', values: { ...values, owner1: 'x'.repeat(121) } })
        .success,
    ).toBe(false);
  });

  it('reports.sla takes its scope and nothing else', () => {
    const schema = JOB_PAYLOADS['reports.sla'];
    expect(JOB_POLICIES['reports.sla']).toBe('stately');
    expect(schema.safeParse({ scope: 'hourly' }).success).toBe(true);
    expect(schema.safeParse({ scope: 'digest' }).success).toBe(true);
    expect(schema.safeParse({ scope: 'nightly' }).success).toBe(false);
    expect(schema.safeParse({ scope: 'hourly', extra: 1 }).success).toBe(false);
  });

  it("a bundle's events take the time of their first wait, and parse without it", () => {
    const deadline = {
      event: 'deadline_changed',
      declarationId: SAMPLE_ID,
      officeId: SAMPLE_ID,
      electionId: null,
      bundleId: SAMPLE_ID,
      changes: [{ field: 'closes_on', old: null, new: '2027-03-12', formId: null }],
    };
    const events = [
      deadline,
      { event: 'new_candidacy', candidacyId: SAMPLE_ID, bundleId: SAMPLE_ID },
      { event: 'new_registration', candidacyId: SAMPLE_ID, bundleId: SAMPLE_ID },
      { event: 'new_votes', bundleId: SAMPLE_ID, bodyKey: 'us-house' },
      { event: 'new_money', bundleId: SAMPLE_ID, scope: 'federal' },
      { event: 'office_news', bundleId: SAMPLE_ID },
      {
        event: 'government_ends',
        declarationId: SAMPLE_ID,
        officeId: SAMPLE_ID,
        bundleId: SAMPLE_ID,
      },
    ];
    for (const event of events) {
      expect(NotifyEventSchema.parse(event), event.event).toEqual(event);
      const waiting = { ...event, waitingSinceMs: 1_803_999_600_000 };
      expect(NotifyEventSchema.parse(waiting), event.event).toEqual(waiting);
    }
    const like = { event: 'like', postId: SAMPLE_ID, actorId: SAMPLE_ID };
    expect(NotifyEventSchema.safeParse({ ...like, waitingSinceMs: 1 }).success).toBe(false);
  });

  it('a record report alert parses', () => {
    for (const kind of ['record_report_due', 'record_report_overdue'] as const) {
      expect(
        JOB_PAYLOADS['notify.event'].safeParse({
          event: 'admin_alert',
          kind,
          subjectType: 'record_report',
          subjectId: SAMPLE_ID,
        }).success,
        kind,
      ).toBe(true);
    }
    expect(
      JOB_PAYLOADS['notify.email'].safeParse({ template: 'admin_alert', notificationId: SAMPLE_ID })
        .success,
    ).toBe(true);
  });

  it('a record report alert with a post subject is refused', () => {
    const alert = {
      event: 'admin_alert',
      kind: 'record_report_due',
      subjectType: 'record_report',
      subjectId: SAMPLE_ID,
    };
    expect(NotifyEventSchema.safeParse(alert).success).toBe(true);
    expect(NotifyEventSchema.safeParse({ ...alert, subjectType: 'post' }).success).toBe(false);
    expect(
      NotifyEventSchema.safeParse({ ...alert, kind: 'removal_due', subjectType: 'record_report' })
        .success,
    ).toBe(false);
    expect(
      NotifyEventSchema.safeParse({ ...alert, kind: 'auto_hidden', subjectType: 'post' }).success,
    ).toBe(true);
    expect(NotifyEventSchema.safeParse({ ...alert, subjectType: 'record' }).success).toBe(false);
    expect(NotifyEventSchema.safeParse({ ...alert, subjectId: 'r-1' }).success).toBe(false);
    expect(NotifyEventSchema.safeParse({ ...alert, note: 'x' }).success).toBe(false);
  });
});

describe('the filings jobs', () => {
  it('filings.match takes a bundle id and the approval, and nothing else', () => {
    const schema = JOB_PAYLOADS['filings.match'];
    expect(schema.safeParse({ bundleId: SAMPLE_ID, approved: true }).success).toBe(true);
    expect(schema.safeParse({ bundleId: SAMPLE_ID, approved: false }).success).toBe(true);
    expect(schema.safeParse({ bundleId: SAMPLE_ID, approved: false, mode: 'new' }).success).toBe(
      false,
    );
    expect(schema.safeParse({ bundleId: 'not-a-uuid', approved: false }).success).toBe(false);
    expect(schema.safeParse({ bundleId: SAMPLE_ID }).success).toBe(false);
  });

  it('filings.poll accepts {} only', () => {
    const schema = JOB_PAYLOADS['filings.poll'];
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ bundleId: SAMPLE_ID }).success).toBe(false);
  });

  it('both queues are singletons', () => {
    expect(JOB_POLICIES['filings.poll']).toBe('singleton');
    expect(JOB_POLICIES['filings.match']).toBe('singleton');
    expect(JOB_NAMES).toEqual(expect.arrayContaining(['filings.poll', 'filings.match']));
  });

  it('a new_candidacy event names the candidacy and its bundle, or no bundle', () => {
    const event = { event: 'new_candidacy', candidacyId: SAMPLE_ID, bundleId: SAMPLE_ID };
    expect(NotifyEventSchema.safeParse(event).success).toBe(true);
    expect(NotifyEventSchema.safeParse({ ...event, bundleId: null }).success).toBe(true);
    expect(NotifyEventSchema.safeParse({ ...event, officeId: SAMPLE_ID }).success).toBe(false);
    expect(
      NotifyEventSchema.safeParse({ event: 'new_candidacy', candidacyId: SAMPLE_ID }).success,
    ).toBe(false);
  });

  it('a new_registration event names the candidacy and its bundle, or no bundle', () => {
    const event = { event: 'new_registration', candidacyId: SAMPLE_ID, bundleId: SAMPLE_ID };
    expect(NotifyEventSchema.parse(event)).toEqual(event);
    expect(NotifyEventSchema.safeParse({ ...event, bundleId: null }).success).toBe(true);
    expect(NotifyEventSchema.safeParse({ ...event, officeId: SAMPLE_ID }).success).toBe(false);
    expect(
      NotifyEventSchema.safeParse({ event: 'new_registration', candidacyId: SAMPLE_ID }).success,
    ).toBe(false);
    expect(NotifyEventSchema.safeParse({ ...event, candidacyId: 'not-a-uuid' }).success).toBe(
      false,
    );
  });

  it('the bundle order and withdrawal gate alert kinds', () => {
    for (const kind of [
      'bundle_blocked',
      'parts_behind',
      'filings_missing',
      'filings_incomplete',
      'filings_withdrawal_gate',
    ]) {
      expect(OpsAlertKindSchema.safeParse(kind).success).toBe(true);
    }
    expect(
      JOB_PAYLOADS['ops.alert'].safeParse({
        kind: 'filings_withdrawal_gate',
        values: { bundleId: SAMPLE_ID, state: 'WA' },
      }).success,
    ).toBe(true);
  });
});

describe('the records and money notice events', () => {
  it('a new_votes event names its bundle and one body', () => {
    for (const bodyKey of ['us-house', 'us-senate', 'wa-house', 'legistar:fixture-city']) {
      const event = { event: 'new_votes', bundleId: SAMPLE_ID, bodyKey };
      expect(NotifyEventSchema.parse(event), bodyKey).toEqual(event);
    }
  });

  it('a new_votes event without its body key is refused', () => {
    expect(NotifyEventSchema.safeParse({ event: 'new_votes', bundleId: SAMPLE_ID }).success).toBe(
      false,
    );
    for (const bodyKey of [null, '', 'US House', 'a'.repeat(81)]) {
      expect(
        NotifyEventSchema.safeParse({ event: 'new_votes', bundleId: SAMPLE_ID, bodyKey }).success,
        String(bodyKey),
      ).toBe(false);
    }
    expect(NotifyEventSchema.safeParse({ event: 'new_votes', bodyKey: 'us-house' }).success).toBe(
      false,
    );
    expect(
      NotifyEventSchema.safeParse({
        event: 'new_votes',
        bundleId: SAMPLE_ID,
        bodyKey: 'us-house',
        scope: 'federal',
      }).success,
    ).toBe(false);
  });

  it('a new_money event names its bundle and one scope', () => {
    for (const scope of ['federal', 'WA', 'TX']) {
      const event = { event: 'new_money', bundleId: SAMPLE_ID, scope };
      expect(NotifyEventSchema.parse(event), scope).toEqual(event);
    }
  });

  it('a new_money event without its scope is refused', () => {
    expect(NotifyEventSchema.safeParse({ event: 'new_money', bundleId: SAMPLE_ID }).success).toBe(
      false,
    );
    for (const scope of [null, '', 'wa', 'Federal', 'USA', 'state:WA']) {
      expect(
        NotifyEventSchema.safeParse({ event: 'new_money', bundleId: SAMPLE_ID, scope }).success,
        String(scope),
      ).toBe(false);
    }
    expect(
      NotifyEventSchema.safeParse({
        event: 'new_money',
        bundleId: SAMPLE_ID,
        scope: 'federal',
        personIds: [SAMPLE_ID],
      }).success,
    ).toBe(false);
  });

  it('the long body key bound points at the new_votes event', () => {
    const option = NotifyEventSchema.options[14];
    expect(option.shape.event.value).toBe('new_votes');
  });
});

describe('the notification vocabularies', () => {
  it('notify schemas hold ids only', () => {
    const schemas = {
      NotifyEvent: NotifyEventSchema,
      NotifyPush: NotifyPushSchema,
      DeadlineChange: DeadlineChangeSchema,
    };
    for (const [name, schema] of Object.entries(schemas)) {
      const found = walkSchema(name, schema);
      expect(found.violations, name).toEqual([]);
      expect(found.leaves.length, name).toBeGreaterThan(0);
    }
    // The deadline values are a date, an HH:MM time or an integer, each found by the walk.
    const values = walkSchema('change', DeadlineChangeSchema).leaves.map((leaf) => leaf.path);
    expect(values).toContain('change.old|0');
    expect(values).toContain('change.old|1');
  });

  it('notify vocabularies', () => {
    expect(AccountNoticeKindSchema.options).toEqual([
      'suspended',
      'restored',
      'content_removed',
      'post_failed',
      'export_ready',
      'profile_reset',
      'links_approved',
      'links_rejected',
      'chat_removed',
      'chat_read_only',
      'way_in_added',
      'way_in_requested',
      'way_in_removed',
      'way_in_not_added',
    ]);
    expect(AdminAlertKindSchema.options).toEqual([
      'child_safety_report',
      'intimate_image_report',
      'intimate_image_request',
      'threat_report',
      'auto_hidden',
      'report_sla',
      'removal_due',
      'removal_overdue',
      'cybertip_task',
      'record_report_due',
      'record_report_overdue',
    ]);
    expect(GroupedPushTypeSchema.options).toEqual([
      'like',
      'comment',
      'reply',
      'repost',
      'follow',
      'tag',
      'help_offer',
      'public_declaration',
      'new_filing',
      'new_registration',
      'candidacy_changed',
      'new_vote',
      'new_money',
      'result_certified',
      'holder_changed',
      'room_reply',
    ]);
    expect(DeadlineChangeSchema.shape.field.options).toHaveLength(11);
  });

  it('a deadline_changed event holds 1 to 20 changes', () => {
    const change = { field: 'closes_on', old: '2027-03-05', new: '2027-03-12', formId: null };
    const event = {
      event: 'deadline_changed',
      declarationId: SAMPLE_ID,
      officeId: SAMPLE_ID,
      electionId: null,
      bundleId: null,
      changes: [change],
    };
    expect(NotifyEventSchema.parse(event)).toEqual(event);
    expect(
      NotifyEventSchema.safeParse({ ...event, changes: Array.from({ length: 20 }, () => change) })
        .success,
    ).toBe(true);
    expect(
      NotifyEventSchema.safeParse({ ...event, changes: Array.from({ length: 21 }, () => change) })
        .success,
    ).toBe(false);
    expect(NotifyEventSchema.safeParse({ ...event, changes: [] }).success).toBe(false);
  });

  it('a deadline change carries dates, times and integers only', () => {
    for (const value of ['2027-03-05', '12:00', 5000, null]) {
      expect(
        DeadlineChangeSchema.safeParse({ field: 'fee_cents', old: value, new: value, formId: null })
          .success,
        String(value),
      ).toBe(true);
    }
    for (const value of ['Fixture County Clerk', '2027-02-30', '12:00:00', 1.5]) {
      expect(
        DeadlineChangeSchema.safeParse({ field: 'fee_cents', old: value, new: null, formId: null })
          .success,
        String(value),
      ).toBe(false);
    }
    expect(
      DeadlineChangeSchema.safeParse({ field: 'party', old: null, new: null, formId: null })
        .success,
    ).toBe(false);
    expect(
      DeadlineChangeSchema.safeParse({
        field: 'form_status',
        old: null,
        new: null,
        formId: SAMPLE_ID,
        note: 'x',
      }).success,
    ).toBe(false);
  });

  it('events are strict and admit only the members built so far', () => {
    expect(
      NotifyEventSchema.safeParse({ event: 'public_declaration', declarationId: SAMPLE_ID })
        .success,
    ).toBe(true);
    expect(
      NotifyEventSchema.safeParse({
        event: 'public_declaration',
        declarationId: SAMPLE_ID,
        officeId: SAMPLE_ID,
      }).success,
    ).toBe(false);
    const notice = {
      event: 'account_notice',
      userId: SAMPLE_ID,
      kind: 'export_ready',
      subjectType: 'export',
      subjectId: SAMPLE_ID,
    };
    expect(NotifyEventSchema.safeParse(notice).success).toBe(true);
    expect(NotifyEventSchema.safeParse({ ...notice, kind: 'links_decided' }).success).toBe(false);
    expect(
      NotifyEventSchema.safeParse({ event: 'claim_decided', claimId: SAMPLE_ID, userId: SAMPLE_ID })
        .success,
    ).toBe(false);
    expect(
      NotifyEventSchema.safeParse({ event: 'like', postId: SAMPLE_ID, actorId: SAMPLE_ID, x: 1 })
        .success,
    ).toBe(false);
  });

  it('the social events of this milestone parse with ids only', () => {
    const events = [
      { event: 'like', postId: SAMPLE_ID, actorId: SAMPLE_ID },
      { event: 'comment_live', commentId: SAMPLE_ID },
      { event: 'repost', repostId: SAMPLE_ID },
      { event: 'follow', followerId: SAMPLE_ID, targetType: 'user', targetId: SAMPLE_ID },
      { event: 'follow', followerId: SAMPLE_ID, targetType: 'person', targetId: SAMPLE_ID },
      { event: 'post_live', postId: SAMPLE_ID },
      { event: 'report_decided', reportId: SAMPLE_ID },
    ];
    for (const event of events) {
      expect(NotifyEventSchema.parse(event), event.event).toEqual(event);
    }
    expect(
      NotifyEventSchema.safeParse({
        event: 'follow',
        followerId: SAMPLE_ID,
        targetType: 'office',
        targetId: SAMPLE_ID,
      }).success,
    ).toBe(false);
    expect(NotifyEventSchema.options.map((option) => option.shape.event.value)).toEqual([
      'like',
      'comment_live',
      'repost',
      'follow',
      'post_live',
      'help_offer',
      'new_candidacy',
      'new_registration',
      'public_declaration',
      'deadline_changed',
      'claim_decided',
      'report_decided',
      'account_notice',
      'admin_alert',
      'new_votes',
      'new_money',
      'government_ends',
      'office_news',
      'candidacy_changed',
      'chat_started',
      'discussion_added',
      'group_invited',
      'room_reply',
      'group_active',
    ]);
  });

  it('the chat events hold ids and nothing else', () => {
    for (const event of [
      { event: 'chat_started', conversationId: SAMPLE_ID, userId: SAMPLE_ID },
      { event: 'discussion_added', userId: SAMPLE_ID, roomId: SAMPLE_ID },
      { event: 'group_invited', invitationId: SAMPLE_ID },
      { event: 'room_reply', messageId: SAMPLE_ID },
      { event: 'group_active', roomId: SAMPLE_ID },
    ]) {
      expect(NotifyEventSchema.parse(event), event.event).toEqual(event);
      for (const extra of [{ body: 'text' }, { name: 'A group' }, { count: 1 }]) {
        expect(NotifyEventSchema.safeParse({ ...event, ...extra }).success, event.event).toBe(
          false,
        );
      }
    }
  });

  it('a push names a notification or a group of one type, for up to ten sessions', () => {
    expect(
      NotifyPushSchema.safeParse({
        kind: 'notification',
        notificationId: SAMPLE_ID,
        sessionIds: null,
      }).success,
    ).toBe(true);
    const group = {
      kind: 'group',
      userId: SAMPLE_ID,
      type: 'public_declaration',
      sessionIds: [SAMPLE_ID],
    };
    expect(NotifyPushSchema.safeParse(group).success).toBe(true);
    expect(NotifyPushSchema.safeParse({ ...group, type: 'like' }).success).toBe(true);
    for (const type of [
      'repost',
      'help_offer',
      'new_registration',
      'new_vote',
      'new_money',
      'result_certified',
      'holder_changed',
    ]) {
      expect(NotifyPushSchema.safeParse({ ...group, type }).success, type).toBe(true);
    }
    // A single type is never batched.
    for (const type of ['claim_decision', 'deadline_changed', 'government_ends', 'admin_alert']) {
      expect(NotifyPushSchema.safeParse({ ...group, type }).success, type).toBe(false);
    }
    expect(NotifyPushSchema.safeParse({ ...group, sessionIds: [] }).success).toBe(false);
    expect(
      NotifyPushSchema.safeParse({
        ...group,
        sessionIds: Array.from({ length: 11 }, () => SAMPLE_ID),
      }).success,
    ).toBe(false);
    const message = {
      kind: 'message',
      messageId: SAMPLE_ID,
      recipientId: SAMPLE_ID,
      sessionIds: null,
    };
    expect(NotifyPushSchema.parse(message)).toEqual(message);
    expect(NotifyPushSchema.safeParse({ ...message, sessionIds: [SAMPLE_ID] }).success).toBe(true);
    expect(NotifyPushSchema.safeParse({ ...message, recipientId: undefined }).success).toBe(false);
    // A push payload never carries the text it shows.
    expect(NotifyPushSchema.safeParse({ ...message, body: 'hello' }).success).toBe(false);
    const active = {
      kind: 'group_active',
      roomId: SAMPLE_ID,
      recipientId: SAMPLE_ID,
      sessionIds: null,
    };
    expect(NotifyPushSchema.parse(active)).toEqual(active);
    expect(NotifyPushSchema.safeParse({ ...active, sessionIds: [SAMPLE_ID] }).success).toBe(true);
    expect(NotifyPushSchema.safeParse({ ...active, roomId: undefined }).success).toBe(false);
    expect(NotifyPushSchema.safeParse({ ...active, body: 'hello' }).success).toBe(false);
    // Devices that were logged out are named nowhere in the job.
    expect(NotifyPushSchema.parse({ kind: 'signed_out' })).toEqual({ kind: 'signed_out' });
    expect(NotifyPushSchema.safeParse({ kind: 'signed_out', userId: SAMPLE_ID }).success).toBe(
      false,
    );
    const waiting = { kind: 'waiting', userId: SAMPLE_ID, sessionIds: null };
    expect(NotifyPushSchema.parse(waiting)).toEqual(waiting);
    // It says neither in which chat nor from whom.
    for (const extra of [{ chat: SAMPLE_ID }, { from: SAMPLE_ID }, { body: 'hello' }]) {
      expect(NotifyPushSchema.safeParse({ ...waiting, ...extra }).success).toBe(false);
    }
  });

  it('the notification queues are job names', () => {
    const after = JOB_NAMES.indexOf('tiles.prewarm') + 1;
    expect(JOB_NAMES.slice(after, after + 4)).toEqual([
      'notify.event',
      'notify.push',
      'notify.push-receipts',
      'notify.deadlines',
    ]);
    expect(JOB_PAYLOADS['notify.event']).toBe(NotifyEventSchema);
    expect(JOB_PAYLOADS['notify.push']).toBe(NotifyPushSchema);
  });

  it('the receipts payload holds row ids and an attempt', () => {
    const schema = JOB_PAYLOADS['notify.push-receipts'];
    for (const attempt of [1, 2]) {
      expect(schema.safeParse({ ticketRowIds: [SAMPLE_ID], attempt }).success).toBe(true);
    }
    expect(
      schema.safeParse({ ticketRowIds: Array.from({ length: 1000 }, () => SAMPLE_ID), attempt: 1 })
        .success,
    ).toBe(true);
    expect(schema.safeParse({ ticketRowIds: [], attempt: 1 }).success).toBe(false);
    expect(
      schema.safeParse({ ticketRowIds: Array.from({ length: 1001 }, () => SAMPLE_ID), attempt: 1 })
        .success,
    ).toBe(false);
    expect(schema.safeParse({ ticketRowIds: [SAMPLE_ID], attempt: 3 }).success).toBe(false);
    expect(schema.safeParse({ ticketRowIds: ['fixture-ticket-1'], attempt: 1 }).success).toBe(
      false,
    );
    expect(
      schema.safeParse({
        ticketRowIds: [SAMPLE_ID],
        attempt: 1,
        token: 'ExponentPushToken[fixture]',
      }).success,
    ).toBe(false);
  });

  it('the daily scan takes no data', () => {
    expect(JOB_PAYLOADS['notify.deadlines'].safeParse({}).success).toBe(true);
    expect(JOB_PAYLOADS['notify.deadlines'].safeParse({ x: 1 }).success).toBe(false);
  });
});

describe('the moderation and compliance payloads', () => {
  const STANDALONE = {
    'media.process.video': MediaProcessVideoPayloadSchema,
    'moderate.text': ModerateTextPayloadSchema,
    'moderate.release': ModerateReleasePayloadSchema,
    'moderate.photo': ModeratePhotoPayloadSchema,
    'moderate.sweep': ModerateSweepPayloadSchema,
    'legal.hold': LegalHoldPayloadSchema,
    'legal.destroy': LegalDestroyPayloadSchema,
    'reports.sla': ReportsSlaPayloadSchema,
    'ai.ledger-sync': AiLedgerSyncPayloadSchema,
    'replay.log': ReplayLogPayloadSchema,
    ModeratedTextKind: ModeratedTextKindSchema,
  };

  it('the new payloads hold ids only', () => {
    expect(Object.keys(STANDALONE)).toHaveLength(11);
    for (const [name, schema] of Object.entries(STANDALONE)) {
      const found = walkSchema(name, schema);
      expect(found.violations, name).toEqual([]);
    }
    expect(
      walkSchema('replay.log', ReplayLogPayloadSchema).leaves.map((leaf) => leaf.path),
    ).toEqual([
      'replay.log|0.kind',
      'replay.log|0.targetId',
      'replay.log|0.adminActionId',
      'replay.log|0.reason',
      'replay.log|0.under13',
      'replay.log|1.kind',
      'replay.log|1.tokenHash',
      'replay.log|1.reason',
      'replay.log|2.kind',
      'replay.log|2.accountId',
      'replay.log|2.identity',
      'replay.log|3.kind',
      'replay.log|3.accountId',
      'replay.log|3.stores[]',
      'replay.log|3.identity',
      'replay.log|3.cause',
      'replay.log|4.kind',
      'replay.log|4.accountId',
      'replay.log|4.stores[]',
    ]);
  });

  it('the compliance names take their standalone payloads and their policies', () => {
    expect(JOB_PAYLOADS['legal.destroy']).toBe(LegalDestroyPayloadSchema);
    expect(JOB_PAYLOADS['reports.sla']).toBe(ReportsSlaPayloadSchema);
    expect(JOB_PAYLOADS['ai.ledger-sync']).toBe(AiLedgerSyncPayloadSchema);
    expect(JOB_PAYLOADS['replay.log']).toBe(ReplayLogPayloadSchema);
    expect(JOB_POLICIES['legal.destroy']).toBe('standard');
    expect(JOB_POLICIES['reports.sla']).toBe('stately');
    expect(JOB_POLICIES['ai.ledger-sync']).toBe('stately');
    expect(JOB_POLICIES['replay.log']).toBe('standard');
    for (const name of ['legal.destroy', 'ai.ledger-sync', 'replay.log', 'reports.sla']) {
      expect(
        JOB_NAMES.filter((listed) => listed === name),
        name,
      ).toHaveLength(1);
    }
    for (const sample of [{ scope: 'weekly' }, {}, { scope: 'hourly', x: 1 }]) {
      expect(JOB_PAYLOADS['reports.sla'].safeParse(sample).success, JSON.stringify(sample)).toBe(
        false,
      );
    }
  });

  it('the moderation names take their payloads, with their handlers', () => {
    expect(JOB_PAYLOADS['moderate.text']).toBe(ModerateTextPayloadSchema);
    expect(JOB_PAYLOADS['moderate.release']).toBe(ModerateReleasePayloadSchema);
    expect(JOB_PAYLOADS['moderate.sweep']).toBe(ModerateSweepPayloadSchema);
    expect(JOB_POLICIES['moderate.text']).toBe('standard');
    expect(JOB_POLICIES['moderate.release']).toBe('standard');
    expect(JOB_POLICIES['moderate.sweep']).toBe('stately');
    const texts: JobPayload<'moderate.text'>[] = [
      { kind: 'caption', targetId: SAMPLE_ID, reason: 'keyword' },
      { kind: 'comment', targetId: SAMPLE_ID, reason: 'new_account' },
      { kind: 'bio', targetId: SAMPLE_ID, reason: 'report' },
    ];
    for (const text of texts) {
      expect(JOB_PAYLOADS['moderate.text'].parse(text), text.kind).toEqual(text);
    }
    expect(JOB_PAYLOADS['moderate.text'].safeParse({ ...texts[0], kind: 'message' }).success).toBe(
      false,
    );
    expect(JOB_PAYLOADS['moderate.text'].safeParse({ ...texts[0], text: 'x' }).success).toBe(false);
    const release: JobPayload<'moderate.release'> = { kind: 'caption', targetId: SAMPLE_ID };
    expect(JOB_PAYLOADS['moderate.release'].parse(release)).toEqual(release);
    expect(
      JOB_PAYLOADS['moderate.release'].safeParse({ ...release, reason: 'keyword' }).success,
    ).toBe(false);
    expect(JOB_PAYLOADS['moderate.sweep'].parse({})).toEqual({});
    expect(JOB_PAYLOADS['moderate.sweep'].safeParse({ x: 1 }).success).toBe(false);
    for (const name of ['moderate.text', 'moderate.release', 'moderate.sweep'] as const) {
      expect(walkSchema(name, JOB_PAYLOADS[name]).violations, name).toEqual([]);
    }
  });

  it('the stuck items alert kind', () => {
    expect(
      JOB_PAYLOADS['ops.alert'].safeParse({
        kind: 'stuck_items',
        values: { what: 'moderation', count: 21 },
      }).success,
    ).toBe(true);
  });

  it('media.process.video names a post medium by its id, with its handler', () => {
    expect(JOB_NAMES.indexOf('media.process.video')).toBe(
      JOB_NAMES.indexOf('notify.deadlines') + 1,
    );
    expect(JOB_POLICIES['media.process.video']).toBe('standard');
    expect(JOB_PAYLOADS['media.process.video']).toBe(MediaProcessVideoPayloadSchema);
    const schema = JOB_PAYLOADS['media.process.video'];
    const video: JobPayload<'media.process.video'> = { target: 'post_media', mediaId: SAMPLE_ID };
    expect(schema.parse(video)).toEqual(video);
    expect(schema.safeParse({ ...video, mediaId: 'not-a-uuid' }).success).toBe(false);
    expect(schema.safeParse({ ...video, key: 'incoming/x.mp4' }).success).toBe(false);
    expect(
      schema.safeParse({ target: 'avatar', userId: SAMPLE_ID, uploadId: SAMPLE_ID }).success,
    ).toBe(false);
    expect(walkSchema('media.process.video', schema).violations).toEqual([]);
  });

  it('payloads are strict and exact', () => {
    const text = { kind: 'caption', targetId: SAMPLE_ID, reason: 'keyword' };
    expect(ModerateTextPayloadSchema.safeParse(text).success).toBe(true);
    expect(ModerateTextPayloadSchema.safeParse({ ...text, kind: 'message' }).success).toBe(false);
    expect(ModerateTextPayloadSchema.safeParse({ ...text, body: 'x' }).success).toBe(false);
    expect(
      ModerateReleasePayloadSchema.safeParse({ kind: 'bio', targetId: SAMPLE_ID }).success,
    ).toBe(true);
    expect(
      ModerateReleasePayloadSchema.safeParse({
        kind: 'bio',
        targetId: SAMPLE_ID,
        reason: 'keyword',
      }).success,
    ).toBe(false);
    const hold = {
      holdId: SAMPLE_ID,
      reason: 'ncmec_report',
      targetType: 'post_media',
      targetId: SAMPLE_ID,
      adminId: null,
    };
    expect(LegalHoldPayloadSchema.safeParse(hold).success).toBe(true);
    expect(LegalHoldPayloadSchema.safeParse({ ...hold, adminId: SAMPLE_ID }).success).toBe(true);
    expect(LegalHoldPayloadSchema.safeParse({ ...hold, targetType: 'office' }).success).toBe(false);
    expect(LegalDestroyPayloadSchema.safeParse({ holdId: SAMPLE_ID, adminId: null }).success).toBe(
      false,
    );
    const replay = {
      kind: 'user_suspended',
      targetId: SAMPLE_ID,
      adminActionId: null,
      reason: 'spam',
    };
    expect(ReplayLogPayloadSchema.safeParse(replay).success).toBe(true);
    expect(ReplayLogPayloadSchema.safeParse({ ...replay, reason: null }).success).toBe(true);
    for (const kind of ['post_deleted', 'comment_deleted']) {
      expect(ReplayLogPayloadSchema.safeParse({ ...replay, kind, reason: null }).success).toBe(
        true,
      );
    }
    expect(ReplayLogPayloadSchema.safeParse({ ...replay, reason: 'legal_hold' }).success).toBe(
      false,
    );
    // Absent is the only way to say no.
    expect(ReplayLogPayloadSchema.safeParse({ ...replay, under13: true }).success).toBe(true);
    expect(ReplayLogPayloadSchema.safeParse({ ...replay, under13: false }).success).toBe(false);
    const ended = { kind: 'session_ended', tokenHash: 'a'.repeat(64), isClosed: false };
    expect(ReplayLogPayloadSchema.safeParse(ended).success).toBe(true);
    // Nothing that says whose session it was.
    expect(ReplayLogPayloadSchema.safeParse({ ...ended, userId: SAMPLE_ID }).success).toBe(false);
    expect(ReplayLogPayloadSchema.safeParse({ ...ended, isClosed: undefined }).success).toBe(false);
    const why = { ...ended, isClosed: true, reason: 'way_in_removed' };
    expect(ReplayLogPayloadSchema.safeParse(why).success).toBe(true);
    expect(ReplayLogPayloadSchema.safeParse({ ...why, reason: 'lost' }).success).toBe(false);
    const list = { kind: 'device_list', accountId: SAMPLE_ID, identity: 'b'.repeat(96), number: 1 };
    expect(ReplayLogPayloadSchema.safeParse(list).success).toBe(true);
    expect(ReplayLogPayloadSchema.safeParse({ ...list, number: 0 }).success).toBe(false);
    const aside = {
      kind: 'stores_aside',
      accountId: SAMPLE_ID,
      stores: [SAMPLE_ID],
      identity: null,
    };
    expect(ReplayLogPayloadSchema.safeParse(aside).success).toBe(true);
    expect(ReplayLogPayloadSchema.safeParse({ ...aside, stores: [] }).success).toBe(false);
    expect(ReplayLogPayloadSchema.safeParse({ ...aside, cause: 'fresh_start' }).success).toBe(true);
    const back = { kind: 'stores_back', accountId: SAMPLE_ID, stores: [SAMPLE_ID] };
    expect(ReplayLogPayloadSchema.safeParse(back).success).toBe(true);
    const photo = { target: 'post_media', mediaId: SAMPLE_ID };
    expect(ModeratePhotoPayloadSchema.safeParse(photo).success).toBe(true);
    expect(
      ModeratePhotoPayloadSchema.safeParse({
        target: 'person_photo',
        personId: SAMPLE_ID,
        uploadId: SAMPLE_ID,
      }).success,
    ).toBe(true);
    expect(
      ModeratePhotoPayloadSchema.safeParse({ target: 'message', messageId: SAMPLE_ID }).success,
    ).toBe(false);
    expect(ModeratePhotoPayloadSchema.safeParse({ ...photo, key: 'incoming/x.jpg' }).success).toBe(
      false,
    );
    expect(MediaProcessVideoPayloadSchema.safeParse(photo).success).toBe(true);
    expect(
      MediaProcessVideoPayloadSchema.safeParse({ target: 'avatar', userId: SAMPLE_ID }).success,
    ).toBe(false);
    for (const schema of [ModerateSweepPayloadSchema, AiLedgerSyncPayloadSchema]) {
      expect(schema.safeParse({}).success).toBe(true);
      expect(schema.safeParse({ a: 1 }).success).toBe(false);
    }
    expect(ModeratedTextKindSchema.options).toEqual(['caption', 'comment', 'bio']);
  });

  it('a person follow parses', () => {
    const event = {
      event: 'follow',
      followerId: SAMPLE_ID,
      targetType: 'person',
      targetId: SAMPLE_ID,
    };
    expect(NotifyEventSchema.parse(event)).toEqual(event);
    expect(NotifyEventSchema.safeParse({ ...event, personId: SAMPLE_ID }).success).toBe(false);
  });

  it('a help offer event parses and refuses an extra key', () => {
    const event = { event: 'help_offer', userId: SAMPLE_ID, candidateUserId: SAMPLE_ID };
    expect(NotifyEventSchema.parse(event)).toEqual(event);
    expect(NotifyEventSchema.safeParse({ ...event, conversationId: SAMPLE_ID }).success).toBe(
      false,
    );
    expect(NotifyEventSchema.safeParse({ ...event, candidateUserId: 'not-a-uuid' }).success).toBe(
      false,
    );
    expect(walkSchema('help_offer', NotifyEventSchema).violations).toEqual([]);
  });

  it('a claim decision event parses', () => {
    const event = { event: 'claim_decided', claimId: SAMPLE_ID };
    expect(NotifyEventSchema.parse(event)).toEqual(event);
    expect(NotifyEventSchema.safeParse({ event: 'claim_decided' }).success).toBe(false);
    expect(NotifyEventSchema.safeParse({ ...event, status: 'approved' }).success).toBe(false);
  });

  it('a links notice with a person subject parses', () => {
    for (const kind of ['links_approved', 'links_rejected']) {
      const notice = {
        event: 'account_notice',
        userId: SAMPLE_ID,
        kind,
        subjectType: 'person',
        subjectId: SAMPLE_ID,
      };
      expect(NotifyEventSchema.parse(notice), kind).toEqual(notice);
    }
    expect(
      NotifyEventSchema.safeParse({
        event: 'account_notice',
        userId: SAMPLE_ID,
        kind: 'links_approved',
        subjectType: 'office',
        subjectId: SAMPLE_ID,
      }).success,
    ).toBe(false);
  });

  it('a person photo media target parses', () => {
    const schema = JOB_PAYLOADS['media.process.image'];
    const payload: JobPayload<'media.process.image'> = {
      target: 'person_photo',
      personId: SAMPLE_ID,
      uploadId: SAMPLE_ID,
    };
    expect(schema.parse(payload)).toEqual(payload);
    expect(schema.safeParse({ target: 'person_photo', personId: SAMPLE_ID }).success).toBe(false);
    expect(schema.safeParse({ ...payload, key: 'incoming/x.jpg' }).success).toBe(false);
  });

  it('a person photo cleanup parses', () => {
    const schema = JOB_PAYLOADS['uploads.cleanup'];
    const payload: JobPayload<'uploads.cleanup'> = {
      scope: 'person_photo',
      personId: SAMPLE_ID,
      uploadId: SAMPLE_ID,
    };
    expect(schema.parse(payload)).toEqual(payload);
    expect(schema.safeParse({ scope: 'person_photo', uploadId: SAMPLE_ID }).success).toBe(false);
    expect(schema.safeParse({ ...payload, prefix: 'people/' }).success).toBe(false);
  });

  it('a person photo second look parses', () => {
    const schema = JOB_PAYLOADS['moderate.photo'];
    const payload: JobPayload<'moderate.photo'> = {
      target: 'person_photo',
      personId: SAMPLE_ID,
      uploadId: SAMPLE_ID,
    };
    expect(schema.parse(payload)).toEqual(payload);
    expect(schema.safeParse({ ...payload, personId: 'not-a-uuid' }).success).toBe(false);
    expect(schema.safeParse({ ...payload, userId: SAMPLE_ID }).success).toBe(false);
  });

  it('the rest of a load goes on from a place that names no follower', () => {
    const schema = JOB_PAYLOADS['notify.walk'];
    const load = { event: 'new_votes', bundleId: SAMPLE_ID, bodyKey: 'us-house' } as const;
    const from = {
      part: 'office',
      targetId: SAMPLE_ID,
      personId: null,
      accountsSinceMs: 1_830_000_000_000,
    } as const;
    const payload: JobPayload<'notify.walk'> = { load, from };
    expect(schema.parse(payload)).toEqual(payload);
    expect(schema.safeParse({ load }).success).toBe(false);
    expect(schema.safeParse({ load, from: { ...from, userId: SAMPLE_ID } }).success).toBe(false);
    const like = { event: 'like', postId: SAMPLE_ID, actorId: SAMPLE_ID };
    expect(schema.safeParse({ load: like, from }).success).toBe(false);
  });
});
