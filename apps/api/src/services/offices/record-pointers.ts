import { electionStandsAloneSql, endedTermSql, personTakenDown } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { peopleCycles } from '@citizenrun/db/records';
import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import { defaultPeriod } from '@citizenrun/shared/funding';
import { fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { applyRaceRule } from '../funding/race.ts';
import { shownCountsOf } from '../people/record-keys.ts';
import { recordSectionsOf } from '../records/section-gate.ts';
import type { RecordSection } from '../records/section-gate.ts';

// The two pointers of an office page: the one Funding pointer every person listed shares
// (CTL-112), and each person's Record pointer (PC12C-12). With the person keys, the only files of
// the office and person services that read the feature's tables and logic (CTL-109).

/** The people an office page lists: the officeholders it still names (D-1111) and every candidate not withdrawn in its upcoming elections. */
async function listedPeople(tx: Db | Tx, officeId: string, today: string): Promise<string[]> {
  const { shown } = endedTermSql('oh', sql`${today}::date`);
  // index: officeholders_office, elections_contest_key, candidacies_election
  const rows = await tx.execute<{ person_id: string }>(
    sql`select oh.person_id
        from officeholders oh
        where oh.office_id = ${officeId}::uuid and oh.until is null and ${shown}
          and not ${personTakenDown(sql`oh.person_id`)}
        union
        select c.person_id
        from candidacies c
        join elections e on e.id = c.election_id
        join people p on p.id = c.person_id
        where e.office_id = ${officeId}::uuid
          and e.retired_at is null
          and e.election_date >= ${today}::date
          and ${electionStandsAloneSql('e')}
          and c.status <> 'withdrawn'
          and not p.roster_only
          and not ${personTakenDown(sql`c.person_id`)}`,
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

/** The money scope of a non-federal office: its state, read by primary key; null when absent. */
async function officeState(tx: Db | Tx, officeId: string): Promise<string | null> {
  // index: offices_pkey
  const [row] = await tx.execute<{ state: string }>(
    sql`select state from offices where id = ${officeId}::uuid`,
    'objects',
  );
  return row?.state ?? null;
}

/**
 * The pointer every person listed on an office's page carries, decided once for the office
 * (CTL-112): null unless Funding shows for the office's money scope; for a federal office the
 * federal scope; for any other office its state's scope, and only when a listed person has a
 * person-cycle of that office there. `cycle` is the covered default period every listed person
 * shares, or null when any has none or two differ. `today` is the office's local date, as E-OFF-02
 * reads it. A fixed number of statements whatever the number of people.
 */
export async function officeFundingPointer(
  tx: Db | Tx,
  ctx: RecordContext,
  office: { id: string; level: string; today: string },
): Promise<{ cycle: number | null } | null> {
  if (!fundingShown(ctx, 'federal')) {
    return null;
  }
  const federal = office.level === 'federal';
  const scope = federal ? 'federal' : await officeState(tx, office.id);
  if (scope === null || !fundingShown(ctx, scope)) {
    return null;
  }
  const personIds = await listedPeople(tx, office.id, office.today);
  if (personIds.length === 0) {
    return federal ? { cycle: null } : null;
  }
  const cycles = await applyRaceRule(tx, await peopleCycles(tx, personIds, scope));
  // A state scope covers the office when any listed person has a person-cycle of this office there.
  if (!federal && !cycles.some((row) => row.officeId === office.id)) {
    return null;
  }
  const byPerson = new Map<string, MoneyPersonCycleRow[]>();
  for (const row of cycles) {
    byPerson.set(row.personId, [...(byPerson.get(row.personId) ?? []), row]);
  }
  const shared = new Set(personIds.map((id) => coveredDefault(byPerson.get(id) ?? [])));
  const [only] = shared;
  return { cycle: shared.size === 1 && only !== undefined ? only : null };
}

export type RecordPointerValue = { countedVotes: number; issuesCounted: number | null };

/** The viewer's picked issues; none for a logged-out viewer, with no statement. */
async function viewerPicks(tx: Db | Tx, viewerId: string | null): Promise<Set<string>> {
  if (viewerId === null) {
    return new Set();
  }
  // index: user_issues_pkey
  const rows = await tx.execute<{ issue_id: string }>(
    sql`select issue_id from user_issues where user_id = ${viewerId}::uuid`,
    'objects',
  );
  return new Set(rows.map((row) => row.issue_id));
}

/**
 * Each listed person's Record pointer, by person id (every id given has an entry). Non-null only
 * for a person whose current seat body is shown `directed`: the distinct roll calls counted, and
 * the number of the viewer's picked issues on which the person has a counted family, null when the
 * viewer has no pick. `sections` are the people's Record sections when the caller has read them. A
 * fixed number of statements whatever the number of people.
 */
export async function officeRecordPointers(
  tx: Db | Tx,
  ctx: RecordContext,
  input: {
    personIds: readonly string[];
    viewerId: string | null;
    sections?: ReadonlyMap<string, RecordSection>;
  },
): Promise<Map<string, RecordPointerValue | null>> {
  const pointers = new Map<string, RecordPointerValue | null>(
    input.personIds.map((id) => [id, null]),
  );
  const sections = input.sections ?? (await recordSectionsOf(tx, ctx, input.personIds));
  const counts = await shownCountsOf(tx, ctx, sections);
  if (counts.size === 0) {
    return pointers;
  }
  const picks = await viewerPicks(tx, input.viewerId);
  for (const [personId, shown] of counts) {
    const issuesCounted =
      picks.size === 0
        ? null
        : [...picks].filter((issueId) => (shown.issueCounts.get(issueId) ?? 0) >= 1).length;
    pointers.set(personId, { countedVotes: shown.countedVotes, issuesCounted });
  }
  return pointers;
}
