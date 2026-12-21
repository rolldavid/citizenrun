// The 2024 primary petition deadline and the independent candidates' deadline, as the Secretary
// of State's announcement of the 2024 primary candidates (3 June 2024) states them
// (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, SECRETARY_OF_STATE, STATE_HOUSE, STATE_SENATE } from './offices.ts';

const PETITIONS =
  '“The May 30 th candidate filing deadline is another milestone in Vermont’s very busy 2024 electoral calendar,” said Secretary Copeland Hanzas.';
const PRIMARY = 'The Primary Election will be held on Tuesday, August 13, 2024 .';
const INDEPENDENTS =
  'Independent candidates have until August 8 th to file for the November general election ballot.';

type Case = RulesFixture['cases'][number];

const primaryCases: readonly Case[] = [GOVERNOR, STATE_SENATE, STATE_HOUSE].map((office) => ({
  id: `vt-statewide-2024-primary-${office.templateKey}`,
  office,
  contest: { date: '2024-08-13', kind: 'primary', party: 'republican' },
  expect: [{ track: 'party_primary', closesOn: '2024-05-30', petitionDue: '2024-05-30' }],
  quote: `${PETITIONS} … ${PRIMARY}`,
}));

const generalCases: readonly Case[] = [SECRETARY_OF_STATE, STATE_SENATE, STATE_HOUSE].map(
  (office) => ({
    id: `vt-statewide-2024-general-${office.templateKey}`,
    office,
    contest: { date: '2024-11-05', kind: 'general', party: null },
    expect: [{ track: 'independent', closesOn: '2024-08-08', petitionDue: '2024-08-08' }],
    quote: `${PRIMARY} … ${INDEPENDENTS}`,
  }),
);

export const fixture: RulesFixture = {
  state: 'VT',
  source: {
    title:
      'Vermont Secretary of State Sarah Copeland Hanzas Announces Candidates for 2024 Primary Election (June 3, 2024)',
    url: 'https://sos.vermont.gov/secretarys-desk/commentary-press/vermont-secretary-of-state-sarah-copeland-hanzas-announces-candidates-for-2024-primary-election',
    retrievedOn: '2026-12-15',
    sha256: 'fb16c54d14f5d6eb0e9b920fabfc17597d64e44b86f6d52cdcb0d75818153e2b',
  },
  contests: [],
  cases: [...primaryCases, ...generalCases],
};
