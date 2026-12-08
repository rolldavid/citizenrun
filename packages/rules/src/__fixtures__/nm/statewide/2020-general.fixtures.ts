// The 2020 general election's independent and write-in filing day, the twenty-third day after the
// primary (NMSA 1978, §§ 1-8-52(A), 1-8-66(A)), from the Secretary of State's 2020 Primary Election
// Candidate Information Guide as the Santa Fe County Clerk posts it.
import type { RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR, US_REPRESENTATIVE } from './offices.ts';

const GENERAL = { date: '2020-11-03', kind: 'general', party: null } as const;
const FILING_DAY =
  'June 25, 2020 - INDEPENDENT CANDIDATE, MINOR PARTY CANDIDATE, JUDICIAL RETENTION CANDIDATE AND GENERAL ELECTION WRITE-IN CANDIDATE';

const OFFICES = [
  ['house', REPRESENTATIVE],
  ['senate', SENATOR],
  ['us-house', US_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'Secretary of State 2020 Primary Election Candidate Information Guide (Santa Fe County Clerk copy)',
    url: 'https://www.santafecountynm.gov/media/files/2020%20Candidate%20Information%20Guide_Jan30th.pdf',
    retrievedOn: '2026-12-07',
    sha256: '96cd04f7fcfa908dd14248f1c5e59272b1f24e936ef8c3050e767e2f30fa834e',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `nm-2020-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2020-06-25',
          closesOn: '2020-06-25',
          closesTime: '17:00',
          petitionDue: '2020-06-25',
        },
      ],
      quote: FILING_DAY,
    } as const,
    {
      id: `nm-2020-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2020-06-25', closesTime: '17:00' }],
      quote: FILING_DAY,
    } as const,
  ]),
};
