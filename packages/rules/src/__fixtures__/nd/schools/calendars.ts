// The Secretary of State's election calendars the school and education family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the Century Code
// chapters the statute cases are worked from (D-969). The 2022 and 2024 calendars are no longer on
// the Secretary of State's site: each was read from the web.archive.org capture of the Secretary
// of State's own file (D-955), whose capture time the title names.
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title:
    'North Dakota Secretary of State, 2022 North Dakota Election Calendar (web.archive.org capture 20221027174209)',
  url: 'https://vip.sos.nd.gov/pdfs/Portals/electioncalendar.pdf',
  retrievedOn: '2026-12-14',
  sha256: '97920863b563b0047fd3400e124d68367ce231d8e39ef0914b52b2267cf5851d',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'North Dakota Secretary of State, 2024 North Dakota Election Calendar (web.archive.org capture 20240723181852)',
  url: 'https://www.sos.nd.gov/sites/www/files/documents/elections/electioncalendar.pdf',
  retrievedOn: '2026-12-14',
  sha256: '10c1399418c7b2dd7cace2321abe9b93105f7e933e84fbe1d249578a210f8758',
};

export const GUIDE_2026: FixtureSource = {
  title: 'North Dakota Secretary of State, 2026 North Dakota Election & Candidate Filing Information',
  url: 'https://www.sos.nd.gov/sites/www/files/documents/elections/election-candidate-filing-info.pdf',
  retrievedOn: '2026-12-14',
  sha256: '151231735ff6d0de6fdea9cd5e916ed832069a0dca34582fe38b01b608b8da07',
};

/** N.D.C.C. chapter 16.1-11 on the Legislative Assembly's site, for the statute cases. */
export const CODE_16_1_11: FixtureSource = {
  title: 'North Dakota Century Code, chapter 16.1-11, Nominations for office - Primary election',
  url: 'https://ndlegis.gov/cencode/t16-1c11.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'c9838a509abdcb7b562d1ec1db9fd564cb9f1f1a4d9f99fc9e434d1fcef62d07',
};

/** N.D.C.C. chapter 16.1-12 on the Legislative Assembly's site, for the statute cases. */
export const CODE_16_1_12: FixtureSource = {
  title: 'North Dakota Century Code, chapter 16.1-12, Nominations for office - General election',
  url: 'https://ndlegis.gov/cencode/t16-1c12.pdf',
  retrievedOn: '2026-12-14',
  sha256: '171991bfd34569357cf2e5a847ab0956220c6330a336168015b55729e04dda30',
};
