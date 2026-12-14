// The s13-records stage output's cases on the memory bucket (the same cases run against the store
// in bundle-rows.int.test.ts).
import { describe } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { scopeOutputCases } from './bundle-cases.ts';

describe('the s13-records stage output on the memory bucket', () => {
  scopeOutputCases(() => Promise.resolve(createMemoryBucket()));
});
