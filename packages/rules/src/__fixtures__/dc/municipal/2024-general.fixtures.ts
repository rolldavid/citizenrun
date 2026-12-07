// The Board of Elections' calendar of the general election of November 5, 2024: the election of the
// Advisory Neighborhood Commissioners and the last day to file their nominating petitions. The day
// it prints for petitions to be made available (July 1) is not a case: the statute sets only the
// latest such day.
import type { RulesFixture } from '../../../types.ts';
import { ancContests, ancPetitionCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections: November 5, 2024 General Election, Calendar of Important Dates and Deadlines',
    url: 'https://www.dcboe.org/getmedia/8463f8bd-b4c1-4698-994c-2a2f494ab1c2/2024-General-Calendar-08052024.pdf',
    retrievedOn: '2026-12-07',
    sha256: '7815e77c956c652a7c0ba9f1dfd489f0787b166692142e8f06ae5ba5783d49ab',
  },
  contests: ancContests(
    2024,
    '2024-11-05',
    ['anc1a', 'anc1a10', 'anc8e'],
    'TUESDAY, NOVEMBER 5, 2024 – GENERAL ELECTION DAY',
  ),
  cases: ancPetitionCases(
    2024,
    { election: '2024-11-05', deadline: '2024-08-07' },
    ['anc1a', 'anc1a10', 'anc8e'],
    'Wednesday, August 7, 2024 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy, and any other affidavits, forms, or declarations required for the particular office sought.',
  ),
};
