// A statute case (D-967, D-969) for the Mississippi Levee District's 2028 general, worked by hand
// from the petition section (Section 2(b), Chapter 85, Laws of 1930, as amended by Chapter 317, Laws
// of 1983, as the Secretary of State's print of the constitution gives it in its note to Art. 11,
// section 231). The 2028 calendar is not published. The general has fallen on the first Tuesday in
// June in every published year (2022-06-07, 2024-06-04, 2026-06-02); the sections that set it are
// not read, so this case takes that day in 2028, 6 June, and checks only the petition arithmetic:
// thirty days before is Sunday, 7 May, and the deadline moves to Monday, 8 May.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { ISSAQUENA_LEVEE_COMMISSIONER } from './offices.ts';

const PETITION =
  'by a petition filed not less than thirty (30) days previous to the date of the election and signed by not less than fifty (50) qualified electors of the county and of the levee district wherein the candidate resides.';

const cases: readonly StatuteCase[] = [
  {
    id: 'ms-2028-general-issaquenaLeveeCommissioner-independent-statute',
    office: ISSAQUENA_LEVEE_COMMISSIONER,
    contest: { date: '2028-06-06', kind: 'general', party: null },
    expect: [{ track: 'independent', closesOn: '2028-05-08', petitionDue: '2028-05-08' }],
    quote: PETITION,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title:
      'Mississippi Secretary of State: The Constitution of the State of Mississippi (note to Art. 11, section 231)',
    url: 'https://www.sos.ms.gov/sites/default/files/publications/Mississippi_Constitution.pdf',
    retrievedOn: '2026-12-04',
    sha256: '83aa76847e97a6b9aadb065e65a00f2fbf20a9e97b25b9a2d1c02c92e45d5459',
  },
  contests: [],
  cases,
};
