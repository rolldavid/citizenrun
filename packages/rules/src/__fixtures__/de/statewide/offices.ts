// The statewide, legislative and federal offices the statewide family's fixtures run the rules on,
// with every OfficeRef key the part reads. The Department of Elections' calendars give one filing
// deadline for every office; the place of filing differs for a district of the General Assembly.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function office(
  officeTypeId: string,
  templateKey: string,
  schedule: string,
  termYears: number | null,
  staggerGroup: string | null = null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    schedule,
    trackSet: 'de_partisan',
    termYears,
    staggerGroup,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Every four years from 2024 (Del. Const. art. III, §§ 2 and 19; 18 Del. C. § 301). */
export const GOVERNOR = office('governor', 'governor', 'de_statewide', 4);
export const LIEUTENANT_GOVERNOR = office(
  'statewide-executive-other',
  'lieutenant-governor',
  'de_statewide',
  4,
);
export const INSURANCE_COMMISSIONER = office(
  'insurance-commissioner',
  'insurance-commissioner',
  'de_statewide',
  4,
);
/** Every four years from 2022 (Del. Const. art. III, § 21). */
export const ATTORNEY_GENERAL = office(
  'attorney-general',
  'attorney-general',
  'de_state_officers',
  4,
);
export const TREASURER = office('state-treasurer', 'state-treasurer', 'de_state_officers', 4);
export const AUDITOR = office(
  'statewide-executive-other',
  'auditor-of-accounts',
  'de_state_officers',
  4,
);
export const US_SENATE = office('us-senate', 'us-senate', 'de_primary_general', 6);
export const US_HOUSE = office('us-house', 'us-house', 'de_primary_general', 2);
/** 29 Del. C. § 806: group A in 2022, 2026 and 2030; group B in 2022, 2024 and 2028. */
export const SENATE_A = office('state-senate', 'state-senate', 'de_senate', null, 'A');
export const SENATE_B = office('state-senate', 'state-senate', 'de_senate', null, 'B');
export const STATE_HOUSE = office('state-house', 'state-house', 'de_house', 2);

/** A fixture case id part for an office: its template key, and its Senate group. */
export const caseKey = (o: FixtureOffice): string =>
  o.staggerGroup === null || o.staggerGroup === undefined
    ? o.templateKey
    : `${o.templateKey}-${o.staggerGroup.toLowerCase()}`;
