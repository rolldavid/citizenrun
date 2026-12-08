// Massachusetts's courts (D-950, D-951). The voters elect no judge in Massachusetts: the governor
// nominates and appoints every judicial officer with the advice and consent of the council; judges
// hold office during good behavior and retire at seventy, so no judge stands for retention at an
// election; and justices of the peace are commissioned for seven years and renewed or replaced by
// appointment. So the family's fragment holds no office, and this part declares no schedule, no track
// set and no run plan.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation } from '../../types.ts';

const STATE = 'MA';
const CONSTITUTION = 'https://malegislature.gov/Laws/Constitution';
const GENERAL_LAWS = 'https://malegislature.gov/Laws/GeneralLaws/PartIII/TitleI';

/** A text the part rests on; no contest or track carries it, because none exists. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** Every judicial officer is nominated and appointed by the governor with the council's consent. */
export const JUDICIAL_OFFICERS_APPOINTED: Basis = {
  citation: 'Mass. Const. Pt. 2, c. 2, § 1, art. 9',
  sourceUrl: CONSTITUTION,
  quote:
    'All judicial officers, [the attorney-general,] the solicitor-general, [all sheriffs,] coroners, [and registers of probate,] shall be nominated and appointed by the governor, by and with the advice and consent of the council; and every such nomination shall be made by the governor, and made at least seven days prior to such appointment.',
};

/** Judges hold office during good behavior: no term ends in a retention vote. */
export const JUDGES_TENURE: Basis = {
  citation: 'Mass. Const. amend. art. 98',
  sourceUrl: CONSTITUTION,
  quote:
    'All judicial officers, duly appointed, commissioned and sworn, shall hold their offices during good behavior, excepting such concerning whom there is different provision made in this Constitution; provided, nevertheless, the governor, with the consent of the council, may remove them upon the address of both houses of the legislature;',
};

/** Judges retire at seventy. */
export const JUDGES_RETIREMENT: Basis = {
  citation: 'Mass. Const. amend. art. 98',
  sourceUrl: CONSTITUTION,
  quote:
    'and provided further, that upon attaining seventy years of age said judges shall be retired.',
};

/** Justices of the peace are commissioned for seven years and renewed or replaced by appointment. */
export const JUSTICES_OF_THE_PEACE: Basis = {
  citation: 'Mass. Const. Pt. 2, c. 3, art. 3',
  sourceUrl: CONSTITUTION,
  quote:
    'all commissions of justices of the peace shall expire and become void, in the term of seven years from their respective dates; and upon the expiration of any commission, the same may, if necessary, be renewed, or another person appointed, as shall most conduce to the well-being of the commonwealth.',
};

/** The Supreme Judicial Court. */
export const SUPREME_JUDICIAL_COURT: Basis = {
  citation: 'M.G.L. c. 211, § 1',
  sourceUrl: `${GENERAL_LAWS}/Chapter211/Section1`,
  quote:
    'The supreme judicial court shall consist of one chief justice and six associate justices.',
};

/** The Appeals Court. */
export const APPEALS_COURT: Basis = {
  citation: 'M.G.L. c. 211A, § 1',
  sourceUrl: `${GENERAL_LAWS}/Chapter211A/Section1`,
  quote:
    'There shall be an intermediate appellate court to be known as the appeals court. The appeals court shall consist of a chief justice and twenty-four associate justices.',
};

/** The Trial Court and its seven departments. */
export const TRIAL_COURT: Basis = {
  citation: 'M.G.L. c. 211B, § 1',
  sourceUrl: `${GENERAL_LAWS}/Chapter211B/Section1`,
  quote:
    'There shall be a trial court of the commonwealth which shall consist of the following departments: the superior court department, the housing court department, the land court department, the probate and family court department, the Boston municipal court department, the juvenile court department and district court department.',
};

/** Every text the part rests on, for its test. */
export const MA_COURTS_BASES: readonly Basis[] = [
  JUDICIAL_OFFICERS_APPOINTED,
  JUDGES_TENURE,
  JUDGES_RETIREMENT,
  JUSTICES_OF_THE_PEACE,
  SUPREME_JUDICIAL_COURT,
  APPEALS_COURT,
  TRIAL_COURT,
];

function unknown(what: string, id: string): never {
  throw new RangeError(`${STATE} courts: unknown ${what} ${id}`);
}

/**
 * Massachusetts's courts family: no schedule, no track set and no run plan, because no court office
 * of the Commonwealth is elected and no judge stands for retention at an election. A composed module
 * never routes an office here; a direct call names an id the part does not declare and throws.
 */
export const maCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => unknown('schedule', office.schedule),
  filingTracks: ({ office }) => unknown('track set', office.trackSet),
  certificationDate: ({ office }) => unknown('schedule', office.schedule),
  runPlan: () => null,
};
