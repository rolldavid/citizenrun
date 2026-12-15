// The 2024 statewide calendar: the March primary of a presidential year, its runoff six weeks
// later, and the general. The declaration's day, Friday, November 10, 2023, is the observed
// Veterans Day, a state holiday the calendar lists, and stays where it falls.
import type { RulesFixture } from '../../../types.ts';
import { ASSOCIATE_JUSTICE, CIRCUIT_JUDGE_TENTH, PROBATE_JUDGE_JEFFERSON } from './offices.ts';

const DATES = 'Presidential Preference Primary Election - March 5, 2024 Alabama Statewide Primary Election - March 5, 2024 Primary Runoff Election - April 16, 2024 General Election - November 5, 2024';
const DECLARATION = `${DATES} Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5PM; 116 days before the election. [§ 17-13-5(a)] Friday, November 10, 2023 The deadline for persons who do not wish to accept nomination in a primary is 76 days before the date of the election. [§ 17-6-21(c)] Wednesday, December 20, 2023`;
const PETITION = `${DATES} The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5PM on the day of the primary election. (§ 17-9-3) Tuesday, March 5, 2024`;

export const fixture: RulesFixture = {
  state: 'AL',
  source: {
    title: 'Secretary of State, Administrative Calendar, 2024 Statewide Election (revised 06/28/2023)',
    url: 'https://www.sos.alabama.gov/sites/default/files/election-2024/2024AdminCalendar.pdf',
    retrievedOn: '2026-12-10',
    sha256: '10cf706ccc57ca4abdcce618610d2f8be9533b738428d3e65764fe8d30e70dad',
  },
  contests: [
    {
      id: 'al-2024-associate-justice-contests',
      office: ASSOCIATE_JUSTICE,
      year: 2024,
      expect: [
        { date: '2024-03-05', kind: 'primary', party: 'democratic' },
        { date: '2024-03-05', kind: 'primary', party: 'republican' },
        { date: '2024-04-16', kind: 'primary_runoff', party: 'democratic' },
        { date: '2024-04-16', kind: 'primary_runoff', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: DATES,
    },
    {
      id: 'al-2024-probate-jefferson-contests',
      office: PROBATE_JUDGE_JEFFERSON,
      year: 2024,
      expect: [
        { date: '2024-03-05', kind: 'primary', party: 'democratic' },
        { date: '2024-03-05', kind: 'primary', party: 'republican' },
        { date: '2024-04-16', kind: 'primary_runoff', party: 'democratic' },
        { date: '2024-04-16', kind: 'primary_runoff', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'al-2024-associate-justice-declaration',
      office: ASSOCIATE_JUSTICE,
      contest: { date: '2024-03-05', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2023-11-10',
          closesTime: '17:00',
          withdrawalDeadline: '2023-12-20',
        },
      ],
      quote: DECLARATION,
    },
    {
      id: 'al-2024-circuit-10-declaration',
      office: CIRCUIT_JUDGE_TENTH,
      contest: { date: '2024-03-05', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2023-11-10',
          closesTime: '17:00',
          withdrawalDeadline: '2023-12-20',
        },
      ],
      quote: DECLARATION,
    },
    {
      id: 'al-2024-probate-jefferson-declaration',
      office: PROBATE_JUDGE_JEFFERSON,
      contest: { date: '2024-03-05', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2023-11-10',
          closesTime: '17:00',
          withdrawalDeadline: '2023-12-20',
        },
      ],
      quote: DECLARATION,
    },
    {
      id: 'al-2024-associate-justice-petition',
      office: ASSOCIATE_JUSTICE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-03-05',
          petitionDue: '2024-03-05',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
    {
      id: 'al-2024-circuit-10-petition',
      office: CIRCUIT_JUDGE_TENTH,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-03-05',
          petitionDue: '2024-03-05',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
    {
      id: 'al-2024-probate-jefferson-petition',
      office: PROBATE_JUDGE_JEFFERSON,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-03-05',
          petitionDue: '2024-03-05',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
  ],
};
