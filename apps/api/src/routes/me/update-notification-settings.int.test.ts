import { users } from '@citizenrun/db';
import { insertRateCounter, insertUser } from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  FieldCodeSchema,
  NotificationSettingsSchema,
  SettableNotificationTypeSchema,
} from '@citizenrun/shared';
import type { ErrorCode, NotificationSettings } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-ME-16: TEST-api-ME for PATCH /v1/me/notification-settings.
const PATH = '/v1/me/notification-settings';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// me.write: 30 a minute per user.
const ME_WRITE_LIMIT = 30;
// The 21 settable types in the table order of the NotificationSettings shape.
const TABLE_ORDER = [
  'like',
  'comment',
  'reply',
  'repost',
  'follow',
  'tag',
  'help_offer',
  'new_filing',
  'public_declaration',
  'claim_prompt',
  'new_registration',
  'new_vote',
  'new_money',
  'result_certified',
  'holder_changed',
  'deadline_reminder',
  'deadline_changed',
  'claim_decision',
  'report_outcome',
  'account_notice',
  'message',
];

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function patch(body: unknown, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.patch(PATH, { body, ...options });
}

async function expectSettings(response: TestResponse): Promise<NotificationSettings> {
  expect(response.status).toBe(200);
  return NotificationSettingsSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

async function signedInUser(
  overrides: Parameters<typeof insertUser>[1] = {},
  kind: 'bearer' | 'cookie' = 'bearer',
): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(testApp.deps.db, overrides);
  const auth = await signIn(testApp.deps.db, user, kind);
  return { userId: user.id, auth };
}

async function storedOf(userId: string): Promise<unknown> {
  const [row] = await testApp.deps.db
    .select({ stored: users.notificationSettings })
    .from(users)
    .where(eq(users.id, userId));
  if (row === undefined) {
    throw new Error('The user row is gone.');
  }
  return row.stored;
}

describe('PATCH /v1/me/notification-settings', () => {
  it('ok', async () => {
    const { userId, auth } = await signedInUser();
    const settings = await expectSettings(await patch({}, { auth }));
    expect(settings.items.map((item) => item.type)).toEqual(TABLE_ORDER);
    expect(SettableNotificationTypeSchema.options).toEqual(TABLE_ORDER);
    expect(settings.messagePreviews).toBe(true);
    const reminder = settings.items.find((item) => item.type === 'deadline_reminder');
    expect(reminder).toEqual({ type: 'deadline_reminder', push: true, email: false });
    expect(settings.items.find((item) => item.type === 'like')).toEqual({
      type: 'like',
      push: true,
      email: null,
    });
    expect(await storedOf(userId)).toEqual({});
    // Every answer lists the 21 types in order, whatever is stored.
    const changed = await expectSettings(
      await patch({ items: [{ type: 'message', push: false }] }, { auth }),
    );
    expect(changed.items.map((item) => item.type)).toEqual(TABLE_ORDER);
  });

  it('rejects invalid input', async () => {
    const { userId, auth } = await signedInUser();
    const emailOnLike = await expectEnvelope(
      await patch({ items: [{ type: 'like', email: true }] }, { auth }),
      'invalid_request',
    );
    expect(emailOnLike.error.fields).toEqual({ 'items.0.email': 'not_allowed' });
    const twice = await expectEnvelope(
      await patch(
        {
          items: [
            { type: 'deadline_changed', push: false },
            { type: 'deadline_changed', email: false },
          ],
        },
        { auth },
      ),
      'invalid_request',
    );
    expect(twice.error.fields).toEqual({ 'items.1.type': 'not_allowed' });
    const seventeen = await expectEnvelope(
      await patch(
        {
          items: [...TABLE_ORDER, 'like'].map((type) => ({ type, push: true })),
        },
        { auth },
      ),
      'invalid_request',
    );
    const unknownType = await expectEnvelope(
      await patch({ items: [{ type: 'admin_alert', push: false }] }, { auth }),
      'invalid_request',
    );
    expect(Object.keys(unknownType.error.fields)).toEqual(['items.0.type']);
    const notBoolean = await expectEnvelope(
      await patch({ messagePreviews: 'no' }, { auth }),
      'invalid_request',
    );
    for (const envelope of [emailOnLike, twice, seventeen, unknownType, notBoolean]) {
      for (const code of Object.values(envelope.error.fields)) {
        expect(FieldCodeSchema.safeParse(code).success, code).toBe(true);
      }
    }
    expect(await storedOf(userId)).toEqual({});
  });

  it('stores only what differs from the defaults', async () => {
    const { userId, auth } = await signedInUser();
    expect(await storedOf(userId)).toEqual({});
    const on = await expectSettings(
      await patch({ items: [{ type: 'deadline_reminder', email: true }] }, { auth }),
    );
    expect(on.items.find((item) => item.type === 'deadline_reminder')).toEqual({
      type: 'deadline_reminder',
      push: true,
      email: true,
    });
    expect(await storedOf(userId)).toEqual({ deadline_reminder: { push: true, email: true } });
    await expectSettings(
      await patch({ items: [{ type: 'deadline_reminder', email: false }] }, { auth }),
    );
    expect(await storedOf(userId)).toEqual({});
    await expectSettings(await patch({ items: [{ type: 'like', push: false }] }, { auth }));
    expect(await storedOf(userId)).toEqual({ like: { push: false } });
    // An omitted item or key leaves that setting unchanged.
    await expectSettings(await patch({ items: [{ type: 'deadline_changed' }] }, { auth }));
    expect(await storedOf(userId)).toEqual({ like: { push: false } });
  });

  it('email on with no address gives 422 email_required', async () => {
    const { userId, auth } = await signedInUser({ email: null });
    await expectSettings(await patch({ items: [{ type: 'like', push: false }] }, { auth }));
    const before = await storedOf(userId);
    await expectEnvelope(
      await patch(
        {
          items: [
            { type: 'comment', push: false },
            { type: 'account_notice', email: true },
          ],
        },
        { auth },
      ),
      'email_required',
    );
    expect(await storedOf(userId)).toEqual(before);
    // Turning an email off needs no address.
    await expectSettings(
      await patch({ items: [{ type: 'account_notice', email: false }] }, { auth }),
    );
    expect(await storedOf(userId)).toEqual({
      like: { push: false },
      account_notice: { push: true, email: false },
    });
  });

  it('messagePreviews false is stored as message_previews false', async () => {
    const { userId, auth } = await signedInUser();
    const off = await expectSettings(await patch({ messagePreviews: false }, { auth }));
    expect(off.messagePreviews).toBe(false);
    expect(await storedOf(userId)).toEqual({ message_previews: false });
    const on = await expectSettings(await patch({ messagePreviews: true }, { auth }));
    expect(on.messagePreviews).toBe(true);
    expect(await storedOf(userId)).toEqual({});
  });

  it('a suspended user can change settings', async () => {
    const { userId, auth } = await signedInUser({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    await expectSettings(await patch({ items: [{ type: 'follow', push: false }] }, { auth }));
    expect(await storedOf(userId)).toEqual({ follow: { push: false } });
  });

  it('checks origin on cookie writes', async () => {
    const { userId, auth } = await signedInUser({}, 'cookie');
    const body = { items: [{ type: 'tag', push: false }] };
    await expectEnvelope(await patch(body, { auth, origin: null }), 'origin_rejected');
    await expectEnvelope(
      await patch(body, { auth, origin: 'https://elsewhere.example.test' }),
      'origin_rejected',
    );
    expect(await storedOf(userId)).toEqual({});
    await expectSettings(await patch(body, { auth }));
    expect(await storedOf(userId)).toEqual({ tag: { push: false } });
  });

  it('requires a session', async () => {
    await expectEnvelope(await patch({ messagePreviews: false }), 'unauthenticated');
    const user = await insertUser(testApp.deps.db);
    const now = testApp.deps.clock.now();
    const expired = await signIn(testApp.deps.db, user, 'bearer', {
      authenticatedAt: new Date(now.getTime() - 100 * 24 * 60 * MINUTE_MS),
      expiresAt: new Date(now.getTime() - MINUTE_MS),
    });
    await expectEnvelope(
      await patch({ messagePreviews: false }, { auth: expired }),
      'unauthenticated',
    );
    expect(await storedOf(user.id)).toEqual({});
  });

  it('rate-limited', async () => {
    const { userId, auth } = await signedInUser();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:me_write:1m`,
      windowStart,
      count: ME_WRITE_LIMIT,
    });
    const response = await patch({ messagePreviews: false }, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
    expect(await storedOf(userId)).toEqual({});
  });

  it('the 31st write in a minute is limited', async () => {
    const { auth } = await signedInUser();
    for (let n = 1; n <= ME_WRITE_LIMIT; n += 1) {
      const response = await patch({ messagePreviews: n % 2 === 0 }, { auth });
      expect(response.status, `write ${String(n)}`).toBe(200);
    }
    await expectEnvelope(await patch({ messagePreviews: false }, { auth }), 'rate_limited');
  });

  it('repeat is safe', async () => {
    const { userId, auth } = await signedInUser();
    const body = {
      items: [
        { type: 'deadline_changed', push: false, email: false },
        { type: 'reply', push: false },
      ],
      messagePreviews: false,
    };
    const first = await expectSettings(await patch(body, { auth }));
    const stored = await storedOf(userId);
    expect(stored).toEqual({
      deadline_changed: { push: false, email: false },
      reply: { push: false },
      message_previews: false,
    });
    for (let call = 0; call < 2; call += 1) {
      expect(await expectSettings(await patch(body, { auth }))).toEqual(first);
      expect(await storedOf(userId)).toEqual(stored);
    }
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await patch({}), 'unauthenticated');
    const { auth } = await signedInUser({ email: null });
    await expectEnvelope(
      await patch({ items: [{ type: 'like', email: false }] }, { auth }),
      'invalid_request',
    );
    await expectEnvelope(
      await patch({ items: [{ type: 'deadline_reminder', email: true }] }, { auth }),
      'email_required',
    );
    const cookie = await signedInUser({}, 'cookie');
    await expectEnvelope(await patch({}, { auth: cookie.auth, origin: null }), 'origin_rejected');
  });
});
