import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR_2022_DISTRICT } from './offices.ts';

const PRIMARY = { date: '2026-05-05', kind: 'primary', party: 'democratic' } as const;
const OPENS =
  'CAN First day an individual may file a declaration of candidacy with the secretary of state as a major party candidate for nomination to a federal office, a state office, a state legislative office, or a judicial office by a major political party at the 2026 primary election.';
const CLOSES =
  'CAN DEADLINE, by noon, Indianapolis time, for a major party candidate for U.S. Representative, state legislative office, judicial office or prosecuting attorney to file a declaration of candidacy with the Indiana Election Division for the 2026 primary election.';

export const fixture: RulesFixture = {
  state: 'IN',
  source: {
    title:
      '2026 Indiana Election Calendar, Election Administrator’s Edition (Rev. 1, March 16, 2026)',
    url: 'https://www.in.gov/sos/elections/files/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a506611a7081586a836034f5578ed58cb0226a0a4c043390138cc16ab1ef882b',
  },
  contests: [],
  cases: [
    {
      id: 'in-2026-primary-senate-opens',
      office: SENATOR_2022_DISTRICT,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', opensOn: '2026-01-07' }],
      quote: OPENS,
    },
    {
      id: 'in-2026-primary-senate-closes',
      office: SENATOR_2022_DISTRICT,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2026-02-06', closesTime: '12:00' }],
      quote: CLOSES,
    },
    {
      id: 'in-2026-primary-house-closes',
      office: REPRESENTATIVE,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2026-02-06' }],
      quote: CLOSES,
    },
  ],
};
