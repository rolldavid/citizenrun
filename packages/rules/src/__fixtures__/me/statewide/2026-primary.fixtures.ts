// The 2026 June primary of the statewide family's offices, as the Secretary of State's 2026
// Candidate's Guide to Ballot Access states it, from the Legislature's library copy
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, STATE_HOUSE, STATE_SENATE, US_HOUSE, US_SENATE } from './offices.ts';

const PRIMARY_OFFICES =
  'The Primary Elections on June 9, 2026 for U.S. Senate, U.S. Congress, Governor, State Senate, and State Representative to the Legislature will be decided by a system of ranked-choice voting';
const PARTIES =
  'Parties meeting the qualifications of 21-A MRS Chapter 5 are eligible to participate in the Primary Election on June 9, 2026. As of December 29, 2025, Maine has four (4) parties qualified for the 2026 election: Democratic, Green Independent, Libertarian, and Republican.';
const GENERAL_STATE =
  'However, the General Election on November 3, 2026 for Governor, State Senate, and State Representative to the Legislature will be decided by plurality';
const GENERAL_FEDERAL =
  'The General Election on November 3, 2026 for U.S. Senate and U.S. Congress will also be decided by a system of ranked-choice voting';
const FILING =
  'Petitions must be filed with the Secretary of State on or before 5 p.m. on March 16, 2026.';
const PRIMARY_WRITE_IN =
  'By 5 p.m. on Tuesday, March 31, 2026 for the June 9, 2026 Primary Election';

export const fixture: RulesFixture = {
  state: 'ME',
  source: {
    title: "Maine Secretary of State, 2026 Candidate's Guide to Ballot Access",
    url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2026.pdf',
    retrievedOn: '2026-12-04',
    sha256: '6935518580f96eb5461e1008cfbc98a0400438f9d74ae74628069bf3de256695',
  },
  contests: [
    {
      id: 'me-statewide-2026-governor-contests',
      office: GOVERNOR,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: 'democratic' },
        { date: '2026-06-09', kind: 'primary', party: 'green_independent' },
        { date: '2026-06-09', kind: 'primary', party: 'libertarian' },
        { date: '2026-06-09', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_STATE}`,
    },
    {
      id: 'me-statewide-2026-us-senate-contests',
      office: US_SENATE,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: 'democratic' },
        { date: '2026-06-09', kind: 'primary', party: 'green_independent' },
        { date: '2026-06-09', kind: 'primary', party: 'libertarian' },
        { date: '2026-06-09', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_FEDERAL}`,
    },
    {
      id: 'me-statewide-2026-us-house-contests',
      office: US_HOUSE,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: 'democratic' },
        { date: '2026-06-09', kind: 'primary', party: 'green_independent' },
        { date: '2026-06-09', kind: 'primary', party: 'libertarian' },
        { date: '2026-06-09', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_FEDERAL}`,
    },
    {
      id: 'me-statewide-2026-state-senate-contests',
      office: STATE_SENATE,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: 'democratic' },
        { date: '2026-06-09', kind: 'primary', party: 'green_independent' },
        { date: '2026-06-09', kind: 'primary', party: 'libertarian' },
        { date: '2026-06-09', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_STATE}`,
    },
    {
      id: 'me-statewide-2026-state-house-contests',
      office: STATE_HOUSE,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: 'democratic' },
        { date: '2026-06-09', kind: 'primary', party: 'green_independent' },
        { date: '2026-06-09', kind: 'primary', party: 'libertarian' },
        { date: '2026-06-09', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_STATE}`,
    },
  ],
  cases: [
    {
      id: 'me-statewide-2026-primary-governor',
      office: GOVERNOR,
      contest: { date: '2026-06-09', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-03-16',
          closesTime: '17:00',
          petitionDue: '2026-03-16',
        },
        { track: 'write_in', closesOn: '2026-03-31', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2026-primary-us-senate',
      office: US_SENATE,
      contest: { date: '2026-06-09', kind: 'primary', party: 'green_independent' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-03-16',
          closesTime: '17:00',
          petitionDue: '2026-03-16',
        },
        { track: 'write_in', closesOn: '2026-03-31', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2026-primary-us-house',
      office: US_HOUSE,
      contest: { date: '2026-06-09', kind: 'primary', party: 'libertarian' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-03-16',
          closesTime: '17:00',
          petitionDue: '2026-03-16',
        },
        { track: 'write_in', closesOn: '2026-03-31', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2026-primary-state-senate',
      office: STATE_SENATE,
      contest: { date: '2026-06-09', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-03-16',
          closesTime: '17:00',
          petitionDue: '2026-03-16',
        },
        { track: 'write_in', closesOn: '2026-03-31', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2026-primary-state-house',
      office: STATE_HOUSE,
      contest: { date: '2026-06-09', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-03-16',
          closesTime: '17:00',
          petitionDue: '2026-03-16',
        },
        { track: 'write_in', closesOn: '2026-03-31', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
  ],
};
