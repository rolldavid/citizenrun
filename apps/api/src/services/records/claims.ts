import type { Db, Tx } from '@citizenrun/db';
import { claimsWithEvidence } from '@citizenrun/db/records';
import type { ClaimRow, EvidenceRow, FamilyRow } from '@citizenrun/db/records';
import { personClaimsKey, recomputeClaim } from '@citizenrun/shared/record';
import type { EvidenceVote, ReadTimeChanges, RecomputedClaim } from '@citizenrun/shared/record';
import { loadRecordChanges } from './read-changes.ts';

// The claims as shown (L-record-recompute, INV-71): each claim's counts recomputed on every read
// from its counted evidence minus the holds and overrides in force. A read-time change only drops a
// vote, flips its direction or turns it into an absence; it never adds one (PC12C-18).

export type ShownClaim = {
  claim: ClaimRow;
  family: FamilyRow;
  recomputed: RecomputedClaim;
  /** The roll calls still counted after the changes; `[]` for a sponsorship claim. */
  countedRollCallKeys: string[];
};

/**
 * The counted votes left after the changes, as L-record-recompute step 2 leaves them: a vote on a
 * held measure or a held member vote is dropped; a member-vote override drops it (`withdraw`, or a
 * `set` to an option other than yes or no) or replaces the vote; a label override drops it
 * (`withdraw`, `set` with no direction, mixed or another family) or sets its direction. A held
 * claim, by its key or `<person key>|*`, leaves nothing.
 */
export function remainingCountedVotes(
  evidence: readonly EvidenceVote[],
  changes: ReadTimeChanges,
  claim: { key: string; personKey: string; familyKey: string },
): EvidenceVote[] {
  if (
    changes.heldClaims.has(claim.key) ||
    changes.heldClaims.has(personClaimsKey(claim.personKey))
  ) {
    return [];
  }
  const remaining: EvidenceVote[] = [];
  for (const vote of evidence) {
    if (
      changes.heldMeasures.has(vote.measureKey) ||
      changes.heldMemberVotes.has(vote.memberVoteKey)
    ) {
      continue;
    }
    let kept: EvidenceVote = { ...vote };
    const voteOverride = changes.voteOverrides.get(vote.memberVoteKey);
    if (voteOverride !== undefined) {
      if (voteOverride.action === 'withdraw') {
        continue;
      }
      if (voteOverride.option !== 'yes' && voteOverride.option !== 'no') {
        continue;
      }
      kept = { ...kept, vote: voteOverride.option };
    }
    const labelOverride = changes.labelOverrides.get(vote.measureKey);
    if (labelOverride !== undefined) {
      if (labelOverride.action === 'withdraw') {
        continue;
      }
      if (
        labelOverride.yesMeans === null ||
        labelOverride.clean === 'mixed' ||
        labelOverride.familyId !== claim.familyKey
      ) {
        continue;
      }
      kept = { ...kept, yesMeans: labelOverride.yesMeans };
    }
    remaining.push(kept);
  }
  return remaining;
}

/** The counted evidence of a claim as votes; a row that is not counted or lacks a fact is left out. */
function evidenceVotes(claim: ClaimRow, evidence: readonly EvidenceRow[]): EvidenceVote[] {
  const votes: EvidenceVote[] = [];
  for (const row of evidence) {
    if (!row.counted || row.yesMeans === null || row.measureKey === null) {
      continue;
    }
    if (row.type === 'roll_call') {
      if (
        row.rollCallKey === null ||
        row.voteDate === null ||
        (row.vote !== 'yes' && row.vote !== 'no')
      ) {
        continue;
      }
      votes.push({
        rollCallKey: row.rollCallKey,
        measureKey: row.measureKey,
        date: row.voteDate,
        vote: row.vote,
        yesMeans: row.yesMeans,
        fastTrack: row.rollCallKind === 'fast_track',
        bodyPassed: row.passed === true,
        memberVoteKey: `${row.rollCallKey}|${claim.personKey}`,
      });
    } else if (row.type === 'measure') {
      // A sponsored measure has no roll call: it counts as a yes on the claim's first day.
      votes.push({
        rollCallKey: row.measureKey,
        measureKey: row.measureKey,
        date: claim.windowFrom,
        vote: 'yes',
        yesMeans: row.yesMeans,
        fastTrack: false,
        bodyPassed: false,
        memberVoteKey: `${row.measureKey}|${claim.personKey}`,
      });
    }
  }
  return votes;
}

/**
 * The claims of the people in their bodies, recomputed, by person id (every person given has an
 * entry). Four statements whatever the number of people: the claims, their evidence, the holds and
 * the overrides. `families` is keyed by family id or family key; a claim whose family is not in it
 * (a retired family) is left out.
 */
export async function loadShownClaims(
  tx: Db | Tx,
  people: ReadonlyArray<{ personId: string; personKey: string; bodyIds: readonly string[] }>,
  families: ReadonlyMap<string, FamilyRow>,
): Promise<Map<string, ShownClaim[]>> {
  const shown = new Map<string, ShownClaim[]>(people.map((person) => [person.personId, []]));
  const bodiesOf = new Map(people.map((person) => [person.personId, new Set(person.bodyIds)]));
  const rows = await claimsWithEvidence(tx, {
    personIds: people.map((person) => person.personId),
    bodyIds: [...new Set(people.flatMap((person) => person.bodyIds))],
  });
  // claimsWithEvidence reads every person in every body; keep each person's own bodies.
  const claims = rows.filter((row) => bodiesOf.get(row.personId)?.has(row.bodyId) === true);
  const evidence = new Map(claims.map((row) => [row.id, evidenceVotes(row, row.evidence)]));
  const changes = await loadRecordChanges(tx, {
    measureKeys: [...evidence.values()].flatMap((votes) => votes.map((vote) => vote.measureKey)),
    memberVoteKeys: [...evidence.values()].flatMap((votes) =>
      votes.map((vote) => vote.memberVoteKey),
    ),
    claimKeys: claims.map((row) => row.sourceKey),
    personKeys: [...new Set(claims.map((row) => row.personKey))],
    quoteKeys: [],
  });
  for (const row of claims) {
    const family = families.get(row.familyId) ?? families.get(row.familyKey);
    if (family === undefined) {
      continue;
    }
    const votes = evidence.get(row.id) ?? [];
    const recomputed = recomputeClaim(
      {
        key: row.sourceKey,
        personKey: row.personKey,
        familyId: row.familyKey,
        kind: row.kind,
        notVoting: row.notVoting,
        evidence: votes,
      },
      changes,
    );
    const countedRollCallKeys =
      row.kind === 'sponsorship'
        ? []
        : remainingCountedVotes(votes, changes, {
            key: row.sourceKey,
            personKey: row.personKey,
            familyKey: row.familyKey,
          }).map((vote) => vote.rollCallKey);
    shown.get(row.personId)?.push({ claim: row, family, recomputed, countedRollCallKeys });
  }
  return shown;
}
