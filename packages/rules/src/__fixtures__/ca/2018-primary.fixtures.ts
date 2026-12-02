import type { RulesFixture } from '../../types.ts';
import { STATE_HOUSE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: 'Section 6: June 5, 2018, Primary Election Calendar',
    url: 'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results/statewide-direct-primary-june-5-2018/primary-election-calendar',
    retrievedOn: '2026-12-02',
    sha256: 'fc1260a599177a912dd7b00452eb2b1d7066a5fa64c75ca9aca1e40f43002d15',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2018-primary-state-house',
      office: STATE_HOUSE,
      contest: { date: '2018-06-05', kind: 'primary', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2018-02-12', closesOn: '2018-03-09', closesTime: '17:00' },
        { track: 'write_in', opensOn: '2018-04-09', closesOn: '2018-05-22' },
      ],
      quote:
        'Declaration of Candidacy and Nomination Papers (#23, #46) Feb 12 [State Holiday]-Mar 9 … Statement of Write-In Candidacy and Nomination Papers (#65, #90) Apr 9- May 22 … Primary Election Day (#108) Jun 5 … Declaration of Candidacy and Nomination Papers - Filing Deadline No later than 5:00 p.m. on this day',
    },
  ],
};
