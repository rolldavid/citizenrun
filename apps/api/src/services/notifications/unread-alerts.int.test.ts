import { EventEmitter } from 'node:events';
import { notifications } from '@citizenrun/db';
import type { AlertSwitches, Db } from '@citizenrun/db';
import {
  idAt,
  insertNotification,
  insertRecordHold,
  insertUser,
  insertVoteLoads,
} from '@citizenrun/db/testing';
import {
  MarkNotificationsReadResponseSchema,
  MeSchema,
  UNREAD_NOTIFICATIONS_CAP,
  newId,
} from '@citizenrun/shared';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHub } from '../../realtime/hub.ts';
import type { HubSocket } from '../../realtime/hub.ts';
import { flagsOf } from '../../deps.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import { recordedDb } from '../../testing/recorded-db.ts';
import type { RecordedDb } from '../../testing/recorded-db.ts';
import { countUnreadNotifications } from './unread.ts';

// The unread count of a user with more vote alerts than one read takes (E-ME-01 step 4, D-435,
// D-948): what is hidden never takes the place of what is shown, in whatever order they came.

const ON: AlertSwitches = { isOn: () => Promise.resolve(true) };
const OFF: AlertSwitches = { isOn: () => Promise.resolve(false) };
const DAY_MS = 86_400_000;
const NOW = new Date('2027-03-10T12:00:00.000Z');
const SECOND_MS = 1000;

let recorded: RecordedDb;

beforeEach(() => {
  recorded = recordedDb();
});

afterEach(async () => {
  await recorded.close();
});

type Target = Record<string, unknown>;
type Alerts = { visible: Target; held: Target };

/** The targets of a vote alert that is shown and of one whose vote is held. */
async function voteAlerts(db: Db): Promise<Alerts> {
  const donor = await insertUser(db);
  await insertVoteLoads(db, { userId: donor.id, now: NOW, counts: [1] });
  const rows = await db
    .select({ target: notifications.target })
    .from(notifications)
    .where(eq(notifications.userId, donor.id))
    .orderBy(asc(notifications.id));
  const [, visible, held] = rows.map((row) => row.target);
  if (visible == null || held == null) {
    throw new Error('The vote loads wrote no alert.');
  }
  return { visible, held };
}

type Row = { type: 'follow' | 'new_vote'; target: Target | null };

const FOLLOW: Row = { type: 'follow', target: null };

function alert(target: Target): Row {
  return { type: 'new_vote', target };
}

function times(count: number, row: Row): Row[] {
  return Array.from({ length: count }, () => row);
}

/**
 * Unread rows of a user a second apart, the first the oldest; `stored` says which of them the
 * database gets first. Returns the ids, oldest first.
 */
async function write(
  db: Db,
  userId: string,
  rows: readonly Row[],
  stored: 'oldest first' | 'newest first' = 'oldest first',
): Promise<string[]> {
  const from = NOW.getTime() - 30 * DAY_MS;
  const values = rows.map((row, index) => {
    const createdAt = new Date(from + index * SECOND_MS);
    return { ...row, id: idAt(createdAt), userId, createdAt };
  });
  const ids = values.map((value) => value.id);
  if (stored === 'newest first') {
    values.reverse();
  }
  for (let start = 0; start < values.length; start += 500) {
    await db.insert(notifications).values(values.slice(start, start + 500));
  }
  return ids;
}

async function counted(userId: string, switches = ON): Promise<number> {
  recorded.clear();
  return countUnreadNotifications(recorded.db, userId, switches, NOW);
}

describe('the unread count behind hidden alerts', () => {
  const ORDERS = [
    { shown: 'newest', stored: 'oldest first' },
    { shown: 'newest', stored: 'newest first' },
    { shown: 'oldest', stored: 'oldest first' },
    { shown: 'oldest', stored: 'newest first' },
  ] as const;

  it.each(ORDERS)(
    'counts the one shown alert beside a thousand hidden ones, the $shown of them, written $stored',
    async ({ shown, stored }) => {
      const { db } = recorded;
      const { visible, held } = await voteAlerts(db);
      const user = await insertUser(db);
      const hidden = times(UNREAD_NOTIFICATIONS_CAP, alert(held));
      const rows = shown === 'newest' ? [...hidden, alert(visible)] : [alert(visible), ...hidden];
      await write(db, user.id, rows, stored);
      expect(await counted(user.id)).toBe(1);
    },
  );

  it('finds shown alerts behind and between several thousand hidden ones', async () => {
    const { db } = recorded;
    const { visible, held } = await voteAlerts(db);
    const user = await insertUser(db);
    await write(db, user.id, [
      ...times(2, alert(visible)),
      ...times(1500, alert(held)),
      alert(visible),
      ...times(1500, alert(held)),
      ...times(3, FOLLOW),
    ]);
    expect(await counted(user.id)).toBe(6);
  });

  it('999 other rows, a hidden and two shown alerts count to the cap and no further', async () => {
    const { db } = recorded;
    const { visible, held } = await voteAlerts(db);
    const user = await insertUser(db);
    await write(db, user.id, [
      ...times(UNREAD_NOTIFICATIONS_CAP - 1, FOLLOW),
      ...times(2, alert(held)),
    ]);
    expect(await counted(user.id)).toBe(UNREAD_NOTIFICATIONS_CAP - 1);
    await insertNotification(db, { userId: user.id, ...alert(visible) });
    expect(await counted(user.id)).toBe(UNREAD_NOTIFICATIONS_CAP);
    await insertNotification(db, { userId: user.id, ...alert(visible) });
    expect(await counted(user.id)).toBe(UNREAD_NOTIFICATIONS_CAP);
  });

  it('asks nothing of the alerts once the other rows reach the cap', async () => {
    const { db } = recorded;
    const { visible } = await voteAlerts(db);
    const user = await insertUser(db);
    await write(db, user.id, [...times(UNREAD_NOTIFICATIONS_CAP + 5, FOLLOW), alert(visible)]);
    expect(await counted(user.id)).toBe(UNREAD_NOTIFICATIONS_CAP);
    expect(recorded.statements()).toHaveLength(1);
  });

  it('stops reading alerts once the shown ones reach the cap', async () => {
    const { db } = recorded;
    const { visible } = await voteAlerts(db);
    const user = await insertUser(db);
    await write(db, user.id, times(3 * UNREAD_NOTIFICATIONS_CAP, alert(visible)));
    expect(await counted(user.id)).toBe(UNREAD_NOTIFICATIONS_CAP);
    // The other rows, one step of the alerts and their votes.
    expect(recorded.statements()).toHaveLength(3);
  });

  it('an account whose every alert is hidden counts none, in a bounded number of steps', async () => {
    const { db } = recorded;
    const { held } = await voteAlerts(db);
    const user = await insertUser(db);
    await write(db, user.id, times(2500, alert(held)));
    expect(await counted(user.id)).toBe(0);
    // The other rows, then three steps of the alerts, each with its votes.
    expect(recorded.statements()).toHaveLength(7);
  });

  it('each step reads its own unread alerts by the index, and none of the rows read before', async () => {
    const { db } = recorded;
    const { held } = await voteAlerts(db);
    const user = await insertUser(db);
    const ids = await write(db, user.id, [...times(6000, FOLLOW), ...times(2500, alert(held))]);
    await db
      .update(notifications)
      .set({ readAt: NOW })
      .where(inArray(notifications.id, ids.slice(0, 6000)));
    await db.execute(sql`analyze notifications`);
    expect(await counted(user.id)).toBe(0);
    const steps = recorded.statements().filter(({ query }) => query.includes('order by n.id desc'));
    expect(steps).toHaveLength(3);
    for (const [index, step] of steps.entries()) {
      const plan = await recorded.planOf(step);
      expect(plan).toMatch(/Index Scan using notifications_unread on notifications n/);
      expect(plan).not.toMatch(/Sort Key/);
      if (index > 0) {
        expect(plan).toMatch(/Index Cond: \(\(user_id = [^)]*\) AND \(id < /);
      }
    }
  });

  it('alerts whose switch is off are neither counted nor read', async () => {
    const { db } = recorded;
    const { visible } = await voteAlerts(db);
    const user = await insertUser(db);
    await write(db, user.id, [FOLLOW, ...times(2500, alert(visible))]);
    expect(await counted(user.id, OFF)).toBe(1);
    expect(recorded.statements()).toHaveLength(1);
  });

  it('an alert whose vote is held after it was written leaves the count', async () => {
    const { db } = recorded;
    const { visible, held } = await voteAlerts(db);
    const user = await insertUser(db);
    await write(db, user.id, [alert(visible), ...times(UNREAD_NOTIFICATIONS_CAP, alert(held))]);
    expect(await counted(user.id)).toBe(1);
    const [vote] = await db.execute<{ key: string; measureId: string }>(
      sql`select rc.source_key || '|' || p.source_key as key, rc.measure_id as "measureId"
          from roll_calls rc, people p
          where rc.id = ${String(visible.headline_roll_call_id)}::uuid
            and p.id = ${String(visible.person_id)}::uuid`,
      'objects',
    );
    await insertRecordHold(db, {
      targetType: 'member_vote',
      targetId: String(visible.headline_roll_call_id),
      personId: String(visible.person_id),
      measureId: vote?.measureId ?? '',
      targetKey: vote?.key ?? '',
    });
    expect(await counted(user.id)).toBe(0);
  });

  it('rows marked read while it counts are never counted twice', async () => {
    const { db } = recorded;
    const { visible, held } = await voteAlerts(db);
    const user = await insertUser(db);
    const ids = await write(db, user.id, [
      ...times(5, alert(visible)),
      ...times(1500, alert(held)),
      ...times(5, alert(visible)),
    ]);
    const newest = ids.slice(-5);
    const [during, after] = await Promise.all([
      countUnreadNotifications(db, user.id, ON, NOW),
      db
        .update(notifications)
        .set({ readAt: NOW })
        .where(inArray(notifications.id, newest))
        .then(() => countUnreadNotifications(db, user.id, ON, NOW)),
    ]);
    expect(after).toBe(5);
    expect(during).toBeGreaterThanOrEqual(5);
    expect(during).toBeLessThanOrEqual(10);
  });
});

class FakeSocket extends EventEmitter {
  readonly readyState = 1;
  readonly bufferedAmount = 0;
  readonly frame: Promise<string>;
  private arrive: (data: string) => void = () => undefined;

  constructor() {
    super();
    this.frame = new Promise((resolve) => {
      this.arrive = resolve;
    });
  }

  send(data: string): void {
    this.arrive(data);
  }

  ping(): void {}
  terminate(): void {}
  close(): void {
    this.emit('close');
  }
}

describe('the readers of the unread count', () => {
  it('the profile, the answer to marking read and the live frame say the same number', async () => {
    const testApp = await createTestApp();
    const { db } = testApp.deps;
    const { visible, held } = await voteAlerts(db);
    const user = await insertUser(db);
    const auth = await signIn(db, user, 'bearer');
    await write(db, user.id, [
      FOLLOW,
      ...times(UNREAD_NOTIFICATIONS_CAP, alert(held)),
      alert(visible),
    ]);

    const me = await testApp.request.get('/v1/me', { auth });
    expect(MeSchema.parse(await me.json()).unreadNotifications).toBe(2);

    const marked = await testApp.request.post('/v1/notifications/read', {
      auth,
      body: { ids: [newId()] },
    });
    expect(MarkNotificationsReadResponseSchema.parse(await marked.json()).unread).toBe(2);

    const hub = createHub({
      db,
      logger: testApp.deps.logger,
      now: () => testApp.deps.clock.now(),
      flags: flagsOf(testApp.deps),
    });
    const socket = new FakeSocket();
    // FakeSocket implements the members HubSocket picks.
    hub.add(socket as unknown as HubSocket, { userId: user.id, sessionId: newId() });
    hub.handle({ u: user.id, t: 'notification' });
    expect(JSON.parse(await socket.frame)).toEqual({
      type: 'notification',
      unreadNotifications: 2,
    });
    await hub.shutdown();
  });
});
