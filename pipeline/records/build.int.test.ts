// PIPE-records Tests on the storage harness: `records-build` on a test bucket, with a fetcher that
// fails the test on any call.
import { beforeEach, describe } from 'vitest';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { recordsBuildCases } from './build-cases.ts';

beforeEach(async () => {
  await resetStorage();
});

describe('records-build on the store', () => {
  recordsBuildCases(async () => (await getTestBucket('data')).bucket);
});
