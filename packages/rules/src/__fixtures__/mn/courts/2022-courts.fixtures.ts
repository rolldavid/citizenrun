// The 2022 elections of the judges: Lake County's notice of the offices to be voted for at the November 8, 2022 general election, with the filing period and the election dates (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { ASSOCIATE_JUSTICE, COURT_OF_APPEALS_JUDGE, SIXTH_DISTRICT_JUDGE } from './offices.ts';

const SUPREME = 'Supreme Court Associate Justice (two seat)';
const APPEALS = 'Court of Appeals';
const SIXTH = 'Sixth Judicial District:  (7 seats)';
const FILING =
  'The filing period begins May 17, 2022, at 8:00 a.m. and ends May 31, 2022, at 5:00 p.m.';
const ELECTIONS =
  'The State Primary election will be held on Tuesday, August 9, 2022. The State General election will be held on Tuesday, November 8, 2022.';
const PRIMARY = { date: '2022-08-09', kind: 'primary', party: null } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const EXPECT = [
  { track: 'nonpartisan', opensOn: '2022-05-17', closesOn: '2022-05-31', closesTime: '17:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title:
      'Lake County: Notice of offices to be voted for at the general election on November 8, 2022',
    url: 'https://silvercreekmnlakeco.gov/_files/ugd/3b7e99_84aee90abc134ef4aaa7a12f74375af7.pdf',
    retrievedOn: '2026-12-04',
    sha256: '93c405e8933fcd01eb4cd37de922a5a379db6ef879ad5a24fd9c518d4f0b5483',
  },
  contests: [
    {
      id: 'mn-2022-courts-supreme-contests',
      office: ASSOCIATE_JUSTICE,
      year: 2022,
      expect: [PRIMARY, GENERAL],
      quote: `JUDICIAL OFFICES … ${SUPREME} … ${ELECTIONS}`,
    },
    {
      id: 'mn-2022-courts-district-contests',
      office: SIXTH_DISTRICT_JUDGE,
      year: 2022,
      expect: [PRIMARY, GENERAL],
      quote: `District Courts ${SIXTH} … ${ELECTIONS}`,
    },
  ],
  cases: [
    {
      id: 'mn-2022-primary-supreme',
      office: ASSOCIATE_JUSTICE,
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${SUPREME} … ${FILING}`,
    },
    {
      id: 'mn-2022-primary-appeals',
      office: COURT_OF_APPEALS_JUDGE,
      contest: PRIMARY,
      expect: EXPECT,
      quote: `${APPEALS} … ${FILING}`,
    },
    {
      id: 'mn-2022-primary-sixth-district',
      office: SIXTH_DISTRICT_JUDGE,
      contest: PRIMARY,
      expect: EXPECT,
      quote: `District Courts ${SIXTH} … ${FILING}`,
    },
  ],
};
