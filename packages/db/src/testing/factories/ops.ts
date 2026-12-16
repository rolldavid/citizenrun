import { newId } from '@citizenrun/shared';
import type { Db } from '../../client.ts';
import {
  aiSpend,
  clientErrors,
  rateLimits,
  surveyCounts,
  usageCounters,
  workerHeartbeats,
} from '../../schema/ops.ts';
import type {
  AiSpendRow,
  ClientErrorInsert,
  ClientErrorRow,
  NewAiSpendRow,
  NewRateLimitRow,
  NewSurveyCountRow,
  NewUsageCounterRow,
  RateLimitRow,
  SurveyCountRow,
  UsageCounterRow,
  WorkerHeartbeatInsert,
  WorkerHeartbeatRow,
} from '../../schema/ops.ts';
import { idAt } from '../ids.ts';
import { defaultFactoryContext } from './context.ts';
import type { FactoryContext } from './context.ts';

/** A complete `client_errors` row with fixture values; `id` follows `createdAt` when it is given. */
export function makeClientError(overrides: Partial<ClientErrorInsert> = {}): ClientErrorInsert {
  const { createdAt } = overrides;
  return {
    id: createdAt === undefined ? newId() : idAt(createdAt),
    name: 'TypeError',
    code: 'fixture_error',
    route: '/fixture',
    component: 'FixtureScreen',
    appVersion: '1.0.0',
    platform: 'web',
    frames: [{ file: 'fixture.ts', line: 1, column: 1 }],
    requestId: null,
    ...overrides,
  };
}

/** Writes makeClientError(overrides) and returns the stored row. */
export async function insertClientError(
  db: Db,
  overrides: Partial<ClientErrorInsert> = {},
): Promise<ClientErrorRow> {
  const [row] = await db.insert(clientErrors).values(makeClientError(overrides)).returning();
  if (row === undefined) {
    throw new Error('The client_errors insert returned no row.');
  }
  return row;
}

// The current time to the second, so a stored timestamp compares equal to the value written.
function nowToTheSecond(): Date {
  return new Date(Math.floor(Date.now() / 1000) * 1000);
}

/** A complete `worker_heartbeats` row: worker `worker`, beat and start now (to the second). */
export function makeWorkerHeartbeat(
  overrides: Partial<WorkerHeartbeatInsert> = {},
): WorkerHeartbeatInsert {
  const now = nowToTheSecond();
  return {
    worker: 'worker',
    beatAt: now,
    startedAt: now,
    version: null,
    ...overrides,
  };
}

/** Writes makeWorkerHeartbeat(overrides) and returns the stored row. */
export async function insertWorkerHeartbeat(
  db: Db,
  overrides: Partial<WorkerHeartbeatInsert> = {},
): Promise<WorkerHeartbeatRow> {
  const [row] = await db
    .insert(workerHeartbeats)
    .values(makeWorkerHeartbeat(overrides))
    .returning();
  if (row === undefined) {
    throw new Error('The worker_heartbeats insert returned no row.');
  }
  return row;
}

/** The overrides of the RateCounter factory: `key` and `windowStart` are required. */
export type RateCounterOverrides = Partial<NewRateLimitRow> &
  Pick<NewRateLimitRow, 'key' | 'windowStart'>;

/** A `rate_limits` counter at 1 for the key and window the test states. */
export function makeRateCounter(overrides: RateCounterOverrides): NewRateLimitRow {
  return { count: 1, ...overrides };
}

/** Writes makeRateCounter(overrides) and returns the stored row. */
export async function insertRateCounter(
  db: Db,
  overrides: RateCounterOverrides,
): Promise<RateLimitRow> {
  const [row] = await db.insert(rateLimits).values(makeRateCounter(overrides)).returning();
  if (row === undefined) {
    throw new Error('The rate_limits insert returned no row.');
  }
  return row;
}

/** The overrides of the UsageCounter factory: `name` and `period` are required. */
export type UsageCounterOverrides = Partial<NewUsageCounterRow> &
  Pick<NewUsageCounterRow, 'name' | 'period'>;

/** A `usage_counters` row at 1 for the name and period the test states. */
export function makeUsageCounter(overrides: UsageCounterOverrides): NewUsageCounterRow {
  return { count: 1, ...overrides };
}

/** Writes makeUsageCounter(overrides) and returns the stored row. */
export async function insertUsageCounter(
  db: Db,
  overrides: UsageCounterOverrides,
): Promise<UsageCounterRow> {
  const [row] = await db.insert(usageCounters).values(makeUsageCounter(overrides)).returning();
  if (row === undefined) {
    throw new Error('The usage_counters insert returned no row.');
  }
  return row;
}

/** The overrides of the AiSpend factory: any column, and `settled` for a reservation settled at its estimate. */
export type AiSpendOverrides = Partial<NewAiSpendRow> & { settled?: boolean };

const FIXTURE_RESERVED_MICRO_USD = 1000;

/**
 * An unsettled text-screening reservation of 1,000 micro-dollars by `fixture-model` in the UTC
 * month of `ctx.now` (`YYYY-MM-01`), with no target, cost or token counts. With `settled` the cost
 * is the reserved amount and `settled_at` is `ctx.now`.
 */
export function makeAiSpend(
  overrides: AiSpendOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewAiSpendRow {
  const { settled = false, ...columns } = overrides;
  const reservedMicroUsd = columns.reservedMicroUsd ?? FIXTURE_RESERVED_MICRO_USD;
  return {
    month: `${ctx.now.toISOString().slice(0, 7)}-01`,
    kind: 'text_screen',
    targetType: null,
    targetId: null,
    model: 'fixture-model',
    costMicroUsd: settled ? reservedMicroUsd : null,
    inputTokens: null,
    outputTokens: null,
    settledAt: settled ? ctx.now : null,
    ...columns,
    id: columns.id ?? (columns.createdAt === undefined ? newId() : idAt(columns.createdAt)),
    reservedMicroUsd,
  };
}

/** Writes makeAiSpend(overrides) and returns the stored row. */
export async function insertAiSpend(
  db: Db,
  overrides: AiSpendOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<AiSpendRow> {
  const [row] = await db.insert(aiSpend).values(makeAiSpend(overrides, ctx)).returning();
  if (row === undefined) {
    throw new Error('The ai_spend insert returned no row.');
  }
  return row;
}

/** One `yes` to `filed_using_app` in the UTC month of `ctx.now` (`YYYY-MM-01`). */
export function makeSurveyCount(
  overrides: Partial<NewSurveyCountRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewSurveyCountRow {
  return {
    month: `${ctx.now.toISOString().slice(0, 7)}-01`,
    question: 'filed_using_app',
    answer: 'yes',
    n: 1,
    ...overrides,
  };
}

/** Writes makeSurveyCount(overrides) and returns the stored row. */
export async function insertSurveyCount(
  db: Db,
  overrides: Partial<NewSurveyCountRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<SurveyCountRow> {
  const [row] = await db.insert(surveyCounts).values(makeSurveyCount(overrides, ctx)).returning();
  if (row === undefined) {
    throw new Error('The survey_counts insert returned no row.');
  }
  return row;
}
