import {
  conversations,
  messages,
  moderationFlags,
  readReportContext,
  reports,
} from '@citizenrun/db';
import { insertConversation, insertMessage, insertUser } from '@citizenrun/db/testing';
import type { MessageFixture } from '@citizenrun/db/testing';
import { CreateReportResponseSchema, ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode, ReportReason } from '@citizenrun/shared';
import { eq, inArray } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { duringChange } from '../../testing/held-writes.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-SAFE-01 for message and conversation targets (L-report-context): TEST-reports and CTL-53.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Member = { id: string; auth: TestAuth };

/** A finished user 30 days old, signed in by bearer. */
async function member(): Promise<Member> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - 30 * DAY_MS);
  const row = await insertUser(testApp.deps.db, {
    createdAt,
    onboardedAt: createdAt,
    onboardingStep: 'done',
  });
  return { id: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

/** Members A and B with an active conversation. */
async function pair(): Promise<{ a: Member; b: Member; conversationId: string }> {
  const a = await member();
  const b = await member();
  const conversation = await insertConversation(testApp.deps.db, { users: [a.id, b.id] });
  return { a, b, conversationId: conversation.id };
}

/** `count` text messages one minute apart, ending a minute before now, alternating A first. */
async function thread(
  conversationId: string,
  senders: readonly [string, string],
  count: number,
): Promise<MessageFixture[]> {
  const start = testApp.deps.clock.now().getTime() - (count + 1) * MINUTE_MS;
  const written: MessageFixture[] = [];
  for (let index = 0; index < count; index += 1) {
    written.push(
      await insertMessage(testApp.deps.db, {
        conversationId,
        senderId: senders[index % 2] ?? senders[0],
        createdAt: new Date(start + index * MINUTE_MS),
      }),
    );
  }
  return written;
}

function report(
  auth: TestAuth,
  targetType: 'message' | 'conversation',
  targetId: string,
  reason: ReportReason = 'harassment',
): Promise<TestResponse> {
  return testApp.request.post('/v1/reports', { auth, body: { targetType, targetId, reason } });
}

async function created(response: TestResponse): Promise<string> {
  expect(response.status).toBe(201);
  return CreateReportResponseSchema.parse(await response.json()).id;
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function reportRow(id: string) {
  const [row] = await testApp.deps.db.select().from(reports).where(eq(reports.id, id));
  if (row === undefined) {
    throw new Error('The report row is missing.');
  }
  return row;
}

async function reportsBy(reporterId: string) {
  return testApp.deps.db.select().from(reports).where(eq(reports.reporterId, reporterId));
}

async function contextOf(reportId: string) {
  const context = await readReportContext(testApp.deps.db, reportId);
  if (context === null) {
    throw new Error('The report has no context.');
  }
  return context;
}

function idsOf(rows: readonly { id: string }[]): string[] {
  return rows.map((row) => row.id);
}

describe('POST /v1/reports for messages and conversations', () => {
  it('message reports carry a window', async () => {
    const { a, b, conversationId } = await pair();
    const written = await thread(conversationId, [a.id, b.id], 25);
    const reported = written[11];
    expect(reported?.senderId).toBe(b.id);
    const id = await created(await report(a.auth, 'message', reported?.id ?? ''));
    const row = await reportRow(id);
    expect(row).toMatchObject({
      targetType: 'message',
      targetId: reported?.id,
      status: 'open',
      reporterId: a.id,
    });
    const context = await contextOf(id);
    expect(context.messages).toHaveLength(21);
    expect(idsOf(context.messages)).toEqual(idsOf(written.slice(1, 22)));
    expect(context.reported_message_id).toBe(reported?.id);
    // Each entry carries its stored text and sender.
    expect(context.messages[10]).toMatchObject({
      id: reported?.id,
      sender_id: b.id,
      body: reported?.body,
      status: 'sent',
      deleted_at: null,
    });
  });

  it('the window is 10 before and 10 after', async () => {
    const { a, b, conversationId } = await pair();
    const written = await thread(conversationId, [a.id, b.id], 19);
    const reported = written[3];
    expect(reported?.senderId).toBe(b.id);
    const id = await created(await report(a.auth, 'message', reported?.id ?? ''));
    const context = await contextOf(id);
    // 3 before, the anchor and 10 after.
    expect(idsOf(context.messages)).toEqual(idsOf(written.slice(0, 14)));
  });

  it('a message removed before the report is in the context', async () => {
    const { a, b, conversationId } = await pair();
    const written = await thread(conversationId, [a.id, b.id], 25);
    const removed = written[10];
    expect(removed?.senderId).toBe(a.id);
    const removal = await testApp.request.delete(`/v1/messages/${removed?.id ?? ''}`, {
      auth: a.auth,
    });
    expect(removal.status).toBeLessThan(300);
    const id = await created(await report(a.auth, 'message', written[11]?.id ?? ''));
    const entry = (await contextOf(id)).messages.find((message) => message.id === removed?.id);
    expect(entry?.body).toBe(removed?.body);
    expect(entry?.body).not.toBeNull();
    expect(entry?.deleted_at).not.toBeNull();
  });

  it('a conversation report stores the newest message and 20 before it', async () => {
    const { a, b, conversationId } = await pair();
    const written = await thread(conversationId, [a.id, b.id], 30);
    const id = await created(await report(a.auth, 'conversation', conversationId));
    const row = await reportRow(id);
    expect(row.targetType).toBe('conversation');
    expect(row.targetId).toBe(written[29]?.id);
    const context = await contextOf(id);
    expect(idsOf(context.messages)).toEqual(idsOf(written.slice(9, 30)));
    expect(context.reported_message_id).toBe(written[29]?.id);
  });

  it('a repeat report of the same message returns the same id', async () => {
    const { a, b, conversationId } = await pair();
    const written = await thread(conversationId, [a.id, b.id], 4);
    const target = written[1]?.id ?? '';
    const first = await created(await report(a.auth, 'message', target));
    const again = await report(a.auth, 'message', target, 'spam');
    expect(again.status).toBe(200);
    expect(CreateReportResponseSchema.parse(await again.json()).id).toBe(first);
    // A conversation report anchored on the same message is a report of another type.
    const whole = await report(a.auth, 'conversation', conversationId);
    const wholeId = await created(whole);
    const repeat = await report(a.auth, 'conversation', conversationId);
    expect(repeat.status).toBe(200);
    expect(CreateReportResponseSchema.parse(await repeat.json()).id).toBe(wholeId);
    expect(await reportsBy(a.id)).toHaveLength(2);
  });

  it('a new message makes a later conversation report a new report', async () => {
    const { a, b, conversationId } = await pair();
    await thread(conversationId, [a.id, b.id], 3);
    const first = await created(await report(a.auth, 'conversation', conversationId));
    const newer = await insertMessage(testApp.deps.db, {
      conversationId,
      senderId: b.id,
      createdAt: new Date(testApp.deps.clock.now().getTime() - SECOND_MS),
    });
    const second = await created(await report(a.auth, 'conversation', conversationId));
    expect(second).not.toBe(first);
    expect((await reportRow(second)).targetId).toBe(newer.id);
  });

  it('a non-member gets 404', async () => {
    const { a, b, conversationId } = await pair();
    const written = await thread(conversationId, [a.id, b.id], 2);
    const stranger = await member();
    const byMessage = await report(stranger.auth, 'message', written[1]?.id ?? '');
    const missing = await report(stranger.auth, 'message', '00000000-0000-7000-8000-00000000ffff');
    await expectEnvelope(byMessage, 'not_found');
    await expectEnvelope(missing, 'not_found');
    await expectEnvelope(await report(stranger.auth, 'conversation', conversationId), 'not_found');
    expect(await reportsBy(stranger.id)).toEqual([]);
  });

  it('an empty conversation gives 422 report_target_empty', async () => {
    const { a, conversationId } = await pair();
    await expectEnvelope(
      await report(a.auth, 'conversation', conversationId),
      'report_target_empty',
    );
    expect(await reportsBy(a.id)).toEqual([]);
  });

  it("reporting one's own message gives 422 cannot_report_self", async () => {
    const { a, b, conversationId } = await pair();
    const written = await thread(conversationId, [a.id, b.id], 2);
    await expectEnvelope(
      await report(a.auth, 'message', written[0]?.id ?? ''),
      'cannot_report_self',
    );
    expect(await reportsBy(a.id)).toEqual([]);
  });

  it('blocking and then reporting works', async () => {
    const { a, b, conversationId } = await pair();
    const written = await thread(conversationId, [a.id, b.id], 4);
    const blocked = await testApp.request.post(`/v1/users/${b.id}/block`, { auth: a.auth });
    expect(blocked.status).toBe(200);
    const id = await created(await report(a.auth, 'message', written[3]?.id ?? ''));
    expect(idsOf((await contextOf(id)).messages)).toEqual(idsOf(written));
    // The conversation is still the reporter's to report as a whole.
    await created(await report(a.auth, 'conversation', conversationId));
  });

  it('a report on a chat that goes at that moment gives 404 and leaves nothing', async () => {
    const { a, b, conversationId } = await pair();
    const [, second] = await thread(conversationId, [a.id, b.id], 2);
    const response = await duringChange(
      (tx) => tx.delete(conversations).where(eq(conversations.id, conversationId)),
      () => report(a.auth, 'message', second?.id ?? ''),
    );
    await expectEnvelope(response, 'not_found');
    expect(await reportsBy(a.id)).toEqual([]);
  });

  it('a message report hides nothing', async () => {
    const { a, b, conversationId } = await pair();
    const photos: MessageFixture[] = [];
    for (const minutes of [5, 4]) {
      photos.push(
        await insertMessage(testApp.deps.db, {
          conversationId,
          senderId: b.id,
          photo: true,
          createdAt: new Date(testApp.deps.clock.now().getTime() - minutes * MINUTE_MS),
        }),
      );
    }
    for (const photo of photos) {
      const id = await created(await report(a.auth, 'message', photo.id, 'intimate_image'));
      // The report counts: an established reporter with no dismissals.
      expect((await reportRow(id)).countsTowardHide).toBe(true);
    }
    const rows = await testApp.deps.db
      .select({ status: messages.status, deletedAt: messages.deletedAt })
      .from(messages)
      .where(inArray(messages.id, idsOf(photos)));
    expect(rows).toEqual([
      { status: 'sent', deletedAt: null },
      { status: 'sent', deletedAt: null },
    ]);
    const flags = await testApp.deps.db
      .select()
      .from(moderationFlags)
      .where(inArray(moderationFlags.targetId, [...idsOf(photos), conversationId]));
    expect(flags).toEqual([]);
  });

  it('an intimate-image message report alerts the admins at once', async () => {
    const { a, b, conversationId } = await pair();
    const photo = await insertMessage(testApp.deps.db, {
      conversationId,
      senderId: b.id,
      photo: true,
    });
    const id = await created(await report(a.auth, 'message', photo.id, 'intimate_image'));
    const alerts = (await queuedJobs(testApp.deps.db, 'notify.event')).map((job) => job.data);
    expect(alerts).toEqual([
      { event: 'admin_alert', kind: 'intimate_image_report', subjectType: 'report', subjectId: id },
    ]);
  });

  it('no moderate.text job is queued for a message report', async () => {
    const { a, b, conversationId } = await pair();
    const written = await thread(conversationId, [a.id, b.id], 3);
    await created(await report(a.auth, 'message', written[1]?.id ?? '', 'threat'));
    await created(await report(a.auth, 'conversation', conversationId, 'harassment'));
    expect(await queuedJobs(testApp.deps.db, 'moderate.text')).toEqual([]);
    // A threat alerts; harassment waits for the digest.
    const alerts = (await queuedJobs(testApp.deps.db, 'notify.event')).map((job) => job.data);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ event: 'admin_alert', kind: 'threat_report' });
  });

  it('processing and blocked photos never enter a context', async () => {
    const { a, b, conversationId } = await pair();
    const base = testApp.deps.clock.now().getTime() - 60 * MINUTE_MS;
    const at = (minutes: number) => new Date(base + minutes * MINUTE_MS);
    const { db } = testApp.deps;
    const before = await insertMessage(db, { conversationId, senderId: a.id, createdAt: at(1) });
    await insertMessage(db, {
      conversationId,
      senderId: b.id,
      photo: true,
      status: 'blocked',
      createdAt: at(2),
    });
    const anchor = await insertMessage(db, { conversationId, senderId: b.id, createdAt: at(3) });
    await insertMessage(db, {
      conversationId,
      senderId: b.id,
      photo: true,
      status: 'processing',
      createdAt: at(4),
    });
    await insertMessage(db, {
      conversationId,
      senderId: a.id,
      photo: true,
      status: 'blocked',
      createdAt: at(5),
    });
    const after = await insertMessage(db, { conversationId, senderId: a.id, createdAt: at(6) });
    const id = await created(await report(a.auth, 'message', anchor.id));
    expect(idsOf((await contextOf(id)).messages)).toEqual([before.id, anchor.id, after.id]);
    const whole = await created(await report(a.auth, 'conversation', conversationId));
    expect(idsOf((await contextOf(whole)).messages)).toEqual([before.id, anchor.id, after.id]);
  });
});
