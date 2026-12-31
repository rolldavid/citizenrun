// Per-run host failure classification and fast-fail guard for filing adapters.
// Strictly separates permanent/policy access stops (disallowed, robots/terms, challenge, HTTP 403)
// from temporary availability failures (HTTP 503/429, timeout, network) so refused hosts are never
// retried into loops and unavailable hosts back off cleanly across sibling adapters in one run.
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { FilingFetchError } from './types.ts';
import type { FetchFailureReason, NoneReason } from './types.ts';

/** Coarse operational category for a filing fetch failure. */
export type FilingFailureClass = 'access_stop' | 'temporary_backoff' | 'source_moved';

/** Per-host state remembered on one RunContext to prevent redundant requests after a stop or 503. */
export type HostGuardState = {
  readonly host: string;
  readonly failureClass: FilingFailureClass;
  readonly reason: FetchFailureReason;
  readonly status: number | null;
  readonly detail: string;
  readonly recordedAt: string;
};

const runHostGuards = new WeakMap<RunContext, Map<string, HostGuardState>>();

function guardMap(run: RunContext): Map<string, HostGuardState> {
  let map = runHostGuards.get(run);
  if (map === undefined) {
    map = new Map();
    runHostGuards.set(run, map);
  }
  return map;
}

/** Lower-case hostname of a URL, or null when invalid. */
export function hostOfUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** True when a NoneReason represents an access/challenge stop that must not be auto-retried. */
export function isAccessStopReason(reason: NoneReason | null): boolean {
  return reason === 'disallowed' || reason === 'challenge';
}

/**
 * Classifies a non-ok FetchResult into either an access stop (disallowed, challenge, HTTP 403),
 * a moved resource (HTTP 404), or a temporary availability/network backoff (503, 429, timeout,
 * network, other HTTP error).
 */
export function classifyFetchFailure(
  result: Exclude<FetchResult, { kind: 'ok' | 'not_modified' }>,
): {
  readonly failureClass: FilingFailureClass;
  readonly reason: FetchFailureReason;
  readonly status: number | null;
  readonly detail: string;
} {
  if (result.kind === 'disallowed') {
    if (result.reason === 'retry_later') {
      return {
        failureClass: 'temporary_backoff',
        reason: 'fetch_failed',
        status: null,
        detail: 'temporary_backoff:retry_later',
      };
    }
    return {
      failureClass: 'access_stop',
      reason: 'disallowed',
      status: null,
      detail: `disallowed:${result.reason}`,
    };
  }
  if (result.kind === 'challenge') {
    return {
      failureClass: 'access_stop',
      reason: 'challenge',
      status: result.status,
      detail: `challenge:${String(result.status)}`,
    };
  }
  if (result.status === 403) {
    return {
      failureClass: 'access_stop',
      reason: 'disallowed',
      status: 403,
      detail: 'http_403_access_refused',
    };
  }
  if (result.status === 404) {
    return {
      failureClass: 'source_moved',
      reason: 'fetch_failed',
      status: 404,
      detail: 'http_404_not_found',
    };
  }
  const statusTag = result.status === null ? result.reason : `http_${String(result.status)}`;
  return {
    failureClass: 'temporary_backoff',
    reason: 'fetch_failed',
    status: result.status,
    detail: `temporary_backoff:${statusTag}`,
  };
}

/** Current recorded host guard state for `url` in `run`, or null when unrestricted. */
export function hostGuardState(run: RunContext, url: string): HostGuardState | null {
  const host = hostOfUrl(url);
  return host === null ? null : (guardMap(run).get(host) ?? null);
}

/**
 * Throws immediately without touching the network if `url`'s host already hit an access stop
 * (disallowed/challenge/403) or temporary backoff (503/429) earlier in this run.
 */
export function assertHostAvailable(run: RunContext, url: string): void {
  const state = hostGuardState(run, url);
  if (state === null || state.failureClass === 'source_moved') {
    return;
  }
  run.log.warn('filings.host_guard_fast_fail', {
    host: state.host,
    failureClass: state.failureClass,
    reason: state.reason,
    status: state.status,
  });
  throw new FilingFetchError(state.reason, state.detail);
}

/**
 * Records a per-host access stop or temporary backoff (503/429) on `run` and returns the
 * corresponding FilingFetchError. Never treats 404 on one path as a whole-host backoff.
 */
export function recordHostFailure(
  run: RunContext,
  url: string,
  result: Exclude<FetchResult, { kind: 'ok' | 'not_modified' }>,
): FilingFetchError {
  const classified = classifyFetchFailure(result);
  const host = hostOfUrl(url);
  const shouldGuardHost =
    host !== null &&
    (classified.failureClass === 'access_stop' ||
      (classified.failureClass === 'temporary_backoff' &&
        (classified.status === 503 ||
          classified.status === 429 ||
          classified.detail === 'temporary_backoff:retry_later')));
  if (shouldGuardHost) {
    guardMap(run).set(host, {
      host,
      failureClass: classified.failureClass,
      reason: classified.reason,
      status: classified.status,
      detail: classified.detail,
      recordedAt: run.now.toISOString(),
    });
    run.log.warn('filings.host_guard_recorded', {
      host,
      failureClass: classified.failureClass,
      reason: classified.reason,
      status: classified.status,
    });
  }
  return new FilingFetchError(classified.reason, classified.detail);
}

/** Records a browser-level access stop (disallowed or challenge) for a host within this run. */
export function recordHostAccessStop(
  run: RunContext,
  url: string,
  reason: 'disallowed' | 'challenge',
  status: number | null = null,
): FilingFetchError {
  const host = hostOfUrl(url);
  const detail = status === null ? reason : `${reason}:${String(status)}`;
  if (host !== null) {
    guardMap(run).set(host, {
      host,
      failureClass: 'access_stop',
      reason,
      status,
      detail,
      recordedAt: run.now.toISOString(),
    });
    run.log.warn('filings.host_guard_recorded', {
      host,
      failureClass: 'access_stop',
      reason,
      status,
    });
  }
  return new FilingFetchError(reason, detail);
}
