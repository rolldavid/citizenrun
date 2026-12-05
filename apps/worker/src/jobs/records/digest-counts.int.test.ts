import {
  getTestDb,
  insertRecordHold,
  insertRecordReport,
  insertUser,
} from '@citizenrun/db/testing';
import { describe, expect, it } from 'vitest';
import { recordDigestCounts } from './digest-counts.ts';

// TEST-record-jobs: the record counts of the moderation digest.

const NOW = new Date('2027-03-05T09:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

describe('recordDigestCounts', () => {
  it('counts open, overdue and active', async () => {
    const db = getTestDb();
    const admin = await insertUser(db, { role: 'admin' });
    await insertRecordReport(db, { dueAt: new Date(NOW.getTime() + 24 * HOUR_MS) });
    // Due exactly now counts as overdue.
    await insertRecordReport(db, {
      targetKey: 'fec:2026:C99999801:C99999902:direct',
      dueAt: NOW,
    });
    await insertRecordReport(db, {
      targetKey: 'fec:2026:C99999801:C99999903:direct',
      status: 'upheld',
      dueAt: new Date(NOW.getTime() - 48 * HOUR_MS),
      decidedAt: new Date(NOW.getTime() - 72 * HOUR_MS),
      decidedBy: admin.id,
    });
    await insertRecordHold(db);
    await insertRecordHold(db, {
      targetKey: 'fec:2026:C99999801:C99999904:direct',
      status: 'released',
      releasedAt: new Date(NOW.getTime() - HOUR_MS),
      releaseReason: 'admin',
    });

    expect(await recordDigestCounts(db, NOW)).toEqual({
      recordReports: 2,
      recordReportsOverdue: 1,
      recordHolds: 1,
    });
    // An hour earlier the second report is not yet due.
    expect(await recordDigestCounts(db, new Date(NOW.getTime() - HOUR_MS))).toEqual({
      recordReports: 2,
      recordReportsOverdue: 0,
      recordHolds: 1,
    });
  });

  it('counts nothing on an empty database', async () => {
    expect(await recordDigestCounts(getTestDb(), NOW)).toEqual({
      recordReports: 0,
      recordReportsOverdue: 0,
      recordHolds: 0,
    });
  });
});
