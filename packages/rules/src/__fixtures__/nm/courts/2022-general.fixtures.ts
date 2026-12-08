// The Secretary of State's 2022 General Election Candidate Information page: the filing day of
// independent and write-in candidates. It states no primary day, so the fixture holds cases only.
import type { RulesFixture } from '../../../types.ts';
import { DISTRICT_COURT_FIRST, MAGISTRATE_SANTA_FE } from './offices.ts';

const FILING_DAY =
  'The General Election will be held on Tuesday, November 8, 2022. … Candidate filing day for Independent, Minor Party and Write-In Candidates for the 2022 General Election is THURSDAY, JUNE 30, 2022 – between 9:00am and 5:00pm.';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const JUNE_30 = { opensOn: '2022-06-30', closesOn: '2022-06-30', closesTime: '17:00' } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Secretary of State, 2022 General Election Candidate Information',
    url: 'https://www.sos.nm.gov/2022-general-election-candidate-information/',
    retrievedOn: '2026-12-07',
    sha256: '150f3706201e20eec83f697c867f5aae306c2cf513baaedc7c344b237ca885d3',
  },
  contests: [],
  cases: [
    {
      id: 'nm-2022-district-court-1-general',
      office: DISTRICT_COURT_FIRST,
      contest: GENERAL,
      expect: [
        { track: 'independent', ...JUNE_30 },
        { track: 'write_in', ...JUNE_30 },
      ],
      quote: FILING_DAY,
    },
    {
      id: 'nm-2022-magistrate-santa-fe-general',
      office: MAGISTRATE_SANTA_FE,
      contest: GENERAL,
      expect: [
        { track: 'independent', ...JUNE_30 },
        { track: 'write_in', ...JUNE_30 },
      ],
      quote: FILING_DAY,
    },
  ],
};
