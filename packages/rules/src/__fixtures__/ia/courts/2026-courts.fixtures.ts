// The 2026 declaration of candidacy of Iowa's judges standing for retention, as the Johnson County
// Auditor (the county commissioner of elections) publishes it on its page for the November 3, 2026
// general election (PIPE-rules-fixtures; the Secretary of State's own calendar is not in reach).
import type { RulesFixture } from '../../../types.ts';
import { COURT_OFFICES } from './offices.ts';

const ELECTION = 'November 3: Polls open 7 AM to 8 PM.';
const LAST_DAY =
  'Judges standing for retention needed to file a declaration of candidacy with the Secretary of State by July 22.';

const GENERAL = { date: '2026-11-03', kind: 'retention', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title:
      'Johnson County Auditor (county commissioner of elections): November 3, 2026 General Election',
    url: 'https://johnsoncountyiowa.gov/november-3-2026-general-election',
    retrievedOn: '2026-12-08',
    sha256: '7d700f785d1c048ca22895aaf1a7463ec6bdf7e8e8d52ddd6edfef50ba6946dd',
  },
  contests: COURT_OFFICES.map((office) => ({
    id: `ia-2026-${office.templateKey}-retention-contests`,
    office,
    year: 2026,
    expect: [GENERAL],
    quote: ELECTION,
  })),
  cases: COURT_OFFICES.map((office) => ({
    id: `ia-2026-${office.templateKey}-declaration-closes`,
    office,
    contest: GENERAL,
    expect: [{ track: 'incumbent', closesOn: '2026-07-22' }],
    quote: LAST_DAY,
  })),
};
