import { BPositionClaimSchema, type BPositionClaim } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { fairnessSigned } from './claims.ts';
import {
  applyPriorOfficeLinks,
  linksForBody,
  nameTokens,
  PriorOfficeQueueSchema,
  proposePriorOffice,
  reviewedPriorOffice,
  type CurrentHolder,
  type FormerMembership,
  type IngestVote,
  type PriorOfficeLink,
} from './prior-office.ts';
import {
  MEMBER_1,
  MEMBER_1_EARLIER,
  MEMBER_2,
  MEMBER_3,
  buildPriorOfficeWorld,
  currentHolders,
  formerMemberships,
  knownPeople,
  loadPriorOfficeExpected,
  loadPriorOfficeWorld,
  nameOf,
} from './__fixtures__/prior-office/zz-world.ts';

const PUBLISH = { mode: 'publish', fairnessSigned: true } as const;
const PREVIEW = { mode: 'preview', fairnessSigned: false } as const;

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

function expectParses(claims: readonly BPositionClaim[]): void {
  for (const claim of claims) {
    expect(BPositionClaimSchema.safeParse(claim).success).toBe(true);
  }
}

describe('reviewedPriorOffice', () => {
  it('camel-cases the entries of the file and sorts them by body, person and from', () => {
    expect(reviewedPriorOffice(null)).toEqual([]);
    expect(reviewedPriorOffice([])).toEqual([]);
    const links = reviewedPriorOffice([
      {
        person: MEMBER_2,
        earlier_person: MEMBER_2,
        body: 'zz-senate',
        from: '2023-01-09',
        to: '2024-12-31',
        reviewed_on: '2026-12-10',
      },
      {
        person: MEMBER_1,
        earlier_person: MEMBER_1_EARLIER,
        body: 'zz-senate',
        from: '2021-01-11',
        to: '2022-01-10',
        reviewed_on: '2026-12-10',
      },
      {
        person: MEMBER_1,
        earlier_person: MEMBER_1,
        body: 'us-house',
        from: '2019-01-03',
        to: '2021-01-03',
        reviewed_on: '2026-12-11',
      },
    ]);
    expect(links.map((link) => [link.body, link.person, link.from])).toEqual([
      ['us-house', MEMBER_1, '2019-01-03'],
      ['zz-senate', MEMBER_1, '2021-01-11'],
      ['zz-senate', MEMBER_2, '2023-01-09'],
    ]);
    expect(links[1]).toEqual({
      person: MEMBER_1,
      earlierPerson: MEMBER_1_EARLIER,
      body: 'zz-senate',
      from: '2021-01-11',
      to: '2022-01-10',
      reviewedOn: '2026-12-10',
    });
    expect(linksForBody(links, 'zz-senate')).toHaveLength(2);
    expect(linksForBody(links, 'zz-house')).toEqual([]);
  });
});

describe('the composed fixture build', () => {
  it('an unreviewed proposal produces no claim', () => {
    const world = loadPriorOfficeWorld();
    const links = reviewedPriorOffice([]);
    const queue = proposePriorOffice({
      scope: 'ZZ',
      current: currentHolders(world),
      former: formerMemberships(world),
      nameOf: nameOf(world),
      reviewed: links,
    });
    expect(PriorOfficeQueueSchema.safeParse(queue).success).toBe(true);
    const sameKey = queue.proposals.filter((proposal) => proposal.basis === 'same_key');
    expect(sameKey).toEqual([
      {
        person: MEMBER_2,
        earlier_person: MEMBER_2,
        body: 'zz-senate',
        from: '2023-01-09',
        to: '2024-12-31',
        current_body: 'zz-house',
        basis: 'same_key',
        evidence: {
          shared_tokens: ['FIXTURE', 'MEMBER'],
          state: 'ZZ',
          current_since: '2025-01-08',
        },
      },
    ]);
    // The fixture names differ only by their number, which is not a token, so the members also
    // agree by tokens; none of those proposals is a link either.
    expect(
      queue.proposals
        .filter((proposal) => proposal.basis === 'name_tokens')
        .map((proposal) => [proposal.earlier_person, proposal.person]),
    ).toEqual([
      [MEMBER_2, MEMBER_1],
      [MEMBER_3, MEMBER_1],
      [MEMBER_3, MEMBER_2],
    ]);
    // No person of the fixture `full` bundle has the earlier key, so its name is unknown.
    expect(queue.unnamed).toEqual([
      { earlier_person: MEMBER_1_EARLIER, body: 'zz-senate', from: '2023-01-09', to: '2024-12-31' },
    ]);
    expect(queue.proposals.some((proposal) => proposal.earlier_person === MEMBER_1_EARLIER)).toBe(
      false,
    );
    expect(queue.counts).toEqual({
      former: 3,
      proposed_same_key: 1,
      proposed_name_tokens: 3,
      unnamed: 1,
      overlap: 0,
      already_reviewed: 0,
    });

    expect(fairnessSigned(world.families, world.fairness)).toBe(true);
    for (const opts of [PUBLISH, PREVIEW]) {
      const built = buildPriorOfficeWorld(world, links, opts);
      const senate = built.byBody.get('zz-senate');
      expect(senate?.members).toEqual([]);
      expect(senate?.applied.counts).toEqual({
        moved: 0,
        kept_earlier: 0,
        duplicate: 0,
        person_unknown: 0,
      });
      expect(built.claims.filter((claim) => claim.body_key === 'zz-senate')).toEqual([]);
      expect(built.claims.some((claim) => claim.kind === 'prior_office_votes')).toBe(false);
      expectParses(built.claims);
    }
  });

  it("a reviewed link produces claims under the earlier body's key and never adds them to the current body's", () => {
    const world = loadPriorOfficeWorld();
    const expected = loadPriorOfficeExpected();
    const links = reviewedPriorOffice(world.priorOffice);
    expect(links).toEqual([
      {
        person: MEMBER_1,
        earlierPerson: MEMBER_1_EARLIER,
        body: 'zz-senate',
        from: '2023-01-09',
        to: '2024-12-31',
        reviewedOn: '2026-12-10',
      },
    ]);
    const linked = buildPriorOfficeWorld(world, links, PUBLISH);
    const senate = linked.byBody.get('zz-senate');
    expect(senate?.applied.counts).toEqual({
      moved: 5,
      kept_earlier: 0,
      duplicate: 0,
      person_unknown: 0,
    });
    // The one earlier row: Fixture Member 1's. Members 2 and 3 have no link and no row.
    expect(senate?.members).toEqual([
      {
        source_key: `zz-senate|${MEMBER_1}`,
        person_key: MEMBER_1,
        ...expected.member_row,
      },
    ]);
    const mine = linked.claims.filter((claim) => claim.person_key === MEMBER_1);
    expectParses(linked.claims);
    const earlier = mine.filter((claim) => claim.body_key === 'zz-senate');
    expect(earlier).toHaveLength(1);
    const [claim] = earlier;
    expect(claim?.source_key).toBe(expected.claim.source_key);
    expect(claim?.kind).toBe('prior_office_votes');
    expect(claim?.office_key).toBeNull();
    expect(claim?.family_id).toBe(expected.claim.family_id);
    expect(claim?.window).toEqual(expected.claim.window);
    expect(claim && numbers(claim)).toEqual({
      advances: expected.claim.advances,
      reverses: expected.claim.reverses,
      k_side: expected.claim.k_side,
      m_counted: expected.claim.m_counted,
      fast_track: expected.claim.fast_track,
      not_voting: expected.claim.not_voting,
      category: expected.claim.category,
    });
    expect(
      claim?.evidence.map((entry) => (entry.type === 'roll_call' ? entry.vote : null)),
    ).toEqual(['yes', 'yes', 'yes', 'no', 'no']);
    // Never under the current body's key, and the current body's claims are unchanged by the link.
    expect(linked.claims.some((c) => c.body_key === 'zz-house' && c.kind !== 'votes')).toBe(false);
    for (const opts of [PUBLISH, PREVIEW]) {
      const withLink = buildPriorOfficeWorld(world, links, opts);
      const without = buildPriorOfficeWorld(world, [], opts);
      const house = (claims: readonly BPositionClaim[]) =>
        JSON.stringify(
          claims.filter((c) => c.person_key === MEMBER_1 && c.body_key === 'zz-house'),
        );
      expect(house(withLink.claims)).toBe(house(without.claims));
      expect(JSON.stringify(withLink.byBody.get('zz-house')?.members)).toBe(
        JSON.stringify(without.byBody.get('zz-house')?.members),
      );
    }
    // zz-house is listed: in preview its claims exist and are plain `votes` claims.
    const preview = buildPriorOfficeWorld(world, links, PREVIEW);
    const houseClaims = preview.claims.filter(
      (c) => c.person_key === MEMBER_1 && c.body_key === 'zz-house',
    );
    expect(houseClaims).toHaveLength(1);
    expect(houseClaims[0]?.kind).toBe('votes');
    expect(houseClaims[0]?.office_key).toBe('zz-house-fixture-01');
  });

  it('the fixture audit file parses and names zz-senate', () => {
    const world = loadPriorOfficeWorld();
    expect(world.audits.body).toBe('zz-senate');
    expect(world.audits.runs.map((run) => [run.recall_by, run.result])).toEqual([
      ['agent', 'in_progress'],
      ['owner', 'passed'],
    ]);
    const senate = world.bodies.find((body) => body.source_key === 'zz-senate');
    expect(world.audits.runs[1]?.composition_signed_on).toBe(senate?.audited_on);
    expect(knownPeople(world).has(MEMBER_1_EARLIER)).toBe(false);
  });
});

describe('applyPriorOfficeLinks', () => {
  const BODY = 'zz-senate';
  const P = 'openstates:ocd-person/00000000-0000-4000-8000-000000000021';
  const E = 'openstates:ocd-person/00000000-0000-4000-8000-000000000031';
  const OTHER = 'openstates:ocd-person/00000000-0000-4000-8000-000000000022';
  const dates = new Map([
    ['rc-1', '2023-03-01'],
    ['rc-2', '2024-06-12'],
    ['rc-3', '2025-02-05'],
  ]);
  const link = (change: Partial<PriorOfficeLink> = {}): PriorOfficeLink => ({
    person: P,
    earlierPerson: E,
    body: BODY,
    from: '2023-01-09',
    to: '2024-12-31',
    reviewedOn: '2026-12-10',
    ...change,
  });
  const vote = (rollCall: string, person: string, option: IngestVote['option'] = 'yes') => ({
    roll_call_key: rollCall,
    person_key: person,
    option,
  });

  it('moves only inside the reviewed window', () => {
    const applied = applyPriorOfficeLinks({
      bodyKey: BODY,
      links: [link()],
      votes: [vote('rc-3', E, 'no'), vote('rc-1', E), vote('rc-2', E), vote('rc-1', OTHER)],
      rollCallDates: dates,
      service: [{ personKey: E, firstDay: '2021-01-11', lastDay: '2025-06-30' }],
      known: new Set([P, OTHER]),
    });
    expect(applied.votes).toEqual([
      vote('rc-1', P),
      vote('rc-1', OTHER),
      vote('rc-2', P),
      vote('rc-3', E, 'no'),
    ]);
    expect(applied.counts).toEqual({ moved: 2, kept_earlier: 1, duplicate: 0, person_unknown: 0 });
    // The earlier key's service is the person's, clipped to the link's dates.
    expect(applied.service).toEqual([
      { personKey: P, firstDay: '2023-01-09', lastDay: '2024-12-31' },
    ]);
    expect([...applied.windows]).toEqual([[P, { from: '2023-01-09', to: '2024-12-31' }]]);
  });

  it("a roll call both keys voted on keeps the person's own row", () => {
    const applied = applyPriorOfficeLinks({
      bodyKey: BODY,
      links: [link()],
      votes: [vote('rc-1', E, 'no'), vote('rc-1', P, 'yes'), vote('rc-2', E, 'no')],
      rollCallDates: dates,
      service: [],
      known: new Set([P]),
    });
    expect(applied.votes).toEqual([vote('rc-1', P, 'yes'), vote('rc-2', P, 'no')]);
    expect(applied.counts).toEqual({ moved: 1, kept_earlier: 0, duplicate: 1, person_unknown: 0 });
    // With no service row the link's dates alone are the service.
    expect(applied.service).toEqual([
      { personKey: P, firstDay: '2023-01-09', lastDay: '2024-12-31' },
    ]);
  });

  it('an unknown person is skipped', () => {
    const votes = [vote('rc-1', E), vote('rc-2', E)];
    const service = [{ personKey: E, firstDay: '2023-01-09', lastDay: '2024-12-31' }];
    const applied = applyPriorOfficeLinks({
      bodyKey: BODY,
      links: [link()],
      votes,
      rollCallDates: dates,
      service,
      known: new Set([OTHER]),
    });
    expect(applied.votes).toEqual(votes);
    expect(applied.service).toEqual(service);
    expect(applied.windows.size).toBe(0);
    expect(applied.counts).toEqual({ moved: 0, kept_earlier: 0, duplicate: 0, person_unknown: 1 });
  });

  it("another body's link changes nothing", () => {
    const votes = [vote('rc-1', E)];
    const applied = applyPriorOfficeLinks({
      bodyKey: BODY,
      links: [link({ body: 'zz-house' })],
      votes,
      rollCallDates: dates,
      service: [],
      known: new Set([P]),
    });
    expect(applied.votes).toEqual(votes);
    expect(applied.windows.size).toBe(0);
  });

  it('the same key moves nothing and clips the service', () => {
    const votes = [vote('rc-3', P), vote('rc-1', P), vote('rc-2', P)];
    const applied = applyPriorOfficeLinks({
      bodyKey: BODY,
      links: [link({ earlierPerson: P })],
      votes,
      rollCallDates: dates,
      service: [{ personKey: P, firstDay: '2021-01-11', lastDay: null }],
      known: new Set([P]),
    });
    expect(applied.votes).toEqual([vote('rc-1', P), vote('rc-2', P), vote('rc-3', P)]);
    expect(applied.counts).toEqual({ moved: 0, kept_earlier: 0, duplicate: 0, person_unknown: 0 });
    expect(applied.service).toEqual([
      { personKey: P, firstDay: '2021-01-11', lastDay: '2024-12-31' },
    ]);
    expect(applied.windows.get(P)).toEqual({ from: '2023-01-09', to: '2024-12-31' });
    const earlierEnd = applyPriorOfficeLinks({
      bodyKey: BODY,
      links: [link({ earlierPerson: P })],
      votes,
      rollCallDates: dates,
      service: [{ personKey: P, firstDay: '2023-01-09', lastDay: '2024-05-31' }],
      known: new Set([P]),
    });
    expect(earlierEnd.service[0]?.lastDay).toBe('2024-05-31');
  });
});

describe('proposePriorOffice', () => {
  const F = 'openstates:ocd-person/00000000-0000-4000-8000-000000000041';
  const C = 'bioguide:Z900041';
  const C2 = 'bioguide:Z900042';
  const former = (change: Partial<FormerMembership> = {}): FormerMembership => ({
    personKey: F,
    bodyKey: 'zz-senate',
    state: 'ZZ',
    firstDay: '2019-01-14',
    lastDay: '2024-12-31',
    ...change,
  });
  const holder = (change: Partial<CurrentHolder> = {}): CurrentHolder => ({
    personKey: C,
    bodyKey: 'us-house',
    state: null,
    since: '2025-01-03',
    ...change,
  });
  const names: Record<string, string> = {
    [F]: 'FIXTURE MARIA J LOPEZ',
    [C]: 'Fixture Maria Lopez',
    [C2]: 'Fixture Maria Garcia',
  };
  const propose = (
    current: readonly CurrentHolder[],
    formers: readonly FormerMembership[],
    reviewed: readonly PriorOfficeLink[] = [],
    nameMap: Record<string, string> = names,
  ) => {
    const queue = proposePriorOffice({
      scope: 'ZZ',
      current,
      former: formers,
      nameOf: (key) => nameMap[key] ?? null,
      reviewed,
    });
    expect(PriorOfficeQueueSchema.safeParse(queue).success).toBe(true);
    return queue;
  };

  it('same key', () => {
    const queue = propose([holder({ personKey: F, bodyKey: 'zz-house', state: 'ZZ' })], [former()]);
    expect(queue.proposals).toHaveLength(1);
    expect(queue.proposals[0]?.basis).toBe('same_key');
    expect(queue.proposals[0]?.person).toBe(F);
    expect(queue.proposals[0]?.evidence.state).toBe('ZZ');
    expect(queue.counts.proposed_same_key).toBe(1);
    // A holder of the same body is never an earlier office.
    expect(propose([holder({ personKey: F, bodyKey: 'zz-senate' })], [former()]).proposals).toEqual(
      [],
    );
  });

  it('names agree by tokens', () => {
    const queue = propose([holder()], [former()]);
    expect(queue.proposals).toEqual([
      {
        person: C,
        earlier_person: F,
        body: 'zz-senate',
        from: '2019-01-14',
        to: '2024-12-31',
        current_body: 'us-house',
        basis: 'name_tokens',
        evidence: {
          shared_tokens: ['FIXTURE', 'LOPEZ', 'MARIA'],
          state: null,
          current_since: '2025-01-03',
        },
      },
    ]);
    expect(queue.counts.proposed_name_tokens).toBe(1);
  });

  it('a different family name is not proposed', () => {
    expect(propose([holder({ personKey: C2 })], [former()]).proposals).toEqual([]);
    // One token is too few, even when it is shared.
    expect(
      propose([holder()], [former()], [], { [F]: 'Lopez', [C]: 'Fixture Lopez' }).proposals,
    ).toEqual([]);
    // Neither set holds the other.
    expect(
      propose([holder()], [former()], [], {
        [F]: 'Fixture Ana Lopez',
        [C]: 'Fixture Maria Lopez',
      }).proposals,
    ).toEqual([]);
  });

  it('overlapping dates are not proposed', () => {
    const queue = propose([holder({ since: '2024-06-01' })], [former()]);
    expect(queue.proposals).toEqual([]);
    expect(queue.counts.overlap).toBe(1);
    // Ending on the day the holder's service began is no overlap.
    expect(propose([holder({ since: '2024-12-31' })], [former()]).proposals).toHaveLength(1);
  });

  it('an unknown since is proposed with current_since null', () => {
    const queue = propose([holder({ since: null })], [former()]);
    expect(queue.proposals).toHaveLength(1);
    expect(queue.proposals[0]?.evidence.current_since).toBeNull();
  });

  it('different states are not proposed', () => {
    expect(propose([holder({ bodyKey: 'yy-house', state: 'YY' })], [former()]).proposals).toEqual(
      [],
    );
    // A missing state on either side is not tested and is recorded as null.
    const queue = propose(
      [holder({ bodyKey: 'yy-house', state: 'YY' })],
      [former({ state: null })],
    );
    expect(queue.proposals).toHaveLength(1);
    expect(queue.proposals[0]?.evidence.state).toBeNull();
  });

  it('a reviewed link is not proposed again', () => {
    const reviewed: PriorOfficeLink[] = [
      {
        person: C,
        earlierPerson: F,
        body: 'zz-senate',
        from: '2019-01-14',
        to: '2024-12-31',
        reviewedOn: '2026-12-10',
      },
    ];
    const queue = propose([holder()], [former()], reviewed);
    expect(queue.proposals).toEqual([]);
    expect(queue.counts.already_reviewed).toBe(1);
  });

  it('an unknown former name goes to unnamed once', () => {
    const queue = propose([holder(), holder({ personKey: C2 })], [former(), former()], [], {
      [C]: 'Fixture Maria Lopez',
      [C2]: 'Fixture Maria Garcia',
    });
    expect(queue.proposals).toEqual([]);
    expect(queue.unnamed).toEqual([
      { earlier_person: F, body: 'zz-senate', from: '2019-01-14', to: '2024-12-31' },
    ]);
    expect(queue.counts).toEqual({
      former: 2,
      proposed_same_key: 0,
      proposed_name_tokens: 0,
      unnamed: 1,
      overlap: 0,
      already_reviewed: 0,
    });
    // A key a current holder shares is proposed by key and never unnamed.
    const shared = propose([holder({ personKey: F })], [former()], [], {});
    expect(shared.unnamed).toEqual([]);
    expect(shared.proposals[0]?.basis).toBe('same_key');
    expect(shared.proposals[0]?.evidence.shared_tokens).toEqual([]);
  });

  it('proposals are sorted and duplicates dropped', () => {
    const queue = propose(
      [holder({ personKey: C2, bodyKey: 'zz-house', state: 'ZZ' }), holder(), holder()],
      [former(), former({ bodyKey: 'zz-house' }), former()],
      [],
      { ...names, [C2]: 'Fixture Maria J Lopez' },
    );
    expect(queue.proposals.map((p) => [p.body, p.person])).toEqual([
      ['zz-house', C],
      ['zz-senate', C],
      ['zz-senate', C2],
    ]);
  });

  it('tokens drop accents, hyphens, initials and suffixes', () => {
    expect(nameTokens('Fixture-José Q. Núñez Jr.')).toEqual(['FIXTURE', 'JOSE', 'NUNEZ']);
    expect(nameTokens('FIXTURE MARIA J LOPEZ')).toEqual(['FIXTURE', 'MARIA', 'LOPEZ']);
    expect(nameTokens('Fixture Member III, Sr')).toEqual(['FIXTURE', 'MEMBER']);
    expect(nameTokens('Fixture Member 7')).toEqual(['FIXTURE', 'MEMBER']);
    expect(nameTokens('')).toEqual([]);
  });
});
