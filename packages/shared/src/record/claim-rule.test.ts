import { describe, expect, it } from 'vitest';
import { APPENDIX_MEMBERS } from './__fixtures__/appendix.ts';
import {
  countClaim,
  notCountedReason,
  type ClaimCounts,
  type CountabilityInput,
  type CountedVote,
} from './claim-rule.ts';
import type { ClaimKind, YesMeans } from './vocab.ts';

type VoteSpec = {
  yesMeans: YesMeans;
  vote: 'yes' | 'no';
  fastTrack?: boolean;
  bodyPassed?: boolean;
};

/** Counted votes on the fixture measures congress:119:hr:1 onward, dated in 2025 and 2026. */
function votes(specs: readonly VoteSpec[]): CountedVote[] {
  return specs.map((spec, index) => ({
    rollCallKey: `house:119:${index % 2 === 0 ? '1' : '2'}:${String(index + 1)}`,
    measureKey: `congress:119:hr:${String(index + 1)}`,
    date: index % 2 === 0 ? '2025-03-04' : '2026-05-06',
    vote: spec.vote,
    yesMeans: spec.yesMeans,
    fastTrack: spec.fastTrack ?? false,
    bodyPassed: spec.bodyPassed ?? false,
  }));
}

function repeat(count: number, spec: VoteSpec): VoteSpec[] {
  return Array.from({ length: count }, () => spec);
}

const A_YES: VoteSpec = { yesMeans: 'advances', vote: 'yes' };
const A_NO: VoteSpec = { yesMeans: 'advances', vote: 'no' };
const R_YES: VoteSpec = { yesMeans: 'reverses', vote: 'yes' };
const R_NO: VoteSpec = { yesMeans: 'reverses', vote: 'no' };
const R_YES_FAST: VoteSpec = { ...R_YES, fastTrack: true };
const R_NO_FAST: VoteSpec = { ...R_NO, fastTrack: true };

const NONE = { advances: 0, reverses: 0 };

describe('countClaim', () => {
  const cases: [string, VoteSpec[], ClaimKind, Partial<ClaimCounts>][] = [
    [
      '1: 4 of 5 advances and 1 reverse against',
      [...repeat(4, A_YES), A_NO, R_NO],
      'votes',
      {
        advances: { for: 4, of: 5 },
        reverses: { for: 0, of: 1 },
        kSide: 5,
        mCounted: 6,
        category: null,
      },
    ],
    [
      '2: 6 of 6 advances',
      repeat(6, A_YES),
      'votes',
      { advances: { for: 6, of: 6 }, kSide: 6, mCounted: 6, category: 'mostly_for' },
    ],
    [
      '3: 4 reverses, all yes',
      repeat(4, R_YES),
      'votes',
      { reverses: { for: 4, of: 4 }, kSide: 0, mCounted: 4, category: null },
    ],
    [
      '4: 9 fast-track reverses, all yes, none passed',
      repeat(9, R_YES_FAST),
      'votes',
      {
        reverses: { for: 9, of: 9 },
        kSide: 0,
        mCounted: 9,
        fastTrack: { advances: 0, reverses: 9 },
        bodyPassed: NONE,
        category: 'mostly_against',
      },
    ],
    [
      '5: the same 9, all no',
      repeat(9, R_NO_FAST),
      'votes',
      {
        reverses: { for: 0, of: 9 },
        kSide: 9,
        mCounted: 9,
        fastTrack: { advances: 0, reverses: 9 },
        bodyPassed: NONE,
        category: 'mostly_for',
      },
    ],
    [
      '6: 4 of 6 advances',
      [...repeat(4, A_YES), ...repeat(2, A_NO)],
      'votes',
      { advances: { for: 4, of: 6 }, kSide: 4, mCounted: 6, category: null },
    ],
    [
      '7: 1 of 3 advances',
      [A_YES, A_NO, A_NO],
      'votes',
      { advances: { for: 1, of: 3 }, kSide: 1, mCounted: 3, category: null },
    ],
    [
      '8: 4 of 4 advances, below the floor of 5',
      repeat(4, A_YES),
      'votes',
      { advances: { for: 4, of: 4 }, kSide: 4, mCounted: 4, category: null },
    ],
    [
      '9: 8 of 10 advances, lower bound 0.490',
      [...repeat(8, A_YES), ...repeat(2, A_NO)],
      'votes',
      { advances: { for: 8, of: 10 }, kSide: 8, mCounted: 10, category: null },
    ],
    [
      '11: 7 sponsored measures',
      repeat(7, A_YES),
      'sponsorship',
      { advances: { for: 7, of: 7 }, reverses: { for: 0, of: 0 }, mCounted: 7, category: null },
    ],
    [
      '12: no vote',
      [],
      'votes',
      {
        advances: { for: 0, of: 0 },
        reverses: { for: 0, of: 0 },
        kSide: 0,
        mCounted: 0,
        fastTrack: NONE,
        bodyPassed: NONE,
        years: null,
        category: null,
      },
    ],
  ];

  it.each(cases)('fixture %s', (_name, specs, kind, expected) => {
    const counts = countClaim(votes(specs), kind);
    expect(counts).toMatchObject(expected);
  });

  it('fixture 4 and 5 differ only in the side count and the category', () => {
    const yes = countClaim(votes(repeat(9, R_YES_FAST)), 'votes');
    const no = countClaim(votes(repeat(9, R_NO_FAST)), 'votes');
    expect([yes.kSide, no.kSide]).toEqual([0, 9]);
    expect([yes.category, no.category]).toEqual(['mostly_against', 'mostly_for']);
  });

  it('fixture 10: two votes on one measure key throw', () => {
    const [first] = votes([A_YES]);
    if (first === undefined) {
      throw new Error('no fixture vote');
    }
    const second = { ...first, rollCallKey: 'house:119:1:99', vote: 'no' as const };
    expect(() => countClaim([first, second], 'votes')).toThrow(new RangeError('repeated measure'));
  });

  it('reads the years from the date strings', () => {
    expect(countClaim(votes([A_YES]), 'votes').years).toEqual({ from: 2025, to: 2025 });
    expect(countClaim(votes([A_YES, A_NO, A_YES]), 'votes').years).toEqual({
      from: 2025,
      to: 2026,
    });
  });

  it('counts the passed and fast-track votes per direction', () => {
    const counts = countClaim(
      votes([
        { ...A_YES, bodyPassed: true },
        { ...A_NO, fastTrack: true },
        { ...R_YES, bodyPassed: true, fastTrack: true },
      ]),
      'votes',
    );
    expect(counts.fastTrack).toEqual({ advances: 1, reverses: 1 });
    expect(counts.bodyPassed).toEqual({ advances: 1, reverses: 1 });
  });

  it('a repeal reads the right way round', () => {
    const counts = countClaim(votes(repeat(3, R_YES)), 'votes');
    expect(counts.reverses).toEqual({ for: 3, of: 3 });
    expect(counts.advances).toEqual({ for: 0, of: 0 });
    expect(counts.kSide).toBe(0);
    expect(counts.mCounted).toBe(3);
    expect(counts.category).toBeNull();
  });

  it('a Congressional Review Act disapproval', () => {
    const counts = countClaim(votes(repeat(4, R_YES_FAST)), 'votes');
    expect(counts.reverses).toEqual({ for: 4, of: 4 });
    expect(counts.fastTrack).toEqual({ advances: 0, reverses: 4 });
    expect(counts.kSide).toBe(0);
    expect(counts.mCounted).toBe(4);
    expect(counts.category).toBeNull();
  });

  it('a joint resolution of disapproval voted no', () => {
    const counts = countClaim(votes(repeat(4, R_NO)), 'votes');
    expect(counts.reverses).toEqual({ for: 0, of: 4 });
    expect(counts.kSide).toBe(4);
    expect(counts.mCounted).toBe(4);
    expect(counts.category).toBeNull();
  });

  it('the six fixture members count as worked by hand', () => {
    for (const member of APPENDIX_MEMBERS) {
      expect(countClaim(member.evidence, 'votes'), member.name).toEqual(member.expected);
    }
  });

  it('gives prior-office votes a category and sponsorship never', () => {
    expect(countClaim(votes(repeat(6, A_YES)), 'prior_office_votes').category).toBe('mostly_for');
    expect(countClaim(votes(repeat(6, A_YES)), 'sponsorship').category).toBeNull();
  });
});

/** A roll call that counts: passage, deciding, one kind, 226 to 196, tied, no later text, binding. */
const BASE: CountabilityInput = {
  rollCall: {
    storedReason: null,
    kind: 'passage',
    isDecidingVote: true,
    twoDecidingKinds: false,
    yesShare: { winning: 226, losing: 196 },
    binding: true,
    versionTied: true,
    textChangedAfter: false,
  },
  label: { status: 'audited', yesMeans: 'advances', clean: 'clean', textBasis: 'whole' },
  body: { auditStatus: 'passed' },
};

function withRollCall(change: Partial<CountabilityInput['rollCall']>): CountabilityInput {
  return { ...BASE, rollCall: { ...BASE.rollCall, ...change } };
}

function withLabel(change: Partial<NonNullable<CountabilityInput['label']>>): CountabilityInput {
  const label = BASE.label;
  if (label === null) {
    throw new Error('the base input has a label');
  }
  return { ...BASE, label: { ...label, ...change } };
}

describe('notCountedReason', () => {
  it('the base input counts', () => {
    expect(notCountedReason(BASE, true)).toBeNull();
  });

  it('a stored not_contested is returned whatever the label says', () => {
    expect(notCountedReason(withRollCall({ storedReason: 'not_contested' }), true)).toBe(
      'not_contested',
    );
    expect(
      notCountedReason(
        {
          ...withRollCall({ storedReason: 'not_contested' }),
          label: null,
          body: { auditStatus: 'none' },
        },
        true,
      ),
    ).toBe('not_contested');
  });

  it.each<[string, CountabilityInput, string]>([
    ['1 motion kind', withRollCall({ kind: 'killing' }), 'motion_kind'],
    ['1 procedure', withRollCall({ kind: 'procedure' }), 'motion_kind'],
    ['2 not deciding', withRollCall({ isDecidingVote: false }), 'not_deciding'],
    ['3 two deciding kinds', withRollCall({ twoDecidingKinds: true }), 'two_deciding_kinds'],
    ['4 lopsided', withRollCall({ yesShare: { winning: 91, losing: 9 } }), 'not_contested'],
    ['5 untied', withRollCall({ versionTied: false }), 'no_version'],
    ['6 text changed', withRollCall({ textChangedAfter: true }), 'text_changed'],
    ['7 non-binding', withRollCall({ binding: false }), 'non_binding'],
    ['8 no label', { ...BASE, label: null }, 'no_direction'],
    ['8 no direction', withLabel({ yesMeans: null }), 'no_direction'],
    ['9 mixed', withLabel({ clean: 'mixed' }), 'mixed'],
    ['10 capped', withLabel({ textBasis: 'capped' }), 'partial_text'],
    ['10 title', withLabel({ textBasis: 'title' }), 'partial_text'],
    ['11 tagged', withLabel({ status: 'tagged' }), 'not_audited'],
    ['11 body not passed', { ...BASE, body: { auditStatus: 'in_progress' } }, 'not_audited'],
  ])('check %s', (_name, input, reason) => {
    expect(notCountedReason(input, true)).toBe(reason);
  });

  it('counts an abstract', () => {
    expect(notCountedReason(withLabel({ textBasis: 'abstract' }), true)).toBeNull();
  });

  it('counts a fast-track motion only when fast track is accepted', () => {
    const fastTrack = withRollCall({ kind: 'fast_track' });
    expect(notCountedReason(fastTrack, false)).toBe('motion_kind');
    expect(notCountedReason(fastTrack, true)).toBeNull();
  });

  it('is contested from exactly 10% on the losing side', () => {
    // 9 * 10000 < 1000 * 100; 10 * 10000 >= 1000 * 100
    expect(notCountedReason(withRollCall({ yesShare: { winning: 91, losing: 9 } }), true)).toBe(
      'not_contested',
    );
    expect(
      notCountedReason(withRollCall({ yesShare: { winning: 90, losing: 10 } }), true),
    ).toBeNull();
    expect(
      notCountedReason(withRollCall({ yesShare: { winning: 89, losing: 11 } }), true),
    ).toBeNull();
  });

  it('a passage vote tied to no version gives no_version, never text_changed', () => {
    expect(
      notCountedReason(withRollCall({ versionTied: false, textChangedAfter: true }), true),
    ).toBe('no_version');
  });
});

// L-claim-rule fixtures
type Walked = {
  name: string;
  input: CountabilityInput;
  acceptFastTrack: boolean;
  expected: string | null;
};

const AUDITED_BODY = { auditStatus: 'passed' } as const;

function walked(
  rollCall: Partial<CountabilityInput['rollCall']>,
  label: CountabilityInput['label'],
): CountabilityInput {
  return { rollCall: { ...BASE.rollCall, ...rollCall }, label, body: AUDITED_BODY };
}

const audited = (
  yesMeans: YesMeans,
  clean: 'clean' | 'mixed' = 'clean',
  textBasis: 'whole' | 'abstract' | 'capped' = 'whole',
): CountabilityInput['label'] => ({ status: 'audited', yesMeans, clean, textBasis });

const WALKED: Walked[] = [
  {
    name: 'H.R. 6126, a mixed bill',
    input: walked({ yesShare: { winning: 226, losing: 196 } }, audited('advances', 'mixed')),
    acceptFastTrack: true,
    expected: 'mixed',
  },
  {
    name: 'H.Res. 771, stored lopsided',
    input: walked(
      { storedReason: 'not_contested', yesShare: { winning: 412, losing: 10 }, binding: false },
      audited('advances'),
    ),
    acceptFastTrack: true,
    expected: 'not_contested',
  },
  {
    name: 'S.J.Res. 41, fast track accepted',
    input: walked(
      { kind: 'fast_track', yesShare: { winning: 70, losing: 27 } },
      audited('reverses'),
    ),
    acceptFastTrack: true,
    expected: null,
  },
  {
    name: 'S.J.Res. 41, fast track not accepted',
    input: walked(
      { kind: 'fast_track', yesShare: { winning: 70, losing: 27 } },
      audited('reverses'),
    ),
    acceptFastTrack: false,
    expected: 'motion_kind',
  },
  {
    name: 'H.Con.Res. 64',
    input: walked({ yesShare: { winning: 213, losing: 211 } }, audited('advances')),
    acceptFastTrack: true,
    expected: null,
  },
  {
    name: 'H.R. 1834, audited',
    input: walked({ yesShare: { winning: 230, losing: 196 } }, audited('advances')),
    acceptFastTrack: true,
    expected: null,
  },
  {
    name: 'H.R. 1834, tagged only',
    input: walked(
      { yesShare: { winning: 230, losing: 196 } },
      { status: 'tagged', yesMeans: 'advances', clean: 'clean', textBasis: 'whole' },
    ),
    acceptFastTrack: true,
    expected: 'not_audited',
  },
  {
    name: 'H.R. 1, a larger bill',
    input: walked(
      { yesShare: { winning: 215, losing: 214 } },
      audited('advances', 'mixed', 'capped'),
    ),
    acceptFastTrack: true,
    expected: 'mixed',
  },
  {
    name: 'H.J.Res. 35, the methane fee',
    input: walked({ yesShare: { winning: 220, losing: 206 } }, audited('reverses')),
    acceptFastTrack: true,
    expected: null,
  },
  {
    name: "H.R. 6500's September vote, a larger bill",
    input: walked(
      { yesShare: { winning: 370, losing: 48 } },
      audited('advances', 'mixed', 'capped'),
    ),
    acceptFastTrack: true,
    expected: 'mixed',
  },
  {
    name: 'S.J.Res. 98, the discharge',
    input: walked(
      { kind: 'fast_track', twoDecidingKinds: true, yesShare: { winning: 52, losing: 47 } },
      audited('advances'),
    ),
    acceptFastTrack: true,
    expected: 'two_deciding_kinds',
  },
  {
    name: 'S.J.Res. 98, the point of order',
    input: walked(
      {
        kind: 'killing',
        isDecidingVote: false,
        twoDecidingKinds: true,
        yesShare: { winning: 50, losing: 50 },
      },
      audited('advances'),
    ),
    acceptFastTrack: true,
    expected: 'motion_kind',
  },
  {
    name: 'Washington E2SHB 1110',
    input: walked(
      { yesShare: { winning: 79, losing: 18 } },
      audited('advances', 'clean', 'abstract'),
    ),
    acceptFastTrack: true,
    expected: null,
  },
];

describe('the walked roll calls', () => {
  it.each(WALKED)('$name', ({ input, acceptFastTrack, expected }) => {
    expect(notCountedReason(input, acceptFastTrack)).toBe(expected);
  });
});
