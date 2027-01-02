import {
  accountNoticeRow,
  adminAlertRow,
  authIdentities,
  deadlineChangedRow,
  deadlineReminderRow,
  governmentEndsRow,
  filingTracks,
  declarations,
  passkeys,
  rateLimits,
  removalRequests,
  usageCounters,
  users,
  withEmailCounters,
} from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertNotification,
  insertOffice,
  insertPasskey,
  insertRateCounter,
  insertRemovalRequest,
  insertUser,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import { BRAND, createLogger, newId } from '@citizenrun/shared';
import type * as Shared from '@citizenrun/shared';
import type { DeadlineChangeField } from '@citizenrun/shared';
import { loadKeyRing, readNotMe, verifyToken, wayRef } from '@citizenrun/shared/crypto';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testWorkerEnv } from '../../testing/env.ts';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { runJob } from '../../testing/job.ts';
import { uncountUserEmail } from './email-cap.ts';
import { notifyEmail } from './email.ts';

// The brand's contacts as a case sets them: null, as brand.json holds them until the owner gives
// them, or the fixture brand of TEST-email-webhook. Read through a getter, so a case sets them
// before it runs the job.
const brand = vi.hoisted(() => ({
  contacts: { supportEmail: null as string | null, postalAddress: null as string | null },
}));

vi.mock('@citizenrun/shared', async (importOriginal) => {
  const real = await importOriginal<typeof Shared>();
  return {
    ...real,
    BRAND: {
      ...real.BRAND,
      get contacts() {
        return { ...real.BRAND.contacts, ...brand.contacts };
      },
    },
  };
});

const FIXTURE_CONTACTS = {
  supportEmail: 'support@example.test',
  postalAddress: 'Fixture Address, Fixture City, ZZ 00000',
};

beforeEach(() => {
  brand.contacts = { supportEmail: null, postalAddress: null };
});

// The job is created late on 5 March (UTC) and runs early on 6 March: the date is the creation day.
const CREATED_ON = new Date('2027-03-05T23:30:00.000Z');
const RUNS_AT = '2027-03-06T00:10:00.000Z';
const RUN_DAY = new Date('2027-03-06T00:00:00.000Z');

const GOOGLE_SENTENCE = 'Sign in with Google was added to your account on March 5, 2027.';

function lines(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

function anyLineHolds(text: string): boolean {
  return captureLogs().lines.some((line) => line.raw.includes(text));
}

async function capRows(): Promise<{ key: string; windowStart: string; count: number }[]> {
  const rows = await getTestDb().select().from(rateLimits);
  return rows.map((row) => ({
    key: row.key,
    windowStart: row.windowStart.toISOString(),
    count: row.count,
  }));
}

function payloadFor(userId: string, provider: 'email' | 'apple' | 'google' = 'google') {
  return { template: 'signin_method_added', userId, provider } as const;
}

function runOptions(jobId: string, mailer?: CaptureMailer) {
  return {
    clock: new FakeClock(RUNS_AT),
    job: { id: jobId, createdOn: CREATED_ON },
    ...(mailer === undefined ? {} : { mailer }),
  };
}

describe('J-notify.email', () => {
  it('tells of a removed passkey', async () => {
    const user = await insertUser(getTestDb());
    const payload = {
      template: 'signin_method_removed',
      userId: user.id,
      provider: 'passkey',
    } as const;
    const result = await runJob(notifyEmail, payload, runOptions(newId()));
    expect(result.mailer.sent.map(({ to, subject }) => [to, subject])).toEqual([
      [[user.email], `A sign-in method was removed from your ${BRAND.displayName} account`],
    ]);
  });

  it("sends the notice to the user's address", async () => {
    const user = await insertUser(getTestDb());
    const jobId = newId();
    const result = await runJob(notifyEmail, payloadFor(user.id), runOptions(jobId));

    expect(result.outcome).toBe('completed');
    expect(result.mailer.sent).toHaveLength(1);
    const [email] = result.mailer.sent;
    expect(email?.to).toEqual([user.email]);
    expect(email?.idempotencyKey).toBe(`job:${jobId}`);
    expect(email?.subject).toBe(`A sign-in method was added to your ${BRAND.displayName} account`);
    expect(email?.text).toContain(GOOGLE_SENTENCE);
    expect(email?.html).toContain('<html lang="en">');
    // Neither contact is known yet: no support sentence, no reply address, no address line.
    expect(email?.text).not.toContain("If this wasn't you");
    expect(email?.replyTo).toBeNull();
    expect(email?.html).not.toContain('<hr');
    expect(email?.headers).toEqual({});
    expect(lines('email.sent')).toEqual([
      expect.objectContaining({ level: 'info', template: 'signin_method_added' }),
    ]);
    expect(await capRows()).toEqual([
      { key: `u:${user.id}:email:1d`, windowStart: RUN_DAY.toISOString(), count: 1 },
    ]);
  });

  it('writes each provider in its own sentence', async () => {
    const user = await insertUser(getTestDb());
    const apple = await runJob(notifyEmail, payloadFor(user.id, 'apple'), runOptions(newId()));
    const email = await runJob(notifyEmail, payloadFor(user.id, 'email'), runOptions(newId()));
    expect(apple.mailer.sent[0]?.text).toContain(
      'Sign in with Apple was added to your account on March 5, 2027.',
    );
    expect(email.mailer.sent[0]?.text).toContain(
      'Sign-in with an email code was added to your account on March 5, 2027.',
    );
  });

  it('is idempotent', async () => {
    const user = await insertUser(getTestDb());
    const jobId = newId();
    const mailer = new CaptureMailer();
    const first = await runJob(notifyEmail, payloadFor(user.id), runOptions(jobId, mailer));
    const second = await runJob(notifyEmail, payloadFor(user.id), {
      ...runOptions(jobId, mailer),
      job: { id: jobId, createdOn: CREATED_ON, retryCount: 1 },
    });

    expect(first.outcome).toBe('completed');
    expect(second.outcome).toBe('completed');
    // The fake drops a repeated idempotency key, as the provider does (D-246).
    expect(mailer.sent).toHaveLength(1);
    // A retry counts against the cap again, which only makes the cap stricter.
    expect(await capRows()).toEqual([
      { key: `u:${user.id}:email:1d`, windowStart: RUN_DAY.toISOString(), count: 2 },
    ]);
    expect(await getTestDb().select().from(usageCounters)).toEqual([]);
  });

  it('skips a missing user, a missing address, a bounced address and an inactive account', async () => {
    const db = getTestDb();
    const noAddress = await insertUser(db, { email: null });
    const bounced = await insertUser(db, { emailStatus: 'bounced' });
    const inactive = await insertUser(db, { status: 'deleting', deletionRequestedAt: CREATED_ON });
    const cases = [
      { userId: newId(), reason: 'no_user' },
      { userId: noAddress.id, reason: 'no_address' },
      { userId: bounced.id, reason: 'email_status' },
      { userId: inactive.id, reason: 'not_active' },
    ] as const;

    for (const { userId, reason } of cases) {
      const before = lines('email.skipped').length;
      const result = await runJob(notifyEmail, payloadFor(userId), runOptions(newId()));
      expect(result.outcome, reason).toBe('completed');
      expect(result.mailer.sent, reason).toHaveLength(0);
      const skipped = lines('email.skipped').slice(before);
      expect(skipped, reason).toEqual([
        expect.objectContaining({ template: 'signin_method_added', reason }),
      ]);
    }
    expect(lines('email.sent')).toEqual([]);
    expect(await capRows()).toEqual([]);
  });

  it('counts the notice in the daily cap but never skips it', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await insertRateCounter(db, { key: `u:${user.id}:email:1d`, windowStart: RUN_DAY, count: 5 });

    const result = await runJob(notifyEmail, payloadFor(user.id), runOptions(newId()));

    expect(result.outcome).toBe('completed');
    expect(result.mailer.sent).toHaveLength(1);
    expect(await capRows()).toEqual([
      { key: `u:${user.id}:email:1d`, windowStart: RUN_DAY.toISOString(), count: 6 },
    ]);
    expect(lines('email.skipped')).toEqual([]);
  });

  it('retries on a provider outage', async () => {
    const user = await insertUser(getTestDb());
    const mailer = new CaptureMailer();
    mailer.failNext('5xx');

    const result = await runJob(notifyEmail, payloadFor(user.id), runOptions(newId(), mailer));

    expect(result.outcome).toBe('failed');
    expect(mailer.sent).toHaveLength(0);
    expect(lines('email.sent')).toEqual([]);
    expect(lines('email.failed')).toEqual([]);
  });

  it('gives the link to whoever did not add the way, the same one in a second try', async () => {
    const user = await insertUser(getTestDb());
    const key = await insertPasskey(getTestDb(), { userId: user.id, createdAt: CREATED_ON });
    const { credentialId } = key;
    const passkeyRef = wayRef(credentialId);
    const payload = { ...payloadFor(user.id), provider: 'passkey', passkeyRef } as const;
    const jobId = newId();
    const first = await runJob(notifyEmail, payload, runOptions(jobId));
    const second = await runJob(notifyEmail, payload, {
      ...runOptions(jobId),
      clock: new FakeClock('2027-03-06T09:00:00.000Z'),
    });
    expect(second.mailer.sent).toEqual(first.mailer.sent);
    const env = testWorkerEnv();
    const text = first.mailer.sent[0]?.text ?? '';
    const [, secret] = text.split(`${env.PUBLIC_URL}/not-me#`);
    const token = secret?.split('\n')[0] ?? '';
    const keys = loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS);
    expect(readNotMe(keys, token, new Date(RUNS_AT))).toMatchObject({
      userId: user.id,
      way: wayRef(credentialId),
    });
    expect(anyLineHolds(token)).toBe(false);
    // An address that was added is the one the email goes to.
    const own = await runJob(notifyEmail, payloadFor(user.id, 'email'), runOptions(newId()));
    expect(own.mailer.sent[0]?.text).not.toContain('/not-me');
  });

  it('begins the seven days of a way once its email was taken, or none can come', async () => {
    const db = getTestDb();
    const agesFrom = null;
    const user = await insertUser(db);
    const key = await insertPasskey(db, { userId: user.id, createdAt: CREATED_ON, agesFrom });
    await db.insert(authIdentities).values({
      userId: user.id,
      provider: 'google',
      subject: 'google-subject',
      agesFrom,
    });
    const ages = async () => {
      const keys = await db.select({ at: passkeys.agesFrom }).from(passkeys);
      const google = await db
        .select({ at: authIdentities.agesFrom })
        .from(authIdentities)
        .where(eq(authIdentities.provider, 'google'));
      return [...keys, ...google].map(({ at }) => at?.toISOString() ?? null);
    };
    const { credentialId } = key;
    const passkeyRef = wayRef(credentialId);
    const payload = { ...payloadFor(user.id), provider: 'passkey', passkeyRef } as const;
    const mailer = new CaptureMailer();
    mailer.failNext('5xx');
    await runJob(notifyEmail, payload, runOptions(newId(), mailer));
    expect(await ages()).toEqual([null, null]);
    await runJob(notifyEmail, payload, runOptions(newId(), mailer));
    expect(await ages()).toEqual([RUNS_AT, null]);
    await db.update(users).set({ emailStatus: 'bounced' }).where(eq(users.id, user.id));
    await runJob(notifyEmail, payloadFor(user.id), runOptions(newId(), mailer));
    expect(await ages()).toEqual([RUNS_AT, RUNS_AT]);
  });

  it('completes on a refused message', async () => {
    const user = await insertUser(getTestDb());
    const mailer = new CaptureMailer();
    mailer.failNext('4xx');

    const result = await runJob(notifyEmail, payloadFor(user.id), runOptions(newId(), mailer));

    expect(result.outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(0);
    expect(lines('email.failed')).toEqual([
      expect.objectContaining({
        level: 'error',
        template: 'signin_method_added',
        errorClass: 'PermanentJobError',
      }),
    ]);
    expect(lines('email.sent')).toEqual([]);
  });

  it('skips the removal outcome of a request that is gone', async () => {
    const mailer = new CaptureMailer();

    const result = await runJob(
      notifyEmail,
      { template: 'removal_outcome', requestId: newId() },
      runOptions(newId(), mailer),
    );

    expect(result.outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(0);
    expect(lines('email.skipped')).toEqual([
      expect.objectContaining({ template: 'removal_outcome', reason: 'no_request' }),
    ]);
    expect(lines('email.sent')).toEqual([]);
    expect(await capRows()).toEqual([]);
  });

  it('never logs the address', async () => {
    const user = await insertUser(getTestDb());
    expect(user.email).toContain(marker());
    const mailer = new CaptureMailer();
    await runJob(notifyEmail, payloadFor(user.id), runOptions(newId(), mailer));
    mailer.failNext('4xx');
    await runJob(notifyEmail, payloadFor(user.id), runOptions(newId(), mailer));
    mailer.failNext('5xx');
    await runJob(notifyEmail, payloadFor(user.id), runOptions(newId(), mailer));

    expect(mailer.sent).toHaveLength(1);
    expect(captureLogs().lines.length).toBeGreaterThan(0);
    expect(anyLineHolds(user.email ?? '')).toBe(false);
    expect(anyLineHolds(marker())).toBe(false);
    expect(anyLineHolds('example.test')).toBe(false);
    expect(anyLineHolds('A sign-in method was added')).toBe(false);
  });
});

describe('J-notify.email after a fresh start of private chats', () => {
  const freshStart = (userId: string) => ({ template: 'chats_fresh_start', userId }) as const;
  const SUBJECT = 'Your private chats were started fresh';
  // Everything a person can turn off is off.
  const ALL_OFF = {
    account_notice: { push: false, email: false },
    deadline_reminder: { push: false, email: false },
    deadline_changed: { push: false, email: false },
  };

  it('tells the person when it was, whatever they turned off and however much they got', async () => {
    const db = getTestDb();
    const user = await insertUser(db, { notificationSettings: ALL_OFF });
    await insertRateCounter(db, { key: `u:${user.id}:email:1d`, windowStart: RUN_DAY, count: 50 });
    const jobId = newId();
    const result = await runJob(notifyEmail, freshStart(user.id), runOptions(jobId));

    expect(result.outcome).toBe('completed');
    expect(result.mailer.sent).toHaveLength(1);
    const [email] = result.mailer.sent;
    expect(email).toMatchObject({ to: [user.email], subject: SUBJECT, headers: {} });
    expect(email?.idempotencyKey).toBe(`job:${jobId}`);
    // The time of the start, not of the email.
    expect(email?.text).toContain('on March 5, 2027 at 11:30 PM UTC.');
    expect(email?.text).toContain('/settings/account');
    expect(lines('email.sent')).toEqual([
      expect.objectContaining({ level: 'info', template: 'chats_fresh_start' }),
    ]);
    expect(anyLineHolds(user.email ?? '')).toBe(false);
    expect(anyLineHolds(SUBJECT)).toBe(false);
    expect(await capRows()).toEqual([
      { key: `u:${user.id}:email:1d`, windowStart: RUN_DAY.toISOString(), count: 51 },
    ]);
  });

  it('is idempotent', async () => {
    const user = await insertUser(getTestDb());
    const [jobId, mailer] = [newId(), new CaptureMailer()];
    await runJob(notifyEmail, freshStart(user.id), runOptions(jobId, mailer));
    const again = await runJob(notifyEmail, freshStart(user.id), {
      ...runOptions(jobId, mailer),
      job: { id: jobId, createdOn: CREATED_ON, retryCount: 1 },
    });
    expect(again.outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(1);
  });

  it.each([
    ['the copy that brings the chats back was set aside', 'chats_copy_aside'],
    ['a device came back with a passkey', 'chats_returned'],
  ] as const)('tells it in the same way when only %s', async (_, template) => {
    const user = await insertUser(getTestDb(), { notificationSettings: ALL_OFF });
    const payload = { template, userId: user.id } as const;
    const { outcome, mailer } = await runJob(notifyEmail, payload, runOptions(newId()));
    expect([outcome, mailer.sent.length]).toEqual(['completed', 1]);
    const [email] = mailer.sent;
    expect(email).toMatchObject({ to: [user.email], headers: {} });
    expect(email?.subject).not.toBe(SUBJECT);
    expect(email?.text).toContain('on March 5, 2027 at 11:30 PM UTC.');
    expect(anyLineHolds(user.email ?? '')).toBe(false);
  });

  it('comes again after an outage, and not for a refused address or a closed account', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const [jobId, mailer] = [newId(), new CaptureMailer()];
    mailer.failNext('5xx');
    const failed = await runJob(notifyEmail, freshStart(user.id), runOptions(jobId, mailer));
    expect([failed.outcome, mailer.sent.length]).toEqual(['failed', 0]);
    // What the provider did not take is not counted.
    expect((await capRows()).filter(({ count }) => count > 0)).toEqual([]);
    await runJob(notifyEmail, freshStart(user.id), runOptions(jobId, mailer));
    expect(mailer.sent).toHaveLength(1);
    mailer.failNext('4xx');
    const refused = await runJob(notifyEmail, freshStart(user.id), runOptions(newId(), mailer));
    expect(refused.outcome).toBe('completed');

    const bounced = await insertUser(db, { emailStatus: 'bounced' });
    const closed = await insertUser(db, { status: 'deleting', deletionRequestedAt: CREATED_ON });
    for (const userId of [bounced.id, closed.id, newId()]) {
      await runJob(notifyEmail, freshStart(userId), runOptions(newId(), mailer));
    }
    expect(mailer.sent).toHaveLength(1);
    expect(lines('email.skipped').map(({ reason }) => reason)).toEqual([
      'email_status',
      'not_active',
      'no_user',
    ]);
  });
});

// A 14-day reminder: 2027-04-01 is 14 days after 2027-03-18 in New York.
const DEADLINE_NOW = '2027-03-18T16:05:00.000Z';
const DEADLINE_DAY = new Date('2027-03-18T00:00:00.000Z');
const CLOSES_ON = '2027-04-01';
const SOURCE_URL = 'https://elections.example.test/fixture-county/filing';
const OFFICE_TITLE = 'Fixture Board of Education';
const PUBLIC_URL = 'https://app.example.test';
const ADDRESS_LINE = `${BRAND.displayName}, Fixture Address, Fixture City, ZZ 00000`;
const REMINDER_ON = { deadline_reminder: { push: true, email: true } };
const UNSUBSCRIBE_HEADER = /^<https:\/\/app\.example\.test\/unsubscribe\?token=([^>]+)>$/;

type DeadlineScenario = {
  userId: string;
  email: string;
  officeSlug: string;
  declarationId: string | null;
  notificationId: string;
};

type ScenarioOptions = {
  declared?: boolean;
  nameInAlerts?: boolean;
  isPublic?: boolean;
  user?: UserOverrides;
};

// An office in New York's zone with one election whose nonpartisan track closes on CLOSES_ON at
// 17:00, a user with the reminder email on and, unless `declared` is false, an open declaration.
async function deadlineOffice(options: ScenarioOptions) {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, { timezone: 'America/New_York' });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, title: OFFICE_TITLE });
  const election = await insertElection(db, { officeId: office.id, electionDate: '2027-11-02' });
  await insertFilingTrack(db, {
    electionId: election.id,
    closesOn: CLOSES_ON,
    closesTime: '17:00',
    confidence: 'high',
    sourceUrl: SOURCE_URL,
  });
  const user = await insertUser(db, { notificationSettings: REMINDER_ON, ...options.user });
  const declaration =
    options.declared === false
      ? null
      : await insertDeclaration(db, {
          userId: user.id,
          officeId: office.id,
          electionId: election.id,
          public: options.isPublic ?? false,
          nameInAlerts: options.nameInAlerts ?? true,
        });
  return { user, office, election, declaration };
}

async function reminderScenario(options: ScenarioOptions = {}): Promise<DeadlineScenario> {
  const { user, office, election, declaration } = await deadlineOffice(options);
  const notification = await insertNotification(getTestDb(), {
    userId: user.id,
    ...deadlineReminderRow({
      electionId: election.id,
      officeId: office.id,
      declarationId: declaration?.id ?? null,
      days: 14,
      threshold: 14,
      closesOn: CLOSES_ON,
      closesTime: '17:00',
    }),
  });
  return {
    userId: user.id,
    email: user.email ?? '',
    officeSlug: office.slug,
    declarationId: declaration?.id ?? null,
    notificationId: notification.id,
  };
}

async function changedScenario(options: ScenarioOptions = {}): Promise<DeadlineScenario> {
  const { user, office, election, declaration } = await deadlineOffice(options);
  if (declaration === null) {
    throw new Error('A changed deadline needs a declaration.');
  }
  const notification = await insertNotification(getTestDb(), {
    userId: user.id,
    ...deadlineChangedRow({
      targetType: 'election',
      targetId: election.id,
      officeId: office.id,
      declarationId: declaration.id,
      bundleId: newId(),
      changes: [
        { field: 'closes_on', old: '2027-03-30', new: CLOSES_ON, formId: null },
        { field: 'fee_cents', old: 5000, new: 7500, formId: null },
      ],
      utcDate: '2027-03-18',
    }),
  });
  return {
    userId: user.id,
    email: user.email ?? '',
    officeSlug: office.slug,
    declarationId: declaration.id,
    notificationId: notification.id,
  };
}

function reminderPayload(scenario: DeadlineScenario) {
  return { template: 'deadline_reminder', notificationId: scenario.notificationId } as const;
}

function changedPayload(
  scenario: DeadlineScenario,
  fields: DeadlineChangeField[] = ['closes_on', 'fee_cents'],
) {
  return { template: 'deadline_changed', notificationId: scenario.notificationId, fields } as const;
}

function deadlineRun(mailer?: CaptureMailer, at: string = DEADLINE_NOW, jobId: string = newId()) {
  return {
    clock: new FakeClock(at),
    job: { id: jobId },
    ...(mailer === undefined ? {} : { mailer }),
  };
}

// A capture mailer wrapped as the worker wraps its mailer, so a delivered message is counted.
function countedMailer(clock: FakeClock): CaptureMailer {
  const capture = new CaptureMailer();
  const deliver = capture.sendEmail.bind(capture);
  const logger = createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink });
  const counted = withEmailCounters({ sendEmail: deliver }, getTestDb(), clock, logger);
  capture.sendEmail = (message) => counted.sendEmail(message);
  return capture;
}

function skipsOf(template: string): unknown[] {
  return lines('email.skipped')
    .filter((line) => line['template'] === template)
    .map((line) => line['reason']);
}

function tokenOf(listUnsubscribe: string | undefined): string {
  const match = UNSUBSCRIBE_HEADER.exec(listUnsubscribe ?? '');
  return decodeURIComponent(match?.[1] ?? '');
}

function testKeys(): ReturnType<typeof loadKeyRing> {
  const env = testWorkerEnv();
  return loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS);
}

async function setSettings(userId: string, settings: Record<string, unknown>): Promise<void> {
  await getTestDb()
    .update(users)
    .set({ notificationSettings: settings })
    .where(eq(users.id, userId));
}

async function endDeclaration(declarationId: string | null): Promise<void> {
  await getTestDb()
    .update(declarations)
    .set({ endedAt: new Date(DEADLINE_NOW) })
    .where(eq(declarations.id, declarationId ?? ''));
}

describe('J-notify.email deadline emails', () => {
  it('reminders are proper mail', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const reminder = await reminderScenario();
    const changed = await changedScenario();
    const mailer = new CaptureMailer();

    const first = await runJob(notifyEmail, reminderPayload(reminder), deadlineRun(mailer));
    const second = await runJob(notifyEmail, changedPayload(changed), deadlineRun(mailer));

    expect(first.outcome).toBe('completed');
    expect(second.outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(2);
    const now = new Date(DEADLINE_NOW);
    for (const [scenario, type] of [
      [reminder, 'deadline_reminder'],
      [changed, 'deadline_changed'],
    ] as const) {
      const message = mailer.last(scenario.email);
      expect(message, type).not.toBeNull();
      const header = message?.headers['List-Unsubscribe'];
      expect(header, type).toMatch(UNSUBSCRIBE_HEADER);
      expect(message?.headers['List-Unsubscribe-Post'], type).toBe('List-Unsubscribe=One-Click');
      const url = (header ?? '').slice(1, -1);
      expect(message?.text, type).toContain(`Unsubscribe from these emails\n${url}\n`);
      expect(message?.html, type).toContain(`href="${url.replaceAll('&', '&amp;')}"`);
      expect(message?.text, type).toContain(ADDRESS_LINE);
      expect(message?.text, type).toContain(`${PUBLIC_URL}/settings/notifications`);
      expect(message?.replyTo, type).toBe('support@example.test');
      expect(verifyToken(testKeys(), 'unsubscribe', tokenOf(header), now), type).toEqual({
        u: scenario.userId,
        t: type,
      });
    }
    const named = mailer.last(reminder.email);
    expect(named?.subject).toBe(`Filing for ${OFFICE_TITLE} closes in 14 days`);
    expect(named?.text).toContain('Filing closes at 5:00 pm Eastern.');
    expect(named?.text).not.toContain('Confidence');
    expect(named?.text).not.toContain(SOURCE_URL);
    expect(mailer.last(changed.email)?.text).toContain(
      'The filing deadline changed.\n\nThe filing fee changed.',
    );
    expect(lines('email.sent')).toEqual([
      expect.objectContaining({ template: 'deadline_reminder' }),
      expect.objectContaining({ template: 'deadline_changed' }),
    ]);

    // A security notice still carries no unsubscribe header. Its support sentence would write the
    // fixture address into the message, which the privacy scan refuses, so it is left out here.
    brand.contacts = { supportEmail: null, postalAddress: FIXTURE_CONTACTS.postalAddress };
    const user = await insertUser(getTestDb());
    const signin = await runJob(notifyEmail, payloadFor(user.id), runOptions(newId(), mailer));
    expect(signin.outcome).toBe('completed');
    expect(mailer.last(user.email ?? '')?.headers).toEqual({});
  });

  it('the reminder is for a declared office only', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const followed = await reminderScenario({ declared: false });
    const result = await runJob(notifyEmail, reminderPayload(followed), deadlineRun());
    expect(result.outcome).toBe('completed');
    expect(result.mailer.sent).toHaveLength(0);
    expect(skipsOf('deadline_reminder')).toEqual(['not_declared']);
    expect(await capRows()).toEqual([]);
  });

  it("a private declaration's email is generic", async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const hidden = await reminderScenario({ nameInAlerts: false });
    const named = await reminderScenario({ nameInAlerts: true });
    const hiddenChange = await changedScenario({ nameInAlerts: false });
    const announced = await reminderScenario({ nameInAlerts: false, isPublic: true });
    const mailer = new CaptureMailer();

    for (const scenario of [hidden, named, announced]) {
      await runJob(notifyEmail, reminderPayload(scenario), deadlineRun(mailer));
    }
    await runJob(notifyEmail, changedPayload(hiddenChange), deadlineRun(mailer));

    for (const scenario of [hidden, hiddenChange]) {
      const message = mailer.last(scenario.email);
      expect(message).not.toBeNull();
      for (const part of [message?.subject, message?.text, message?.html]) {
        expect(part).not.toContain(OFFICE_TITLE);
        expect(part).not.toContain(scenario.officeSlug);
        expect(part).not.toContain('April 1, 2027');
      }
      expect(message?.text).toContain(`${PUBLIC_URL}/profile`);
    }
    expect(mailer.last(hidden.email)?.subject).toBe(
      "A filing deadline for an office you're running for is in 14 days",
    );
    const message = mailer.last(named.email);
    expect(message?.subject).toContain(OFFICE_TITLE);
    expect(message?.text).toContain(`${PUBLIC_URL}/office/${named.officeSlug}/run`);
    // A public declaration is named whatever its alert setting.
    expect(mailer.last(announced.email)?.subject).toContain(OFFICE_TITLE);
  });

  it('sent once', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const scenario = await reminderScenario();
    const mailer = new CaptureMailer();
    const jobId = newId();
    await runJob(notifyEmail, reminderPayload(scenario), deadlineRun(mailer, DEADLINE_NOW, jobId));
    await runJob(notifyEmail, reminderPayload(scenario), {
      ...deadlineRun(mailer, DEADLINE_NOW, jobId),
      job: { id: jobId, retryCount: 1 },
    });
    // The fake drops a repeated idempotency key, as the provider does (D-246).
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.idempotencyKey).toBe(`job:${jobId}`);
  });

  it('counted once per message', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const scenario = await reminderScenario();
    const clock = new FakeClock(DEADLINE_NOW);
    const mailer = countedMailer(clock);

    const result = await runJob(notifyEmail, reminderPayload(scenario), {
      clock,
      mailer,
      job: { id: newId() },
    });

    expect(result.outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(1);
    const counters = await getTestDb().select().from(usageCounters);
    expect(counters.map((row) => `${row.name}=${String(row.count)}`).sort()).toEqual([
      'email.day=1',
      'email.month=1',
    ]);
    expect(await capRows()).toEqual([
      { key: `u:${scenario.userId}:email:1d`, windowStart: DEADLINE_DAY.toISOString(), count: 1 },
    ]);
  });

  it('a retried email counts once in the daily cap', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const db = getTestDb();
    const scenario = await reminderScenario();
    // Four of the day's five are used: the fifth fails twice at the provider, then goes out.
    await insertRateCounter(db, {
      key: `u:${scenario.userId}:email:1d`,
      windowStart: DEADLINE_DAY,
      count: 4,
    });
    const mailer = new CaptureMailer();
    const jobId = newId();
    const outcomes: string[] = [];
    for (const [retryCount, failure] of (['5xx', '429', null] as const).entries()) {
      if (failure !== null) {
        mailer.failNext(failure);
      }
      const result = await runJob(notifyEmail, reminderPayload(scenario), {
        ...deadlineRun(mailer, DEADLINE_NOW, jobId),
        job: { id: jobId, retryCount },
      });
      outcomes.push(result.outcome);
    }

    expect(outcomes).toEqual(['failed', 'failed', 'completed']);
    expect(mailer.sent).toHaveLength(1);
    expect(skipsOf('deadline_reminder')).toEqual([]);
    expect(await capRows()).toEqual([
      { key: `u:${scenario.userId}:email:1d`, windowStart: DEADLINE_DAY.toISOString(), count: 5 },
    ]);
  });

  it('the sixth email of the day is capped', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const db = getTestDb();
    const yesterday = new Date(DEADLINE_DAY.getTime() - 86_400_000);
    const fourth = await reminderScenario();
    const fifth = await reminderScenario();
    const earlier = await reminderScenario();
    const counts = [
      { userId: fourth.userId, windowStart: DEADLINE_DAY },
      { userId: fifth.userId, windowStart: DEADLINE_DAY },
      { userId: earlier.userId, windowStart: yesterday },
    ];
    for (const [index, { userId, windowStart }] of counts.entries()) {
      await insertRateCounter(db, {
        key: `u:${userId}:email:1d`,
        windowStart,
        count: index === 0 ? 4 : 5,
      });
    }
    const mailer = new CaptureMailer();

    for (const scenario of [fourth, fifth, earlier]) {
      await runJob(notifyEmail, reminderPayload(scenario), deadlineRun(mailer));
    }

    expect(mailer.last(fourth.email)).not.toBeNull();
    expect(mailer.last(fifth.email)).toBeNull();
    expect(mailer.last(earlier.email)).not.toBeNull();
    expect(mailer.sent).toHaveLength(2);
    expect(skipsOf('deadline_reminder')).toEqual(['cap']);
    const rows = await capRows();
    const countOf = (userId: string, day: Date): number | undefined =>
      rows.find(
        (row) => row.key === `u:${userId}:email:1d` && row.windowStart === day.toISOString(),
      )?.count;
    expect(countOf(fourth.userId, DEADLINE_DAY)).toBe(5);
    // An email that is not sent leaves no count behind.
    expect(countOf(fifth.userId, DEADLINE_DAY)).toBe(5);
    expect(countOf(earlier.userId, DEADLINE_DAY)).toBe(1);
    expect(countOf(earlier.userId, yesterday)).toBe(5);
  });

  it('an email skipped by the cap costs no place when a counted one fails and is tried again', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const scenario = await reminderScenario();
    const cap = { key: `u:${scenario.userId}:email:1d`, windowStart: DEADLINE_DAY };
    await insertRateCounter(getTestDb(), { ...cap, count: 5 });
    await runJob(notifyEmail, reminderPayload(scenario), deadlineRun(new CaptureMailer()));
    expect(skipsOf('deadline_reminder')).toEqual(['cap']);

    // The provider did not take the fifth after all: its place is free for the next try.
    await uncountUserEmail(getTestDb(), scenario.userId, new Date(DEADLINE_NOW));
    const mailer = new CaptureMailer();
    await runJob(notifyEmail, reminderPayload(scenario), deadlineRun(mailer));
    expect(mailer.sent).toHaveLength(1);
  });

  it('an email whose send fails while another is capped goes out on its next try', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const scenario = await reminderScenario();
    const cap = { key: `u:${scenario.userId}:email:1d`, windowStart: DEADLINE_DAY };
    await insertRateCounter(getTestDb(), { ...cap, count: 4 });
    const mailer = new CaptureMailer();
    const jobId = newId();
    const send = mailer.sendEmail.bind(mailer);
    // The fifth email of the day: a sixth is capped while the provider still holds it, then it fails.
    mailer.sendEmail = async (message) => {
      mailer.sendEmail = send;
      await runJob(notifyEmail, reminderPayload(scenario), deadlineRun(mailer));
      mailer.failNext('5xx');
      return send(message);
    };
    const first = await runJob(notifyEmail, reminderPayload(scenario), {
      ...deadlineRun(mailer, DEADLINE_NOW, jobId),
    });
    expect(first.outcome).toBe('failed');
    expect(skipsOf('deadline_reminder')).toEqual(['cap']);

    await runJob(notifyEmail, reminderPayload(scenario), {
      ...deadlineRun(mailer, DEADLINE_NOW, jobId),
      job: { id: jobId, retryCount: 1 },
    });
    expect(mailer.sent.map((email) => email.idempotencyKey)).toEqual([`job:${jobId}`]);
    expect(await capRows()).toEqual([
      { key: cap.key, windowStart: DEADLINE_DAY.toISOString(), count: 5 },
    ]);
  });

  it('an email the cap skips never writes the count, not even for a moment', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const scenario = await reminderScenario();
    const cap = { key: `u:${scenario.userId}:email:1d`, windowStart: DEADLINE_DAY };
    await insertRateCounter(getTestDb(), { ...cap, count: 5 });
    // A row's version changes with every write to it, a write that is taken back included.
    const version = () =>
      getTestDb().execute<{ version: string }>(
        sql`select ctid::text as version from rate_limits where key = ${cap.key}`,
        'objects',
      );
    const before = await version();
    await runJob(notifyEmail, reminderPayload(scenario), deadlineRun(new CaptureMailer()));
    expect(skipsOf('deadline_reminder')).toEqual(['cap']);
    expect(await version()).toEqual(before);
  });

  it('opted out is skipped', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const reminder = await reminderScenario();
    const changed = await changedScenario();
    // Turned off after the jobs were queued.
    await setSettings(reminder.userId, { deadline_reminder: { push: true, email: false } });
    await setSettings(changed.userId, { deadline_changed: { push: true, email: false } });
    const mailer = new CaptureMailer();

    await runJob(notifyEmail, reminderPayload(reminder), deadlineRun(mailer));
    await runJob(notifyEmail, changedPayload(changed), deadlineRun(mailer));

    expect(mailer.sent).toHaveLength(0);
    expect(skipsOf('deadline_reminder')).toEqual(['opted_out']);
    expect(skipsOf('deadline_changed')).toEqual(['opted_out']);
    expect(await capRows()).toEqual([]);

    // The reminder email is opt-in: with nothing stored it is off.
    const neverOn = await reminderScenario({ user: { notificationSettings: {} } });
    await runJob(notifyEmail, reminderPayload(neverOn), deadlineRun(mailer));
    expect(skipsOf('deadline_reminder')).toEqual(['opted_out', 'opted_out']);
  });

  it('bounces and complaints are skipped', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const bounced = await reminderScenario({ user: { emailStatus: 'bounced' } });
    const complained = await changedScenario({ user: { emailStatus: 'complained' } });
    const noAddress = await reminderScenario({ user: { email: null } });
    const suspended = await reminderScenario({
      user: { status: 'suspended', suspendedAt: new Date(DEADLINE_NOW), suspendedReason: 'spam' },
    });
    const mailer = new CaptureMailer();

    await runJob(notifyEmail, reminderPayload(bounced), deadlineRun(mailer));
    await runJob(notifyEmail, changedPayload(complained), deadlineRun(mailer));
    await runJob(notifyEmail, reminderPayload(noAddress), deadlineRun(mailer));
    await runJob(notifyEmail, reminderPayload(suspended), deadlineRun(mailer));

    expect(mailer.sent).toHaveLength(0);
    expect(skipsOf('deadline_reminder')).toEqual(['email_status', 'no_address', 'not_active']);
    expect(skipsOf('deadline_changed')).toEqual(['email_status']);
    expect(await capRows()).toEqual([]);
  });

  it('contacts not given yet', async () => {
    const reminder = await reminderScenario();
    const changed = await changedScenario();
    const mailer = new CaptureMailer();

    await runJob(notifyEmail, reminderPayload(reminder), deadlineRun(mailer));
    await runJob(notifyEmail, changedPayload(changed), deadlineRun(mailer));

    expect(mailer.sent).toHaveLength(0);
    expect(skipsOf('deadline_reminder')).toEqual(['no_postal_address']);
    expect(skipsOf('deadline_changed')).toEqual(['no_postal_address']);
    expect(await capRows()).toEqual([]);

    brand.contacts = { supportEmail: null, postalAddress: FIXTURE_CONTACTS.postalAddress };
    const sent = await runJob(notifyEmail, reminderPayload(reminder), deadlineRun(mailer));
    expect(sent.outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.replyTo).toBeNull();
    expect(mailer.sent[0]?.text).toContain(ADDRESS_LINE);
  });

  it('a passed deadline or an ended declaration is not emailed', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const reminder = await reminderScenario();
    const changed = await changedScenario();
    const mailer = new CaptureMailer();

    // The day after the deadline in New York.
    await runJob(
      notifyEmail,
      reminderPayload(reminder),
      deadlineRun(mailer, '2027-04-02T16:05:00.000Z'),
    );
    // On the deadline day itself the reminder still goes.
    await runJob(
      notifyEmail,
      reminderPayload(reminder),
      deadlineRun(mailer, '2027-04-01T16:05:00.000Z'),
    );
    expect(mailer.last(reminder.email)?.subject).toBe(`Filing for ${OFFICE_TITLE} closes today`);

    await endDeclaration(changed.declarationId);
    await runJob(notifyEmail, changedPayload(changed), deadlineRun(mailer));
    await endDeclaration(reminder.declarationId);
    await runJob(notifyEmail, reminderPayload(reminder), deadlineRun(mailer));

    expect(mailer.sent).toHaveLength(1);
    expect(skipsOf('deadline_reminder')).toEqual(['deadline_passed', 'not_declared']);
    expect(skipsOf('deadline_changed')).toEqual(['declaration_ended']);
  });

  describe('the end of a government', () => {
    const LAW = 'https://laws.example.test/order';

    async function endsScenario(options: ScenarioOptions = {}) {
      brand.contacts = { ...FIXTURE_CONTACTS };
      const db = getTestDb();
      const { user, office, declaration } = await deadlineOffice(options);
      const endOn = (day: string | null, sourceUrl: string | null = LAW) =>
        db.execute(
          sql`update jurisdictions set ended_on = ${day}::date,
                     field_meta = ${JSON.stringify(sourceUrl === null ? {} : { ended_on: { source_url: sourceUrl } })}::jsonb
              where id = ${office.jurisdictionId}::uuid`,
        );
      await endOn('2027-12-31');
      const notification = await insertNotification(db, {
        userId: user.id,
        ...governmentEndsRow({
          declarationId: declaration?.id ?? newId(),
          officeId: office.id,
          bundleId: newId(),
        }),
      });
      const payload = { template: 'government_ends', notificationId: notification.id } as const;
      return { user, office, declaration, endOn, payload };
    }

    it('is sent with its day and the unsubscribe link of a changed deadline', async () => {
      const { user, office, payload } = await endsScenario();
      const { outcome, mailer } = await runJob(notifyEmail, payload, deadlineRun());
      expect(outcome).toBe('completed');
      const message = mailer.last(user.email ?? '');
      expect(message?.subject).toBe(`The government of ${OFFICE_TITLE} ends on December 31, 2027`);
      expect(message?.text).not.toContain(LAW);
      expect(message?.text).toContain(`/office/${office.slug}/run`);
      const token = UNSUBSCRIBE_HEADER.exec(message?.headers['List-Unsubscribe'] ?? '')?.[1];
      const read = verifyToken(
        testKeys(),
        'unsubscribe',
        decodeURIComponent(token ?? ''),
        new Date(DEADLINE_NOW),
      );
      expect(read).toEqual({ u: user.id, t: 'deadline_changed' });
      expect(lines('email.sent')).toEqual([
        expect.objectContaining({ template: 'government_ends' }),
      ]);
    });

    it('names nothing of a private run', async () => {
      const { user, payload } = await endsScenario({ nameInAlerts: false });
      const { mailer } = await runJob(notifyEmail, payload, deadlineRun());
      const message = mailer.last(user.email ?? '');
      expect(message?.subject).toBe(
        "The government of an office you're running for has an end date",
      );
      expect(message?.text).not.toContain(OFFICE_TITLE);
      expect(message?.text).not.toContain(LAW);
    });

    it('is not sent once the switch is off, the day is gone or the run is withdrawn', async () => {
      const { user, declaration, endOn, payload } = await endsScenario();
      const send = async () => (await runJob(notifyEmail, payload, deadlineRun())).mailer.sent;
      await setSettings(user.id, { deadline_changed: { push: true, email: false } });
      expect(await send()).toEqual([]);
      await setSettings(user.id, {});
      await endOn('2027-12-31', null);
      expect(await send()).toEqual([]);
      await endOn(null, null);
      expect(await send()).toEqual([]);
      await endOn('2027-12-31');
      await endDeclaration(declaration?.id ?? null);
      expect(await send()).toEqual([]);
      expect(skipsOf('government_ends')).toEqual([
        'opted_out',
        'end_day_unknown',
        'end_day_unknown',
        'declaration_ended',
      ]);
    });
  });

  it('a reminder whose deadline no row states any more is not emailed', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const scenario = await reminderScenario();
    await getTestDb().update(filingTracks).set({ closesOn: null, closesTime: null });
    const result = await runJob(notifyEmail, reminderPayload(scenario), deadlineRun());
    expect(result.outcome).toBe('completed');
    expect(result.mailer.sent).toEqual([]);
    expect(skipsOf('deadline_reminder')).toEqual(['deadline_unknown']);
  });

  it('skips a notification that is gone or of another type', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const changed = await changedScenario();
    const mailer = new CaptureMailer();
    for (const notificationId of [newId(), changed.notificationId]) {
      await runJob(
        notifyEmail,
        { template: 'deadline_reminder', notificationId },
        deadlineRun(mailer),
      );
    }
    expect(mailer.sent).toHaveLength(0);
    expect(skipsOf('deadline_reminder')).toEqual(['no_notification', 'no_notification']);
  });

  it('retries on a provider outage', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const scenario = await reminderScenario();
    const clock = new FakeClock(DEADLINE_NOW);
    const mailer = countedMailer(clock);
    mailer.failNext('5xx');

    const result = await runJob(notifyEmail, reminderPayload(scenario), {
      clock,
      mailer,
      job: { id: newId() },
    });

    expect(result.outcome).toBe('failed');
    expect(mailer.sent).toHaveLength(0);
    expect(lines('email.sent')).toEqual([]);
    expect(await getTestDb().select().from(usageCounters)).toEqual([]);
  });

  it('never logs the address or the token', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const reminder = await reminderScenario();
    const changed = await changedScenario();
    expect(reminder.email).toContain(marker());
    const mailer = new CaptureMailer();
    await runJob(notifyEmail, reminderPayload(reminder), deadlineRun(mailer));
    await runJob(notifyEmail, changedPayload(changed), deadlineRun(mailer));
    mailer.failNext('4xx');
    await runJob(notifyEmail, reminderPayload(reminder), deadlineRun(mailer));
    mailer.failNext('5xx');
    await runJob(notifyEmail, reminderPayload(reminder), deadlineRun(mailer));

    expect(mailer.sent).toHaveLength(2);
    expect(captureLogs().lines.length).toBeGreaterThan(0);
    const tokens = mailer.sent.map((message) => tokenOf(message.headers['List-Unsubscribe']));
    for (const token of tokens) {
      expect(token.length).toBeGreaterThan(20);
    }
    for (const value of [
      reminder.email,
      changed.email,
      marker(),
      'example.test',
      'unsubscribe?token',
      OFFICE_TITLE,
      ...tokens,
    ]) {
      expect(anyLineHolds(value), 'a private value in a log line').toBe(false);
    }
  });
});

// A support address the suspension sentence names. The privacy scan refuses `@example.test` in a
// message body, which is where a suspension writes this address, so it is on its own fixture domain.
const NAMED_SUPPORT = 'appeals@fixture-brand.test';
const ADMIN_URL = 'http://localhost:8070';

async function noticeFor(
  kind: 'suspended' | 'restored',
  user: UserOverrides = {},
): Promise<{ userId: string; email: string; notificationId: string }> {
  const db = getTestDb();
  const row = await insertUser(
    db,
    kind === 'suspended'
      ? {
          status: 'suspended',
          suspendedAt: new Date(DEADLINE_NOW),
          suspendedReason: 'spam',
          ...user,
        }
      : user,
  );
  const notification = await insertNotification(db, {
    userId: row.id,
    ...accountNoticeRow({
      recipientId: row.id,
      kind,
      subjectType: 'user',
      subjectId: row.id,
      utcDate: '2027-03-18',
    }),
  });
  return { userId: row.id, email: row.email ?? '', notificationId: notification.id };
}

async function alertFor(
  user: UserOverrides = {},
): Promise<{ email: string; notificationId: string }> {
  const db = getTestDb();
  const admin = await insertUser(db, { role: 'admin', ...user });
  const notification = await insertNotification(db, {
    userId: admin.id,
    ...adminAlertRow({
      kind: 'child_safety_report',
      subjectType: 'report',
      subjectId: newId(),
      utcDate: '2027-03-18',
      window: null,
    }),
  });
  return { email: admin.email ?? '', notificationId: notification.id };
}

function noticePayload(notificationId: string) {
  return { template: 'account_notice', notificationId } as const;
}

function alertPayload(notificationId: string) {
  return { template: 'admin_alert', notificationId } as const;
}

describe('J-notify.email account notices', () => {
  it('an account notice email carries both unsubscribe headers and a token for account_notice', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const notice = await noticeFor('restored');
    const mailer = new CaptureMailer();
    const result = await runJob(
      notifyEmail,
      noticePayload(notice.notificationId),
      deadlineRun(mailer),
    );
    expect(result.outcome, String(result.error)).toBe('completed');
    const message = mailer.last(notice.email);
    expect(message?.subject).toBe(`Your ${BRAND.displayName} account has been restored`);
    expect(message?.text).toContain(`${message?.subject ?? 'none'}\n\n`);
    const header = message?.headers['List-Unsubscribe'];
    expect(header).toMatch(UNSUBSCRIBE_HEADER);
    expect(message?.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const url = (header ?? '').slice(1, -1);
    expect(message?.text).toContain(`Unsubscribe from these emails\n${url}\n`);
    expect(message?.text).toContain(`${PUBLIC_URL}/settings/notifications`);
    expect(message?.text).toContain(ADDRESS_LINE);
    expect(message?.replyTo).toBe('support@example.test');
    expect(verifyToken(testKeys(), 'unsubscribe', tokenOf(header), new Date(DEADLINE_NOW))).toEqual(
      {
        u: notice.userId,
        t: 'account_notice',
      },
    );
    // Counted in the daily cap.
    expect(await capRows()).toEqual([
      { key: `u:${notice.userId}:email:1d`, windowStart: DEADLINE_DAY.toISOString(), count: 1 },
    ]);
  });

  it('a suspension is emailed to the suspended user, naming the support address', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS, supportEmail: NAMED_SUPPORT };
    const notice = await noticeFor('suspended');
    const mailer = new CaptureMailer();
    await runJob(notifyEmail, noticePayload(notice.notificationId), deadlineRun(mailer));
    const message = mailer.last(notice.email);
    expect(message?.subject).toBe(`Your ${BRAND.displayName} account is suspended`);
    expect(message?.text).toContain(
      `Your account is suspended for spam. To appeal, email ${NAMED_SUPPORT}.`,
    );
    expect(message?.replyTo).toBe(NAMED_SUPPORT);
  });

  it('the account notice email is skipped in order', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const mailer = new CaptureMailer();
    const cases = [
      await noticeFor('restored', { email: null }),
      await noticeFor('restored', { emailStatus: 'bounced' }),
      await noticeFor('restored', { status: 'deleting' }),
      await noticeFor('restored', {
        notificationSettings: { account_notice: { push: true, email: false } },
      }),
    ];
    for (const notice of cases) {
      await runJob(notifyEmail, noticePayload(notice.notificationId), deadlineRun(mailer));
    }
    expect(mailer.sent).toHaveLength(0);
    expect(skipsOf('account_notice')).toEqual([
      'no_address',
      'email_status',
      'not_active',
      'opted_out',
    ]);
    expect(await capRows()).toEqual([]);
  });

  it('with a null support address the suspended email is skipped with no_support_email and replyTo is omitted from the removal outcome', async () => {
    brand.contacts = { supportEmail: null, postalAddress: FIXTURE_CONTACTS.postalAddress };
    const suspended = await noticeFor('suspended');
    const restored = await noticeFor('restored');
    const request = await insertRemovalRequest(getTestDb(), {
      status: 'upheld',
      decidedAt: new Date(DEADLINE_NOW),
    });
    const mailer = new CaptureMailer();
    await runJob(notifyEmail, noticePayload(suspended.notificationId), deadlineRun(mailer));
    await runJob(notifyEmail, noticePayload(restored.notificationId), deadlineRun(mailer));
    await runJob(
      notifyEmail,
      { template: 'removal_outcome', requestId: request.id },
      deadlineRun(mailer),
    );
    expect(skipsOf('account_notice')).toEqual(['no_support_email']);
    expect(mailer.last(suspended.email)).toBeNull();
    // A restoration names no address and is sent.
    expect(mailer.last(restored.email)?.replyTo).toBeNull();
    expect(mailer.last(request.requesterContact ?? '')?.replyTo).toBeNull();
    expect(mailer.sent).toHaveLength(2);
  });

  it('with a null postal address the account notice email is skipped and the admin alert is sent without the address line', async () => {
    brand.contacts = { supportEmail: FIXTURE_CONTACTS.supportEmail, postalAddress: null };
    const notice = await noticeFor('restored');
    const alert = await alertFor();
    const mailer = new CaptureMailer();
    await runJob(notifyEmail, noticePayload(notice.notificationId), deadlineRun(mailer));
    await runJob(notifyEmail, alertPayload(alert.notificationId), deadlineRun(mailer));
    expect(skipsOf('account_notice')).toEqual(['no_postal_address']);
    expect(mailer.sent).toHaveLength(1);
    const message = mailer.last(alert.email);
    expect(message?.text).not.toContain(`${BRAND.displayName},`);
    expect(message?.html).not.toContain('<hr');
  });
});

describe('J-notify.email admin alerts', () => {
  it('an admin alert email carries no unsubscribe header and is not counted in the cap', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const db = getTestDb();
    const alert = await alertFor();
    const [admin] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, alert.email));
    // Five emails already today: a sixth admin alert still goes.
    await insertRateCounter(db, {
      key: `u:${admin?.id ?? ''}:email:1d`,
      windowStart: DEADLINE_DAY,
      count: 5,
    });
    const mailer = new CaptureMailer();
    await runJob(notifyEmail, alertPayload(alert.notificationId), deadlineRun(mailer));
    const message = mailer.last(alert.email);
    expect(message).not.toBeNull();
    expect(message?.headers).toEqual({});
    expect(message?.text).not.toContain('Unsubscribe');
    expect(await capRows()).toEqual([
      { key: `u:${admin?.id ?? ''}:email:1d`, windowStart: DEADLINE_DAY.toISOString(), count: 5 },
    ]);
  });

  it('an admin alert email links to the admin site', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const alert = await alertFor();
    const mailer = new CaptureMailer();
    const result = await runJob(notifyEmail, alertPayload(alert.notificationId), {
      ...deadlineRun(mailer),
      env: { ADMIN_URL },
    });
    expect(result.ctx.env.ADMIN_URL).toBe(ADMIN_URL);
    expect(result.ctx.env.PUBLIC_URL).not.toBe(ADMIN_URL);
    const message = mailer.last(alert.email);
    expect(message?.text).toContain(`Open the admin queue\n${ADMIN_URL}/admin/queue\n`);
    expect([...(message?.html ?? '').matchAll(/href="([^"]*)"/g)].map((match) => match[1])).toEqual(
      [`${ADMIN_URL}/admin/queue`],
    );
    const publicUrl = result.ctx.env.PUBLIC_URL;
    expect(message?.text).not.toContain(`${publicUrl}/admin`);
    expect(message?.html).not.toContain(`${publicUrl}/admin`);
  });

  it('a bounced admin address is skipped', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const alert = await alertFor({ emailStatus: 'bounced' });
    const mailer = new CaptureMailer();
    await runJob(notifyEmail, alertPayload(alert.notificationId), deadlineRun(mailer));
    expect(mailer.sent).toHaveLength(0);
    expect(skipsOf('admin_alert')).toEqual(['email_status']);
  });
});

describe('J-notify.email removal outcomes', () => {
  async function outcomeSentAt(id: string): Promise<Date | null> {
    const [row] = await getTestDb()
      .select({ outcomeSentAt: removalRequests.outcomeSentAt })
      .from(removalRequests)
      .where(eq(removalRequests.id, id));
    return row?.outcomeSentAt ?? null;
  }

  it('a removal outcome goes to the requester once', async () => {
    brand.contacts = { ...FIXTURE_CONTACTS };
    const db = getTestDb();
    const request = await insertRemovalRequest(db, {
      status: 'rejected',
      decidedAt: new Date(DEADLINE_NOW),
    });
    const mailer = new CaptureMailer();
    const jobId = newId();
    await runJob(
      notifyEmail,
      { template: 'removal_outcome', requestId: request.id },
      deadlineRun(mailer, DEADLINE_NOW, jobId),
    );
    expect(mailer.sent).toHaveLength(1);
    const message = mailer.last(request.requesterContact ?? '');
    expect(message?.subject).toBe(`Your removal request ${String(request.number)}`);
    expect(message?.text).toContain(
      `We reviewed your request ${String(request.number)} and did not remove the content.`,
    );
    expect(message?.headers).toEqual({});
    expect(message?.replyTo).toBe('support@example.test');
    expect(message?.idempotencyKey).toBe(`job:${jobId}`);
    expect((await outcomeSentAt(request.id))?.toISOString()).toBe(DEADLINE_NOW);
    // Not counted: the requester has no account.
    expect(await capRows()).toEqual([]);

    await runJob(
      notifyEmail,
      { template: 'removal_outcome', requestId: request.id },
      deadlineRun(mailer),
    );
    expect(mailer.sent).toHaveLength(1);

    const open = await insertRemovalRequest(db);
    const byPost = await insertRemovalRequest(db, {
      status: 'upheld',
      requesterContact: 'Fixture postal contact, Fixture City',
    });
    for (const id of [open.id, byPost.id]) {
      await runJob(
        notifyEmail,
        { template: 'removal_outcome', requestId: id },
        deadlineRun(mailer),
      );
    }
    expect(mailer.sent).toHaveLength(1);
    expect(skipsOf('removal_outcome')).toEqual([
      'already_sent',
      'not_decided',
      'contact_not_email',
    ]);
    expect(await outcomeSentAt(open.id)).toBeNull();
    // Never logs the contact or the number.
    expect(anyLineHolds(request.requesterContact ?? 'none')).toBe(false);
  });
});
