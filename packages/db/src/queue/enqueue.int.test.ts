import { newId } from '@citizenrun/shared';
import type { PgBoss } from 'pg-boss';
import { describe, expect, it } from 'vitest';
import { createTestBoss, getTestDb } from '../testing/index.ts';
import { QueueMissingError, createEnqueue, createEnqueueEach } from './enqueue.ts';

class RollBack extends Error {
  override readonly name = 'RollBack';
}

async function jobsIn(boss: PgBoss, name: string): Promise<number> {
  return (await boss.findJobs(name)).length;
}

describe('createEnqueue', () => {
  it('sends a parsed payload and returns its id', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    const values = { queue: 'cost.check', jobId: newId(), errorClass: 'TypeError' };
    const id = await enqueue('ops.alert', { kind: 'job_failed', values });
    expect(typeof id).toBe('string');
    const [job] = await boss.findJobs('ops.alert', { id: id ?? '' });
    expect(job?.data).toEqual({ kind: 'job_failed', values });
  });

  it('refuses a payload that fails its schema', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    await expect(
      enqueue('ops.heartbeat', { extra: 1 } as never), // the test sends an invalid payload
    ).rejects.toThrow();
    expect(await jobsIn(boss, 'ops.heartbeat')).toBe(0);
  });

  it('a send in a rolled-back transaction leaves no job', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    let sent: string | null = null;
    await expect(
      getTestDb().transaction(async (tx) => {
        sent = await enqueue('cost.check', {}, { tx });
        throw new RollBack('roll back');
      }),
    ).rejects.toBeInstanceOf(RollBack);
    expect(typeof sent).toBe('string');
    expect(await jobsIn(boss, 'cost.check')).toBe(0);
  });

  it('a send in a committed transaction leaves one job', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    const id = await getTestDb().transaction(async (tx) => enqueue('cost.check', {}, { tx }));
    const jobs = await boss.findJobs('cost.check');
    expect(jobs.map((job) => job.id)).toEqual([id]);
  });

  it('a throttled send inside its window returns null', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    const payload = { kind: 'job_failed' as const, values: { queue: 'x' } };
    const throttle = { seconds: 3600, key: 'job_failed:x' };
    const first = await enqueue('ops.alert', payload, { throttle });
    const second = await enqueue('ops.alert', payload, { throttle });
    expect(typeof first).toBe('string');
    expect(second).toBeNull();
    expect(await jobsIn(boss, 'ops.alert')).toBe(1);
  });

  it('a debounced send inside its window returns null for the third send', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    const debounce = { seconds: 3600, key: 'heartbeat' };
    const ids = [
      await enqueue('ops.heartbeat', {}, { debounce }),
      await enqueue('ops.heartbeat', {}, { debounce }),
      await enqueue('ops.heartbeat', {}, { debounce }),
    ];
    expect(ids.filter((id) => id !== null).length).toBeLessThan(3);
    expect(ids[2]).toBeNull();
  });

  it('passes the singleton key to the job', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    const id = await enqueue('backup.check', {}, { singletonKey: 'daily' });
    const [job] = await boss.findJobs('backup.check', { id: id ?? '' });
    expect(job?.singletonKey).toBe('daily');
  });

  it('startAfter delays the job', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    const id = await enqueue('db.connections-check', {}, { startAfter: 60 });
    const [job] = await boss.findJobs('db.connections-check', { id: id ?? '' });
    expect(job).toBeDefined();
    const delayMs = (job?.startAfter.getTime() ?? 0) - (job?.createdOn.getTime() ?? 0);
    expect(delayMs).toBeGreaterThanOrEqual(59_000);
  });

  it('a due job of lower priority starts after one sent later', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    const throttle = { seconds: 60, key: 'fixture' };
    const behind = await enqueue('db.connections-check', {}, { priority: -1, throttle });
    const fresh = await enqueue('db.connections-check', {});
    const started: string[] = [];
    for (let index = 0; index < 2; index += 1) {
      started.push(...(await boss.fetch('db.connections-check')).map((job) => job.id));
    }
    expect(started).toEqual([fresh, behind]);
  });

  it('debounce and throttle together are refused', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    const window = { seconds: 60, key: 'k' };
    const sending = enqueue('cost.check', {}, { debounce: window, throttle: window });
    await expect(sending).rejects.toBeInstanceOf(TypeError);
    await expect(sending).rejects.toThrow('debounce and throttle are exclusive');
    expect(await jobsIn(boss, 'cost.check')).toBe(0);
  });

  it('a send to a missing queue throws QueueMissingError', async () => {
    const boss = await createTestBoss();
    const enqueue = createEnqueue(boss);
    await boss.deleteQueue('cost.check');
    const error: unknown = await enqueue('cost.check', {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(QueueMissingError);
    expect(error).toMatchObject({
      name: 'QueueMissingError',
      queue: 'cost.check',
      message: 'queue missing',
    });
  });

  it('createTestBoss brings back a queue a test deleted', async () => {
    const first = await createTestBoss();
    await first.deleteQueue('cost.check');
    expect(await first.getQueue('cost.check')).toBeNull();
    const second = await createTestBoss();
    expect(await second.getQueue('cost.check')).not.toBeNull();
    expect(typeof (await createEnqueue(second)('cost.check', {}))).toBe('string');
  });

  describe('inside a transaction', () => {
    // One push per user and type in each 900-second slot (D-238).
    const PUSH_SLOT_SECONDS = 900;

    function groupPush(userId: string) {
      return {
        kind: 'group' as const,
        userId,
        type: 'public_declaration' as const,
        sessionIds: null,
      };
    }

    it('a debounced send rolls back with its transaction', async () => {
      const boss = await createTestBoss();
      const enqueue = createEnqueue(boss);
      const userId = newId();
      let sent: string | null = null;
      await expect(
        getTestDb().transaction(async (tx) => {
          sent = await enqueue('notify.push', groupPush(userId), {
            tx,
            debounce: { seconds: PUSH_SLOT_SECONDS, key: `${userId}:public_declaration` },
          });
          throw new RollBack('roll back');
        }),
      ).rejects.toBeInstanceOf(RollBack);
      expect(typeof sent).toBe('string');
      expect(await jobsIn(boss, 'notify.push')).toBe(0);
    });

    it('a debounced send commits with its transaction', async () => {
      const boss = await createTestBoss();
      const enqueue = createEnqueue(boss);
      const userId = newId();
      const id = await getTestDb().transaction((tx) =>
        enqueue('notify.push', groupPush(userId), {
          tx,
          debounce: { seconds: PUSH_SLOT_SECONDS, key: `${userId}:public_declaration` },
        }),
      );
      const jobs = await boss.findJobs('notify.push');
      expect(jobs.map((job) => job.id)).toEqual([id]);
      expect(jobs[0]?.singletonKey).toBe(`${userId}:public_declaration`);
      expect(jobs[0]?.data).toEqual(groupPush(userId));
    });

    it('a second debounced send in the slot moves to the next slot and a third is refused', async () => {
      const boss = await createTestBoss();
      const enqueue = createEnqueue(boss);
      const userId = newId();
      const debounce = { seconds: PUSH_SLOT_SECONDS, key: `${userId}:public_declaration` };
      const send = () =>
        getTestDb().transaction((tx) =>
          enqueue('notify.push', groupPush(userId), { tx, debounce }),
        );
      const first = await send();
      const second = await send();
      const third = await send();
      expect(typeof first).toBe('string');
      expect(typeof second).toBe('string');
      expect(third).toBeNull();

      const jobs = await boss.findJobs('notify.push');
      expect(jobs).toHaveLength(2);
      const firstJob = jobs.find((job) => job.id === first);
      const secondJob = jobs.find((job) => job.id === second);
      expect(firstJob?.singletonKey).toBe(debounce.key);
      expect(secondJob?.singletonKey).toBe(debounce.key);
      // The second waits for the next slot: its start is at most a slot after its creation and
      // lies just past a slot boundary of the clock (pg-boss adds a second or two).
      const slotMs = PUSH_SLOT_SECONDS * 1000;
      const start = secondJob?.startAfter.getTime() ?? 0;
      const created = secondJob?.createdOn.getTime() ?? 0;
      expect(start).toBeGreaterThan(created);
      expect(start - created).toBeLessThanOrEqual(slotMs + 3000);
      expect(start % slotMs).toBeLessThan(3000);
      // The first starts at once.
      expect(
        (firstJob?.startAfter.getTime() ?? 0) - (firstJob?.createdOn.getTime() ?? 0),
      ).toBeLessThan(1000);
    });

    it('a throttled send rolls back with its transaction', async () => {
      const boss = await createTestBoss();
      const enqueue = createEnqueue(boss);
      let sent: string | null = null;
      await expect(
        getTestDb().transaction(async (tx) => {
          sent = await enqueue(
            'ops.alert',
            { kind: 'job_failed', values: {} },
            { tx, throttle: { seconds: 86_400, key: 'push_credentials' } },
          );
          throw new RollBack('roll back');
        }),
      ).rejects.toBeInstanceOf(RollBack);
      expect(typeof sent).toBe('string');
      expect(await jobsIn(boss, 'ops.alert')).toBe(0);
    });
  });
});

describe('createEnqueueEach', () => {
  const people = Array.from({ length: 400 }, () => newId());
  const jobs = people.map((userId) => ({
    key: `waiting:${userId}`,
    payload: { kind: 'waiting' as const, userId, sessionIds: null },
  }));
  const seconds = 3_600;

  it('sends a job for each of hundreds, once now and once in the next window', async () => {
    const boss = await createTestBoss();
    const each = createEnqueueEach(boss);
    const send = () => getTestDb().transaction((tx) => each('notify.push', jobs, { tx, seconds }));
    await send();
    const first = await boss.findJobs('notify.push');
    expect(first.map((job) => job.singletonKey).sort()).toEqual(jobs.map(({ key }) => key).sort());
    await send();
    await send();
    const all = await boss.findJobs('notify.push');
    // The same as with `debounce`, which finds the windows taken.
    expect(all).toHaveLength(2 * jobs.length);
    const [one] = jobs;
    if (one === undefined) throw new Error('No job.');
    const debounce = { seconds, key: one.key };
    expect(await createEnqueue(boss)('notify.push', one.payload, { debounce })).toBeNull();
    const late = all.filter(
      (job) => job.startAfter.getTime() - job.createdOn.getTime() > 1_000_000,
    );
    expect(late).toHaveLength(jobs.length);
  });

  it('is undone with its transaction, and does nothing for nobody', async () => {
    const boss = await createTestBoss();
    const each = createEnqueueEach(boss);
    await expect(
      getTestDb().transaction(async (tx) => {
        await each('notify.push', jobs, { tx, seconds });
        await each('notify.push', [], { tx, seconds });
        throw new RollBack('roll back');
      }),
    ).rejects.toBeInstanceOf(RollBack);
    expect(await jobsIn(boss, 'notify.push')).toBe(0);
  });
});
