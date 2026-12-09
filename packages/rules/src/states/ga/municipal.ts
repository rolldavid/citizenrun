// Georgia's municipal family part (D-950): the general municipal election of odd-numbered years
// (O.C.G.A. 21-2-9(c)) and its runoff (21-2-501(c)), the municipal qualifying period
// (21-2-132(c)(3)(A)), the write-in notice (21-2-133(a)) and the certification of returns
// (21-2-493(k)). Each municipality's charter sets which of its offices are up in a year; the part
// knows the years of the municipalities whose offices the fragment names (its table below, D-894),
// and gives every other office each general municipal election. Statute text is read from the
// Official Code of Georgia Annotated as the General Assembly publishes it on its own host.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  addDays,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  novemberElectionDay,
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

/** The general municipal election of each odd-numbered year and its runoff. */
export const GA_MUNI_GENERAL = 'ga_muni_general';
/** The municipal qualifying period and the write-in notice of a municipal general election. */
export const GA_MUNI_NONPARTISAN = 'ga_muni_nonpartisan';

/** The Official Code of Georgia Annotated, Title 21, 2023 edition (the General Assembly's copy). */
const CODE_2023 =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t21-(v18)-2023-pdf.pdf';
/** Its 2025 supplement, which prints every section of Title 21 amended through the 2025 session. */
const CODE_2025 =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t21-(v18)-pdf.pdf';

/**
 * The day from which a text is cited when the act that gave it was not read: the first day of 2021,
 * the first year whose published calendar the fixtures reproduce.
 */
const IN_FORCE_2021 = '2021-01-01';
/** The close of the qualifying period, in the municipality's local time (LR-2). */
const QUALIFYING_CLOSES = '16:30';
/** The write-in notice is due seven days after the close of the qualifying period (21-2-133(a)). */
const WRITE_IN_DAYS_AFTER = 7;
/** A runoff is held on the twenty-eighth day after the election (21-2-501(c)). */
const RUNOFF_DAYS_AFTER = 28;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: IN_FORCE_2021, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Contests.

const ELECTION_DAY = cite(
  'O.C.G.A. § 21-2-9(c)',
  CODE_2023,
  'All general municipal elections to fill municipal offices shall be held on the Tuesday next following the first Monday in November in each odd-numbered year.',
);
const RUNOFF_DAY = cite(
  'O.C.G.A. § 21-2-501(c)',
  CODE_2023,
  'In instances in which no municipal candidate receives a majority of the votes cast and the municipal charter or ordinances do not provide for nomination or election by a plurality vote, a run-off primary or election shall be held between the candidates receiving the two highest numbers of votes. Such runoff shall be held on the twenty-eighth day after the day of holding the first primary or election, unless such run-off date is postponed by court order.',
);

/**
 * The municipalities whose offices the fragment names, by template-key prefix, with the first
 * year and the cycle in which their offices are elected (D-894). The City of Atlanta's mayor,
 * council president and council members are on Fulton County's composite ballots of the general
 * municipal elections of 2 November 2021 and 4 November 2025, each office once.
 */
const KEYED_CYCLES: readonly {
  readonly prefix: string;
  readonly first: number;
  readonly every: number;
}[] = [{ prefix: 'atlanta-', first: 2021, every: 4 }];

const isOdd = (year: number): boolean => Number.isInteger(year) && Math.abs(year % 2) === 1;

/** Whether the office is elected at the general municipal election of `year`. */
export function electedIn(office: OfficeRef, year: number): boolean {
  if (!isOdd(year)) {
    return false;
  }
  const keyed = KEYED_CYCLES.find((k) => office.templateKey.startsWith(k.prefix));
  if (keyed === undefined) {
    return true;
  }
  return year >= keyed.first && (year - keyed.first) % keyed.every === 0;
}

/** The general municipal election of an odd-numbered year. */
export function municipalElectionDay(year: number): IsoDate {
  return novemberElectionDay(year);
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  if (input.office.schedule !== GA_MUNI_GENERAL) {
    throw new RangeError(`ga municipal: unknown schedule ${input.office.schedule}`);
  }
  if (!electedIn(input.office, input.year)) {
    return [];
  }
  const date = municipalElectionDay(input.year);
  return [
    { date, kind: 'general', party: null, dateCitation: ELECTION_DAY, electsOutright: false },
    {
      date: addDays(date, RUNOFF_DAYS_AFTER),
      kind: 'general_runoff',
      party: null,
      dateCitation: RUNOFF_DAY,
      electsOutright: false,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The qualifying period (21-2-132(c)(3)(A)) and the write-in notice (21-2-133(a)).

const QUALIFYING = cite(
  'O.C.G.A. § 21-2-132(c)(3)(A)',
  CODE_2025,
  'Each municipal superintendent shall designate the days of such qualifying period, which shall be no less than three days and no more than five days. The days of the qualifying period shall be consecutive days. Nonpartisan qualifying periods shall commence no earlier than 8:30 A.M. on the third Monday in August immediately preceding the general election and shall end no later than 4:30 P.M. on the following Friday',
);
const WHERE_TO_QUALIFY = cite(
  'O.C.G.A. § 21-2-132(c)(3)(A)',
  CODE_2025,
  "Each candidate for a nonpartisan municipal office or a designee shall file a notice of candidacy in the office of the municipal superintendent of such candidate's municipality during the municipality's nonpartisan qualifying period.",
);
const PAUPER_PETITION = cite(
  'O.C.G.A. § 21-2-132(h)(1)',
  CODE_2025,
  'A qualifying petition of a candidate for any other office shall be signed by a number of voters equal to 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const WRITE_IN = cite(
  'O.C.G.A. § 21-2-133(a)',
  CODE_2023,
  'unless notice of his or her intention of candidacy was filed and published no earlier than January 1 and no later than the Tuesday after the first Monday in September prior to the election for county, state, and federal elections; no later than seven days after the close of the qualifying period for nonpartisan elections in the case of nonpartisan elections for state or county offices; no later than seven days after the close of the municipal qualifying period for municipal elections in the case of a general election',
);
const WRITE_IN_WHERE = cite(
  'O.C.G.A. § 21-2-133(a)(3)',
  CODE_2023,
  'In a municipal general or special election, notice shall be filed with the superintendent and published in the official gazette of the municipality holding the election.',
);
const PAUPER_PETITION_PERCENT = 1;

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The earliest day and the latest close of the qualifying period of an odd year's election. */
export function qualifyingPeriod(year: number): {
  readonly opens: IsoDate;
  readonly closes: IsoDate;
} {
  const opens = nthWeekdayOfMonth(year, 8, MONDAY, 3);
  return { opens, closes: firstWeekdayAfter(opens, FRIDAY) };
}

/** Whether the contest is the general municipal election of its year. */
function isGeneralElection(contest: ContestRef): boolean {
  const year = yearOf(contest.date);
  return (
    contest.kind === 'general' &&
    isOdd(year) &&
    contest.date === municipalElectionDay(year) &&
    contest.date >= IN_FORCE_2021
  );
}

/**
 * A general municipal election takes the notice of candidacy in the qualifying period (the
 * statute's outer bounds: a municipality designates three to five consecutive days within them, a
 * local exception left to its notice, D-330) and the write-in notice. A runoff takes no filing
 * (P6 item 9), and the papers of a party's municipal primary are set by party rule (21-2-153.1),
 * so an office the template marks partisan gets no track here.
 */
function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  if (input.office.trackSet !== GA_MUNI_NONPARTISAN) {
    throw new RangeError(`ga municipal: unknown track set ${input.office.trackSet}`);
  }
  const { contest } = input;
  if (input.office.partisan === true || !isGeneralElection(contest)) {
    return [];
  }
  const period = qualifyingPeriod(yearOf(contest.date));
  const qualifying: TrackOut = {
    track: 'nonpartisan',
    opensOn: computed(period.opens, QUALIFYING),
    closesOn: computed(period.closes, QUALIFYING),
    closesTime: computed(QUALIFYING_CLOSES, QUALIFYING),
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed(
          { kind: 'percent_of_registered', percent: PAUPER_PETITION_PERCENT },
          PAUPER_PETITION,
        ),
      },
    ],
    whereToFile: computed(
      "the office of the municipal superintendent of the candidate's municipality",
      WHERE_TO_QUALIFY,
    ),
    withdrawalDeadline: null,
  };
  const writeIn: TrackOut = {
    track: 'write_in',
    opensOn: computed(`${String(yearOf(contest.date))}-01-01`, WRITE_IN),
    closesOn: computed(addDays(period.closes, WRITE_IN_DAYS_AFTER), WRITE_IN),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: computed(
      "the municipality's election superintendent, with the notice published in the municipality's official gazette",
      WRITE_IN_WHERE,
    ),
    withdrawalDeadline: null,
  };
  return [qualifying, writeIn];
}

// ---------------------------------------------------------------------------------------------
// Certification (21-2-493(k)), moved off a weekend or holiday by 21-2-14.

const CERTIFY = cite(
  'O.C.G.A. § 21-2-493(k)',
  CODE_2025,
  'Such returns shall be certified by the superintendent not later than 5:00 P.M. on the Monday following the date on which such election was held',
);
const NEXT_BUSINESS_DAY = cite(
  'O.C.G.A. § 21-2-14',
  CODE_2023,
  'When the last day for the exercise of any privilege or the discharge of any duty prescribed or required by this chapter shall fall on a Saturday, Sunday, or legal holiday, the next succeeding business day shall be the last day for the exercise of such privilege or the discharge of such duty.',
);

/** The Monday after the election or its runoff, moved to the next business day where it is not one. */
function certificationDate(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  const { contest } = input;
  const year = yearOf(contest.date);
  const election = isOdd(year) ? municipalElectionDay(year) : null;
  const ours =
    election !== null &&
    contest.date >= IN_FORCE_2021 &&
    ((contest.kind === 'general' && contest.date === election) ||
      (contest.kind === 'general_runoff' && contest.date === addDays(election, RUNOFF_DAYS_AFTER)));
  if (!ours) {
    return null;
  }
  const monday = firstWeekdayAfter(contest.date, MONDAY);
  const rolled = roll(monday, 'next_business_day', holidays(yearOf(monday)));
  return computed(rolled, rolled === monday ? CERTIFY : NEXT_BUSINESS_DAY);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps for the nonpartisan qualifier.

/** The office types whose run plan this part answers. */
export const GA_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council'] as const;

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(GA_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind !== 'nonpartisan' ||
    on < IN_FORCE_2021
  ) {
    return null;
  }
  return {
    state: 'GA',
    validFrom: IN_FORCE_2021,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** Georgia's municipal family: the general municipal election, its runoff and its papers. */
export const gaMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [GA_MUNI_GENERAL],
  trackSets: [GA_MUNI_NONPARTISAN],
  runPlanOfficeTypes: [...GA_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
