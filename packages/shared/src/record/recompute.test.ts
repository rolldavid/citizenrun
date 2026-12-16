import { describe, expect, it } from 'vitest';
import { APPENDIX_MEMBERS, appendixMember, type AppendixMember } from './__fixtures__/appendix.ts';
import { countClaim } from './claim-rule.ts';
import { claimKey, splitClaimsTargetKey } from './keys.ts';
import { recomputeClaim, type EvidenceVote, type ReadTimeChanges } from './recompute.ts';

const NONE: ReadTimeChanges = {
  heldMeasures: new Set(),
  heldMemberVotes: new Set(),
  heldClaims: new Set(),
  labelOverrides: new Map(),
  voteOverrides: new Map(),
};

function claimOf(member: AppendixMember, notVoting = member.notVoting) {
  return {
    key: member.claimKey,
    personKey: member.personKey,
    familyId: member.familyId,
    kind: 'votes' as const,
    notVoting,
    evidence: member.evidence,
  };
}

function vote(member: AppendixMember, index: number): EvidenceVote {
  const found = member.evidence[index];
  if (found === undefined) {
    throw new Error(`${member.name} has no vote ${String(index)}`);
  }
  return found;
}

describe('recomputeClaim', () => {
  it("a held measure leaves every member's counts", () => {
    // Six advances, all yes: the counting rule's fixture 2.
    const member = appendixMember(3);
    const minusOne = recomputeClaim(claimOf(member), {
      ...NONE,
      heldMeasures: new Set([vote(member, 0).measureKey]),
    });
    expect(minusOne.counts.advances).toEqual({ for: 5, of: 5 });
    expect(minusOne.counts.mCounted).toBe(5);
    expect(minusOne.counts.category).toBe('mostly_for');
    expect(minusOne.heldCount).toBe(1);
    expect(minusOne.underReview).toBe(false);
    const minusTwo = recomputeClaim(claimOf(member), {
      ...NONE,
      heldMeasures: new Set([vote(member, 0).measureKey, vote(member, 1).measureKey]),
    });
    expect(minusTwo.counts.mCounted).toBe(4);
    expect(minusTwo.counts.category).toBeNull();
    expect(minusTwo.heldCount).toBe(2);

    // Members 1 and 2 voted on the same nine measures: one measure hold reaches both.
    const held = { ...NONE, heldMeasures: new Set([vote(appendixMember(1), 0).measureKey]) };
    expect(recomputeClaim(claimOf(appendixMember(1)), held).counts.mCounted).toBe(8);
    expect(recomputeClaim(claimOf(appendixMember(2)), held).counts.mCounted).toBe(8);
  });

  it("a held member vote leaves one member's counts only", () => {
    const first = appendixMember(1);
    const second = appendixMember(2);
    expect(vote(first, 0).measureKey).toBe(vote(second, 0).measureKey);
    const held = { ...NONE, heldMemberVotes: new Set([vote(first, 0).memberVoteKey]) };
    const one = recomputeClaim(claimOf(first), held);
    expect(one.counts.reverses).toEqual({ for: 8, of: 8 });
    expect(one.heldCount).toBe(1);
    const two = recomputeClaim(claimOf(second), held);
    expect(two.counts).toEqual(second.expected);
    expect(two.heldCount).toBe(0);
  });

  it('a set override flipping yesMeans moves the vote to the other direction', () => {
    const member = appendixMember(1);
    const changes: ReadTimeChanges = {
      ...NONE,
      labelOverrides: new Map([
        [
          vote(member, 0).measureKey,
          {
            targetType: 'measure_label',
            action: 'set',
            yesMeans: 'advances',
            familyId: member.familyId,
            clean: 'clean',
          },
        ],
      ]),
    };
    const result = recomputeClaim(claimOf(member), changes);
    expect(result.counts.advances).toEqual({ for: 1, of: 1 });
    expect(result.counts.reverses).toEqual({ for: 8, of: 8 });
    expect(result.counts.kSide).toBe(1);
    expect(result.counts.mCounted).toBe(9);
    expect(result.counts.fastTrack).toEqual({ advances: 1, reverses: 8 });
    expect(result.heldCount).toBe(0);
  });

  it('a set override with the same yesMeans leaves the vote unchanged', () => {
    const member = appendixMember(1);
    const result = recomputeClaim(claimOf(member), {
      ...NONE,
      labelOverrides: new Map([
        [
          vote(member, 0).measureKey,
          {
            targetType: 'measure_label',
            action: 'set',
            yesMeans: 'reverses',
            familyId: member.familyId,
            clean: 'clean',
          },
        ],
      ]),
    });
    expect(result.counts).toEqual(member.expected);
  });

  it('an override to present adds an absence', () => {
    const member = appendixMember(3);
    const result = recomputeClaim(claimOf(member, 2), {
      ...NONE,
      voteOverrides: new Map([
        [
          vote(member, 0).memberVoteKey,
          { targetType: 'member_vote', action: 'set', option: 'present' },
        ],
      ]),
    });
    expect(result.counts.mCounted).toBe(5);
    expect(result.notVoting).toBe(3);
    expect(result.heldCount).toBe(1);
  });

  it('a vote override sets the option or withdraws the vote', () => {
    const member = appendixMember(3);
    const setNo = recomputeClaim(claimOf(member), {
      ...NONE,
      voteOverrides: new Map([
        [vote(member, 0).memberVoteKey, { targetType: 'member_vote', action: 'set', option: 'no' }],
      ]),
    });
    expect(setNo.counts.advances).toEqual({ for: 5, of: 6 });
    expect(setNo.notVoting).toBe(0);
    expect(setNo.heldCount).toBe(0);
    const withdrawn = recomputeClaim(claimOf(member), {
      ...NONE,
      voteOverrides: new Map([
        [vote(member, 0).memberVoteKey, { targetType: 'member_vote', action: 'withdraw' }],
      ]),
    });
    expect(withdrawn.counts.advances).toEqual({ for: 5, of: 5 });
    expect(withdrawn.notVoting).toBe(0);
    expect(withdrawn.heldCount).toBe(1);
  });

  it('a label set to mixed or to another family drops the vote', () => {
    const member = appendixMember(3);
    const measureKey = vote(member, 0).measureKey;
    const forms = [
      { yesMeans: 'advances', familyId: member.familyId, clean: 'mixed' },
      { yesMeans: 'advances', familyId: 'foreign-wars.remove-forces-venezuela', clean: 'clean' },
      { yesMeans: 'advances', familyId: null, clean: 'clean' },
      { yesMeans: null, familyId: member.familyId, clean: 'clean' },
    ] as const;
    for (const form of forms) {
      const result = recomputeClaim(claimOf(member), {
        ...NONE,
        labelOverrides: new Map([
          [measureKey, { targetType: 'measure_label', action: 'set', ...form }],
        ]),
      });
      expect(result.counts.advances, JSON.stringify(form)).toEqual({ for: 5, of: 5 });
      expect(result.heldCount).toBe(1);
      expect(result.notVoting).toBe(0);
    }
    const withdrawn = recomputeClaim(claimOf(member), {
      ...NONE,
      labelOverrides: new Map([[measureKey, { targetType: 'measure_label', action: 'withdraw' }]]),
    });
    expect(withdrawn.counts.mCounted).toBe(5);
  });

  it('the vote override applies before the label override', () => {
    const member = appendixMember(3);
    const result = recomputeClaim(claimOf(member), {
      ...NONE,
      voteOverrides: new Map([
        [vote(member, 0).memberVoteKey, { targetType: 'member_vote', action: 'set', option: 'no' }],
      ]),
      labelOverrides: new Map([
        [
          vote(member, 0).measureKey,
          {
            targetType: 'measure_label',
            action: 'set',
            yesMeans: 'reverses',
            familyId: member.familyId,
            clean: 'clean',
          },
        ],
      ]),
    });
    // The vote is now a no on a measure that would reverse the outcome: on the side.
    expect(result.counts.advances).toEqual({ for: 5, of: 5 });
    expect(result.counts.reverses).toEqual({ for: 0, of: 1 });
    expect(result.counts.kSide).toBe(6);
  });

  it('a person-wide claim hold shows every family under review', () => {
    const personKey = 'filing:ZZ|fixture|2026-03-03|fixture office|Fixture Member 3';
    const families = [appendixMember(3), appendixMember(5)].map((member) => ({
      key: claimKey({ personKey, bodyKey: 'us-house', familyId: member.familyId, kind: 'votes' }),
      personKey,
      familyId: member.familyId,
      kind: 'votes' as const,
      notVoting: 1,
      evidence: member.evidence,
    }));
    const changes = { ...NONE, heldClaims: new Set([splitClaimsTargetKey(personKey)]) };
    expect(splitClaimsTargetKey(personKey)).toBe(`${personKey}|*`);
    for (const claim of families) {
      expect(recomputeClaim(claim, changes)).toEqual({
        counts: countClaim([], 'votes'),
        notVoting: 0,
        heldCount: claim.evidence.length,
        underReview: true,
      });
    }
  });

  it('a held claim key is under review', () => {
    const member = appendixMember(4);
    const result = recomputeClaim(claimOf(member), {
      ...NONE,
      heldClaims: new Set([member.claimKey]),
    });
    expect(result.underReview).toBe(true);
    expect(result.counts.mCounted).toBe(0);
    expect(result.heldCount).toBe(6);
  });

  it('a prior office claim recomputes like a votes claim', () => {
    // Six advances, all yes, counted in an earlier office.
    const member = appendixMember(3);
    const earlier = { ...claimOf(member), kind: 'prior_office_votes' as const };
    expect(recomputeClaim(earlier, NONE).counts).toEqual(
      recomputeClaim(claimOf(member), NONE).counts,
    );
    expect(recomputeClaim(earlier, NONE).counts.category).toBe('mostly_for');
    const minusTwo = recomputeClaim(earlier, {
      ...NONE,
      heldMeasures: new Set([vote(member, 0).measureKey, vote(member, 1).measureKey]),
    });
    expect(minusTwo.counts.mCounted).toBe(4);
    expect(minusTwo.counts.category).toBeNull();
    expect(minusTwo.heldCount).toBe(2);
    expect(minusTwo).toEqual(
      recomputeClaim(claimOf(member), {
        ...NONE,
        heldMeasures: new Set([vote(member, 0).measureKey, vote(member, 1).measureKey]),
      }),
    );
  });

  it('a prior office claim keeps its kind', () => {
    // The counts are those of the kind: a sponsorship claim of the same evidence has no category.
    const member = appendixMember(3);
    const earlier = recomputeClaim({ ...claimOf(member), kind: 'prior_office_votes' }, NONE);
    expect(earlier.counts).toEqual(countClaim(member.evidence, 'prior_office_votes'));
    expect(earlier.counts.category).toBe('mostly_for');
    const held = recomputeClaim(
      { ...claimOf(member), kind: 'prior_office_votes' },
      { ...NONE, heldClaims: new Set([member.claimKey]) },
    );
    expect(held.counts).toEqual(countClaim([], 'prior_office_votes'));
    expect(held.underReview).toBe(true);
    expect(
      recomputeClaim({ ...claimOf(member), kind: 'sponsorship' }, NONE).counts.category,
    ).toBeNull();
  });

  it.each(APPENDIX_MEMBERS.map((member) => [member.name, member] as const))(
    "parity: with no change the counts equal the appendix's (%s)",
    (_name, member) => {
      const result = recomputeClaim(claimOf(member), NONE);
      expect(result.counts).toEqual(countClaim(member.evidence, 'votes'));
      expect(result.counts).toEqual(member.expected);
      expect(result).toMatchObject({
        notVoting: member.notVoting,
        heldCount: 0,
        underReview: false,
      });
    },
  );
});
