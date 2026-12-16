// The 2022 declaration of candidacy period of a ward or town committee candidate, as the Department
// of State's press release of June 2022 on the state portal states it (PIPE-rules-fixtures): local
// party committee candidates declare with the local board of canvassers.
import type { RulesFixture } from '../../../types.ts';
import { DECLARATIONS_2022, QUOTE_DECLARATIONS_2022 } from './calendars.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: DECLARATIONS_2022,
  contests: [],
  cases: [
    {
      id: 'ri-party-2022-committee-declaration',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      contest: { date: '2022-09-13', kind: 'primary', party: null },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-06-27',
          closesOn: '2022-06-29',
          closesTime: '16:00',
        },
      ],
      quote: QUOTE_DECLARATIONS_2022,
    },
  ],
};
