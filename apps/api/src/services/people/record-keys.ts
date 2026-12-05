import type { Db, Tx } from '@citizenrun/db';
import { personCycles } from '@citizenrun/db/records';
import { defaultPeriod } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { applyRaceRule } from '../funding/race.ts';

// The keys the records and funding feature adds to the person read (PersonDetail.funding, D-575).
// The only file of the person service that reads the feature's tables and logic (CTL-109).

/** `PersonDetail.funding`: null while Funding does not show; else the default period when it is covered. */
export async function personFunding(
  tx: Db | Tx,
  ctx: RecordContext,
  personId: string,
): Promise<{ cycle: number | null } | null> {
  if (!fundingShown(ctx, 'federal')) {
    return null;
  }
  const cycles = await applyRaceRule(tx, await personCycles(tx, personId, 'federal'));
  const { defaultCycle } = defaultPeriod(
    cycles.map((c) => ({ cycle: c.cycle, campaignReported: c.campaignReportFiled })),
  );
  const chosen = cycles.find((c) => c.cycle === defaultCycle);
  return { cycle: chosen?.coverage === 'covered' ? chosen.cycle : null };
}
