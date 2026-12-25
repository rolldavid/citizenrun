// New Mexico's municipal family part (D-950): the regular local election of the Local Election Act
// (NMSA 1978, § 1-22-3(A)), at which the municipalities that opted in elect their officers, and the
// municipal officer election of § 1-22-3.1(A) for the rest; the declaration of candidacy
// (§ 1-22-7(A); § 1-22-3.1(E)(3)) and the write-in declaration (§ 1-22-8.1(C); § 1-22-3.1(E)(4)) of
// each, with the withdrawal deadline of § 1-10-6(D). A municipality's nominating petition and any
// filing fee are set by its own ordinance or charter, so none is given (D-330).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { nmLocalCertification } from '../statutory-certification.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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

const NMSA_CH1 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';

/** Every regular local election: a governing body elected in part at each (§ 3-10-1(D)). */
export const NM_MUNI_LOCAL = 'nm_muni_local';
/** The regular local elections of 2025, 2029, ...: mayors elected in 2025 to a four-year term. */
export const NM_MUNI_LOCAL_2025 = 'nm_muni_local_2025';
/** The regular local elections of 2023, 2027, ...: mayors elected in 2023 to a four-year term. */
export const NM_MUNI_LOCAL_2027 = 'nm_muni_local_2027';
/** Every municipal officer election (§ 1-22-3.1(A)). */
export const NM_MUNI_OFFICER = 'nm_muni_officer';
/** The municipal officer elections of 2026, 2030, ...: mayors elected in 2026 to a four-year term. */
export const NM_MUNI_OFFICER_2026 = 'nm_muni_officer_2026';
/**
 * A district councilor of the regular local election whose district's years no source read gives
 * (Albuquerque's, staggered between odd- and even-numbered districts): only the regular local
 * elections of the office's result-derived cycle, else none (D-923, D-942).
 */
export const NM_MUNI_LOCAL_DERIVED = 'nm_muni_local_derived';
/** As `nm_muni_local_derived`, on the municipal officer election (Rio Rancho's districts). */
export const NM_MUNI_OFFICER_DERIVED = 'nm_muni_officer_derived';
/** A municipality on neither published list: no contest (D-923). */
export const NM_MUNI_UNANCHORED = 'nm_muni_unanchored';
/** The declaration of candidacy and the write-in declaration of the regular local election. */
export const NM_MUNI_LOCAL_FILING = 'nm_muni_local_filing';
/** The declaration of candidacy and the write-in declaration of the municipal officer election. */
export const NM_MUNI_OFFICER_FILING = 'nm_muni_officer_filing';

/** Laws 2019, ch. 212 (House Bill 407), signed on April 3, 2019, as the 2025 candidate guide states. */
export const LEA_2019_FROM = '2019-04-03';
/** The first regular local election and the first municipal officer election under the act. */
const FIRST_LOCAL_YEAR = 2019;
const FIRST_OFFICER_YEAR = 2020;

function cite(citation: string, quote: string, validFrom: IsoDate = LEA_2019_FROM): Citation {
  return { citation, sourceUrl: NMSA_CH1, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// ---------------------------------------------------------------------------------------------
// Contests.

const LOCAL_ELECTION = cite(
  'NMSA 1978, § 1-22-3(A)',
  'A regular local election shall be held on the first Tuesday after the first Monday in November of each odd-numbered year.',
);
const OFFICER_ELECTION = cite(
  'NMSA 1978, § 1-22-3.1(A)',
  'All municipalities shall elect their municipal officers pursuant to this section on the municipal officer election day, which is the first Tuesday in March of even-numbered years, unless the municipality has opted in to the election of its municipal officers at the regular local election.',
);

/** The first Tuesday after the first Monday in November (§ 1-22-3(A)). */
export function localElectionDate(year: number): IsoDate {
  return novemberElectionDay(year);
}

/** The first Tuesday in March (§ 1-22-3.1(A)). */
export function officerElectionDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 3, TUESDAY, 1);
}

function isLocalYear(year: number): boolean {
  return Number.isInteger(year) && year >= FIRST_LOCAL_YEAR && year % 2 === 1;
}

function isOfficerYear(year: number): boolean {
  return Number.isInteger(year) && year >= FIRST_OFFICER_YEAR && year % 2 === 0;
}

function inCycleOf(year: number, anchor: number): boolean {
  return (((year - anchor) % 4) + 4) % 4 === 0;
}

function localContest(year: number): readonly ContestOut[] {
  return [
    {
      date: localElectionDate(year),
      kind: 'general',
      party: null,
      dateCitation: LOCAL_ELECTION,
      electsOutright: false,
    },
  ];
}

function officerContest(year: number): readonly ContestOut[] {
  return [
    {
      date: officerElectionDate(year),
      kind: 'general',
      party: null,
      dateCitation: OFFICER_ELECTION,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { year } = input;
  switch (input.office.schedule) {
    case NM_MUNI_LOCAL:
      return isLocalYear(year) ? localContest(year) : [];
    case NM_MUNI_LOCAL_2025:
      return isLocalYear(year) && inCycleOf(year, 2025) ? localContest(year) : [];
    case NM_MUNI_LOCAL_2027:
      return isLocalYear(year) && inCycleOf(year, 2027) ? localContest(year) : [];
    case NM_MUNI_OFFICER:
      return isOfficerYear(year) ? officerContest(year) : [];
    case NM_MUNI_OFFICER_2026:
      return isOfficerYear(year) && inCycleOf(year, 2026) ? officerContest(year) : [];
    case NM_MUNI_LOCAL_DERIVED: {
      const cycle = cycleOf(input.office, undefined);
      return cycle !== undefined && isLocalYear(year) && inCycle(cycle, year)
        ? localContest(year)
        : [];
    }
    case NM_MUNI_OFFICER_DERIVED: {
      const cycle = cycleOf(input.office, undefined);
      return cycle !== undefined && isOfficerYear(year) && inCycle(cycle, year)
        ? officerContest(year)
        : [];
    }
    case NM_MUNI_UNANCHORED:
      return [];
    default:
      throw new RangeError(`nm municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing tracks: each a single filing day, counted back from the election.

const LOCAL_DECLARATION = cite(
  'NMSA 1978, § 1-22-7(A)',
  'A candidate for a position that will be filled at a regular local election shall file a declaration of candidacy with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the seventieth day before the date of the regular local election.',
);
const LOCAL_WRITE_IN = cite(
  'NMSA 1978, § 1-22-8.1(C)',
  'The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third day preceding the date of the election.',
);
const OFFICER_DECLARATION = cite(
  'NMSA 1978, § 1-22-3.1(E)(3)',
  'declarations of candidacy for municipal officer elections shall be filed between 9:00 a.m. and 5:00 p.m. on the fifty-sixth day before the election.',
);
const OFFICER_WRITE_IN = cite(
  'NMSA 1978, § 1-22-3.1(E)(4)',
  'write-in candidates for municipal officer elections shall file declarations of candidacy between 9:00 a.m. and 5:00 p.m. on the forty-ninth day before the election.',
);
const COUNTY_CLERK = cite(
  'NMSA 1978, § 1-1-5.9(C)',
  'declarations of candidacy and candidate qualification documents by all other candidates, the county clerk of the county in which the candidate resides.',
);
const MUNICIPAL_CLERK = cite(
  'NMSA 1978, § 1-22-3.1(D)(2)',
  'for a municipal officer election, when the Local Election Act or the Election Code references a process or procedure to be conducted by the county clerk in the administration of a regular local election, the process or procedure shall instead be fulfilled and administered by the municipal clerk;',
);
const WITHDRAWAL = cite(
  'NMSA 1978, § 1-10-6(D)',
  "A candidate's name shall not be printed on the ballot if at least seventy days before a general election, sixty-three days before a primary election or regular local election or seven days after the filing day for declarations of candidacy for any other election:",
);
export const DEADLINE_ROLL = cite(
  'NMSA 1978, § 1-1-22',
  'if an actual deadline falls on a weekend or state-recognized holiday, the next business day shall be the deadline, unless the deadline is expressed as a day of the week, in which case that day remains the actual deadline.',
);

/** A day counted back from the election, moved to the next business day by § 1-1-22. */
function filingDay(
  election: IsoDate,
  days: number,
  citation: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const unrolled = daysBefore(election, days);
  const moved = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  return computed(moved, moved === unrolled ? citation : DEADLINE_ROLL);
}

function track(
  kind: TrackKind,
  day: Computed<IsoDate>,
  hours: Citation,
  whereToFile: Computed<string>,
  withdrawalDeadline: Computed<IsoDate> | null,
): TrackOut {
  return {
    track: kind,
    opensOn: day,
    closesOn: day,
    closesTime: computed('17:00', hours),
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile,
    withdrawalDeadline,
  };
}

function localTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const where = computed(
    'the county clerk of the county in which the candidate resides',
    COUNTY_CLERK,
  );
  const withdrawal = filingDay(contest.date, 63, WITHDRAWAL, holidays);
  return [
    track(
      'nonpartisan',
      filingDay(contest.date, 70, LOCAL_DECLARATION, holidays),
      LOCAL_DECLARATION,
      where,
      withdrawal,
    ),
    track(
      'write_in',
      filingDay(contest.date, 63, LOCAL_WRITE_IN, holidays),
      LOCAL_WRITE_IN,
      where,
      null,
    ),
  ];
}

function officerTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const where = computed('the municipal clerk', MUNICIPAL_CLERK);
  const declaration = filingDay(contest.date, 56, OFFICER_DECLARATION, holidays);
  const withdrawalDay = addDays(declaration.value, 7);
  const withdrawal = computed(
    roll(withdrawalDay, 'next_business_day', holidays(yearOf(withdrawalDay))),
    WITHDRAWAL,
  );
  return [
    track('nonpartisan', declaration, OFFICER_DECLARATION, where, withdrawal),
    track(
      'write_in',
      filingDay(contest.date, 49, OFFICER_WRITE_IN, holidays),
      OFFICER_WRITE_IN,
      where,
      null,
    ),
  ];
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (input.contest.kind !== 'general') {
    return [];
  }
  switch (input.office.trackSet) {
    case NM_MUNI_LOCAL_FILING:
      return localTracks(input.contest, holidays);
    case NM_MUNI_OFFICER_FILING:
      return officerTracks(input.contest, holidays);
    default:
      throw new RangeError(`nm municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the county canvassing board's last day turns on the county's number of
// voters (§ 1-13-13(A)), which OfficeRef does not carry, so no date is computed.

function certificationDate(input: { readonly contest: ContestRef }): Computed<IsoDate> | null {
  return nmLocalCertification(input.contest);
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the generic steps; the declaration is filed in person on the one
// filing day, so every filing step is anchored to that day.

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: null };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'NM',
  validFrom: LEA_2019_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  trackKind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || trackKind !== 'nonpartisan') {
    return null;
  }
  return on < RUN_PLAN.validFrom ? null : RUN_PLAN;
}

/** New Mexico's municipal family: the regular local and municipal officer elections. */
export const nmMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [
    NM_MUNI_LOCAL,
    NM_MUNI_LOCAL_2025,
    NM_MUNI_LOCAL_2027,
    NM_MUNI_OFFICER,
    NM_MUNI_OFFICER_2026,
    NM_MUNI_LOCAL_DERIVED,
    NM_MUNI_OFFICER_DERIVED,
    NM_MUNI_UNANCHORED,
  ],
  trackSets: [NM_MUNI_LOCAL_FILING, NM_MUNI_OFFICER_FILING],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
