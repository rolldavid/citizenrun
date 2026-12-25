// The offices New Hampshire's municipal fixtures are stated for: Salem's Town Council (the
// non-partisan official ballot), a selectman of a town on the unofficial ballot, and a Manchester
// ward alderman.
import type { OfficeRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;
type Contest = RulesFixture['contests'][number];
type Case = RulesFixture['cases'][number];

export const OFFICES = {
  salemCouncil: {
    templateKey: 'salem-town-council',
    officeTypeId: 'township-board',
    jurisdictionKind: 'township',
    schedule: 'nh_muni_town',
    trackSet: 'nh_muni_town_ballot',
    partisan: false,
  },
  floorSelectmen: {
    templateKey: 'town-selectmen-floor',
    officeTypeId: 'township-board',
    jurisdictionKind: 'township',
    schedule: 'nh_muni_town',
    trackSet: 'nh_muni_town_clerk_check',
    partisan: null,
  },
  manchesterWardAlderman: {
    templateKey: 'manchester-aldermen-ward',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'nh_muni_manchester',
    trackSet: 'nh_muni_manchester_filing',
    partisan: false,
  },
} as const satisfies Record<string, FixtureOffice>;

/** The town election of `year` and Salem's declaration period for it (RSA 669:1, 669:19). */
export function townElectionParts(
  year: number,
  dates: { readonly election: string; readonly opens: string; readonly closes: string },
  quotes: { readonly election: string; readonly filing: string },
  closesAtFive: boolean,
): { contests: Contest[]; cases: Case[] } {
  const y = String(year);
  const contest = { date: dates.election, kind: 'general', party: null } as const;
  return {
    contests: [
      {
        id: `nh-${y}-town-election-ballot`,
        office: OFFICES.salemCouncil,
        year,
        expect: [contest],
        quote: quotes.election,
      },
      {
        id: `nh-${y}-town-election-floor`,
        office: OFFICES.floorSelectmen,
        year,
        expect: [contest],
        quote: quotes.election,
      },
    ],
    cases: [
      {
        id: `nh-${y}-town-declarations`,
        office: OFFICES.salemCouncil,
        contest,
        expect: [
          {
            track: 'nonpartisan',
            opensOn: dates.opens,
            closesOn: dates.closes,
            ...(closesAtFive ? { closesTime: '17:00' } : {}),
          },
        ],
        quote: quotes.filing,
      },
    ],
  };
}
