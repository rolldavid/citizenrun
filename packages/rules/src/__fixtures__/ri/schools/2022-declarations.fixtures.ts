// The 2022 declaration of candidacy of the school committees, as the Department of State's press
// release of June 2022 on the state portal states it for local public office (PIPE-rules-fixtures):
// 27 to 29 June, received by 4:00 p.m. on the last day, filed with the local board of canvassers.
// The primary (13 September) and the general election (8 November) are the contests the tracks
// belong to; the release gives no contest date, so it carries no contest case.
import type { RulesFixture } from '../../../types.ts';
import { EVEN_YEAR_NONPARTISAN, TOWN_COMMITTEE } from './offices.ts';

export const DECLARATIONS_2022: RulesFixture['source'] = {
  title:
    "Rhode Island Department of State, Gorbea Reminds Candidates of Next Week's Declaration of Candidacy Filing Period (press release, June 2022)",
  url: 'https://www.ri.gov/press/view/43832',
  retrievedOn: '2026-12-16',
  sha256: 'da2c2d7a8a4296a429cb5aa9ad078605a4dbc748dbca10ebeb4bd624d17c069e',
};

const QUOTE =
  'Candidates may file the required form on June 27th, 28th, and 29th. … All Declaration of Candidacy forms must be received by 4:00 p.m. on Wednesday, June 29th. … Candidates for the General Assembly, local public office, state party committee office, and local party committee office must file their declaration of candidacy at the local board of canvassers in the city or town where they are registered to vote.';

const DECLARATION = { opensOn: '2022-06-27', closesOn: '2022-06-29', closesTime: '16:00' } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'RI',
  source: DECLARATIONS_2022,
  contests: [],
  cases: [
    {
      id: 'ri-schools-2022-primary-declaration-town-school-committee',
      office: TOWN_COMMITTEE,
      contest: { date: '2022-09-13', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', ...DECLARATION }],
      quote: QUOTE,
    },
    {
      id: 'ri-schools-2022-general-declaration-town-school-committee',
      office: TOWN_COMMITTEE,
      contest: GENERAL,
      expect: [{ track: 'independent', ...DECLARATION }],
      quote: QUOTE,
    },
    ...EVEN_YEAR_NONPARTISAN.map((office) => ({
      id: `ri-schools-2022-general-declaration-${office.templateKey}`,
      office,
      contest: GENERAL,
      expect: [{ track: 'nonpartisan' as const, ...DECLARATION }],
      quote: QUOTE,
    })),
  ],
};
