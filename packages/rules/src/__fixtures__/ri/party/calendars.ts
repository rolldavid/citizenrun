// The Department of State's publications the party family's fixtures reproduce (PIPE-rules-fixtures):
// its 2024 and 2026 election calendar guides, as the City of Providence publishes them on its own
// host (the Department's host refuses automated requests), and its two 2022 press releases on the
// state portal. Each was downloaded once, hashed and not committed (TC-15). Quotes join passages of
// one publication with " … ". Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

type Source = RulesFixture['source'];

export const CALENDAR_2024: Source = {
  title:
    'Rhode Island Department of State, Rhode Island Election Calendar Guide – 2024 (City of Providence copy)',
  url: 'https://providenceri.gov/wp-content/uploads/2024/06/2024-Election-Calendar.pdf',
  retrievedOn: '2026-12-16',
  sha256: 'dff66fb6f0f5aa046b80a3c25a3a7556ee98a73365b067c67c4bdc40a1baaa1a',
};

export const CALENDAR_2026: Source = {
  title:
    'Rhode Island Department of State, Rhode Island Election Calendar Guide – 2026 (City of Providence copy)',
  url: 'https://www.providenceri.gov/wp-content/uploads/2026/05/2026ElecCal.pdf',
  retrievedOn: '2026-12-16',
  sha256: 'df07140f155968b2724f022a530c47c733bd0221cad88aba8173c6cf8f852628',
};

export const DECLARATIONS_2022: Source = {
  title:
    "Rhode Island Department of State, Secretary Gorbea Reminds Candidates of Next Week's Declaration of Candidacy Filing Period (press release, 2022)",
  url: 'https://www.ri.gov/press/view/43832',
  retrievedOn: '2026-12-16',
  sha256: 'da2c2d7a8a4296a429cb5aa9ad078605a4dbc748dbca10ebeb4bd624d17c069e',
};

export const PAPERS_2022: Source = {
  title:
    'Rhode Island Department of State, Secretary Gorbea Reminds Candidates of July 15th Filing Deadline for Nomination Papers (press release, 14 July 2022)',
  url: 'https://www.ri.gov/press/view/44037',
  retrievedOn: '2026-12-16',
  sha256: '5ae569daedb60e682872649aca417b4ba763edfe14043b436a7ae2f6e34e1884',
};

const UNIFORM_DEADLINE =
  'Rhode Island General Laws, [RIGL §17-1-7], provides for a uniform deadline of 4 p.m. unless another time is specified.';

export const DATES_2024 = 'September 10 PARTY PRIMARIES';
export const QUOTE_2024 = [
  UNIFORM_DEADLINE,
  'June 24, 25, and 26 Declaration of Candidacy filing period',
  'Candidates for general assembly, local offices, district committees, and local committees file with local boards of canvassers where the candidate is registered to vote. [RIGL §17-14-1]',
  'July 12 Deadline to submit nomination papers',
  'July 15 Deadline to file withdrawals of candidates - local offices',
  DATES_2024,
].join(' … ');

export const DATES_2026 = 'Party Primaries - Wednesday, September 9, 2026';
export const QUOTE_2026 = [
  'Declaration of Candidacy filing period: June 22, 23, and 24. Must be received no later than 4 p.m. on June 24.',
  'Candidates for general assembly, local offices, Democratic State Committee, district committees, and local committees file with local boards of canvassers where the candidate is registered to vote.',
  'June 30 Pick up nomination papers',
  'July 10 Deadline to submit nomination papers',
  'July 13 Deadline to file withdrawals of candidacy - local offices',
  DATES_2026,
].join(' … ');

export const QUOTE_DECLARATIONS_2022 = [
  'Candidates may file the required form on June 27th, 28th, and 29th.',
  'All Declaration of Candidacy forms must be received by 4:00 p.m. on Wednesday, June 29th.',
  'Candidates for the General Assembly, local public office, state party committee office, and local party committee office must file their declaration of candidacy at the local board of canvassers in the city or town where they are registered to vote.',
].join(' … ');

export const QUOTE_PAPERS_2022 =
  "Declared candidates who wish to appear on this year's ballot must submit their nomination papers with enough valid signatures to local boards of canvassers by 4:00 p.m. on Friday, July 15th.";
