// The 2022 nonpartisan election, as Decatur County publishes the 2022 state elections calendar (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SUPERIOR_ATLANTA, SUPREME } from './offices.ts';

const ELECTION =
  'General Primary Election, Nonpartisan General Election and Special Election Date April 25, 2022 May 24, 2022';
const RUNOFF =
  'General Primary Election, Nonpartisan General Election and Special Election Runoff Date April 25, 2022 June 21, 2022';
const OPENS =
  'March 7, 2022 9:00 A.M. Earliest day to qualify for Primary/Nonpartisan and Independent/Political Body Candidates for November General Election';
const CLOSES =
  'March 11, 2022 12:00 Noon Last day to qualify for Primary/Nonpartisan and Independent/Political Body Candidates for November General Election';

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: 'Decatur County, Georgia: 2022 State Elections & Voter Registration Calendar',
    url: 'https://www.decaturcountyga.gov/wp-content/uploads/2021/05/2022-State-Short-Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'e111cf8a154c53a261abe50cbf2ab7d7578a649a87971be678f5a52b96436d3d',
  },
  contests: [
    {
      id: 'ga-2022-supreme-contests',
      office: SUPREME,
      year: 2022,
      expect: [
        { date: '2022-05-24', kind: 'general', party: null },
        { date: '2022-06-21', kind: 'general_runoff', party: null },
      ],
      quote: `${ELECTION} … ${RUNOFF}`,
    },
  ],
  cases: [
    {
      id: 'ga-2022-nonpartisan-superior',
      office: SUPERIOR_ATLANTA,
      contest: { date: '2022-05-24', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2022-03-07', closesOn: '2022-03-11', closesTime: '12:00' },
      ],
      quote: `${OPENS} … ${CLOSES} … ${ELECTION}`,
    },
  ],
};
