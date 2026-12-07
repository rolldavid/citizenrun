// The Board of Elections' calendar of the general election of November 3, 2026 (revised October 1,
// 2026): the election of the Advisory Neighborhood Commissioners and the last day to file their
// nominating petitions. The day it prints for petitions to be made available (July 6) is not a
// case: the statute sets only the latest such day.
import type { RulesFixture } from '../../../types.ts';
import { ancContests, ancPetitionCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections: November 3, 2026 General Election, Calendar of Important Dates and Deadlines',
    url: 'https://dcboe.org/getContentAsset/4d04f4a1-fb2a-4f8a-809f-d3f708f232df/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2026-General-Election-Calendar-Version-09292026.pdf?language=en',
    retrievedOn: '2026-12-07',
    sha256: '71503d08cdae36fb8343daaaae3e8831be9d861df29469417ae863ee61505d08',
  },
  contests: ancContests(
    2026,
    '2026-11-03',
    ['anc1a', 'anc1a10', 'anc8e'],
    'TUESDAY, NOVEMBER 3, 2026 – GENERAL ELECTION DAY',
  ),
  cases: ancPetitionCases(
    2026,
    { election: '2026-11-03', deadline: '2026-08-05' },
    ['anc1a', 'anc1a10', 'anc8e'],
    'Wednesday, August 5, 2026 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy, and any other affidavits, forms, or declarations required for the particular office sought.',
  ),
};
