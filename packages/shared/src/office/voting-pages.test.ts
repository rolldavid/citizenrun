import { describe, expect, it } from 'vitest';
import { VOTING_PAGES, votingPageOf } from './voting-pages.ts';

const OFFICE = { state: 'TX', officeTypeId: 'county-treasurer', endedOn: null };

describe('the page that says where to vote', () => {
  it("is the office's own state's", () => {
    expect(votingPageOf(OFFICE)).toBe('https://www.votetexas.gov/voting/where.html');
    expect(votingPageOf({ ...OFFICE, state: 'VT' })).toBe(VOTING_PAGES['VT']);
  });

  it('is none for the nation, a territory, a state with no confirmed page or a made-up code', () => {
    for (const state of ['US', 'PR', 'WY', 'constructor']) {
      expect(votingPageOf({ ...OFFICE, state }), state).toBeNull();
    }
  });

  it('is none where a body runs its own vote, and none once the government has ended', () => {
    for (const officeTypeId of [
      'coop-board',
      'fire-district-board',
      'hospital-district-board',
      'party-committee',
      'party-precinct-committee',
      'pension-board',
      'public-power-board',
      'soil-water-conservation-board',
      'special-district-other',
      'transit-board',
      'water-district-board',
    ]) {
      expect(votingPageOf({ ...OFFICE, officeTypeId }), officeTypeId).toBeNull();
    }
    expect(votingPageOf({ ...OFFICE, endedOn: '2026-06-30' })).toBeNull();
  });

  it("is none for the offices a state's page does not tell of, and stands for its others", () => {
    for (const [state, officeTypeId] of [
      ['CO', 'mayor'],
      ['CO', 'city-council'],
      ['WV', 'city-officer'],
      ['MN', 'township-board'],
      ['MN', 'township-officer'],
      ['MT', 'school-board'],
      ['NY', 'school-board'],
      ['NY', 'city-council'],
      ['MA', 'township-board'],
      ['MA', 'city-council'],
      ['HI', 'city-officer'],
      ['MD', 'mayor'],
      ['ME', 'township-board'],
      ['SD', 'city-council'],
      ['SD', 'township-officer'],
      ['NM', 'city-council'],
      ['TX', 'city-council'],
      ['TX', 'school-board'],
    ] as const) {
      const office = { ...OFFICE, state, officeTypeId };
      expect(votingPageOf(office), `${state} ${officeTypeId}`).toBeNull();
      expect(votingPageOf({ ...office, state: 'OH' })).toBe(VOTING_PAGES['OH']);
      expect(votingPageOf({ ...office, officeTypeId: 'sheriff' })).toBe(VOTING_PAGES[state]);
    }
  });
});
