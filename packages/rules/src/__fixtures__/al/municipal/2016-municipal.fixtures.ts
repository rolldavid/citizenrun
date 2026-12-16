// The regular municipal election of 2016 in the City of Mountain Brook's quarterly newsletter, The
// Reporter (an archived copy of the city's own document, D-955): the election of August 23 and the
// qualifying period of July 5 to July 19. The issue names no runoff date, so it gives no contest.
import type { RulesFixture } from '../../../types.ts';
import { qualifyingCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AL',
  source: {
    title:
      'City of Mountain Brook, The Reporter, Volume XXI, Issue 2 (2016), "August Election", read in the archived copy https://web.archive.org/web/20201022125928/https://www.mtnbrook.org/sites/default/files/fileattachments/city_manager039s_office/page/1041/mountain_brook_reporter.pdf (captured 2020-10-22, D-955)',
    url: 'https://www.mtnbrook.org/sites/default/files/fileattachments/city_manager039s_office/page/1041/mountain_brook_reporter.pdf',
    retrievedOn: '2026-12-10',
    sha256: 'ee15ca7507b9813242825d0f0ab93129b795b1b0e9eebbdf20c3847aedd46951',
  },
  contests: [],
  cases: qualifyingCases(
    2016,
    { election: '2016-08-23', opens: '2016-07-05', closes: '2016-07-19' },
    ['mayor', 'council'],
    'TUESDAY, AUGUST 23, 2016 is election day in Mountain Brook. Offices up for election include: The qualification period for candidates is July 5 through on July 19, 2016.',
  ),
};
