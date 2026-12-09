// The records bundle writer's cases on the memory bucket (the same cases run against the store in
// bundle.int.test.ts).
import { describe } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { recordsBundleCases } from './bundle-cases.ts';

describe('records-bundle on the memory bucket', () => {
  recordsBundleCases(() => Promise.resolve(createMemoryBucket()));
});
