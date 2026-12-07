import {
  BlockerSchema,
  OpsSnapshotSchema,
  RunRecordSchema,
  ScheduleEntrySchema,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  fixtureBlocker,
  fixtureRunRecord,
  fixtureSchedule,
  fixtureSnapshot,
  jsonBytes,
} from './data-ops.fixtures.ts';

describe('the data operations fixtures', () => {
  it('each fixture is a valid shape', () => {
    const at = new Date('2027-01-11T10:43:00.000Z');
    for (const key of ['owner_file:zz-item', 'policy:fixture.example.test']) {
      expect(BlockerSchema.safeParse(fixtureBlocker(key)).success, key).toBe(true);
    }
    expect(fixtureBlocker('owner_file:zz-item')).toMatchObject({
      kind: 'owner_file',
      item_id: 'zz-item',
      action: 'owner_save',
    });
    expect(ScheduleEntrySchema.safeParse(fixtureSchedule()).success).toBe(true);
    expect(RunRecordSchema.safeParse(fixtureRunRecord(at)).success).toBe(true);
    expect(
      OpsSnapshotSchema.safeParse(
        fixtureSnapshot(at, { blockers: [fixtureBlocker('technical:fixture.example.test')] }),
      ).success,
    ).toBe(true);
    expect(() => fixtureBlocker('unknown:zz')).toThrow();
  });

  it('a value becomes its JSON bytes', () => {
    expect(new TextDecoder().decode(jsonBytes({ a: 1 }))).toBe('{"a":1}');
  });
});
