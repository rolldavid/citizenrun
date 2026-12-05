// The May 12, 2026 statewide primary: February 15 was a Sunday and February 16 Presidents Day, so the incumbents' deadline moved to February 17; March 1 was a Sunday, so the other candidates' moved to March 2.
import type { RulesFixture } from '../../../types.ts';
import { HOSPITAL_DISTRICT_DIRECTOR, METROPOLITAN_UTILITIES_DIRECTOR } from './offices.ts';

const PRIMARY =
  '12-May Statewide Primary Election Day. §32-401 1st Tuesday after the 2nd Monday in May in even-numbered years';
const GENERAL =
  '3-Nov Statewide General Election Day. §32-403 1st Tuesday following the 1st Monday in November in each even- numbered year';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2026 election cycle. §32-606';
const INCUMBENTS =
  '17-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '2-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606';
const WRITE_IN =
  '1-May At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615';

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2026 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'eaed3cbc0ed98b22335afb280de9fd89f4ec66c2e8892a46c78add3b7ab11dba',
  },
  contests: [
    {
      id: 'ne-2026-contests-hospitalDistrictDirectors',
      office: HOSPITAL_DISTRICT_DIRECTOR,
      year: 2026,
      expect: [{ date: '2026-05-12', kind: 'general', party: null }],
      quote: PRIMARY,
    },
    {
      id: 'ne-2026-contests-metropolitanUtilitiesDirectors',
      office: METROPOLITAN_UTILITIES_DIRECTOR,
      year: 2026,
      expect: [
        { date: '2026-05-12', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
  ],
  cases: [
    {
      id: 'ne-2026-primary-hospitalDistrictDirectors',
      office: HOSPITAL_DISTRICT_DIRECTOR,
      contest: { date: '2026-05-12', kind: 'general', party: null },
      expect: [
        { track: 'incumbent', opensOn: '2026-01-05', closesOn: '2026-02-17' },
        { track: 'nonpartisan', opensOn: '2026-01-05', closesOn: '2026-03-02' },
        { track: 'write_in', closesOn: '2026-05-01' },
      ],
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS} … ${WRITE_IN}`,
    },
    {
      id: 'ne-2026-primary-metropolitanUtilitiesDirectors',
      office: METROPOLITAN_UTILITIES_DIRECTOR,
      contest: { date: '2026-05-12', kind: 'primary', party: null },
      expect: [
        { track: 'incumbent', opensOn: '2026-01-05', closesOn: '2026-02-17' },
        { track: 'nonpartisan', opensOn: '2026-01-05', closesOn: '2026-03-02' },
      ],
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
  ],
};
