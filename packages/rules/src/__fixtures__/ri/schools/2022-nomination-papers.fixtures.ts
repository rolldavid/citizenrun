// The 2022 nomination papers' due day of the school committees, as the Department of State's press
// release of 14 July 2022 on the state portal states it (PIPE-rules-fixtures): the papers of every
// declared candidate, filed with the local boards of canvassers by 4:00 p.m. on 15 July.
import type { RulesFixture } from '../../../types.ts';
import { EVEN_YEAR_NONPARTISAN, TOWN_COMMITTEE } from './offices.ts';

export const PAPERS_2022: RulesFixture['source'] = {
  title:
    'Rhode Island Department of State, Secretary Gorbea Reminds Candidates of July 15th Filing Deadline for Nomination Papers (press release, 14 July 2022)',
  url: 'https://www.ri.gov/press/view/44037',
  retrievedOn: '2026-12-16',
  sha256: '5ae569daedb60e682872649aca417b4ba763edfe14043b436a7ae2f6e34e1884',
};

const QUOTE =
  "Declared candidates who wish to appear on this year's ballot must submit their nomination papers with enough valid signatures to local boards of canvassers by 4:00 p.m. on Friday, July 15th.";

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'RI',
  source: PAPERS_2022,
  contests: [],
  cases: [
    {
      id: 'ri-schools-2022-primary-papers-town-school-committee',
      office: TOWN_COMMITTEE,
      contest: { date: '2022-09-13', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', petitionDue: '2022-07-15' }],
      quote: QUOTE,
    },
    {
      id: 'ri-schools-2022-general-papers-town-school-committee',
      office: TOWN_COMMITTEE,
      contest: GENERAL,
      expect: [{ track: 'independent', petitionDue: '2022-07-15' }],
      quote: QUOTE,
    },
    ...EVEN_YEAR_NONPARTISAN.map((office) => ({
      id: `ri-schools-2022-general-papers-${office.templateKey}`,
      office,
      contest: GENERAL,
      expect: [{ track: 'nonpartisan' as const, petitionDue: '2022-07-15' }],
      quote: QUOTE,
    })),
  ],
};
