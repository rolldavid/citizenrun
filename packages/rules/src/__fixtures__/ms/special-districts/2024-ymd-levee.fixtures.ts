// The 2024 Yazoo-Mississippi Delta Levee District elections: the March 12 party primaries, the April 2
// primary runoff and the November 5 general.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COAHOMA_YMD_LEVEE_COMMISSIONERS } from './offices.ts';

const PRIMARY =
  '12th PRIMARY ELECTION DAY. Polling places open from 7:00 a.m. until 7:00 p.m. (Miss. Code Ann. § 23-15-1031) PRIMARY ELECTION DAY: Yazoo-Mississippi Delta Levee District Commissioner (Gen. Laws of 1928, Ch. 12, Sec. 8)';
const RUNOFF =
  '2nd PRIMARY RUNOFF ELECTION DAY. Polling places are open from 7:00 a.m. until 7:00 p.m. (Miss. Code Ann. § 23-15-1031) PRIMARY RUNOFF ELECTION DAY: Yazoo-Mississippi Delta Levee District Commissioner (General Laws of 1928, Ch. 12, Sec. 8)';
const GENERAL =
  '5th GENERAL ELECTION and REGULAR SPECIAL ELECTION DAY: Polls open at 7:00 a.m. and close at 7:00 p.m. (Miss. Code Ann. § 23-15-833) GENERAL ELECTION DAY: Yazoo-Mississippi Delta Levee District Commissioners (General Laws of 1928, Ch. 12, Sec. 8)';

const EXPECT: readonly ContestRef[] = [
  { date: '2024-03-12', kind: 'primary', party: 'republican' },
  { date: '2024-03-12', kind: 'primary', party: 'democratic' },
  { date: '2024-04-02', kind: 'primary_runoff', party: 'republican' },
  { date: '2024-04-02', kind: 'primary_runoff', party: 'democratic' },
  { date: '2024-11-05', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State: 2024 Elections Calendar',
    url: 'https://www.sos.ms.gov/content/documents/Elections/2024%20Website%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'd31422796861cab46771d08b6019136498b569517153d9716f3ed2ca30c0b0f4',
  },
  contests: [
    {
      id: 'ms-2024-contests-coahomaYmdLeveeCommissioners',
      office: COAHOMA_YMD_LEVEE_COMMISSIONERS,
      year: 2024,
      expect: EXPECT,
      quote: `${PRIMARY} … ${RUNOFF} … ${GENERAL}`,
    },
  ],
  cases: [],
};
