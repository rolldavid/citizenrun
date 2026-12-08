// The Illinois court offices the courts family's fixtures run the rules on.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/**
 * A circuit judge seeking retention: the question at the general election, and the declaration of
 * candidacy to succeed himself filed with the Secretary of State.
 */
export const RETENTION_CIRCUIT_JUDGE: FixtureOffice = {
  templateKey: 'circuit-23-judge-retention',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  schedule: 'il_judicial_retention',
  trackSet: 'il_court_retention',
  termYears: 6,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};

/** A Supreme Court justice seeking retention, on the same schedule and track set. */
export const RETENTION_SUPREME_JUSTICE: FixtureOffice = {
  ...RETENTION_CIRCUIT_JUDGE,
  templateKey: 'supreme-court-district-1-retention',
  officeTypeId: 'state-appellate-judge',
  termYears: 10,
};

/** Both retention offices, for one case each. */
export const RETENTION_OFFICES: readonly FixtureOffice[] = [
  RETENTION_CIRCUIT_JUDGE,
  RETENTION_SUPREME_JUSTICE,
];

/** One incumbent-track case per retention office for the general election of `date`. */
export function declarationCases(
  prefix: string,
  date: string,
  closesOn: string,
  quote: string,
): RulesFixture['cases'] {
  return RETENTION_OFFICES.map((office) => ({
    id: `${prefix}-${office.templateKey}`,
    office,
    contest: { date, kind: 'retention', party: null },
    expect: [{ track: 'incumbent', opensOn: null, closesOn }],
    quote,
  }));
}
