// The November 3, 2026 general election: the 162nd day before it fell on Memorial Day, 25 May 2026, and the window closed the next day.
import type { RulesFixture } from '../../types.ts';
import { COUNTY_OFFICES, JUDICIAL_OFFICES, STATE_BOARD_OFFICES, casesFor } from './offices.ts';

const FILING =
  "November 3, 2026 – General Election … Monday, May 18 – Tuesday, May 26: Candidate filing period for new political parties, nonpartisan candidates and independent candidates.";
const WRITE_IN =
  "Thursday, September 3: Last day to file an original notarized Declaration of Intent to be a write-in candidate.";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "Cook County Clerk: November 3, 2026 – General Election, Important Dates & Signature Requirements",
    url: "https://www.cookcountyclerkil.gov/sites/default/files/pdfs/important-dates-and-signature-requirements-handout_110326.pdf",
    retrievedOn: '2026-12-01',
    sha256: '593d95705dedc8ba33088647c57d44742c92b6aa66195299d4ff3a6d7dc30b04',
  },
  contests: [],
  cases: [
    ...casesFor('il-2026-general', STATE_BOARD_OFFICES, { date: '2026-11-03', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2026-05-18', closesOn: '2026-05-26' }, { track: 'write_in', closesOn: '2026-09-03' }], `${FILING} … ${WRITE_IN}`),
    ...casesFor('il-2026-general', COUNTY_OFFICES, { date: '2026-11-03', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2026-05-18', closesOn: '2026-05-26' }, { track: 'write_in', closesOn: '2026-09-03' }], `${FILING} … ${WRITE_IN}`),
    ...casesFor('il-2026-general', JUDICIAL_OFFICES, { date: '2026-11-03', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2026-05-18', closesOn: '2026-05-26' }, { track: 'write_in', closesOn: '2026-09-03' }], `${FILING} … ${WRITE_IN}`),
  ],
};
