// Statute cases (D-967, D-969) for the State School Superintendent's 2030 cycle, worked by hand from
// O.C.G.A. 21-2-150, 21-2-153(c)(1)(A), 21-2-132(d)(2) and 21-2-132(e); no calendar for 2030 is
// published, and the 2028 window is not written. The November election of 2030 is Tuesday
// 5 November (the first Monday is 4 November); the general primary is 168 days before it, Tuesday
// 21 May; qualifying opens on the Monday of the eleventh week before it, 78 days before, Monday
// 4 March, and closes at noon on Friday 8 March. The Monday of the thirty-fifth week before the
// November election is 246 days before it, the same Monday 4 March. The fourth Monday in June 2030
// is 24 June and the second Tuesday in July is 9 July.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SUPERINTENDENT } from './offices.ts';

const PARTY =
  'In the case of a general state or county primary, the candidates or their agents shall commence qualifying at 9:00 A.M. on the Monday of the eleventh week immediately prior to the state or county primary and shall cease qualifying at 12:00 Noon on the Friday immediately following such Monday, notwithstanding the fact that any such days may be legal holidays.';
const INDEPENDENT =
  'the period beginning at 9:00 A.M. on the Monday of the thirty-fifth week immediately prior to the election and ending at 12:00 Noon on the Friday immediately following such Monday … no earlier than 9:00 A.M. on the fourth Monday in June immediately prior to the election and no later than 12:00 Noon on the second Tuesday in July immediately prior to the election';

const cases: readonly StatuteCase[] = [
  {
    id: 'ga-2030-primary-stateSchoolSuperintendent-statute',
    office: SUPERINTENDENT,
    contest: { date: '2030-05-21', kind: 'primary', party: 'republican' },
    expect: [
      { track: 'party_primary', opensOn: '2030-03-04', closesOn: '2030-03-08', closesTime: '12:00' },
    ],
    quote: PARTY,
    statute_case: true,
  },
  {
    id: 'ga-2030-general-stateSchoolSuperintendent-independent-statute',
    office: SUPERINTENDENT,
    contest: { date: '2030-11-05', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2030-03-04',
        closesOn: '2030-03-08',
        closesTime: '12:00',
        petitionOpens: '2030-06-24',
        petitionDue: '2030-07-09',
      },
    ],
    quote: INDEPENDENT,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: 'Official Code of Georgia Annotated, Title 21, 2025 Supplement (General Assembly of Georgia)',
    url: 'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t21-(v18)-pdf.pdf',
    retrievedOn: '2026-12-08',
    sha256: '8651e769068ec5f0b75a749e9b298d1fc8406924fb7f4f3516c357024c03ce37',
  },
  contests: [],
  cases,
};
