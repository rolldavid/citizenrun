import {
  dayPeriod,
  monthPeriod,
  readLargestAttachmentAccount,
  sumAttachmentBytes,
  usageCounters,
} from '@citizenrun/db';
import type { UsageCounterName } from '@citizenrun/db';
import { SIGNIN_EMAIL_ALERT_AT, uuidFloor } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { listAllObjects } from '../../lib/storage.ts';
import type { Bucket } from '../../lib/storage.ts';

/** Bytes in one gigabyte, as the storage provider bills it. */
export const BYTES_PER_GB = 1_000_000_000; // OPS-cost-thresholds
/** Object storage price: $0.015 per GB a month. */
export const STORAGE_CENTS_PER_GB_MONTH = 1.5; // J-cost.check
/** The storage line alerts above a projected $10 a month. */
export const STORAGE_THRESHOLD_CENTS = 1_000; // J-cost.check
/** The upload line alerts above a projected 100 GB of new uploads a month. */
export const UPLOAD_GROWTH_MONTHLY_MAX_BYTES = 100 * BYTES_PER_GB; // J-cost.check upload_growth
/** The email lines alert at 80 per cent of their quota. */
export const EMAIL_QUOTA_ALERT_SHARE = 0.8; // J-cost.check email_month, email_day
/** The geocoding lines alert at 80 per cent of their cap. */
export const GEO_CAP_ALERT_SHARE = 0.8; // J-cost.check geocoding, geocoding_day
/** The worker's AI line alerts above 80 per cent of AI_BUDGET_USD. */
export const AI_WORKER_ALERT_SHARE = 0.8; // J-cost.check
/** The tile line alerts above 50,000 uncached builds a day. */
export const TILE_BUILDS_DAILY_MAX = 50_000; // J-cost.check tile_builds
/** The chat line alerts above 200 GB of photos, videos and files in chats. */
export const CHAT_STORAGE_MAX_BYTES = 200 * BYTES_PER_GB; // J-cost.check chat_storage
/** The chat account line alerts above 2 GB of them from one account. */
export const CHAT_ACCOUNT_STORAGE_MAX_BYTES = 2 * BYTES_PER_GB; // J-cost.check chat_account_storage
/** The upload line multiplies a day's bytes by this many days. */
const UPLOAD_GROWTH_DAYS_A_MONTH = 30; // J-cost.check upload_growth

const DAY_MS = 24 * 60 * 60 * 1000;

/** One cost line's reading: its value, its projection and threshold, and whether it is over. */
export type CostLineResult = {
  line:
    | 'storage'
    | 'upload_growth'
    | 'email_month'
    | 'email_day'
    | 'signin_ceiling'
    | 'geocoding'
    | 'geocoding_day'
    | 'tile_builds'
    | 'chat_storage'
    | 'chat_account_storage'
    | 'ai_worker';
  value: number;
  projected: number;
  threshold: number;
  over: boolean;
  /** What else the alert names: an id or a number. */
  more?: Readonly<Record<string, string | number>>;
};

/**
 * A line of the daily spend projection (D-405). `compute` answers null when the line does not apply
 * in this environment: the worker's AI line without an AI budget.
 */
export type CostLine = {
  line: CostLineResult['line'];
  compute(ctx: JobContext): Promise<CostLineResult | null>;
};

/** A cost line that applies in every environment, so it always answers. */
export type CostLineAlways = {
  line: CostLineResult['line'];
  compute(ctx: JobContext): Promise<CostLineResult>;
};

/**
 * The monthly storage cost of `totalBytes` in whole cents, rounded up: 1.5 cents per GB, in integer
 * arithmetic (3 / 2 cents per BYTES_PER_GB bytes). Zero bytes cost zero.
 */
export function storageProjectionCents(totalBytes: number): number {
  return Math.ceil((totalBytes * 3) / (2 * BYTES_PER_GB));
}

/** Total bytes of every object in `buckets`; a listing error is thrown. */
export async function sumBucketBytes(buckets: readonly Bucket[]): Promise<number> {
  let totalBytes = 0;
  for (const bucket of buckets) {
    for await (const object of listAllObjects(bucket, '')) {
      totalBytes += object.size;
    }
  }
  return totalBytes;
}

/**
 * The `storage` line: total bytes of every object in the `backups`, `media` and `data` buckets and
 * their projected monthly cost in cents, over above STORAGE_THRESHOLD_CENTS. The `legal` bucket is
 * never listed (INV-43). A listing error is thrown.
 */
export const storageLine: CostLineAlways = {
  line: 'storage',
  async compute(ctx) {
    const totalBytes = await sumBucketBytes([
      ctx.storage.backups,
      ctx.storage.media,
      ctx.storage.data,
    ]);
    const projected = storageProjectionCents(totalBytes);
    return {
      line: 'storage',
      value: totalBytes,
      projected,
      threshold: STORAGE_THRESHOLD_CENTS,
      over: projected > STORAGE_THRESHOLD_CENTS,
    };
  },
};

/** Month-to-date projection: value × days in the UTC month ÷ the UTC day of the month. */
export function projectMonth(value: number, now: Date): number {
  const daysInMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return (value * daysInMonth) / now.getUTCDate();
}

/** The `upload_growth` line: a day's upload bytes × 30, over above UPLOAD_GROWTH_MONTHLY_MAX_BYTES. */
export function uploadGrowthLine(bytesLast24Hours: number): CostLineResult {
  const projected = bytesLast24Hours * UPLOAD_GROWTH_DAYS_A_MONTH;
  return {
    line: 'upload_growth',
    value: bytesLast24Hours,
    projected: Math.round(projected),
    threshold: Math.ceil(UPLOAD_GROWTH_MONTHLY_MAX_BYTES),
    over: projected > UPLOAD_GROWTH_MONTHLY_MAX_BYTES,
  };
}

/** The `email_month` line: this month's emails projected to the month's end, over at 80% of the quota. */
export function emailMonthLine(monthCount: number, quota: number, now: Date): CostLineResult {
  const projected = projectMonth(monthCount, now);
  const threshold = EMAIL_QUOTA_ALERT_SHARE * quota;
  return {
    line: 'email_month',
    value: monthCount,
    projected: Math.round(projected),
    threshold: Math.ceil(threshold),
    over: projected >= threshold,
  };
}

/** The `email_day` line: yesterday's emails, over at 80% of the daily quota; off at quota 0. */
export function emailDayLine(yesterdayCount: number, quota: number): CostLineResult {
  if (quota === 0) {
    // No daily quota (a paid plan): the line is off.
    return {
      line: 'email_day',
      value: yesterdayCount,
      projected: yesterdayCount,
      threshold: 0,
      over: false,
    };
  }
  const threshold = EMAIL_QUOTA_ALERT_SHARE * quota;
  return {
    line: 'email_day',
    value: yesterdayCount,
    projected: Math.round(yesterdayCount),
    threshold: Math.ceil(threshold),
    over: yesterdayCount >= threshold,
  };
}

/** The `signin_ceiling` line: yesterday's sign-in code emails, over at SIGNIN_EMAIL_ALERT_AT. */
export function signinCeilingLine(yesterdayCount: number): CostLineResult {
  return {
    line: 'signin_ceiling',
    value: yesterdayCount,
    projected: Math.round(yesterdayCount),
    threshold: Math.ceil(SIGNIN_EMAIL_ALERT_AT),
    over: yesterdayCount >= SIGNIN_EMAIL_ALERT_AT,
  };
}

/** The `geocoding` line: this month's requests projected to the month's end, over at 80% of the cap. */
export function geocodingLine(monthCount: number, cap: number, now: Date): CostLineResult {
  const projected = projectMonth(monthCount, now);
  const threshold = GEO_CAP_ALERT_SHARE * cap;
  return {
    line: 'geocoding',
    value: monthCount,
    projected: Math.round(projected),
    threshold: Math.ceil(threshold),
    over: projected >= threshold,
  };
}

/** The `geocoding_day` line: yesterday's requests, over at 80% of the daily cap. */
export function geocodingDayLine(yesterdayCount: number, cap: number): CostLineResult {
  const threshold = GEO_CAP_ALERT_SHARE * cap;
  return {
    line: 'geocoding_day',
    value: yesterdayCount,
    projected: Math.round(yesterdayCount),
    threshold: Math.ceil(threshold),
    over: yesterdayCount >= threshold,
  };
}

/** Yesterday's uncached tile builds; alert when above 50,000. */
export function tileBuildsLine(yesterdayCount: number): CostLineResult {
  return {
    line: 'tile_builds',
    value: yesterdayCount,
    projected: yesterdayCount,
    threshold: TILE_BUILDS_DAILY_MAX,
    over: yesterdayCount > TILE_BUILDS_DAILY_MAX,
  };
}

// Micro-USD in a dollar, the unit of every ledger amount.
const MICRO_USD_PER_USD = 1_000_000;

// Micro-USD as US dollars rounded to cents.
function dollarsOf(microUsd: number): number {
  return Math.round(microUsd / (MICRO_USD_PER_USD / 100)) / 100;
}

/**
 * The `ai_worker` line (D-283): this month's screening spend projected to the month's end, over
 * above AI_WORKER_ALERT_SHARE of the budget, compared in unrounded micro-USD. Null when the worker
 * has no AI budget (a `local` or `ci` worker without the screening key). The three amounts are US
 * dollars rounded to cents, which the operator reads against AI_BUDGET_USD.
 */
export function aiWorkerLine(
  spendMicroUsd: number,
  budgetMicroUsd: number | null,
  now: Date,
): CostLineResult | null {
  if (budgetMicroUsd === null) {
    return null;
  }
  const projected = projectMonth(spendMicroUsd, now);
  const threshold = AI_WORKER_ALERT_SHARE * budgetMicroUsd;
  return {
    line: 'ai_worker',
    value: dollarsOf(spendMicroUsd),
    projected: dollarsOf(projected),
    threshold: dollarsOf(threshold),
    over: projected > threshold,
  };
}

// One usage counter's count for one period; a missing row is 0.
async function readCounter(
  ctx: JobContext,
  name: UsageCounterName,
  period: string,
): Promise<number> {
  // index: usage_counters_pkey
  const [row] = await ctx.db
    .select({ count: usageCounters.count })
    .from(usageCounters)
    .where(and(eq(usageCounters.name, name), eq(usageCounters.period, period)));
  return row?.count ?? 0;
}

/** The `upload_growth` line over the uploads created in the 24 hours before the job's `now`. */
export const uploadGrowthCostLine: CostLine = {
  line: 'upload_growth',
  async compute(ctx) {
    const floor = uuidFloor(new Date(ctx.now().getTime() - DAY_MS));
    // index: uploads_pkey. `bytes` is null until the upload is processed, which counts nothing.
    const rows = await ctx.db.execute<{ total: string | number }>(
      sql`select coalesce(sum(bytes), 0)::bigint as total from uploads where id >= ${floor}::uuid`,
      'objects',
    );
    return uploadGrowthLine(Number(rows[0]?.total ?? 0));
  },
};

/** The `email_month` line over this UTC month's `email.month` counter. */
export const emailMonthCostLine: CostLine = {
  line: 'email_month',
  async compute(ctx) {
    const now = ctx.now();
    const count = await readCounter(ctx, 'email.month', monthPeriod(now));
    return emailMonthLine(count, ctx.env.EMAIL_MONTHLY_QUOTA, now);
  },
};

/** The `email_day` line over yesterday's (UTC) `email.day` counter. */
export const emailDayCostLine: CostLine = {
  line: 'email_day',
  async compute(ctx) {
    const yesterday = new Date(ctx.now().getTime() - DAY_MS);
    const count = await readCounter(ctx, 'email.day', dayPeriod(yesterday));
    return emailDayLine(count, ctx.env.EMAIL_DAILY_QUOTA);
  },
};

/** The `signin_ceiling` line over yesterday's (UTC) `email.signin.day` counter. */
export const signinCeilingCostLine: CostLine = {
  line: 'signin_ceiling',
  async compute(ctx) {
    const yesterday = new Date(ctx.now().getTime() - DAY_MS);
    const count = await readCounter(ctx, 'email.signin.day', dayPeriod(yesterday));
    return signinCeilingLine(count);
  },
};

/** The `geocoding` line over this UTC month's `geo.month` counter and GEO_MONTHLY_CAP. */
export const geocodingCostLine: CostLine = {
  line: 'geocoding',
  async compute(ctx) {
    const now = ctx.now();
    const count = await readCounter(ctx, 'geo.month', monthPeriod(now));
    return geocodingLine(count, ctx.env.GEO_MONTHLY_CAP, now);
  },
};

/** The `geocoding_day` line over yesterday's (UTC) `geo.day` counter and GEO_DAILY_CAP. */
export const geocodingDayCostLine: CostLine = {
  line: 'geocoding_day',
  async compute(ctx) {
    const yesterday = new Date(ctx.now().getTime() - DAY_MS);
    const count = await readCounter(ctx, 'geo.day', dayPeriod(yesterday));
    return geocodingDayLine(count, ctx.env.GEO_DAILY_CAP);
  },
};

/**
 * The `tile_builds` line over yesterday's (UTC) `tiles.build.day` counter, which the tile routes
 * write for each uncached build. The name has no UsageCounterName member: the API writes it and
 * only this line reads it.
 */
export const tileBuildsCostLine: CostLine = {
  line: 'tile_builds',
  async compute(ctx) {
    const yesterday = new Date(ctx.now().getTime() - DAY_MS);
    // index: usage_counters_pkey
    const rows = await ctx.db.execute<{ count: string | number }>(
      sql`select count from usage_counters
          where name = 'tiles.build.day' and period = ${dayPeriod(yesterday)}::date`,
      'objects',
    );
    return tileBuildsLine(Number(rows[0]?.count ?? 0));
  },
};

/**
 * The `ai_worker` line over this UTC month's `ai_spend`: settled cost plus the reservations not yet
 * settled, against the worker's AI budget; null without one.
 */
export const aiWorkerCostLine: CostLine = {
  line: 'ai_worker',
  async compute(ctx) {
    const budget = ctx.env.aiBudgetMicroUsd;
    if (budget === null) {
      return null;
    }
    const now = ctx.now();
    // index: ai_spend_month
    const rows = await ctx.db.execute<{ total: string | number }>(
      sql`select coalesce(sum(case when settled_at is null then reserved_micro_usd
                                   else coalesce(cost_micro_usd, 0) end), 0)::bigint as total
          from ai_spend where month = ${monthPeriod(now)}::date`,
      'objects',
    );
    return aiWorkerLine(Number(rows[0]?.total ?? 0), budget, now);
  },
};

/** The `chat_storage` line: the bytes of every attachment and encrypted file of the chats. */
export const chatStorageCostLine: CostLine = {
  line: 'chat_storage',
  async compute(ctx) {
    const bytes = await sumAttachmentBytes(ctx.db);
    return {
      line: 'chat_storage',
      value: bytes,
      projected: bytes,
      threshold: CHAT_STORAGE_MAX_BYTES,
      over: bytes > CHAT_STORAGE_MAX_BYTES,
    };
  },
};

/** The `chat_account_storage` line: the account whose attachments take the most, by its id. */
export const chatAccountStorageCostLine: CostLine = {
  line: 'chat_account_storage',
  async compute(ctx) {
    const largest = await readLargestAttachmentAccount(ctx.db, CHAT_ACCOUNT_STORAGE_MAX_BYTES);
    const bytes = largest?.bytes ?? 0;
    return {
      line: 'chat_account_storage',
      value: bytes,
      projected: bytes,
      threshold: CHAT_ACCOUNT_STORAGE_MAX_BYTES,
      over: bytes > CHAT_ACCOUNT_STORAGE_MAX_BYTES,
      ...(largest === null
        ? {}
        : { more: { userId: largest.userId, accounts: largest.accountsOver } }),
    };
  },
};

/** Every cost line J-cost.check reads. */
export const COST_LINES: readonly CostLine[] = [
  storageLine,
  uploadGrowthCostLine,
  emailMonthCostLine,
  emailDayCostLine,
  signinCeilingCostLine,
  geocodingCostLine,
  geocodingDayCostLine,
  tileBuildsCostLine,
  aiWorkerCostLine,
  chatStorageCostLine,
  chatAccountStorageCostLine,
];
