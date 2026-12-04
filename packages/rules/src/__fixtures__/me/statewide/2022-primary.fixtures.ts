// The 2022 June primary of the statewide family's offices, as the Secretary of State's 2022
// Candidate's Guide to Ballot Access states it, from the Legislature's library copy
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, STATE_HOUSE, STATE_SENATE, US_HOUSE } from './offices.ts';

const PRIMARY_OFFICES =
  'The June 14, 2022 primary elections for U.S. Congress, Governor, State Senate and State Representative to the Legislature will be decided by a system of ranked-choice voting';
const PARTIES =
  'Parties meeting the qualifications of 21-A MRS Chapter 5 are eligible to participate in the Primary Election on June 14, 2022. Parties currently qualified to participate in the 2022 Primary Election are Democratic Party, Green Independent Party, Libertarian Party and Republican Party.';
const GENERAL_STATE =
  'the November 8, 2022 general election for Governor, State Senate and State Representative to the Legislature will be decided by a plurality';
const GENERAL_FEDERAL =
  'The November 8, 2022 general election for U.S. Congress will be decided by a system of ranked-choice voting';
const FILING =
  'Petitions must be filed with the Secretary of State on or before 5 p.m. on March 15, 2022.';
const PRIMARY_WRITE_IN =
  'no later than 60 days prior to the election, which is April 15, 2022 for the Primary Election';

export const fixture: RulesFixture = {
  state: 'ME',
  source: {
    title: "Maine Secretary of State, 2022 Candidate's Guide to Ballot Access",
    url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2022.pdf',
    retrievedOn: '2026-12-04',
    sha256: '90d4de518b1cbd384069638a32facc33fba4ef8fe520fd7f2ede0bf3f7c9a5c1',
  },
  contests: [
    {
      id: 'me-statewide-2022-governor-contests',
      office: GOVERNOR,
      year: 2022,
      expect: [
        { date: '2022-06-14', kind: 'primary', party: 'democratic' },
        { date: '2022-06-14', kind: 'primary', party: 'green_independent' },
        { date: '2022-06-14', kind: 'primary', party: 'libertarian' },
        { date: '2022-06-14', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_STATE}`,
    },
    {
      id: 'me-statewide-2022-us-house-contests',
      office: US_HOUSE,
      year: 2022,
      expect: [
        { date: '2022-06-14', kind: 'primary', party: 'democratic' },
        { date: '2022-06-14', kind: 'primary', party: 'green_independent' },
        { date: '2022-06-14', kind: 'primary', party: 'libertarian' },
        { date: '2022-06-14', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_FEDERAL}`,
    },
    {
      id: 'me-statewide-2022-state-senate-contests',
      office: STATE_SENATE,
      year: 2022,
      expect: [
        { date: '2022-06-14', kind: 'primary', party: 'democratic' },
        { date: '2022-06-14', kind: 'primary', party: 'green_independent' },
        { date: '2022-06-14', kind: 'primary', party: 'libertarian' },
        { date: '2022-06-14', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_STATE}`,
    },
    {
      id: 'me-statewide-2022-state-house-contests',
      office: STATE_HOUSE,
      year: 2022,
      expect: [
        { date: '2022-06-14', kind: 'primary', party: 'democratic' },
        { date: '2022-06-14', kind: 'primary', party: 'green_independent' },
        { date: '2022-06-14', kind: 'primary', party: 'libertarian' },
        { date: '2022-06-14', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${PRIMARY_OFFICES} … ${PARTIES} … ${GENERAL_STATE}`,
    },
  ],
  cases: [
    {
      id: 'me-statewide-2022-primary-governor',
      office: GOVERNOR,
      contest: { date: '2022-06-14', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-03-15',
          closesTime: '17:00',
          petitionDue: '2022-03-15',
        },
        { track: 'write_in', closesOn: '2022-04-15', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2022-primary-us-house',
      office: US_HOUSE,
      contest: { date: '2022-06-14', kind: 'primary', party: 'green_independent' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-03-15',
          closesTime: '17:00',
          petitionDue: '2022-03-15',
        },
        { track: 'write_in', closesOn: '2022-04-15', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2022-primary-state-senate',
      office: STATE_SENATE,
      contest: { date: '2022-06-14', kind: 'primary', party: 'libertarian' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-03-15',
          closesTime: '17:00',
          petitionDue: '2022-03-15',
        },
        { track: 'write_in', closesOn: '2022-04-15', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
    {
      id: 'me-statewide-2022-primary-state-house',
      office: STATE_HOUSE,
      contest: { date: '2022-06-14', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-03-15',
          closesTime: '17:00',
          petitionDue: '2022-03-15',
        },
        { track: 'write_in', closesOn: '2022-04-15', closesTime: '17:00' },
      ],
      quote: `${PRIMARY_OFFICES} … ${FILING} … ${PRIMARY_WRITE_IN}`,
    },
  ],
};
