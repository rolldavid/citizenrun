// The 2024 annual school election: each district held it with the March 5 preferential primary or
// the November 5 general (Ark. Code § 6-14-102(a)(1)); candidates for the March election filed in
// the party filing period, those for November in the week ending 90 days before.
import type { RulesFixture } from '../../../types.ts';
import { BOARD_MEMBER } from './offices.ts';

const DATES = 'March 5, 2024 or November 5, 2024 Annual School Election';

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title:
      'Arkansas State Board of Election Commissioners: County Board of Election Commissioners Procedures Manual (2024 Edition)',
    url: 'https://sbec.arkansas.gov/wp-content/uploads/2024_CBEC_Manual_FINAL.pdf',
    retrievedOn: '2026-12-10',
    sha256: '8979cf06b1469dd574210bf2df1a1e3619057101853370a275756b719355d6de',
  },
  // Which of the two dates a district used was its own policy: no contest list per office.
  contests: [],
  cases: [
    {
      id: 'ar-2024-school-march',
      office: BOARD_MEMBER,
      contest: { date: '2024-03-05', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2023-11-14' }],
      quote: `${DATES} … The party filing period for the school election held in March is the eight-day period ending on November 14, 2023.`,
    },
    {
      id: 'ar-2024-school-november',
      office: BOARD_MEMBER,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2024-08-07' }],
      quote: `${DATES} … A candidate for school district board of directors may appear on the ballot by filing a petition during a one-week period ending August 7, 2024, before a school election held in November.`,
    },
  ],
};
