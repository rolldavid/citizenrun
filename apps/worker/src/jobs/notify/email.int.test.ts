import {
  deadlineChangedRow,
  deadlineReminderRow,
  declarations,
  rateLimits,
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
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import { BRAND, createLogger, newId } from '@citizenrun/shared';
import type * as Shared from '@citizenrun/shared';
import type { DeadlineChangeField } from '@citizenrun/shared';
import { loadKeyRing, verifyToken } from '@citizenrun/shared/crypto';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testWorkerEnv } from '../../testing/env.ts';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { runJob } from '../../testing/job.ts';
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

  it('skips the removal outcome until its template is built', async () => {
    const mailer = new CaptureMailer();

    const result = await runJob(
      notifyEmail,
      { template: 'removal_outcome', requestId: newId() },
      runOptions(newId(), mailer),
    );

    expect(result.outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(0);
    expect(lines('email.skipped')).toEqual([
      expect.objectContaining({ template: 'removal_outcome', reason: 'template_not_built' }),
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
    expect(named?.text).toContain('Confidence: high. Two sources agree.');
    expect(named?.text).toContain(`Source: ${SOURCE_URL}`);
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
    expect(countOf(fifth.userId, DEADLINE_DAY)).toBe(6);
    expect(countOf(earlier.userId, DEADLINE_DAY)).toBe(1);
    expect(countOf(earlier.userId, yesterday)).toBe(5);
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
