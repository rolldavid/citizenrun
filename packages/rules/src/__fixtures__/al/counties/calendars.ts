// The Secretary of State's published administrative calendars of the statewide elections the
// counties family's fixtures reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1),
// and the contests of a county office in an election year: the Democratic and Republican primaries,
// their runoffs and the November general election.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const SOS_2022: FixtureSource = {
  title:
    'Alabama Secretary of State, Administrative Calendar, 2022 Statewide Election (revised 6/3/2022)',
  url: 'https://www.sos.alabama.gov/sites/default/files/Admin%20Calendar%20-2022%20-%2020220603.pdf',
  retrievedOn: '2026-12-09',
  sha256: '012331a62624d8525ee5f3ce3e6287063faaa48edff6e120de71abafae46ff36',
};

export const SOS_2024: FixtureSource = {
  title:
    'Alabama Secretary of State, Administrative Calendar, 2024 Statewide Election (revised 06/28/2023)',
  url: 'https://www.sos.alabama.gov/sites/default/files/election-2024/2024AdminCalendar.pdf',
  retrievedOn: '2026-12-09',
  sha256: '10cf706ccc57ca4abdcce618610d2f8be9533b738428d3e65764fe8d30e70dad',
};

export const SOS_2026: FixtureSource = {
  title:
    'Alabama Secretary of State, Administrative Calendar, 2026 Statewide Election (revised 12/29/2025)',
  url: 'https://www.sos.alabama.gov/sites/default/files/election-2026/AdminCalendar%20-2026.pdf',
  retrievedOn: '2026-12-09',
  sha256: 'd76a84de83afdeb3046273fa615f3c3ccef9ba0445c56cc921df0b3f22cff3fa',
};

/** The primaries of both parties, their runoffs and the general election of one year. */
export function electionYear(
  primary: string,
  runoff: string,
  general: string,
): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: runoff, kind: 'primary_runoff', party: 'democratic' },
    { date: runoff, kind: 'primary_runoff', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}
