// New Jersey's courts (D-950, D-951). The voters elect no judge in New Jersey: the governor nominates
// and appoints, with the Senate's consent, the justices of the Supreme Court, the judges of the
// Superior Court and the judges of the inferior courts whose jurisdiction reaches more than one
// municipality; a justice or judge is reappointed after an initial term of seven years, never
// retained by a vote, and retires at seventy; the Tax Court's judges hold office on the same terms;
// and every municipal court judge is appointed by the mayor, the governing body or the governor. So
// the family's fragment holds no office, and this part declares no schedule, no track set and no run
// plan.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation } from '../../types.ts';

const STATE = 'NJ';
const CONSTITUTION = 'https://www.njleg.state.nj.us/constitution';
const STATUTES = 'https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/2530';
const FRAMESET = '?f=templates$fn=document-frameset.htm';

/** A text the part rests on; no contest or track carries it, because none exists. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The courts of the State. */
export const JUDICIAL_POWER: Basis = {
  citation: 'N.J. Const. art. VI, § I, ¶ 1',
  sourceUrl: CONSTITUTION,
  quote:
    'The judicial power shall be vested in a Supreme Court, a Superior Court, and other courts of limited jurisdiction. The other courts and their jurisdiction may from time to time be established, altered or abolished by law.',
};

/** The Supreme Court. */
export const SUPREME_COURT: Basis = {
  citation: 'N.J. Const. art. VI, § II, ¶ 1',
  sourceUrl: CONSTITUTION,
  quote: 'The Supreme Court shall consist of a Chief Justice and six Associate Justices.',
};

/** The Superior Court and its Appellate Division. */
export const SUPERIOR_COURT: Basis = {
  citation: 'N.J. Const. art. VI, § III, ¶ 3',
  sourceUrl: CONSTITUTION,
  quote:
    'The Superior Court shall be divided into an Appellate Division, a Law Division, and a Chancery Division, which shall include a family part.',
};

/** The governor appoints the justices, the Superior Court's judges and multi-municipal judges. */
export const JUDGES_APPOINTED: Basis = {
  citation: 'N.J. Const. art. VI, § VI, ¶ 1',
  sourceUrl: CONSTITUTION,
  quote:
    'The Governor shall nominate and appoint, with the advice and consent of the Senate, the Chief Justice and associate justices of the Supreme Court, the Judges of the Superior Court, and the judges of the inferior courts with jurisdiction extending to more than one municipality;',
};

/** A further term follows reappointment, not a retention vote. */
export const JUDGES_TENURE: Basis = {
  citation: 'N.J. Const. art. VI, § VI, ¶ 3',
  sourceUrl: CONSTITUTION,
  quote:
    'The Justices of the Supreme Court and the Judges of the Superior Court shall hold their offices for initial terms of 7 years and upon reappointment shall hold their offices during good behavior;',
};

/** Justices and judges retire at seventy. */
export const JUDGES_RETIREMENT: Basis = {
  citation: 'N.J. Const. art. VI, § VI, ¶ 3',
  sourceUrl: CONSTITUTION,
  quote: 'Such justices and judges shall be retired upon attaining the age of 70 years.',
};

/** A justice or judge who runs for an elective office forfeits the judicial office. */
export const JUDGES_CANDIDACY: Basis = {
  citation: 'N.J. Const. art. VI, § VI, ¶ 7',
  sourceUrl: CONSTITUTION,
  quote:
    'Any such justice or judge who shall become a candidate for an elective public office shall thereby forfeit his judicial office.',
};

/** The Tax Court's judges: initial terms of seven years, then tenure upon reappointment. */
export const TAX_COURT_TENURE: Basis = {
  citation: 'N.J.S.A. 2B:13-7',
  sourceUrl: `${STATUTES}/2661${FRAMESET}`,
  quote:
    'The judges of the Tax Court shall hold their offices for initial terms of seven years and until their successors are appointed and qualified, and upon reappointment shall hold their offices during good behavior.',
};

/** Every municipality has a municipal court. */
export const MUNICIPAL_COURTS: Basis = {
  citation: 'N.J.S.A. 2B:12-1',
  sourceUrl: `${STATUTES}/2614${FRAMESET}`,
  quote: 'Every municipality shall establish a municipal court.',
};

/** Municipal court judges serve three-year terms from appointment. */
export const MUNICIPAL_JUDGE_TERM: Basis = {
  citation: 'N.J.S.A. 2B:12-4',
  sourceUrl: `${STATUTES}/2617${FRAMESET}`,
  quote:
    'Each judge of a municipal court shall serve for a term of three years from the date of appointment and until a successor is appointed and qualified.',
};

/** Municipal and joint municipal court judges are appointed. */
export const MUNICIPAL_JUDGES_APPOINTED: Basis = {
  citation: 'N.J.S.A. 2B:12-4',
  sourceUrl: `${STATUTES}/2617${FRAMESET}`,
  quote:
    'In municipalities governed by a mayor-council form of government, the municipal court judge shall be appointed by the mayor with the advice and consent of the council. Each judge of a joint municipal court shall be nominated and appointed by the Governor with the advice and consent of the Senate. In all other municipalities, the municipal judge shall be appointed by the governing body of the municipality.',
};

/** A county's central municipal court judge is appointed by the governor. */
export const CENTRAL_MUNICIPAL_JUDGE_APPOINTED: Basis = {
  citation: 'N.J.S.A. 2B:12-4',
  sourceUrl: `${STATUTES}/2617${FRAMESET}`,
  quote:
    'In a county that has established a central municipal court, the judge of the central municipal court shall be nominated and appointed by the Governor with the advice and consent of the Senate.',
};

/** Every text the part rests on, for its test. */
export const NJ_COURTS_BASES: readonly Basis[] = [
  JUDICIAL_POWER,
  SUPREME_COURT,
  SUPERIOR_COURT,
  JUDGES_APPOINTED,
  JUDGES_TENURE,
  JUDGES_RETIREMENT,
  JUDGES_CANDIDACY,
  TAX_COURT_TENURE,
  MUNICIPAL_COURTS,
  MUNICIPAL_JUDGE_TERM,
  MUNICIPAL_JUDGES_APPOINTED,
  CENTRAL_MUNICIPAL_JUDGE_APPOINTED,
];

function unknown(what: string, id: string): never {
  throw new RangeError(`${STATE} courts: unknown ${what} ${id}`);
}

/**
 * New Jersey's courts family: no schedule, no track set and no run plan, because no court office of
 * the State is elected and no judge stands for retention at an election. A composed module never
 * routes an office here; a direct call names an id the part does not declare and throws.
 */
export const njCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => unknown('schedule', office.schedule),
  filingTracks: ({ office }) => unknown('track set', office.trackSet),
  certificationDate: ({ office }) => unknown('schedule', office.schedule),
  runPlan: () => null,
};
