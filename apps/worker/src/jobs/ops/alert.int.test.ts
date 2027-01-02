import { captureLogs } from '@citizenrun/db/testing';
import { OpsAlertKindSchema, createI18n, newId } from '@citizenrun/shared';
import type { OpsAlertKind } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { runJob } from '../../testing/job.ts';
import { PermanentJobError } from '../types.ts';
import { opsAlertJob } from './alert.ts';

const APP_NAME = createI18n().services.interpolator.interpolate('{{appName}}', {}, 'en', {});

// Sample values for every kind; a kind added to the enum without a row here fails to compile.
const SAMPLES = {
  job_failed: {
    queue: 'backup.check',
    jobId: '0195d2c4-0000-7000-8000-000000000001',
    errorClass: 'TypeError',
  },
  dump_stale: { hoursSinceNewest: 40 },
  connections_high: { count: 85, max: 100 },
  db_size_high: { gb: 15, pct: '30%' },
  db_logging_paused: { flag: 'feed_features_on', pct: '70%' },
  partition_missing: { table: 'feed_events' },
  bundle_stale: { hoursSince: 49 },
  lane_late: {
    lane: 'people',
    hoursSince: 4,
    version: '20270115T060000Z-full',
    reason: 'rejected by references',
  },
  bundle_rejected: {
    bundleId: '0195d2c4-0000-7000-8000-000000000002',
    version: '20270115T060000Z-full',
    gate: 'checksums',
  },
  bundle_held: {
    bundleId: '0195d2c4-0000-7000-8000-000000000002',
    version: '20270115T060000Z-full',
  },
  bundle_blocked: { bundleId: '0195d2c4-0000-7000-8000-000000000002' },
  parts_behind: {
    bundleId: '0195d2c4-0000-7000-8000-000000000002',
    parts: 'LA (3 days), NY-city (4 days)',
  },
  filings_withdrawal_gate: { bundleId: '0195d2c4-0000-7000-8000-000000000002', state: 'WA' },
  filings_missing: {
    bundleId: '0195d2c4-0000-7000-8000-000000000002',
    source: 'wa-sos',
    state: 'WA',
    missing: 4,
    known: 31,
  },
  filings_incomplete: {
    bundleId: '0195d2c4-0000-7000-8000-000000000002',
    source: 'wa-sos',
    state: 'WA',
    badRows: 20,
    days: 9,
  },
  results_dark_states: {
    date: '2026-12-29',
    darkCount: 2,
    halfDarkCount: 1,
    newCount: 1,
    darkStates: 'AR, IN',
    halfDarkStates: 'WI',
  },
  model_rejected: { name: 'feed_engage', version: '20270104-aaaaaaa', reason: 'parity_failed' },
  push_credentials: {},
  email_refused: {},
  cost_projection: { line: 'storage', value: 700_000_000_000, projected: 1050, threshold: 1000 },
  visitor_reading_high: { reading: 'list', value: 250_000, usual: 40_000, threshold: 200_000 },
  reads_degraded: { read: 'last_good', minutes: 15, threshold: 15 },
  pipeline_job_alarm: {
    workflow: 'pipeline-results.yml',
    job: 'results (TX, weekly)',
    reason: 'failed',
    conclusion: 'failure',
    hoursSince: 31,
  },
  legal_hold_expiring: { holdId: '0190a3c4-0000-7000-8000-000000000001' },
  moderation_digest: {
    reports: 0,
    heldMedia: 0,
    heldText: 0,
    claims: 0,
    filings: 4,
    fieldReports: 2,
    removals: 1,
    links: 0,
    recordReports: 3,
    recordReportsOverdue: 1,
    recordHolds: 2,
  },
  sweep_stopped: { place: 'incoming', found: 900, objects: 1200, threshold: 500 },
  stuck_items: { what: 'moderation', count: 21 },
  data_digest: {
    since: '2027-01-04',
    failures: 1,
    failure1: 'pipeline-crawl.yml · crawl: failure 2027-01-08',
    newBlockers: 0,
    cleared: 0,
    received: 0,
    ownerOpen: 1,
    ownerEmailed: 0,
    ownerReceived: 0,
    owner1: 'ZZ · Fixture item',
    link: 'https://admin.example.test/admin/data',
  },
  protected_chats_growing: { gained: 620, total: 4100 },
  protected_answer_left_out: { what: 'device', count: 1 },
  key_log_unset: {},
  key_log_stopped: { why: 'split' },
  key_log_late: { waiting: 1200, minutes: 75, signedMinutes: 12 },
  key_log_refused: { count: 2 },
  key_log_dump_stale: { hoursSinceNewest: 40 },
  database_put_back: {},
  restore_mark_stuck: {},
  worker_away_at_start: { lastCounted: '2027-01-01T10:00:00.123Z' },
  store_key_changed: { version: 2 },
  key_log_damaged: {},
} as const satisfies Record<OpsAlertKind, Readonly<Record<string, string | number | null>>>;

class RejectingMailer extends CaptureMailer {
  override sendEmail(): Promise<void> {
    return Promise.reject(new PermanentJobError('The provider refused the message.'));
  }
}

function lines(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

describe('J-ops.alert', () => {
  it('renders every kind in the enum with sample values and no missing key', async () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...OpsAlertKindSchema.options].sort());
    for (const kind of OpsAlertKindSchema.options) {
      const result = await runJob(opsAlertJob, { kind, values: SAMPLES[kind] });
      expect(result.outcome, kind).toBe('completed');
      expect(result.mailer.sent, kind).toHaveLength(1);
      const [email] = result.mailer.sent;
      expect(email?.subject.startsWith(`[${APP_NAME} ci]`), kind).toBe(true);
      for (const part of [email?.subject, email?.text, email?.html]) {
        expect(part, kind).toBeTypeOf('string');
        expect(part, kind).not.toContain('{{');
        expect(part, kind).not.toContain('opsAlert');
      }
    }
    expect(lines('ops.alert.sent').map((line) => line.kind)).toEqual([
      ...OpsAlertKindSchema.options,
    ]);
  });

  it('the stuck items alert names what and how many', async () => {
    const result = await runJob(opsAlertJob, { kind: 'stuck_items', values: SAMPLES.stuck_items });
    expect(result.outcome).toBe('completed');
    const [email] = result.mailer.sent;
    expect(email?.subject).toBe(`[${APP_NAME} ci] Items need attention: moderation`);
    expect(email?.text.startsWith('21 items of moderation were stuck or overdue.')).toBe(true);
  });

  it('the model rejected alert names the model and the code', async () => {
    const result = await runJob(opsAlertJob, {
      kind: 'model_rejected',
      values: SAMPLES.model_rejected,
    });
    expect(result.outcome).toBe('completed');
    const [email] = result.mailer.sent;
    expect(email?.subject).toBe(`[${APP_NAME} ci] Model feed_engage 20270104-aaaaaaa rejected`);
    expect(email?.text.startsWith('The model failed registration: parity_failed.')).toBe(true);
  });

  it('one email to every admin address', async () => {
    const jobId = newId();
    const result = await runJob(
      opsAlertJob,
      { kind: 'job_failed', values: SAMPLES.job_failed },
      { jobId, env: { ADMIN_EMAILS: 'admin@example.test,second@example.test' } },
    );
    expect(result.outcome).toBe('completed');
    expect(result.mailer.sent).toHaveLength(1);
    const [email] = result.mailer.sent;
    expect(email?.to).toEqual(['admin@example.test', 'second@example.test']);
    expect(email?.idempotencyKey).toBe(`job:${jobId}`);
    expect(email?.headers).toEqual({});
    expect(Object.keys(email?.headers ?? {})).not.toContain('List-Unsubscribe');
    expect(email?.replyTo).toBeNull();
    expect(email?.subject).toBe(`[${APP_NAME} ci] A job failed three times: backup.check`);
  });

  it('is idempotent', async () => {
    const jobId = newId();
    const mailer = new CaptureMailer();
    const payload = { kind: 'dump_stale', values: SAMPLES.dump_stale } as const;
    const first = await runJob(opsAlertJob, payload, { jobId, mailer });
    const second = await runJob(opsAlertJob, payload, { jobId, mailer, retryCount: 1 });
    expect([first.outcome, second.outcome]).toEqual(['completed', 'completed']);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.idempotencyKey).toBe(`job:${jobId}`);
  });

  it('a null value reads not known yet', async () => {
    const result = await runJob(opsAlertJob, {
      kind: 'dump_stale',
      values: { hoursSinceNewest: null },
    });
    expect(result.mailer.sent[0]?.text).toContain('Age in hours: not known yet.');
    expect(result.mailer.sent[0]?.html).toContain('Age in hours: not known yet.');
  });

  it('the retry path', async () => {
    const mailer = new CaptureMailer();
    mailer.failNext('5xx');
    const result = await runJob(
      opsAlertJob,
      { kind: 'job_failed', values: SAMPLES.job_failed },
      { mailer },
    );
    expect(result.outcome).toBe('failed');
    expect(mailer.sent).toEqual([]);
    expect(lines('ops.alert.sent')).toEqual([]);
    expect(lines('job.failed')).toEqual([
      expect.objectContaining({ level: 'warn', errorClass: 'RetryableJobError' }),
    ]);
  });

  it('the permanent path', async () => {
    const mailer = new RejectingMailer();
    const result = await runJob(
      opsAlertJob,
      { kind: 'job_failed', values: SAMPLES.job_failed },
      { mailer },
    );
    expect(result.outcome).toBe('completed');
    expect(mailer.sent).toEqual([]);
    expect(lines('ops.alert.rejected')).toEqual([
      expect.objectContaining({ level: 'error', kind: 'job_failed' }),
    ]);
    expect(lines('ops.alert.sent')).toEqual([]);
  });

  it('no recipient in local without admin addresses', async () => {
    const result = await runJob(
      opsAlertJob,
      { kind: 'job_failed', values: SAMPLES.job_failed },
      { env: { APP_ENV: 'local', ADMIN_EMAILS: undefined } },
    );
    expect(result.outcome).toBe('completed');
    expect(result.ctx.env.ADMIN_EMAILS).toBeNull();
    expect(result.mailer.sent).toEqual([]);
    expect(lines('ops.alert.no_recipient')).toEqual([
      expect.objectContaining({ level: 'warn', kind: 'job_failed' }),
    ]);
    expect(lines('ops.alert.sent')).toEqual([]);
  });

  it('no values key outside the schema is accepted', async () => {
    const result = await runJob(opsAlertJob, { kind: 'job_failed', values: { 'Bad-Key': 1 } });
    expect(result.outcome).toBe('permanent');
    expect(result.mailer.sent).toEqual([]);
  });

  it('push credentials alert', async () => {
    const result = await runJob(
      opsAlertJob,
      { kind: 'push_credentials', values: {} },
      { env: { ADMIN_EMAILS: 'admin@example.test,second@example.test' } },
    );
    expect(result.outcome).toBe('completed');
    expect(result.mailer.sent).toHaveLength(1);
    const [email] = result.mailer.sent;
    expect(email?.to).toEqual(['admin@example.test', 'second@example.test']);
    expect(email?.subject).toBe(`[${APP_NAME} ci] Push credentials rejected`);
    expect(email?.text).toContain(
      "The push service rejected the app's credentials. Check the APNs key and the FCM key in EAS.",
    );
    for (const part of [email?.subject, email?.text, email?.html]) {
      expect(part).not.toContain('{{');
      expect(part).not.toContain('opsAlert');
    }
    expect(lines('ops.alert.sent')).toEqual([
      expect.objectContaining({ kind: 'push_credentials' }),
    ]);
  });

  it('logs no recipient, subject or value', async () => {
    await runJob(
      opsAlertJob,
      { kind: 'job_failed', values: SAMPLES.job_failed },
      { env: { ADMIN_EMAILS: 'admin@example.test,second@example.test' } },
    );
    const raw = captureLogs()
      .lines.map((line) => line.raw)
      .join('\n');
    expect(raw).not.toContain('example.test');
    expect(raw).not.toContain('A job failed three times');
    expect(raw).not.toContain('TypeError');
  });
});
