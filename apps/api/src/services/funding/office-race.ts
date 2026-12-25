import type { Db, Tx } from '@citizenrun/db';
import type { RaceOutsideMoney } from '@citizenrun/shared';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { listRaceCandidates } from '../offices/list-candidates.ts';
import { federalElectionUrl, raceOutsideMoney } from './race-outside.ts';

const FEDERAL = 'federal';

/** The most people one race reads; past it `counted` says how many the totals are of. */
const RACE_CANDIDATES_MAX = 200;

/** The key of the district an office is elected from. */
async function districtKeyOf(tx: Db | Tx, officeId: string): Promise<string | null> {
  // index: offices_pkey, districts_pkey
  const rows = await tx.execute<{ key: string }>(
    sql`select d.source_key as key
        from offices o join districts d on d.id = o.district_id
        where o.id = ${officeId}::uuid`,
    'objects',
  );
  return rows[0]?.key ?? null;
}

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
  const [{ election, candidates, unread }, districtKey] = fundingShown(ctx, scope)
    ? await Promise.all([
        listRaceCandidates(tx, {
          officeId: office.id,
          today: input.today,
          limit: RACE_CANDIDATES_MAX,
        }),
        scope === FEDERAL ? districtKeyOf(tx, office.id) : null,
      ])
    : [{ election: null, candidates: [], unread: 0 }, null];
  return raceOutsideMoney(tx, ctx, {
    scope,
    election:
      election === null
        ? null
        : { ...election, officeId: office.id, officeTypeId: office.officeTypeId },
    candidates,
    unread,
    federalUrl:
      election === null
        ? null
        : federalElectionUrl({
            officeTypeId: office.officeTypeId,
            state: office.state,
            districtKey,
            date: election.date,
          }),
  });
}
