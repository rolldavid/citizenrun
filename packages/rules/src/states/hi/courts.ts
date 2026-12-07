// Hawaii's courts (D-950, D-951). The voters elect no judge in Hawaii: the governor appoints the
// justices of the supreme court and the judges of the intermediate appellate court and the circuit
// courts, and the chief justice the district judges and the per diem district judges, each from the
// judicial selection commission's nominees; a further term follows that commission's decision to
// retain the judge, not a vote. So the family's fragment holds no office, and this part declares no
// schedule, no track set and no run plan.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation } from '../../types.ts';

const STATE = 'HI';
const CONSTITUTION = 'https://lrb.hawaii.gov/constitution/';
const JUDICIARY = 'https://www.courts.state.hi.us/courts/judicial_selection_commission';

/** A text the part rests on; no contest or track carries it, because none exists. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The courts of the state. */
export const JUDICIAL_POWER: Basis = {
  citation: 'Haw. Const. art. VI, § 1',
  sourceUrl: CONSTITUTION,
  quote:
    'The judicial power of the State shall be vested in one supreme court, one intermediate appellate court, circuit courts, district courts and in such other courts as the legislature may from time to time establish.',
};

/** The justices and the appellate and circuit judges are appointed by the governor. */
export const APPELLATE_AND_CIRCUIT_JUDGES: Basis = {
  citation: 'Haw. Const. art. VI, § 3',
  sourceUrl: CONSTITUTION,
  quote:
    'The governor, with the consent of the senate, shall fill a vacancy in the office of the chief justice, supreme court, intermediate appellate court and circuit courts by appointing a person from a list of not less than four, and not more than six nominees for the vacancy presented to the governor by the judicial selection commission.',
};

/** The district judges are appointed by the chief justice. */
export const DISTRICT_JUDGES: Basis = {
  citation: 'Haw. Const. art. VI, § 3',
  sourceUrl: CONSTITUTION,
  quote:
    'The chief justice, with the consent of the senate, shall fill a vacancy in the district courts by appointing a person from a list of not less than four and not more than six nominees for the vacancy presented to the chief justice by the judicial selection commission.',
};

/** The per diem district judges are appointed by the chief justice. */
export const PER_DIEM_JUDGES: Basis = {
  citation: 'Haw. Const. art. VI, § 3',
  sourceUrl: CONSTITUTION,
  quote: 'The chief justice shall appoint per diem district court judges as provided by law.',
};

/** The district family judges are nominated by the chief justice (the Judiciary's own page). */
export const DISTRICT_FAMILY_JUDGES: Basis = {
  citation: 'Hawaii State Judiciary, Judicial Selection Commission',
  sourceUrl: JUDICIARY,
  quote:
    'The commission submits a list of at least six names to the chief justice who nominates judges for district and district family court to six-year terms.',
};

/** The ten-year term of the justices and the appellate and circuit judges. */
export const JUDGES_TERM: Basis = {
  citation: 'Haw. Const. art. VI, § 3',
  sourceUrl: CONSTITUTION,
  quote:
    'The term of office of justices and judges of the supreme court, intermediate appellate court and circuit courts shall be ten years.',
};

/** A further term follows the judicial selection commission's decision, not a retention vote. */
export const RETENTION: Basis = {
  citation: 'Haw. Const. art. VI, § 3',
  sourceUrl: CONSTITUTION,
  quote:
    'If the judicial selection commission determines that the justice or judge should be retained in office, the commission shall renew the term of office of the justice or judge for the period provided by this section or by law.',
};

/** Two commission members are elected by the bar, not by the voters. */
export const COMMISSION_BAR_MEMBERS: Basis = {
  citation: 'Haw. Const. art. VI, § 4',
  sourceUrl: CONSTITUTION,
  quote:
    'Members in good standing of the bar of the State shall elect two of their number to the commission in an election conducted by the supreme court or its delegate.',
};

/** Every text the part rests on, in the order above. */
export const HI_COURTS_BASES: readonly Basis[] = [
  JUDICIAL_POWER,
  APPELLATE_AND_CIRCUIT_JUDGES,
  DISTRICT_JUDGES,
  PER_DIEM_JUDGES,
  DISTRICT_FAMILY_JUDGES,
  JUDGES_TERM,
  RETENTION,
  COMMISSION_BAR_MEMBERS,
];

function unknown(what: string, id: string): never {
  throw new RangeError(`${STATE} courts: unknown ${what} ${id}`);
}

/**
 * Hawaii's courts family: no schedule, no track set and no run plan, because no court office of the
 * state is elected and no judge stands for retention at an election. A composed module never routes
 * an office here; a direct call names an id the part does not declare and throws.
 */
export const hiCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => unknown('schedule', office.schedule),
  filingTracks: ({ office }) => unknown('track set', office.trackSet),
  certificationDate: ({ office }) => unknown('schedule', office.schedule),
  runPlan: () => null,
};
