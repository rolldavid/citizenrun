// The 2021 municipal primary and election, as the Department of State's 2021 Election Calendar
// publishes them: the last day to file nomination papers, August 1, fell on a Sunday and moved to
// Monday, August 2.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_DIRECTORS } from './offices.ts';

const DATES = 'MUNICIPAL PRIMARY May 18 … MUNICIPAL ELECTION November 2';
const PETITIONS =
  'First day to circulate and file nomination petitions February 16 Last day to circulate and file nomination petitions March 9 … Last day for withdrawal by candidates who filed nomination petitions March 24';
const PAPERS =
  'First day to circulate and file nomination papers March 10 … Last day to circulate and file nomination papers August 2';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Pennsylvania Department of State, 2021 Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2021-Election-Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a0807a818185d0b6ae602bb7f50c1053ed7502dbb154aaf72396324e053afe59',
  },
  contests: [
    {
      id: 'pa-2021-contests-schoolDirectors',
      office: SCHOOL_DIRECTORS,
      year: 2021,
      expect: [
        { date: '2021-05-18', kind: 'primary', party: 'democratic' },
        { date: '2021-05-18', kind: 'primary', party: 'republican' },
        { date: '2021-11-02', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'pa-2021-municipal-schoolDirectors-democratic',
      office: SCHOOL_DIRECTORS,
      contest: { date: '2021-05-18', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2021-02-16',
          petitionOpens: '2021-02-16',
          closesOn: '2021-03-09',
          petitionDue: '2021-03-09',
          closesTime: null,
          withdrawalDeadline: '2021-03-24',
        },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2021-municipal-schoolDirectors-independent',
      office: SCHOOL_DIRECTORS,
      contest: { date: '2021-11-02', kind: 'general', party: null },
      expect: [{ track: 'independent', opensOn: '2021-03-10', closesOn: '2021-08-02' }],
      quote: PAPERS,
    },
  ],
};
