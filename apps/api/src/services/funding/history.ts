import type { Db, Tx } from '@citizenrun/db';
import { moneyScopeRows, officeNamesByIds } from '@citizenrun/db/records';
import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { MoneyHistoryEntry, MoneyScopeView } from '@citizenrun/shared';
import type { SourceCredit } from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';
import {
  coverageFieldsOf,
  giftsOf,
  hasSeveralCampaigns,
  periodSourceUrl,
  smallDonorsOf,
} from './figures.ts';
import { noneKeysOf, outsideCheckedOf, outsideNoneLine, shownOutside } from './outside.ts';
import type { OutsideSpending } from './outside.ts';
import { factsOf, levelOf } from './scopes.ts';
import type { ScopeFacts } from './scopes.ts';

// `PersonMoney.history` (D-1117): one short entry for every stored period of every shown scope,
// each from its own row alone. Nothing is summed over periods and nothing is filled in.

const FEDERAL = 'federal';
const LEVELS: readonly MoneyScopeView['level'][] = ['federal', 'state', 'local'];

/** What the entries read beside the periods. */
export type HistoryFacts = {
  scopes: ReadonlyMap<string, ScopeFacts>;
  offices: ReadonlyMap<string, { id: string; title: string; slug: string }>;
};

/** The scopes and offices of a person's periods: two statements whatever their number. */
export async function readHistoryFacts(
  tx: Db | Tx,
  cycles: readonly MoneyPersonCycleRow[],
  credits?: readonly SourceCredit[],
): Promise<HistoryFacts> {
  const [rows, offices] = await Promise.all([
    moneyScopeRows(
      tx,
      cycles.map((c) => c.scope),
    ),
    officeNamesByIds(
      tx,
      cycles.flatMap((c) => (c.officeId === null ? [] : [c.officeId])),
    ),
  ]);
  return {
    scopes: new Map([...rows].map(([scope, row]) => [scope, factsOf(row, credits)])),
    offices,
  };
}

function text(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Newest period first; two of one period by level, federal first, then by scope. */
export function compareHistory(
  a: { cycle: number; scope: string },
  b: { cycle: number; scope: string },
): number {
  return (
    b.cycle - a.cycle ||
    LEVELS.indexOf(levelOf(a.scope)) - LEVELS.indexOf(levelOf(b.scope)) ||
    text(a.scope, b.scope)
  );
}

/** The history of a person's periods, after the race rule, newest first. */
export function historyOf(
  person: { id: string; key: string; name: string },
  cycles: readonly MoneyPersonCycleRow[],
  views: readonly MoneyScopeView[],
  facts: HistoryFacts,
  spending: OutsideSpending,
): MoneyHistoryEntry[] {
  return [...cycles].sort(compareHistory).map((pc): MoneyHistoryEntry => {
    const scope = facts.scopes.get(pc.scope) ?? null;
    const { coverage, coverageLine, coverageUrl } = coverageFieldsOf(pc, person.name);
    const covered = coverage === 'covered';
    const outside = shownOutside(spending, pc, coverage);
    const spendingThrough =
      scope?.periods.find((period) => period.cycle === pc.cycle)?.spendingThrough ?? null;
    const gifts = covered ? giftsOf(pc, null) : null;
    const small = covered ? smallDonorsOf(pc) : null;
    const raisedCents = covered ? pc.totalReceiptsCents : null;
    const noneKey =
      pc.scope === FEDERAL
        ? (noneKeysOf(person.key, [pc.cycle]).get(`${String(pc.cycle)}|ie_none`) ?? null)
        : null;
    return {
      scope: pc.scope,
      level: levelOf(pc.scope),
      scopeName: views.find((view) => view.scope === pc.scope)?.name ?? null,
      cycle: pc.cycle,
      from: pc.windowFrom,
      to: pc.windowTo,
      through: pc.through,
      role: pc.role === 'candidate' || pc.role === 'both' ? pc.role : 'officeholder',
      office: pc.officeId === null ? null : (facts.offices.get(pc.officeId) ?? null),
      coverage,
      coverageLine,
      coverageUrl,
      raisedCents,
      raisedNotKnown: covered && raisedCents === null ? line('money.total_not_known', {}) : null,
      totalsConflict: covered && pc.totalsAgreement === 'conflict',
      severalCampaigns: hasSeveralCampaigns(pc),
      smallDonors:
        small === null
          ? null
          : { cents: small.cents, baseCents: small.baseCents, shareBp: small.shareBp },
      gifts:
        gifts === null
          ? null
          : {
              giftCount: gifts.giftCount,
              averageCents: gifts.averageCents,
              covered: gifts.lines.covered,
            },
      outside: outside.totals,
      outsideChecked: outsideCheckedOf(coverage, spendingThrough, outside),
      outsideNone: outsideNoneLine(
        {
          scope: pc.scope,
          coverage,
          spendingThrough,
          outside,
          noneKey,
        },
        person.name,
        spending.changes,
      ),
      sourceUrl: periodSourceUrl(pc, scope?.stateSiteUrl),
    };
  });
}
