// The 2022 nomination papers' due day of a ward or town committee candidate, as the Department of
// State's press release of 14 July 2022 on the state portal states it (PIPE-rules-fixtures): the
// papers of every declared candidate, filed with the local boards of canvassers.
import type { RulesFixture } from '../../../types.ts';
import { PAPERS_2022, QUOTE_PAPERS_2022 } from './calendars.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: PAPERS_2022,
  contests: [],
  cases: [
    {
      id: 'ri-party-2022-committee-papers',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      contest: { date: '2022-09-13', kind: 'primary', party: null },
      expect: [{ track: 'party_primary', petitionDue: '2022-07-15' }],
      quote: QUOTE_PAPERS_2022,
    },
  ],
};
