// The November 3, 2026 election of the Flint River district's supervisor for Baker County, from the
// State Soil and Water Conservation Commission's notice of election of February 1, 2026 (Region V).
import type { RulesFixture } from '../../../types.ts';
import { FLINT_RIVER_BAKER } from './offices.ts';

const CONTEST = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title:
      'Georgia Soil and Water Conservation Commission: Notice of Election of Soil and Water Conservation District Supervisors, Region V, February 1, 2026',
    url: 'https://gaswcc.georgia.gov/document/document/notice-election-region-5/download',
    retrievedOn: '2026-12-08',
    sha256: 'fccb30953755c54cc945da7e43067f5e01e500cebeae4d5aa4eff10c9e4abe61',
  },
  contests: [
    {
      id: 'ga-2026-contests-flintRiverBaker',
      office: FLINT_RIVER_BAKER,
      year: 2026,
      expect: [CONTEST],
      quote:
        'Notice is hereby given that on November 3, 2026, a non-partisan election will be held to elect 1 supervisor(s) for Baker County in the Flint River Soil and Water Conservation District.',
    },
  ],
  cases: [
    {
      id: 'ga-2026-swcd-flintRiverBaker-petition',
      office: FLINT_RIVER_BAKER,
      contest: CONTEST,
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-03-06',
          closesTime: '12:00',
          petitionDue: '2026-03-06',
        },
      ],
      quote:
        'March 6, 2026, is the last day on which nominations for candidates for the election will be accepted. … Nominating petitions must be received in the office of the Baker County Election Superintendent … no later than 12:00 noon on March 6, 2026.',
    },
  ],
};
