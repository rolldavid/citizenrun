import type { Db, Tx } from '@citizenrun/db';
import { peopleCyclesInScopes } from '@citizenrun/db/records';
import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { TrackRecordFunding } from '@citizenrun/shared';
import { giftFigures, smallDonorFigures } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { loadDisputedPeriods, withoutDisputedFigures } from './disputed.ts';
import { coverageOf } from './figures.ts';
import { compareHistory } from './history.ts';
import { applyRaceRule } from './race.ts';
import { levelOf } from './scopes.ts';

// The money half of a listed person's track record (D-1117): one rule and one shape for every
// person (INV-76).

const FEDERAL = 'federal';
const NOT_KNOWN: TrackRecordFunding = { status: 'not_known', period: null };
const OFF: TrackRecordFunding = { status: 'off', period: null };

/**
 * One person's money from their periods over all levels. The period is the newest the campaign has
 * reported on. When that period has no total to show, or two that disagree, the answer is not
 * known: an older period never stands in for it. A period whose campaign link is in dispute has none.
 */
export function trackFundingOf(cycles: readonly MoneyPersonCycleRow[]): TrackRecordFunding {
  const [pc] = cycles.filter((c) => c.campaignReportFiled).sort(compareHistory);
  if (
    pc === undefined ||
    coverageOf(pc.coverage) !== 'covered' ||
    pc.totalReceiptsCents === null ||
    pc.totalsAgreement === 'conflict'
  ) {
    return NOT_KNOWN;
  }
  const gifts = giftFigures(pc);
  return {
    status: 'known',
    period: {
      scope: pc.scope,
      level: levelOf(pc.scope),
      cycle: pc.cycle,
      from: pc.windowFrom,
      to: pc.windowTo,
      through: pc.through,
      raisedCents: pc.totalReceiptsCents,
      smallDonorShareBp: smallDonorFigures(pc)?.shareBp ?? null,
      giftCount: gifts?.giftCount ?? null,
      averageGiftCents: gifts?.averageCents ?? null,
    },
  };
}

/**
 * Each listed person's money, by person id (every id given has an entry): `off` for everyone while
 * `funding_on` is off, with no statement. Three statements whatever the number of people and levels.
 */
export async function trackRecordFunding(
  tx: Db | Tx,
  ctx: RecordContext,
  personIds: readonly string[],
): Promise<Map<string, TrackRecordFunding>> {
  if (!ctx.switches.fundingOn) {
    return new Map(personIds.map((id) => [id, OFF]));
  }
  // The Funding section shows for nobody until the federal scope is loaded.
  const scopes = fundingShown(ctx, FEDERAL)
    ? [...ctx.moneyScopes.keys()].filter((scope) => fundingShown(ctx, scope))
    : [];
  const byPerson = new Map<string, MoneyPersonCycleRow[]>();
  const [stored, disputed] = await Promise.all([
    peopleCyclesInScopes(tx, personIds, scopes),
    loadDisputedPeriods(tx, { personIds, scopes }),
  ]);
  for (const row of withoutDisputedFigures(await applyRaceRule(tx, stored), disputed)) {
    byPerson.set(row.personId, [...(byPerson.get(row.personId) ?? []), row]);
  }
  return new Map(personIds.map((id) => [id, trackFundingOf(byPerson.get(id) ?? [])]));
}
