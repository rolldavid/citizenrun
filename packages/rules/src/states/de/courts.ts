// Delaware's courts (D-950, D-951). The voters elect no judge in Delaware: the Governor appoints, with
// the consent of a majority of the Senate, the Justices of the Supreme Court, the Chancellor and
// Vice-Chancellors, the judges of the Superior Court, the Family Court and the Court of Common Pleas
// and the Chief Magistrate, for terms of 12 years, and every justice of the peace and every judge of a
// court the General Assembly establishes; a further term follows a new appointment and confirmation,
// never a retention vote. The courts' commissioners are appointed by the Governor and every
// Alderman's Court judge by the Governor or by the town. The Register's Court is held by each
// county's Register of Wills, an elected county office of the counties family. So the family's
// fragment holds no office, and this part declares no schedule, no track set and no run plan.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation } from '../../types.ts';

const STATE = 'DE';
const CONSTITUTION_ART_IV = 'https://delcode.delaware.gov/constitution/constitution-05.shtml';
const TITLE_10 = 'https://delcode.delaware.gov/title10';
const CHARTERS = 'https://charters.delaware.gov';

/** A text the part rests on; no contest or track carries it, because none exists. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The courts of the State. */
export const JUDICIAL_POWER: Basis = {
  citation: 'Del. Const. art. IV, § 1',
  sourceUrl: CONSTITUTION_ART_IV,
  quote:
    "The judicial power of this State shall be vested in a Supreme Court, a Superior Court, a Court of Chancery, a Family Court, a Court of Common Pleas, a Register's Court, Justices of the Peace, and such other courts as the General Assembly, with the concurrence of two-thirds of all the members elected to each House, shall have by law established before May 14, 1951, or shall from time to time by law establish after such time.",
};

/** The Supreme Court. */
export const SUPREME_COURT: Basis = {
  citation: 'Del. Const. art. IV, § 2(a)',
  sourceUrl: CONSTITUTION_ART_IV,
  quote:
    'There shall be 5 Justices of the Supreme Court who shall be citizens of this State and learned in the law.',
};

/** The justices and the State Judges are appointed by the Governor with the Senate, for 12 years. */
export const JUDGES_APPOINTED: Basis = {
  citation: 'Del. Const. art. IV, § 3(a)',
  sourceUrl: CONSTITUTION_ART_IV,
  quote:
    'The Chief Justice and Justices of the Supreme Court, the Chancellor and Vice-Chancellors of the Court of Chancery, the President Judge and Judges of the Superior Court, the Chief Judge and Judges of the Family Court, the Chief Judge and Judges of the Court of Common Pleas, and the Chief Magistrate of the Justice of the Peace Court shall be appointed by the Governor, by and with the consent of a majority of all the members elected to the Senate, for a term of 12 years each,',
};

/** A further term follows confirmation of the incumbent or of a new appointee, not a vote. */
export const JUDGES_NEXT_TERM: Basis = {
  citation: 'Del. Const. art. IV, § 3(a)',
  sourceUrl: CONSTITUTION_ART_IV,
  quote:
    'Notwithstanding a vacancy, whether occurring when the Senate is or is not in session, an incumbent whose term has expired may hold over in office until the incumbent, or a new appointee, is confirmed and takes the oath of office for the next term,',
};

/** The Supreme Court's party balance, set on appointment. */
export const SUPREME_COURT_PARTY_BALANCE: Basis = {
  citation: 'Del. Const. art. IV, § 3(b)(1)',
  sourceUrl: CONSTITUTION_ART_IV,
  quote:
    'Three of the 5 Justices of the Supreme Court in office at the same time, shall be of 1 major political party, and 2 of the Justices shall be of the other major political party.',
};

/** Justices of the peace are appointed and commissioned for terms of years. */
export const JUSTICES_OF_THE_PEACE_TERMS: Basis = {
  citation: 'Del. Const. art. IV, § 29',
  sourceUrl: CONSTITUTION_ART_IV,
  quote:
    'There shall be appointed such number of persons to the Office of Justice of the Peace as directed by law, who shall be commissioned as follows:',
};

/** Justices of the peace and the judges of legislatively created courts are appointed. */
export const JUSTICES_OF_THE_PEACE_APPOINTED: Basis = {
  citation: 'Del. Const. art. IV, § 30',
  sourceUrl: CONSTITUTION_ART_IV,
  quote:
    'Justices of the Peace and the judges of such courts as the General Assembly may establish, or shall have established before May 14, 1951, under the provisions of Section 1 or Section 28 of this Article, shall be appointed by the Governor, by and with the consent of a majority of all the members elected to the Senate, for such terms as shall be fixed by this Constitution or by law.',
};

/** The Register's Court is held by each county's Register of Wills. */
export const REGISTERS_COURT: Basis = {
  citation: 'Del. Const. art. IV, § 31',
  sourceUrl: CONSTITUTION_ART_IV,
  quote:
    "The Registers of Wills of the several counties shall respectively hold the Register's Court in each County.",
};

/** The Court of Chancery's clerk is appointed by the court. */
export const CHIEF_REGISTER_IN_CHANCERY: Basis = {
  citation: 'Del. Const. art. IV, § 25',
  sourceUrl: CONSTITUTION_ART_IV,
  quote:
    'The Court of Chancery shall appoint a Chief Register in Chancery to hold office at the pleasure of the Court.',
};

/** The Superior Court's clerks are appointed by the court. */
export const PROTHONOTARIES: Basis = {
  citation: 'Del. Const. art. IV, § 26',
  sourceUrl: CONSTITUTION_ART_IV,
  quote:
    'The Superior Court shall appoint a Prothonotary in each county to hold office at the pleasure of the Court.',
};

/** The Court of Chancery's Vice-Chancellors. */
export const VICE_CHANCELLORS: Basis = {
  citation: '10 Del. C. § 307',
  sourceUrl: `${TITLE_10}/c003/sc01/index.html`,
  quote:
    'In addition to the Chancellor specifically required by article IV, § 2 of the Delaware Constitution, the Court of Chancery consists of 6 Vice-Chancellors.',
};

/** The Superior Court's judges. */
export const SUPERIOR_COURT_JUDGES: Basis = {
  citation: '10 Del. C. § 509',
  sourceUrl: `${TITLE_10}/c005/sc01/index.html`,
  quote:
    'There shall be at least 14 judges and no more than 16 judges in addition to the President Judge and the 4 judges specifically required by article IV, § 2 of the Delaware Constitution.',
};

/** The Superior Court's commissioners are appointed by the Governor. */
export const SUPERIOR_COURT_COMMISSIONERS: Basis = {
  citation: '10 Del. C. § 511(a)',
  sourceUrl: `${TITLE_10}/c005/sc01/index.html`,
  quote:
    'The Governor may appoint, with the consent of a majority of all members elected to the Senate, suitable persons to act as Commissioners of the Superior Court, all of whom shall hold office for a term of 4 years.',
};

/** The Family Court's judges are appointed by the Governor with the Senate, for 12 years. */
export const FAMILY_COURT_JUDGES: Basis = {
  citation: '10 Del. C. § 906(a)',
  sourceUrl: `${TITLE_10}/c009/sc01/index.html`,
  quote:
    'All further appointments of Judges of this Court from time to time hereafter shall be made by the Governor, by and with the consent of a majority of all the members elected to the Senate. Appointments, including appointments to fill vacancies which may occur during a term, shall be for a term of 12 years.',
};

/** The Family Court's size. */
export const FAMILY_COURT_SIZE: Basis = {
  citation: '10 Del. C. § 906(b)',
  sourceUrl: `${TITLE_10}/c009/sc01/index.html`,
  quote: 'The Court shall be composed of 19 Judges of equal judicial authority.',
};

/** The Family Court's commissioners are appointed by the Governor. */
export const FAMILY_COURT_COMMISSIONERS: Basis = {
  citation: '10 Del. C. § 915(a)',
  sourceUrl: `${TITLE_10}/c009/sc01/index.html`,
  quote:
    'The Governor shall appoint, with the consent of a majority of all members elected to the Senate, suitable persons to act as Commissioners of the Family Court, all of whom shall hold office for a term of 4 years and shall be residents of the State for at least 5 years immediately preceding their appointment.',
};

/** The Court of Common Pleas's size. */
export const COMMON_PLEAS_SIZE: Basis = {
  citation: '10 Del. C. § 1302(a)',
  sourceUrl: `${TITLE_10}/c013/sc01/index.html`,
  quote: 'The Court shall consist of 9 Judges.',
};

/** The Court of Common Pleas's judges are appointed by the Governor with the Senate, for 12 years. */
export const COMMON_PLEAS_JUDGES: Basis = {
  citation: '10 Del. C. § 1303(a)',
  sourceUrl: `${TITLE_10}/c013/sc01/index.html`,
  quote:
    'The Governor, by and with the consent of a majority of all the members elected to the Senate, shall appoint the Judges of the Court. Appointments, including vacancies, shall be for a term of 12 years and until their successors qualify.',
};

/** The number of justices of the peace in each county. */
export const JUSTICES_OF_THE_PEACE_NUMBER: Basis = {
  citation: '10 Del. C. § 9203',
  sourceUrl: `${TITLE_10}/c092/index.html`,
  quote:
    'In the counties of this State there shall be no more than the following number of justices of the peace:',
};

/** The Chief Magistrate is appointed by the Governor with the Senate. */
export const CHIEF_MAGISTRATE: Basis = {
  citation: '10 Del. C. § 9202(e)',
  sourceUrl: `${TITLE_10}/c092/index.html`,
  quote:
    'In addition to the number of justices of the peace specified by § 9203 of this title, the Governor, by and with the consent of a majority of all the members elected to the Senate, shall appoint a justice of the peace who shall serve as Chief Magistrate and administrative head of the Justice of the Peace Court.',
};

/** An Alderman's Court judge appointed by the Governor on the town's recommendation. */
export const ALDERMAN_APPOINTED_BY_GOVERNOR: Basis = {
  citation: 'Charter of the City of Rehoboth Beach, § 21A(a)',
  sourceUrl: `${CHARTERS}/rehobothbeach.html`,
  quote:
    'An Alderman or Assistant Alderman shall be recommended by the City, appointed by the Governor and confirmed by the Delaware State Senate.',
};

/** An Alderman's Court judge appointed by the town. */
export const ALDERMAN_APPOINTED_BY_TOWN: Basis = {
  citation: 'Charter of the City of Lewes, § 18(a)',
  sourceUrl: `${CHARTERS}/lewes.html`,
  quote:
    'The Mayor, by and with the advice and consent of a majority of all the members of the City Council, may appoint some suitable person to act as Alderman and may appoint some suitable person to act as Assistant Alderman.',
};

/** Every text the part rests on, for its test. */
export const DE_COURTS_BASES: readonly Basis[] = [
  JUDICIAL_POWER,
  SUPREME_COURT,
  JUDGES_APPOINTED,
  JUDGES_NEXT_TERM,
  SUPREME_COURT_PARTY_BALANCE,
  JUSTICES_OF_THE_PEACE_TERMS,
  JUSTICES_OF_THE_PEACE_APPOINTED,
  REGISTERS_COURT,
  CHIEF_REGISTER_IN_CHANCERY,
  PROTHONOTARIES,
  VICE_CHANCELLORS,
  SUPERIOR_COURT_JUDGES,
  SUPERIOR_COURT_COMMISSIONERS,
  FAMILY_COURT_JUDGES,
  FAMILY_COURT_SIZE,
  FAMILY_COURT_COMMISSIONERS,
  COMMON_PLEAS_SIZE,
  COMMON_PLEAS_JUDGES,
  JUSTICES_OF_THE_PEACE_NUMBER,
  CHIEF_MAGISTRATE,
  ALDERMAN_APPOINTED_BY_GOVERNOR,
  ALDERMAN_APPOINTED_BY_TOWN,
];

function unknown(what: string, id: string): never {
  throw new RangeError(`${STATE} courts: unknown ${what} ${id}`);
}

/**
 * Delaware's courts family: no schedule, no track set and no run plan, because no court office of the
 * State is elected and no judge stands for retention at an election. A composed module never routes
 * an office here; a direct call names an id the part does not declare and throws.
 */
export const deCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => unknown('schedule', office.schedule),
  filingTracks: ({ office }) => unknown('track set', office.trackSet),
  certificationDate: ({ office }) => unknown('schedule', office.schedule),
  runPlan: () => null,
};
