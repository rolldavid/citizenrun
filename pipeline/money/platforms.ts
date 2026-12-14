// PIPE-money-platforms (L-35): the rows a covered campaign coded to a listed payment platform,
// taken in memory from the quarterly `indiv` stream, less every row that is the same money as an
// earmark row in a selective conduit's own filings (same recipient, amount and date), totalled per
// campaign, platform and cycle. A total is never a row. The earmark index is read from the private
// transaction lines `money-raw` writes (PIPE-money-raw rule 12), held in memory only and dropped
// when the stream ends; it is never logged or written (INV-75, INV-86). No count or amount resting
// on fewer than five contributions leaves this module (`mayCountPeople`).
import { IsoDateSchema } from '@citizenrun/shared';
import { mayCountPeople } from '@citizenrun/shared/funding';
import { CycleSchema, FecCommitteeIdSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { MONEY_PREFIXES } from '../lib/bucket.ts';
import { NdjsonLineError, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';

/** One earmark row of a conduit's filing to a recipient: its date and its positive amount. */
export const TxnEarmarkSchema = z.strictObject({
  date: IsoDateSchema,
  amount_cents: z.int().min(1).max(Number.MAX_SAFE_INTEGER),
});
export type TxnEarmark = z.infer<typeof TxnEarmarkSchema>;

/**
 * A private line of `funding-private/txn/<cycle>/<recipient>/<committee>.ndjson.gz`
 * (PIPE-money-raw rule 12). A line written before `earmarks` existed has none.
 */
export const PrivateTxnLineSchema = z.strictObject({
  row_key: z.string().min(1).max(200),
  file_number: z.int().min(0),
  transaction_ids: z.array(z.string().max(100)).max(1_000_000),
  earmarks: z.array(TxnEarmarkSchema).max(1_000_000).optional(),
});
export type PrivateTxnLine = z.infer<typeof PrivateTxnLineSchema>;

/** Remaining earmark rows by `${recipient}|${amountCents}|${date}`; `pending` holds recipients. */
export type ConduitEarmarkIndex = {
  readonly remaining: Map<string, number>;
  readonly pending: ReadonlySet<string>;
};

type PairSums = {
  remainderCents: number;
  remainderRows: number;
  matchedRows: number;
  matchedCents: number;
};

/** Sums and counts per `${campaign}|${platform}`; never a row. */
export type PlatformAccumulator = {
  readonly index: ConduitEarmarkIndex;
  readonly pairs: Map<string, PairSums>;
};

export type PlatformAccumulatorResult = {
  totals: {
    campaign: string;
    platform: string;
    remainderCents: number;
    remainderRows: number;
    matchedRows: number;
    matchedCents: number;
  }[];
};

export type PlatformTotal = {
  campaign_committee_id: string;
  platform_committee_id: string;
  cycle: number;
  status: 'total' | 'small' | 'pending_conduit_rows';
  cents: number | null;
  rows: number | null;
  matched_rows: number | null;
  matched_cents: number | null;
};

const Cents = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const Count = z.int().min(0);

/** One line of `platform_totals_<cycle>`: keys in `PlatformTotal`'s order, no number under five. */
export const PlatformTotalSchema = z
  .strictObject({
    campaign_committee_id: FecCommitteeIdSchema,
    platform_committee_id: FecCommitteeIdSchema,
    cycle: CycleSchema,
    status: z.enum(['total', 'small', 'pending_conduit_rows']),
    cents: Cents.nullable(),
    rows: Count.nullable(),
    matched_rows: Count.nullable(),
    matched_cents: Cents.nullable(),
  })
  .superRefine((line, ctx) => {
    const fail = (message: string) => {
      ctx.addIssue({ code: 'custom', message });
    };
    if ((line.matched_rows === null) !== (line.matched_cents === null)) {
      fail('matched_rows and matched_cents are both null or both set');
    }
    if (line.matched_rows !== null && !mayCountPeople(line.matched_rows)) {
      fail('matched_rows below five is never written');
    }
    if (line.status === 'total') {
      if (line.cents === null || line.rows === null || !mayCountPeople(line.rows)) {
        fail('a total carries its cents and five or more rows');
      }
    } else if (
      line.cents !== null ||
      line.rows !== null ||
      line.matched_rows !== null ||
      line.matched_cents !== null
    ) {
      fail(`a ${line.status} line carries no number`);
    }
  });

/** `platform-campaigns-<cycle>.json`: the covered campaigns the stream read, sorted. */
export const PlatformCampaignsSchema = z.strictObject({
  version: z.literal(1),
  cycle: CycleSchema,
  covered_campaigns: z.array(FecCommitteeIdSchema).max(100_000),
});
export type PlatformCampaigns = z.infer<typeof PlatformCampaignsSchema>;

/** The stage file names of one cycle (the runner's NDJSON names take no hyphen). */
export function platformFiles(cycle: number) {
  return {
    totals: `platform_totals_${String(cycle)}`,
    campaigns: `platform-campaigns-${String(cycle)}.json`,
  } as const;
}

/** A committee's own private file; `form3l.ndjson.gz` and anything else is not a conduit's. */
const COMMITTEE_FILE = /^C\d{8}\.ndjson\.gz$/;

function indexKey(recipient: string, amountCents: number, date: string): string {
  return `${recipient}|${String(amountCents)}|${date}`;
}

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The earmark index of a cycle: one count per `earmarks` element of every conduit's private line
 * under each covered campaign. A line without `earmarks` (written before they existed), or a file
 * that does not read, puts its campaign in `pending`. Held in memory only; nothing is logged but
 * counts of campaigns.
 */
export async function loadConduitEarmarks(
  ctx: RunContext,
  input: { cycle: number; coveredCampaigns: ReadonlySet<string> },
): Promise<ConduitEarmarkIndex> {
  const remaining = new Map<string, number>();
  const pending = new Set<string>();
  const cycle = CycleSchema.parse(input.cycle);
  for (const campaign of [...input.coveredCampaigns].sort(byText)) {
    const recipient = FecCommitteeIdSchema.parse(campaign);
    const prefix = `${MONEY_PREFIXES.txn}${String(cycle)}/${recipient}/`;
    for await (const info of ctx.bucket.list(prefix)) {
      if (!COMMITTEE_FILE.test(info.key.slice(prefix.length))) {
        continue;
      }
      const found = await ctx.bucket.getStream(info.key);
      if (found === null) {
        continue;
      }
      try {
        for await (const line of readNdjsonGz(found.body, PrivateTxnLineSchema)) {
          if (line.earmarks === undefined) {
            pending.add(recipient);
            continue;
          }
          for (const earmark of line.earmarks) {
            const key = indexKey(recipient, earmark.amount_cents, earmark.date);
            remaining.set(key, (remaining.get(key) ?? 0) + 1);
          }
        }
      } catch (error) {
        if (!(error instanceof NdjsonLineError) && !isGzipError(error)) {
          throw error;
        }
        pending.add(recipient);
      }
    }
  }
  ctx.log.info('money.platform_index_loaded', {
    cycle,
    campaigns: input.coveredCampaigns.size,
    campaignsPending: pending.size,
  });
  return { remaining, pending };
}

function isGzipError(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    error.code.startsWith('Z_')
  );
}

export function newPlatformAccumulator(index: ConduitEarmarkIndex): PlatformAccumulator {
  return { index, pairs: new Map() };
}

/**
 * One platform row of the stream. A positive row with a known date whose recipient, amount and
 * date match an earmark still in the index takes that earmark (each earmark matches one row) and
 * counts as matched; every other row, a campaign's negative row included, adds to the remainder.
 */
export function takePlatformRow(
  acc: PlatformAccumulator,
  row: { campaign: string; platform: string; amountCents: number; date: string | null },
): void {
  const pairKey = `${row.campaign}|${row.platform}`;
  let sums = acc.pairs.get(pairKey);
  if (sums === undefined) {
    sums = { remainderCents: 0, remainderRows: 0, matchedRows: 0, matchedCents: 0 };
    acc.pairs.set(pairKey, sums);
  }
  if (row.amountCents > 0 && row.date !== null) {
    const key = indexKey(row.campaign, row.amountCents, row.date);
    const left = acc.index.remaining.get(key) ?? 0;
    if (left > 0) {
      if (left === 1) {
        acc.index.remaining.delete(key);
      } else {
        acc.index.remaining.set(key, left - 1);
      }
      sums.matchedRows += 1;
      sums.matchedCents += row.amountCents;
      return;
    }
  }
  sums.remainderRows += 1;
  sums.remainderCents += row.amountCents;
}

/** The accumulator's sums in campaign, then platform order; the accumulator is emptied. */
export function platformAccumulatorResult(acc: PlatformAccumulator): PlatformAccumulatorResult {
  const totals = [...acc.pairs]
    .map(([key, sums]) => {
      const at = key.indexOf('|');
      return { campaign: key.slice(0, at), platform: key.slice(at + 1), ...sums };
    })
    .sort((a, b) => byText(a.campaign, b.campaign) || byText(a.platform, b.platform));
  acc.pairs.clear();
  return { totals };
}

/**
 * One `PlatformTotal` per (campaign, platform) seen, by the five rule: a pending campaign has no
 * number; a remainder on five or more rows is a total (at or below zero too), with the matched
 * share only when it rests on five or more rows; a remainder on fewer is `small`. Pure.
 */
export function finishPlatformTotals(
  result: PlatformAccumulatorResult,
  cycle: number,
  index: ConduitEarmarkIndex,
): PlatformTotal[] {
  return [...result.totals]
    .sort((a, b) => byText(a.campaign, b.campaign) || byText(a.platform, b.platform))
    .map((pair): PlatformTotal => {
      const base = {
        campaign_committee_id: pair.campaign,
        platform_committee_id: pair.platform,
        cycle,
      };
      if (index.pending.has(pair.campaign)) {
        return {
          ...base,
          status: 'pending_conduit_rows',
          cents: null,
          rows: null,
          matched_rows: null,
          matched_cents: null,
        };
      }
      if (!mayCountPeople(pair.remainderRows)) {
        return {
          ...base,
          status: 'small',
          cents: null,
          rows: null,
          matched_rows: null,
          matched_cents: null,
        };
      }
      const matched = mayCountPeople(pair.matchedRows);
      return {
        ...base,
        status: 'total',
        cents: pair.remainderCents,
        rows: pair.remainderRows,
        matched_rows: matched ? pair.matchedRows : null,
        matched_cents: matched ? pair.matchedCents : null,
      };
    });
}

/** A count for the run report: the number from five, else `under_5`. */
export function countOrUnder5(n: number): number | 'under_5' {
  return mayCountPeople(n) ? n : 'under_5';
}
