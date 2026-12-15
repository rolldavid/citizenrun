import {
  BPositionClaimSchema,
  BRecordBodyMemberSchema,
  BRecordBodySchema,
  type BPositionClaim,
  type BRollCall,
} from '@citizenrun/shared/kinds';
import { memberVoteKey, recomputeClaim, type EvidenceVote } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import {
  FAIRNESS_ISSUE_IDS,
  buildVoteClaims,
  claimCounts,
  fairnessSigned,
  type ClaimRows,
} from './claims.ts';
import {
  FAMILY,
  HOUSE,
  IRAN,
  PERSON,
  listed,
  loadSixExpected,
  loadSixMembers,
  memberRow,
  tagged,
  withBody,
  world,
  type Spec,
} from './claims.fixtures.ts';
import { reviewedPriorOffice } from './prior-office.ts';
import {
  MEMBER_1,
  MEMBER_1_EARLIER,
  buildPriorOfficeWorld,
  loadPriorOfficeWorld,
} from './__fixtures__/prior-office/zz-world.ts';

const PUBLISH = { mode: 'publish', fairnessSigned: true } as const;

function expectParses(claims: readonly BPositionClaim[]): void {
  for (const claim of claims) {
    expect(BPositionClaimSchema.safeParse(claim).success).toBe(true);
  }
}

function allClaims(
  bodies: readonly ReturnType<typeof loadSixMembers>['bodies'][number][],
  rows: ClaimRows,
  opts: Parameters<typeof buildVoteClaims>[2],
): BPositionClaim[] {
  const claims = bodies.flatMap((body) => buildVoteClaims(body, rows, opts).claims);
  expectParses(claims);
  return claims;
}

/** The numbers a test compares, without the evidence list. */
function numbers(claim: BPositionClaim) {
  return {
    advances: claim.advances,
    reverses: claim.reverses,
    k_side: claim.k_side,
    m_counted: claim.m_counted,
    fast_track: claim.fast_track,
    not_voting: claim.not_voting,
    category: claim.category,
  };
}

function only(specs: readonly Spec[]): BPositionClaim | undefined {
  const { body, rows } = world(specs);
  const result = buildVoteClaims(body, rows, PUBLISH);
  expectParses(result.claims);
  expect(result.claims.length).toBeLessThanOrEqual(1);
  return result.claims[0];
}

describe('buildVoteClaims', () => {
  it('the six members read as the appendix', () => {
    const { bodies, rows } = loadSixMembers();
    const claims = allClaims(bodies, rows, PUBLISH);
    const expected = loadSixExpected();
    expect(claims).toHaveLength(expected.length);
    for (const want of expected) {
      const mine = claims.filter((claim) => claim.person_key === want.person_key);
      expect(mine).toHaveLength(1);
      const [claim] = mine;
      expect(claim?.body_key).toBe(want.body_key);
      expect(claim?.family_id).toBe(want.family_id);
      // The kind comes from the member row: a row with is_current false is an earlier office's
      // (DATA-records-prior-office), so members 5 and 6 read as `prior_office_votes`, same numbers.
      const member = rows.members.find(
        (row) => row.person_key === want.person_key && row.body_key === want.body_key,
      );
      expect(claim?.kind).toBe(member?.is_current === true ? 'votes' : 'prior_office_votes');
      expect(claim && numbers(claim)).toEqual({
        advances: want.advances,
        reverses: want.reverses,
        k_side: want.k_side,
        m_counted: want.m_counted,
        fast_track: want.fast_track,
        not_voting: want.not_voting,
        category: want.category,
      });
    }
    // Member 6's larger bill carries a mixed label: listed, never in an evidence list.
    const mixed = rows.labels.filter((label) => label.clean === 'mixed');
    expect(mixed).toHaveLength(1);
    const mixedRollCalls = new Set(
      rows.rollCalls
        .filter((rollCall) => rollCall.version_key === mixed[0]?.version_key)
        .map((rollCall) => rollCall.source_key),
    );
    expect(mixedRollCalls.size).toBe(1);
    for (const claim of claims) {
      for (const entry of claim.evidence) {
        expect(mixedRollCalls.has(entry.key)).toBe(false);
      }
    }
  });

  it('writes each claim with its evidence in date order, the window and the versions', () => {
    const { bodies, rows } = loadSixMembers();
    const claims = allClaims(bodies, rows, PUBLISH);
    const first = claims.find((claim) => claim.person_key === 'bioguide:Z900001');
    expect(first?.source_key).toBe(
      'bioguide:Z900001|us-senate|defund-israel.military-aid-israel|votes',
    );
    expect(first?.office_key).toBe('us-senate-zz-class-1');
    expect(first?.window).toEqual({ from: '2024-04-23', to: '2025-07-30' });
    expect(first?.rule_version).toBe('r2');
    expect(first?.rubric_version).toBe('2026.1');
    expect(first?.evidence).toHaveLength(9);
    const keys = first?.evidence.map((entry) => entry.key) ?? [];
    expect(keys.slice(0, 3)).toEqual(['senate:118:2:1', 'senate:118:2:5', 'senate:118:2:9']);
    expect(first?.evidence[0]).toEqual({
      type: 'roll_call',
      key: 'senate:118:2:1',
      label: 'congress:118:sjres:1@is|defund-israel|defund-israel.military-aid-israel',
      vote: 'yes',
      yes_means: 'reverses',
      counted: true,
    });
    const sixth = claims.find((claim) => claim.person_key === 'bioguide:Z900006');
    expect(sixth?.office_key).toBeNull();
    // Sorted by source key, and no claim holds a money entry.
    for (const body of bodies) {
      const keys = buildVoteClaims(body, rows, PUBLISH).claims.map((claim) => claim.source_key);
      const sorted = [...keys].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
      expect(keys).toEqual(sorted);
    }
    for (const claim of claims) {
      expect(claim.evidence.every((entry) => entry.type === 'roll_call')).toBe(true);
    }
  });

  it('parity with the API recompute', () => {
    const { bodies, rows } = loadSixMembers();
    const claims = allClaims(bodies, rows, PUBLISH);
    const rollCallsByKey = new Map<string, BRollCall>(
      rows.rollCalls.map((rollCall) => [rollCall.source_key, rollCall]),
    );
    const empty = {
      heldMeasures: new Set<string>(),
      heldMemberVotes: new Set<string>(),
      heldClaims: new Set<string>(),
      labelOverrides: new Map(),
      voteOverrides: new Map(),
    };
    for (const claim of claims) {
      const evidence: EvidenceVote[] = claim.evidence.flatMap((entry) => {
        const rollCall = rollCallsByKey.get(entry.key);
        if (
          entry.type !== 'roll_call' ||
          !entry.counted ||
          rollCall === undefined ||
          entry.yes_means === null ||
          (entry.vote !== 'yes' && entry.vote !== 'no')
        ) {
          return [];
        }
        return [
          {
            rollCallKey: rollCall.source_key,
            measureKey: rollCall.measure_key,
            date: rollCall.vote_date,
            vote: entry.vote,
            yesMeans: entry.yes_means,
            fastTrack: rollCall.kind === 'fast_track',
            bodyPassed: rollCall.kind === 'passage' && rollCall.passed === true,
            memberVoteKey: memberVoteKey({
              rollCallKey: rollCall.source_key,
              personKey: claim.person_key,
            }),
          },
        ];
      });
      const recomputed = recomputeClaim(
        {
          key: claim.source_key,
          personKey: claim.person_key,
          familyId: claim.family_id,
          kind: claim.kind,
          notVoting: claim.not_voting,
          evidence,
        },
        empty,
      );
      const { counts } = recomputed;
      expect(recomputed.notVoting).toBe(claim.not_voting);
      expect(recomputed.underReview).toBe(false);
      expect({
        advances: { ...counts.advances, passed: counts.bodyPassed.advances },
        reverses: { ...counts.reverses, passed: counts.bodyPassed.reverses },
        k_side: counts.kSide,
        m_counted: counts.mCounted,
        fast_track: counts.fastTrack.advances + counts.fastTrack.reverses,
        category: counts.category,
      }).toEqual({
        advances: claim.advances,
        reverses: claim.reverses,
        k_side: claim.k_side,
        m_counted: claim.m_counted,
        fast_track: claim.fast_track,
        category: claim.category,
      });
      expect(claimCounts(claim, rollCallsByKey)).toEqual(counts);
    }
  });

  it('a repeal reads the right way round', () => {
    const yes = only([1, 2, 3].map(() => ({ yesMeans: 'reverses', vote: 'yes' }) as const));
    expect(yes?.reverses).toEqual({ for: 3, of: 3, passed: 0 });
    expect(yes?.advances).toEqual({ for: 0, of: 0, passed: 0 });
    expect(yes?.k_side).toBe(0);
    const no = only([1, 2, 3].map(() => ({ yesMeans: 'reverses', vote: 'no' }) as const));
    expect(no?.reverses).toEqual({ for: 0, of: 3, passed: 0 });
    expect(no?.k_side).toBe(3);
  });

  it('a Congressional Review Act disapproval', () => {
    const claim = only(
      [1, 2, 3, 4].map(
        () => ({ yesMeans: 'reverses', vote: 'yes', kind: 'fast_track', passed: true }) as const,
      ),
    );
    expect(claim?.fast_track).toBe(4);
    expect(claim?.reverses).toEqual({ for: 4, of: 4, passed: 0 });
    expect(claim?.k_side).toBe(0);
    expect(claim?.m_counted).toBe(4);
  });

  it('a joint resolution of disapproval voted no', () => {
    const claim = only([1, 2, 3, 4].map(() => ({ yesMeans: 'reverses', vote: 'no' }) as const));
    expect(claim?.k_side).toBe(4);
    expect(claim?.m_counted).toBe(4);
    expect(claim?.category).toBeNull();
  });

  it('a member with 94% completeness gets no counts', () => {
    const specs: Spec[] = [{}, {}, {}];
    const short = world(specs, memberRow(undefined, { inService: 100, linked: 94 }));
    expect(short.rows.members[0]?.complete).toBe(false);
    const none = buildVoteClaims(short.body, short.rows, PUBLISH);
    expect(none.claims).toEqual([]);
    expect(none.incompleteMembers).toBe(1);
    const enough = world(specs, memberRow(undefined, { inService: 100, linked: 95 }));
    const made = buildVoteClaims(enough.body, enough.rows, PUBLISH);
    expect(made.claims).toHaveLength(1);
    expect(made.incompleteMembers).toBe(0);
    expectParses(made.claims);
  });

  it('a member with no member row gets no claim', () => {
    const { body, rows } = world([{}, {}, {}]);
    const result = buildVoteClaims(body, { ...rows, members: [] }, PUBLISH);
    expect(result.claims).toEqual([]);
  });

  it('a listed body gets no claim', () => {
    const { bodies, rows } = loadSixMembers();
    const house = bodies.find((body) => body.source_key === 'us-house');
    expect(house).toBeDefined();
    if (house === undefined) return;
    const result = buildVoteClaims(listed(house), rows, PUBLISH);
    expect(result.held).toBe('not_directed');
    expect(result.claims).toEqual([]);
  });

  it('no votes claim without every O-43 signature', () => {
    const family = (key: string, issue: string) => ({ ...IRAN, source_key: key, issue_id: issue });
    const israelA = family('defund-israel.military-aid-israel', 'defund-israel');
    const israelB = family('defund-israel.anti-boycott-laws', 'defund-israel');
    const m4a = family('medicare-for-all.single-payer', 'medicare-for-all');
    const families = [israelA, israelB, m4a, IRAN];
    const sign = (key: string) => ({ family: key, signed_on: '2026-12-01' });
    expect(FAIRNESS_ISSUE_IDS).toEqual(['defund-israel', 'medicare-for-all']);
    // One family of defund-israel lacks signed_on.
    expect(fairnessSigned(families, [sign(israelA.source_key), sign(m4a.source_key)])).toBe(false);
    // medicare-for-all has no family.
    expect(
      fairnessSigned(
        [israelA, israelB, IRAN],
        [sign(israelA.source_key), sign(israelB.source_key)],
      ),
    ).toBe(false);
    // The file is empty.
    expect(fairnessSigned(families, [])).toBe(false);
    // Every family of both issues is signed (other issues need none).
    expect(
      fairnessSigned(families, [
        sign(israelA.source_key),
        sign(israelB.source_key),
        sign(m4a.source_key),
      ]),
    ).toBe(true);

    const { bodies, rows } = loadSixMembers();
    for (const body of bodies) {
      const result = buildVoteClaims(body, rows, { mode: 'publish', fairnessSigned: false });
      expect(result.held).toBe('fairness_unsigned');
      expect(result.claims).toEqual([]);
    }
  });

  it('preview ignores stage, audit and fairness', () => {
    const { bodies, rows } = loadSixMembers();
    const published = allClaims(bodies, rows, PUBLISH);
    const previewed = allClaims(bodies.map(listed), tagged(rows), {
      mode: 'preview',
      fairnessSigned: false,
    });
    expect(previewed).toEqual(published);
    // In publish mode the same inputs give nothing.
    const held = bodies
      .map(listed)
      .flatMap((body) => buildVoteClaims(body, tagged(rows), PUBLISH).claims);
    expect(held).toEqual([]);
  });

  it('every not-counted reason stops a vote', () => {
    const counted: Spec = { vote: 'yes' };
    const cases: [string, Spec][] = [
      ['stored not_contested', { storedReason: 'not_contested' }],
      ['capped text', { textBasis: 'capped' }],
      ['mixed label', { clean: 'mixed' }],
      ['not binding', { binding: false }],
      ['no direction', { yesMeans: null }],
      ['tagged label in publish mode', { status: 'tagged' }],
      ['label on another version', { labelOnOtherVersion: true }],
    ];
    for (const [, spec] of cases) {
      const { body, rows } = world([counted, { ...spec, vote: 'yes' }]);
      const result = buildVoteClaims(body, rows, PUBLISH);
      expectParses(result.claims);
      expect(result.claims).toHaveLength(1);
      const [claim] = result.claims;
      expect(claim?.evidence.map((entry) => entry.key)).toEqual(['house:119:1:1']);
      expect(claim?.m_counted).toBe(1);
      expect(claim?.not_voting).toBe(0);
    }
  });

  it('absences are evidence, never counted', () => {
    const claim = only([
      { vote: 'yes' },
      { vote: 'present' },
      { vote: 'not_voting' },
      { vote: null },
    ]);
    expect(claim?.not_voting).toBe(2);
    expect(claim?.m_counted).toBe(1);
    expect(claim?.evidence.filter((entry) => !entry.counted)).toEqual([
      expect.objectContaining({
        key: 'house:119:1:2',
        vote: 'present',
        yes_means: 'advances',
        counted: false,
      }),
      expect.objectContaining({
        key: 'house:119:1:3',
        vote: 'not_voting',
        yes_means: 'advances',
        counted: false,
      }),
    ]);
    expect(claim?.evidence).toHaveLength(3);
  });

  it('a member with only absences gets a claim with no count and the absences window', () => {
    const claim = only([
      { vote: 'absent', date: '2025-03-02' },
      { vote: 'excused', date: '2025-05-09' },
    ]);
    expect(claim?.m_counted).toBe(0);
    expect(claim?.not_voting).toBe(2);
    expect(claim?.window).toEqual({ from: '2025-03-02', to: '2025-05-09' });
  });

  it('one vote per measure', () => {
    const { body, rows } = world([
      { measure: 7, vote: 'no', date: '2025-03-01' },
      { measure: 7, vote: 'yes', date: '2025-04-01' },
      { measure: 8, vote: 'yes', date: '2025-05-01' },
    ]);
    const result = buildVoteClaims(body, rows, PUBLISH);
    expectParses(result.claims);
    expect(result.duplicateMeasureVotes).toBe(1);
    const [claim] = result.claims;
    expect(claim?.evidence.map((entry) => entry.key)).toEqual(['house:119:1:2', 'house:119:1:3']);
    expect(claim?.advances).toEqual({ for: 2, of: 2, passed: 0 });
  });

  it('a member with no row on any counting roll call gets no claim', () => {
    expect(only([{ vote: null }, { vote: null }])).toBeUndefined();
  });

  it('a local body gets no claim', () => {
    const local = BRecordBodySchema.parse({
      ...HOUSE,
      source_key: 'legistar:fixture',
      tier: 'local',
      scope: 'ZZ',
      state: 'ZZ',
      jurisdiction_key: 'place:ZZ:fixture',
      legistar_client: 'fixture',
      stage: 'listed',
      audit_status: 'none',
      audited_on: null,
      directed_on: null,
    });
    const { rows } = world([{}, {}, {}]);
    for (const mode of ['publish', 'preview'] as const) {
      const result = buildVoteClaims(local, rows, { mode, fairnessSigned: true });
      expect(result.held).toBe('local_body');
      expect(result.claims).toEqual([]);
    }
  });

  it('an earlier-office row gives prior_office_votes', () => {
    const earlierRow = BRecordBodyMemberSchema.parse({
      ...memberRow(),
      office_key: null,
      last_day: '2025-12-31',
      is_current: false,
    });
    const specs: Spec[] = [1, 2, 3, 4, 5].map(() => ({ vote: 'yes' }));
    const current = world(specs);
    const earlier = world(specs, earlierRow);
    const [votes] = buildVoteClaims(current.body, current.rows, PUBLISH).claims;
    const result = buildVoteClaims(earlier.body, earlier.rows, PUBLISH);
    expectParses(result.claims);
    expect(result.claims).toHaveLength(1);
    const [claim] = result.claims;
    expect(claim?.kind).toBe('prior_office_votes');
    expect(claim?.source_key).toBe(`${PERSON}|us-house|${FAMILY}|prior_office_votes`);
    expect(claim?.office_key).toBeNull();
    // The same counts and category as a current member's claim on the same votes.
    expect(votes?.kind).toBe('votes');
    expect(claim && numbers(claim)).toEqual(votes && numbers(votes));
    expect(claim?.category).toBe('mostly_for');
    // The fixture world: Fixture Member 1's zz-senate claims are all earlier-office claims.
    const fixture = loadPriorOfficeWorld();
    const built = buildPriorOfficeWorld(fixture, reviewedPriorOffice(fixture.priorOffice), PUBLISH);
    const senate = built.claims.filter((c) => c.body_key === 'zz-senate');
    expectParses(built.claims);
    expect(senate.map((c) => [c.person_key, c.kind])).toEqual([[MEMBER_1, 'prior_office_votes']]);
  });

  it('a listed earlier body gives no claim', () => {
    const fixture = loadPriorOfficeWorld();
    const bodies = fixture.bodies.map((body) =>
      body.source_key === 'zz-senate' ? listed(body) : body,
    );
    const built = buildPriorOfficeWorld(fixture, reviewedPriorOffice(fixture.priorOffice), {
      ...PUBLISH,
      bodies,
    });
    const senate = built.byBody.get('zz-senate');
    expect(senate?.members.map((m) => [m.person_key, m.is_current])).toEqual([[MEMBER_1, false]]);
    expect(senate?.result.held).toBe('not_directed');
    expect(senate?.result.claims).toEqual([]);
    expect(built.claims).toEqual([]);
  });

  it('an unsigned fairness file gives no earlier-office claim', () => {
    const fixture = loadPriorOfficeWorld();
    expect(fairnessSigned(fixture.families, [])).toBe(false);
    expect(fairnessSigned(fixture.families, fixture.fairness)).toBe(true);
    const built = buildPriorOfficeWorld(fixture, reviewedPriorOffice(fixture.priorOffice), {
      mode: 'publish',
      fairnessSigned: fairnessSigned(fixture.families, []),
    });
    const senate = built.byBody.get('zz-senate');
    expect(senate?.members).toHaveLength(1);
    expect(senate?.result.held).toBe('fairness_unsigned');
    expect(built.claims).toEqual([]);
  });

  it('an incomplete earlier member gets no claim', () => {
    const fixture = loadPriorOfficeWorld();
    // Two of the earlier key's five zz-senate rows are missing: 3 of 5 is under 95%.
    const built = buildPriorOfficeWorld(fixture, reviewedPriorOffice(fixture.priorOffice), {
      ...PUBLISH,
      editVotes: (bodyKey, votes) =>
        bodyKey === 'zz-senate'
          ? votes.filter(
              (vote) =>
                !(
                  vote.person_key === MEMBER_1_EARLIER &&
                  (vote.roll_call_key.endsWith('201') || vote.roll_call_key.endsWith('202'))
                ),
            )
          : votes,
    });
    const senate = built.byBody.get('zz-senate');
    expect(senate?.members).toEqual([
      expect.objectContaining({
        person_key: MEMBER_1,
        is_current: false,
        roll_calls_in_service: 5,
        roll_calls_linked: 3,
        complete: false,
      }),
    ]);
    expect(senate?.result.held).toBeNull();
    expect(senate?.result.incompleteMembers).toBe(1);
    expect(senate?.result.claims).toEqual([]);
  });

  it('a withdrawn label never counts, even in preview', () => {
    const { body, rows } = world([{}, { status: 'withdrawn' }]);
    const result = buildVoteClaims(withBody(body, {}), rows, {
      mode: 'preview',
      fairnessSigned: false,
    });
    expect(result.claims[0]?.m_counted).toBe(1);
  });
});
