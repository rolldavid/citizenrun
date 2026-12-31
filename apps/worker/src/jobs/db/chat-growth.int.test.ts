import { captureLogs, getTestDb } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import { CHAT_BYTES_COUNTER, CHAT_GROWTH_ALERT_BYTES, pgChatSize } from './chat-growth.ts';
import { createDbSizeCheckJob } from './size-check.ts';

// The growth of the tables of protected chats, as the hourly size check looks at it.

const THROTTLE_MS = 21_600_000;
const SMALL_DATABASE = { databases: () => Promise.resolve(1), wal: () => Promise.resolve(0) };

const alerts = async () =>
  (await peekQueue('ops.alert')).map(({ data, singletonKey }) => ({ data, key: singletonKey }));

/** One hourly check that finds the tables so large. */
const checked = async (bytes: number) => {
  const job = createDbSizeCheckJob(SMALL_DATABASE, () => Promise.resolve(bytes));
  expect((await runJob(job, {})).outcome).toBe('completed');
};

describe('the tables of protected chats', () => {
  it('raise nothing in the first hour, however large they are', async () => {
    await checked(4_000_000_000);
    expect(await alerts()).toEqual([]);
    const kept = await getTestDb().execute<{ bytes: string }>(
      sql`select count::text as bytes from usage_counters where name = ${CHAT_BYTES_COUNTER}`,
      'objects',
    );
    expect(kept).toMatchObject([{ bytes: '4000000000' }]);
    const line = captureLogs().lines.find((one) => one.parsed.event === 'db.chat_size.checked');
    expect(line?.parsed).toMatchObject({ bytes: 4_000_000_000, gained: 0 });
  });

  it('raise nothing while they gain less than 500 MB in an hour', async () => {
    await checked(1_000_000_000);
    await checked(1_000_000_000 + CHAT_GROWTH_ALERT_BYTES - 1);
    expect(await alerts()).toEqual([]);
  });

  it('raise one alert at 500 MB, and no second one within six hours', async () => {
    const started = Date.now();
    await checked(1_000_000_000);
    await checked(1_000_000_000 + CHAT_GROWTH_ALERT_BYTES);
    const first = {
      data: { kind: 'protected_chats_growing', values: { gained: 500, total: 1500 } },
      key: 'protected_chats_growing',
    };
    expect(await alerts()).toEqual([first]);
    await checked(1_000_000_000 + 3 * CHAT_GROWTH_ALERT_BYTES);
    // The queue counts six hours from fixed times; a run across one of them may send once more.
    const isOne = Math.floor(started / THROTTLE_MS) === Math.floor(Date.now() / THROTTLE_MS);
    expect((await alerts()).length).toBe(isOne ? 1 : 2);
  });

  it('may become smaller, and are compared with the smaller size from then on', async () => {
    await checked(4_000_000_000);
    await checked(1_000_000_000);
    expect(await alerts()).toEqual([]);
    await checked(1_000_000_000 + CHAT_GROWTH_ALERT_BYTES);
    expect(await alerts()).toMatchObject([{ data: { values: { gained: 500, total: 1500 } } }]);
  });

  it('are measured as they stand in the database', async () => {
    const db = getTestDb();
    const before = await pgChatSize(db);
    expect(before).toBeGreaterThan(0);
    await db.execute(
      sql`insert into chat_tree_pieces (hash, body, bytes)
          select decode(lpad(to_hex(n), 96, '0'), 'hex'), decode(repeat(md5(n::text), 900), 'hex'), 14400
          from generate_series(1, 60) n`,
    );
    expect(await pgChatSize(db)).toBeGreaterThan(before);
  });
});
