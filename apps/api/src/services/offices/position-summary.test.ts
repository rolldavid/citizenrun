import { PositionSummarySchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { positionSummaryCurrent, servablePositionSummary } from './position-summary.ts';
import type { ShownCite, StoredPositionSummary } from './position-summary.ts';

const VOTE = 'fixture-roll-call|fixture-person';
const SPONSOR = 'fixture-measure|fixture-person';
const QUOTE = 'fixture-person|rent-housing|00000000000000a1';

const SHOWN: ReadonlyMap<string, ShownCite> = new Map([
  [
    VOTE,
    {
      itemUrl: '/c/fixture-person/record/rent-housing?vote=fixture-roll-call',
      label: 'H.R. 12',
      ownWords: null,
    },
  ],
  [SPONSOR, { itemUrl: '/measures/fixture-measure?label=1', label: 'H.R. 12', ownWords: null }],
  [
    QUOTE,
    {
      itemUrl: `/c/fixture-person/record/rent-housing?quote=${encodeURIComponent(QUOTE)}`,
      label: 'fixture.example.test',
      ownWords: {
        quote: 'Fixture words on rent.',
        sourceUrl: 'https://fixture.example.test/words',
      },
    },
  ],
]);

function stored(overrides: Partial<StoredPositionSummary> = {}): StoredPositionSummary {
  return {
    inputHash: 'a'.repeat(64),
    tier: 1,
    currentTiers: [1],
    generatedAt: new Date('2026-12-01T05:00:00.000Z'),
    sentences: [
      { text: 'Sponsored H.R. 12 and voted yes on it.', cites: [SPONSOR, VOTE] },
      { text: 'Said "Fixture words on rent." on the official site.', cites: [QUOTE] },
    ],
    ...overrides,
  };
}

describe('servablePositionSummary', () => {
  it('a current summary maps its cites to links', () => {
    const summary = servablePositionSummary(stored(), SHOWN, new Set());
    expect(summary).toEqual({
      sentences: [
        {
          text: 'Sponsored H.R. 12 and voted yes on it.',
          cites: [
            { itemUrl: '/measures/fixture-measure?label=1', label: 'H.R. 12' },
            {
              itemUrl: '/c/fixture-person/record/rent-housing?vote=fixture-roll-call',
              label: 'H.R. 12',
            },
          ],
        },
        {
          text: 'Said "Fixture words on rent." on the official site.',
          cites: [
            {
              itemUrl: `/c/fixture-person/record/rent-housing?quote=${encodeURIComponent(QUOTE)}`,
              label: 'fixture.example.test',
            },
          ],
        },
      ],
      tier: 1,
      modelTier: 'haiku',
      generatedAt: '2026-12-01T05:00:00.000Z',
      quotes: [
        { quote: 'Fixture words on rent.', sourceUrl: 'https://fixture.example.test/words' },
      ],
    });
    expect(PositionSummarySchema.parse(summary)).toEqual(summary);
  });

  it('a stale hash, a held cite and an unresolvable cite each give null', () => {
    // The tier is one of the hash's inputs: a person now in another tier makes the hash stale.
    expect(positionSummaryCurrent(stored({ currentTiers: [2] }))).toBe(false);
    expect(servablePositionSummary(stored({ currentTiers: [2] }), SHOWN, new Set())).toBeNull();
    expect(servablePositionSummary(stored({ currentTiers: [] }), SHOWN, new Set())).toBeNull();
    expect(servablePositionSummary(stored({ inputHash: 'stale' }), SHOWN, new Set())).toBeNull();
    expect(servablePositionSummary(stored(), SHOWN, new Set([VOTE]))).toBeNull();
    expect(servablePositionSummary(stored(), SHOWN, new Set([QUOTE]))).toBeNull();
    const withoutVote = new Map(SHOWN);
    withoutVote.delete(VOTE);
    expect(servablePositionSummary(stored(), withoutVote, new Set())).toBeNull();
  });

  it('no stored row, a sentence with no cite and a tier outside 1 to 4 each give null', () => {
    expect(servablePositionSummary(null, SHOWN, new Set())).toBeNull();
    expect(servablePositionSummary(undefined, SHOWN, new Set())).toBeNull();
    expect(
      servablePositionSummary(
        stored({ sentences: [{ text: 'Voted yes.', cites: [] }] }),
        SHOWN,
        new Set(),
      ),
    ).toBeNull();
    expect(servablePositionSummary(stored({ sentences: [] }), SHOWN, new Set())).toBeNull();
    expect(
      servablePositionSummary(stored({ tier: 5, currentTiers: [5] }), SHOWN, new Set()),
    ).toBeNull();
  });

  it('an own-words cite sends its quote only from a sentence that quotes it', () => {
    const summary = servablePositionSummary(
      stored({ sentences: [{ text: 'Spoke on rent on the official site.', cites: [QUOTE] }] }),
      SHOWN,
      new Set(),
    );
    expect(summary?.quotes).toEqual([]);
    expect(summary?.sentences[0]?.cites[0]?.label).toBe('fixture.example.test');
  });

  it('a held key the summary does not cite leaves it servable', () => {
    expect(
      servablePositionSummary(stored(), SHOWN, new Set(['another-roll-call|fixture-person'])),
    ).not.toBeNull();
  });
});
