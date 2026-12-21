// Statute cases (D-967, D-969) for the county judges' 2030 cycle, worked by hand from 17 V.S.A.
// §§ 2351, 2356(a) and 2402(d)(1)(C): the four-year offices have only the 2022 and 2026 calendars in
// reach. The fourth Monday in April 2030 is 22 April; the first Monday in May is 6 May, the first
// Thursday after it 9 May and the fourth 30 May; the second Tuesday in August is 13 August and the
// Thursday before it 8 August. None is a Saturday, a Sunday or a legal holiday.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { NOMINATIONS_CHAPTER } from './calendars.ts';
import { ASSISTANT_JUDGE } from './offices.ts';

const cases: readonly StatuteCase[] = [
  {
    id: 'vt-2030-primary-assistant-judges-statute',
    office: ASSISTANT_JUDGE,
    contest: { date: '2030-08-13', kind: 'primary', party: 'republican' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2030-04-22',
        closesOn: '2030-05-30',
        closesTime: '17:00',
        petitionDue: '2030-05-30',
      },
    ],
    quote:
      'Primary petitions for major party candidates shall be filed not earlier than the fourth Monday in April and not later than 5:00 p.m. on the fourth Thursday after the first Monday in May preceding the primary election prescribed by section 2351 of this chapter',
    statute_case: true,
  },
  {
    id: 'vt-2030-general-assistant-judges-statute',
    office: ASSISTANT_JUDGE,
    contest: { date: '2030-11-05', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2030-04-22',
        closesOn: '2030-08-08',
        closesTime: '17:00',
        petitionDue: '2030-08-08',
      },
    ],
    quote:
      'in the case of any other independent candidate, not earlier than the fourth Monday in April and not later than 5:00 p.m. on the Thursday preceding the primary election prescribed by section 2351 of this chapter',
    statute_case: true,
  },
];

export const fixture: RulesFixture = {
  state: 'VT',
  source: NOMINATIONS_CHAPTER,
  contests: [],
  cases,
};
