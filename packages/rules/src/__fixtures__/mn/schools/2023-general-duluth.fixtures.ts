// The 2023 school district elections in Duluth's packet: the early period of a district with a primary (84 to 70 days before August 8) and the late period of one with none (98 to 84 days before November 7, before 2026).
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD, SCHOOL_BOARD_WITH_PRIMARY } from './offices.ts';

const EARLY =
  'Early Filing Period If primary is possible: City Offices School District Office 5/16/23 5/30/23 6/1/23';
const LATE =
  'Late Filing Period If primary is not possible: City Offices School District Offices Township Offices with November elections 8/01/23 8/15/23 8/17/23';
const PRIMARY = 'August 8, 2023 City and School Board Primary Election, if necessary';
const GENERAL = 'November 7, 2023 City and School Board General Election';

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: 'City of Duluth: Campaign Filing Packet (Summary of 2023 Filing Dates)',
    url: 'https://duluthmn.gov/media/15151/campaign-filing-packet.pdf',
    retrievedOn: '2026-12-04',
    sha256: '9ad03e1cc1587f76110fd3b3e4e6fad6a33ea7ec18ef3d25c9a42df0507bad1b',
  },
  contests: [
    {
      id: 'mn-2023-school-primary-general',
      office: SCHOOL_BOARD_WITH_PRIMARY,
      year: 2023,
      expect: [
        { date: '2023-08-08', kind: 'primary', party: null },
        { date: '2023-11-07', kind: 'general', party: null },
      ],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'mn-2023-school-general',
      office: SCHOOL_BOARD,
      year: 2023,
      expect: [{ date: '2023-11-07', kind: 'general', party: null }],
      quote: GENERAL,
    },
  ],
  cases: [
    {
      id: 'mn-2023-school-primary-duluth',
      office: SCHOOL_BOARD_WITH_PRIMARY,
      contest: { date: '2023-08-08', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2023-05-16',
          closesOn: '2023-05-30',
          withdrawalDeadline: '2023-06-01',
        },
      ],
      quote: `${EARLY} … ${PRIMARY}`,
    },
    {
      id: 'mn-2023-school-general-duluth',
      office: SCHOOL_BOARD,
      contest: { date: '2023-11-07', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2023-08-01',
          closesOn: '2023-08-15',
          withdrawalDeadline: '2023-08-17',
        },
      ],
      quote: `${LATE} … ${GENERAL}`,
    },
  ],
};
