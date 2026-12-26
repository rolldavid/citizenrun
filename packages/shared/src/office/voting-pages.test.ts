import { describe, expect, it } from 'vitest';
import { VOTING_PAGES, votingPageOf } from './voting-pages.ts';

const OFFICE = { state: 'TX', officeTypeId: 'county-treasurer', endedOn: null };

describe('the page that says where and when to vote', () => {
  it("is the office's own state's", () => {
    expect(votingPageOf(OFFICE)).toBe('https://www.votetexas.gov/voting/where.html');
    expect(votingPageOf({ ...OFFICE, state: 'VT' })).toBe(VOTING_PAGES['VT']);
  });

  it('is none for the nation, a territory, a state with no confirmed page or a made-up code', () => {
    for (const state of ['US', 'PR', 'WY', 'constructor']) {
      expect(votingPageOf({ ...OFFICE, state }), state).toBeNull();
    }
  });

  it('is none where members of something vote, and none once the government has ended', () => {
    for (const officeTypeId of [
      'coop-board',
      'party-committee',
      'party-precinct-committee',
      'pension-board',
    ]) {
      expect(votingPageOf({ ...OFFICE, officeTypeId }), officeTypeId).toBeNull();
    }
    expect(votingPageOf({ ...OFFICE, endedOn: '2026-06-30' })).toBeNull();
  });
});
