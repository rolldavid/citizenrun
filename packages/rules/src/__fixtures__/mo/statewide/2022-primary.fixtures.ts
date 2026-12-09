import type { RulesFixture } from '../../../types.ts';
import { OFFICES_MIDTERM, officeLabel } from './offices.ts';

const PRIMARY = { date: '2022-08-02', kind: 'primary', party: 'republican' } as const;
// The calendar's row for the primary: election day, style, last day to register, first and last
// day for candidate filing, final certification date.
const ROW = 'August 2, 2022 Primary Election July 6, 2022 February 22, 2022 March 29, 2022 May 24, 2022';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: '2022 Missouri Election Calendar (Missouri Secretary of State)',
    url: 'https://www.sos.mo.gov/elections/calendar/2022cal',
    retrievedOn: '2026-12-07',
    sha256: '216c90ca21db63e2dd9441e7a14ef4482ce31399aced6cd2832b69154597af7a',
  },
  contests: [],
  cases: OFFICES_MIDTERM.map((office) => ({
    id: `mo-2022-primary-${officeLabel(office)}`,
    office,
    contest: PRIMARY,
    expect: [{ track: 'party_primary', opensOn: '2022-02-22', closesOn: '2022-03-29' }],
    quote: ROW,
  })),
};
