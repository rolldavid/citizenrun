// Vermont's municipal family part (D-950): towns, cities and incorporated villages. A town elects its
// officers at the annual meeting on the first Tuesday of March (17 V.S.A. § 2640(a)). Unless the town
// has voted the Australian ballot system (§ 2680(a), (b)), its officers are nominated from the floor
// and file nothing; a town that elects them by Australian ballot takes petitions to the municipal
// clerk by 5:00 p.m. on the sixth Monday before the election (§ 2681). Burlington and Rutland elect
// on the days and in the years their charters fix (24 V.S.A. App. ch. 3 § 3, ch. 9 § 2.1). Most
// villages have a charter in 24 V.S.A. Appendix; where it fixes the day of the annual meeting, the offices
// it elects there every year get that day (village-charters.ts). A village organized under the general
// law meets on the day its bylaws set (24 V.S.A. § 1305), and every other city on the day its charter or
// council sets, so these get no contest here (D-330).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import { MONDAY, TUESDAY, addDays, daysBefore, nthWeekdayOfMonth, weekdayOf } from '../../dates.ts';
import { openingNotSet } from '../../opening.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { VT_VILLAGE_CHARTERS } from './village-charters.ts';

const STATUTES = 'https://legislature.vermont.gov/statutes/section';
const T17_2640 = `${STATUTES}/17/055/02640`;
const T17_2646 = `${STATUTES}/17/055/02646`;
const T17_2680 = `${STATUTES}/17/055/02680`;
const T17_2681 = `${STATUTES}/17/055/02681`;
const T17_2682 = `${STATUTES}/17/055/02682`;
const BURLINGTON_3 = `${STATUTES}/24APPENDIX/003/00003`;
const BURLINGTON_5 = `${STATUTES}/24APPENDIX/003/00005`;
const RUTLAND_2_1 = `${STATUTES}/24APPENDIX/009/00002.01`;
const RUTLAND_2_10 = `${STATUTES}/24APPENDIX/009/00002.10`;
const VILLAGES_1305 = `${STATUTES}/24/039/01305`;
const SOUTH_BURLINGTON_502 = `${STATUTES}/24APPENDIX/013/00502`;
const BARRE_TOWN_2 = `${STATUTES}/24APPENDIX/101/00002`;

/**
 * The texts quoted stand as the General Assembly's site gives them; the latest amendments each
 * section lists that touch the quoted words (17 V.S.A. § 2681: 2019, No. 67; the Burlington charter
 * § 3: 2019, No. M-12, eff. Oct. 8, 2020) are in force for every contest from 2021 on.
 */
const IN_FORCE: IsoDate = '2021-01-01';

/** A town's annual meeting, the first Tuesday of March, every year (17 V.S.A. § 2640(a)). */
export const VT_MUNI_TOWN_MEETING = 'vt_muni_town_meeting';
/** Barre Town's annual election of officers, the second Tuesday in May (24 V.S.A. App. ch. 101, § 2(a)). */
export const VT_MUNI_BARRE_TOWN_MAY = 'vt_muni_barre_town_may';
/** Burlington's Mayor: the first Tuesday in March 2003 and every third year after (charter § 3(a)). */
export const VT_MUNI_BURLINGTON_MAYOR = 'vt_muni_burlington_mayor';
/** Burlington's four City District councilors: March 2015 and every second year (charter § 3(b)(1)). */
export const VT_MUNI_BURLINGTON_DISTRICT = 'vt_muni_burlington_district';
/** Burlington's eight ward councilors: March 2018 and every second year (charter § 3(b)(2)(B)). */
export const VT_MUNI_BURLINGTON_WARD = 'vt_muni_burlington_ward';
/** Rutland's Mayor, Treasurer, Assessor and six aldermen: March of odd years (charter § 2.1(a)). */
export const VT_MUNI_RUTLAND_ODD = 'vt_muni_rutland_odd';
/** Rutland's five aldermen elected in even years, in March (charter § 2.1(b)). */
export const VT_MUNI_RUTLAND_EVEN = 'vt_muni_rutland_even';
/** A city whose charter or council sets the day: no contest (D-330). */
export const VT_MUNI_CITY_LOCAL = 'vt_muni_city_local';
/** An incorporated village's annual meeting: the day its charter fixes, else no contest. */
export const VT_MUNI_VILLAGE = 'vt_muni_village';

/** A town that has not voted the Australian ballot: candidates are nominated from the floor. */
export const VT_MUNI_FLOOR = 'vt_muni_floor';
/** Officers elected by Australian ballot: petition and consent to the municipal clerk (§ 2681). */
export const VT_MUNI_AUSTRALIAN = 'vt_muni_australian';
/** Burlington's Mayor: a petition of 150 voters within chapter 55's time limits (charter § 3(a)). */
export const VT_MUNI_BURLINGTON_MAYOR_FILING = 'vt_muni_burlington_mayor_filing';
/** Rutland's nomination papers (charter § 2.10). */
export const VT_MUNI_RUTLAND = 'vt_muni_rutland';
/** Officers of a village or of a city that sets its own day: no filing rule is known. */
export const VT_MUNI_LOCAL = 'vt_muni_local';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: IN_FORCE, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const MARCH = 3;
const MAY = 5;

const TOWN_MEETING_DAY = cite(
  '17 V.S.A. § 2640(a)',
  T17_2640,
  'A meeting of the legal voters of each town shall be held annually on the first Tuesday of March for the election of officers and the transaction of other business, and it may be adjourned to another date.',
);
const BARRE_TOWN_MAY_DAY = cite(
  '24 V.S.A. App. ch. 101, § 2(a)',
  BARRE_TOWN_2,
  'The second Tuesday in May shall be the date for the annual election of Town officers and for voting upon all questions to be decided by Australian ballot.',
);
const BURLINGTON_MAYOR_DAY = cite(
  '24 V.S.A. App. ch. 3, § 3(a)',
  BURLINGTON_3,
  'On the first Tuesday in March 2003 and triennially thereafter, the legal voters of the City shall, from among the legal voters thereof, elect a Mayor.',
);
const BURLINGTON_DISTRICT_DAY = cite(
  '24 V.S.A. App. ch. 3, § 3(b)(1)',
  BURLINGTON_3,
  'On the first Tuesday in March 2015 and biennially thereafter, the legal voters of each of the South, Central, East, and North City Districts shall, from among the legal voters of their respective district, elect a City Councilor for a two-year term.',
);
const BURLINGTON_WARD_DAY = cite(
  '24 V.S.A. App. ch. 3, § 3(b)(2)(B)',
  BURLINGTON_3,
  'On the first Tuesday in March 2018 and biennially thereafter, the legal voters of each ward shall elect a City Councilor for a two-year term.',
);
const RUTLAND_ODD_DAY = cite(
  '24 V.S.A. App. ch. 9, § 2.1(a)',
  RUTLAND_2_1,
  'On the first Tuesday in March of odd numbered years, the legal voters of the City shall elect, from among their number, a Mayor, a City Treasurer, a City Assessor, and six aldermen at large, each for a term of two years.',
);
const RUTLAND_EVEN_DAY = cite(
  '24 V.S.A. App. ch. 9, § 2.1(b)',
  RUTLAND_2_1,
  'On the first Tuesday in March of even numbered years, the legal voters of the City, shall elect from among their number, five aldermen at large and such ward officers as are provided for hereinafter, each for a term of two years.',
);

/** The first Tuesday of March of `year`. */
function firstTuesdayOfMarch(year: number): IsoDate {
  return nthWeekdayOfMonth(year, MARCH, TUESDAY, 1);
}

/** The second Tuesday of May of `year`. */
function secondTuesdayOfMay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, MAY, TUESDAY, 2);
}

function marchContest(year: number, dateCitation: Citation): ContestOut {
  // The meeting elects: by majority on the floor (§ 2660(b), (c)) or by the greatest number of votes
  // on the Australian ballot (§ 2682(c)); Burlington's ranked choice count needs no separate runoff
  // (charter § 5) and Rutland's plurality elects (charter § 2.1(e)).
  return {
    date: firstTuesdayOfMarch(year),
    kind: 'general',
    party: null,
    dateCitation,
    electsOutright: true,
  };
}

function mayContest(year: number, dateCitation: Citation): ContestOut {
  return {
    date: secondTuesdayOfMay(year),
    kind: 'general',
    party: null,
    dateCitation,
    electsOutright: true,
  };
}

/** The annual meeting of a village whose charter fixes the day, for an office it elects every year. */
function villageContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const charter = VT_VILLAGE_CHARTERS[office.jurisdictionKey ?? ''];
  if (charter === undefined || !charter.elects.includes(office.templateKey)) {
    return [];
  }
  const { citation, sourceUrl, quote, month, weekday, nth } = charter;
  return [
    {
      date: nthWeekdayOfMonth(year, month, weekday, nth),
      kind: 'general',
      party: null,
      dateCitation: cite(citation, sourceUrl, quote),
      electsOutright: true,
    },
  ];
}

/** Years `first + k × every`, k ≥ 0. */
function inCycle(year: number, first: number, every: number): boolean {
  return year >= first && (year - first) % every === 0;
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case VT_MUNI_TOWN_MEETING:
      return [marchContest(year, TOWN_MEETING_DAY)];
    case VT_MUNI_BARRE_TOWN_MAY:
      return [mayContest(year, BARRE_TOWN_MAY_DAY)];
    case VT_MUNI_BURLINGTON_MAYOR:
      return inCycle(year, 2003, 3) ? [marchContest(year, BURLINGTON_MAYOR_DAY)] : [];
    case VT_MUNI_BURLINGTON_DISTRICT:
      return inCycle(year, 2015, 2) ? [marchContest(year, BURLINGTON_DISTRICT_DAY)] : [];
    case VT_MUNI_BURLINGTON_WARD:
      return inCycle(year, 2018, 2) ? [marchContest(year, BURLINGTON_WARD_DAY)] : [];
    case VT_MUNI_RUTLAND_ODD:
      return year % 2 === 1 ? [marchContest(year, RUTLAND_ODD_DAY)] : [];
    case VT_MUNI_RUTLAND_EVEN:
      return year % 2 === 0 ? [marchContest(year, RUTLAND_EVEN_DAY)] : [];
    case VT_MUNI_VILLAGE:
      return villageContests(office, year);
    case VT_MUNI_CITY_LOCAL:
      // The day is the city's charter's or council's (South Burlington's charter § 502(a)): no
      // contest (D-330).
      return [];
    default:
      throw new RangeError(`vt municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

const PETITION_DEADLINE = cite(
  '17 V.S.A. § 2681(a)(1)(A)',
  T17_2681,
  'Nominations of the municipal officers shall be by petition. The petition shall be filed with the municipal clerk, together with the endorsement, if any, of any party or parties in accordance with the provisions of this title, not later than 5:00 p.m. on the sixth Monday preceding the day of the election, which shall be the filing deadline.',
);
const PETITION_SIGNATURES = cite(
  '17 V.S.A. § 2681(b)',
  T17_2681,
  'A petition shall contain at least 30 valid signatures of voters of the municipality or one percent of the legal voters of the municipality, whichever is less.',
);
const WITHDRAWAL = cite(
  '17 V.S.A. § 2681(d)',
  T17_2681,
  'A person consenting to be nominated may withdraw by notifying the municipal clerk in writing no later than 5:00 p.m. on the Wednesday after the filing deadline.',
);
const BURLINGTON_MAYOR_PETITION = cite(
  '24 V.S.A. App. ch. 3, § 3(a)',
  BURLINGTON_3,
  'Notwithstanding any provision of this charter or the general statutes, no person shall be eligible to have his or her name printed on the ballot as a candidate for the Office of Mayor who has not submitted a nominating petition signed by at least 150 registered voters of the City within the time limits specified in 17 V.S.A. chapter 55, as the same may be amended from time to time.',
);
const RUTLAND_PAPERS = cite(
  '24 V.S.A. App. ch. 9, § 2.10',
  RUTLAND_2_10,
  'The name of such candidate shall be printed on the official ballot to be used at the City election, if nomination papers issued by the City Clerk, signed in person by at least 35 registered voters of the City for an office to be filled by the voters of the entire City, or at least five of the registered voters of any ward for an office to be filled by the voters of such ward, are filed with the City Clerk no later than 5:00 p.m. on the sixth Monday preceding the day of the election, which shall be the filing deadline.',
);

/** The sixth Monday preceding a Tuesday election: 36 days before it. */
export function sixthMondayBefore(election: IsoDate): IsoDate {
  if (weekdayOf(election) !== TUESDAY) {
    throw new RangeError(`vt municipal: ${election} is not a Tuesday`);
  }
  const deadline = daysBefore(election, 1 + 5 * 7);
  if (weekdayOf(deadline) !== MONDAY) {
    throw new RangeError(`vt municipal: ${deadline} is not a Monday`);
  }
  return deadline;
}

type Petition = {
  readonly deadline: Citation;
  readonly signatures: Computed<{ readonly kind: 'fixed'; readonly count: number }>;
  readonly whereToFile: Computed<string>;
  readonly withdrawal: Citation | null;
};

const PETITIONS: Readonly<Record<string, Petition>> = {
  [VT_MUNI_AUSTRALIAN]: {
    deadline: PETITION_DEADLINE,
    // "The lesser of" 30 and one percent of the voters is the stated 30, the sentence quoted whole.
    signatures: computed({ kind: 'fixed', count: 30 }, PETITION_SIGNATURES),
    whereToFile: computed('the municipal clerk', PETITION_DEADLINE),
    withdrawal: WITHDRAWAL,
  },
  [VT_MUNI_BURLINGTON_MAYOR_FILING]: {
    // The charter takes chapter 55's time limits, so § 2681's deadline and withdrawal day apply.
    deadline: PETITION_DEADLINE,
    signatures: computed({ kind: 'fixed', count: 150 }, BURLINGTON_MAYOR_PETITION),
    whereToFile: computed('the municipal clerk', PETITION_DEADLINE),
    withdrawal: WITHDRAWAL,
  },
  [VT_MUNI_RUTLAND]: {
    deadline: RUTLAND_PAPERS,
    signatures: computed({ kind: 'fixed', count: 35 }, RUTLAND_PAPERS),
    whereToFile: computed('the City Clerk', RUTLAND_PAPERS),
    withdrawal: null,
  },
};

const FIVE_PM = '17:00';

function petitionTrack(petition: Petition, election: IsoDate): TrackOut {
  const due = sixthMondayBefore(election);
  return {
    track: 'nonpartisan',
    opensOn: openingNotSet(petition.deadline, '2026-12-23', [petition.deadline.citation]),
    closesOn: computed(due, petition.deadline),
    closesTime: computed(FIVE_PM, petition.deadline),
    petitionOpens: null,
    petitionDue: computed(due, petition.deadline),
    fee: computed({ kind: 'none' }, petition.deadline),
    signatures: petition.signatures,
    alternatives: [],
    whereToFile: petition.whereToFile,
    withdrawalDeadline:
      petition.withdrawal === null ? null : computed(addDays(due, 2), petition.withdrawal),
  };
}

function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  const { office, contest } = input;
  switch (office.trackSet) {
    case VT_MUNI_FLOOR:
    case VT_MUNI_LOCAL:
      // Floor nominations file nothing; how a village's or such a city's candidates file is not known.
      return [];
    default: {
      const petition = PETITIONS[office.trackSet];
      if (petition === undefined) {
        throw new RangeError(`vt municipal: unknown track set ${office.trackSet}`);
      }
      if (contest.kind !== 'general') {
        return [];
      }
      return [petitionTrack(petition, contest.date)];
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with notes quoting § 2681's petition.

/** The day the quoted text of § 2681 is taken as in force (IN_FORCE). */
export const VT_MUNI_RUN_PLAN_FROM: IsoDate = IN_FORCE;

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const ELIGIBILITY: Note = {
  quote:
    'At the annual meeting, a town shall choose from among its registered voters the following town officers, who shall serve until the next annual meeting and until successors are chosen, unless otherwise provided by law:',
  sourceUrl: T17_2646,
  ruleCitation: '17 V.S.A. § 2646',
};
const AUSTRALIAN_OPTION: Note = {
  quote:
    'Unless specifically required by statute, the provisions of the Australian ballot system shall not apply to the annual or special meeting of a municipality unless that municipality, at its annual meeting or at a special meeting called for that purpose, votes to have them apply.',
  sourceUrl: T17_2680,
  ruleCitation: '17 V.S.A. § 2680(a)',
};
const CONSENT: Note = {
  quote:
    'The candidate shall also file a written consent to the printing of the candidate’s name on the ballot on or before the filing deadline for petitions as set forth in subdivision (1) of this subsection.',
  sourceUrl: T17_2681,
  ruleCitation: '17 V.S.A. § 2681(a)(2)',
};
const ELECTED: Note = {
  quote:
    'In a municipal election controlled by this subchapter, the person receiving the greatest number of votes for an office shall be declared elected to that office and a certificate of election need not be issued.',
  sourceUrl: T17_2682,
  ruleCitation: '17 V.S.A. § 2682(c)',
};

/** The office types whose run plan this part answers. */
export const VT_MUNI_RUN_PLAN_TYPES = [
  'township-board',
  'township-officer',
  'mayor',
  'city-council',
  'city-officer',
] as const;

const NOTES: Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>> = {
  check_eligibility: ELIGIBILITY,
  choose_ballot_line: AUSTRALIAN_OPTION,
  // The filing track supplies the signature count and citation, including charter exceptions.
  prepare_declaration: CONSENT,
  file_paperwork: note(PETITION_DEADLINE),
  confirm_on_ballot: ELECTED,
};

function runPlanTemplate(): RunPlanTemplate {
  return {
    state: 'VT',
    validFrom: VT_MUNI_RUN_PLAN_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: NOTES[step.id] ?? null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * One plan for every track: a candidate for town or city office files the petition and consent of
 * § 2681 where the officers are elected by Australian ballot, and nothing where they are nominated
 * from the floor (the `choose_ballot_line` note quotes the local option of § 2680(a)).
 */
function runPlan(
  officeTypeId: string,
  _track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(VT_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  if (on < VT_MUNI_RUN_PLAN_FROM) {
    return null;
  }
  return runPlanTemplate();
}

/** Every source this part cites, for the family record and the tests. */
export const VT_MUNI_SOURCES = {
  T17_2640,
  T17_2681,
  BURLINGTON_3,
  BURLINGTON_5,
  RUTLAND_2_1,
  RUTLAND_2_10,
  VILLAGES_1305,
  SOUTH_BURLINGTON_502,
} as const;

/** Vermont's municipal family: town, city and village officers. */
export const vtMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [
    VT_MUNI_TOWN_MEETING,
    VT_MUNI_BARRE_TOWN_MAY,
    VT_MUNI_BURLINGTON_MAYOR,
    VT_MUNI_BURLINGTON_DISTRICT,
    VT_MUNI_BURLINGTON_WARD,
    VT_MUNI_RUTLAND_ODD,
    VT_MUNI_RUTLAND_EVEN,
    VT_MUNI_CITY_LOCAL,
    VT_MUNI_VILLAGE,
  ],
  trackSets: [
    VT_MUNI_FLOOR,
    VT_MUNI_AUSTRALIAN,
    VT_MUNI_BURLINGTON_MAYOR_FILING,
    VT_MUNI_RUTLAND,
    VT_MUNI_LOCAL,
  ],
  runPlanOfficeTypes: [...VT_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // No statute read gives a computable day by which a town meeting's results are final (D-322).
  certificationDate: () => null,
  runPlan,
};
