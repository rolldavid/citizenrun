import { describe, expect, it } from 'vitest';
import { appendixMember } from './__fixtures__/appendix.ts';
import { countClaim } from './claim-rule.ts';
import { recomputeClaim, type ReadTimeChanges } from './recompute.ts';
import { SUMMARY_MAX_TOPIC_LINES, summaryLines, topicOrder, type SummaryInput } from './summary.ts';

const SORT: ReadonlyMap<string, number> = new Map([
  ['rent-housing', 1],
  ['climate', 4],
  ['healthcare', 9],
  ['defund-israel', 18],
  ['foreign-wars', 19],
]);

const ISSUES = ['foreign-wars', 'climate', 'defund-israel', 'healthcare', 'rent-housing'];

type Family = SummaryInput['families'][number];

function family(issueId: string, mCounted: number, kSide: number, familySort = 1): Family {
  return {
    issueId,
    topicName: `Fixture topic ${issueId}`,
    familySort,
    kSide,
    mCounted,
    outcome: `fixture outcome ${issueId}`,
  };
}

function input(
  families: Family[],
  order: string[],
  rest: Partial<Omit<SummaryInput, 'families' | 'order'>> = {},
): SummaryInput {
  return {
    bodyName: 'House',
    sinceYear: 2023,
    counted: 20,
    recordedCast: 1868,
    topicsWithRows: families.map((f) => f.issueId),
    ...rest,
    families,
    order,
  };
}

const LEAD = {
  template: 'record.summary_lead',
  values: { count: 20, recorded: 1868, sinceYear: 2023, body: 'House' },
};

describe('topicOrder', () => {
  it('a starred pick leads whatever its counts', () => {
    const order = topicOrder(
      ISSUES,
      [
        { issueId: 'climate', starred: false },
        { issueId: 'foreign-wars', starred: true },
      ],
      SORT,
    );
    expect(order).toEqual([
      'foreign-wars',
      'climate',
      'rent-housing',
      'healthcare',
      'defund-israel',
    ]);
    // The family counts play no part: the order is the same whatever the summary holds.
    const lines = summaryLines(
      input([family('climate', 9, 9), family('foreign-wars', 3, 0)], order),
    );
    expect(lines.map((line) => line.values.topic ?? null)).toEqual([
      null,
      'Fixture topic foreign-wars',
      'Fixture topic climate',
    ]);
  });

  it('picks of each group go by the issue sort', () => {
    expect(
      topicOrder(
        ISSUES,
        [
          { issueId: 'healthcare', starred: true },
          { issueId: 'climate', starred: true },
          { issueId: 'foreign-wars', starred: false },
          { issueId: 'defund-israel', starred: false },
        ],
        SORT,
      ),
    ).toEqual(['climate', 'healthcare', 'defund-israel', 'foreign-wars', 'rent-housing']);
  });

  it('logged out uses the issue order', () => {
    const expected = ['rent-housing', 'climate', 'healthcare', 'defund-israel', 'foreign-wars'];
    expect(topicOrder(ISSUES, null, SORT)).toEqual(expected);
    expect(topicOrder(ISSUES, [], SORT)).toEqual(expected);
  });

  it('an id missing from the sort goes last', () => {
    expect(topicOrder(['schools', 'climate', 'nominations', 'rent-housing'], null, SORT)).toEqual([
      'rent-housing',
      'climate',
      'nominations',
      'schools',
    ]);
  });

  it('a pick not in the ids is ignored and each id appears once', () => {
    expect(
      topicOrder(
        ['climate', 'climate', 'rent-housing'],
        [{ issueId: 'schools', starred: true }],
        SORT,
      ),
    ).toEqual(['rent-housing', 'climate']);
  });
});

describe('summaryLines', () => {
  const order = topicOrder(ISSUES, null, SORT);

  it('the lead always carries recorded', () => {
    expect(summaryLines(input([], order))).toEqual([LEAD]);
    expect(summaryLines(input([], order, { counted: 1, recordedCast: 0 }))).toEqual([
      {
        template: 'record.summary_lead',
        values: { count: 1, recorded: 0, sinceYear: 2023, body: 'House' },
      },
    ]);
  });

  it('four qualifying families give three lines', () => {
    expect(SUMMARY_MAX_TOPIC_LINES).toBe(3);
    const lines = summaryLines(
      input(
        [
          family('foreign-wars', 6, 6),
          family('climate', 4, 0),
          family('healthcare', 3, 2),
          family('rent-housing', 5, 1),
        ],
        order,
      ),
    );
    expect(lines).toEqual([
      LEAD,
      {
        template: 'record.summary_topic',
        values: {
          topic: 'Fixture topic rent-housing',
          k: 1,
          count: 5,
          outcome: 'fixture outcome rent-housing',
        },
      },
      {
        template: 'record.summary_topic',
        values: {
          topic: 'Fixture topic climate',
          k: 0,
          count: 4,
          outcome: 'fixture outcome climate',
        },
      },
      {
        template: 'record.summary_topic',
        values: {
          topic: 'Fixture topic healthcare',
          k: 2,
          count: 3,
          outcome: 'fixture outcome healthcare',
        },
      },
    ]);
  });

  it('two families of one topic go by the family sort', () => {
    const lines = summaryLines(
      input([family('climate', 3, 1, 2), family('climate', 4, 4, 1)], order),
    );
    expect(lines.slice(1).map((line) => line.values.count)).toEqual([4, 3]);
  });

  it('a family with M 2 counts toward the more line', () => {
    const lines = summaryLines(
      input([family('climate', 6, 6), family('healthcare', 2, 2)], order, {
        topicsWithRows: ['climate', 'healthcare', 'transit'],
      }),
    );
    expect(lines.at(-1)).toEqual({ template: 'record.summary_more', values: { count: 2 } });
    expect(lines.map((line) => line.template)).toEqual([
      'record.summary_lead',
      'record.summary_topic',
      'record.summary_more',
    ]);
  });

  it('no more line when every topic with rows has a topic line', () => {
    const lines = summaryLines(input([family('climate', 6, 6)], order));
    expect(lines.map((line) => line.template)).toEqual([
      'record.summary_lead',
      'record.summary_topic',
    ]);
  });

  it('a family whose topic is not in the order sorts last', () => {
    const lines = summaryLines(
      input(
        [family('schools', 9, 9), family('foreign-wars', 3, 3), family('climate', 3, 3)],
        order,
      ),
    );
    expect(lines.slice(1).map((line) => line.values.topic)).toEqual([
      'Fixture topic climate',
      'Fixture topic foreign-wars',
      'Fixture topic schools',
    ]);
  });

  it('a held measure lowers counted and can remove a topic line', () => {
    const member = appendixMember(5);
    const none: ReadTimeChanges = {
      heldMeasures: new Set(),
      heldMemberVotes: new Set(),
      heldClaims: new Set(),
      labelOverrides: new Map(),
      voteOverrides: new Map(),
    };
    const claim = {
      key: member.claimKey,
      personKey: member.personKey,
      familyId: member.familyId,
      kind: 'votes' as const,
      notVoting: member.notVoting,
      evidence: member.evidence,
    };
    const held = [member.evidence[0]?.measureKey ?? '', member.evidence[1]?.measureKey ?? ''];
    const summary = (changes: ReadTimeChanges) => {
      const { counts } = recomputeClaim(claim, changes);
      return summaryLines(
        input(
          [
            {
              issueId: member.issueId,
              topicName: member.topicName,
              familySort: 1,
              kSide: counts.kSide,
              mCounted: counts.mCounted,
              outcome: member.phrases.outcome,
            },
          ],
          order,
          { counted: counts.mCounted, recordedCast: 900, topicsWithRows: [member.issueId] },
        ),
      );
    };
    expect(countClaim(member.evidence, 'votes').mCounted).toBe(4);
    expect(summary(none)).toEqual([
      {
        template: 'record.summary_lead',
        values: { count: 4, recorded: 900, sinceYear: 2023, body: 'House' },
      },
      {
        template: 'record.summary_topic',
        values: {
          topic: 'Climate: emission limits',
          k: 0,
          count: 4,
          outcome: 'fixture outcome climate.emission-limits',
        },
      },
    ]);
    expect(summary({ ...none, heldMeasures: new Set(held) })).toEqual([
      {
        template: 'record.summary_lead',
        values: { count: 2, recorded: 900, sinceYear: 2023, body: 'House' },
      },
      { template: 'record.summary_more', values: { count: 1 } },
    ]);
  });
});
