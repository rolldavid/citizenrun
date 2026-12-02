import type { RulesFixture } from '../../types.ts';
import { COUNTY_CENTRAL_COMMITTEE, STATE_HOUSE } from './offices.ts';

const ELECTION_DAY = '6/7/16 129. PRESIDENTIAL PRIMARY ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: 'June 7, 2016, Presidential Primary Election Calendar',
    url: 'https://elections.cdn.sos.ca.gov/statewide-elections/2016-primary/section-5-primary-election-calendar.pdf',
    retrievedOn: '2026-12-02',
    sha256: 'd7d1a8416b79baa0076000edfaf7cde768418bf4c84278506d668840f3e2a187',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2016-primary-state-house',
      office: STATE_HOUSE,
      contest: { date: '2016-06-07', kind: 'primary', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2016-02-15', closesOn: '2016-03-11', closesTime: '17:00' },
        { track: 'write_in', opensOn: '2016-04-11', closesOn: '2016-05-24' },
      ],
      quote: `2/15/16* 34. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — ALL VOTER-NOMINATED, NON-PRESIDENTIAL CANDIDATES 3/11/16 … (E-113 to E-88) … 3/11/16 55. DECLARATION OF CANDIDACY AND NOMINATION PAPERS (E-88) FILING DEADLINE — ALL VOTER-NOMINATED, NON- [5:00 p.m.] PRESIDENTIAL CANDIDATES No later than 5:00 p.m. on this day … 4/11/16 85. STATEMENT OF WRITE-IN CANDIDACY AND NOMINATION to PAPERS — ALL VOTER-NOMINATED, NON-PRESIDENTIAL 5/24/16 CANDIDATES (E-57 to E-14) … ${ELECTION_DAY}`,
    },
    {
      id: 'ca-2016-primary-county-central-committee',
      office: COUNTY_CENTRAL_COMMITTEE,
      contest: { date: '2016-06-07', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2016-01-01',
          closesOn: '2016-03-11',
          closesTime: '17:00',
        },
      ],
      quote: `1/1/16* 4. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — to MEMBER OF COUNTY CENTRAL COMMITTEE 3/11/16 … (E-158 to E-88) … No later than 5:00 p.m. on this day, candidates for United States Senator, United States Representative in Congress, State Senator, Member of the State Assembly, and Member of the County Central Committee must deliver to the county elections official for filing their declarations of candidacy … ${ELECTION_DAY}`,
    },
  ],
};
