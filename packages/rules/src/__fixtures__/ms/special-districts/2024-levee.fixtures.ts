// The June 4, 2024 Mississippi Levee District general election and its June 25 runoff, and the
// petition deadline the calendar moves to Monday, May 6.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { ISSAQUENA_LEVEE_COMMISSIONER, WASHINGTON_LEVEE_COMMISSIONERS } from './offices.ts';

const GENERAL =
  '4th GENERAL ELECTION DAY: Mississippi Levee Commissioner Districts (Washington, Bolivar, and Issaquena Counties) Ch. 85 of the Laws of 1930, Section 5.';
const RUNOFF =
  '25th GENERAL RUNOFF ELECTION DAY: Mississippi Levee Commissioner District (Washington, Bolivar, and Issaquena Counties) Ch. 85 of the Laws of 1930, as amended by Ch. 438, Laws of 2010.';

const DEADLINE =
  '6th Qualifying Deadline, 5:00 p.m.: General Election qualifying deadline for all candidates for Mississippi Levee District (Washington, Bolivar and Issaquena Counties).';

const EXPECT: readonly ContestRef[] = [
  { date: '2024-06-04', kind: 'general', party: null },
  { date: '2024-06-25', kind: 'general_runoff', party: null },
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
      id: 'ms-2024-contests-washingtonLeveeCommissioners',
      office: WASHINGTON_LEVEE_COMMISSIONERS,
      year: 2024,
      expect: EXPECT,
      quote: `${GENERAL} … ${RUNOFF}`,
    },
    {
      id: 'ms-2024-contests-issaquenaLeveeCommissioner',
      office: ISSAQUENA_LEVEE_COMMISSIONER,
      year: 2024,
      expect: EXPECT,
      quote: `${GENERAL} … ${RUNOFF}`,
    },
  ],
  cases: [
    {
      id: 'ms-2024-general-washingtonLeveeCommissioners-independent',
      office: WASHINGTON_LEVEE_COMMISSIONERS,
      contest: { date: '2024-06-04', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2024-05-06' }],
      quote: `MAY … ${DEADLINE}`,
    },
  ],
};
