// The 2024 June primary of the statewide family's offices, as the Secretary of State's 2024
// Candidate's Guide to Ballot Access states it, from the Legislature's library copy
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { STATE_HOUSE, STATE_SENATE, US_HOUSE, US_SENATE } from './offices.ts';

const PRIMARY_OFFICES =
  'the June 11, 2024 primary elections for U.S. Senate, U.S. Congress, State Senate, and State Representative to the Legislature will be decided by a system of ranked-choice voting';
const PARTIES =
  'Parties meeting the qualifications of 21-A MRS Chapter 5 are eligible to participate in the Primary Election on June 11, 2024. As of 12/29/23, Maine has three (3) parties that are currently qualified for the 2024 election: Democratic, Green Independent, and Republican.';
const GENERAL_STATE =
  'November 5, 2024 General Election for State Senate and State Representative to the Legislature will be decided by a plurality';
const GENERAL_FEDERAL =
  'The November 5, 2024 General Election for President, U.S. Senate and U.S. Congress will be decided by a system of ranked-choice voting';
const FILING =
  'Petitions must be filed with the Secretary of State on or before 5 p.m. on March 15, 2024.';
const PRIMARY_WRITE_IN =
  'By 5 p.m. on Tuesday, April 2, 2024 for the June 11 , 2024 Primary Election';

export const fixture: RulesFixture = {
  state: 'ME',
  source: {
    title: "Maine Secretary of State, 2024 Candidate's Guide to Ballot Access",
    url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2024.pdf',
    retrievedOn: '2026-12-04',
    sha256: '99f2f9772d460396903d7728265e4e53e5d69bb43109b17b002515caae108df1',
  },
  contests: [
    {
      id: 'me-statewide-2024-us-senate-contests',
      office: US_SENATE,
      year: 2024,
      expect: [
        { date: '2024-06-11', kind: 'primary', party: 'democratic' },
        { date: '2024-06-11', kind: 'primary', party: 'green_independent' },
        { date: '2024-06-11', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_FEDERAL}`,
    },
    {
      id: 'me-statewide-2024-us-house-contests',
      office: US_HOUSE,
      year: 2024,
      expect: [
        { date: '2024-06-11', kind: 'primary', party: 'democratic' },
        { date: '2024-06-11', kind: 'primary', party: 'green_independent' },
        { date: '2024-06-11', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_FEDERAL}`,
    },
    {
      id: 'me-statewide-2024-state-senate-contests',
      office: STATE_SENATE,
      year: 2024,
      expect: [
        { date: '2024-06-11', kind: 'primary', party: 'democratic' },
        { date: '2024-06-11', kind: 'primary', party: 'green_independent' },
        { date: '2024-06-11', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_STATE}`,
    },
    {
      id: 'me-statewide-2024-state-house-contests',
      office: STATE_HOUSE,
      year: 2024,
      expect: [
        { date: '2024-06-11', kind: 'primary', party: 'democratic' },
        { date: '2024-06-11', kind: 'primary', party: 'green_independent' },
        { date: '2024-06-11', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_STATE}`,
    },
  ],
  cases: [
    {
      id: 'me-statewide-2024-primary-us-senate',
      office: US_SENATE,
      contest: { date: '2024-06-11', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2024-03-15',
          closesTime: '17:00',
          petitionDue: '2024-03-15',
        },
        { track: 'write_in', closesOn: '2024-04-02', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2024-primary-us-house',
      office: US_HOUSE,
      contest: { date: '2024-06-11', kind: 'primary', party: 'green_independent' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2024-03-15',
          closesTime: '17:00',
          petitionDue: '2024-03-15',
        },
        { track: 'write_in', closesOn: '2024-04-02', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2024-primary-state-senate',
      office: STATE_SENATE,
      contest: { date: '2024-06-11', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2024-03-15',
          closesTime: '17:00',
          petitionDue: '2024-03-15',
        },
        { track: 'write_in', closesOn: '2024-04-02', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2024-primary-state-house',
      office: STATE_HOUSE,
      contest: { date: '2024-06-11', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2024-03-15',
          closesTime: '17:00',
          petitionDue: '2024-03-15',
        },
        { track: 'write_in', closesOn: '2024-04-02', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
  ],
};
