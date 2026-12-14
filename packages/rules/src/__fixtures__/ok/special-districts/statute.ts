// The source and the quote of the fire protection district statute cases (D-967, D-969).
import type { RulesFixture } from '../../../types.ts';

/** Title 19 as the Legislature publishes it whole, as read for the statute cases. */
export const TITLE_19: RulesFixture['source'] = {
  title: 'Oklahoma Statutes, Title 19. Counties and County Officers (Oklahoma Legislature)',
  url: 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os19.pdf',
  retrievedOn: '2026-12-14',
  sha256: '8b25659b8ba89ecdcea54a394492331f640c787050557dffc1482dd2ada1c692',
};

/** 19 O.S. § 901.5(E)(1) and (4): the election day and the filing period. */
export const FIRE_STATUTE_QUOTE =
  'The regular election in the district shall be held at the same time as the General Election in this state or on the second Tuesday in November in those years that a General Election is not held. … Filing for the office of member of the board of directors shall be with the county election board on a nonpartisan basis from 8 a.m. on the first Monday after Independence Day until 5 p.m. on the next succeeding Wednesday each year.';
