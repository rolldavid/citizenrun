// The 2025 primary of municipal offices, as the Franklin County Board of Elections publishes it on its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../types.ts';
import { PARTISAN_CITY_COUNCIL } from './offices.ts';

const PRIMARY_DAY = "Primary Election Day ................................................................................................. May 6, 2025";
const FILING = "Petition Filing Deadline (90 days) ............................................ 4:00 p.m., February 5, 2025";
const INDEPENDENT = "Independent Filing Deadline (Hilliard and Reynoldsburg) ............. 4:00 p.m., May 5, 2025";

export const fixture: RulesFixture = {
  state: 'OH',
  source: {
    title: "Franklin County Board of Elections, 2025 Primary Election Schedule and Candidate Requirements",
    url: "https://vote.franklincountyohio.gov/getmedia/88c682d3-20aa-42eb-a36d-1310ed2cba57/2025-Primary-Schedule-and-Candidate-Requirements",
    retrievedOn: '2026-12-02',
    sha256: 'a652a5ce42aea22c619c9adcf3ce8e5068564d137146627340b0201e76b6afbe',
  },
  contests: [],
  cases: [
    {
      id: 'oh-2025-primary-city-council',
      office: PARTISAN_CITY_COUNCIL,
      contest: { date: '2025-05-06', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2025-02-05', closesTime: '16:00', petitionDue: '2025-02-05' }],
      quote: `${PRIMARY_DAY} … ${FILING}`,
    },
    {
      id: 'oh-2025-general-city-council-independent',
      office: PARTISAN_CITY_COUNCIL,
      contest: { date: '2025-11-04', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2025-05-05', closesTime: '16:00', petitionDue: '2025-05-05' }],
      quote: `${PRIMARY_DAY} … ${INDEPENDENT}`,
    },
  ],
};
