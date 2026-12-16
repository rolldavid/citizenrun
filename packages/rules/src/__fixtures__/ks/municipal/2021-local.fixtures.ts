// The 2021 municipal primary (2021-08-03) and general election (2021-11-02) on the Finney County
// Clerk's election calendar: the declaration of a city office due by noon, June 1.
import type { RulesFixture } from '../../../types.ts';
import { cityCases, cityContests } from './offices.ts';

const PRIMARY_ROW =
  '8/3/20217:00 a.m. - 7:00 p.m.PRIMARY ELECTION DAYFirst Tuesday following the first Monday in AugustKSA 25-21a01 (odd-numbered years)';
const GENERAL_ROW =
  '11/2/20217:00 a.m. - 7:00 p.m.GENERAL ELECTION DAYFirst Tuesday following the first Monday in NovemberKSA 25-21a01 (odd-numbered years)';
const FILING =
  '6/1/202112:00 p.m. (noon)Candidate Filing DeadlineCandidate filing and withdrawal deadline (Noon)KSA 25-205';

const PRIMARY = { date: '2021-08-03', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'KS',
  source: {
    title: 'Finney County, Kansas: 2021 Election Archive (2021 Election Calendar)',
    url: 'https://finneycounty.org/819/2021-Election-Archive',
    retrievedOn: '2026-12-14',
    sha256: '0e45fbbbe8248ff4b9af68a95627d9ca2c347bf980ff7474aff1cb4e022def2b',
  },
  contests: cityContests(2021, '2021-08-03', '2021-11-02', `${PRIMARY_ROW} ${GENERAL_ROW}`),
  cases: [
    ...cityCases(
      'ks-2021-city-declaration',
      PRIMARY,
      [{ track: 'nonpartisan', closesOn: '2021-06-01', closesTime: '12:00' }],
      FILING,
    ),
  ],
};
