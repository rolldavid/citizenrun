// The 2022 statewide primary (2022-05-10) and general election (2022-11-08) on the Secretary of State's
// official election calendar: city offices nominated at the primary, village and township offices
// filed for the general election only, and the write-in affidavits of both elections.
import type { RulesFixture } from '../../../types.ts';
import { cityCases, generalOnlyCases, statewideContests } from './offices.ts';

const HEAD = 'Primary Election: May 10, 2022 General Election: November 8, 2022';
const FIRST_DAY =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2022 election cycle. §32-606';
const INCUMBENT =
  '15-Feb Last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '1-Mar Last day for non-incumbents (new filers) to file for office for the primary election. §32-606';
const GENERAL_INCUMBENT =
  '15-Jul Last day for incumbents (any current office holder) not on the primary election ballot to file. §32-606';
const GENERAL_OTHERS =
  '1-Aug Last day for non-incumbents (new filers) to file for office. §32-606';
const WRITE_IN_GENERAL =
  '28-Oct Last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';

const PRIMARY = { date: '2022-05-10', kind: 'primary', party: null } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2022 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2022/2022%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '15e0678a92efc69fae7b5955504d19c00be2a1c6bb833be695ff407c30d484bf',
  },
  contests: statewideContests(2022, '2022-05-10', '2022-11-08', HEAD, true),
  cases: [
    ...cityCases('ne-2022-city-opens', PRIMARY, [{ track: 'incumbent', opensOn: '2022-01-05' }, { track: 'nonpartisan', opensOn: '2022-01-05' }], FIRST_DAY),
    ...cityCases('ne-2022-city-incumbent', PRIMARY, [{ track: 'incumbent', closesOn: '2022-02-15' }], INCUMBENT),
    ...cityCases('ne-2022-city-nonpartisan', PRIMARY, [{ track: 'nonpartisan', closesOn: '2022-03-01' }], OTHERS),
    ...cityCases('ne-2022-city-write-in-general', GENERAL, [{ track: 'write_in', closesOn: '2022-10-28' }], WRITE_IN_GENERAL),
    ...generalOnlyCases('ne-2022-general-opens', GENERAL, [{ track: 'incumbent', opensOn: '2022-01-05' }, { track: 'nonpartisan', opensOn: '2022-01-05' }], FIRST_DAY),
    ...generalOnlyCases('ne-2022-general-incumbent', GENERAL, [{ track: 'incumbent', closesOn: '2022-07-15' }], GENERAL_INCUMBENT),
    ...generalOnlyCases('ne-2022-general-nonpartisan', GENERAL, [{ track: 'nonpartisan', closesOn: '2022-08-01' }], GENERAL_OTHERS),
    ...generalOnlyCases('ne-2022-general-write-in', GENERAL, [{ track: 'write_in', closesOn: '2022-10-28' }], WRITE_IN_GENERAL),
  ],
};
