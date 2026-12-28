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
});
