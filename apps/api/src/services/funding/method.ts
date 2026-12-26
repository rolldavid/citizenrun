import type { Db, Tx } from '@citizenrun/db';
import {
  categorySplits,
  donorCategoryScheme,
  federalScope,
  filerStatusCounts,
  newestMoneyBundle,
  platforms,
  unreconciledFilers,
} from '@citizenrun/db/records';
import { FilerStatusSchema, roundHalfAwayFromZero } from '@citizenrun/shared';
import type { MoneyMethod } from '@citizenrun/shared';
import {
  MEDIAN_MIN_CAMPAIGNS,
  ROW_FLOOR_CENTS,
  SHORT_LIST_DIRECT_MAX,
  SHORT_LIST_DIRECT_MIN_CENTS,
  SHORT_LIST_SPENDING_MIN_CENTS,
  SMALL_GROUP_MIN,
  TYPE_BREAKDOWN_MIN_BP,
} from '@citizenrun/shared/funding';
import { fundingShown, line } from '@citizenrun/shared/record';
import { methodPlaces } from './places.ts';
import type { FundingReadContext } from './rows.ts';
import { donorCategoriesOf } from './sources.ts';
import { methodTopics } from './topics.ts';

// E-FND-04: the money part of /how-we-count: rule M, the thresholds, the places with and without
// campaign money, the platforms, the committees by status in every period, the committees not shown
// and, while the topic lists are published, every topic's list with its aggregates. No
// per-committee figure by recipients' party exists.

const FEDERAL = 'federal';
const LINES = ['line23', 'spending'] as const;

/** The thresholds, read from the constants of the money logic, never retyped. */
export const METHOD_THRESHOLDS: MoneyMethod['thresholds'] = {
  rowFloorCents: ROW_FLOOR_CENTS,
  smallGroup: SMALL_GROUP_MIN,
  medianMinCampaigns: MEDIAN_MIN_CAMPAIGNS,
  shortListDirectMinCents: SHORT_LIST_DIRECT_MIN_CENTS,
  shortListDirectMax: SHORT_LIST_DIRECT_MAX,
  shortListSpendingMinCents: SHORT_LIST_SPENDING_MIN_CENTS,
  typeBreakdownMinBp: TYPE_BREAKDOWN_MIN_BP,
};

function cents(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
}

/** Rule M's three thresholds as loaded (`money_scopes.rule_m`); null when one is missing. */
function ruleMOf(stored: unknown, cycles: readonly number[]): MoneyMethod['ruleM'] | null {
  if (typeof stored !== 'object' || stored === null) {
    return null;
  }
  const rule = stored as {
    direct_cents?: unknown;
    independent_cents?: unknown;
    earmarked_cents?: unknown;
  };
  const directCents = cents(rule.direct_cents);
  const independentCents = cents(rule.independent_cents);
  const earmarkedCents = cents(rule.earmarked_cents);
  if (directCents === null || independentCents === null || earmarkedCents === null) {
    return null;
  }
  return { directCents, independentCents, earmarkedCents, cycles: [...cycles] };
}

/** The line 23 difference in basis points; null when the summary gives no ratio. */
export function differenceBp(
  summaryCents: number | null,
  itemisedCents: number | null,
): number | null {
  if (summaryCents === null || summaryCents <= 0 || itemisedCents === null) {
    return null;
  }
  return roundHalfAwayFromZero((Math.abs(itemisedCents - summaryCents) * 10_000) / summaryCents);
}

/** E-FND-04: the method page's money part, or `not_found` while Funding does not show. */
export async function buildMoneyMethod(
  tx: Db | Tx,
  ctx: FundingReadContext,
): Promise<MoneyMethod | 'not_found'> {
  if (!fundingShown(ctx, FEDERAL)) {
    return 'not_found';
  }
  // Read before the places: what they keep for a load is worked out after that load is known.
  const loaded = await newestMoneyBundle(tx);
  const [scope, platformRows, counts, topics, schemeRows, splits, places] = await Promise.all([
    federalScope(tx),
    platforms(tx),
    filerStatusCounts(tx),
    methodTopics(tx, ctx),
    donorCategoryScheme(tx),
    categorySplits(tx),
    methodPlaces(tx, ctx, loaded),
  ]);
  const ruleM = scope === null ? null : ruleMOf(scope.ruleM, scope.cycles);
  if (ruleM === null) {
    return 'not_found';
  }
  // Every period with money_filers rows has line 23 rows: its distinct periods, newest first.
  const cycles = [...new Set(counts.map((c) => c.cycle))].sort((a, b) => b - a);
  const counted = new Map(counts.map((c) => [`${String(c.cycle)}|${c.line}|${c.status}`, c.count]));
  const filersByStatus: MoneyMethod['filersByStatus'] = cycles.flatMap((cycle) =>
    LINES.flatMap((which) =>
      FilerStatusSchema.options.map((status) => ({
        cycle,
        line: which,
        status,
        count: counted.get(`${String(cycle)}|${which}|${status}`) ?? 0,
      })),
    ),
  );
  const unreconciled = await unreconciledFilers(tx, cycles);
  return {
    ruleM,
    thresholds: METHOD_THRESHOLDS,
    places,
    platforms: platformRows,
    filersByStatus,
    notShown: unreconciled.map((f) => {
      const difference = differenceBp(f.line23SummaryCents, f.line23ItemisedCents);
      return {
        cycle: f.cycle,
        committee: { key: f.entityKey, name: f.name },
        differenceBp: difference,
        line: line('money.not_shown_item', { committee: f.name, differenceBp: difference }),
      };
    }),
    topics,
    loaded,
    // D-946: the scheme and the split of every scope whose Funding shows.
    donorCategories: donorCategoriesOf(
      schemeRows,
      splits.filter((s) => fundingShown(ctx, s.scope)),
    ),
  };
}
