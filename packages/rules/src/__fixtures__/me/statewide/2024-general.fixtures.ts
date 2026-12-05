// The 2024 November general of the statewide family's offices, as the Secretary of State's 2024
// Candidate's Guide to Ballot Access states it, from the Legislature's library copy
// (PIPE-rules-fixtures). The year's contests are in the primary fixture of the same guide.
import type { RulesFixture } from '../../../types.ts';
import { STATE_HOUSE, STATE_SENATE, US_HOUSE, US_SENATE } from './offices.ts';

const GENERAL_STATE =
  'November 5, 2024 General Election for State Senate and State Representative to the Legislature will be decided by a plurality';
const GENERAL_FEDERAL =
  'The November 5, 2024 General Election for President, U.S. Senate and U.S. Congress will be decided by a system of ranked-choice voting';
const NON_PARTY =
  'Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 3, 2024.';
const REGISTRAR =
  'Petitions must be submitted to the appropriate registrars for certification by 5 p.m., May 28, 2024.';
const GENERAL_WRITE_IN =
  'By 5 p.m. on Tuesday, August 27, 2024 for the November 5, 2024 General Election.';

export const fixture: RulesFixture = {
  state: 'ME',
  source: {
    title: "Maine Secretary of State, 2024 Candidate's Guide to Ballot Access",
    url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2024.pdf',
    retrievedOn: '2026-12-04',
    sha256: '99f2f9772d460396903d7728265e4e53e5d69bb43109b17b002515caae108df1',
  },
  contests: [],
  cases: [
    {
      id: 'me-statewide-2024-general-us-senate',
      office: US_SENATE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-06-03',
          closesTime: '17:00',
          petitionDue: '2024-05-28',
        },
        { track: 'write_in', closesOn: '2024-08-27', closesTime: '17:00' },
      ],
      quote: `${GENERAL_FEDERAL} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2024-general-us-house',
      office: US_HOUSE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-06-03',
          closesTime: '17:00',
          petitionDue: '2024-05-28',
        },
        { track: 'write_in', closesOn: '2024-08-27', closesTime: '17:00' },
      ],
      quote: `${GENERAL_FEDERAL} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2024-general-state-senate',
      office: STATE_SENATE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-06-03',
          closesTime: '17:00',
          petitionDue: '2024-05-28',
        },
        { track: 'write_in', closesOn: '2024-08-27', closesTime: '17:00' },
      ],
      quote: `${GENERAL_STATE} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2024-general-state-house',
      office: STATE_HOUSE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-06-03',
          closesTime: '17:00',
          petitionDue: '2024-05-28',
        },
        { track: 'write_in', closesOn: '2024-08-27', closesTime: '17:00' },
      ],
      quote: `${GENERAL_STATE} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
  ],
};
