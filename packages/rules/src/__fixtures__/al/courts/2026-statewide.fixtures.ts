// The 2026 statewide calendar: the May primary, its runoff four weeks later and the general.
import type { RulesFixture } from '../../../types.ts';
import { ASSOCIATE_JUSTICE, CIRCUIT_JUDGE_TENTH, PROBATE_JUDGE_JEFFERSON } from './offices.ts';

const DATES = 'Alabama Statewide Primary Election - May 19, 2026 Primary Runoff Election - June 16, 2026 General Election - November 3, 2026';
const DECLARATION = `${DATES} Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)] Friday, January 23, 2026 The deadline for persons who do not wish to accept nomination in a primary is 71 days before the date of the election. [§ 17-6-21(c)] Monday, March 9, 2026`;
const PETITION = `${DATES} The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. [§ 17-9-3(a)(3)] Tuesday, May 19, 2026`;

export const fixture: RulesFixture = {
  state: 'AL',
  source: {
    title: 'Secretary of State, Administrative Calendar, 2026 Statewide Election (revised 12/29/2025)',
    url: 'https://www.sos.alabama.gov/sites/default/files/election-2026/AdminCalendar%20-2026.pdf',
    retrievedOn: '2026-12-10',
    sha256: 'd76a84de83afdeb3046273fa615f3c3ccef9ba0445c56cc921df0b3f22cff3fa',
  },
  contests: [
    {
      id: 'al-2026-associate-justice-contests',
      office: ASSOCIATE_JUSTICE,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'primary', party: 'democratic' },
        { date: '2026-05-19', kind: 'primary', party: 'republican' },
        { date: '2026-06-16', kind: 'primary_runoff', party: 'democratic' },
        { date: '2026-06-16', kind: 'primary_runoff', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: DATES,
    },
    {
      id: 'al-2026-probate-jefferson-contests',
      office: PROBATE_JUDGE_JEFFERSON,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'primary', party: 'democratic' },
        { date: '2026-05-19', kind: 'primary', party: 'republican' },
        { date: '2026-06-16', kind: 'primary_runoff', party: 'democratic' },
        { date: '2026-06-16', kind: 'primary_runoff', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'al-2026-associate-justice-declaration',
      office: ASSOCIATE_JUSTICE,
      contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-01-23',
          closesTime: '17:00',
          withdrawalDeadline: '2026-03-09',
        },
      ],
      quote: DECLARATION,
    },
    {
      id: 'al-2026-circuit-10-declaration',
      office: CIRCUIT_JUDGE_TENTH,
      contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-01-23',
          closesTime: '17:00',
          withdrawalDeadline: '2026-03-09',
        },
      ],
      quote: DECLARATION,
    },
    {
      id: 'al-2026-probate-jefferson-declaration',
      office: PROBATE_JUDGE_JEFFERSON,
      contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-01-23',
          closesTime: '17:00',
          withdrawalDeadline: '2026-03-09',
        },
      ],
      quote: DECLARATION,
    },
    {
      id: 'al-2026-associate-justice-petition',
      office: ASSOCIATE_JUSTICE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-05-19',
          petitionDue: '2026-05-19',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
    {
      id: 'al-2026-circuit-10-petition',
      office: CIRCUIT_JUDGE_TENTH,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-05-19',
          petitionDue: '2026-05-19',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
    {
      id: 'al-2026-probate-jefferson-petition',
      office: PROBATE_JUDGE_JEFFERSON,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-05-19',
          petitionDue: '2026-05-19',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
  ],
};
