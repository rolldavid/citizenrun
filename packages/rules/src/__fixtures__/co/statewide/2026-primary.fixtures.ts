// The 2026 primary from the Secretary of State's 2026 election calendar (a saved copy of
// the published file, D-989, D-990): the election days, the major party petition's first and last
// days (C.R.S. 1-4-801(5)(a)) and the write-in affidavit's last day (1-4-1102(1)).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SECRETARY_OF_STATE,
  SENATOR_GROUP_A,
  STATE_TREASURER,
} from './offices.ts';

const DAYS = 'Primary Election: June 30, 2026 General Election: November 3, 2026';
const PETITION_OPENS =
  'First day to circulate major party candidate petitions. (First business day in January)';
const PETITION_DUE =
  'Last day to file major party candidate petitions. (No later than the close of business on the third Tuesday in March or on the 75th day after the first business day in January, whichever is later.)';
const WRITE_IN =
  'Last day a write-in candidate may file an Affidavit of Intent for the June 30th Primary Election. (By the close of business on the 67th day before the Primary Election)';

const PRIMARY = { date: '2026-06-30', kind: 'primary' } as const;
const GENERAL: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
/** The parties of the 2026 official primary candidate list, and the general election. */
const PARTISAN: readonly ContestRef[] = [
  { ...PRIMARY, party: 'democratic' },
  { ...PRIMARY, party: 'libertarian' },
  { ...PRIMARY, party: 'republican' },
  { ...PRIMARY, party: 'unity' },
  GENERAL,
];

const FILERS = [
  ['governor', GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['treasurer', STATE_TREASURER],
  ['house', REPRESENTATIVE],
  ['senate', SENATOR_GROUP_A],
] as const;

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title: 'Secretary of State 2026 Election Calendar',
    url: 'https://www.coloradosos.gov/pubs/elections/calendars/2026ElectionCalendar.pdf',
    retrievedOn: '2026-12-06',
    sha256: '6cb2bd245f1376ebd919218c953d9f4f54a472f9e12ab6bd95924ba8a16042bc',
  },
  contests: [
    ...FILERS.map(([name, office]) => ({
      id: `co-2026-${name}-contests`,
      office,
      year: 2026,
      expect: PARTISAN,
      quote: DAYS,
    })),
    {
      id: 'co-2026-lieutenant-governor-contests',
      office: LIEUTENANT_GOVERNOR,
      year: 2026,
      expect: [GENERAL],
      quote: DAYS,
    },
  ],
  cases: FILERS.flatMap(([name, office]) => [
    {
      id: `co-2026-primary-${name}-petition-opens`,
      office,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: null, petitionOpens: '2026-01-02' }],
      quote: PETITION_OPENS,
    } as const,
    {
      id: `co-2026-primary-${name}-petition-due`,
      office,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [
        { track: 'party_primary', closesOn: '2026-03-18', closesTime: null, petitionDue: '2026-03-18' },
      ],
      quote: PETITION_DUE,
    } as const,
    {
      id: `co-2026-primary-${name}-write-in`,
      office,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2026-04-24' }],
      quote: WRITE_IN,
    } as const,
  ]),
};
