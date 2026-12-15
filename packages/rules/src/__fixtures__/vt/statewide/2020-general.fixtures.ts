// The independent candidates' filing window of the 2020 general election, as the Secretary of
// State's 2020 consent form for independent candidates states it, from the copy the General
// Assembly's committee record keeps (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, STATE_HOUSE, STATE_SENATE, US_HOUSE } from './offices.ts';

const WINDOW =
  'This Consent of Candidate, your Financial Disclosure Form*, and your Statement of Nomination (petition) must be filed at the same time in the Secretary of State’s office, no sooner than: MONDAY, APRIL 27, 2020 and no later than 5:00 p.m. on THURSDAY, AUGUST 6, 2020';
const ELECTION = 'VERMONT GENERAL ELECTION, NOVEMBER 3, 2020';

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title:
      'Vermont Secretary of State, Consent of Candidate Form (17 V.S.A. § 2402(a)), General Election November 3, 2020, independent candidates',
    url: 'https://legislature.vermont.gov/Documents/2026/Workgroups/House%20Government%20Operations/Bills/S.298/Drafts,%20Amendments,%20and%20other%20Legal%20Documents/S.298~Christina%20Sivret~2020%20Independant%20Candidate%20Form~4-23-2026.pdf',
    retrievedOn: '2026-12-15',
    sha256: 'a9d721e64dfb62b9f7b15a5d375c7244b485791e308afe2b3159e8a174701105',
  },
  contests: [],
  cases: [GOVERNOR, US_HOUSE, STATE_SENATE, STATE_HOUSE].map((office) => ({
    id: `vt-statewide-2020-general-${office.templateKey}`,
    office,
    contest: { date: '2020-11-03', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2020-04-27',
        closesOn: '2020-08-06',
        closesTime: '17:00',
        petitionDue: '2020-08-06',
      },
    ],
    quote: `${ELECTION} … ${WINDOW}`,
  })),
};
