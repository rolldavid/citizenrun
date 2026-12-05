// The 2022 November general of the statewide family's offices, as the Secretary of State's 2022
// Candidate's Guide to Ballot Access states it, from the Legislature's library copy
// (PIPE-rules-fixtures). The year's contests are in the primary fixture of the same guide.
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, STATE_HOUSE, STATE_SENATE, US_HOUSE } from './offices.ts';

const GENERAL_STATE =
  'the November 8, 2022 general election for Governor, State Senate and State Representative to the Legislature will be decided by a plurality';
const GENERAL_FEDERAL =
  'The November 8, 2022 general election for U.S. Congress will be decided by a system of ranked-choice voting';
const NON_PARTY =
  'Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 1, 2022.';
const REGISTRAR =
  'Petitions must be submitted to the appropriate registrars for certification by 5 p.m., May 25, 2022.';
const GENERAL_WRITE_IN =
  'no later than 60 days prior to the election, which is April 15, 2022 for the Primary Election and September 9, 2022 for the General Election.';

export const fixture: RulesFixture = {
  state: 'ME',
  source: {
    title: "Maine Secretary of State, 2022 Candidate's Guide to Ballot Access",
    url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2022.pdf',
    retrievedOn: '2026-12-04',
    sha256: '90d4de518b1cbd384069638a32facc33fba4ef8fe520fd7f2ede0bf3f7c9a5c1',
  },
  contests: [],
  cases: [
    {
      id: 'me-statewide-2022-general-governor',
      office: GOVERNOR,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-06-01',
          closesTime: '17:00',
          petitionDue: '2022-05-25',
        },
        { track: 'write_in', closesOn: '2022-09-09', closesTime: '17:00' },
      ],
      quote: `${GENERAL_STATE} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2022-general-us-house',
      office: US_HOUSE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-06-01',
          closesTime: '17:00',
          petitionDue: '2022-05-25',
        },
        { track: 'write_in', closesOn: '2022-09-09', closesTime: '17:00' },
      ],
      quote: `${GENERAL_FEDERAL} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2022-general-state-senate',
      office: STATE_SENATE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-06-01',
          closesTime: '17:00',
          petitionDue: '2022-05-25',
        },
        { track: 'write_in', closesOn: '2022-09-09', closesTime: '17:00' },
      ],
      quote: `${GENERAL_STATE} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2022-general-state-house',
      office: STATE_HOUSE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-06-01',
          closesTime: '17:00',
          petitionDue: '2022-05-25',
        },
        { track: 'write_in', closesOn: '2022-09-09', closesTime: '17:00' },
      ],
      quote: `${GENERAL_STATE} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
  ],
};
