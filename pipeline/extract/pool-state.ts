// Pipeline coordinator for the two-key Anthropic API pool: handles per-key budgets, resting files
// (`ai-ledger/<month>/key-<n>-resting.json`), book-before-send ledger entries, automatic failover
// on all four money-exhaustion answers and 401/403 auth errors, once-per-month operator alerts
// (80% per key, failover to key 2, both keys empty, 401/403), and `pipeline-stopped.json`
// clearing/writing. Never logs any key value — only `key: 1` or `key: 2`.
import { appendFileSync } from 'node:fs';
import {
  LedgerSession,
  ProviderError,
  UsageLimitError,
  createAiPoolFromKeys,
  isAiPool,
  isAuthFailure,
  keyMonthState,
  monthState,
  nextDailyRun,
  restReasonFromScope,
  shareMicroUsd,
} from '@citizenrun/ai';
import type {
  AiBatchItem,
  AiClient,
  AiKeySlot,
  AiOutcome,
  AiPool,
  AiRequest,
  AiUsage,
  KeyRestReason,
  LedgerLine,
  LedgerObject,
  LedgerWorkflow,
  MonthState,
  PoolAlert,
} from '@citizenrun/ai';
import { newId } from '@citizenrun/shared';
import type { PipelineEnv } from '../env.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  clearKeyResting,
  clearStopped,
  readKeyResting,
  readLedgerObjects,
  readPoolAlerts,
  readStopped,
  recordPoolAlert,
  writeKeyResting,
  writeLedgerObject,
  writeStopped,
} from './ledger.ts';
import type { KeyResting, MonthStopReason, PoolAlertId } from './ledger.ts';

const ZERO_USAGE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

export type PoolAlertDetails = {
  readonly key?: AiKeySlot;
  readonly reason?: string;
  readonly spentMicroUsd?: number;
  readonly budgetMicroUsd?: number;
};

function poolAlertIdFromPoolAlert(alert: PoolAlert): PoolAlertId {
  switch (alert.kind) {
    case 'key_80_percent':
      return alert.key === 2 ? 'key_2_80_percent' : 'key_1_80_percent';
    case 'failover_to_key_2':
      return 'failover_to_key_2';
    case 'all_keys_exhausted':
      return 'all_keys_exhausted';
    case 'key_auth_error':
      return alert.key === 2 ? 'key_2_auth_error' : 'key_1_auth_error';
  }
}

/** Human-readable operator notice for a pool alert; never contains any API key value. */
export function formatPoolAlertNotice(
  alertId: PoolAlertId,
  details: PoolAlertDetails = {},
): string {
  switch (alertId) {
    case 'key_1_80_percent':
    case 'key_2_80_percent': {
      const slot = details.key ?? (alertId === 'key_2_80_percent' ? 2 : 1);
      const spent =
        details.spentMicroUsd === undefined
          ? ''
          : ` ($${(details.spentMicroUsd / 1_000_000).toFixed(2)}`;
      const budget =
        details.budgetMicroUsd === undefined
          ? ''
          : ` of $${(details.budgetMicroUsd / 1_000_000).toFixed(2)})`;
      return `AI key ${String(slot)} reached 80% of its monthly budget${spent}${budget}.`;
    }
    case 'failover_to_key_2':
      return 'AI key 1 has no remaining room; failing over to key 2 for subsequent batches.';
    case 'all_keys_exhausted':
      return `All configured AI keys are exhausted${details.reason ? ` (${details.reason})` : ''}; batch submission paused until room opens or next month.`;
    case 'key_1_auth_error':
    case 'key_2_auth_error': {
      const slot = details.key ?? (alertId === 'key_2_auth_error' ? 2 : 1);
      return `AI key ${String(slot)} was refused by the API${details.reason ? ` (${details.reason})` : ''}; check or rotate the secret.`;
    }
  }
}

/**
 * Delivers an operator-visible notification through GitHub Actions workflow annotations (when in
 * CI) and `GITHUB_STEP_SUMMARY` (when configured). Never writes any API key value.
 */
export function deliverPoolAlert(
  env: Pick<PipelineEnv, 'isCi' | 'GITHUB_STEP_SUMMARY'>,
  alertId: PoolAlertId,
  details: PoolAlertDetails = {},
  writeAnnotation?: (level: 'warning' | 'error', line: string) => void,
): { readonly severity: 'warning' | 'error'; readonly message: string } {
  const severity: 'warning' | 'error' =
    alertId === 'all_keys_exhausted' ||
    alertId === 'key_1_auth_error' ||
    alertId === 'key_2_auth_error'
      ? 'error'
      : 'warning';
  const message = formatPoolAlertNotice(alertId, details);
  const annotation = `::${severity} title=AI Key Pool::${message}`;
  if (writeAnnotation !== undefined) {
    writeAnnotation(severity, annotation);
  } else if (env.isCi) {
    if (severity === 'error') {
      process.stderr.write(`${annotation}\n`);
    } else {
      process.stdout.write(`${annotation}\n`);
    }
  }
  if (env.GITHUB_STEP_SUMMARY) {
    try {
      const prefix = severity === 'error' ? '**[AI Key Pool Error]**' : '**[AI Key Pool Warning]**';
      appendFileSync(env.GITHUB_STEP_SUMMARY, `- ${prefix} ${message}\n`);
    } catch {
      // Never fail a pipeline run because a summary file could not be appended.
    }
  }
  return { severity, message };
}

/** Builds the pipeline's AI client (1-key or 2-key pool) from environment variables. */
export function createPipelineAi(
  env: PipelineEnv,
  opts: {
    readonly onAlert?: (alert: PoolAlert) => Promise<void> | void;
  } = {},
): AiClient | null {
  return createAiPoolFromKeys({
    key1: env.ANTHROPIC_API_KEY,
    key2: env.ANTHROPIC_API_KEY_2 ?? null,
    key1BudgetMicroUsd:
      env.AI_KEY_1_BUDGET_USD === null || env.AI_KEY_1_BUDGET_USD === undefined
        ? null
        : shareMicroUsd(env.AI_KEY_1_BUDGET_USD),
    key2BudgetMicroUsd:
      env.AI_KEY_2_BUDGET_USD === null || env.AI_KEY_2_BUDGET_USD === undefined
        ? null
        : shareMicroUsd(env.AI_KEY_2_BUDGET_USD),
    ...(env.AI_KEY_ORDER === undefined ? {} : { order: env.AI_KEY_ORDER }),
    onAlert: async (alert) => {
      deliverPoolAlert(env, poolAlertIdFromPoolAlert(alert), {
        ...(alert.key === undefined ? {} : { key: alert.key }),
        ...(alert.reason === undefined ? {} : { reason: alert.reason }),
        ...(alert.spentMicroUsd === undefined ? {} : { spentMicroUsd: alert.spentMicroUsd }),
        ...(alert.budgetMicroUsd === undefined ? {} : { budgetMicroUsd: alert.budgetMicroUsd }),
      });
      await opts.onAlert?.(alert);
    },
  });
}

export type KeyBudgetConfig = {
  readonly key1BudgetMicroUsd: number | null;
  readonly key2BudgetMicroUsd: number | null;
  readonly keyOrder: readonly AiKeySlot[];
};

export function keyBudgetsFromEnv(env: PipelineEnv, ai?: AiClient | null): KeyBudgetConfig {
  const pool = isAiPool(ai) ? ai : null;
  const key1BudgetMicroUsd =
    env.AI_KEY_1_BUDGET_USD !== null && env.AI_KEY_1_BUDGET_USD !== undefined
      ? shareMicroUsd(env.AI_KEY_1_BUDGET_USD)
      : (pool?.budgetOf(1) ?? null);
  const key2BudgetMicroUsd =
    env.AI_KEY_2_BUDGET_USD !== null && env.AI_KEY_2_BUDGET_USD !== undefined
      ? shareMicroUsd(env.AI_KEY_2_BUDGET_USD)
      : (pool?.budgetOf(2) ?? null);
  const keyOrder = env.AI_KEY_ORDER ?? pool?.slots ?? ([1] as const);
  return { key1BudgetMicroUsd, key2BudgetMicroUsd, keyOrder };
}

/** Unique append-only ledger object run id matching `/^[A-Za-z0-9-]{1,60}$/`. */
function poolLedgerRunId(baseRunId: string, seq: number, tag: string): string {
  const suffix = `-${String(seq)}-${tag}`;
  return `${baseRunId.slice(0, 60 - suffix.length)}${suffix}`;
}

export type PoolBatchSubmissionItem = {
  readonly customId: string;
  readonly microUsd: number;
  readonly line: LedgerLine;
  readonly model?: string;
};

export type PoolBatchResult =
  | {
      readonly ok: true;
      readonly batchId: string;
      readonly key: AiKeySlot;
      readonly committedReservationIds: readonly string[];
    }
  | { readonly ok: false; readonly kind: 'exhausted'; readonly reason: MonthStopReason }
  | {
      readonly ok: false;
      readonly kind: 'rejected' | 'unknown';
      readonly error: ProviderError;
      readonly key: AiKeySlot;
    };

export type PoolMessageResult =
  | {
      readonly ok: true;
      readonly outcome: AiOutcome;
      readonly key: AiKeySlot;
      readonly reservationId: string;
    }
  | { readonly ok: false; readonly kind: 'exhausted'; readonly reason: MonthStopReason }
  | {
      readonly ok: false;
      readonly kind: 'provider_error';
      readonly error: ProviderError;
      readonly key: AiKeySlot;
    };

type MutableMonthState = { settledMicroUsd: number; reservedMicroUsd: number };

/**
 * Coordinates two-key routing, pre-send ledger booking, failover, resting files, alert
 * deduplication, and `pipeline-stopped.json` across all pipeline AI submit commands.
 * When only a single key is configured with no per-key budget, `isTwoKeyMode` is false so
 * callers run the legacy single-key path unchanged.
 */
export class PipelinePoolContext {
  readonly #ctx: RunContext;
  readonly #pool: AiPool | null;
  readonly #month: string;
  readonly #totalCapMicroUsd: number;
  readonly #workflow: LedgerWorkflow;
  readonly #runIdPrefix: string;
  readonly #slots: readonly AiKeySlot[];
  readonly #keyBudgets: ReadonlyMap<AiKeySlot, number | null>;
  readonly #keyState: Map<AiKeySlot, MutableMonthState>;
  readonly #resting: Map<AiKeySlot, KeyResting | null>;
  readonly #sentAlerts: Set<PoolAlertId>;
  #totalState: MutableMonthState;
  #seq = 0;
  readonly isTwoKeyMode: boolean;

  private constructor(opts: {
    readonly ctx: RunContext;
    readonly pool: AiPool | null;
    readonly month: string;
    readonly totalCapMicroUsd: number;
    readonly workflow: LedgerWorkflow;
    readonly runIdPrefix: string;
    readonly slots: readonly AiKeySlot[];
    readonly keyBudgets: ReadonlyMap<AiKeySlot, number | null>;
    readonly keyState: Map<AiKeySlot, MutableMonthState>;
    readonly totalState: MutableMonthState;
    readonly resting: Map<AiKeySlot, KeyResting | null>;
    readonly sentAlerts: Set<PoolAlertId>;
    readonly isTwoKeyMode: boolean;
  }) {
    this.#ctx = opts.ctx;
    this.#pool = opts.pool;
    this.#month = opts.month;
    this.#totalCapMicroUsd = opts.totalCapMicroUsd;
    this.#workflow = opts.workflow;
    this.#runIdPrefix = opts.runIdPrefix;
    this.#slots = opts.slots;
    this.#keyBudgets = opts.keyBudgets;
    this.#keyState = opts.keyState;
    this.#totalState = opts.totalState;
    this.#resting = opts.resting;
    this.#sentAlerts = opts.sentAlerts;
    this.isTwoKeyMode = opts.isTwoKeyMode;
  }

  static async open(opts: {
    readonly ctx: RunContext;
    readonly ai: AiClient;
    readonly month: string;
    readonly totalCapMicroUsd: number;
    readonly ledgerObjects: readonly LedgerObject[];
    readonly workflow: LedgerWorkflow;
    readonly runIdPrefix: string;
  }): Promise<PipelinePoolContext> {
    const pool = isAiPool(opts.ai) ? opts.ai : null;
    const config = keyBudgetsFromEnv(opts.ctx.env, opts.ai);
    const isTwoKeyMode =
      pool !== null &&
      (pool.keyCount > 1 ||
        config.key1BudgetMicroUsd !== null ||
        config.key2BudgetMicroUsd !== null);

    const slots: AiKeySlot[] = pool ? config.keyOrder.filter((s) => pool.slots.includes(s)) : [1];
    if (pool) {
      for (const s of pool.slots) {
        if (!slots.includes(s)) slots.push(s);
      }
    }

    const keyBudgets = new Map<AiKeySlot, number | null>([
      [1, config.key1BudgetMicroUsd],
      [2, config.key2BudgetMicroUsd],
    ]);
    const keyState = new Map<AiKeySlot, MutableMonthState>([
      [1, { ...keyMonthState(opts.ledgerObjects, 1) }],
      [2, { ...keyMonthState(opts.ledgerObjects, 2) }],
    ]);
    const totalState: MutableMonthState = { ...monthState(opts.ledgerObjects) };
    const resting = new Map<AiKeySlot, KeyResting | null>([
      [1, null],
      [2, null],
    ]);
    const sentAlerts = new Set<PoolAlertId>();

    if (isTwoKeyMode) {
      for (const slot of slots) {
        resting.set(slot, await readKeyResting(opts.ctx.bucket, opts.month, slot));
      }
      const persistedAlerts = await readPoolAlerts(opts.ctx.bucket, opts.month);
      for (const [id, at] of Object.entries(persistedAlerts)) {
        if (at !== undefined) {
          sentAlerts.add(id as PoolAlertId);
        }
      }
    }

    return new PipelinePoolContext({
      ctx: opts.ctx,
      pool,
      month: opts.month,
      totalCapMicroUsd: opts.totalCapMicroUsd,
      workflow: opts.workflow,
      runIdPrefix: opts.runIdPrefix,
      slots,
      keyBudgets,
      keyState,
      totalState,
      resting,
      sentAlerts,
      isTwoKeyMode,
    });
  }

  /** True if `slot` is currently resting (next_try strictly in the future). */
  isKeyResting(slot: AiKeySlot): boolean {
    const file = this.#resting.get(slot) ?? null;
    if (file !== null && Date.parse(file.next_try) > this.#ctx.now.getTime()) {
      return true;
    }
    return this.#pool?.isResting(slot, this.#ctx.now) === true;
  }

  /** Remaining room for `slot` in micro-USD (Infinity when no per-key cap is set). */
  remainingForKey(slot: AiKeySlot): number {
    const budget = this.#keyBudgets.get(slot) ?? null;
    if (budget === null) return Infinity;
    const state = this.#keyState.get(slot) ?? { settledMicroUsd: 0, reservedMicroUsd: 0 };
    return Math.max(0, budget - (state.settledMicroUsd + state.reservedMicroUsd));
  }

  /** Remaining overall pipeline share in micro-USD. */
  remainingTotal(): number {
    return Math.max(
      0,
      this.#totalCapMicroUsd -
        (this.#totalState.settledMicroUsd + this.#totalState.reservedMicroUsd),
    );
  }

  /** First non-resting slot in preference order with room for `costMicroUsd`, or null. */
  chooseKey(costMicroUsd: number): AiKeySlot | null {
    if (costMicroUsd > this.remainingTotal()) {
      return null;
    }
    for (const slot of this.#slots) {
      if (this.isKeyResting(slot)) continue;
      if (this.remainingForKey(slot) >= costMicroUsd) {
        return slot;
      }
    }
    return null;
  }

  /** True when overall share and at least one non-resting key have positive remaining room. */
  hasAnyAvailableKey(minMicroUsd = 1): boolean {
    return this.chooseKey(minMicroUsd) !== null;
  }

  /** Returns the exhaustion reason when no key is available. */
  exhaustedReason(): MonthStopReason {
    if (this.remainingTotal() <= 0) return 'share_exhausted';
    return this.#slots.every((slot) => this.isKeyResting(slot))
      ? 'workspace_limit'
      : 'share_exhausted';
  }

  /**
   * Startup check for `pipeline-stopped.json`:
   * - Single-key mode: stops immediately if `pipeline-stopped.json` exists.
   * - Two-key mode: if ANY key has room, clears stale `pipeline-stopped.json` and returns null;
   *   if NO key has room, ensures `pipeline-stopped.json` exists, emits `all_keys_exhausted` once,
   *   and returns the stop reason.
   */
  async checkStoppedOnStart(): Promise<MonthStopReason | null> {
    if (!this.isTwoKeyMode) {
      const existing = await readStopped(this.#ctx.bucket, this.#month);
      if (existing === null) return null;
      // Raising the monthly limit or settling open batches frees headroom under a prior
      // share_exhausted stop; workspace_limit stays stopped unless a key resting window elapsed.
      if (existing.reason === 'share_exhausted' && this.remainingTotal() > 0) {
        return null;
      }
      return existing.reason;
    }
    if (this.hasAnyAvailableKey()) {
      if (!this.#ctx.bucket.dryRun) {
        const existing = await readStopped(this.#ctx.bucket, this.#month);
        if (existing !== null) {
          await clearStopped(this.#ctx.bucket, this.#month);
          this.#ctx.log.info('ai_pool.stopped_cleared', { month: this.#month });
        }
      }
      return null;
    }
    const reason = this.exhaustedReason();
    if (!this.#ctx.bucket.dryRun) {
      if ((await readStopped(this.#ctx.bucket, this.#month)) === null) {
        await writeStopped(this.#ctx.bucket, this.#month, reason, this.#ctx.now);
      }
      await this.emitAlertOnce('all_keys_exhausted', { reason });
    }
    return reason;
  }

  /**
   * Splits an ordered batch group across available keys when the first key only has room for a
   * prefix of the items (e.g. key 1 fits batch 1, key 2 fits batch 2 in the same run).
   * Returns `{ groups, exhausted }` where `exhausted` is true if any item could not fit any key.
   */
  splitGroupForKeys<T extends { readonly microUsd: number }>(
    group: readonly T[],
  ): { readonly groups: T[][]; readonly exhausted: boolean } {
    if (!this.isTwoKeyMode || group.length === 0) {
      return { groups: group.length === 0 ? [] : [[...group]], exhausted: false };
    }
    const active = this.#slots.filter((slot) => !this.isKeyResting(slot));
    if (active.length === 0) {
      return { groups: [], exhausted: true };
    }
    const virtualRemaining = new Map<AiKeySlot, number>(
      active.map((slot) => [slot, this.remainingForKey(slot)]),
    );
    let totalRem = this.remainingTotal();
    const out: T[][] = [];
    let current: T[] = [];
    let currentSlotIdx = 0;

    for (const item of group) {
      if (item.microUsd > totalRem) {
        if (current.length > 0) out.push(current);
        return { groups: out, exhausted: true };
      }
      let placed = false;
      while (currentSlotIdx < active.length) {
        const slot = active[currentSlotIdx];
        if (slot === undefined) break;
        const rem = virtualRemaining.get(slot) ?? 0;
        if (item.microUsd <= rem) {
          virtualRemaining.set(slot, rem - item.microUsd);
          totalRem -= item.microUsd;
          current.push(item);
          placed = true;
          break;
        }
        if (current.length > 0) {
          out.push(current);
          current = [];
        }
        currentSlotIdx += 1;
      }
      if (!placed) {
        if (current.length > 0) out.push(current);
        return { groups: out, exhausted: true };
      }
    }
    if (current.length > 0) out.push(current);
    return { groups: out, exhausted: false };
  }

  /** Emits an operator alert at most once per month; NEVER logs any key value. */
  async emitAlertOnce(
    alertId: PoolAlertId,
    details: {
      readonly key?: AiKeySlot;
      readonly reason?: string;
      readonly spentMicroUsd?: number;
      readonly budgetMicroUsd?: number;
    } = {},
  ): Promise<boolean> {
    if (this.#sentAlerts.has(alertId)) {
      return false;
    }
    if (!this.#ctx.bucket.dryRun) {
      const fresh = await recordPoolAlert(this.#ctx.bucket, this.#month, alertId, this.#ctx.now);
      if (!fresh) {
        this.#sentAlerts.add(alertId);
        return false;
      }
    }
    this.#sentAlerts.add(alertId);
    const fields = {
      alert: alertId,
      ...(details.key === undefined ? {} : { key: details.key }),
      ...(details.reason === undefined ? {} : { reason: details.reason }),
      ...(details.spentMicroUsd === undefined ? {} : { spentMicroUsd: details.spentMicroUsd }),
      ...(details.budgetMicroUsd === undefined ? {} : { budgetMicroUsd: details.budgetMicroUsd }),
    };
    if (
      alertId === 'all_keys_exhausted' ||
      alertId === 'key_1_auth_error' ||
      alertId === 'key_2_auth_error'
    ) {
      this.#ctx.log.error('ai_pool.alert', fields);
    } else {
      this.#ctx.log.warn('ai_pool.alert', fields);
    }
    deliverPoolAlert(this.#ctx.env, alertId, details);
    return true;
  }

  /** Checks the 80% spend threshold for `slot` and emits its alert once per month. */
  async check80Percent(slot: AiKeySlot): Promise<void> {
    const budget = this.#keyBudgets.get(slot) ?? null;
    if (budget === null || budget <= 0) return;
    const state = this.#keyState.get(slot) ?? { settledMicroUsd: 0, reservedMicroUsd: 0 };
    const used = state.settledMicroUsd + state.reservedMicroUsd;
    if (used >= budget * 0.8) {
      await this.emitAlertOnce(slot === 1 ? 'key_1_80_percent' : 'key_2_80_percent', {
        key: slot,
        spentMicroUsd: used,
        budgetMicroUsd: budget,
      });
    }
  }

  /**
   * Choose, book, send for one batch in two-key mode:
   * 1. Pick the first non-resting key in order with room.
   * 2. Write the booking with `key` to the append-only ledger BEFORE sending.
   * 3. Send ONCE on that key (after a timeout, looks up by custom IDs on that same key first).
   * 4. On money refusal (all 4 answers) or 401/403: free booking (settle at 0), write resting
   *    file, switch to next key, send the same batch ONCE.
   * 5. Never switch keys on timeout, plain 429, or 5xx.
   */
  async submitBatch(opts: {
    readonly items: readonly AiBatchItem[];
    readonly entries: readonly PoolBatchSubmissionItem[];
    readonly writePending: () => Promise<void>;
    readonly deletePending: () => Promise<void>;
  }): Promise<PoolBatchResult> {
    if (this.#pool === null) {
      throw new Error('PipelinePoolContext.submitBatch requires an AiPool');
    }
    const totalMicroUsd = opts.entries.reduce((sum, e) => sum + e.microUsd, 0);
    const candidates = this.#slots.filter(
      (slot) =>
        !this.isKeyResting(slot) &&
        this.remainingForKey(slot) >= totalMicroUsd &&
        totalMicroUsd <= this.remainingTotal(),
    );
    if (candidates.length === 0) {
      const reason = this.exhaustedReason();
      await this.recordStoppedIfNoRoom(reason, totalMicroUsd);
      return { ok: false, kind: 'exhausted', reason };
    }

    const firstSlot = this.#slots[0];
    let lastStopReason: MonthStopReason = 'workspace_limit';

    for (const slot of candidates) {
      if (firstSlot !== undefined && slot !== firstSlot && slot === 2) {
        await this.emitAlertOnce('failover_to_key_2', { key: 2 });
      }

      // 1. BOOK BEFORE SENDING: append-only ledger object with batch_id: null and key: slot.
      this.#seq += 1;
      const preBookSeq = this.#seq;
      const preSession = new LedgerSession({
        runId: poolLedgerRunId(this.#runIdPrefix, preBookSeq, `k${String(slot)}r`),
        workflow: this.#workflow,
        now: this.#ctx.now,
        capMicroUsd: Number.MAX_SAFE_INTEGER,
        state: { settledMicroUsd: 0, reservedMicroUsd: 0 },
        labelsCapMicroUsd: Number.MAX_SAFE_INTEGER,
        labelsState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
        donorsCapMicroUsd: Number.MAX_SAFE_INTEGER,
        donorsState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
        minutesCapMicroUsd: Number.MAX_SAFE_INTEGER,
        minutesState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
        summariesCapMicroUsd: Number.MAX_SAFE_INTEGER,
        summariesState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
        escalationCapMicroUsd: Number.MAX_SAFE_INTEGER,
        escalationState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
        newId,
      });
      const preIds: string[] = [];
      for (const entry of opts.entries) {
        const res = preSession.reserve(
          entry.customId,
          entry.microUsd,
          entry.line,
          entry.model,
          slot,
        );
        if (!res.ok) {
          throw new Error(`Pre-booking failed unexpectedly: ${res.reason}`);
        }
        preIds.push(res.reservationId);
      }
      const preObj = preSession.toObject();
      if (preObj !== null) {
        await writeLedgerObject(this.#ctx.bucket, this.#month, preObj);
      }

      // Write pending manifest before calling Anthropic.
      await opts.writePending();

      // 2. SEND ONCE on this slot.
      try {
        const { batchId } = await this.#pool.sendBatchOnSlot(slot, opts.items);

        // 3. COMMIT: release pre-booking (settle at 0) and write committed reserve with batch_id.
        const commitSession = new LedgerSession({
          runId: poolLedgerRunId(this.#runIdPrefix, preBookSeq, `k${String(slot)}c`),
          workflow: this.#workflow,
          now: this.#ctx.now,
          capMicroUsd: Number.MAX_SAFE_INTEGER,
          state: { settledMicroUsd: 0, reservedMicroUsd: 0 },
          labelsCapMicroUsd: Number.MAX_SAFE_INTEGER,
          labelsState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
          donorsCapMicroUsd: Number.MAX_SAFE_INTEGER,
          donorsState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
          minutesCapMicroUsd: Number.MAX_SAFE_INTEGER,
          minutesState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
          summariesCapMicroUsd: Number.MAX_SAFE_INTEGER,
          summariesState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
          escalationCapMicroUsd: Number.MAX_SAFE_INTEGER,
          escalationState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
          newId,
        });
        for (const [idx, preId] of preIds.entries()) {
          const entry = opts.entries[idx];
          commitSession.settle(
            preId,
            { microUsd: 0, usage: ZERO_USAGE },
            entry?.line ?? 'pages',
            entry?.model,
            slot,
          );
        }
        const committedIds: string[] = [];
        for (const entry of opts.entries) {
          const id = commitSession.recordReserve(
            entry.customId,
            batchId,
            entry.microUsd,
            entry.line,
            entry.model,
            slot,
          );
          committedIds.push(id);
        }
        const commitObj = commitSession.toObject();
        if (commitObj !== null) {
          await writeLedgerObject(this.#ctx.bucket, this.#month, commitObj);
        }

        // Update in-memory spend and clear any expired resting file for this slot.
        const st = this.#keyState.get(slot) ?? { settledMicroUsd: 0, reservedMicroUsd: 0 };
        st.reservedMicroUsd += totalMicroUsd;
        this.#keyState.set(slot, st);
        this.#totalState.reservedMicroUsd += totalMicroUsd;
        this.#pool.addSpend(slot, totalMicroUsd);

        if (this.#resting.get(slot) !== null) {
          this.#resting.set(slot, null);
          await clearKeyResting(this.#ctx.bucket, this.#month, slot);
        }
        await this.check80Percent(slot);

        return { ok: true, batchId, key: slot, committedReservationIds: committedIds };
      } catch (err) {
        const freePreBooking = async (): Promise<void> => {
          const freeSession = new LedgerSession({
            runId: poolLedgerRunId(this.#runIdPrefix, preBookSeq, `k${String(slot)}f`),
            workflow: this.#workflow,
            now: this.#ctx.now,
            capMicroUsd: Number.MAX_SAFE_INTEGER,
            state: { settledMicroUsd: 0, reservedMicroUsd: 0 },
            labelsCapMicroUsd: null,
            labelsState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
            newId,
          });
          for (const [idx, preId] of preIds.entries()) {
            const entry = opts.entries[idx];
            freeSession.settle(
              preId,
              { microUsd: 0, usage: ZERO_USAGE },
              entry?.line ?? 'pages',
              entry?.model,
              slot,
            );
          }
          const freeObj = freeSession.toObject();
          if (freeObj !== null) {
            await writeLedgerObject(this.#ctx.bucket, this.#month, freeObj);
          }
        };

        if (err instanceof UsageLimitError) {
          // Refused for money: free booking, rest key, try next key ONCE.
          await freePreBooking();
          await opts.deletePending();
          const reason = restReasonFromScope(err.scope);
          await this.#restKey(slot, reason);
          lastStopReason = 'workspace_limit';
          continue;
        }
        if (isAuthFailure(err)) {
          // 401/403: free booking, rest key, alert immediately, try next key if available.
          await freePreBooking();
          await opts.deletePending();
          await this.#restKey(slot, 'auth_error');
          await this.emitAlertOnce(slot === 1 ? 'key_1_auth_error' : 'key_2_auth_error', {
            key: slot,
            reason: `http_${String(err.status)}`,
          });
          lastStopReason = 'workspace_limit';
          continue;
        }
        if (err instanceof ProviderError && !err.retryable) {
          // Non-retryable 4xx (not usage limit, not auth): free booking, do NOT switch keys.
          await freePreBooking();
          await opts.deletePending();
          return { ok: false, kind: 'rejected', error: err, key: slot };
        }
        if (err instanceof ProviderError) {
          // Timeout, plain 429, or 5xx: NEVER switch keys; keep pending manifest & booking open.
          const st = this.#keyState.get(slot) ?? { settledMicroUsd: 0, reservedMicroUsd: 0 };
          st.reservedMicroUsd += totalMicroUsd;
          this.#keyState.set(slot, st);
          this.#totalState.reservedMicroUsd += totalMicroUsd;
          return { ok: false, kind: 'unknown', error: err, key: slot };
        }
        throw err;
      }
    }

    await this.recordStoppedIfNoRoom(lastStopReason, totalMicroUsd);
    return { ok: false, kind: 'exhausted', reason: lastStopReason };
  }

  /**
   * Choose, book, send for a synchronous message (`phrases-draft`) in two-key mode.
   */
  async submitMessage(opts: {
    readonly customId: string;
    readonly microUsd: number;
    readonly request: AiRequest;
    readonly keyName: string;
    readonly line?: LedgerLine;
  }): Promise<PoolMessageResult> {
    if (this.#pool === null) {
      throw new Error('PipelinePoolContext.submitMessage requires an AiPool');
    }
    const line = opts.line ?? 'pages';
    const candidates = this.#slots.filter(
      (slot) =>
        !this.isKeyResting(slot) &&
        this.remainingForKey(slot) >= opts.microUsd &&
        opts.microUsd <= this.remainingTotal(),
    );
    if (candidates.length === 0) {
      const reason = this.exhaustedReason();
      await this.recordStoppedIfNoRoom(reason, opts.microUsd);
      return { ok: false, kind: 'exhausted', reason };
    }

    const firstSlot = this.#slots[0];
    let lastStopReason: MonthStopReason = 'workspace_limit';

    for (const slot of candidates) {
      if (firstSlot !== undefined && slot !== firstSlot && slot === 2) {
        await this.emitAlertOnce('failover_to_key_2', { key: 2 });
      }
      this.#seq += 1;
      const preBookSeq = this.#seq;
      const preSession = new LedgerSession({
        runId: poolLedgerRunId(this.#runIdPrefix, preBookSeq, `k${String(slot)}r`),
        workflow: this.#workflow,
        now: this.#ctx.now,
        capMicroUsd: Number.MAX_SAFE_INTEGER,
        state: { settledMicroUsd: 0, reservedMicroUsd: 0 },
        labelsCapMicroUsd: null,
        labelsState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
        newId,
      });
      const res = preSession.reserve(opts.customId, opts.microUsd, line, opts.request.model, slot);
      if (!res.ok) {
        throw new Error(`Pre-booking failed unexpectedly: ${res.reason}`);
      }
      const preObj = preSession.toObject();
      if (preObj !== null) {
        await writeLedgerObject(this.#ctx.bucket, this.#month, preObj);
      }

      try {
        const outcome = await this.#pool.sendMessageOnSlot(slot, opts.request, {
          key: opts.keyName,
        });
        if (this.#resting.get(slot) !== null) {
          this.#resting.set(slot, null);
          await clearKeyResting(this.#ctx.bucket, this.#month, slot);
        }
        return { ok: true, outcome, key: slot, reservationId: res.reservationId };
      } catch (err) {
        const freePreBooking = async (): Promise<void> => {
          const freeSession = new LedgerSession({
            runId: poolLedgerRunId(this.#runIdPrefix, preBookSeq, `k${String(slot)}f`),
            workflow: this.#workflow,
            now: this.#ctx.now,
            capMicroUsd: Number.MAX_SAFE_INTEGER,
            state: { settledMicroUsd: 0, reservedMicroUsd: 0 },
            labelsCapMicroUsd: null,
            labelsState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
            newId,
          });
          freeSession.settle(
            res.reservationId,
            { microUsd: 0, usage: ZERO_USAGE },
            line,
            opts.request.model,
            slot,
          );
          const freeObj = freeSession.toObject();
          if (freeObj !== null) {
            await writeLedgerObject(this.#ctx.bucket, this.#month, freeObj);
          }
        };

        if (err instanceof UsageLimitError) {
          await freePreBooking();
          await this.#restKey(slot, restReasonFromScope(err.scope));
          lastStopReason = 'workspace_limit';
          continue;
        }
        if (isAuthFailure(err)) {
          await freePreBooking();
          await this.#restKey(slot, 'auth_error');
          await this.emitAlertOnce(slot === 1 ? 'key_1_auth_error' : 'key_2_auth_error', {
            key: slot,
            reason: `http_${String(err.status)}`,
          });
          lastStopReason = 'workspace_limit';
          continue;
        }
        if (err instanceof ProviderError) {
          // Timeout, plain 429, 5xx, or 4xx: NEVER switch keys.
          await freePreBooking();
          return { ok: false, kind: 'provider_error', error: err, key: slot };
        }
        throw err;
      }
    }

    await this.recordStoppedIfNoRoom(lastStopReason, opts.microUsd);
    return { ok: false, kind: 'exhausted', reason: lastStopReason };
  }

  /** Settles a pre-booked message reservation with actual cost/usage on `slot`. */
  async settleMessage(opts: {
    readonly reservationId: string;
    readonly key: AiKeySlot;
    readonly microUsd: number;
    readonly usage: AiUsage;
    readonly line?: LedgerLine;
    readonly model?: string;
  }): Promise<void> {
    this.#seq += 1;
    const settleSession = new LedgerSession({
      runId: poolLedgerRunId(this.#runIdPrefix, this.#seq, `k${String(opts.key)}s`),
      workflow: this.#workflow,
      now: this.#ctx.now,
      capMicroUsd: Number.MAX_SAFE_INTEGER,
      state: { settledMicroUsd: 0, reservedMicroUsd: 0 },
      labelsCapMicroUsd: null,
      labelsState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
      newId,
    });
    settleSession.settle(
      opts.reservationId,
      { microUsd: opts.microUsd, usage: opts.usage },
      opts.line ?? 'pages',
      opts.model,
      opts.key,
    );
    const obj = settleSession.toObject();
    if (obj !== null) {
      await writeLedgerObject(this.#ctx.bucket, this.#month, obj);
    }
    const st = this.#keyState.get(opts.key) ?? { settledMicroUsd: 0, reservedMicroUsd: 0 };
    st.settledMicroUsd += opts.microUsd;
    this.#keyState.set(opts.key, st);
    this.#totalState.settledMicroUsd += opts.microUsd;
    this.#pool?.addSpend(opts.key, opts.microUsd);
    await this.check80Percent(opts.key);
  }

  /**
   * Writes `pipeline-stopped.json` ONLY when NO key has room/availability for `requiredMicroUsd`,
   * and emits `all_keys_exhausted` once.
   */
  async recordStoppedIfNoRoom(reason: MonthStopReason, requiredMicroUsd = 1): Promise<boolean> {
    if (this.hasAnyAvailableKey(requiredMicroUsd)) {
      return false;
    }
    if (!this.#ctx.bucket.dryRun) {
      if ((await readStopped(this.#ctx.bucket, this.#month)) === null) {
        await writeStopped(this.#ctx.bucket, this.#month, reason, this.#ctx.now);
      }
      await this.emitAlertOnce('all_keys_exhausted', { reason });
    }
    return true;
  }

  /** Per-key state snapshot for diagnostics or testing. */
  keySpend(slot: AiKeySlot): MonthState {
    const st = this.#keyState.get(slot) ?? { settledMicroUsd: 0, reservedMicroUsd: 0 };
    return { settledMicroUsd: st.settledMicroUsd, reservedMicroUsd: st.reservedMicroUsd };
  }

  async #restKey(slot: AiKeySlot, reason: KeyRestReason): Promise<void> {
    const state: KeyResting = {
      key: slot,
      at: this.#ctx.now.toISOString(),
      reason,
      next_try: nextDailyRun(this.#ctx.now).toISOString(),
    };
    this.#resting.set(slot, state);
    this.#pool?.markResting(slot, reason, this.#ctx.now);
    await writeKeyResting(this.#ctx.bucket, this.#month, state);
    this.#ctx.log.warn('ai_pool.key_resting', {
      key: slot,
      reason,
      nextTry: state.next_try,
    });
  }
}

/**
 * Checks whether any key in the pool now has room for `month` (e.g. after `ai-collect` settles
 * batches and frees open reservations), and removes `pipeline-stopped.json` if so.
 */
export async function maybeClearStoppedAfterCollect(
  ctx: RunContext,
  ai: AiClient,
  month: string,
  budgetUsd: number,
): Promise<boolean> {
  const stopped = await readStopped(ctx.bucket, month);
  if (stopped === null) return false;
  const objects = await readLedgerObjects(ctx.bucket, month);
  const totalCapMicroUsd = shareMicroUsd(budgetUsd);
  if (isAiPool(ai)) {
    const poolCtx = await PipelinePoolContext.open({
      ctx,
      ai,
      month,
      totalCapMicroUsd,
      ledgerObjects: objects,
      workflow: 'ai-collect',
      runIdPrefix: ctx.runId,
    });
    if (poolCtx.isTwoKeyMode) {
      if (!poolCtx.hasAnyAvailableKey()) return false;
      await clearStopped(ctx.bucket, month);
      ctx.log.info('ai_collect.stopped_cleared', { month });
      return true;
    }
  }
  if (stopped.reason !== 'share_exhausted') return false;
  const state = monthState(objects);
  if (state.settledMicroUsd + state.reservedMicroUsd >= totalCapMicroUsd) return false;
  await clearStopped(ctx.bucket, month);
  ctx.log.info('ai_collect.stopped_cleared', { month });
  return true;
}
