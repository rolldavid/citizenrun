import type { Db, Tx } from '@citizenrun/db';
import { peopleCycles } from '@citizenrun/db/records';
import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import { defaultPeriod } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { applyRaceRule } from '../funding/race.ts';

// The one Funding pointer of an office page (CTL-112): the same object for every person listed on
// the office page and on every page of its candidates. The only file of the office service that
// reads the feature's tables and logic (CTL-109).

/** The people an office page lists: its current officeholders and every candidate not withdrawn in its upcoming elections. */
async function listedPeople(tx: Db | Tx, officeId: string, today: string): Promise<string[]> {
  // index: officeholders_office, elections_contest_key, candidacies_election
  const rows = await tx.execute<{ person_id: string }>(
    sql`select oh.person_id
        from officeholders oh
        where oh.office_id = ${officeId}::uuid and oh.until is null
        union
        select c.person_id
        from candidacies c
        join elections e on e.id = c.election_id
        join people p on p.id = c.person_id
        where e.office_id = ${officeId}::uuid
          and e.retired_at is null
          and e.election_date >= ${today}::date
          and c.status <> 'withdrawn'
          and not p.roster_only`,
    'objects',
  );
  return rows.map((row) => row.person_id);
}

/** The covered default period of one person's cycles, or null. */
function coveredDefault(cycles: readonly MoneyPersonCycleRow[]): number | null {
  const { defaultCycle } = defaultPeriod(
    cycles.map((c) => ({ cycle: c.cycle, campaignReported: c.campaignReportFiled })),
  );
  const chosen = cycles.find((c) => c.cycle === defaultCycle);
  return chosen?.coverage === 'covered' ? chosen.cycle : null;
}

/**
 * The pointer every person listed on a federal office's page carries: null unless Funding shows
 * and the office is federal; else `cycle`, the covered default period every listed person shares,
 * or null when any has none or two differ. `today` is the office's local date, as E-OFF-02 reads it.
 */
export async function officeFundingPointer(
  tx: Db | Tx,
  ctx: RecordContext,
  office: { id: string; level: string; today: string },
): Promise<{ cycle: number | null } | null> {
  if (!fundingShown(ctx, 'federal') || office.level !== 'federal') {
    return null;
  }
  const personIds = await listedPeople(tx, office.id, office.today);
  if (personIds.length === 0) {
    return { cycle: null };
  }
  const cycles = await applyRaceRule(tx, await peopleCycles(tx, personIds, 'federal'));
  const byPerson = new Map<string, MoneyPersonCycleRow[]>();
  for (const row of cycles) {
    byPerson.set(row.personId, [...(byPerson.get(row.personId) ?? []), row]);
  }
  const shared = new Set(personIds.map((id) => coveredDefault(byPerson.get(id) ?? [])));
  const [only] = shared;
  return { cycle: shared.size === 1 && only !== undefined ? only : null };
}
