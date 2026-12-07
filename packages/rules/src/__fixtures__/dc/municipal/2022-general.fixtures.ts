// The Board of Elections' calendar of the general election of November 8, 2022 (a Wayback Machine
// copy of its own file, D-955): the election of the Advisory Neighborhood Commissioners and the
// last day to file their nominating petitions. The hour the calendar prints is not a case: the
// regulation's text in force in 2022 was not read.
import type { RulesFixture } from '../../../types.ts';
import { ANC_OFFICES, ancContests } from './offices.ts';

const DEADLINE =
  'Wednesday, August 10, 2022 (at 5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy (except for major party candidates for presidential elector), and any other affidavits, forms, or declarations required for the particular office sought. [D.C. Official Code §§ 1- 309.05(b)(1)(A), 1-1001.08(d), (j)(1)(A), (n)(A), (q); 3 DCMR §§ 601.5, 1605.2 (90 days before the election)].';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections, November 8, 2022 General Election Calendar of Important Dates and Deadlines (web.archive.org capture 20231129045846)',
    url: 'https://dcboe.org/PDFFiles/FINAL-November-8-2022-General-Election-Calendar-101722.pdf',
    retrievedOn: '2026-12-07',
    sha256: '20506a2743576ec4f01b0b6ef43ee839d2247f9b404b3eac531fe239dbf99072',
  },
  contests: ancContests(
    2022,
    '2022-11-08',
    ['anc1a', 'anc8e'],
    'TUESDAY, NOVEMBER 8, 2022 – GENERAL ELECTION DAY',
  ),
  cases: (['anc1a', 'anc8e'] as const).map((name) => ({
    id: `dc-2022-anc-petition-${name}`,
    office: ANC_OFFICES[name],
    contest: { date: '2022-11-08', kind: 'general', party: null },
    expect: [{ track: 'nonpartisan', closesOn: '2022-08-10', petitionDue: '2022-08-10' }],
    quote: DEADLINE,
  })),
};
