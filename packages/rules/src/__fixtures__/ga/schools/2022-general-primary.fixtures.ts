// The Secretary of State's 2022 State Elections and Voter Registration Calendar, as the Decatur
// County Board of Elections publishes it: the nonpartisan election held with the general primary
// of 24 May 2022, its runoff of 21 June, the qualifying week of 7 to 11 March for party, nonpartisan
// and independent candidates, and the independent nomination petition period of 27 June to 12 July.
import type { RulesFixture } from '../../../types.ts';
import { FULTON_BOARD, SUPERINTENDENT } from './offices.ts';

const QUALIFYING =
  'March 7, 2022 9:00 A.M. Earliest day to qualify for Primary/Nonpartisan and Independent/Political Body Candidates for November General Election. O.C.G.A. § 21-2-153(c)(1)(A) March 11, 2022 12:00 Noon Last day to qualify for Primary/Nonpartisan and Independent/Political Body Candidates for November General Election.';

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: '2022 State Elections & Voter Registration Calendar (Decatur County Board of Elections)',
    url: 'https://www.decaturcountyga.gov/wp-content/uploads/2021/05/2022-State-Short-Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'e111cf8a154c53a261abe50cbf2ab7d7578a649a87971be678f5a52b96436d3d',
  },
  contests: [
    {
      id: 'ga-2022-nonpartisan-fultonBoardOfEducation-contests',
      office: FULTON_BOARD,
      year: 2022,
      expect: [
        { date: '2022-05-24', kind: 'general', party: null },
        { date: '2022-06-21', kind: 'general_runoff', party: null },
      ],
      quote:
        'General Primary Election, Nonpartisan General Election and Special Election Date April 25, 2022 May 24, 2022 General Primary Election, Nonpartisan General Election and Special Election Runoff Date April 25, 2022 June 21, 2022',
    },
  ],
  cases: [
    {
      id: 'ga-2022-nonpartisan-fultonBoardOfEducation',
      office: FULTON_BOARD,
      contest: { date: '2022-05-24', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2022-03-07', closesOn: '2022-03-11', closesTime: '12:00' },
      ],
      quote: QUALIFYING,
    },
    {
      id: 'ga-2022-primary-stateSchoolSuperintendent',
      office: SUPERINTENDENT,
      contest: { date: '2022-05-24', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-03-07',
          closesOn: '2022-03-11',
          closesTime: '12:00',
        },
      ],
      quote: QUALIFYING,
    },
    {
      id: 'ga-2022-general-stateSchoolSuperintendent-independent',
      office: SUPERINTENDENT,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2022-03-07',
          closesOn: '2022-03-11',
          closesTime: '12:00',
          petitionOpens: '2022-06-27',
          petitionDue: '2022-07-12',
        },
      ],
      quote: `${QUALIFYING} … June 27, 2022 9:00 AM Earliest day for an Independent or a Political Body Candidate to file their Nomination Petition to have his/her name placed on the General Election Ballot. … July 12, 2022 12:00 Noon Last day for an Independent or a Political Body Candidate to file their Nomination Petition to have his/her name placed on the General Election Ballot.`,
    },
  ],
};
