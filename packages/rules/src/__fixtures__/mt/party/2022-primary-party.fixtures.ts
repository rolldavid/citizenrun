// The precinct committee seats at the June 7, 2022 primary, from the Lincoln County election
// administrator's notice of opening of filing for office.
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEE_FEMALE, PRECINCT_COMMITTEE_MALE } from './offices.ts';

const FILING =
  'NOTICE IS HEREBY GIVEN that filing for the Federal Primary Election on June 7, 2022, opens on January 13, 2022, and will close on March 14, 2022, at 5 p.m.';
const SEATS =
  'Precinct Committee Member 2 years No Fee Precinct Committee Woman: Precincts 1-14 Precinct Committee Man: Precincts 1-14';
const PARTIES = [
  { date: '2022-06-07', kind: 'primary', party: 'democratic' },
  { date: '2022-06-07', kind: 'primary', party: 'republican' },
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title:
      'Notice of Opening of Filing for Office, Federal Primary 2022 (Lincoln County Election Administrator, dated January 7, 2022)',
    url: 'https://lincolncountymt.us/wp-content/uploads/2016/07/PUBLIC_NOTICE_OF_OPENING_OF_FILING_FOR_OFFICE_-_Federal_Primary_2022_-_updated.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'd5b3f677cf9bf7c1120338ce1964b61af149e2b71ed13f3660dedf02b8c3b678',
  },
  contests: [
    {
      id: 'mt-2022-precinct-committee-male-contests',
      office: PRECINCT_COMMITTEE_MALE,
      year: 2022,
      expect: PARTIES,
      quote: `${FILING} … ${SEATS}`,
    },
    {
      id: 'mt-2022-precinct-committee-female-contests',
      office: PRECINCT_COMMITTEE_FEMALE,
      year: 2022,
      expect: PARTIES,
      quote: `${FILING} … ${SEATS}`,
    },
  ],
  cases: [
    {
      id: 'mt-2022-primary-precinctCommitteeMale',
      office: PRECINCT_COMMITTEE_MALE,
      contest: { date: '2022-06-07', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-01-13',
          closesOn: '2022-03-14',
          closesTime: '17:00',
        },
      ],
      quote: `${FILING} … ${SEATS}`,
    },
    {
      id: 'mt-2022-primary-precinctCommitteeFemale',
      office: PRECINCT_COMMITTEE_FEMALE,
      contest: { date: '2022-06-07', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-01-13',
          closesOn: '2022-03-14',
          closesTime: '17:00',
        },
      ],
      quote: `${FILING} … ${SEATS}`,
    },
  ],
};
