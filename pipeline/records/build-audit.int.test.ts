// PIPE-records-audit Tests on the storage harness: every draw and the check on a test bucket.
import { beforeEach, describe } from 'vitest';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { recordsAuditCases } from './build-audit-cases.ts';

beforeEach(async () => {
  await resetStorage();
});

describe('records-audit on the store', () => {
  recordsAuditCases(async () => (await getTestBucket('data')).bucket);
});
