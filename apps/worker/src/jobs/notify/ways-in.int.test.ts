import {
  accountNoticeRow,
  closedSessions,
  emailCodes,
  notifications,
  passkeys,
  waitingWaysIn,
} from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertNotification,
  insertPasskey,
  insertPushToken,
  insertUser,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { AccountNoticeKind, JobPayload } from '@citizenrun/shared';
import {
  challengeEmailCode,
  emailCodeHash,
  loadKeyRing,
  sha256Hex,
  wayRef,
} from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { testWorkerEnv } from '../../testing/env.ts';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { startWayIn } from '../account/start-way-in.ts';
import { cleanupRetention } from '../cleanup/retention.ts';
import { notifyEmail } from './email.ts';
import { notifyEvent } from './event.ts';
import { notifyPush } from './push.ts';

// What people are told of their ways in, whatever they said of our other emails and notices (D-1257).

const NOW = '2027-03-06T18:00:00.000Z';
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const env = testWorkerEnv();
const keys = loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS);
const before = (ms: number): Date => new Date(Date.parse(NOW) - ms);

async function withNewPasskey(overrides: UserOverrides = {}) {
  const db = getTestDb();
  const user = await insertUser(db, overrides);
  const createdAt = before(2 * HOUR_MS);
  const { credentialId } = await insertPasskey(db, { userId: user.id, createdAt, agesFrom: null });
  const payload = {
    template: 'signin_method_added',
    userId: user.id,
    provider: 'passkey',
    passkeyRef: wayRef(credentialId),
  } as const;
  const begun = async (): Promise<string | null> => {
    const [row] = await db
      .select({ at: passkeys.agesFrom })
      .from(passkeys)
      .where(eq(passkeys.credentialId, credentialId));
    return row?.at?.toISOString() ?? null;
  };
  return { user, payload, begun };
}

const send = (payload: JobPayload<'notify.email'>, mailer: CaptureMailer) =>
  runJob(notifyEmail, payload, { clock: new FakeClock(NOW), mailer });
const alerts = async () => (await peekQueue('ops.alert')).map(({ data }) => data);

describe('an email about a way in', () => {
  it('goes to an address that was marked as spam, once the provider has let it off its list', async () => {
    const { user, payload, begun } = await withNewPasskey({ emailStatus: 'complained' });
    const mailer = new CaptureMailer();
    await send(payload, mailer);
    expect(mailer.unblocked).toEqual([{ address: user.email, sentBefore: 0 }]);
    expect(mailer.sent.map(({ to }) => to)).toEqual([[user.email]]);
    expect(await begun()).toBe(NOW);
    await send({ template: 'signin_method_removed', userId: user.id, provider: 'google' }, mailer);
    expect(mailer.sent).toHaveLength(2);
    // Our other emails stay away.
    await send({ template: 'chats_fresh_start', userId: user.id }, mailer);
    expect(mailer.sent).toHaveLength(2);
  });

  it('begins no week while the provider keeps the address on its list', async () => {
    const { payload, begun } = await withNewPasskey({ emailStatus: 'complained' });
    const mailer = new CaptureMailer();
    for (const answer of ['5xx', '4xx'] as const) {
      mailer.answerUnblock(answer);
      const { outcome } = await send(payload, mailer);
      expect(outcome).toBe(answer === '5xx' ? 'failed' : 'completed');
      expect([mailer.sent.length, await begun()]).toEqual([0, null]);
    }
    expect(await alerts()).toEqual([{ kind: 'email_refused', values: {} }]);
  });

  it('goes all the same where our key may not take an address off', async () => {
    const { payload, begun } = await withNewPasskey({ emailStatus: 'complained' });
    const mailer = new CaptureMailer();
    mailer.answerUnblock('not_allowed');
    await send(payload, mailer);
    expect(mailer.sent).toHaveLength(1);
    expect(await begun()).toBe(NOW);
    expect(await alerts()).toEqual([]);
  });

  it('begins no week where the provider refuses us, tells us, and is tried again', async () => {
    const { payload, begun } = await withNewPasskey();
    const mailer = new CaptureMailer();
    for (let tries = 0; tries < 3; tries += 1) {
      mailer.failNext('4xx');
      await send(payload, mailer);
      expect(await begun()).toBeNull();
    }
    // One a day is enough.
    expect(await alerts()).toEqual([{ kind: 'email_refused', values: {} }]);
    await runJob(cleanupRetention, { scope: 'hourly' }, { clock: new FakeClock(NOW) });
    expect((await peekQueue('notify.email')).map(({ data }) => data)).toContainEqual(payload);
    await send(payload, mailer);
    expect(await begun()).toBe(NOW);
  });

  it('is waited for where the address was marked as spam, and not where it is dead', async () => {
    for (const [emailStatus, at] of [
      ['complained', null],
      ['bounced', NOW],
      ['disabled', NOW],
    ] as const) {
      const { begun } = await withNewPasskey({ emailStatus });
      await runJob(cleanupRetention, { scope: 'hourly' }, { clock: new FakeClock(NOW) });
      expect([emailStatus, await begun()]).toEqual([emailStatus, at]);
    }
  });

  it('has no button where the address was new itself when the way was asked for', async () => {
    const db = getTestDb();
    for (const [days, isOld] of [
      [8, false],
      [20, true],
    ] as const) {
      const user = await insertUser(db, { createdAt: before(days * DAY_MS) });
      const [credentialId, bytes] = [`waiting-${user.id}`, new Uint8Array(32)];
      await db.insert(waitingWaysIn).values({
        userId: user.id,
        credentialId,
        userHandle: bytes,
        publicKey: bytes,
        algorithm: -7,
        counter: 0,
        transports: [],
        backupEligible: true,
        backedUp: true,
        startsAt: before(0),
        createdAt: before(7 * DAY_MS),
      });
      const seen = await runJob(
        {
          ...notifyEmail,
          handle: async (_payload, ctx) => {
            await startWayIn(ctx, user.id, ctx.now());
          },
        },
        { template: 'chats_fresh_start', userId: user.id },
        { clock: new FakeClock(NOW) },
      );
      expect(seen.outcome).toBe('completed');
      const [job] = (await peekQueue('notify.email')).filter(
        ({ data }) => (data as { userId: string }).userId === user.id,
      );
      expect(job?.data).toEqual({
        template: 'signin_method_added',
        userId: user.id,
        provider: 'passkey',
        passkeyRef: wayRef(credentialId),
        ...(isOld ? {} : { withoutLink: true }),
      });
      const mailer = new CaptureMailer();
      await send(job?.data as JobPayload<'notify.email'>, mailer);
      expect(mailer.sent[0]?.text.includes('/not-me#')).toBe(isOld);
    }
  });
});

describe('a sign-in code from here', () => {
  async function challenge(overrides: { sendCount?: number; expiresAt?: Date } = {}) {
    const db = getTestDb();
    const user = await insertUser(db, { emailStatus: 'complained' });
    const email = user.email ?? '';
    const [id, sendCount] = [newId(), overrides.sendCount ?? 1];
    const code = challengeEmailCode(keys, { id, sendCount });
    await db.insert(emailCodes).values({
      id,
      email,
      pendingTokenHash: sha256Hex(id),
      codeHash: emailCodeHash(keys, email, code),
      sendCount,
      expiresAt: overrides.expiresAt ?? new Date(Date.parse(NOW) + HOUR_MS),
    });
    return { email, code, payload: { template: 'signin_code', challengeId: id } as const };
  }

  it('is the one of the challenge, after the address is off the list, and stands in no log', async () => {
    const { email, code, payload } = await challenge({ sendCount: 2 });
    const mailer = new CaptureMailer();
    await send(payload, mailer);
    expect(mailer.unblocked).toEqual([{ address: email, sentBefore: 0 }]);
    expect(mailer.codeFor(email)).toBe(code);
    expect(mailer.sent[0]).toMatchObject({
      idempotencyKey: `signin-${payload.challengeId}-2`,
      replyTo: null,
      headers: {},
    });
    const logged = captureLogs().lines.map(({ raw }) => raw);
    expect(logged.some((line) => line.includes(code) || line.includes(email))).toBe(false);
    // A second run of the same job sends nothing more.
    await send(payload, mailer);
    expect(mailer.sent).toHaveLength(1);
  });

  it('is not sent for a challenge that is over, and a refusal is told', async () => {
    const mailer = new CaptureMailer();
    const over = await challenge({ expiresAt: before(0) });
    await send(over.payload, mailer);
    await send({ template: 'signin_code', challengeId: newId() }, mailer);
    expect([mailer.sent, mailer.unblocked]).toEqual([[], []]);
    mailer.failNext('4xx');
    await send((await challenge()).payload, mailer);
    expect(await alerts()).toEqual([{ kind: 'email_refused', values: {} }]);
  });
});

describe('a push about the ways in', () => {
  const ALL_OFF = { account_notice: { push: false, email: false } };
  const push = async (payload: JobPayload<'notify.push'>, client = new FakePush()) => {
    await runJob(notifyPush, payload, { clock: new FakeClock(NOW), push: client });
    return client.messages;
  };

  it('comes whatever the settings say, and no other notice of the account does', async () => {
    const db = getTestDb();
    for (const [kind, isPushed] of [
      ['way_in_added', true],
      ['way_in_requested', true],
      ['way_in_removed', true],
      ['way_in_not_added', true],
      ['profile_reset', false],
    ] as const satisfies readonly [AccountNoticeKind, boolean][]) {
      const user = await insertUser(db, { notificationSettings: ALL_OFF });
      await insertPushToken(db, { userId: user.id, timezone: null });
      const [subjectType, subjectId] = ['user', newId()] as const;
      const event = { event: 'account_notice', userId: user.id, kind, subjectType, subjectId };
      await runJob(notifyEvent, event as JobPayload<'notify.event'>, { clock: new FakeClock(NOW) });
      const [row] = await db.select().from(notifications).where(eq(notifications.userId, user.id));
      const jobs = (await peekQueue('notify.push')).filter(
        ({ data }) => (data as { notificationId?: string }).notificationId === row?.id,
      );
      expect([kind, jobs.length]).toEqual([kind, isPushed ? 1 : 0]);
      const stored = await insertNotification(db, {
        userId: user.id,
        ...accountNoticeRow({
          recipientId: user.id,
          kind,
          subjectType,
          subjectId: newId(),
          utcDate: NOW.slice(0, 10),
        }),
      });
      const sent = await push({
        kind: 'notification',
        notificationId: stored.id,
        sessionIds: null,
      });
      expect([kind, sent.length]).toEqual([kind, isPushed ? 1 : 0]);
    }
  });

  it('tells a device that another one logged out, once, and not one that is in again', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const again = await insertPushToken(db, { userId: user.id, timezone: null });
    const expiresAt = new Date(Date.parse(NOW) + DAY_MS);
    await db.insert(closedSessions).values([
      { tokenHash: sha256Hex('a'), expiresAt, pushTokens: ['ExponentPushToken[a]', again.token] },
      {
        tokenHash: sha256Hex('b'),
        expiresAt,
        reason: 'way_in_removed',
        pushTokens: ['ExponentPushToken[b]'],
      },
      { tokenHash: sha256Hex('c'), expiresAt },
    ]);
    const client = new FakePush();
    client.failNext();
    await push({ kind: 'signed_out' }, client);
    await push({ kind: 'signed_out' }, client);
    await push({ kind: 'signed_out' }, client);
    const said = client.messages.map(({ to, body }) => [to, body]);
    expect(said.sort()).toEqual([
      ['ExponentPushToken[a]', 'Another device logged you out.'],
      ['ExponentPushToken[b]', 'You were logged out because a way to sign in was removed.'],
    ]);
    const left = await db.select({ tokens: closedSessions.pushTokens }).from(closedSessions);
    expect(left.map(({ tokens }) => tokens)).toEqual([null, null, null]);
  });

  it('is sent by the hourly rule where its job was lost', async () => {
    await getTestDb()
      .insert(closedSessions)
      .values({
        tokenHash: sha256Hex('d'),
        expiresAt: new Date(Date.parse(NOW) + DAY_MS),
        pushTokens: ['ExponentPushToken[d]'],
      });
    await runJob(cleanupRetention, { scope: 'hourly' }, { clock: new FakeClock(NOW) });
    expect((await peekQueue('notify.push')).map(({ data }) => data)).toEqual([
      { kind: 'signed_out' },
    ]);
  });
});
