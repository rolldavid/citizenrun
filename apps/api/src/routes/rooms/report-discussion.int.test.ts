import { reports, rooms } from '@citizenrun/db';
import { LIMITS, newId } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ask, discussionOf, errorOf, personOf, turn } from '../../services/rooms/testing/world.ts';
import type { Answer, Person } from '../../services/rooms/testing/world.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';

let testApp: TestApp;

const db = () => testApp.deps.db;

beforeEach(async () => {
  testApp = await createTestApp();
  await turn(testApp, 'room_joins_open', true);
});

function reportFromPage(by: Person | null, id: string, reason = 'harassment'): Promise<Answer> {
  return ask(
    testApp.request.post(`/v1/discussions/office/${id}/report`, {
      ...(by === null ? {} : { auth: by.auth }),
      body: { reason, note: 'From the page' },
    }),
  );
}

describe('a report on a discussion from the page of its record', () => {
  it('gets one answer, whatever there is behind it', async () => {
    const member = await personOf(testApp);
    const outsider = await personOf(testApp);
    const { roomId, officeId } = await discussionOf(testApp, [member]);
    const { roomId: hidden, officeId: hiddenOffice } = await discussionOf(testApp, [member]);
    await db().update(rooms).set({ state: 'hidden' }).where(eq(rooms.id, hidden));
    const { officeId: bare } = await discussionOf(testApp, []);

    for (const id of [officeId, officeId, hiddenOffice, bare, bare]) {
      const answer = await reportFromPage(outsider, id);
      expect([answer.status, answer.json]).toEqual([202, { received: true }]);
    }
    // What counts on the limit is the same with a room and without one, and no message was copied.
    const stored = await db().select().from(reports).where(eq(reports.reporterId, outsider.id));
    expect(stored.map((row) => [row.targetType, row.targetId, row.context]).sort()).toEqual(
      [
        ['room', roomId, null],
        ['room', hidden, null],
        ['room', bare, null],
      ].sort(),
    );
    expect(await db().select().from(rooms)).toHaveLength(2);
    expect(testApp.logs.map((line) => line.raw).join('\n')).not.toContain('From the page');
  });

  it('needs a signed-in person, a public record and room on the daily limit', async () => {
    const person = await personOf(testApp);
    const { officeId } = await discussionOf(testApp, []);
    expect(errorOf(await reportFromPage(null, officeId))).toEqual([401, 'unauthenticated']);
    expect(errorOf(await reportFromPage(person, newId()))).toEqual([404, 'not_found']);
    await db()
      .insert(reports)
      .values(
        Array.from({ length: LIMITS.reportsPerDay }, () => ({
          id: newId(),
          reporterId: person.id,
          targetType: 'person',
          targetId: newId(),
          reason: 'spam',
          createdAt: testApp.deps.clock.now(),
        })),
      );
    expect(errorOf(await reportFromPage(person, officeId))).toEqual([429, 'daily_limit_reached']);
  });

  it('about a threat reaches the admins at once, with the id of the report alone', async () => {
    const person = await personOf(testApp);
    const { officeId } = await discussionOf(testApp, []);
    expect((await reportFromPage(person, officeId, 'threat')).status).toBe(202);
    const [stored] = await db().select().from(reports);
    expect((await queuedJobs(db(), 'notify.event')).map((job) => job.data)).toEqual([
      {
        event: 'admin_alert',
        kind: 'threat_report',
        subjectType: 'report',
        subjectId: stored?.id,
      },
    ]);
  });
});
