// The May 10, 2022 statewide primary: the incumbents' deadline, February 15, and the other candidates', March 1, both fell on a Tuesday.
import type { RulesFixture } from '../../../types.ts';
import { HOSPITAL_DISTRICT_DIRECTOR, METROPOLITAN_UTILITIES_DIRECTOR } from './offices.ts';

const PRIMARY =
  '10-May Statewide Primary Election Day. §32-401 1st Tuesday after the 2nd Monday in May in even-numbered years';
const GENERAL =
  '8-Nov Statewide General Election Day. §32-403 1st Tuesday following the 1st Monday in November in each even- numbered year';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2022 election cycle. §32-606';
const INCUMBENTS =
  '15-Feb Last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606';
const OTHERS =
  '1-Mar Last day for non-incumbents (new filers) to file for office for the primary election. §32-606';

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2022 Election Calendar',
    url: 'https://sos.nebraska.gov/sites/sos.nebraska.gov/files/doc/elections/2022/2022_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'cbcc375c3cc7cbeef89247cf90b6ee58116e500692ef3ef936eba393f2b946d6',
  },
  contests: [
    {
      id: 'ne-2022-contests-hospitalDistrictDirectors',
      office: HOSPITAL_DISTRICT_DIRECTOR,
      year: 2022,
      expect: [{ date: '2022-05-10', kind: 'general', party: null }],
      quote: PRIMARY,
    },
    {
      id: 'ne-2022-contests-metropolitanUtilitiesDirectors',
      office: METROPOLITAN_UTILITIES_DIRECTOR,
      year: 2022,
      expect: [
        { date: '2022-05-10', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
  ],
  cases: [
    {
      id: 'ne-2022-primary-hospitalDistrictDirectors',
      office: HOSPITAL_DISTRICT_DIRECTOR,
      contest: { date: '2022-05-10', kind: 'general', party: null },
      expect: [
        { track: 'incumbent', opensOn: '2022-01-05', closesOn: '2022-02-15' },
        { track: 'nonpartisan', opensOn: '2022-01-05', closesOn: '2022-03-01' },
      ],
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
    {
      id: 'ne-2022-primary-metropolitanUtilitiesDirectors',
      office: METROPOLITAN_UTILITIES_DIRECTOR,
      contest: { date: '2022-05-10', kind: 'primary', party: null },
      expect: [
        { track: 'incumbent', opensOn: '2022-01-05', closesOn: '2022-02-15' },
        { track: 'nonpartisan', opensOn: '2022-01-05', closesOn: '2022-03-01' },
      ],
      quote: `${OPENS} … ${INCUMBENTS} … ${OTHERS}`,
    },
  ],
};
