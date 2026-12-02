import type { RulesFixture } from '../../types.ts';
import { COUNTY_CENTRAL_COMMITTEE, STATE_HOUSE } from './offices.ts';

const ELECTION_DAY = '3/3/20 129. PRESIDENTIAL PRIMARY ELECTION DAY';
const DEADLINE =
  '12/6/19 51. DECLARATION OF CANDIDACY AND NOMINATION PAPERS (E-88) FILING DEADLINE — ALL VOTER-NOMINATED, NON- [5:00 p.m.] PRESIDENTIAL CANDIDATES No later than 5:00 p.m. on this day, candidates for United States Representative … in Congress, State Senator, Member of the State Assembly, and Member of the … County Central Committee must deliver to the county elections official for filing';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: 'March 3, 2020, Presidential Primary Election Calendar',
    url: 'https://elections.cdn.sos.ca.gov/statewide-elections/2020-primary/section-5-primary-calendar.pdf',
    retrievedOn: '2026-12-02',
    sha256: '65d4af5711bdfec61fdd5edcd6ccc0c042e8c48311fe881697608688514dd554',
  },
  contests: [],
  cases: [
    {
      id: 'ca-2020-primary-state-house',
      office: STATE_HOUSE,
      contest: { date: '2020-03-03', kind: 'primary', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2019-11-11', closesOn: '2019-12-06', closesTime: '17:00' },
        { track: 'write_in', opensOn: '2020-01-06', closesOn: '2020-02-18' },
      ],
      quote: `11/11/19 30. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — [State Holiday] ALL VOTER-NOMINATED, NON-PRESIDENTIAL CANDIDATES to … 12/6/19 … (E-113 to E-88) … ${DEADLINE} … 1/6/20 81. STATEMENT OF WRITE-IN CANDIDACY AND NOMINATION to PAPERS — ALL VOTER-NOMINATED, NON-PRESIDENTIAL 2/18/20 CANDIDATES (E-57 to E-14) … ${ELECTION_DAY}`,
    },
    {
      id: 'ca-2020-primary-county-central-committee',
      office: COUNTY_CENTRAL_COMMITTEE,
      contest: { date: '2020-03-03', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2019-09-27',
          closesOn: '2019-12-06',
          closesTime: '17:00',
        },
      ],
      quote: `9/27/19 8. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — to MEMBER OF COUNTY CENTRAL COMMITTEE 12/6/19 … (E-158 to E-88) … ${DEADLINE} … ${ELECTION_DAY}`,
    },
  ],
};
