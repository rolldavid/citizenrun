// The primary petition window of the 2022 primary, as the Secretary of State's 2022 consent form
// for major party candidates states it, from the copy the City of Winooski's clerk publishes
// (PIPE-rules-fixtures; the Secretary of State no longer publishes its own copy).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, STATE_HOUSE, STATE_SENATE, US_SENATE } from './offices.ts';

const WINDOW =
  'must be filed at the same time and in the appropriate filing office, no sooner than MONDAY, APRIL 25, 2022 and no later than 5:00 p.m. on THURSDAY, MAY 26, 2022.';
const ELECTION = 'VERMONT PRIMARY ELECTION AUGUST 9, 2022';

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title:
      'Vermont Secretary of State, Consent of Candidate Form for Major Parties, Primary Election August 9, 2022 (City of Winooski copy)',
    url: 'https://www.winooskivt.gov/DocumentCenter/View/5755/Consent-of-Candidate-Form-for-Major-Parties-PRIMARY',
    retrievedOn: '2026-12-15',
    sha256: '3617169f73858a47285575fb66b314d2252de344c2430666f85257256096f8d3',
  },
  contests: [],
  cases: [
    { office: GOVERNOR, party: 'democratic' },
    { office: US_SENATE, party: 'progressive' },
    { office: STATE_SENATE, party: 'republican' },
    { office: STATE_HOUSE, party: 'democratic' },
  ].map(({ office, party }) => ({
    id: `vt-statewide-2022-primary-${office.templateKey}`,
    office,
    contest: { date: '2022-08-09', kind: 'primary', party },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2022-04-25',
        closesOn: '2022-05-26',
        closesTime: '17:00',
        petitionDue: '2022-05-26',
      },
    ],
    quote: `${ELECTION} … ${WINDOW}`,
  })),
};
