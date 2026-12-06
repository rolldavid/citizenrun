// The August 1, 2024 primary, a presidential year's, elects no state executive committee: the
// Shelby County Election Commission's key dates list every primary office and no committee seat
// (a Wayback Machine copy of its own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { SHELBY_COMMITTEEMAN } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title:
      'Shelby County Election Commission, State Primary / County General, Thursday, August 1, 2024: offices and key dates (web.archive.org capture 20231002153714)',
    url: 'https://www.electionsshelbytn.gov/sites/default/files/documents/Aug%201%202024%20Key%20Dates.pdf',
    retrievedOn: '2026-12-04',
    sha256: '8cf3f0dcbecc9a5b2a433c9f1bb273a2a2e9d99b54476c4b229ecb3967f591a1',
  },
  contests: [
    {
      id: 'tn-2024-no-state-executive-committee',
      office: SHELBY_COMMITTEEMAN,
      year: 2024,
      expect: [],
      quote:
        'STATE PRIMARY / COUNTY GENERAL Thursday, August 1, 2024 … Republican Primary Democratic Primary United States Senator United States Senator … TN House of Representatives District 99 TN House of Representatives District 99 Town of Arlington – Mayor, Board of Aldermen Positions 1, 2, 3 and School Board, Positions 2 & 4',
    },
  ],
  cases: [],
};
