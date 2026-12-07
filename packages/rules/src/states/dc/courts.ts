// The District of Columbia's courts (D-950, D-951). The voters elect no judge of the District: the
// President appoints the judges of the Court of Appeals and the Superior Court with the Senate's
// advice and consent, a judge's further term follows the Tenure Commission's evaluation rather than
// a vote, and the chief judge of the Superior Court appoints its magistrate judges. So the family's
// fragment holds no office, and this part declares no schedule, no track set and no run plan.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation } from '../../types.ts';

const STATE = 'DC';
const CODE = 'https://code.dccouncil.gov/us/dc/council/code/sections/';

/** A statute text the part rests on; no contest or track carries it, because none exists. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The two courts of the District. */
export const JUDICIAL_POWER: Basis = {
  citation: 'D.C. Code § 1-204.31(a)',
  sourceUrl: `${CODE}1-204.31`,
  quote:
    'The judicial power of the District is vested in the District of Columbia Court of Appeals and the Superior Court of the District of Columbia.',
};

/** Every judge of both courts is appointed by the President with the Senate's consent. */
export const JUDGES_APPOINTED: Basis = {
  citation: 'D.C. Code § 1-204.33(a)',
  sourceUrl: `${CODE}1-204.33`,
  quote:
    'the President shall nominate, from the list of persons recommended by the District of Columbia Judicial Nomination Commission established under § 1-204.34, and, by and with the advice and consent of the Senate, appoint all judges of the District of Columbia courts.',
};

/** A judge's fifteen-year term. */
export const JUDGES_TERM: Basis = {
  citation: 'D.C. Code § 1-204.31(c)',
  sourceUrl: `${CODE}1-204.31`,
  quote: 'shall be appointed for a term of fifteen years',
};

/** A further term follows the Tenure Commission's evaluation, not a retention vote. */
export const REAPPOINTMENT: Basis = {
  citation: 'D.C. Code § 1-204.33(c)',
  sourceUrl: `${CODE}1-204.33`,
  quote:
    'If the Tenure Commission determines the declaring candidate to be well qualified for reappointment to another term, then the term of such declaring candidate shall be automatically extended for another full term, subject to mandatory retirement, suspension, or removal.',
};

/** The Superior Court's magistrate judges are appointed by its chief judge. */
export const MAGISTRATE_JUDGES: Basis = {
  citation: 'D.C. Code § 11-1732(a)',
  sourceUrl: `${CODE}11-1732`,
  quote:
    'the chief judge of the Superior Court may appoint magistrate judges, who shall serve in the Superior Court',
};

/** Every statute text the part rests on, in the order above. */
export const DC_COURTS_BASES: readonly Basis[] = [
  JUDICIAL_POWER,
  JUDGES_APPOINTED,
  JUDGES_TERM,
  REAPPOINTMENT,
  MAGISTRATE_JUDGES,
];

function unknown(what: string, id: string): never {
  throw new RangeError(`${STATE} courts: unknown ${what} ${id}`);
}

/**
 * The District's courts family: no schedule, no track set and no run plan, because no court office
 * of the District is elected. A composed module never routes an office here; a direct call names an
 * id the part does not declare and throws.
 */
export const dcCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => unknown('schedule', office.schedule),
  filingTracks: ({ office }) => unknown('track set', office.trackSet),
  certificationDate: ({ office }) => unknown('schedule', office.schedule),
  runPlan: () => null,
};
