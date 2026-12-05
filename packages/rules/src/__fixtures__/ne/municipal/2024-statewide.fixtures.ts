// The 2024 statewide primary (2024-05-14) and general election (2024-11-05) on the Secretary of State's
// official election calendar: city offices nominated at the primary, village and township offices
// filed for the general election only, and the write-in affidavits of both elections.
import type { RulesFixture } from '../../../types.ts';
import { cityCases, generalOnlyCases, statewideContests } from './offices.ts';

const HEAD = 'Primary Election: May 14, 2024 General Election: November 5, 2024';
const FIRST_DAY =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2024 election cycle. §32-606';
const INCUMBENT =
  '15-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '1-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606';
const GENERAL_INCUMBENT =
  '15-Jul At 5 PM - last day for incumbents (any current office holder) not on the primary election ballot to file. §32-606';
const GENERAL_OTHERS =
  '1-Aug Last day for non-incumbents (new filers) to file for office. §32-606';
const WRITE_IN_GENERAL =
  '25-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';
const WRITE_IN_PRIMARY =
  '3-May At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';
const PETITION =
  '3-Sep At 5 PM - last day for filing for office by petition. §32-617September 1';

const PRIMARY = { date: '2024-05-14', kind: 'primary', party: null } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2024 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2024/2024%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '85bbbd02faca66d12c536ef80968b8d29488f7e970a9a0a6b24e29549fbee79a',
  },
  contests: statewideContests(2024, '2024-05-14', '2024-11-05', HEAD, false),
  cases: [
    ...cityCases('ne-2024-city-opens', PRIMARY, [{ track: 'incumbent', opensOn: '2024-01-05' }, { track: 'nonpartisan', opensOn: '2024-01-05' }], FIRST_DAY),
    ...cityCases('ne-2024-city-incumbent', PRIMARY, [{ track: 'incumbent', closesOn: '2024-02-15' }], INCUMBENT),
    ...cityCases('ne-2024-city-nonpartisan', PRIMARY, [{ track: 'nonpartisan', closesOn: '2024-03-01' }], OTHERS),
    ...cityCases('ne-2024-city-write-in-primary', PRIMARY, [{ track: 'write_in', closesOn: '2024-05-03' }], WRITE_IN_PRIMARY),
    ...cityCases('ne-2024-city-petition', GENERAL, [{ track: 'nonpartisan', closesOn: '2024-09-03', petitionDue: '2024-09-03' }], PETITION),
    ...cityCases('ne-2024-city-write-in-general', GENERAL, [{ track: 'write_in', closesOn: '2024-10-25' }], WRITE_IN_GENERAL),
    ...generalOnlyCases('ne-2024-general-opens', GENERAL, [{ track: 'incumbent', opensOn: '2024-01-05' }, { track: 'nonpartisan', opensOn: '2024-01-05' }], FIRST_DAY, ['village']),
    ...generalOnlyCases('ne-2024-general-incumbent', GENERAL, [{ track: 'incumbent', closesOn: '2024-07-15' }], GENERAL_INCUMBENT, ['village']),
    ...generalOnlyCases('ne-2024-general-nonpartisan', GENERAL, [{ track: 'nonpartisan', closesOn: '2024-08-01' }], GENERAL_OTHERS, ['village']),
    ...generalOnlyCases('ne-2024-general-write-in', GENERAL, [{ track: 'write_in', closesOn: '2024-10-25' }], WRITE_IN_GENERAL, ['village']),
  ],
};
