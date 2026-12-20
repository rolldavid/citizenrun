import { expect, it } from 'vitest';
import { retryDirectoryBatch } from './directory-access.ts';
it('only transient, nonempty batches are eligible for an earlier retry', () => {
  expect(retryDirectoryBatch({})).toBe(false);
  expect(retryDirectoryBatch({ a: 'deferred', b: 'failed', c: 'fetch_error' })).toBe(true);
  for (const status of [
    'ok',
    'ok_partly_refused',
    'refused',
    'terms_refused',
    'format',
    'not_found',
    'unexpected',
  ]) {
    expect(retryDirectoryBatch({ a: 'failed', b: status }), status).toBe(false);
  }
});
