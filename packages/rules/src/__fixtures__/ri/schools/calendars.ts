// The Department of State's election calendar guides of 2024 and 2026, as the City of Providence
// publishes them on its own host (PIPE-rules-fixtures): the Department's host refuses automated
// requests. Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export const CALENDAR_2024: RulesFixture['source'] = {
  title:
    'Rhode Island Department of State, Rhode Island Election Calendar Guide – 2024 (City of Providence copy)',
  url: 'https://providenceri.gov/wp-content/uploads/2024/06/2024-Election-Calendar.pdf',
  retrievedOn: '2026-12-16',
  sha256: 'dff66fb6f0f5aa046b80a3c25a3a7556ee98a73365b067c67c4bdc40a1baaa1a',
};

export const CALENDAR_2026: RulesFixture['source'] = {
  title:
    'Rhode Island Department of State, Rhode Island Election Calendar Guide – 2026 (City of Providence copy)',
  url: 'https://www.providenceri.gov/wp-content/uploads/2026/05/2026ElecCal.pdf',
  retrievedOn: '2026-12-16',
  sha256: 'df07140f155968b2724f022a530c47c733bd0221cad88aba8173c6cf8f852628',
};

const UNIFORM_DEADLINE =
  'Rhode Island General Laws, [RIGL §17-1-7], provides for a uniform deadline of 4 p.m. unless another time is specified.';

export const DATES_2024 = 'September 10 PARTY PRIMARIES … November 5 GENERAL ELECTION';
export const QUOTE_2024 = [
  UNIFORM_DEADLINE,
  'June 24, 25, and 26 Declaration of Candidacy filing period',
  'Candidates for general assembly, local offices, district committees, and local committees file with local boards of canvassers where the candidate is registered to vote.',
  'July 12 Deadline to submit nomination papers',
  'July 15 Deadline to file withdrawals of candidates - local offices',
  DATES_2024,
].join(' … ');

export const DATES_2026 =
  'Party Primaries - Wednesday, September 9, 2026 … General Election - Tuesday, November 3, 2026';
export const QUOTE_2026 = [
  'Declaration of Candidacy filing period: June 22, 23, and 24. Must be received no later than 4 p.m. on June 24.',
  'Candidates for general assembly, local offices, Democratic State Committee, district committees, and local committees file with local boards of canvassers where the candidate is registered to vote.',
  'June 30 Pick up nomination papers',
  'July 10 Deadline to submit nomination papers',
  'July 13 Deadline to file withdrawals of candidacy - local offices',
  DATES_2026,
].join(' … ');
