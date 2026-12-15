// The 2023 municipal primary (2023-08-01) and general election (2023-11-07) on the Finney County
// Clerk's election calendar: the declaration of a city office due by noon, June 1.
import type { RulesFixture } from '../../../types.ts';
import { cityCases, cityContests } from './offices.ts';

const PRIMARY_ROW = '8/1/20237:00 a.m. - 7:00 p.m.PRIMARY ELECTION DAYFirst Tuesday in August;';
const GENERAL_ROW =
  '11/7/20237:00 a.m. - 7:00 p.m.GENERAL ELECTION DAYFirst Tuesday following the first Monday in November;';
const FILING =
  '6/1/202312:00 p.m. (noon)Candidate Filing DeadlineCandidate filing and withdrawal deadline (Noon)KSA 25-205';

const PRIMARY = { date: '2023-08-01', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'Finney County, Kansas: 2023 Election Information (2023 Election Calendar)',
    url: 'https://finneycounty.org/836/2023-Election',
    retrievedOn: '2026-12-14',
    sha256: '9611f007a4da40e4033d65ec7f9635a3e5ce138a98773059d600c2b2506194b3',
  },
  contests: cityContests(2023, '2023-08-01', '2023-11-07', `${PRIMARY_ROW} ${GENERAL_ROW}`),
  cases: [
    ...cityCases(
      'ks-2023-city-declaration',
      PRIMARY,
      [{ track: 'nonpartisan', closesOn: '2023-06-01', closesTime: '12:00' }],
      FILING,
    ),
  ],
};
