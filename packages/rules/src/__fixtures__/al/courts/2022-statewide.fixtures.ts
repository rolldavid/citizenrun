// The 2022 statewide calendar: the primary, its runoff four weeks later and the general.
import type { RulesFixture } from '../../../types.ts';
import { ASSOCIATE_JUSTICE, CIRCUIT_JUDGE_TENTH, PROBATE_JUDGE_JEFFERSON } from './offices.ts';

const DATES = 'Alabama Statewide Primary Election - May 24, 2022 Primary Runoff Election - June 21, 2022 General Election - November 8, 2022';
const DECLARATION = `${DATES} Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)] Friday, January 28, 2022 The deadline for persons who do not wish to accept nomination in a primary is 76 days before the date of the election. [§ 17-6-21(c)] Wednesday, March 9, 2022`;
const PETITION = `${DATES} The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. (§ 17-9-3) Tuesday, May 24, 2022`;

export const fixture: RulesFixture = {
  state: 'AL',
  source: {
    title: 'Secretary of State, Administrative Calendar, 2022 Statewide Election (revised 6/3/2022)',
    url: 'https://www.sos.alabama.gov/sites/default/files/Admin%20Calendar%20-2022%20-%2020220603.pdf',
    retrievedOn: '2026-12-10',
    sha256: '012331a62624d8525ee5f3ce3e6287063faaa48edff6e120de71abafae46ff36',
  },
  contests: [
    {
      id: 'al-2022-associate-justice-contests',
      office: ASSOCIATE_JUSTICE,
      year: 2022,
      expect: [
        { date: '2022-05-24', kind: 'primary', party: 'democratic' },
        { date: '2022-05-24', kind: 'primary', party: 'republican' },
        { date: '2022-06-21', kind: 'primary_runoff', party: 'democratic' },
        { date: '2022-06-21', kind: 'primary_runoff', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: DATES,
    },
    {
      id: 'al-2022-probate-jefferson-contests',
      office: PROBATE_JUDGE_JEFFERSON,
      year: 2022,
      expect: [
        { date: '2022-05-24', kind: 'primary', party: 'democratic' },
        { date: '2022-05-24', kind: 'primary', party: 'republican' },
        { date: '2022-06-21', kind: 'primary_runoff', party: 'democratic' },
        { date: '2022-06-21', kind: 'primary_runoff', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'al-2022-associate-justice-declaration',
      office: ASSOCIATE_JUSTICE,
      contest: { date: '2022-05-24', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-01-28',
          closesTime: '17:00',
          withdrawalDeadline: '2022-03-09',
        },
      ],
      quote: DECLARATION,
    },
    {
      id: 'al-2022-circuit-10-declaration',
      office: CIRCUIT_JUDGE_TENTH,
      contest: { date: '2022-05-24', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-01-28',
          closesTime: '17:00',
          withdrawalDeadline: '2022-03-09',
        },
      ],
      quote: DECLARATION,
    },
    {
      id: 'al-2022-probate-jefferson-declaration',
      office: PROBATE_JUDGE_JEFFERSON,
      contest: { date: '2022-05-24', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2022-01-28',
          closesTime: '17:00',
          withdrawalDeadline: '2022-03-09',
        },
      ],
      quote: DECLARATION,
    },
    {
      id: 'al-2022-associate-justice-petition',
      office: ASSOCIATE_JUSTICE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-05-24',
          petitionDue: '2022-05-24',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
    {
      id: 'al-2022-circuit-10-petition',
      office: CIRCUIT_JUDGE_TENTH,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-05-24',
          petitionDue: '2022-05-24',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
    {
      id: 'al-2022-probate-jefferson-petition',
      office: PROBATE_JUDGE_JEFFERSON,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-05-24',
          petitionDue: '2022-05-24',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
  ],
};
