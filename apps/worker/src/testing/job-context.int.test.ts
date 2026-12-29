import { createPool } from '@citizenrun/db';
import { getTestDatabaseUrl, getTestObject, resetStorage } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobName, JobPayload } from '@citizenrun/shared';
import { keyedHash, loadKeyRing } from '@citizenrun/shared/crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { JobContext } from '../context.ts';
import type { JobDefinition } from '../jobs/types.ts';
import { putObject } from '../lib/bucket-ops.ts';
import { createWorkerDb, dbForPushes } from '../lib/db.ts';
import { QUEUE_OPTIONS } from '../queue-options.ts';
import { UnexpectedOutboundCall, createFakeOutbound } from './fakes/outbound.ts';
import { runJob } from './job.ts';

const FIXTURE_USER_ID = '0195d2c4-0000-7000-8000-00000000f001';
const FIXTURE_JOB_ID = '0195d2c4-0000-7000-8000-00000000f002';
const TEST_APP_SECRET = '0123456789abcdef'.repeat(4);

// A definition that is never registered: it only keeps the context it was given.
function probe(): { definition: JobDefinition<'cost.check'>; seen: JobContext[] } {
  const seen: JobContext[] = [];
  return {
    seen,
    definition: {
      name: 'cost.check',
      queue: QUEUE_OPTIONS['cost.check'].queue,
      work: { localConcurrency: 1, pollingIntervalSeconds: 10 },
      handle: (_payload, ctx) => {
        seen.push(ctx);
        return Promise.resolve();
      },
    },
  };
}

function only(seen: readonly JobContext[]): JobContext {
  expect(seen).toHaveLength(1);
  const [ctx] = seen;
  if (ctx === undefined) {
    throw new Error('The probe saw no context.');
  }
  return ctx;
}

beforeEach(async () => {
  await resetStorage();
});

describe('the job context', () => {
  it('compiles no statement of a job of notices, and leaves every other job its setting', async () => {
    // One connection, so each job gets the one the job before it had.
    const pool = createPool(getTestDatabaseUrl(), { max: 1 });
    const db = createWorkerDb(pool);
    const jitOf = async (on: Pick<JobContext['db'], 'execute'>) =>
      (await on.execute<{ jit: string }>(sql`show jit`, 'objects'))[0]?.jit;
    const settings = async <N extends JobName>(name: N, payload: JobPayload<N>) => {
      const seen: (string | undefined)[] = [];
      const definition: JobDefinition<N> = {
        name,
        ...QUEUE_OPTIONS[name],
        handle: async (_payload, ctx) => {
          seen.push(await jitOf(ctx.db), await ctx.db.transaction((tx) => jitOf(tx)));
          if (name === 'notify.push') {
            seen.push(await jitOf(dbForPushes(ctx.db)));
          }
          // What fails gives its connection back as well.
          await expect(ctx.db.execute(sql`select 1 / 0`)).rejects.toThrow();
        },
      };
      expect((await runJob(definition, payload, { db })).outcome).toBe('completed');
      return seen;
    };
    const about = newId();
    try {
      expect(
        await settings('notify.push', {
          kind: 'notification',
          notificationId: about,
          sessionIds: null,
        }),
      ).toEqual(['off', 'off', 'off']);
      expect(await settings('score.offices', { scope: 'all', reason: 'nightly' })).toEqual([
        'on',
        'on',
      ]);
      expect(await settings('activity.read', {})).toEqual(['off', 'off']);
      expect(await settings('bundle.load', { bundleId: about, mode: 'new' })).toEqual(['on', 'on']);
    } finally {
      await pool.end();
    }
  });

  it('gives a job the media bucket, the key ring and a closed outbound', async () => {
    const { definition, seen } = probe();
    const result = await runJob(definition, {});
    expect(result.outcome).toBe('completed');
    const ctx = only(seen);

    const bytes = new Uint8Array([0xf1, 0x02, 0x03, 0x04]);
    await putObject(ctx.storage.media, 't/probe', bytes, {
      contentType: 'application/octet-stream',
    });
    expect(await getTestObject('media', 't/probe')).toEqual(bytes);
    expect(await getTestObject('backups', 't/probe')).toBeNull();

    expect(keyedHash(ctx.keys, { kind: 'user', userId: FIXTURE_USER_ID })).toBe(
      keyedHash(loadKeyRing(TEST_APP_SECRET, null), { kind: 'user', userId: FIXTURE_USER_ID }),
    );

    await expect(
      ctx.outbound('appleid.apple.com', '/auth/revoke', { method: 'POST' }),
    ).rejects.toBeInstanceOf(UnexpectedOutboundCall);

    expect(ctx.env.APPLE_TEAM_ID).toBeNull();
    expect(ctx.env.APPLE_KEY_ID).toBeNull();
    expect(ctx.env.APPLE_PRIVATE_KEY).toBeNull();
    expect(ctx.env.MEDIA_BUCKET).toBe(ctx.storage.media.bucket);
    expect(ctx.job.isFinalAttempt).toBe(false);
  });

  it('overrides replace each default', async () => {
    const fake = createFakeOutbound();
    fake.on('appleid.apple.com', 'POST', '/auth/revoke', () => ({ status: 200 }));
    const createdOn = new Date('2027-03-05T12:00:00.000Z');
    const { definition, seen } = probe();
    await runJob(
      definition,
      {},
      {
        env: { EMAIL_DAILY_QUOTA: 0 },
        job: { id: FIXTURE_JOB_ID, retryCount: 2, createdOn },
        outbound: fake.fetch,
      },
    );
    const ctx = only(seen);
    expect(ctx.env.EMAIL_DAILY_QUOTA).toBe(0);
    expect(ctx.job.id).toBe(FIXTURE_JOB_ID);
    expect(ctx.job.createdOn).toEqual(createdOn);
    expect(ctx.job.retryCount).toBe(2);
    expect(ctx.job.isFinalAttempt).toBe(true);
    const response = await ctx.outbound('appleid.apple.com', '/auth/revoke', { method: 'POST' });
    expect(response.status).toBe(200);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({
      host: 'appleid.apple.com',
      method: 'POST',
      path: '/auth/revoke',
    });

    const first = probe();
    await runJob(first.definition, {}, { job: { retryCount: 0 } });
    expect(only(first.seen).job.isFinalAttempt).toBe(false);
  });

  it('a raw variable is read as the worker reads it and a parsed value replaces its own', async () => {
    const { definition, seen } = probe();
    const otherKeys = loadKeyRing('fedcba9876543210'.repeat(4), null);
    await runJob(
      definition,
      {},
      { env: { APP_ENV: 'local', ADMIN_EMAILS: 'second@example.test' }, keys: otherKeys },
    );
    const ctx = only(seen);
    expect(ctx.env.APP_ENV).toBe('local');
    expect(ctx.env.envLabel).toBe('local');
    expect(ctx.env.ADMIN_EMAILS).toEqual(['second@example.test']);
    expect(ctx.keys).toBe(otherKeys);
  });
});
