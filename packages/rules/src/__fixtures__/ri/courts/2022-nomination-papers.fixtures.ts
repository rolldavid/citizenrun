// The 2022 nomination papers' due day of Tiverton's judge of probate, as the Department of State's
// press release of 14 July 2022 on the state portal states it (PIPE-rules-fixtures): every declared
// candidate's papers, filed with the local boards of canvassers.
import type { RulesFixture } from '../../../types.ts';
import { PAPERS_2022, PAPERS_2022_QUOTE } from './calendars.ts';
import { TIVERTON_PROBATE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: PAPERS_2022,
  contests: [],
  cases: [
    {
      id: 'ri-courts-2022-primary-papers-tiverton-probate-judge',
      office: TIVERTON_PROBATE,
      contest: { date: '2022-09-13', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', petitionDue: '2022-07-15' }],
      quote: PAPERS_2022_QUOTE,
    },
    {
      id: 'ri-courts-2022-general-papers-tiverton-probate-judge',
      office: TIVERTON_PROBATE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'independent', petitionDue: '2022-07-15' }],
      quote: PAPERS_2022_QUOTE,
    },
  ],
};
