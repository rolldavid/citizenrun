import { newId } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  getTestDb,
  insertPerson,
  insertRecordHold,
  insertRecordOverride,
} from '../testing/index.ts';
import { activeHoldOn, activeHoldsFor, activeOverridesFor } from './records.ts';

const ROW_A = 'fec:2026:C99999801:C99999901:direct';
const ROW_B = 'fec:2026:C99999802:C99999901:direct';
const RELEASED_AT = new Date('2026-10-01T12:00:00.000Z');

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

describe('holds and overrides in force', () => {
  it('only active holds are returned', async () => {
    const db = getTestDb();
    const active = await insertRecordHold(db, { targetKey: ROW_A });
    await insertRecordHold(db, { targetKey: ROW_B });
    const holds = await activeHoldsFor(db, [
      { targetType: 'money_row', targetKey: ROW_A },
      { targetType: 'finance_link', targetKey: ROW_B },
    ]);
    expect(holds.map((hold) => hold.id)).toEqual([active.id]);
    expect(holds[0]).toMatchObject({
      targetType: 'money_row',
      targetKey: ROW_A,
      targetId: active.targetId,
      personId: null,
      placedBy: 'admin',
      placedByUser: null,
      reportId: null,
    });
    expect(holds[0]?.createdAt).toBeInstanceOf(Date);
    expect((await activeHoldOn(db, { targetType: 'money_row', targetKey: ROW_A }))?.id).toBe(
      active.id,
    );
    expect(await activeHoldOn(db, { targetType: 'money_row', targetKey: 'fec:none' })).toBeNull();
  });

  it('released holds and retired overrides are not', async () => {
    const db = getTestDb();
    await insertRecordHold(db, {
      targetKey: ROW_A,
      status: 'released',
      releasedAt: RELEASED_AT,
      releaseReason: 'rejected',
    });
    await insertRecordOverride(db, {
      targetKey: ROW_A,
      status: 'retired',
      retiredAt: RELEASED_AT,
      retireReason: 'withdrawn',
    });
    const kept = await insertRecordOverride(db, { targetKey: ROW_B });
    const targets = [
      { targetType: 'money_row', targetKey: ROW_A },
      { targetType: 'money_row', targetKey: ROW_B },
    ];
    expect(await activeHoldsFor(db, targets)).toEqual([]);
    expect((await activeOverridesFor(db, targets)).map((row) => row.id)).toEqual([kept.id]);
  });

  it('an empty list runs no statement', async () => {
    const counting = countingDb(getTestDb());
    expect(await activeHoldsFor(counting.db, [])).toEqual([]);
    expect(await activeOverridesFor(counting.db, [])).toEqual([]);
    expect(counting.executes()).toBe(0);
    await activeHoldsFor(counting.db, [{ targetType: 'money_row', targetKey: ROW_A }]);
    expect(counting.executes()).toBe(1);
  });

  it('the stored override comes back in the wire form', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const set = await insertRecordOverride(db, {
      targetKey: ROW_A,
      action: 'set',
      value: { target_type: 'money_row', action: 'set', amount_net_cents: 2500000, count: 41 },
      sourceUrl: 'https://docquery.fec.gov/cgi-bin/forms/C99999901/90000001/',
      createdBy: null,
    });
    const none = await insertRecordOverride(db, {
      targetType: 'funding_none',
      targetKey: `${person.sourceKey}|federal|2026|ie_none`,
      targetId: null,
      personId: person.id,
      action: 'under_review',
      value: { target_type: 'funding_none', action: 'under_review' },
    });
    const rows = await activeOverridesFor(db, [
      { targetType: 'money_row', targetKey: ROW_A },
      { targetType: 'funding_none', targetKey: none.targetKey },
      { targetType: 'entity_link', targetKey: newId() },
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(set.id)).toMatchObject({
      targetType: 'money_row',
      value: { targetType: 'money_row', action: 'set', amountNetCents: 2500000, count: 41 },
      sourceUrl: 'https://docquery.fec.gov/cgi-bin/forms/C99999901/90000001/',
      exportedAt: null,
      createdBy: null,
    });
    expect(byId.get(none.id)).toMatchObject({
      targetType: 'funding_none',
      targetId: null,
      personId: person.id,
      value: { targetType: 'funding_none', action: 'under_review' },
    });
    expect(byId.get(none.id)?.createdAt).toBeInstanceOf(Date);
    expect(rows).toHaveLength(2);
  });
});
