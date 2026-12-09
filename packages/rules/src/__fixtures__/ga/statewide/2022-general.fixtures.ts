import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { BIENNIAL_OFFICES, EXECUTIVE_OFFICES, US_SENATOR, cases } from './offices.ts';

// The 2022 State Elections & Voter Registration Calendar, as Decatur County publishes it: an
// independent candidate's notice of candidacy in the qualifying week and nomination petition, and
// the write-in candidate's notice of intention, for the November election.
const QUOTE_OPENS =
  'March 7, 2022 9:00 A.M. Earliest day to qualify for Primary/Nonpartisan and Independent/Political Body Candidates for November General Election. O.C.G.A. § 21-2-153(c)(1)(A)';
const QUOTE_CLOSES =
  'March 11, 2022 12:00 Noon Last day to qualify for Primary/Nonpartisan and Independent/Political Body Candidates for November General Election. O.C.G.A. § 21-2-153(c)(1)(A)';
const QUOTE_PETITION_OPENS =
  'June 27, 2022 9:00 AM Earliest day for an Independent or a Political Body Candidate to file their Nomination Petition to have his/her name placed on the General Election Ballot. O.C.G.A. § 21-2-132(e)';
const QUOTE_PETITION_DUE =
  'July 12, 2022 12:00 Noon Last day for an Independent or a Political Body Candidate to file their Nomination Petition to have his/her name placed on the General Election Ballot. O.C.G.A. § 21-2-132(e)';
const QUOTE_WRITE_IN_OPENS =
  'January 1, 2022 Earliest day to file and publish a notice of intention to be a write-in candidate in the General Election. O.C.G.A. § 21-2-133(a)';
const QUOTE_WRITE_IN =
  'September 6, 2022 Last day to file the notice of intention to be a write-in candidate and have notice published in accordance with O.C.G.A. § 21-2-133(a)';
const OFFICES: readonly (readonly [string, Office])[] = [
  ...EXECUTIVE_OFFICES,
  ...BIENNIAL_OFFICES,
  ['us-senate', US_SENATOR],
];
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: '2022 State Elections & Voter Registration Calendar',
    url: 'https://decaturcountyga.gov/wp-content/uploads/2021/05/2022-State-Short-Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'e111cf8a154c53a261abe50cbf2ab7d7578a649a87971be678f5a52b96436d3d',
  },
  contests: [],
  cases: [
    ...cases(
      2022,
      GENERAL,
      OFFICES,
      'independent-opens',
      { track: 'independent', opensOn: '2022-03-07' },
      QUOTE_OPENS,
    ),
    ...cases(
      2022,
      GENERAL,
      OFFICES,
      'independent',
      { track: 'independent', closesOn: '2022-03-11', closesTime: '12:00' },
      QUOTE_CLOSES,
    ),
    ...cases(
      2022,
      GENERAL,
      OFFICES,
      'petition-opens',
      { track: 'independent', petitionOpens: '2022-06-27' },
      QUOTE_PETITION_OPENS,
    ),
    ...cases(
      2022,
      GENERAL,
      OFFICES,
      'petition-due',
      { track: 'independent', petitionDue: '2022-07-12' },
      QUOTE_PETITION_DUE,
    ),
    ...cases(
      2022,
      GENERAL,
      OFFICES,
      'write-in-opens',
      { track: 'write_in', opensOn: '2022-01-01' },
      QUOTE_WRITE_IN_OPENS,
    ),
    ...cases(
      2022,
      GENERAL,
      OFFICES,
      'write-in',
      { track: 'write_in', closesOn: '2022-09-06', closesTime: null },
      QUOTE_WRITE_IN,
    ),
  ],
};
