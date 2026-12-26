import { describe, expect, it } from 'vitest';
import type { ElectionView } from '../schemas/civic.ts';
import { nextVoteOf } from './next-vote.ts';

const TODAY = '2027-03-05';
const META: ElectionView['electionDateMeta'] = {
  sourceUrl: 'https://elections.example.test/calendar',
  quote: null,
  confidence: 'high',
  checkedAt: '2027-02-01T12:00:00.000Z',
  ruleCitation: null,
  asOf: '2027-02-01',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

const vote = (
  electionDate: string,
  kind: ElectionView['kind'],
  electionDateMeta: ElectionView['electionDateMeta'] = META,
) => ({ electionDate, kind, electionDateMeta });

describe('nextVoteOf', () => {
  it('is the first election on the day or later, whatever their order', () => {
    const primary = vote('2027-05-04', 'primary');
    const elections = [vote('2027-11-02', 'general'), primary, vote('2027-03-04', 'special')];
    expect(nextVoteOf(elections, TODAY)).toBe(primary);
    const today = vote(TODAY, 'primary_runoff');
    expect(nextVoteOf([...elections, today], TODAY)).toBe(today);
    expect(nextVoteOf([], TODAY)).toBeNull();
  });

  it('a vote on keeping a judge chooses nobody', () => {
    const general = vote('2027-11-02', 'general');
    expect(nextVoteOf([vote('2027-05-04', 'retention'), general], TODAY)).toBe(general);
  });

  it('a date no source states is left out', () => {
    expect(nextVoteOf([vote('2027-05-04', 'primary', null)], TODAY)).toBeNull();
  });

  it('an election after the last day of the government will not be held', () => {
    const elections = [vote('2027-11-02', 'general')];
    expect(nextVoteOf(elections, TODAY, '2027-06-30')).toBeNull();
    expect(nextVoteOf(elections, TODAY, '2027-11-02')).toBe(elections[0]);
  });

  it('of two on one day, the first as they are given', () => {
    const [first, second] = [vote('2027-05-04', 'primary'), vote('2027-05-04', 'primary')];
    expect(nextVoteOf([first, second], TODAY)).toBe(first);
  });
});
