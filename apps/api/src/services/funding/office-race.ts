import type { Db, Tx } from '@citizenrun/db';
import type { RaceOutsideMoney } from '@citizenrun/shared';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { listRaceCandidates } from '../offices/list-candidates.ts';
import { raceOutsideMoney } from './race-outside.ts';

const FEDERAL = 'federal';

/** The most people one race reads; past it `counted` says how many the totals are of. */
const RACE_CANDIDATES_MAX = 200;

/**
 * The outside spending an office page carries (D-1117): of everyone in the race, not only of the
 * candidates the page lists. A federal office reads the federal scope and any other its state's, as
 * its Funding pointer does. The race is not read while nothing of it can show.
 */
export async function officeRaceOutside(
  tx: Db | Tx,
  ctx: RecordContext,
  input: {
    office: { id: string; officeTypeId: string; level: string; state: string };
    today: string;
  },
): Promise<RaceOutsideMoney> {
  const { office } = input;
  const scope = office.level === FEDERAL ? FEDERAL : office.state;
  const { election, candidates, unread } = fundingShown(ctx, scope)
    ? await listRaceCandidates(tx, {
        officeId: office.id,
        today: input.today,
        limit: RACE_CANDIDATES_MAX,
      })
    : { election: null, candidates: [], unread: 0 };
  return raceOutsideMoney(tx, ctx, {
    scope,
    election:
      election === null
        ? null
        : { ...election, officeId: office.id, officeTypeId: office.officeTypeId },
    candidates,
    unread,
  });
}
