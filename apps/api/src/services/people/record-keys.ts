import type { Db, Tx } from '@citizenrun/db';
import { issueFamilies, personCycles } from '@citizenrun/db/records';
import type { FamilyRow } from '@citizenrun/db/records';
import type { PersonDetail } from '@citizenrun/shared';
import { defaultPeriod } from '@citizenrun/shared/funding';
import { bodyStageShown, DIRECTION_LINE_MIN, fundingShown } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { applyRaceRule } from '../funding/race.ts';
import { answeredScope, personMoneyScopes } from '../funding/scopes.ts';
import { loadShownClaims } from '../records/claims.ts';
import type { ShownClaim } from '../records/claims.ts';
import type { RecordSection } from '../records/section-gate.ts';
import { recordSectionsOf } from '../records/section-gate.ts';

// The keys the records and funding feature adds to the person read (PersonDetail.record and
// PersonDetail.funding, D-575). With the office pointers, the only files of the person and office
// services that read the feature's tables and logic (CTL-109).

/**
 * `PersonDetail.funding`: null while Funding does not show; else the default period of the
 * person's default money scope (federal first, else the first state scope, else the first local
 * scope) when it is covered.
 */
export async function personFunding(
  tx: Db | Tx,
  ctx: RecordContext,
  personId: string,
): Promise<{ cycle: number | null } | null> {
  if (!fundingShown(ctx, 'federal')) {
    return null;
  }
  const scope = answeredScope(await personMoneyScopes(tx, ctx, personId), null);
  const cycles = await applyRaceRule(tx, await personCycles(tx, personId, scope));
  const { defaultCycle } = defaultPeriod(
    cycles.map((c) => ({ cycle: c.cycle, campaignReported: c.campaignReportFiled })),
  );
  const chosen = cycles.find((c) => c.cycle === defaultCycle);
  return { cycle: chosen?.coverage === 'covered' ? chosen.cycle : null };
}

/** The ids of a section's current seat bodies that are shown `directed`. */
export function directedBodyIds(ctx: RecordContext, section: RecordSection): string[] {
  return section.bodies.filter((body) => bodyStageShown(ctx, body) === 'directed').map((b) => b.id);
}

/** What a person's shown `votes` claims count, after the holds and overrides in force. */
export type ShownCounts = {
  /** The distinct roll calls still counted. */
  countedVotes: number;
  /** Each issue with a shown `votes` claim, and the largest count of its families. */
  issueCounts: ReadonlyMap<string, number>;
};

/**
 * The counts of each person's shown claims in the person's `directed` bodies, by person id: one
 * rubric read and loadShownClaims' four statements, whatever the number of people. A person with
 * no directed body is absent.
 */
export async function shownCountsOf(
  tx: Db | Tx,
  ctx: RecordContext,
  sections: ReadonlyMap<string, RecordSection>,
): Promise<Map<string, ShownCounts>> {
  const people = [...sections.values()].flatMap((section) => {
    const bodyIds = directedBodyIds(ctx, section);
    return bodyIds.length === 0
      ? []
      : [{ personId: section.person.id, personKey: section.person.key, bodyIds }];
  });
  const counts = new Map<string, ShownCounts>();
  if (people.length === 0) {
    return counts;
  }
  const families = new Map<string, FamilyRow>();
  for (const family of await issueFamilies(tx)) {
    families.set(family.id, family);
  }
  const shown = await loadShownClaims(tx, people, families);
  for (const { personId } of people) {
    counts.set(personId, countsOf(shown.get(personId) ?? []));
  }
  return counts;
}

function countsOf(claims: readonly ShownClaim[]): ShownCounts {
  const rollCalls = new Set<string>();
  const issueCounts = new Map<string, number>();
  for (const { claim, recomputed, countedRollCallKeys } of claims) {
    if (claim.kind !== 'votes') {
      continue;
    }
    countedRollCallKeys.forEach((key) => rollCalls.add(key));
    const mCounted = recomputed.counts.mCounted;
    issueCounts.set(claim.issueId, Math.max(issueCounts.get(claim.issueId) ?? 0, mCounted));
  }
  return { countedVotes: rollCalls.size, issueCounts };
}

/**
 * `PersonDetail.record`: null when the Record section does not show for the person. The counts
 * are null unless a current seat body is shown `directed`; then the distinct roll calls counted and
 * the issues with a family of at least three counted votes, after holds. `given` are the person's
 * sections when the caller has read them.
 */
export async function personRecordKey(
  tx: Db | Tx,
  ctx: RecordContext,
  personId: string,
  given?: ReadonlyMap<string, RecordSection>,
): Promise<PersonDetail['record']> {
  const sections = given ?? (await recordSectionsOf(tx, ctx, [personId]));
  const section = sections.get(personId);
  if (section === undefined) {
    return null;
  }
  const counts = (await shownCountsOf(tx, ctx, sections)).get(personId);
  if (counts === undefined) {
    return { coverage: section.coverage, countedVotes: null, topicsWithCounts: null };
  }
  // Three counted votes is where a family's direction lines start (L-claim-rule).
  const topicsWithCounts = [...counts.issueCounts.values()].filter(
    (mCounted) => mCounted >= DIRECTION_LINE_MIN,
  ).length;
  return { coverage: section.coverage, countedVotes: counts.countedVotes, topicsWithCounts };
}
