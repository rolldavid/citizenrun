// The 2022 primary and general elections, at which the Clark County School District's trustees
// for Districts D, F and G were elected: Clark County Election Department, Important Dates 2022 (a
// Wayback Machine copy of its own page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { CLARK_TRUSTEES } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title:
      'Clark County, NV, Election Department, Important Dates, 2022 Federal/State/County/Municipal Elections (web.archive.org capture 20230814223213 of https://files.clarkcountynv.gov//Election%20Department/2022/2022-DATES.pdf)',
    url: 'https://files.clarkcountynv.gov/Election%20Department/2022/2022-Dates.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'f2500ccd7b9955e120f015c93ac5d74f6c037b2e04c9c85184011f04258c9331',
  },
  contests: [
    {
      id: 'nv-2022-clark-trustees',
      office: CLARK_TRUSTEES,
      year: 2022,
      expect: [
        { date: '2022-06-14', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote:
        'JUNE 14, 2022, PRIMARY ELECTION (STATE/FEDERAL) … NOVEMBER 8, 2022, GENERAL ELECTION (STATE/FEDERAL)',
    },
  ],
  cases: [
    {
      id: 'nv-2022-primary-clarkTrustees',
      office: CLARK_TRUSTEES,
      contest: { date: '2022-06-14', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-03-07',
          closesOn: '2022-03-18',
          closesTime: '17:00',
          withdrawalDeadline: '2022-03-29',
        },
      ],
      quote:
        'March 7-18, 2022 For the Clark County Election Dept.: Monday-Friday 8am-5pm (closed Saturday-Sunday) Candidate Filing (Judicial and Non-Judicial): Period during which judicial and non-judicial candidates may file to run for office in 2022. (NRS 293.177(1)(b) and AB1 of the Nov. 2021 Special Legislative Session) … March 29, 2022 Tuesday, 5pm Last Day to Withdraw or Rescind Withdrawal of Candidacy (Judicial and Non-Judicial)',
    },
  ],
};
