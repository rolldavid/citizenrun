import { checkOpenPlacements } from './filing-recheck.ts';
import { expect, it, vi } from 'vitest';
import type { MatchResult } from '@citizenrun/db';
import type { JobContext } from '../../context.ts';
import { recordMatchReceipt } from './match-receipt.ts';

const match = { known: 1, matched: 0, created: 0, queued: 0, gone: 0, results_closed: 0 };
const result: MatchResult = { status: 'matched', holds: [], failedGates: [], match };

it('does not retry a committed match or log private errors if the count query fails', async () => {
  const execute = vi.fn().mockRejectedValue(new Error('private database details'));
  const warn = vi.fn();
  const ctx = { db: { execute }, log: { warn } } as unknown as JobContext;
  await recordMatchReceipt(ctx, '20261217T012345Z-filings', result);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls).toEqual([['filings.match_receipt_unavailable', { status: 'matched' }]]);
});

it('rejects an invalid publication key before accessing the database', async () => {
  const execute = vi.fn();
  const warn = vi.fn();
  const ctx = { db: { execute }, log: { warn } } as unknown as JobContext;
  await recordMatchReceipt(ctx, '../20261217T012345Z-full', { ...result, status: 'held' });
  expect(execute).not.toHaveBeenCalled();
  expect(warn.mock.calls).toEqual([['filings.match_receipt_unavailable', { status: 'held' }]]);
});

it('treats a pre-pass timeout as unmeasured and keeps the database error private', async () => {
  const transaction = vi.fn().mockRejectedValue(new Error('private database details'));
  const warn = vi.fn();
  const ctx = { db: { transaction }, log: { warn } } as unknown as JobContext;
  expect(await checkOpenPlacements(ctx, 'fixture')).toBeUndefined();
  expect(warn.mock.calls).toEqual([['filings.recheck_unavailable', {}]]);
});
