// The 2025 municipal primary and election, as the Department of State's 2025 Municipal Election
// Calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_DIRECTORS } from './offices.ts';

const DATES = 'MUNICIPAL PRIMARY …May 20 … MUNICIPAL ELECTION … November 4';
const PETITIONS =
  'First day to circulate and file nomination petitions … February 18 Last day to circulate and file nomination petitions … March 11 … Last day for withdrawal by candidates who filed nomination petitions … March 26';
const PAPERS =
  'First day to circulate and file nomination papers… March 12 … Last day to circulate and file nomination papers … August 1';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: 'Pennsylvania Department of State, 2025 Municipal Election Calendar',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2025/2025-municipal-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '96d4feb191cffc4fd363c312b967413ae671e329b9eb95f7852c17be532ae0bd',
  },
  contests: [
    {
      id: 'pa-2025-contests-schoolDirectors',
      office: SCHOOL_DIRECTORS,
      year: 2025,
      expect: [
        { date: '2025-05-20', kind: 'primary', party: 'democratic' },
        { date: '2025-05-20', kind: 'primary', party: 'republican' },
        { date: '2025-11-04', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'pa-2025-municipal-schoolDirectors-democratic',
      office: SCHOOL_DIRECTORS,
      contest: { date: '2025-05-20', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-02-18',
          petitionOpens: '2025-02-18',
          closesOn: '2025-03-11',
          petitionDue: '2025-03-11',
          closesTime: null,
          withdrawalDeadline: '2025-03-26',
        },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2025-municipal-schoolDirectors-republican',
      office: SCHOOL_DIRECTORS,
      contest: { date: '2025-05-20', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-02-18',
          closesOn: '2025-03-11',
          withdrawalDeadline: '2025-03-26',
        },
      ],
      quote: PETITIONS,
    },
    {
      id: 'pa-2025-municipal-schoolDirectors-independent',
      office: SCHOOL_DIRECTORS,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [{ track: 'independent', opensOn: '2025-03-12', closesOn: '2025-08-01' }],
      quote: PAPERS,
    },
  ],
};
