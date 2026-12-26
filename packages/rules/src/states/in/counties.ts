// Indiana's counties family part (D-950): the contests, filing tracks and run plans of the county
// officers and county bodies of its fragment. Their contests are the even-year primary of each major
// party and the general election. The sheriffs and county assessors are elected in the same years in
// every county, which their template's stagger groups give (in_county_general); every other county
// office is elected in years that differ from county to county, so in_county_cycle gives an office
// its contests only through its result-derived cycle (D-942) and none without one (D-923). A
// candidate filing date that falls on a day the office is closed rolls over to the next day it is
// open (IC 3-5-4-1.5). The template's county_pay is local, so this part gives no countyPay (D-317).
// The Indiana Code's own site draws its text by script, so each rule is cited to the Election
// Division's publications that state it and name the section.
import { cycleOf, inCycle } from '../../cycles.ts';
import { IN_COUNTY_OFFICER_FIRST_YEAR } from './cycle-data.ts';
import {
  IN_2027_CANDIDATE_GUIDE_URL,
  IN_COUNTY_INDEPENDENT_SIGNATURES_2027_2030,
} from './county-signatures.ts';
import { IN_NO_FEE } from './statewide.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { inCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const IN_COUNTY_GENERAL = 'in_county_general';
export const IN_COUNTY_CYCLE = 'in_county_cycle';
export const IN_COUNTY_PARTISAN = 'in_county_partisan';

const STATE = 'IN';

// The Indiana Election Division's publications on the state's own host.
const MANUAL =
  'https://www.in.gov/sos/elections/files/2026-Election-Administrators-Manual.FINAL.pdf';
const GUIDE = 'https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1';
const CALENDAR_2026 =
  'https://www.in.gov/sos/elections/files/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = cite(
  'IC 3-10-1-3',
  MANUAL,
  'In Indiana, the primary election is held on the first Tuesday after the first Monday in May.',
);
const GENERAL_DAY = cite(
  'IC 3-10-2-1',
  MANUAL,
  'Federal law requires the general election to be held on the first Tuesday after the first Monday in November in even-numbered years',
);
const DECLARATION_WINDOW = cite(
  'IC 3-8-2-4; IC 3-8-2-5; IC 3-8-2-6',
  MANUAL,
  'Current law requires that all candidates affiliated with one of the two major political parties file a declaration of candidacy with the appropriate authority between one hundred eighteen (118) days and noon (prevailing local time), eighty-eight (88) days before the primary election.',
);
const COUNTY_ELECTION_BOARD = cite(
  'IC 3-8-2-6',
  GUIDE,
  'A candidate for the nomination for the office of circuit court clerk or a county office by the Democratic or Republican Party or their representative must file a declaration of candidacy with the county election board.',
);
const NO_PRIMARY_PETITION = cite(
  'IC 3-8-2-6',
  GUIDE,
  'Petitions signed by registered voters are NOT required of Democratic or Republican Party candidates for the office of circuit court clerk and county offices.',
);
const NO_DIVISION_PETITION = cite(
  'IC 3-8-2-5',
  GUIDE,
  '(Petitions signed by registered voters are NOT required of Democratic or Republican Party candidates for these offices.)',
);
const DECLARATION_WITHDRAWN = cite(
  'IC 3-8-2-20',
  MANUAL,
  'The deadline to withdraw a declaration of candidacy is noon (prevailing local time) eighty-one (81) days before the primary election.',
);
/** The prosecuting attorney files with the Election Division, by noon Indianapolis time. */
const ELECTION_DIVISION = cite(
  'IC 3-8-2-4; IC 3-8-2-6',
  CALENDAR_2026,
  'DEADLINE, by noon, Indianapolis time, for a major party candidate for U.S. Representative, state legislative office, judicial office or prosecuting attorney to file a declaration of candidacy with the Indiana Election Division for the 2026 primary election.',
);
const DIVISION_PETITION = cite(
  'IC 3-8-6-10; IC 3-8-6-12',
  CALENDAR_2026,
  'DEADLINE, by noon, for an independent or minor party candidate (other than a Libertarian Party candidate) nominated by petition for a federal, statewide, state legislative, or judicial office to file the petition of nomination with the Indiana Election Division following verification of petition signatures.',
);
const DIVISION_WRITE_IN = cite(
  'IC 3-8-2-4(b)',
  MANUAL,
  'For those candidates running for federal, statewide, state legislative, or judicial office, including prosecuting attorney in even-numbered years, the CAN-3 and the specialized statement of economic interests is filed with the secretary of state or Indiana Election Division.',
);
const PETITION_FIRST_DAY = cite(
  'IC 3-8-6-10',
  CALENDAR_2026,
  'First day a minor party candidate (other than a Libertarian Party candidate) or an independent candidate wishing to be placed on the 2026 general election ballot may file a petition of nomination with a county voter registration office for certification of signatures. (IC 3-8-6-10)',
);
const PETITION_TO_REGISTRATION = cite(
  'IC 3-8-6-10',
  MANUAL,
  'who may correct the affidavit not later than the deadline for filing petitions with the county voter registration official, which is noon, June 30.',
);
const PETITION_FILED = cite(
  'IC 3-8-6-10; IC 3-8-7-8',
  MANUAL,
  'candidates nominated by petition of nomination must file their petitions of nomination and candidate consent by noon (prevailing local time), July 15, before the General Election.',
);
const PETITION_WITH_BOARD = cite(
  'IC 3-8-6-12; IC 3-8-6-14(a)',
  GUIDE,
  'must file a statement of economic interests (CAN-12), written consent to become a candidate, (CAN-20) and certified petitions of nomination (CAN-21) with the county election board.',
);
const NOMINEE_WITHDRAWAL = cite(
  'IC 3-8-6-13.5',
  MANUAL,
  'A candidate may withdraw a petition of nomination not later than noon (prevailing local time), July 15, before the General or Municipal Election.',
);
const WRITE_IN_FIRST_DAY = cite(
  'IC 3-8-2-2.5; IC 3-8-2-4',
  CALENDAR_2026,
  'First day for a person to file a declaration of intent to be a write-in candidate with the Indiana Election Division or a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration.',
);
const WRITE_IN_DEADLINE = cite(
  'IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-2-5',
  GUIDE,
  'the DEADLINE for filing is 12:00 noon, prevailing local time, Monday, July 6, 2026. (IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-2-5) (Deadline date moves from noon, July 3, 2026, to noon, July 6, 2026, due to July 3, 2026, being on an observed state holiday)',
);
const WRITE_IN_WITH_BOARD = cite(
  'IC 3-8-2-2.5',
  GUIDE,
  'must file a statement of economic interest (CAN-12) and declaration of intent to be a write-in candidate (CAN-3) with the county election board.',
);
const WRITE_IN_WITHDRAWAL = cite(
  'IC 3-8-2-2.7(a)',
  MANUAL,
  'A write-in candidate may withdraw not later than noon (prevailing local time), July 15.',
);
/** IC 3-5-4-1.5: a filing deadline on a day the office is closed rolls over to its next open day. */
const ROLLS_OVER = cite(
  'IC 3-5-4-1.5',
  GUIDE,
  'Sometimes a candidate filing deadline falls on a day when an office is closed, due to inclement weather or another emergency, holiday, or weekend. In these instances, the deadline to file a candidacy document rolls over to noon, the next day the office is open.',
);

const DECLARATION_OPENS_DAYS = 118;
const DECLARATION_CLOSES_DAYS = 88;
const DECLARATION_WITHDRAWAL_DAYS = 81;
const NOON = '12:00';

/** The parties whose primaries nominate county officers: the two major parties (IC 3-8-2-6). */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`in counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, ids: readonly string[], kind: 'schedule' | 'track set'): void {
  if (!ids.includes(id)) {
    throw new RangeError(`in counties: unknown ${kind} ${id}`);
  }
}

/** The primary election: the first Tuesday after the first Monday in May (IC 3-10-1-3). */
export function inPrimaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(office.schedule, [IN_COUNTY_GENERAL, IN_COUNTY_CYCLE], 'schedule');
  if (year % 2 !== 0) {
    return [];
  }
  if (office.schedule === IN_COUNTY_CYCLE) {
    // Prosecuting attorneys are elected every four years on the 2026/2030 cycle (IC 3-10-2-12).
    if (
      office.officeTypeId === 'district-attorney' ||
      office.templateKey.endsWith('prosecuting-attorney')
    ) {
      if ((year - 2026) % 4 !== 0) {
        return [];
      }
    } else if (office.jurisdictionKey != null) {
      const normalizedKey = office.templateKey.startsWith('marion-')
        ? office.templateKey.slice('marion-'.length)
        : office.templateKey;
      const first =
        IN_COUNTY_OFFICER_FIRST_YEAR.get(`${office.jurisdictionKey}|${office.templateKey}`) ??
        IN_COUNTY_OFFICER_FIRST_YEAR.get(`${office.jurisdictionKey}|${normalizedKey}`);
      if (first !== undefined) {
        if ((year - first) % 4 !== 0) {
          return [];
        }
      } else {
        const cycle = cycleOf(office, undefined);
        if (cycle === undefined || !inCycle(cycle, year)) {
          return [];
        }
      }
    } else {
      const cycle = cycleOf(office, undefined);
      if (cycle === undefined || !inCycle(cycle, year)) {
        return [];
      }
    }
  }
  const primary = inPrimaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

/** A filing date on a day the office is closed moves to the next business day (IC 3-5-4-1.5). */
function filingDay(unrolled: IsoDate, rule: Citation, holidays: StateHolidays): Computed<IsoDate> {
  const date = roll(unrolled, 'next_business_day', holidays(Number(unrolled.slice(0, 4))));
  return computed(date, date === unrolled ? rule : ROLLS_OVER);
}

function onDay(year: number, monthDay: string): IsoDate {
  return `${String(year)}-${monthDay}`;
}

const ELECTION_DIVISION_TYPES: ReadonlySet<string> = new Set(['district-attorney']);

function partyPrimaryTrack(office: OfficeRef, primary: IsoDate, holidays: StateHolidays): TrackOut {
  const divisionFiler = ELECTION_DIVISION_TYPES.has(office.officeTypeId);
  const closesOn = computed(daysBefore(primary, DECLARATION_CLOSES_DAYS), DECLARATION_WINDOW);
  return {
    track: 'party_primary',
    opensOn: computed(daysBefore(primary, DECLARATION_OPENS_DAYS), DECLARATION_WINDOW),
    closesOn,
    // The prosecuting attorney's hour is noon Indianapolis time, which is not the local hour of a
    // county on Central time, so no local hour is given for that office.
    closesTime: divisionFiler ? null : computed(NOON, DECLARATION_WINDOW),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, IN_NO_FEE),
    signatures: divisionFiler
      ? computed({ kind: 'none' } as const, NO_DIVISION_PETITION)
      : computed({ kind: 'none' } as const, NO_PRIMARY_PETITION),
    alternatives: [],
    whereToFile: divisionFiler
      ? computed('Indiana Election Division', ELECTION_DIVISION)
      : computed('County election board', COUNTY_ELECTION_BOARD),
    withdrawalDeadline: filingDay(
      daysBefore(primary, DECLARATION_WITHDRAWAL_DAYS),
      DECLARATION_WITHDRAWN,
      holidays,
    ),
  };
}

const COUNTY_INDEPENDENT_SIGNATURES_2027_2030: Citation = {
  citation: 'IC 3-8-6-3; Indiana Election Division, 2027 Candidate Guide',
  sourceUrl: IN_2027_CANDIDATE_GUIDE_URL,
  quote:
    'The petition must be signed by a number of voters equal to two percent (2%) of the total vote cast in the last election for Secretary of State in the election district the candidate seeks to represent.',
  validFrom: '2027-01-01',
  validTo: '2030-12-31',
};

function statedDistrictKey(office: OfficeRef): string | null {
  const desc = Object.getOwnPropertyDescriptor(office, 'districtKey');
  if (desc === undefined || typeof desc.get === 'function') {
    return null;
  }
  return typeof desc.value === 'string' ? desc.value : null;
}

function countyIndependentSignatures(
  office: OfficeRef,
  year: number,
): Computed<SignatureRule> | null {
  if (
    year < 2027 ||
    year > 2030 ||
    office.jurisdictionKind !== 'county' ||
    office.countyGeoid === null ||
    statedDistrictKey(office) !== null ||
    ELECTION_DIVISION_TYPES.has(office.officeTypeId)
  ) {
    return null;
  }
  const count = IN_COUNTY_INDEPENDENT_SIGNATURES_2027_2030.get(office.countyGeoid);
  if (count === undefined) return null;
  return computed({ kind: 'fixed', count }, COUNTY_INDEPENDENT_SIGNATURES_2027_2030);
}

function independentTrack(
  office: OfficeRef,
  year: number,
  primary: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const divisionFiler = ELECTION_DIVISION_TYPES.has(office.officeTypeId);
  return {
    track: 'independent',
    opensOn: null,
    closesOn: filingDay(onDay(year, '07-15'), PETITION_FILED, holidays),
    // The Election Division's hour is Indianapolis time (see partyPrimaryTrack).
    closesTime: divisionFiler ? null : computed(NOON, PETITION_FILED),
    petitionOpens: computed(daysBefore(primary, DECLARATION_OPENS_DAYS), PETITION_FIRST_DAY),
    petitionDue: filingDay(onDay(year, '06-30'), PETITION_TO_REGISTRATION, holidays),
    fee: computed({ kind: 'none' }, IN_NO_FEE),
    signatures: countyIndependentSignatures(office, year),
    alternatives: [],
    whereToFile: divisionFiler
      ? computed('Indiana Election Division', DIVISION_PETITION)
      : computed('County election board', PETITION_WITH_BOARD),
    withdrawalDeadline: filingDay(onDay(year, '07-15'), NOMINEE_WITHDRAWAL, holidays),
  };
}

function writeInTrack(
  office: OfficeRef,
  year: number,
  primary: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const divisionFiler = ELECTION_DIVISION_TYPES.has(office.officeTypeId);
  return {
    track: 'write_in',
    opensOn: computed(daysBefore(primary, DECLARATION_OPENS_DAYS), WRITE_IN_FIRST_DAY),
    closesOn: filingDay(onDay(year, '07-03'), WRITE_IN_DEADLINE, holidays),
    closesTime: divisionFiler ? null : computed(NOON, WRITE_IN_DEADLINE),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, IN_NO_FEE),
    signatures: computed({ kind: 'none' } as const, WRITE_IN_DEADLINE),
    alternatives: [],
    whereToFile: divisionFiler
      ? computed('Indiana Election Division', DIVISION_WRITE_IN)
      : computed('County election board', WRITE_IN_WITH_BOARD),
    withdrawalDeadline: filingDay(onDay(year, '07-15'), WRITE_IN_WITHDRAWAL, holidays),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertKnown(office.trackSet, [IN_COUNTY_PARTISAN], 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  const primary = inPrimaryDay(year);
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(office, primary, holidays)];
  }
  if (contest.kind === 'general') {
    return [
      independentTrack(office, year, primary, holidays),
      writeInTrack(office, year, primary, holidays),
    ];
  }
  return [];
}

// The run plan (PIPE-runplan-format): the seven generic steps with their generic `when`, anchors
// and form kinds. A major-party candidate files a declaration with no petition; an independent
// candidate's petition goes first to the county voter registration office (petition_due) and then,
// certified, to the county election board (closes_on), as the generic anchors give.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        filer === 'independent' ? note(PETITION_TO_REGISTRATION) : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        note(filer === 'independent' ? PETITION_WITH_BOARD : COUNTY_ELECTION_BOARD),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const IN_COUNTY_RUN_PLAN_TYPES = [
  'county-executive',
  'county-commission',
  'sheriff',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'county-row-other',
  'district-attorney',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent']);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(IN_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const inCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [IN_COUNTY_GENERAL, IN_COUNTY_CYCLE],
  trackSets: [IN_COUNTY_PARTISAN],
  runPlanOfficeTypes: IN_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }) => inCertification(contest),
  runPlan,
};
