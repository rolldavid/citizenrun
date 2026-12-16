// The 2026 primary's filing dates of the statewide family's offices, as the Secretary of State's
// 2026 Elections Calendar states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { PARTISAN_OFFICES } from './offices.ts';

export const CALENDAR_2026: RulesFixture['source'] = {
  title:
    'Vermont Secretary of State, Elections Division, 2026 Elections Calendar (v1.2, July 1, 2026)',
  url: 'https://outside.vermont.gov/dept/sos/Elections_Division/town_clerks_local_elections/election_procedure/elections_calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '7711628d297bc2a379be267507f9a5e4983cb93ee7d5291c4a360d507c059dce',
};

const OPENS =
  'April 27 (Monday) Major party candidates for August primary – First day to file petitions and consent forms for candidates who wish to be on the ballot for a major party primary.';
const CLOSES =
  'May 28 (Thursday) Major party candidates for August primary – Last day primary petitions and consent form for candidates who wish to be on the ballot for a major party primary. Must be filed by 5:00 p.m.';
const WRITE_IN =
  'August 6 (Thursday before election, 5 p.m.) … Write-In Candidates – Last day for write-in candidates for the General Assembly, state office, or any federal office in the primary election to file a form affirming they want to have their votes listed in the election results next to their name.';
const PRIMARY = 'August 11 (Tuesday) STATEWIDE PRIMARY ELECTION DAY';

const PARTIES = ['democratic', 'progressive', 'republican'] as const;

export const fixture: RulesFixture = {
  state: 'VT',
  source: CALENDAR_2026,
  contests: [],
  cases: PARTISAN_OFFICES.map((office, index) => ({
    id: `vt-statewide-2026-primary-${office.templateKey}`,
    office,
    contest: { date: '2026-08-11', kind: 'primary', party: PARTIES[index % 3] ?? 'democratic' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2026-04-27',
        closesOn: '2026-05-28',
        closesTime: '17:00',
        petitionDue: '2026-05-28',
      },
      { track: 'write_in', closesOn: '2026-08-06', closesTime: '17:00' },
    ],
    quote: `${OPENS} … ${CLOSES} … ${WRITE_IN} … ${PRIMARY}`,
  })),
};
