// The 2026 elections of Special School District No. 1 (Minneapolis): affidavits 84 to 70 days before the August 11 primary, filed with the city's elections office (128D.08).
import type { RulesFixture } from '../../../types.ts';
import { MINNEAPOLIS_AT_LARGE } from './offices.ts';

const OPENS = 'May 19 Candidate filing opens at 8:00 a.m.';
const CLOSES = 'June 2 Candidate filing closes at 5:00 p.m.';
const WITHDRAWAL = 'June 4 Candidate withdrawal deadline.';
const ELECTIONS =
  'the State Primary to be held on August 11, 2026, and the State General Election to be held on November 3, 2026.';
const OFFICES = '2 At-Large School Board Directors';

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: 'City of Minneapolis Elections & Voter Services: 2026 Candidate Information Packet',
    url: 'https://vote.minneapolismn.gov/media/-www-content-assets/documents/2026-Candidate-Info-Packet.pdf',
    retrievedOn: '2026-12-04',
    sha256: '28e4ad01f924040fc93955d2591a8141318949f8594d859020e1c31fb6bc7749',
  },
  contests: [
    {
      id: 'mn-2026-school-primary-general-minneapolis',
      office: MINNEAPOLIS_AT_LARGE,
      year: 2026,
      expect: [
        { date: '2026-08-11', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'mn-2026-school-primary-minneapolis',
      office: MINNEAPOLIS_AT_LARGE,
      contest: { date: '2026-08-11', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-05-19',
          closesOn: '2026-06-02',
          withdrawalDeadline: '2026-06-04',
        },
      ],
      quote: `${OFFICES} … ${OPENS} … ${CLOSES} … ${WITHDRAWAL} … ${ELECTIONS}`,
    },
  ],
};
