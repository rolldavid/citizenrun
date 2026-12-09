// The Secretary of State's 2026 Election Calendar and Highlights, as the Decatur County Board of
// Elections publishes it: the general primary and nonpartisan election of 19 May 2026, its runoff
// of 16 June, the November election of 3 November and its runoff of 1 December, the qualifying
// week of 2 to 6 March, and the independent nomination petition period of 22 June to 14 July.
import type { RulesFixture } from '../../../types.ts';
import { FULTON_BOARD, SUPERINTENDENT } from './offices.ts';

const QUALIFYING =
  'March 2, 2026 – 9AM through March 6, 2026 – 12PM CANDIDATE QUALIFYING WEEK/PERIOD FOR MAY PRIMARY AND NOVEMBER GENERAL';
const ELECTIONS =
  'General Primary Election/Nonpartisan Election 05/19/2026 04/27/26 – 05/15/26 04/20/2026 General Primary Election/Nonpartisan Runoff 06/16/2026';

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: '2026 Election Calendar and Highlights (Decatur County Board of Elections)',
    url: 'https://www.decaturcountyga.gov/wp-content/uploads/2025/12/2026-Elections-Calendar_0.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'c5b550110fa655f83e72df61898735914668a5b6ac285ec4caf93af1606aaac3',
  },
  contests: [
    {
      id: 'ga-2026-nonpartisan-fultonBoardOfEducation-contests',
      office: FULTON_BOARD,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'general', party: null },
        { date: '2026-06-16', kind: 'general_runoff', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      // The parties are those of the 2026 sample ballots that list the office (the part's
      // PARTIES_LISTED and REPUBLICAN_LISTED); the dates are the calendar's.
      id: 'ga-2026-stateSchoolSuperintendent-contests',
      office: SUPERINTENDENT,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'primary', party: 'democratic' },
        { date: '2026-05-19', kind: 'primary', party: 'republican' },
        { date: '2026-06-16', kind: 'primary_runoff', party: 'democratic' },
        { date: '2026-06-16', kind: 'primary_runoff', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
        { date: '2026-12-01', kind: 'general_runoff', party: null },
      ],
      quote: `${ELECTIONS} … General Election/Special Election 11/03/2026 10/13/26 – 10/30/26 10/05/2026 General Election/Special Election Runoff 12/01/2026`,
    },
  ],
  cases: [
    {
      id: 'ga-2026-nonpartisan-fultonBoardOfEducation',
      office: FULTON_BOARD,
      contest: { date: '2026-05-19', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2026-03-02', closesOn: '2026-03-06', closesTime: '12:00' },
      ],
      quote: QUALIFYING,
    },
    {
      id: 'ga-2026-primary-stateSchoolSuperintendent',
      office: SUPERINTENDENT,
      contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-03-02',
          closesOn: '2026-03-06',
          closesTime: '12:00',
        },
      ],
      quote: QUALIFYING,
    },
    {
      id: 'ga-2026-general-stateSchoolSuperintendent-independent',
      office: SUPERINTENDENT,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2026-03-02',
          closesOn: '2026-03-06',
          closesTime: '12:00',
          petitionOpens: '2026-06-22',
          petitionDue: '2026-07-14',
        },
      ],
      quote: `${QUALIFYING} … June 22, 2026 9:00 am FIRST DAY TO FILE NOMINATION PETITION-POLITICAL BODY/INDEPENDENT CANDIDATE … July 14, 2026 12:00 p.m. LAST DAY TO FILE NOMINATION PETITION-POLITICAL BODY/INDEPENDENT CANDIDATE`,
    },
  ],
};
