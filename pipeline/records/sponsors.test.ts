import { BPositionClaimSchema, type BPositionClaim } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { claimCounts } from './claims.ts';
import {
  HOUSE,
  PERSON,
  listed,
  loadSixMembers,
  memberRow,
  sponsorRow,
  tagged,
  world,
  type Spec,
  type World,
} from './claims.fixtures.ts';
import { buildSponsorshipClaims } from './sponsors.ts';

const measure = (n: number) => `congress:119:hr:${String(n)}`;

function sponsored(specs: readonly Spec[], roles: readonly ('primary' | 'co')[]): World {
  const base = world(specs);
  return {
    ...base,
    rows: {
      ...base.rows,
      sponsors: roles.map((role, index) => sponsorRow(measure(index + 1), PERSON, role)),
    },
  };
}

function build(w: World, mode: 'publish' | 'preview' = 'publish'): BPositionClaim[] {
  const claims = buildSponsorshipClaims(w.body, w.rows, { mode });
  for (const claim of claims) {
    expect(BPositionClaimSchema.safeParse(claim).success).toBe(true);
  }
  return claims;
}

describe('buildSponsorshipClaims', () => {
  it('a cosponsor gets no sponsorship claim', () => {
    expect(build(sponsored([{}, {}], ['co', 'co']))).toEqual([]);
  });

  it('a sponsor of a capped measure gets none', () => {
    expect(build(sponsored([{ textBasis: 'capped' }], ['primary']))).toEqual([]);
    expect(build(sponsored([{ textBasis: 'capped' }], ['primary']), 'preview')).toEqual([]);
  });

  it('a primary sponsor of three audited clean measures, two advances and one reverses, gets one claim', () => {
    const claims = build(
      sponsored(
        [
          { yesMeans: 'advances', date: '2025-03-01' },
          { yesMeans: 'advances', date: '2025-04-01' },
          { yesMeans: 'reverses', date: '2025-05-01' },
        ],
        ['primary', 'primary', 'primary'],
      ),
    );
    expect(claims).toHaveLength(1);
    const [claim] = claims;
    expect(claim?.source_key).toBe(
      `${PERSON}|us-house|foreign-wars.remove-forces-iran|sponsorship`,
    );
    expect(claim?.kind).toBe('sponsorship');
    expect(claim?.advances).toEqual({ for: 2, of: 2, passed: 0 });
    expect(claim?.reverses).toEqual({ for: 1, of: 1, passed: 0 });
    expect(claim?.category).toBeNull();
    expect(claim?.not_voting).toBe(0);
    expect(claim?.fast_track).toBe(0);
    expect(claim?.m_counted).toBe(3);
    expect(claim?.window).toEqual({ from: '2025-03-01', to: '2025-05-01' });
    expect(claim?.evidence).toEqual([
      {
        type: 'measure',
        key: measure(1),
        label: `${measure(1)}@ih|foreign-wars|foreign-wars.remove-forces-iran`,
        yes_means: 'advances',
        counted: true,
      },
      expect.objectContaining({ key: measure(2), yes_means: 'advances' }),
      expect.objectContaining({ key: measure(3), yes_means: 'reverses' }),
    ]);
  });

  it('a listed body gives no sponsorship claim in publish mode', () => {
    const w = sponsored([{}, {}], ['primary', 'primary']);
    expect(build({ ...w, body: listed(w.body) })).toEqual([]);
    expect(build({ body: listed(w.body), rows: tagged(w.rows) }, 'preview')).toHaveLength(1);
  });

  it('a sponsor with no member row in the body gets none', () => {
    const w = sponsored([{}], ['primary']);
    expect(build({ ...w, rows: { ...w.rows, members: [memberRow('bioguide:Z900012')] } })).toEqual(
      [],
    );
  });

  it('bodyPassed counts a passed passage roll call', () => {
    const claims = build(
      sponsored(
        [{ passed: true }, { passed: false }, { passed: true, kind: 'fast_track' }],
        ['primary', 'primary', 'primary'],
      ),
    );
    expect(claims[0]?.advances).toEqual({ for: 3, of: 3, passed: 1 });
  });

  it('only an audited, clean, binding label with a direction counts in publish mode', () => {
    const cases: Spec[] = [
      { status: 'tagged' },
      { clean: 'mixed' },
      { binding: false },
      { yesMeans: null },
      { textBasis: 'title' },
    ];
    for (const spec of cases) {
      expect(build(sponsored([spec], ['primary']))).toEqual([]);
    }
    expect(build(sponsored([{ status: 'tagged' }], ['primary']), 'preview')).toHaveLength(1);
  });

  it('uses the label on the version of the last countable roll call', () => {
    // The measure is voted on version ih but its only label sits on eh: the vote decides, so none.
    expect(build(sponsored([{ labelOnOtherVersion: true }], ['primary']))).toEqual([]);
    // With no countable roll call, the latest labelled version is used.
    const w = sponsored(
      [{ labelOnOtherVersion: true, storedReason: 'not_contested' }],
      ['primary'],
    );
    const claims = build(w);
    expect(claims).toHaveLength(1);
    expect(claims[0]?.evidence[0]).toMatchObject({
      label: `${measure(1)}@eh|foreign-wars|foreign-wars.remove-forces-iran`,
    });
  });

  it('a local body gives no sponsorship claim', () => {
    const w = sponsored([{}], ['primary']);
    const local = { ...listed(HOUSE), tier: 'local' as const };
    expect(build({ ...w, body: local }, 'preview')).toEqual([]);
  });

  it('claimCounts reads a sponsorship claim back to its own numbers', () => {
    const { bodies, rows } = loadSixMembers();
    const rollCallsByKey = new Map(
      rows.rollCalls.map((rollCall) => [rollCall.source_key, rollCall]),
    );
    const claims = bodies.flatMap((body) =>
      buildSponsorshipClaims(body, rows, { mode: 'publish' }),
    );
    // The Senate primary sponsor and the House primary sponsor; the cosponsor gets none.
    expect(claims.map((claim) => claim.person_key)).toEqual([
      'bioguide:Z900006',
      'bioguide:Z900001',
    ]);
    for (const claim of claims) {
      expect(BPositionClaimSchema.safeParse(claim).success).toBe(true);
      const counts = claimCounts(claim, rollCallsByKey);
      expect(counts.advances.of).toBe(claim.advances.of);
      expect(counts.reverses.of).toBe(claim.reverses.of);
      expect(counts.bodyPassed.advances).toBe(claim.advances.passed);
      expect(counts.bodyPassed.reverses).toBe(claim.reverses.passed);
      expect(counts.kSide).toBe(claim.k_side);
      expect(counts.category).toBeNull();
    }
    const house = claims[0];
    expect(house?.advances).toEqual({ for: 1, of: 1, passed: 1 });
  });
});
