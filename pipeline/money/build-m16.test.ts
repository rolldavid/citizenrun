import { vi } from 'vitest';
import type * as PublishModule from '../bundle/publish.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { defineBuildM16Suite } from './build-m16-cases.ts';

vi.mock('../bundle/publish.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PublishModule>();
  return {
    ...actual,
    checkoutGitSha: () => actual.checkoutGitSha() ?? 'a'.repeat(40),
  };
});

let buckets = new Map<'data' | 'target', DataBucket>();
let seq = 0;

defineBuildM16Suite('money-build federal additions (memory bucket)', {
  getBucket: (name) => {
    let bucket = buckets.get(name);
    if (bucket === undefined) {
      bucket = createMemoryBucket({ name });
      buckets.set(name, bucket);
    }
    return Promise.resolve(bucket);
  },
  reset: () => {
    buckets = new Map();
    return Promise.resolve();
  },
  runId: () => {
    seq += 1;
    return `mem-m16-${String(seq)}`;
  },
});
