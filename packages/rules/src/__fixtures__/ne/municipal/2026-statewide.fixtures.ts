// The 2026 statewide primary (2026-05-12) and general election (2026-11-03) on the Secretary of State's
// official election calendar: city offices nominated at the primary, village and township offices
// filed for the general election only, and the write-in affidavits of both elections.
import type { RulesFixture } from '../../../types.ts';
import { cityCases, generalOnlyCases, statewideContests } from './offices.ts';

const HEAD = 'Primary Election: May 12, 2026 General Election: November 3, 2026';
const FIRST_DAY =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2026 election cycle. §32-606';
const INCUMBENT =
  '17-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '2-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606';
const GENERAL_INCUMBENT =
  '15-Jul At 5 PM - last day for incumbents (any current office holder) not on the primary election ballot to file. §32-606';
const GENERAL_OTHERS =
  '3-Aug At 5 PM - Last day for non-incumbents (new filers) not on the primary election ballot to file. §32-606';
const WRITE_IN_GENERAL =
  '23-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615';
const WRITE_IN_PRIMARY =
  '1-May At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615';
const PETITION =
  '1-Sep At 5 PM - last day for filing for nonpartisan office by petition. §32-617';

const PRIMARY = { date: '2026-05-12', kind: 'primary', party: null } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2026 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'eaed3cbc0ed98b22335afb280de9fd89f4ec66c2e8892a46c78add3b7ab11dba',
  },
  contests: statewideContests(2026, '2026-05-12', '2026-11-03', HEAD, true),
  cases: [
    ...cityCases('ne-2026-city-opens', PRIMARY, [{ track: 'incumbent', opensOn: '2026-01-05' }, { track: 'nonpartisan', opensOn: '2026-01-05' }], FIRST_DAY),
    ...cityCases('ne-2026-city-incumbent', PRIMARY, [{ track: 'incumbent', closesOn: '2026-02-17' }], INCUMBENT),
    ...cityCases('ne-2026-city-nonpartisan', PRIMARY, [{ track: 'nonpartisan', closesOn: '2026-03-02' }], OTHERS),
    ...cityCases('ne-2026-city-write-in-primary', PRIMARY, [{ track: 'write_in', closesOn: '2026-05-01' }], WRITE_IN_PRIMARY),
    ...cityCases('ne-2026-city-petition', GENERAL, [{ track: 'nonpartisan', closesOn: '2026-09-01', petitionDue: '2026-09-01' }], PETITION),
    ...cityCases('ne-2026-city-write-in-general', GENERAL, [{ track: 'write_in', closesOn: '2026-10-23' }], WRITE_IN_GENERAL),
    ...generalOnlyCases('ne-2026-general-opens', GENERAL, [{ track: 'incumbent', opensOn: '2026-01-05' }, { track: 'nonpartisan', opensOn: '2026-01-05' }], FIRST_DAY),
    ...generalOnlyCases('ne-2026-general-incumbent', GENERAL, [{ track: 'incumbent', closesOn: '2026-07-15' }], GENERAL_INCUMBENT),
    ...generalOnlyCases('ne-2026-general-nonpartisan', GENERAL, [{ track: 'nonpartisan', closesOn: '2026-08-03' }], GENERAL_OTHERS),
    ...generalOnlyCases('ne-2026-general-write-in', GENERAL, [{ track: 'write_in', closesOn: '2026-10-23' }], WRITE_IN_GENERAL),
  ],
};
