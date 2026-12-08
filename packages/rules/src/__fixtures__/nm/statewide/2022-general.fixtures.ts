// The 2022 general election's independent and write-in filing day, the twenty-third day after the
// 7 June primary (NMSA 1978, §§ 1-8-52(A), 1-8-66(A)), from the Secretary of State's 2022 General
// Election Candidate Information page.
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, REPRESENTATIVE, STATE_TREASURER } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const FILING_DAY =
  'Candidate filing day for Independent, Minor Party and Write-In Candidates for the 2022 General Election is THURSDAY, JUNE 30, 2022 – between 9:00am and 5:00pm.';

const OFFICES = [
  ['governor', GOVERNOR],
  ['treasurer', STATE_TREASURER],
  ['house', REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Secretary of State 2022 General Election Candidate Information',
    url: 'https://www.sos.nm.gov/2022-general-election-candidate-information/',
    retrievedOn: '2026-12-07',
    sha256: '150f3706201e20eec83f697c867f5aae306c2cf513baaedc7c344b237ca885d3',
  },
  contests: [],
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `nm-2022-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2022-06-30',
          closesOn: '2022-06-30',
          closesTime: '17:00',
          petitionDue: '2022-06-30',
        },
      ],
      quote: FILING_DAY,
    } as const,
    {
      id: `nm-2022-general-${name}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-06-30', closesTime: '17:00' }],
      quote: FILING_DAY,
    } as const,
  ]),
};
