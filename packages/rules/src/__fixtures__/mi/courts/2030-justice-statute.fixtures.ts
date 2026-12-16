// A statute case (D-967, D-969) for an incumbent justice's affidavit of candidacy at the 2030
// general, worked by hand from MCL 168.392a and 168.399: the term ends when the successor's begins,
// on 1 January 2031, and 180 days before it is Friday 5 July 2030 (back to 1 December 31 days, to
// 1 July 184, so 5 July is 180), a business day. The 2024 calendar printed Thursday 4 July for that
// year's affidavits, against the 2022 and 2026 calendars (D-962: the newest calendar governs), and
// the 2020 calendar needs a holiday list that reaches 2020, so this case makes up the third year.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { JUSTICE } from './offices.ts';

const AFFIDAVIT =
  'Any incumbent justice of the supreme court may become a candidate for re-election as a justice of the supreme court by filing with the secretary of state an affidavit of candidacy not less than 180 days prior to the expiration of his term of office.';

const cases: readonly StatuteCase[] = [
  {
    id: 'mi-court-2030-justice-incumbent-statute',
    office: JUSTICE,
    contest: { date: '2030-11-05', kind: 'general', party: null },
    expect: [{ track: 'incumbent', closesOn: '2030-07-05' }],
    quote: AFFIDAVIT,
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'MI',
  source: {
    title: 'Michigan Compiled Laws, section 168.392a (Michigan Legislature)',
    url: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-168-392a',
    retrievedOn: '2026-12-14',
    sha256: 'ecdca57f4cc6de4d80b56273b85e54569585980eb6ef28cc68838fa087cb6f28',
  },
  contests: [],
  cases,
};
