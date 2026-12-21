import { expect, it, vi } from 'vitest';
import type { JobContext } from '../../context.ts';
import { checkOpenPlacements } from './filing-recheck.ts';

it('treats a pre-pass timeout as unmeasured and keeps the database error private', async () => {
  const transaction = vi.fn().mockRejectedValue(new Error('private database details'));
  const warn = vi.fn();
  const ctx = { db: { transaction }, log: { warn } } as unknown as JobContext;
  expect(await checkOpenPlacements(ctx, 'fixture')).toBeUndefined();
  expect(warn.mock.calls).toEqual([['filings.recheck_unavailable', {}]]);
});

it('distinguishes an empty check from invalid or private result rows', async () => {
  const execute = vi.fn();
  const warn = vi.fn();
  const transaction = async (query: (tx: { execute: typeof execute }) => Promise<unknown>) =>
    query({ execute });
  const ctx = { db: { transaction }, log: { warn } } as unknown as JobContext;
  const check = async (rows: unknown[]) => {
    execute.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(rows);
    return checkOpenPlacements(ctx, 'fixture');
  };
  const row = { state: 'ZZ', checked: 9, offices: 4, contests: 2 };
  expect(await check([])).toEqual([]);
  expect(await check([row])).toEqual([row]);
  expect(warn).not.toHaveBeenCalled();
  expect(await check([{ ...row, contests: 7 }])).toBeUndefined();
  expect(await check([{ ...row, name: 'Private fixture' }])).toBeUndefined();
  expect(warn.mock.calls).toEqual(Array(2).fill(['filings.recheck_unavailable', {}]));
});
