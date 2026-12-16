// The 2022 declaration of candidacy period of Tiverton's judge of probate, as the Department of
// State's press release of June 2022 on the state portal states it (PIPE-rules-fixtures): one
// declaration, with the local board, for a party primary or as an independent.
import type { RulesFixture } from '../../../types.ts';
import { DECLARATIONS_2022, DECLARATIONS_2022_QUOTE } from './calendars.ts';
import { TIVERTON_PROBATE } from './offices.ts';

const DECLARATION = { opensOn: '2022-06-27', closesOn: '2022-06-29', closesTime: '16:00' };

export const fixture: RulesFixture = {
  state: 'RI',
  source: DECLARATIONS_2022,
  contests: [],
  cases: [
    {
      id: 'ri-courts-2022-primary-declaration-tiverton-probate-judge',
      office: TIVERTON_PROBATE,
      contest: { date: '2022-09-13', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', ...DECLARATION }],
      quote: DECLARATIONS_2022_QUOTE,
    },
    {
      id: 'ri-courts-2022-general-declaration-tiverton-probate-judge',
      office: TIVERTON_PROBATE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'independent', ...DECLARATION }],
      quote: DECLARATIONS_2022_QUOTE,
    },
  ],
};
