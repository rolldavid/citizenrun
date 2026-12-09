// The records build's cases on the memory bucket (the same cases run against the store in
// build.int.test.ts).
import { describe } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { recordsBuildCases } from './build-cases.ts';

// Each case runs the build several times; a slow runner gets room beyond the default.
describe('records-build on the memory bucket', { timeout: 20_000 }, () => {
  recordsBuildCases(() => Promise.resolve(createMemoryBucket()));
});
