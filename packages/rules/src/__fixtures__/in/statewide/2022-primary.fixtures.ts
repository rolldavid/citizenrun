import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR_2022_DISTRICT, US_SENATOR } from './offices.ts';

const PRIMARY = { date: '2022-05-03', kind: 'primary', party: 'democratic' } as const;
const OPENS =
  'CAN First day an individual may file a declaration of candidacy with the secretary of state as a major party candidate for nomination to a federal office, a state legislative office, a judicial or prosecuting attorney office by a major political party at the 2022 primary election.';
const CLOSES =
  'CAN DEADLINE, by noon, Indianapolis time, for a major party candidate for U.S. Representative, state legislative office, judicial office or prosecuting attorney to file a declaration of candidacy with the Indiana Election Division for the 2022 primary election.';
const SENATE_PETITION_OPENS =
  'CAN First day a major party candidate for U.S. Senate in the 2022 primary election may file a petition of nomination with a county voter registration office for certification of petition signatures. (IC 3-8-2-10; IC 3-8-2-4)';
const SENATE_PETITION_DUE =
  'CAN DEADLINE, by noon, for a major party candidate for U.S. Senate to file a petition of nomination to be placed on the primary election ballot with a county voter registration office for verification of petition signatures. (IC 3-8-2-10)';
const SENATE_CLOSES =
  'CAN DEADLINE, by noon, for major party candidate for U.S. Senate to file a petition for placement on the 2022 primary election ballot with the secretary of state following certification of petition signatures by county voter registration offices.';

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: '2022 Indiana Election Calendar, Election Administrator’s Edition',
    url: 'https://www.in.gov/sos/elections/files/2022-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5c433a536b5330ddbddb1b5ac2e83b810b760c229db030cccf66504e9be0788e',
  },
  contests: [],
  cases: [
    {
      id: 'in-2022-primary-senate-opens',
      office: SENATOR_2022_DISTRICT,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', opensOn: '2022-01-05' }],
      quote: OPENS,
    },
    {
      id: 'in-2022-primary-senate-closes',
      office: SENATOR_2022_DISTRICT,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2022-02-04', closesTime: '12:00' }],
      quote: CLOSES,
    },
    {
      id: 'in-2022-primary-house-closes',
      office: REPRESENTATIVE,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2022-02-04' }],
      quote: CLOSES,
    },
    {
      id: 'in-2022-primary-us-senate-petition-opens',
      office: US_SENATOR,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', petitionOpens: '2022-01-05' }],
      quote: SENATE_PETITION_OPENS,
    },
    {
      id: 'in-2022-primary-us-senate-petition-due',
      office: US_SENATOR,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', petitionDue: '2022-02-01' }],
      quote: SENATE_PETITION_DUE,
    },
    {
      id: 'in-2022-primary-us-senate-closes',
      office: US_SENATOR,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2022-02-04', closesTime: '12:00' }],
      quote: SENATE_CLOSES,
    },
  ],
};
