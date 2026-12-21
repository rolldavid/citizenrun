// Providence's elected school board members, as the City of Providence's school board election page
// states their elections (PIPE-rules-fixtures; the electing government's own notice): the general
// election of 5 November 2024 and every four years after it, so none in 2026.
import type { RulesFixture } from '../../../types.ts';
import { PROVIDENCE } from './offices.ts';

export const PROVIDENCE_PAGE: RulesFixture['source'] = {
  title: 'City of Providence, School Board Election Information',
  url: 'https://providenceri.gov/school-board-election-information/',
  retrievedOn: '2026-12-16',
  sha256: '80c55185065a71ec31eb7748d3ba8a823875fe0b730ddd7c3df4eabb3eab9860',
};

const QUOTE =
  'The elected school board members are Non-Partisan and elected during the General Election on November 5, 2024, and every four (4) years thereafter.';

export const fixture: RulesFixture = {
  state: 'RI',
  source: PROVIDENCE_PAGE,
  contests: [
    {
      id: 'ri-schools-2024-providence-school-board-contests',
      office: PROVIDENCE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: QUOTE,
    },
    {
      id: 'ri-schools-2026-providence-school-board-contests',
      office: PROVIDENCE,
      year: 2026,
      expect: [],
      quote: QUOTE,
    },
  ],
  cases: [],
};
