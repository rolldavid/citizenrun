/**
 * Two-key AI client pool: implements `AiClient` over one or two Anthropic API keys with
 * budget-aware routing, automatic failover on money-exhaustion or auth rejection, single-attempt
 * writes (never switching on timeout, plain 429, or 5xx), and multi-key batch lookup/listing.
 * Key values are never stored in errors, events, or alerts — only `key: 1` or `key: 2`.
 */
import { createAnthropicClient } from './client.ts';
import type {
  AiBatchInfo,
  AiBatchItem,
  AiBatchResult,
  AiClient,
  AnthropicClientOptions,
} from './client.ts';
import {
  ProviderError,
  UsageLimitError,
  isAuthFailure,
  isNotFoundError,
  isTimeoutError,
} from './errors.ts';
import type { UsageLimitScope } from './errors.ts';
import type { AiKeySlot } from './ledger.ts';
import type { AiOutcome, AiRequest } from './types.ts';

/** Why a key is temporarily resting until the next daily run. */
export type KeyRestReason =
  'workspace_limit' | 'organization_limit' | 'tier_limit' | 'credit_balance' | 'auth_error';

/** Persisted resting state for one key and month (`ai-ledger/<month>/key-<n>-resting.json`). */
export type KeyRestState = {
  readonly key: AiKeySlot;
  readonly at: string;
  readonly reason: KeyRestReason;
  readonly next_try: string;
};

/** Alerts emitted once per month for operator visibility; never carry any key value. */
export type PoolAlertKind =
  'key_80_percent' | 'failover_to_key_2' | 'all_keys_exhausted' | 'key_auth_error';

export type PoolAlert = {
  readonly kind: PoolAlertKind;
  readonly key?: AiKeySlot;
  readonly reason?: string;
  readonly spentMicroUsd?: number;
  readonly budgetMicroUsd?: number;
};

/** Thrown when no configured key in the pool has room or availability to send a request. */
export class AllKeysExhaustedError extends Error {
  readonly reason: 'budget' | 'resting';

  constructor(reason: 'budget' | 'resting') {
    super(`All AI keys are exhausted: ${reason}`);
    this.name = 'AllKeysExhaustedError';
    this.reason = reason;
  }
}

/** Maps a UsageLimitError scope to the resting reason recorded for the key. */
export function restReasonFromScope(scope: UsageLimitScope): KeyRestReason {
  switch (scope) {
    case 'workspace':
      return 'workspace_limit';
    case 'organization':
      return 'organization_limit';
    case 'tier':
      return 'tier_limit';
    case 'credit_balance':
      return 'credit_balance';
  }
}

/** Next daily `ai-submit` run (13:47 UTC) strictly after `now`. */
export function nextDailyRun(now: Date): Date {
  const candidate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 13, 47, 0, 0),
  );
  if (candidate.getTime() <= now.getTime()) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  return candidate;
}

export type AiPoolSlotConfig = {
  readonly slot: AiKeySlot;
  readonly client: AiClient;
  /** Optional per-key monthly budget in micro-USD; null or undefined means no per-key cap. */
  readonly budgetMicroUsd?: number | null;
  /** Initial settled + open spend for this key in micro-USD; defaults to 0. */
  readonly initialSpentMicroUsd?: number;
  /** Initial resting state loaded from storage, if any. */
  readonly resting?: KeyRestState | null;
};

export type AiPoolOptions = {
  readonly slots: readonly AiPoolSlotConfig[];
  /** Key preference order; defaults to the order of `slots`. */
  readonly order?: readonly AiKeySlot[];
  /** Clock for resting expiration checks; defaults to `() => new Date()`. */
  readonly now?: () => Date;
  /** Invoked whenever a key is placed into resting state (limit or 401/403). */
  readonly onKeyRest?: (state: KeyRestState) => Promise<void> | void;
  /** Invoked whenever an operator alert fires (each distinct alert fires once per pool). */
  readonly onAlert?: (alert: PoolAlert) => Promise<void> | void;
};

export type SendBatchOptions = {
  /** Worst-case batch cost in micro-USD for budget routing and 80% threshold checks. */
  readonly costMicroUsd?: number;
  /** Called immediately BEFORE sending on `slot` so callers can book the ledger first. */
  readonly onBook?: (slot: AiKeySlot) => Promise<void> | void;
  /** Called when `slot` refuses without creating a batch (money limit, 401/403, or 400). */
  readonly onRelease?: (slot: AiKeySlot) => Promise<void> | void;
};

export type SendMessageOptions = {
  readonly key: string;
  readonly costMicroUsd?: number;
  readonly onBook?: (slot: AiKeySlot) => Promise<void> | void;
  readonly onRelease?: (slot: AiKeySlot) => Promise<void> | void;
};

export interface AiPool extends AiClient {
  readonly isPool: true;
  /** Configured key slots in preference order (e.g. `[1]`, `[1, 2]`, or `[2, 1]`). */
  readonly slots: readonly AiKeySlot[];
  /** Number of configured keys (1 or 2). */
  readonly keyCount: number;
  clientFor(slot: AiKeySlot): AiClient | null;
  budgetOf(slot: AiKeySlot): number | null;
  isResting(slot: AiKeySlot, at?: Date): boolean;
  restingState(slot: AiKeySlot): KeyRestState | null;
  markResting(slot: AiKeySlot, reason: KeyRestReason, at?: Date): KeyRestState;
  clearResting(slot: AiKeySlot): void;
  spentMicroUsd(slot: AiKeySlot): number;
  remainingMicroUsd(slot: AiKeySlot): number;
  addSpend(slot: AiKeySlot, microUsd: number): void;
  /** First non-resting slot in order with `spent + cost <= budget`, or null if none. */
  chooseSlot(costMicroUsd?: number, at?: Date): AiKeySlot | null;
  /** True when at least one non-resting slot has remaining room for `minMicroUsd`. */
  hasAnyRoom(minMicroUsd?: number, at?: Date): boolean;
  /** Known owning slot of a batch observed during this process, if any. */
  slotOfBatch(batchId: string): AiKeySlot | null;
  /** Sends a batch ONCE on a specific slot; after a timeout looks up by custom IDs on that same slot first. */
  sendBatchOnSlot(
    slot: AiKeySlot,
    items: readonly AiBatchItem[],
  ): Promise<{ readonly batchId: string }>;
  /** Sends a message ONCE on a specific slot. */
  sendMessageOnSlot(
    slot: AiKeySlot,
    request: AiRequest,
    opts: { readonly key: string },
  ): Promise<AiOutcome>;
  /** Choose, book, send with automatic failover on money-exhaustion or 401/403. */
  sendBatch(
    items: readonly AiBatchItem[],
    opts?: SendBatchOptions,
  ): Promise<{ readonly batchId: string; readonly key: AiKeySlot }>;
  /** Choose, book, send for a synchronous message with automatic failover on money-exhaustion or 401/403. */
  sendMessage(
    request: AiRequest,
    opts: SendMessageOptions,
  ): Promise<{ readonly outcome: AiOutcome; readonly key: AiKeySlot }>;
}

/** Type guard for an `AiPool`. */
export function isAiPool(client: AiClient | null | undefined): client is AiPool {
  return client !== null && client !== undefined && 'isPool' in client && client.isPool === true;
}

const TIMEOUT_LOOKUP_LIMIT = 20;
const TIMEOUT_IN_PROGRESS_WINDOW_MS = 60_000;

/**
 * After a timeout on `createBatch`, searches that SAME key's recent batches to see if the batch
 * was actually created (preventing a duplicate send):
 * 1. Exact custom-ID match against recent `ended` batches.
 * 2. Unique `in_progress` batch matching request count and creation timestamp window around the
 *    timed-out send (excluding batches already known to this pool).
 */
async function findBatchByCustomIds(
  client: AiClient,
  items: readonly AiBatchItem[],
  window?: {
    readonly sentAtMs: number;
    readonly nowMs: number;
    readonly knownBatchIds: ReadonlyMap<string, AiKeySlot>;
  },
): Promise<string | null> {
  const expected = new Set(items.map((item) => item.customId));
  let batches: readonly AiBatchInfo[];
  try {
    batches = await client.listBatches({ limit: TIMEOUT_LOOKUP_LIMIT });
  } catch {
    return null;
  }
  for (const batch of batches) {
    if (batch.requestCount !== expected.size || batch.status !== 'ended') {
      continue;
    }
    const found = new Set<string>();
    try {
      for await (const result of client.batchResults(batch.batchId)) {
        found.add(result.customId);
      }
    } catch {
      continue;
    }
    if (found.size === expected.size && [...expected].every((id) => found.has(id))) {
      return batch.batchId;
    }
  }
  if (window !== undefined) {
    const earliest = window.sentAtMs - TIMEOUT_IN_PROGRESS_WINDOW_MS;
    const latest = window.nowMs + TIMEOUT_IN_PROGRESS_WINDOW_MS;
    const inProgressMatches = batches.filter((batch) => {
      if (batch.status !== 'in_progress' || batch.requestCount !== expected.size) {
        return false;
      }
      if (window.knownBatchIds.has(batch.batchId)) {
        return false;
      }
      const createdMs = Date.parse(batch.createdAt);
      return Number.isFinite(createdMs) && createdMs >= earliest && createdMs <= latest;
    });
    if (inProgressMatches.length === 1 && inProgressMatches[0] !== undefined) {
      return inProgressMatches[0].batchId;
    }
  }
  return null;
}

/** Builds a pool over 1 or 2 `AiClient` instances with the same interface as `AiClient`. */
export function createAiPool(opts: AiPoolOptions): AiPool {
  if (opts.slots.length === 0) {
    throw new RangeError('An AI pool requires at least one key slot');
  }
  const bySlot = new Map<AiKeySlot, AiPoolSlotConfig>();
  for (const entry of opts.slots) {
    if (bySlot.has(entry.slot)) {
      throw new RangeError(`Duplicate key slot ${String(entry.slot)}`);
    }
    bySlot.set(entry.slot, entry);
  }
  const orderedSlots: AiKeySlot[] = [];
  for (const slot of opts.order ?? opts.slots.map((s) => s.slot)) {
    if (bySlot.has(slot) && !orderedSlots.includes(slot)) {
      orderedSlots.push(slot);
    }
  }
  for (const entry of opts.slots) {
    if (!orderedSlots.includes(entry.slot)) {
      orderedSlots.push(entry.slot);
    }
  }

  const nowFn = opts.now ?? (() => new Date());
  const spent = new Map<AiKeySlot, number>();
  const budgets = new Map<AiKeySlot, number | null>();
  const resting = new Map<AiKeySlot, KeyRestState | null>();
  const batchToSlot = new Map<string, AiKeySlot>();
  const emittedAlerts = new Set<string>();

  for (const entry of opts.slots) {
    spent.set(entry.slot, entry.initialSpentMicroUsd ?? 0);
    budgets.set(entry.slot, entry.budgetMicroUsd ?? null);
    resting.set(entry.slot, entry.resting ?? null);
  }

  function alertKey(alert: PoolAlert): string {
    return alert.key === undefined ? alert.kind : `${alert.kind}:${String(alert.key)}`;
  }

  async function emitAlertOnce(alert: PoolAlert): Promise<void> {
    const id = alertKey(alert);
    if (emittedAlerts.has(id)) return;
    emittedAlerts.add(id);
    await opts.onAlert?.(alert);
  }

  function isSlotResting(slot: AiKeySlot, at: Date = nowFn()): boolean {
    const state = resting.get(slot) ?? null;
    if (state === null) return false;
    return Date.parse(state.next_try) > at.getTime();
  }

  function remainingFor(slot: AiKeySlot): number {
    const budget = budgets.get(slot) ?? null;
    if (budget === null) return Infinity;
    return Math.max(0, budget - (spent.get(slot) ?? 0));
  }

  function hasRoom(slot: AiKeySlot, costMicroUsd: number): boolean {
    const budget = budgets.get(slot) ?? null;
    if (budget === null) return true;
    return (spent.get(slot) ?? 0) + costMicroUsd <= budget;
  }

  function setResting(slot: AiKeySlot, reason: KeyRestReason, at: Date = nowFn()): KeyRestState {
    const state: KeyRestState = {
      key: slot,
      at: at.toISOString(),
      reason,
      next_try: nextDailyRun(at).toISOString(),
    };
    resting.set(slot, state);
    return state;
  }

  async function check80Percent(slot: AiKeySlot): Promise<void> {
    const budget = budgets.get(slot) ?? null;
    const used = spent.get(slot) ?? 0;
    if (budget !== null && budget > 0 && used >= budget * 0.8) {
      await emitAlertOnce({
        kind: 'key_80_percent',
        key: slot,
        spentMicroUsd: used,
        budgetMicroUsd: budget,
      });
    }
  }

  function slotOrderForBatch(batchId: string): AiKeySlot[] {
    const cached = batchToSlot.get(batchId);
    if (cached === undefined) return [...orderedSlots];
    return [cached, ...orderedSlots.filter((s) => s !== cached)];
  }

  const pool: AiPool = {
    isPool: true,
    slots: Object.freeze([...orderedSlots]),
    keyCount: orderedSlots.length,

    clientFor(slot) {
      return bySlot.get(slot)?.client ?? null;
    },

    budgetOf(slot) {
      return budgets.get(slot) ?? null;
    },

    isResting(slot, at) {
      return isSlotResting(slot, at);
    },

    restingState(slot) {
      return resting.get(slot) ?? null;
    },

    markResting(slot, reason, at) {
      return setResting(slot, reason, at);
    },

    clearResting(slot) {
      resting.set(slot, null);
    },

    spentMicroUsd(slot) {
      return spent.get(slot) ?? 0;
    },

    remainingMicroUsd(slot) {
      return remainingFor(slot);
    },

    addSpend(slot, microUsd) {
      spent.set(slot, (spent.get(slot) ?? 0) + microUsd);
    },

    chooseSlot(costMicroUsd = 0, at = nowFn()) {
      for (const slot of orderedSlots) {
        if (isSlotResting(slot, at)) continue;
        if (hasRoom(slot, costMicroUsd)) return slot;
      }
      return null;
    },

    hasAnyRoom(minMicroUsd = 1, at = nowFn()) {
      return this.chooseSlot(minMicroUsd, at) !== null;
    },

    slotOfBatch(batchId) {
      return batchToSlot.get(batchId) ?? null;
    },

    async sendBatchOnSlot(slot, items) {
      const entry = bySlot.get(slot);
      if (entry === undefined) {
        throw new RangeError(`No AI client configured for key ${String(slot)}`);
      }
      const sentAtMs = nowFn().getTime();
      try {
        const result = await entry.client.createBatch(items);
        batchToSlot.set(result.batchId, slot);
        resting.set(slot, null);
        return result;
      } catch (err) {
        if (isTimeoutError(err)) {
          // After a timeout, look for the batch under this same key first (ended by custom IDs,
          // or a unique in-progress batch matching count and send window).
          const recovered = await findBatchByCustomIds(entry.client, items, {
            sentAtMs,
            nowMs: nowFn().getTime(),
            knownBatchIds: batchToSlot,
          });
          if (recovered !== null) {
            batchToSlot.set(recovered, slot);
            return { batchId: recovered };
          }
        }
        throw err;
      }
    },

    async sendMessageOnSlot(slot, request, msgOpts) {
      const entry = bySlot.get(slot);
      if (entry === undefined) {
        throw new RangeError(`No AI client configured for key ${String(slot)}`);
      }
      const outcome = await entry.client.createMessage(request, msgOpts);
      resting.set(slot, null);
      return outcome;
    },

    async sendBatch(items, sendOpts) {
      const cost = sendOpts?.costMicroUsd ?? 0;
      const at = nowFn();
      const candidates = orderedSlots.filter(
        (slot) => !isSlotResting(slot, at) && hasRoom(slot, cost),
      );
      if (candidates.length === 0) {
        const allResting = orderedSlots.every((slot) => isSlotResting(slot, at));
        await emitAlertOnce({
          kind: 'all_keys_exhausted',
          reason: allResting ? 'resting' : 'budget',
        });
        throw new AllKeysExhaustedError(allResting ? 'resting' : 'budget');
      }

      const firstConfigured = orderedSlots[0];
      let lastLimitError: UsageLimitError | ProviderError | null = null;

      for (const slot of candidates) {
        if (firstConfigured !== undefined && slot !== firstConfigured && slot === 2) {
          await emitAlertOnce({ kind: 'failover_to_key_2', key: slot });
        }
        await sendOpts?.onBook?.(slot);
        try {
          const { batchId } = await this.sendBatchOnSlot(slot, items);
          if (cost > 0) {
            spent.set(slot, (spent.get(slot) ?? 0) + cost);
            await check80Percent(slot);
          }
          return { batchId, key: slot };
        } catch (err) {
          if (err instanceof UsageLimitError) {
            await sendOpts?.onRelease?.(slot);
            const state = setResting(slot, restReasonFromScope(err.scope), at);
            await opts.onKeyRest?.(state);
            lastLimitError = err;
            continue;
          }
          if (isAuthFailure(err)) {
            await sendOpts?.onRelease?.(slot);
            const state = setResting(slot, 'auth_error', at);
            await opts.onKeyRest?.(state);
            await emitAlertOnce({
              kind: 'key_auth_error',
              key: slot,
              reason: `http_${String(err.status)}`,
            });
            lastLimitError = err;
            continue;
          }
          if (err instanceof ProviderError && !err.retryable) {
            await sendOpts?.onRelease?.(slot);
          }
          // Timeout, plain 429, 5xx, or other error: NEVER switch keys.
          throw err;
        }
      }

      await emitAlertOnce({
        kind: 'all_keys_exhausted',
        reason: lastLimitError instanceof UsageLimitError ? lastLimitError.scope : 'auth_error',
      });
      throw lastLimitError ?? new AllKeysExhaustedError('resting');
    },

    async sendMessage(request, sendOpts) {
      const cost = sendOpts.costMicroUsd ?? 0;
      const at = nowFn();
      const candidates = orderedSlots.filter(
        (slot) => !isSlotResting(slot, at) && hasRoom(slot, cost),
      );
      if (candidates.length === 0) {
        const allResting = orderedSlots.every((slot) => isSlotResting(slot, at));
        await emitAlertOnce({
          kind: 'all_keys_exhausted',
          reason: allResting ? 'resting' : 'budget',
        });
        throw new AllKeysExhaustedError(allResting ? 'resting' : 'budget');
      }

      const firstConfigured = orderedSlots[0];
      let lastLimitError: UsageLimitError | ProviderError | null = null;

      for (const slot of candidates) {
        if (firstConfigured !== undefined && slot !== firstConfigured && slot === 2) {
          await emitAlertOnce({ kind: 'failover_to_key_2', key: slot });
        }
        await sendOpts.onBook?.(slot);
        try {
          const outcome = await this.sendMessageOnSlot(slot, request, { key: sendOpts.key });
          if (cost > 0) {
            spent.set(slot, (spent.get(slot) ?? 0) + cost);
            await check80Percent(slot);
          }
          return { outcome, key: slot };
        } catch (err) {
          if (err instanceof UsageLimitError) {
            await sendOpts.onRelease?.(slot);
            const state = setResting(slot, restReasonFromScope(err.scope), at);
            await opts.onKeyRest?.(state);
            lastLimitError = err;
            continue;
          }
          if (isAuthFailure(err)) {
            await sendOpts.onRelease?.(slot);
            const state = setResting(slot, 'auth_error', at);
            await opts.onKeyRest?.(state);
            await emitAlertOnce({
              kind: 'key_auth_error',
              key: slot,
              reason: `http_${String(err.status)}`,
            });
            lastLimitError = err;
            continue;
          }
          if (err instanceof ProviderError && !err.retryable) {
            await sendOpts.onRelease?.(slot);
          }
          // Timeout, plain 429, 5xx, or other error: NEVER switch keys.
          throw err;
        }
      }

      await emitAlertOnce({
        kind: 'all_keys_exhausted',
        reason: lastLimitError instanceof UsageLimitError ? lastLimitError.scope : 'auth_error',
      });
      throw lastLimitError ?? new AllKeysExhaustedError('resting');
    },

    async createMessage(request, msgOpts) {
      const { outcome } = await this.sendMessage(request, msgOpts);
      return outcome;
    },

    async createBatch(items) {
      const { batchId } = await this.sendBatch(items);
      return { batchId };
    },

    async retrieveBatch(batchId) {
      let lastNotFound: ProviderError | null = null;
      let lastAuth: ProviderError | null = null;
      for (const slot of slotOrderForBatch(batchId)) {
        const client = bySlot.get(slot)?.client;
        if (client === undefined) continue;
        try {
          const info = await client.retrieveBatch(batchId);
          batchToSlot.set(batchId, slot);
          return info;
        } catch (err) {
          if (isNotFoundError(err)) {
            lastNotFound = err;
            continue;
          }
          if (isAuthFailure(err)) {
            await emitAlertOnce({
              kind: 'key_auth_error',
              key: slot,
              reason: `http_${String(err.status)}`,
            });
            lastAuth = err;
            continue;
          }
          throw err;
        }
      }
      throw lastAuth ?? lastNotFound ?? new ProviderError(404, false, 'not_found_error');
    },

    async *batchResults(batchId) {
      let lastNotFound: ProviderError | null = null;
      let lastAuth: ProviderError | null = null;
      for (const slot of slotOrderForBatch(batchId)) {
        const client = bySlot.get(slot)?.client;
        if (client === undefined) continue;
        const iterator = client.batchResults(batchId)[Symbol.asyncIterator]();
        let first: IteratorResult<AiBatchResult>;
        try {
          first = await iterator.next();
        } catch (err) {
          if (isNotFoundError(err)) {
            lastNotFound = err;
            continue;
          }
          if (isAuthFailure(err)) {
            await emitAlertOnce({
              kind: 'key_auth_error',
              key: slot,
              reason: `http_${String(err.status)}`,
            });
            lastAuth = err;
            continue;
          }
          throw err;
        }
        batchToSlot.set(batchId, slot);
        if (!first.done) {
          yield first.value;
          for (;;) {
            const next = await iterator.next();
            if (next.done) break;
            yield next.value;
          }
        }
        return;
      }
      throw lastAuth ?? lastNotFound ?? new ProviderError(404, false, 'not_found_error');
    },

    async listBatches({ limit }) {
      const seen = new Map<string, AiBatchInfo>();
      for (const slot of orderedSlots) {
        const client = bySlot.get(slot)?.client;
        if (client === undefined) continue;
        try {
          const batches = await client.listBatches({ limit });
          for (const batch of batches) {
            if (!seen.has(batch.batchId)) {
              seen.set(batch.batchId, batch);
            }
            batchToSlot.set(batch.batchId, slot);
          }
        } catch (err) {
          if (isAuthFailure(err)) {
            await emitAlertOnce({
              kind: 'key_auth_error',
              key: slot,
              reason: `http_${String(err.status)}`,
            });
            continue;
          }
          throw err;
        }
      }
      return [...seen.values()].sort((a, b) =>
        a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : 0,
      );
    },

    async countTokens(request, countOpts) {
      const at = nowFn();
      const order = [
        ...orderedSlots.filter((s) => !isSlotResting(s, at)),
        ...orderedSlots.filter((s) => isSlotResting(s, at)),
      ];
      let lastErr: Error | null = null;
      for (const slot of order) {
        const client = bySlot.get(slot)?.client;
        if (client === undefined) continue;
        try {
          return await client.countTokens(request, countOpts);
        } catch (err) {
          if (err instanceof UsageLimitError || isAuthFailure(err)) {
            lastErr = err;
            continue;
          }
          throw err;
        }
      }
      throw lastErr ?? new ProviderError(null, false, null);
    },
  };

  return pool;
}

export type AiKeyPoolFromKeysOptions = Omit<AnthropicClientOptions, 'apiKey'> & {
  readonly key1: string | null | undefined;
  readonly key2?: string | null | undefined;
  readonly key1BudgetMicroUsd?: number | null;
  readonly key2BudgetMicroUsd?: number | null;
  readonly order?: readonly AiKeySlot[];
  readonly now?: () => Date;
  readonly onKeyRest?: (state: KeyRestState) => Promise<void> | void;
  readonly onAlert?: (alert: PoolAlert) => Promise<void> | void;
};

/**
 * Builds an `AiPool` from 1 or 2 API keys, or returns null when no key is set.
 * With 1 key only (key2 unset), returns a 1-slot pool backed by `createAnthropicClient` with
 * single-attempt writes so lost sends are never blindly retried.
 */
export function createAiPoolFromKeys(opts: AiKeyPoolFromKeysOptions): AiPool | null {
  const k1 = opts.key1 && opts.key1.length > 0 ? opts.key1 : null;
  const k2 = opts.key2 && opts.key2.length > 0 ? opts.key2 : null;
  const slots: AiPoolSlotConfig[] = [];
  if (k1 !== null) {
    slots.push({
      slot: 1,
      client: createAnthropicClient({
        apiKey: k1,
        ...(opts.fetch ? { fetch: opts.fetch } : {}),
        ...(opts.sleep ? { sleep: opts.sleep } : {}),
        retryCreates: opts.retryCreates ?? false,
      }),
      ...(opts.key1BudgetMicroUsd !== undefined ? { budgetMicroUsd: opts.key1BudgetMicroUsd } : {}),
    });
  }
  if (k2 !== null) {
    slots.push({
      slot: 2,
      client: createAnthropicClient({
        apiKey: k2,
        ...(opts.fetch ? { fetch: opts.fetch } : {}),
        ...(opts.sleep ? { sleep: opts.sleep } : {}),
        retryCreates: opts.retryCreates ?? false,
      }),
      ...(opts.key2BudgetMicroUsd !== undefined ? { budgetMicroUsd: opts.key2BudgetMicroUsd } : {}),
    });
  }
  if (slots.length === 0) return null;
  return createAiPool({
    slots,
    ...(opts.order ? { order: opts.order } : {}),
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.onKeyRest ? { onKeyRest: opts.onKeyRest } : {}),
    ...(opts.onAlert ? { onAlert: opts.onAlert } : {}),
  });
}
