// The s13-records stage output on the storage harness: writeScopeOutput then readScopeOutput
// round-trips, a changed file reads as no output, and `_meta.json` is written last.
import { beforeEach, describe } from 'vitest';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { scopeOutputCases } from './bundle-cases.ts';

beforeEach(async () => {
  await resetStorage();
});

describe('the s13-records stage output on the store', () => {
  scopeOutputCases(async (name) => (await getTestBucket(name === 'a' ? 'data' : 'target')).bucket);
});
