// New Hampshire's courts (D-950, D-951). The voters elect no judge in New Hampshire: the justices of
// the Supreme Court and of the Superior Court are appointed and commissioned as the constitution
// prescribes, the Circuit Court (its probate, district and family divisions) consists of the justices
// and masters the governor and council appoint, and a judge's office becomes vacant at 70 and is
// filled according to law, so no judge stands for retention at an election. Justices of the peace
// are appointed by the governor with the executive council, and the Superior Court's clerks by its
// justices. The registers of probate are elected county offices of the counties family. So the
// family's fragment holds no office, and this part declares no schedule, no track set and no run
// plan.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation } from '../../types.ts';

const STATE = 'NH';
const RSA = 'https://gc.nh.gov/rsa/html';

/** A text the part rests on; no contest or track carries it, because none exists. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The Supreme Court's justices are appointed and commissioned as the constitution prescribes. */
export const SUPREME_COURT: Basis = {
  citation: 'RSA 490:1',
  sourceUrl: `${RSA}/LI/490/490-mrg.htm`,
  quote:
    'The supreme court shall consist of 5 justices appointed and commissioned as prescribed by the constitution.',
};

/** The Superior Court's chief justice and associate justices are appointed. */
export const SUPERIOR_COURT: Basis = {
  citation: 'RSA 491:1',
  sourceUrl: `${RSA}/LI/491/491-mrg.htm`,
  quote:
    'The superior court shall consist of a chief justice, appointed by the governor and council to a 5-year term, and 22 associate justices. Said justices shall be appointed and commissioned as prescribed by the constitution and shall exercise the powers of the court unless otherwise provided.',
};

/** The Circuit Court's three divisions, which took over the probate and district courts. */
export const CIRCUIT_COURT_DIVISIONS: Basis = {
  citation: 'RSA 490-F:3',
  sourceUrl: `${RSA}/LI/490-F/490-F-mrg.htm`,
  quote:
    'The circuit court shall consist of 3 divisions: a probate division, a district division, and a family division.',
};

/** The Circuit Court's judges and masters are those the governor and council appointed. */
export const CIRCUIT_COURT_JUDGES: Basis = {
  citation: 'RSA 490-F:5, I',
  sourceUrl: `${RSA}/LI/490-F/490-F-mrg.htm`,
  quote:
    'On the effective date of this chapter, the circuit court shall consist of those justices and masters previously appointed and commissioned by the governor and council as prescribed by the constitution and the laws of the state of New Hampshire.',
};

/** A Circuit Court vacancy is filled by appointment to the court. */
export const CIRCUIT_COURT_VACANCIES: Basis = {
  citation: 'RSA 490-F:5, II',
  sourceUrl: `${RSA}/LI/490-F/490-F-mrg.htm`,
  quote:
    'Judicial and master appointments to fill vacancies which exist on the effective date of this chapter in the former probate and district courts and in the former judicial branch family division shall be to the New Hampshire circuit court.',
};

/** A judge's office becomes vacant at 70 and is filled according to law, never by a vote. */
export const AGE_LIMITATION: Basis = {
  citation: 'RSA 493:2',
  sourceUrl: `${RSA}/LI/493/493-mrg.htm`,
  quote:
    'Whenever any judge shall attain the age of 70 years, the office held by him shall become vacant, and such vacancy shall be filled according to law.',
};

/** Justices of the peace are appointed by the governor with the council, for 5 years. */
export const JUSTICES_OF_THE_PEACE: Basis = {
  citation: 'RSA 455-A:1',
  sourceUrl: `${RSA}/XLII/455-A/455-A-mrg.htm`,
  quote:
    'Justices of the peace shall be appointed by the governor, with the advice and consent of the executive council, and shall be commissioned for 5 years, as provided in the New Hampshire constitution.',
};

/** The Superior Court's clerks are appointed by its justices. */
export const CLERKS_OF_COURT: Basis = {
  citation: 'RSA 499:1',
  sourceUrl: `${RSA}/LI/499/499-mrg.htm`,
  quote: 'The justices of the superior court shall appoint a clerk for each county;',
};

/** Every text the part rests on, for its test. */
export const NH_COURTS_BASES: readonly Basis[] = [
  SUPREME_COURT,
  SUPERIOR_COURT,
  CIRCUIT_COURT_DIVISIONS,
  CIRCUIT_COURT_JUDGES,
  CIRCUIT_COURT_VACANCIES,
  AGE_LIMITATION,
  JUSTICES_OF_THE_PEACE,
  CLERKS_OF_COURT,
];

function unknown(what: string, id: string): never {
  throw new RangeError(`${STATE} courts: unknown ${what} ${id}`);
}

/**
 * New Hampshire's courts family: no schedule, no track set and no run plan, because no court office
 * of the State is elected and no judge stands for retention at an election. A composed module never
 * routes an office here; a direct call names an id the part does not declare and throws.
 */
export const nhCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => unknown('schedule', office.schedule),
  filingTracks: ({ office }) => unknown('track set', office.trackSet),
  certificationDate: ({ office }) => unknown('schedule', office.schedule),
  runPlan: () => null,
};
