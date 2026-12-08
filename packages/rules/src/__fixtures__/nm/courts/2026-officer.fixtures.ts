// The Secretary of State's 2026 Municipal Officer Election Proclamation, as the City of Rio Rancho
// posted it: the election day, the municipal judges of Clovis, Española, Rio Rancho and Santa Rosa,
// and their filing days.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICER_2026 } from './offices.ts';

const GENERAL = { date: '2026-03-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'New Mexico Secretary of State: 2026 Municipal Officer Election Proclamation (posted by the City of Rio Rancho)',
    url: 'https://rrnm.gov/DocumentCenter/View/88442/2026-Municipal-Officer-Proclamation_English',
    retrievedOn: '2026-12-07',
    sha256: 'a087cbabb692263f1365ab820347aee2506c24a57bbb794e15110f3197485483',
  },
  contests: [
    {
      id: 'nm-2026-municipal-judge-officer-2026-elections',
      office: MUNICIPAL_OFFICER_2026,
      year: 2026,
      expect: [GENERAL],
      quote:
        'That a Municipal Officer Election is called to be held in applicable municipalities throughout the State of New Mexico and precincts thereof on March 3, 2026 … Municipal Judge FOUR-YEAR TERM',
    },
  ],
  cases: [
    {
      id: 'nm-2026-municipal-judge-declaration',
      office: MUNICIPAL_OFFICER_2026,
      contest: GENERAL,
      expect: [
        { track: 'nonpartisan', opensOn: '2026-01-06', closesOn: '2026-01-06', closesTime: '17:00' },
      ],
      quote:
        'Declarations of Candidacy for the Municipal Officer Election shall be filed between 9:00 a.m. and 5:00 p.m. on Tuesday, January 6, 2026.',
    },
    {
      id: 'nm-2026-municipal-judge-write-in',
      office: MUNICIPAL_OFFICER_2026,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-01-13', closesTime: '17:00' }],
      quote:
        'Declarations of Intent to be a Write-in Candidate for the Municipal Officers Election shall be filed between 9:00 a.m. and 5:00 p.m. on Tuesday, January 13, 2026.',
    },
  ],
};
