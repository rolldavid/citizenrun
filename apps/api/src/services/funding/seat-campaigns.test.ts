import type { SeatContest } from '@citizenrun/db/records';
import { describe, expect, it } from 'vitest';

import { votesOf } from './seat-campaigns.ts';

const contest = (over: Partial<SeatContest>): SeatContest => ({
  electionDate: '2024-11-05',
  kind: 'general',
  certified: true,
  contested: true,
  totalVotes: 300_000,
  winnerVotes: 150_006,
  marginVotes: 12,
  candidates: 2,
  winners: 1,
  winnerId: null,
  secondId: null,
  ...over,
});

describe('the votes of a contest', () => {
  it('a lead of a few votes is never a lead of nothing', () => {
    expect(votesOf(contest({}))).toEqual({
      winner: 150_006,
      runnerUp: 149_994,
      marginBp: 1,
      tied: false,
    });
  });

  it('equal votes are a tie, with no lead', () => {
    expect(votesOf(contest({ marginVotes: 0, winnerVotes: 150_000 }))).toMatchObject({
      marginBp: null,
      tied: true,
    });
  });

  it.each([
    ['one candidate alone', { candidates: 1 }],
    ['a contest known to have had no opponent', { contested: false }],
    ['no votes on file', { winnerVotes: null }],
    ['a lead that is not on file', { marginVotes: null }],
  ])('%s has no lead', (_, over) => {
    expect(votesOf(contest(over))).toMatchObject({ runnerUp: null, marginBp: null, tied: false });
  });
});
