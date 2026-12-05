// The November 3, 2026 general election: conservation district petitions were due July 1, a Wednesday.
import type { RulesFixture } from '../../../types.ts';
import { CONSERVATION_DISTRICT_SUPERVISOR } from './offices.ts';

const GENERAL = 'November 3 GENERAL ELECTION DAY';
const PETITIONS =
  'July 1 Last day for nominating petitions to be filed or postmarked by registered mail on behalf of a conservation district candidate (SDCL 38-8-39).';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Secretary of State: 2026 South Dakota Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/2026%20Documents/updated2026electioncalendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '6ffd2755d0c0c839897ef83db4211b8371cb49e0b12c5811fb7881a4e1ac21c6',
  },
  contests: [
    {
      id: 'sd-2026-contests-conservationDistrictSupervisors',
      office: CONSERVATION_DISTRICT_SUPERVISOR,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote: GENERAL,
    },
  ],
  cases: [
    {
      id: 'sd-2026-general-conservationDistrictSupervisors',
      office: CONSERVATION_DISTRICT_SUPERVISOR,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2026-07-01' }],
      quote: PETITIONS,
    },
  ],
};
