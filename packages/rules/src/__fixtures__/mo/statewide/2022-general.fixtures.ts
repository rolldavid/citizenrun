import type { RulesFixture } from '../../../types.ts';
import { OFFICES_MIDTERM, officeLabel } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const INDEPENDENT =
  'The final date for new party and independent candidates to submit their petitions to the Secretary of State is 5:00 p.m., August 1, 2022.';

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
    id: `mo-2022-general-${officeLabel(office)}-independent`,
    office,
    contest: GENERAL,
    expect: [
      { track: 'independent', closesOn: '2022-08-01', petitionDue: '2022-08-01', closesTime: '17:00' },
    ],
    quote: INDEPENDENT,
  })),
};
