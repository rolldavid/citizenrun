// The August to November 2024 Election Dates (Montcalm County's copy): the August 6 primary, the
// petitions of 23 April, the qualifying petitions of 18 July (the 110th day before the November 5
// general), the village petitions of 23 July and the write-in declarations of 26 July and
// 25 October. Township officers, Grand Rapids's mayor and every village office are elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import {
  GR_MAYOR,
  SOURCE_2024,
  TOWNSHIP_OFFICES,
  VILLAGE_OFFICES,
  cases,
  contestsOf,
} from './offices.ts';
import type { Named } from './offices.ts';

const QUOTE_DATES = 'August 6, 2024 Primary November 5, 2024 General';
const QUOTE_PETITIONS =
  'Tuesday, April 23, 2024 4:00 p.m. Nominating petitions and Affidavits of Identity for partisan and nonpartisan candidates due. Withdrawal deadline elapses at 4:00 p.m. on April 26.';
const QUOTE_QUALIFYING =
  'Thursday, July 18, 2024 4:00 p.m. Deadline for candidates without political party affiliation seeking partisan offices to file qualifying petitions and Affidavit of Identity for the November general election. Withdrawal deadline elapses at 4:00 p.m. on July 22.';
const QUOTE_VILLAGE =
  'Tuesday, July 23, 2024 4:00 p.m. Deadline for candidates for village offices to file an Affidavit of Identity and a nonpartisan nominating petition. Withdrawal deadline elapses at 4:00 p.m. on July 26.';
const QUOTE_PRIMARY_WRITE_IN =
  "Friday, July 26, 2024 4:00 p.m. Write-in candidates' declaration of intent form due to respective filing official.";
const QUOTE_GENERAL_WRITE_IN =
  "Friday, October 25, 2024 4:00 p.m. Write-in candidates' declaration of intent form due to respective filing official.";
const PARTY_PRIMARY = { date: '2024-08-06', kind: 'primary', party: 'democratic' } as const;
const PRIMARY = { date: '2024-08-06', kind: 'primary', party: null } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const GR: Named = [['grand-rapids-mayor', GR_MAYOR]];
const PETITION = {
  closesOn: '2024-04-23',
  closesTime: '16:00',
  withdrawalDeadline: '2024-04-26',
} as const;
const PRIMARY_WRITE_IN = { track: 'write_in', closesOn: '2024-07-26', closesTime: '16:00' } as const;
const GENERAL_WRITE_IN = { track: 'write_in', closesOn: '2024-10-25', closesTime: '16:00' } as const;

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_2024,
  contests: [
    ...contestsOf(
      2024,
      TOWNSHIP_OFFICES,
      [
        { date: '2024-08-06', kind: 'primary', party: 'democratic' },
        { date: '2024-08-06', kind: 'primary', party: 'republican' },
        GENERAL,
      ],
      QUOTE_DATES,
    ),
    ...contestsOf(2024, GR, [PRIMARY, GENERAL], QUOTE_DATES),
    ...contestsOf(2024, VILLAGE_OFFICES, [GENERAL], QUOTE_DATES),
  ],
  cases: [
    ...cases(
      2024,
      PARTY_PRIMARY,
      TOWNSHIP_OFFICES,
      'party-primary',
      { track: 'party_primary', ...PETITION },
      QUOTE_PETITIONS,
    ),
    ...cases(
      2024,
      PARTY_PRIMARY,
      TOWNSHIP_OFFICES,
      'primary-write-in',
      PRIMARY_WRITE_IN,
      QUOTE_PRIMARY_WRITE_IN,
    ),
    ...cases(
      2024,
      GENERAL,
      TOWNSHIP_OFFICES,
      'independent',
      {
        track: 'independent',
        closesOn: '2024-07-18',
        closesTime: '16:00',
        withdrawalDeadline: '2024-07-22',
      },
      QUOTE_QUALIFYING,
    ),
    ...cases(
      2024,
      GENERAL,
      TOWNSHIP_OFFICES,
      'general-write-in',
      GENERAL_WRITE_IN,
      QUOTE_GENERAL_WRITE_IN,
    ),
    ...cases(2024, PRIMARY, GR, 'nonpartisan', { track: 'nonpartisan', ...PETITION }, QUOTE_PETITIONS),
    ...cases(2024, PRIMARY, GR, 'primary-write-in', PRIMARY_WRITE_IN, QUOTE_PRIMARY_WRITE_IN),
    ...cases(2024, GENERAL, GR, 'general-write-in', GENERAL_WRITE_IN, QUOTE_GENERAL_WRITE_IN),
    ...cases(
      2024,
      GENERAL,
      VILLAGE_OFFICES,
      'nonpartisan',
      {
        track: 'nonpartisan',
        closesOn: '2024-07-23',
        closesTime: '16:00',
        withdrawalDeadline: '2024-07-26',
      },
      QUOTE_VILLAGE,
    ),
    ...cases(
      2024,
      GENERAL,
      VILLAGE_OFFICES,
      'general-write-in',
      GENERAL_WRITE_IN,
      QUOTE_GENERAL_WRITE_IN,
    ),
  ],
};
