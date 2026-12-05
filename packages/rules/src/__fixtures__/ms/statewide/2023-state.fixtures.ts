import type { ContestRef, RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  COMMISSIONER_OF_INSURANCE,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  PSC_NORTHERN,
  SECRETARY_OF_STATE,
  STATE_REPRESENTATIVE,
  STATE_SENATOR,
  STATE_TREASURER,
} from './offices.ts';

const DAYS =
  'Primary Election Day ............................................................................. Tuesday, August 8, 2023 Primary Runoff Election Day .............................................................. Tuesday, August 29, 2023 General/Special Election Day ........................................................... Tuesday, November 7, 2023 General/Special Runoff Election Day ............................................. Tuesday, November 28, 2023';
const STATE_OFFICES =
  'State Offices Governor, Lieutenant Governor, Secretary of State, Attorney General, State Auditor, State Treasurer, Commissioner of Insurance, Commissioner of Agriculture and Commerce Qualifying Period Begins .............................................................Tuesday, January 3, 2023 Qualifying Period Ends ....................................... 5:00 p.m., Wednesday, February 1, 2023';
const LEGISLATURE =
  'State Senator and State Representative Qualifying Period Begins .............................................................Tuesday, January 3, 2023 Qualifying Period Ends ....................................... 5:00 p.m., Wednesday, February 1, 2023';
const STATE_DISTRICT =
  'State District Offices Transportation Commissioners, Public Service Commissioners, District Attorney Qualifying Period Begins .............................................................Tuesday, January 3, 2023 Qualifying Period Ends ....................................... 5:00 p.m., Wednesday, February 1, 2023';

const PRIMARY: ContestRef = { date: '2023-08-08', kind: 'primary', party: 'republican' };
const GENERAL: ContestRef = { date: '2023-11-07', kind: 'general', party: null };

const OFFICES = [
  ['governor', GOVERNOR, STATE_OFFICES],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR, STATE_OFFICES],
  ['secretary-of-state', SECRETARY_OF_STATE, STATE_OFFICES],
  ['attorney-general', ATTORNEY_GENERAL, STATE_OFFICES],
  ['state-treasurer', STATE_TREASURER, STATE_OFFICES],
  ['insurance', COMMISSIONER_OF_INSURANCE, STATE_OFFICES],
  ['psc-northern', PSC_NORTHERN, STATE_DISTRICT],
  ['state-senate', STATE_SENATOR, LEGISLATURE],
  ['state-house', STATE_REPRESENTATIVE, LEGISLATURE],
] as const;

function both(date: string, kind: 'primary' | 'primary_runoff'): ContestRef[] {
  return [
    { date, kind, party: 'republican' },
    { date, kind, party: 'democratic' },
  ];
}

const PRIMARIES = [...both('2023-08-08', 'primary'), ...both('2023-08-29', 'primary_runoff')];

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: '2023 Candidate Qualifying Guide, Mississippi Secretary of State (revised October 2022)',
    url: 'https://www.sos.ms.gov/content/documents/elections/2023/2023%20Candidate%20Qualifying%20Guide.pdf',
    retrievedOn: '2026-12-04',
    sha256: '26c35239e8d3ff7d2b459a1f60c5cdf0ea464307b892303369b858bf67c48758',
  },
  contests: [
    {
      id: 'ms-2023-governor-contests',
      office: GOVERNOR,
      year: 2023,
      expect: [
        ...PRIMARIES,
        GENERAL,
        { date: '2023-11-28', kind: 'general_runoff', party: null },
      ],
      quote: DAYS,
    },
    {
      id: 'ms-2023-state-senate-contests',
      office: STATE_SENATOR,
      year: 2023,
      expect: [...PRIMARIES, GENERAL],
      quote: DAYS,
    },
    {
      id: 'ms-2023-psc-northern-contests',
      office: PSC_NORTHERN,
      year: 2023,
      expect: [...PRIMARIES, GENERAL],
      quote: DAYS,
    },
  ],
  cases: OFFICES.flatMap(([name, office, quote]) => [
    {
      id: `ms-2023-primary-${name}-party`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', closesOn: '2023-02-01', closesTime: '17:00' }],
      quote,
    },
    {
      id: `ms-2023-general-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          closesOn: '2023-02-01',
          closesTime: '17:00',
          petitionDue: '2023-02-01',
        },
      ],
      quote,
    },
  ]),
};
