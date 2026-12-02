import type { RulesFixture } from '../../types.ts';
import { COUNTY_CENTRAL_COMMITTEE, STATE_HOUSE } from './offices.ts';

const ELECTION_DAY = '3/5/24 133. PRESIDENTIAL PRIMARY ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: 'March 5, 2024, Presidential Primary Election Calendar',
    url: 'https://elections.cdn.sos.ca.gov/statewide-elections/2024-primary/section-05-primary-election-calendar.pdf',
    retrievedOn: '2026-12-02',
    sha256: 'c61f928dd531ba800147ca9d6e6ccfcde96b074e43d8182690386918fa437e0f',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2024-primary-state-house',
      office: STATE_HOUSE,
      contest: { date: '2024-03-05', kind: 'primary', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2023-11-13', closesOn: '2023-12-08', closesTime: '17:00' },
        { track: 'write_in', opensOn: '2024-01-08', closesOn: '2024-02-20' },
      ],
      quote: `11/13/23 32. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — to ALL VOTER-NOMINATED, NON-PRESIDENTIAL CANDIDATES 12/8/23 … (E-113 to E-88) … 12/8/23 59. DECLARATION OF CANDIDACY AND NOMINATION PAPERS (E-88) FILING DEADLINE — ALL VOTER-NOMINATED, NON- [5:00 p.m.] PRESIDENTIAL CANDIDATES No later than 5:00 p.m. on this day … 1/8/24 88. STATEMENT OF WRITE-IN CANDIDACY AND NOMINATION to PAPERS — ALL VOTER-NOMINATED, NON-PRESIDENTIAL 2/20/24 CANDIDATES (E-57 to E-14) … ${ELECTION_DAY}`,
    },
    {
      id: 'ca-2024-primary-county-central-committee',
      office: COUNTY_CENTRAL_COMMITTEE,
      contest: { date: '2024-03-05', kind: 'primary', party: 'green' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-09-29',
          closesOn: '2023-12-08',
          closesTime: '17:00',
        },
      ],
      quote: `9/29/23 8. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — to MEMBER OF COUNTY CENTRAL COMMITTEE 12/8/23 … (E-158 to E-88) … 12/8/23 60. DECLARATION OF CANDIDACY AND NOMINATION PAPERS (E-88) FILING DEADLINE — MEMBER OF COUNTY CENTRAL [5:00 p.m.] COMMITTEE No later than 5:00 p.m. on this day, all candidates for Member of the County Central Committee must file … ${ELECTION_DAY}`,
    },
  ],
};
