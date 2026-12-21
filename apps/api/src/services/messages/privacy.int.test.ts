import {
  captureOsEvents,
  getTestBucket,
  getTestDb,
  getTestObject,
  idAt,
  insertFollow,
  insertUser,
  listTestKeys,
} from '@citizenrun/db/testing';
import type { OsEventCapture } from '@citizenrun/db/testing';
import { StartConversationResponseSchema } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { findTextInTables } from '../../testing/find-in-tables.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import type { TestAuth } from '../../testing/request.ts';

// TEST-message-privacy, the API cases (INV-07): message text reaches the two
// members, a report's window and the member's own export, and nowhere else the API writes. A
// failing scan names the column, path or job, never the text around a match.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const BUCKETS = ['media', 'data', 'backups', 'legal'] as const;

type Member = { id: string; auth: TestAuth };

type Scenario = {
  testApp: TestApp;
  capture: OsEventCapture;
  a: Member;
  b: Member;
  c: Member;
  body: string;
  conversationId: string;
  firstId: string;
  secondId: string;
  reportId: string;
};

let open: OsEventCapture | null = null;

afterEach(async () => {
  const capture = open;
  open = null;
  await capture?.stop();
});

let nextUser = 1;

/** A user whose email and handle hold no marker, signed in by bearer just now. */
async function member(testApp: TestApp): Promise<Member> {
  const n = nextUser;
  nextUser += 1;
  const user = await insertUser(testApp.deps.db, {
    email: `fixture.dm.${String(n)}@example.test`,
    handle: `test_dm_${String(n)}`,
  });
  const auth = await signIn(testApp.deps.db, user, 'bearer', {
    authenticatedAt: testApp.deps.clock.now(),
  });
  return { id: user.id, auth };
}

function messageId(testApp: TestApp, offsetMs = 0): string {
  return idAt(new Date(testApp.deps.clock.now().getTime() + offsetMs));
}

/**
 * The one scenario: B follows A, C is a stranger; with the event capture started first, A starts a
 * conversation with B with a marked text, sends a second marked message, B reads the thread, B
 * reports A's second message and A requests an export.
 */
async function scenario(): Promise<Scenario> {
  const testApp = await createTestApp();
  // Five seconds into a minute, so no step crosses a rate-limit window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
  const capture = await captureOsEvents(testApp.deps.db);
  open = capture;
  const a = await member(testApp);
  const b = await member(testApp);
  const c = await member(testApp);
  await insertFollow(testApp.deps.db, { followerId: b.id, targetType: 'user', targetId: a.id });
  const body = `Fixture message ${marker()}`;

  const firstId = messageId(testApp);
  const started = await testApp.request.post('/v1/conversations', {
    auth: a.auth,
    body: { userId: b.id, message: { id: firstId, body } },
  });
  expect(started.status, 'start').toBe(201);
  const { conversation } = StartConversationResponseSchema.parse(await started.json());
  expect(conversation.state).toBe('active');

  const secondId = messageId(testApp, 1);
  const sent = await testApp.request.post(`/v1/conversations/${conversation.id}/messages`, {
    auth: a.auth,
    body: { id: secondId, body: `${body} again` },
  });
  expect(sent.status, 'send').toBe(201);

  const read = await testApp.request.get(`/v1/conversations/${conversation.id}/messages`, {
    auth: b.auth,
  });
  expect(read.status, 'read').toBe(200);
  expect(await read.text()).toContain(marker());

  const reported = await testApp.request.post('/v1/reports', {
    auth: b.auth,
    body: { targetType: 'message', targetId: secondId, reason: 'harassment' },
  });
  expect(reported.status, 'report').toBe(201);
  const [report] = await getTestDb().execute<{ id: string }>(
    sql`select id::text as id from reports where reporter_id = ${b.id}::uuid`,
    'objects',
  );
  if (report === undefined) {
    throw new Error('the report was not stored');
  }

  const exported = await testApp.request.post('/v1/me/export', { auth: a.auth, body: {} });
  expect(exported.status, 'export').toBe(202);
  await capture.flush();
  return {
    testApp,
    capture,
    a,
    b,
    c,
    body,
    conversationId: conversation.id,
    firstId,
    secondId,
    reportId: report.id,
  };
}

// A value's base64 forms, one per byte alignment of the value inside the encoded text.
function base64Forms(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  return [0, 1, 2].map((offset) => {
    const shifted = Buffer.concat([Buffer.alloc(offset), bytes]);
    const encoded = shifted.toString('base64');
    const skipGroups = offset === 0 ? 0 : 1;
    const wholeGroups = Math.floor(shifted.length / 3) - skipGroups;
    return encoded.slice(skipGroups * 4, (skipGroups + wholeGroups) * 4);
  });
}

/** The marker plain, URL-encoded and in base64. */
function markedForms(): string[] {
  return [marker(), encodeURIComponent(marker()), ...base64Forms(marker())];
}

/** Whether `text` holds a form of the marker; the failure names `where`, never the text. */
function expectUnmarked(text: string, where: string): void {
  const held = markedForms().some((form) => text.includes(form));
  expect(held, `${where} holds message text`).toBe(false);
}

async function getText(
  testApp: TestApp,
  path: string,
  auth: TestAuth | null,
  query: Record<string, string> = {},
): Promise<{ status: number; text: string }> {
  const response = await testApp.request.get(path, { auth, query });
  return { status: response.status, text: await response.text() };
}

/** Every message GET of E-MSG-01, E-MSG-03, E-MSG-04, E-MSG-12 and E-MSG-13, named. */
function messageReads(s: Scenario, other: string): Array<[string, string, Record<string, string>]> {
  return [
    ['E-MSG-01 inbox', '/v1/conversations', { box: 'inbox' }],
    ['E-MSG-01 requests', '/v1/conversations', { box: 'requests' }],
    ['E-MSG-03', `/v1/conversations/${s.conversationId}`, {}],
    ['E-MSG-04', `/v1/conversations/${s.conversationId}/messages`, {}],
    ['E-MSG-12', '/v1/messages/unread-count', {}],
    ['E-MSG-13', `/v1/conversations/with/${other}`, {}],
  ];
}

describe('TEST-message-privacy', () => {
  it('no message text in logs, payloads or events', async () => {
    const s = await scenario();
    const db = getTestDb();
    // Logs.
    expect(s.testApp.logs.length).toBeGreaterThan(0);
    s.testApp.logs.forEach((line, index) => {
      expectUnmarked(line.raw, `log line ${String(index)}`);
    });
    // Job payloads.
    const jobs = await db.execute<{ name: string; data: string }>(
      sql`select name, data::text as data from pgboss.job order by created_on, id`,
      'objects',
    );
    expect(jobs.length).toBeGreaterThan(0);
    for (const job of jobs) {
      expectUnmarked(job.data, `a ${job.name} job`);
    }
    // Events: the scenario raised some, and none holds the text.
    expect(s.capture.payloads.length).toBeGreaterThan(0);
    expect(s.capture.invalidPayloads).toEqual([]);
    s.capture.payloads.forEach((payload, index) => {
      expectUnmarked(payload, `event ${String(index)}`);
    });
    // Notification targets.
    const targets = await db.execute<{ target: string }>(
      sql`select target::text as target from notifications`,
      'objects',
    );
    for (const row of targets) {
      expectUnmarked(row.target, 'a notification target');
    }
    // The push jobs name the message and the recipient by id only.
    const pushes = await queuedJobs(db, 'notify.push');
    expect(pushes.map((job) => job.data)).toEqual([
      { kind: 'message', messageId: s.firstId, recipientId: s.b.id, sessionIds: null },
      { kind: 'message', messageId: s.secondId, recipientId: s.b.id, sessionIds: null },
    ]);
  });

  it('non-members and logged-out callers see no message text', async () => {
    const s = await scenario();
    for (const [name, path, query] of messageReads(s, s.a.id)) {
      const asC = await getText(s.testApp, path, s.c.auth, query);
      expectUnmarked(asC.text, `${name} as a non-member`);
      const loggedOut = await getText(s.testApp, path, null, query);
      expect(loggedOut.status, `${name} logged out`).toBe(401);
      expectUnmarked(loggedOut.text, `${name} logged out`);
    }
    // The conversation reads answer a non-member 404, as for a missing conversation.
    for (const path of [
      `/v1/conversations/${s.conversationId}`,
      `/v1/conversations/${s.conversationId}/messages`,
    ]) {
      expect((await getText(s.testApp, path, s.c.auth)).status, path).toBe(404);
    }
    // The members' own reads hold it: the thread, and the inbox and conversation previews.
    for (const [who, viewer] of [
      ['A', s.a],
      ['B', s.b],
    ] as const) {
      for (const [name, path, query] of messageReads(s, viewer === s.a ? s.b.id : s.a.id).filter(
        ([name]) => name === 'E-MSG-04' || name === 'E-MSG-01 inbox' || name === 'E-MSG-03',
      )) {
        const seen = await getText(s.testApp, path, viewer.auth, query);
        expect(seen.status, `${name} as ${who}`).toBe(200);
        expect(seen.text.includes(marker()), `${name} as ${who} holds the text`).toBe(true);
      }
    }
  });

  it('exports and reports are the only copies', async () => {
    const s = await scenario();
    const db = getTestDb();
    // Positive control: the scan finds what the scenario stored.
    expect((await findTextInTables(db, marker())).sort()).toEqual([
      'conversations.last_preview',
      'messages.body',
      'reports.context',
    ]);
    // The report's window holds both messages (read raw: this is a test file).
    const [context] = await db.execute<{ context: string }>(
      sql`select context::text as context from reports where id = ${s.reportId}::uuid`,
      'objects',
    );
    expect(context?.context.includes(s.firstId)).toBe(true);
    expect(context?.context.includes(s.secondId)).toBe(true);
    // No object in a test bucket holds it yet: the export file is the worker's to write.
    for (const kind of BUCKETS) {
      await getTestBucket(kind);
      for (const key of await listTestKeys(kind, '')) {
        const bytes = await getTestObject(kind, key);
        expectUnmarked(Buffer.from(bytes ?? new Uint8Array()).toString('utf8'), `object ${key}`);
      }
    }
    // The export is queued for the worker by id.
    const exports = await queuedJobs(db, 'account.export');
    expect(exports).toHaveLength(1);
    expectUnmarked(JSON.stringify(exports[0]?.data), 'the export job');
  });

  it('no message reaches the screening job', async () => {
    const s = await scenario();
    const screens = await queuedJobs(getTestDb(), 'moderate.text');
    const ids = [s.conversationId, s.firstId, s.secondId, s.reportId];
    for (const job of screens) {
      const data = JSON.stringify(job.data);
      for (const id of ids) {
        expect(
          data.includes(id),
          'a moderate.text job names a message, conversation or report',
        ).toBe(false);
      }
      expectUnmarked(data, 'a moderate.text job');
    }
    // The report was stored and the export queued, so the scenario ran to its end.
    expect(s.reportId).not.toBe('');
    expect(await queuedJobs(getTestDb(), 'account.export')).toHaveLength(1);
  });
});
