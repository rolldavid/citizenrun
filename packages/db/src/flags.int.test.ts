import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from './client.ts';
import { feedOpen } from './feed-gate.ts';
import {
  AppFlagMissingError,
  CLIENT_FLAG_KEYS,
  FLAG_CACHE_MS,
  KILL_SWITCH_KEYS,
  createFlagReader,
} from './flags.ts';
import { getTestDb, setFeedOpen, withFeedOpen } from './testing/index.ts';

// A Db whose `execute` calls are counted; every other member is the test database's own.
function countingDb(db: Db): { db: Db; executes(): number } {
  let count = 0;
  const counted = new Proxy(db, {
    get(target, property, receiver): unknown {
      const value: unknown = Reflect.get(target, property, receiver);
      if (property === 'execute' && typeof value === 'function') {
        return (...args: unknown[]): unknown => {
          count += 1;
          return Reflect.apply(value, target, args);
        };
      }
      return value;
    },
  });
  return { db: counted, executes: () => count };
}

describe('createFlagReader', () => {
  // With the feed open the rows of posting and sharing speak for themselves.
  withFeedOpen();

  it("reads a state's row", async () => {
    const flags = createFlagReader(getTestDb(), new FakeClock());
    expect(await flags.stateRule('TX')).toEqual({
      state: 'TX',
      signup: 'allow',
      ageMethod: 'store_signal_or_none',
      candidateTools: true,
    });
    expect(await flags.stateRule('XX')).toBeNull();
  });

  it('reads the earlier name of the default age method as the default', async () => {
    const db = getTestDb();
    await db.execute(
      sql`update state_rules set age_method = 'store_signal_or_dob' where state = 'TX'`,
    );
    const flags = createFlagReader(db, new FakeClock());
    expect((await flags.stateRule('TX'))?.ageMethod).toBe('store_signal_or_none');
    expect(await flags.stateRulesAtLaunchDefault()).toBe(true);
  });

  it('reads ahead: the answers come from memory and stay as they were read', async () => {
    const db = getTestDb();
    const counting = countingDb(db);
    const clock = new FakeClock();
    const flags = createFlagReader(counting.db, clock);
    const ahead = await flags.readAhead();
    expect(counting.executes()).toBe(2);
    await db.execute(sql`update state_rules set candidate_tools = false where state = 'TX'`);
    clock.advance(60_000);
    expect((await ahead.stateRule('TX'))?.candidateTools).toBe(true);
    expect(await ahead.stateRule('XX')).toBeNull();
    expect(await ahead.isOn('dms_open')).toBe(true);
    expect(counting.executes()).toBe(2);
    // A new read ahead sees the change.
    expect((await (await flags.readAhead()).stateRule('TX'))?.candidateTools).toBe(false);
  });

  it('a switch with no row is an error only when it is asked for', async () => {
    const db = getTestDb();
    await db.execute(sql`delete from app_flags where key = 'dms_open'`);
    const ahead = await createFlagReader(db, new FakeClock()).readAhead();
    expect(await ahead.isOn('posting_open')).toBe(true);
    await expect(ahead.isOn('dms_open')).rejects.toBeInstanceOf(AppFlagMissingError);
  });

  it('all rows at the launch default', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const flags = createFlagReader(db, clock);
    expect(await flags.stateRulesAtLaunchDefault()).toBe(true);

    await db.execute(sql`update state_rules set signup = 'withhold' where state = 'MS'`);
    clock.advance(FLAG_CACHE_MS);
    expect(await flags.stateRulesAtLaunchDefault()).toBe(false);

    await db.execute(sql`update state_rules set signup = 'allow' where state = 'MS'`);
    await db.execute(
      sql`update state_rules set age_method = 'store_signal_required' where state = 'TN'`,
    );
    clock.advance(FLAG_CACHE_MS);
    expect(await flags.stateRulesAtLaunchDefault()).toBe(false);

    await db.execute(
      sql`update state_rules set age_method = 'store_signal_or_none' where state = 'TN'`,
    );
    await db.execute(sql`update state_rules set candidate_tools = false where state = 'CA'`);
    clock.advance(FLAG_CACHE_MS);
    expect(await flags.stateRulesAtLaunchDefault()).toBe(true);
    expect((await flags.stateRule('CA'))?.candidateTools).toBe(false);
  });

  it('cache', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const flags = createFlagReader(db, clock);
    expect((await flags.stateRule('TX'))?.signup).toBe('allow');

    await db.execute(sql`update state_rules set signup = 'withhold' where state = 'TX'`);
    clock.advance(29_999);
    expect((await flags.stateRule('TX'))?.signup).toBe('allow');
    clock.advance(1);
    expect((await flags.stateRule('TX'))?.signup).toBe('withhold');
  });

  it('one load for concurrent readers', async () => {
    const counting = countingDb(getTestDb());
    const flags = createFlagReader(counting.db, new FakeClock());
    const answers = await Promise.all(Array.from({ length: 10 }, () => flags.stateRule('TX')));
    expect(counting.executes()).toBe(1);
    expect(answers.every((rule) => rule?.signup === 'allow')).toBe(true);
    // A read inside the window is answered from the cache.
    await flags.stateRulesAtLaunchDefault();
    expect(counting.executes()).toBe(1);
  });

  it('a failed load rejects its readers and the next call retries', async () => {
    const real = getTestDb();
    let failNext = true;
    const flaky = new Proxy(real, {
      get(target, property, receiver): unknown {
        const value: unknown = Reflect.get(target, property, receiver);
        if (property === 'execute' && typeof value === 'function') {
          return (...args: unknown[]): unknown => {
            if (failNext) {
              failNext = false;
              return Promise.reject(new Error('fixture load failure'));
            }
            return Reflect.apply(value, target, args);
          };
        }
        return value;
      },
    });
    const clock = new FakeClock();
    const flags = createFlagReader(flaky, clock);
    const first = await Promise.allSettled([flags.stateRule('TX'), flags.stateRule('NY')]);
    expect(first.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    expect((await flags.stateRule('TX'))?.state).toBe('TX');

    // A failure after a good load keeps the old rules for the next successful read.
    await real.execute(sql`update state_rules set signup = 'withhold' where state = 'TX'`);
    clock.advance(FLAG_CACHE_MS);
    failNext = true;
    await expect(flags.stateRule('TX')).rejects.toThrow('fixture load failure');
    expect((await flags.stateRule('TX'))?.signup).toBe('withhold');
  });

  it('every switch reads its launch value', async () => {
    const flags = createFlagReader(getTestDb(), new FakeClock());
    const offAtLaunch: readonly string[] = [
      'funding_on',
      'records_on',
      'topic_lines_on',
      'disclosures_on',
      'lobbying_on',
      'shares_open',
      'room_joins_open',
      'room_sends_open',
      'room_files_open',
      'activity_reader_on',
      'protected_chats',
      'protected_files',
      'protected_groups',
      'protected_linking',
      'protected_recovery',
      'protected_key_log',
    ];
    for (const key of KILL_SWITCH_KEYS) {
      expect(await flags.isOn(key)).toBe(!offAtLaunch.includes(key));
    }
    expect(KILL_SWITCH_KEYS.filter((key) => !offAtLaunch.includes(key))).toHaveLength(8);
    expect(await flags.outsideMediaSeen()).toBe(false);
  });

  it('client flags carry their messages', async () => {
    const db = getTestDb();
    await db.execute(
      sql`update app_flags set enabled = false, message = 'Fixture pause' where key = 'posting_open'`,
    );
    const flags = createFlagReader(db, new FakeClock());
    const client = await flags.clientFlags();
    expect(client.posting_open).toEqual({ enabled: false, message: 'Fixture pause' });
    expect(Object.keys(client).sort()).toEqual([...CLIENT_FLAG_KEYS].sort());
    expect(client.signups_open).toEqual({ enabled: true, message: null });
  });

  it('a changed flag waits for the cache', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const flags = createFlagReader(db, clock);
    expect(await flags.isOn('posting_open')).toBe(true);
    await db.execute(sql`update app_flags set enabled = false where key = 'posting_open'`);
    clock.advance(29_999);
    expect(await flags.isOn('posting_open')).toBe(true);
    clock.advance(1);
    expect(await flags.isOn('posting_open')).toBe(false);
  });

  it('invalidate reloads at once', async () => {
    const db = getTestDb();
    const flags = createFlagReader(db, new FakeClock());
    expect(await flags.isOn('funding_on')).toBe(false);
    expect((await flags.stateRule('TX'))?.signup).toBe('allow');
    await db.execute(sql`update app_flags set enabled = true where key = 'funding_on'`);
    await db.execute(sql`update state_rules set signup = 'withhold' where state = 'TX'`);
    expect(await flags.isOn('funding_on')).toBe(false);
    flags.invalidate();
    expect(await flags.isOn('funding_on')).toBe(true);
    expect((await flags.stateRule('TX'))?.signup).toBe('withhold');
  });

  it('one load of the switches for concurrent readers', async () => {
    const counting = countingDb(getTestDb());
    const flags = createFlagReader(counting.db, new FakeClock());
    const answers = await Promise.all(Array.from({ length: 10 }, () => flags.isOn('dms_open')));
    expect(counting.executes()).toBe(1);
    expect(answers.every(Boolean)).toBe(true);
    await flags.clientFlags();
    expect(counting.executes()).toBe(1);
  });

  it('a missing row is an error, never a default', async () => {
    const db = getTestDb();
    await db.execute(sql`delete from app_flags where key = 'uploads_open'`);
    const flags = createFlagReader(db, new FakeClock());
    const error: unknown = await flags.appFlag('uploads_open').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppFlagMissingError);
    expect((error as AppFlagMissingError).key).toBe('uploads_open');
    expect((error as AppFlagMissingError).message).toBe('app flag row missing');
  });

  it('a failed load of the switches keeps the old values', async () => {
    const real = getTestDb();
    let failNext = false;
    const flaky = new Proxy(real, {
      get(target, property, receiver): unknown {
        const value: unknown = Reflect.get(target, property, receiver);
        if (property === 'execute' && typeof value === 'function') {
          return (...args: unknown[]): unknown => {
            if (failNext) {
              failNext = false;
              return Promise.reject(new Error('fixture load failure'));
            }
            return Reflect.apply(value, target, args);
          };
        }
        return value;
      },
    });
    const clock = new FakeClock();
    const flags = createFlagReader(flaky, clock);
    expect(await flags.isOn('funding_on')).toBe(false);
    await real.execute(sql`update app_flags set enabled = true where key = 'funding_on'`);
    clock.advance(FLAG_CACHE_MS);
    failNext = true;
    await expect(flags.isOn('funding_on')).rejects.toThrow('fixture load failure');
    expect(await flags.isOn('funding_on')).toBe(true);
  });
});

describe('without the feed', () => {
  afterEach(() => {
    setFeedOpen(null);
  });

  it('is what the app ships with', () => {
    expect(feedOpen()).toBe(false);
  });

  it('says that posting and sharing are closed, whatever their rows hold', async () => {
    const db = getTestDb();
    await db.execute(
      sql`update app_flags set enabled = true where key in ('posting_open', 'shares_open')`,
    );
    const flags = createFlagReader(db, new FakeClock());
    const ahead = await flags.readAhead();
    const client = await flags.clientFlags();
    for (const key of ['posting_open', 'shares_open'] as const) {
      expect(await flags.isOn(key), key).toBe(false);
      expect(await ahead.isOn(key), key).toBe(false);
      expect(client[key], key).toEqual({ enabled: false, message: null });
    }
    // Every other switch says what its row says.
    expect(await flags.isOn('uploads_open')).toBe(true);
    expect(await flags.isOn('dms_open')).toBe(true);
    setFeedOpen(true);
    const after = createFlagReader(db, new FakeClock());
    expect(await after.isOn('posting_open')).toBe(true);
    expect(await after.isOn('shares_open')).toBe(true);
  });

  it("keeps the message of the switch's own row", async () => {
    const db = getTestDb();
    await db.execute(
      sql`update app_flags set message = 'Fixture message' where key = 'posting_open'`,
    );
    const client = await createFlagReader(db, new FakeClock()).clientFlags();
    expect(client.posting_open).toEqual({ enabled: false, message: 'Fixture message' });
  });
});
