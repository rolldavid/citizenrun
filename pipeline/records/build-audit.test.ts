// The audit command's cases on the memory bucket (the same cases run against the store in
// build-audit.int.test.ts).
import { describe } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { recordsAuditCases } from './build-audit-cases.ts';

// Each case writes and draws on a 200-label scope; a slow runner gets room beyond the default.
describe('records-audit on the memory bucket', { timeout: 20_000 }, () => {
  recordsAuditCases(() => Promise.resolve(createMemoryBucket()));
});
