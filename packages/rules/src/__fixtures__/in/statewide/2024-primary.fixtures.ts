import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, REPRESENTATIVE, SENATOR_2024_DISTRICT } from './offices.ts';

const PRIMARY = { date: '2024-05-07', kind: 'primary', party: 'republican' } as const;
const OPENS =
  'CAN First day an individual may file a declaration of candidacy with the secretary of state as a major party candidate for nomination to a federal office, a state office, a state legislative office, or a judicial office by a major political party at the 2024 primary election.';
const CLOSES =
  'CAN DEADLINE, by noon, Indianapolis time, for a major party candidate for U.S. Representative, state legislative office, or judicial office to file a declaration of candidacy with the Indiana Election Division for the 2024 primary election.';
const GOVERNOR_PETITION_OPENS =
  'CAN First day a major party candidate for President, United States Senator, or Governor in the 2024 primary election may file a petition of nomination with a county voter registration office for verification of petition signatures. (IC 3-8-2-10; IC 3-8-3-4; IC 3-8-2-4)';
const GOVERNOR_PETITION_DUE =
  'CAN DEADLINE, by noon, for a major party candidate for U.S. Senator or Governor to file a petition of nomination with a county voter registration office for verification of petition signatures. (IC 3-8-2-10)';
const GOVERNOR_CLOSES =
  'CAN DEADLINE, by noon, for a major party (Democratic or Republican) candidate for U.S. Senator or Governor to file petition for placement on the 2024 primary election ballot with the secretary of state or Indiana Election Division following certification of petition signatures by county voter registration offices';

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title: '2024 Indiana Election Calendar, Election Administrator’s Edition',
    url: 'https://www.in.gov/sos/elections/files/2024-Election-Calendar-Election-Administrators-Edition.FINAL.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'fbcf5da31c243e945d38bd7d7b65d8fe01d8dbb0aea8c18d517c285cc50c3245',
  },
  contests: [],
  cases: [
    {
      id: 'in-2024-primary-governor-opens',
      office: GOVERNOR,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', opensOn: '2024-01-10' }],
      quote: OPENS,
    },
    {
      id: 'in-2024-primary-governor-closes',
      office: GOVERNOR,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2024-02-09', closesTime: '12:00' }],
      quote: GOVERNOR_CLOSES,
    },
    {
      id: 'in-2024-primary-governor-petition-opens',
      office: GOVERNOR,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'party_primary', petitionOpens: '2024-01-10' }],
      quote: GOVERNOR_PETITION_OPENS,
    },
    {
      id: 'in-2024-primary-governor-petition-due',
      office: GOVERNOR,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'party_primary', petitionDue: '2024-02-06' }],
      quote: GOVERNOR_PETITION_DUE,
    },
    {
      id: 'in-2024-primary-senate-closes',
      office: SENATOR_2024_DISTRICT,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2024-02-09', closesTime: '12:00' }],
      quote: CLOSES,
    },
    {
      id: 'in-2024-primary-house-closes',
      office: REPRESENTATIVE,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2024-02-09' }],
      quote: CLOSES,
    },
  ],
};
