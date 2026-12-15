// The Secretary of State's 2026 Elections Calendar (version 1.2 of 1 July 2026): the annual town
// meeting of 3 March 2026, the Australian ballot petition deadline of 26 January at 5:00 p.m. and
// the withdrawal deadline of 28 January at 5:00 p.m.
import type { RulesFixture } from '../../../types.ts';
import { AUSTRALIAN_DIRECTOR, FLOOR_DIRECTOR } from './offices.ts';

const TOWN_MEETING =
  'March 3 (Tuesday) ANNUAL TOWN MEETING Voters – A meeting of the legal voters of each town shall be held annually on the first Tuesday in March';

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title: '2026 Elections Calendar (Vermont Secretary of State, Elections Division)',
    url: 'https://outside.vermont.gov/dept/sos/Elections_Division/town_clerks_local_elections/election_procedure/elections_calendar.pdf',
    retrievedOn: '2026-12-15',
    sha256: '7711628d297bc2a379be267507f9a5e4983cb93ee7d5291c4a360d507c059dce',
  },
  contests: [
    {
      id: 'vt-2026-town-meeting-australianDirector-contests',
      office: AUSTRALIAN_DIRECTOR,
      year: 2026,
      expect: [{ date: '2026-03-03', kind: 'general', party: null }],
      quote: TOWN_MEETING,
    },
    {
      id: 'vt-2026-town-meeting-floorDirector-contests',
      office: FLOOR_DIRECTOR,
      year: 2026,
      expect: [{ date: '2026-03-03', kind: 'general', party: null }],
      quote: TOWN_MEETING,
    },
  ],
  cases: [
    {
      id: 'vt-2026-town-meeting-australianDirector',
      office: AUSTRALIAN_DIRECTOR,
      contest: { date: '2026-03-03', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: '2026-01-26',
          closesTime: '17:00',
          petitionDue: '2026-01-26',
          withdrawalDeadline: '2026-01-28',
        },
      ],
      quote:
        'January 26 (Monday, 6th Monday before the election) Candidates – In Australian ballot towns, petition and consent of candidate forms for town offices must be filed with the municipal clerk no later than 5:00 p.m. … January 28 (Wednesday after the filing deadline) Candidates – In Australian ballot towns, a candidate may withdraw by notifying the municipal clerk in writing no later than 5:00 p.m.',
    },
  ],
};
