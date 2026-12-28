import type { Db, Tx } from '@citizenrun/db';
import { officeJurisdictionNames, peopleCyclesInScopes } from '@citizenrun/db/records';
import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { TrackRecordFunding } from '@citizenrun/shared';
import { giftFigures, smallDonorFigures } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { loadDisputedPeriods, withShownFigures } from './disputed.ts';
import { campaignsTogetherOf, coverageOf } from './figures.ts';
import { compareHistory } from './history.ts';
import { applyRaceRule } from './race.ts';
import { levelOf } from './scopes.ts';

// The money half of a listed person's track record (D-1117): one rule and one shape for every
// person (INV-76).

const FEDERAL = 'federal';
const NOT_KNOWN: TrackRecordFunding = { status: 'not_known', period: null };
const OFF: TrackRecordFunding = { status: 'off', period: null };

/** The newest period the campaign has reported on, over all levels. */
function newestReported(cycles: readonly MoneyPersonCycleRow[]): MoneyPersonCycleRow | undefined {
  return cycles.filter((c) => c.campaignReportFiled).sort(compareHistory)[0];
}

/**
 * One person's money from their periods over all levels. The period is the newest the campaign has
 * reported on. When that period has no total to show, or two that disagree, the answer is not
 * known: an older period never stands in for it. A period whose campaign link is in dispute has none.
 */
export function trackFundingOf(
  cycles: readonly MoneyPersonCycleRow[],
  /** The government each local campaign's office is of, by the office's id. */
  places: ReadonlyMap<string, string> = new Map(),
): TrackRecordFunding {
  const pc = newestReported(cycles);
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
      // A state is named by its scope; a local scope's code names nothing a reader knows.
      scopeName:
        levelOf(pc.scope) === 'local' && pc.officeId !== null
          ? (places.get(pc.officeId) ?? null)
          : null,
      cycle: pc.cycle,
      from: pc.windowFrom,
      to: pc.windowTo,
      through: pc.through,
      campaignsTogether: campaignsTogetherOf(pc),
      raisedCents: pc.totalReceiptsCents,
      smallDonorShareBp: smallDonorFigures(pc)?.shareBp ?? null,
      giftCount: gifts?.giftCount ?? null,
      averageGiftCents: gifts?.averageCents ?? null,
    },
  };
}

/**
 * Each listed person's money, by person id (every id given has an entry): `off` for everyone while
 * `funding_on` is off, with no statement, and for a person whose newest reported period is kept
 * back: its campaign link is under a hold, or its source is not switched on. Three statements
 * whatever the number of people and levels, and one more where anyone's newest campaign was a local
 * one.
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
  const federal = fundingShown(ctx, FEDERAL);
  const scopes = [...ctx.moneyScopes.keys()];
  const byPerson = new Map<string, MoneyPersonCycleRow[]>();
  const [stored, disputed] = await Promise.all([
    peopleCyclesInScopes(tx, personIds, scopes),
    loadDisputedPeriods(tx, { personIds, scopes }),
  ]);
  const keptBack = new Map<string, MoneyPersonCycleRow[]>();
  for (const row of stored) {
    if (!federal || !fundingShown(ctx, row.scope)) {
      keptBack.set(row.personId, [...(keptBack.get(row.personId) ?? []), row]);
    }
  }
  const shown = stored.filter((row) => federal && fundingShown(ctx, row.scope));
  for (const row of withShownFigures(await applyRaceRule(tx, shown), disputed)) {
    byPerson.set(row.personId, [...(byPerson.get(row.personId) ?? []), row]);
  }
  const localOffices = [...byPerson.values()].flatMap((cycles) => {
    const pc = newestReported(cycles);
    return pc !== undefined && pc.officeId !== null && levelOf(pc.scope) === 'local'
      ? [pc.officeId]
      : [];
  });
  const places = await officeJurisdictionNames(tx, localOffices);
  return new Map(
    personIds.map((id): [string, TrackRecordFunding] => {
      const funding = trackFundingOf(byPerson.get(id) ?? [], places);
      if (funding.status === 'known') {
        return [id, funding];
      }
      const newest = newestReported(byPerson.get(id) ?? []);
      const unsaid =
        newestReported(keptBack.get(id) ?? []) !== undefined ||
        (newest !== undefined && disputed.held(newest));
      return [id, unsaid ? OFF : funding];
    }),
  );
}
