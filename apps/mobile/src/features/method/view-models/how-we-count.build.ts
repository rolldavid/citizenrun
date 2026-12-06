import type { ErrorCode } from '@citizenrun/shared';
import type { FilerStatus, MoneyMethod } from '@citizenrun/shared/api';

import type { SectionState } from '@/features/record';
import { failureCode, readApiFailure } from '@/lib/view-models/query';

import { METHOD_ANCHORS } from './constants';

export type MethodAnchor = (typeof METHOD_ANCHORS)[number];

/** Where one of the screen's reads stands. */
export type MethodRead =
  | { kind: 'pending'; paused: boolean }
  | { kind: 'notFound' }
  | { kind: 'failed'; code: ErrorCode }
  | { kind: 'data' };

export type HowWeCountStatus =
  | { status: 'loading' }
  | { status: 'offline' }
  | { status: 'notFound' }
  | { status: 'error'; code: ErrorCode }
  | { status: 'ready' };

/** The fields of a query result a read is taken from. */
export type MethodQueryLike = {
  data: unknown;
  status: 'pending' | 'error' | 'success';
  fetchStatus: 'fetching' | 'paused' | 'idle';
  error: unknown;
};

/** A query as a read. A 404 wins over cached data: a switch turned off hides the part at its next answer. */
export function methodReadOf(query: MethodQueryLike): MethodRead {
  const failure =
    query.error === null || query.error === undefined ? null : readApiFailure(query.error);
  if (failure !== null && failure.kind === 'api' && failure.status === 404) {
    return { kind: 'notFound' };
  }
  if (query.data !== undefined) {
    return { kind: 'data' };
  }
  if (query.status === 'error' && failure !== null) {
    return { kind: 'failed', code: failureCode(failure) };
  }
  return { kind: 'pending', paused: query.fetchStatus === 'paused' };
}

/**
 * The screen's status from its reads (SCR-how-we-count): notFound when every read answered 404;
 * with no data, error when one failed otherwise, offline with no network, else loading; otherwise ready.
 */
export function howWeCountStatus(reads: readonly MethodRead[], online: boolean): HowWeCountStatus {
  if (reads.length > 0 && reads.every((read) => read.kind === 'notFound')) {
    return { status: 'notFound' };
  }
  if (reads.some((read) => read.kind === 'data')) {
    return { status: 'ready' };
  }
  const failed = reads.find((read) => read.kind === 'failed');
  if (failed !== undefined) {
    return { status: 'error', code: failed.code };
  }
  const paused = reads.some((read) => read.kind === 'pending' && read.paused);
  if (paused || !online) {
    return { status: 'offline' };
  }
  return { status: 'loading' };
}

/** One part of the ready screen: null for a 404, else its own loading, error or ready state. */
export function methodPart<T>(
  read: MethodRead,
  data: T | undefined,
  facts: { fetching: boolean; online: boolean; onRetry: () => void },
): SectionState<T> | null {
  switch (read.kind) {
    case 'notFound':
      return null;
    case 'pending':
      return { status: 'loading' };
    case 'failed':
      return { status: 'error', code: read.code, onRetry: facts.onRetry };
    case 'data':
      return data === undefined
        ? { status: 'loading' }
        : { status: 'ready', data, refreshing: facts.fetching, stale: !facts.online };
  }
}

/** The URL hash as one of the screen's anchors; anything else is null. */
export function methodAnchor(hash: string | null): MethodAnchor | null {
  return METHOD_ANCHORS.find((anchor) => anchor === hash) ?? null;
}

/** The period the status table counts: the greatest cycle with status rows, else of rule M's periods, else null. */
export function newestStatusCycle(money: MoneyMethod): number | null {
  const cycles =
    money.filersByStatus.length > 0
      ? money.filersByStatus.map((row) => row.cycle)
      : money.ruleM.cycles;
  return cycles.length === 0 ? null : Math.max(...cycles);
}

/** A status's count for one period and line; null when no row was sent, never zero. */
export function statusCount(
  money: MoneyMethod,
  cycle: number,
  line: 'line23' | 'spending',
  status: FilerStatus,
): number | null {
  const row = money.filersByStatus.find(
    (candidate) =>
      candidate.cycle === cycle && candidate.line === line && candidate.status === status,
  );
  return row === undefined ? null : row.count;
}
