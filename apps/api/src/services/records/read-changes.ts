import type { Db, Tx } from '@citizenrun/db';
import { activeHoldsFor, activeOverridesFor } from '@citizenrun/db/records';
import type { TargetRef } from '@citizenrun/db/records';
import type { OverrideValue } from '@citizenrun/shared';
import { personClaimsKey } from '@citizenrun/shared/record';
import type { ReadTimeChanges } from '@citizenrun/shared/record';

// The holds and overrides in force on the record (L-record-recompute's ReadTimeChanges, with the
// quotes' own): read on every request through the one-target indexes and never cached (PC12C-01).

export type RecordChangeKeys = {
  measureKeys: readonly string[];
  memberVoteKeys: readonly string[];
  claimKeys: readonly string[];
  /** Each becomes `<person key>|*`, the hold on every claim of the person. */
  personKeys: readonly string[];
  quoteKeys: readonly string[];
};

export type RecordReadChanges = ReadTimeChanges & {
  heldQuotes: ReadonlySet<string>;
  withdrawnQuotes: ReadonlySet<string>;
};

type LabelOverride = OverrideValue & { targetType: 'measure_label' };
type VoteOverride = OverrideValue & { targetType: 'member_vote' };

function refs(targetType: string, keys: readonly string[]): TargetRef[] {
  return [...new Set(keys)].map((targetKey) => ({ targetType, targetKey }));
}

/**
 * The record holds and overrides in force on the keys: one statement for the holds and one for the
 * overrides, none for an empty key set. `heldClaims` holds claim keys and `<person key>|*` keys.
 */
export async function loadRecordChanges(
  tx: Db | Tx,
  keys: RecordChangeKeys,
): Promise<RecordReadChanges> {
  const targets: TargetRef[] = [
    ...refs('measure_label', keys.measureKeys),
    ...refs('member_vote', keys.memberVoteKeys),
    ...refs('claim', keys.claimKeys),
    ...refs(
      'claim',
      keys.personKeys.map((key) => personClaimsKey(key)),
    ),
    ...refs('person_quote', keys.quoteKeys),
  ];
  const heldMeasures = new Set<string>();
  const heldMemberVotes = new Set<string>();
  const heldClaims = new Set<string>();
  const heldQuotes = new Set<string>();
  const labelOverrides = new Map<string, LabelOverride>();
  const voteOverrides = new Map<string, VoteOverride>();
  const withdrawnQuotes = new Set<string>();
  if (targets.length > 0) {
    const holds = await activeHoldsFor(tx, targets);
    const overrides = await activeOverridesFor(tx, targets);
    const heldBy: Readonly<Record<string, Set<string>>> = {
      measure_label: heldMeasures,
      member_vote: heldMemberVotes,
      claim: heldClaims,
      person_quote: heldQuotes,
    };
    for (const hold of holds) {
      heldBy[hold.targetType]?.add(hold.targetKey);
    }
    for (const override of overrides) {
      const { value } = override;
      if (value.targetType === 'measure_label') {
        labelOverrides.set(override.targetKey, value);
      } else if (value.targetType === 'member_vote') {
        voteOverrides.set(override.targetKey, value);
      } else if (value.targetType === 'person_quote') {
        // A quote's one correction is its withdrawal.
        withdrawnQuotes.add(override.targetKey);
      }
    }
  }
  return {
    heldMeasures,
    heldMemberVotes,
    heldClaims,
    labelOverrides,
    voteOverrides,
    heldQuotes,
    withdrawnQuotes,
  };
}
