// The 2026 November general of the statewide family's offices, as the Secretary of State's 2026
// Candidate's Guide to Ballot Access states it, from the Legislature's library copy
// (PIPE-rules-fixtures). The year's contests are in the primary fixture of the same guide.
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, STATE_HOUSE, STATE_SENATE, US_HOUSE, US_SENATE } from './offices.ts';

const GENERAL_STATE =
  'However, the General Election on November 3, 2026 for Governor, State Senate, and State Representative to the Legislature will be decided by plurality';
const GENERAL_FEDERAL =
  'The General Election on November 3, 2026 for U.S. Senate and U.S. Congress will also be decided by a system of ranked-choice voting';
const NON_PARTY =
  'Petitions must be filed with the Secretary of State on or before 5:00 p.m. on June 1, 2026.';
const REGISTRAR =
  'Petitions must be submitted to the appropriate registrars for certification by 5 p.m. on May 26, 2026.';
const GENERAL_WRITE_IN =
  'By 5 p.m. on Tuesday, August 25, 2026 for the November 3, 2026 General Election.';

export const fixture: RulesFixture = {
  state: 'ME',
  source: {
    title: "Maine Secretary of State, 2026 Candidate's Guide to Ballot Access",
    url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2026.pdf',
    retrievedOn: '2026-12-04',
    sha256: '6935518580f96eb5461e1008cfbc98a0400438f9d74ae74628069bf3de256695',
  },
  contests: [],
  cases: [
    {
      id: 'me-statewide-2026-general-governor',
      office: GOVERNOR,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-06-01',
          closesTime: '17:00',
          petitionDue: '2026-05-26',
        },
        { track: 'write_in', closesOn: '2026-08-25', closesTime: '17:00' },
      ],
      quote: `${GENERAL_STATE} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2026-general-us-senate',
      office: US_SENATE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-06-01',
          closesTime: '17:00',
          petitionDue: '2026-05-26',
        },
        { track: 'write_in', closesOn: '2026-08-25', closesTime: '17:00' },
      ],
      quote: `${GENERAL_FEDERAL} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2026-general-us-house',
      office: US_HOUSE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-06-01',
          closesTime: '17:00',
          petitionDue: '2026-05-26',
        },
        { track: 'write_in', closesOn: '2026-08-25', closesTime: '17:00' },
      ],
      quote: `${GENERAL_FEDERAL} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2026-general-state-senate',
      office: STATE_SENATE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-06-01',
          closesTime: '17:00',
          petitionDue: '2026-05-26',
        },
        { track: 'write_in', closesOn: '2026-08-25', closesTime: '17:00' },
      ],
      quote: `${GENERAL_STATE} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2026-general-state-house',
      office: STATE_HOUSE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-06-01',
          closesTime: '17:00',
          petitionDue: '2026-05-26',
        },
        { track: 'write_in', closesOn: '2026-08-25', closesTime: '17:00' },
      ],
      quote: `${GENERAL_STATE} … ${NON_PARTY} … ${REGISTRAR} … ${GENERAL_WRITE_IN}`,
    },
  ],
};
