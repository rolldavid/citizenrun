import { describe, expect, it } from 'vitest';
import { filledAt } from './filled-at.ts';

describe('filledAt', () => {
  it('names the caucus or the meeting that fills a party seat', () => {
    expect(filledAt({ partySelection: 'caucus' })).toBe('caucus');
    expect(filledAt({ partySelection: 'party_meeting' })).toBe('party_meeting');
  });

  it('is null for a seat on the ballot, for every other office and for an older answer', () => {
    expect(filledAt({ partySelection: 'primary_ballot' })).toBeNull();
    expect(filledAt({ partySelection: null })).toBeNull();
    expect(filledAt({})).toBeNull();
  });

  it('is null where the next election is known: the seat is filled on that day', () => {
    const vote = {
      id: '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e6f99',
      electionDate: '2027-04-06',
      kind: 'general',
      party: null,
    } as const;
    const seat = { partySelection: 'caucus', nextElection: null } as const;
    expect(filledAt(seat)).toBe('caucus');
    expect(filledAt({ ...seat, nextElection: vote })).toBeNull();
  });
});
