// The May 14, 2024 statewide primary: February 15 was a Thursday and March 1 a Friday, so neither deadline moved.
import type { RulesFixture } from '../../../types.ts';
import { HOSPITAL_DISTRICT_DIRECTOR, METROPOLITAN_UTILITIES_DIRECTOR } from './offices.ts';

const PRIMARY =
  '14-May Statewide Primary Election Day. §32-401 1st Tuesday after the 2nd Monday in May in even-numbered years';
const GENERAL =
  '5-Nov Statewide General Election Day. §32-403 1st Tuesday following the 1st Monday in November in each even- numbered year';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2024 election cycle. §32-606';
const INCUMBENTS =
  '15-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '1-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606';
const WRITE_IN =
  '3-May At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2024 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2024/2024%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '85bbbd02faca66d12c536ef80968b8d29488f7e970a9a0a6b24e29549fbee79a',
  },
  contests: [
    {
      id: 'ne-2024-contests-hospitalDistrictDirectors',
      office: HOSPITAL_DISTRICT_DIRECTOR,
      year: 2024,
      expect: [{ date: '2024-05-14', kind: 'general', party: null }],
      quote: PRIMARY,
    },
    {
      id: 'ne-2024-contests-metropolitanUtilitiesDirectors',
      office: METROPOLITAN_UTILITIES_DIRECTOR,
      year: 2024,
      expect: [
        { date: '2024-05-14', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
  ],
  cases: [
    {
      id: 'ne-2024-primary-hospitalDistrictDirectors',
      office: HOSPITAL_DISTRICT_DIRECTOR,
      contest: { date: '2024-05-14', kind: 'general', party: null },
      expect: [
        { track: 'incumbent', opensOn: '2024-01-05', closesOn: '2024-02-15' },
        { track: 'nonpartisan', opensOn: '2024-01-05', closesOn: '2024-03-01' },
        { track: 'write_in', closesOn: '2024-05-03' },
      ],
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS} … ${WRITE_IN}`,
    },
    {
      id: 'ne-2024-primary-metropolitanUtilitiesDirectors',
      office: METROPOLITAN_UTILITIES_DIRECTOR,
      contest: { date: '2024-05-14', kind: 'primary', party: null },
      expect: [
        { track: 'incumbent', opensOn: '2024-01-05', closesOn: '2024-02-15' },
        { track: 'nonpartisan', opensOn: '2024-01-05', closesOn: '2024-03-01' },
      ],
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
  ],
};
