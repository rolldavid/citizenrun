// The offices Vermont's municipal fixtures are stated for: a selectboard seat of a town that elects
// its officers by Australian ballot, and the moderator of a town that nominates from the floor.
import type { OfficeRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;
type Contest = RulesFixture['contests'][number];
type Case = RulesFixture['cases'][number];

export const OFFICES = {
  australianSelectboard: {
    templateKey: 'town-selectboard-australian-1',
    officeTypeId: 'township-board',
    jurisdictionKind: 'township',
    schedule: 'vt_muni_town_meeting',
    trackSet: 'vt_muni_australian',
    partisan: null,
  },
  floorModerator: {
    templateKey: 'town-moderator-floor-1',
    officeTypeId: 'township-officer',
    jurisdictionKind: 'township',
    schedule: 'vt_muni_town_meeting',
    trackSet: 'vt_muni_floor',
    partisan: null,
  },
} as const satisfies Record<string, FixtureOffice>;

/** The town meeting of `year` and its petition deadline for an Australian ballot town. */
export function townMeetingParts(
  year: number,
  dates: { readonly meeting: string; readonly due: string },
  quotes: { readonly meeting: string; readonly petitions: string },
  floor: boolean,
): { contests: Contest[]; cases: Case[] } {
  const y = String(year);
  const contest = { date: dates.meeting, kind: 'general', party: null } as const;
  const contests: Contest[] = [
    {
      id: `vt-${y}-town-meeting-australian`,
      office: OFFICES.australianSelectboard,
      year,
      expect: [contest],
      quote: quotes.meeting,
    },
  ];
  if (floor) {
    contests.push({
      id: `vt-${y}-town-meeting-floor`,
      office: OFFICES.floorModerator,
      year,
      expect: [contest],
      quote: quotes.meeting,
    });
  }
  return {
    contests,
    cases: [
      {
        id: `vt-${y}-town-petitions-australian`,
        office: OFFICES.australianSelectboard,
        contest,
        expect: [
          {
            track: 'nonpartisan',
            opensOn: 'not_set_by_law',
            closesOn: dates.due,
            closesTime: '17:00',
            petitionDue: dates.due,
          },
        ],
        quote: quotes.petitions,
      },
    ],
  };
}
