// The 2023 municipal primary and election, as the Department of State's 2023 Municipal Election
// Calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_DIRECTORS } from './offices.ts';

const DATES = 'MUNICIPAL PRIMARY … May 16 … MUNICIPAL ELECTION … November 7';
const PETITIONS =
  'First day to circulate and file nomination petitions … February 14 Last day to circulate and file nomination petitions … March 7 … Last day for withdrawal by candidates who filed nomination petitions …March 22';
const PAPERS =
  'First day to circulate and file nomination papers … March 8 … Last day to circulate and file nomination papers … August 1';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Pennsylvania Department of State, 2023 Municipal Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2023%20Municipal%20Election%20Calendar%20FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: '985900febee420b56944418e6673d14ff51526b8fc3bff3624984d50bcf86947',
  },
  contests: [
    {
      id: 'pa-2023-contests-schoolDirectors',
      office: SCHOOL_DIRECTORS,
      year: 2023,
      expect: [
        { date: '2023-05-16', kind: 'primary', party: 'democratic' },
        { date: '2023-05-16', kind: 'primary', party: 'republican' },
        { date: '2023-11-07', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'pa-2023-municipal-schoolDirectors-republican',
      office: SCHOOL_DIRECTORS,
      contest: { date: '2023-05-16', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-02-14',
          petitionOpens: '2023-02-14',
          closesOn: '2023-03-07',
          petitionDue: '2023-03-07',
          closesTime: null,
          withdrawalDeadline: '2023-03-22',
        },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2023-municipal-schoolDirectors-independent',
      office: SCHOOL_DIRECTORS,
      contest: { date: '2023-11-07', kind: 'general', party: null },
      expect: [{ track: 'independent', opensOn: '2023-03-08', closesOn: '2023-08-01' }],
      quote: PAPERS,
    },
  ],
};
