// The county commissioners' election pages the counties family's fixtures reproduce, each
// downloaded once and hashed (PIPE-rules-fixtures rule 1). The county auditor is the county
// commissioner of elections (Iowa Code § 47.2); the Secretary of State's host refused automated
// reading, so the calendars are the counties' own publications.
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const DES_MOINES_2022: FixtureSource = {
  title:
    'Des Moines County Elections, 2022 Primary Election (June 7, 2022): 2022 County Candidate Filing Deadlines for Primary and General Election',
  url: 'https://dmcountyelections.iowa.gov/elections/info/2022_primary_election_2022_06_07/',
  retrievedOn: '2026-12-08',
  sha256: 'e29f8e72199fceaa982a052470496a8d1cf37a690238324cc24223257677097e',
};

export const DES_MOINES_2024: FixtureSource = {
  title: 'Des Moines County Elections, News: Now Accepting Nomination Papers (March 4, 2024)',
  url: 'https://dmcountyelections.iowa.gov/news/now_accepting_nomination_papers/',
  retrievedOn: '2026-12-08',
  sha256: '705818400ba3f8d6be0633ed02c1c6e75df8bf77b5e69aca46914cd891d08d1b',
};

export const CEDAR_2026_PRIMARY: FixtureSource = {
  title: 'Cedar County, Iowa, News: Primary Election Candidate Filing Information',
  url: 'https://cedarcounty.iowa.gov/news/primary_election_candidate_filing_information/',
  retrievedOn: '2026-12-08',
  sha256: '6640f30a59b2dc43cb32ae1f9609ef9b452fdd46b72dd8bd63ed0373f8fabf35',
};

export const CEDAR_2026_GENERAL: FixtureSource = {
  title: 'Cedar County, Iowa, News: General Election Candidate Filing Information',
  url: 'https://cedarcounty.iowa.gov/news/general_election_candidate_filing_information/',
  retrievedOn: '2026-12-08',
  sha256: '2962ff6459f3bcea13b7048d9a230c8eeda10f42a585b3540165a24019bd84b9',
};
