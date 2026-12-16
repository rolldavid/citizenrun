// Statute case (D-967, D-969) for Town Meeting Day 2025, worked by hand from 17 V.S.A. §§ 2640(a)
// and 2681(a)(1)(A) and (d): the Secretary of State's 2025 Elections Calendar is no longer served.
// The first Tuesday of March 2025 is 4 March; the Mondays before it are 3 March, 24, 17, 10 and
// 3 February, and 27 January, the sixth, the petition deadline; the Wednesday after it is 29 January.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { AUSTRALIAN_DIRECTOR } from './offices.ts';

const cases: readonly StatuteCase[] = [
  {
    id: 'vt-2025-town-meeting-australianDirector-statute',
    office: AUSTRALIAN_DIRECTOR,
    contest: { date: '2025-03-04', kind: 'general', party: null },
    expect: [
      {
        track: 'nonpartisan',
        closesOn: '2025-01-27',
        closesTime: '17:00',
        petitionDue: '2025-01-27',
        withdrawalDeadline: '2025-01-29',
      },
    ],
    quote:
      'The petition shall be filed with the municipal clerk, together with the endorsement, if any, of any party or parties in accordance with the provisions of this title, not later than 5:00 p.m. on the sixth Monday preceding the day of the election, which shall be the filing deadline.',
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title: 'Vermont Statutes Online, Title 17, Chapter 55 (Vermont General Assembly)',
    url: 'https://legislature.vermont.gov/statutes/fullchapter/17/055',
    retrievedOn: '2026-12-15',
    sha256: '21364d090166e3d035c866e7c5d5f6cd2c7d644ca928770a30d22741a5ce2792',
  },
  contests: [],
  cases,
};
