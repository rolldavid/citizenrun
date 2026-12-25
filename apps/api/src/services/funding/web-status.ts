import type { Db, Tx } from '@citizenrun/db';
import { personCycles } from '@citizenrun/db/records';
import { personFundingLine } from '@citizenrun/shared';
import type { CommitteeDetail, FundingFigure, PersonMoney, TFunction } from '@citizenrun/shared';
import { fundingShown, line } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import type { Deps } from '../../deps.ts';
import { resolveRecordContext, topicListsPublished } from '../records/context.ts';
import { headText } from '../records/web-status.ts';
import { committeeWithPage } from './committee.ts';
import { loadDisputedPeriods, withoutDisputedFigures } from './disputed.ts';
import { coverageOf } from './figures.ts';
import { windowOfCycles } from './person-money.ts';
import { applyRaceRule } from './race.ts';
import { answeredScope, personMoneyScopes } from './scopes.ts';

const FEDERAL = 'federal';

// What the web shells read of Funding (E-RWEB-01 to E-RWEB-04, and the head of E-WEB-16).

/** True while Funding shows: `funding_on` on and the federal money scope loaded. */
export async function fundingVisible(deps: Deps, now: Date): Promise<boolean> {
  return fundingShown(await resolveRecordContext(deps, now), FEDERAL);
}

/** The name a committee's page shows, or null when that page does not exist (E-FND-03's gates). */
export async function committeePageName(
  deps: Deps,
  now: Date,
  fecId: string,
): Promise<string | null> {
  const ctx = await resolveRecordContext(deps, now);
  if (!fundingShown(ctx, FEDERAL)) {
    return null;
  }
  const entity = await committeeWithPage(deps.db, fecId, topicListsPublished(ctx));
  return entity === null ? null : (entity.displayName ?? entity.nameAsFiled);
}

/**
 * The total of the period a person's Funding opens on, as that section reads it: the default scope,
 * a pending race pending for all, no figure of a disputed period. Null when it is not known.
 */
async function personFundingFigure(
  tx: Db | Tx,
  ctx: RecordContext,
  personId: string,
): Promise<FundingFigure | null> {
  const scope = answeredScope(await personMoneyScopes(tx, ctx, personId), null);
  if (!fundingShown(ctx, FEDERAL) || !fundingShown(ctx, scope)) {
    return null;
  }
  const [stored, disputed] = await Promise.all([
    personCycles(tx, personId, scope),
    loadDisputedPeriods(tx, { personIds: [personId], scopes: [scope] }),
  ]);
  const cycles = withoutDisputedFigures(await applyRaceRule(tx, stored), disputed);
  const { defaultCycle } = windowOfCycles(cycles);
  const lead = cycles.find((c) => c.cycle === defaultCycle);
  if (lead === undefined || coverageOf(lead.coverage) !== 'covered') {
    return null;
  }
  const cents = lead.totalReceiptsCents;
  if (cents === null) {
    return null;
  }
  if (scope === FEDERAL) {
    return { cents, cycle: lead.cycle };
  }
  // A state's or a place's total stands with the days it was filed for, or not at all.
  return lead.windowFrom === null || lead.windowTo === null || cents <= 0
    ? null
    : { cents, from: lead.windowFrom, to: lead.windowTo };
}

/** The person's funding line of a page head, or null when Funding does not show or no total is known. */
export async function personFundingHeadLine(
  deps: Deps,
  now: Date,
  personId: string,
  t: TFunction,
): Promise<string | null> {
  const figure = await personFundingFigure(
    deps.db,
    await resolveRecordContext(deps, now),
    personId,
  );
  return figure === null ? null : personFundingLine(figure, t);
}

/** What a funding page says where no total is known: its period's own reason, else that it is not known. */
export function fundingGapLine(money: PersonMoney, t: TFunction): string | null {
  const lead = money.periods.find((period) => period.cycle === money.defaultCycle);
  const reason = lead?.coverageLine ?? money.coverageLine ?? line('money.total_not_known', {});
  return headText(reason, t);
}

/** The receipts of a committee's newest period that its page states, with the period; else null. */
export function committeeReceipts(
  detail: CommitteeDetail,
): { cents: number; cycle: number } | null {
  for (const { line: fact } of detail.facts) {
    const { receiptsCents, cycle } = fact.values;
    if (
      fact.template === 'money.receipts_mix' &&
      typeof receiptsCents === 'number' &&
      typeof cycle === 'number'
    ) {
      return { cents: receiptsCents, cycle };
    }
  }
  return null;
}
