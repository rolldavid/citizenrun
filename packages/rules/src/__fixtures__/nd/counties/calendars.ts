// The Secretary of State's election calendars the counties family's fixtures reproduce, each
// downloaded once and hashed (PIPE-rules-fixtures rule 1). The 2022 and 2024 calendars are no
// longer on the Secretary of State's site: each was read from the web.archive.org capture of the
// Secretary of State's own file (D-955), whose capture time the title names.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title:
    'North Dakota Secretary of State, 2022 North Dakota Election Calendar (web.archive.org capture 20220323064234)',
  url: 'https://vip.sos.nd.gov/pdfs/Portals/electioncalendar.pdf',
  retrievedOn: '2026-12-14',
  sha256: '9944bc421e6ca350ac7931dc66a7318ce34da63740abafa92001e0e09bf5e1c6',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'North Dakota Secretary of State, 2024 North Dakota Election Calendar (web.archive.org capture 20240723181852)',
  url: 'https://www.sos.nd.gov/sites/www/files/documents/elections/electioncalendar.pdf',
  retrievedOn: '2026-12-14',
  sha256: '10c1399418c7b2dd7cace2321abe9b93105f7e933e84fbe1d249578a210f8758',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'North Dakota Secretary of State, 2026 North Dakota Election & Candidate Filing Information',
  url: 'https://www.sos.nd.gov/sites/www/files/documents/elections/election-candidate-filing-info.pdf',
  retrievedOn: '2026-12-14',
  sha256: '151231735ff6d0de6fdea9cd5e916ed832069a0dca34582fe38b01b608b8da07',
};

/** The no-party primary of the day and the general election. */
export function electedYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: null },
    { date: general, kind: 'general', party: null },
  ];
}
