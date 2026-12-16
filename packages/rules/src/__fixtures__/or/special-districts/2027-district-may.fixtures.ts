// The 2027 local elections calendar of the Secretary of State's County, City, and District Candidate
// Manual (rev. 11/2025), as the City of Stayton's elections officer publishes it: the May 18, 2027
// regular district election with the deadline for candidates other than elected incumbents.
import type { RulesFixture } from '../../../types.ts';
import { LIBRARY_BOARD_MEMBER } from './offices.ts';

const MAY_2027 = { date: '2027-05-18', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State: County, City, and District Candidate Manual (rev. 11/2025), 2027 Local Elections Calendar, published by the City of Stayton',
    url: 'https://www.staytonoregon.gov/page/open/6271/0/State%20of%20Oregon%20County-City-District-Candidates-Manual.pdf',
    retrievedOn: '2026-12-09',
    sha256: '47acc63e1d9e8a2e9aa11990a6969b9957fdb590597efa34abbb62a3473636d0',
  },
  contests: [
    {
      id: 'or-2027-contests-libraryBoardMember',
      office: LIBRARY_BOARD_MEMBER,
      year: 2027,
      expect: [MAY_2027],
      quote: '2027 Local Elections Calendar Last day for March 9 May 18 August 24 November 2',
    },
  ],
  cases: [
    {
      id: 'or-2027-may-libraryBoardMember',
      office: LIBRARY_BOARD_MEMBER,
      contest: MAY_2027,
      expect: [{ track: 'nonpartisan', closesOn: '2027-03-18' }],
      quote:
        'Candidates to file for Office with County Elections Official → verified signatures or $10 filing fee (ORS 255.235) January 7* March 18* June 24* September 2*',
    },
  ],
};
