// Alabama's counties family part (D-950): the contests, filing tracks, certification and run plans
// of the county offices the fragment writes, and of the district attorneys elected by judicial
// circuit. County officers are nominated at the party primaries and elected at the November general
// election of an even year; which even years an office is elected in follows from its template's
// stagger groups (PIPE-expand step 8). A county officer files with the county party chairman and
// the judge of probate; a district attorney, a circuit officer, with the state party chairman and
// the Secretary of State, on the same dates (al_county_circuit). The Code of Alabama's section pages could not be read (the
// Legislature's code host refused automated reading), so the rules cite the Legislature's own
// enrolled Acts where they hold the text and otherwise the Secretary of State's calendars and guides
// that state the rule and name its section (D-331). No section read fixes a county officer's pay
// for the counties, so the template's `county_pay` is local and this part gives no `countyPay`
// (D-317).
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from '../../dates.ts';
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

export const AL_COUNTY_PARTISAN = 'al_county_partisan';
/**
 * A county office elected every four years in presidential years with no stagger group (precinct
 * constables, elected in 2024, 2028, 2032 and 2036 per Ala. Code § 36-23-1(a) and the Secretary
 * of State's Election Cycle Calendar).
 */
export const AL_COUNTY_PRESIDENTIAL_QUADRENNIAL = 'al_county_presidential_quadrennial';
/** The track set of the district attorneys: the same dates, filed with the state's officers. */
export const AL_COUNTY_CIRCUIT = 'al_county_circuit';

const STATE = 'AL';

const HB247_2019 =
  'https://alison.legislature.state.al.us/files/pdf/SearchableInstruments/2019RS/PrintFiles/HB247-Enr.pdf';
const HB258_2025 =
  'https://alison.legislature.state.al.us/files/pdf/SearchableInstruments/2025RS/HB258-enr.pdf';
const CALENDAR_2024 =
  'https://www.sos.alabama.gov/sites/default/files/election-2024/2024AdminCalendar.pdf';
const CALENDAR_2026 =
  'https://www.sos.alabama.gov/sites/default/files/election-2026/AdminCalendar%20-2026.pdf';
const ELECTION_CHART =
  'https://www.sos.alabama.gov/sites/default/files/election-data/Alabama%20Election%20Chart%202026-2036%208.7.2026.pdf';
const FILING_GUIDE_2026 =
  'https://www.sos.alabama.gov/sites/default/files/election-2026/2026CandidateFilingGuide.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';
/** The 2019 Act's text serves until the day the 2025 Act finally passed both houses. */
const TEXT_2019_TO: IsoDate = '2025-04-23';
/** 2025 HB258 passed both houses on 24 April 2025 and took effect on its approval. */
const TEXT_2025_FROM: IsoDate = '2025-04-24';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The primary date (Code of Ala. 1975, § 17-13-3), as each Act that amended it reads.
const OFF_YEAR_PRIMARY_2019 = cite(
  'Code of Ala. 1975, § 17-13-3(a), as amended by 2019 HB247 (enrolled)',
  HB247_2019,
  'fourth Tuesday in May',
  SERVED_FROM,
  TEXT_2019_TO,
);
const PRESIDENTIAL_PRIMARY_2019 = cite(
  'Code of Ala. 1975, § 17-13-3(b), as amended by 2019 HB247 (enrolled)',
  HB247_2019,
  'In years in which a presidential primary is conducted, the primary election shall be the first Tuesday in March.',
  SERVED_FROM,
  TEXT_2019_TO,
);
const OFF_YEAR_PRIMARY_2025 = cite(
  'Code of Ala. 1975, § 17-13-3(a), as amended by 2025 HB258 (enrolled)',
  HB258_2025,
  'to change the primary election in off-presidential years to the Tuesday in May preceding Memorial Day.',
  TEXT_2025_FROM,
);
const PRESIDENTIAL_PRIMARY_2025 = cite(
  'Code of Ala. 1975, § 17-13-3(b), as amended by 2025 HB258 (enrolled)',
  HB258_2025,
  'In years in which a presidential primary is conducted, the primary election shall be the first Tuesday in March.',
  TEXT_2025_FROM,
);

// The runoff (§ 17-13-3(a)): four weeks after the primary under the 2019 and 2025 texts; the 2024
// primaries' runoff was held six weeks after the primary, as the Secretary of State's 2024
// calendar publishes it.
const RUNOFF_2019 = cite(
  'Code of Ala. 1975, § 17-13-3(a), as amended by 2019 HB247 (enrolled)',
  HB247_2019,
  'fourth Tuesday following the primary election',
  SERVED_FROM,
  '2023-12-31',
);
const RUNOFF_2024 = cite(
  "Code of Ala. 1975, § 17-13-3(a), as the Secretary of State's 2024 Administrative Calendar applies it",
  CALENDAR_2024,
  'Alabama Statewide Primary Election - March 5, 2024 Primary Runoff Election - April 16, 2024',
  '2024-01-01',
  '2024-12-31',
);
const RUNOFF_2025 = cite(
  'Code of Ala. 1975, § 17-13-3(a), as amended by 2025 HB258 (enrolled)',
  HB258_2025,
  'When necessary, as provided in this chapter, a second or runoff primary election shall be held on the fourth Tuesday following the primary election.',
  TEXT_2025_FROM,
);
const GENERAL_DAY = cite(
  'Alabama Secretary of State, Alabama Election Cycle Calendar 2026-2036 (revised 8-7-2026)',
  ELECTION_CHART,
  'General Election is held 1st Tuesday after the 1st Monday in November.',
);

const DECLARATION = cite(
  "Code of Ala. 1975, § 17-13-5(a), as the Secretary of State's 2026 Administrative Calendar states it",
  CALENDAR_2026,
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)]',
);
const PRIMARY_WITHDRAWAL_76 = cite(
  'Ala. Code § 17-6-21(c)',
  CALENDAR_2024,
  'The deadline for persons who do not wish to accept nomination in a primary is 76 days before the date of the election. [§ 17-6-21(c)]',
  SERVED_FROM,
  '2024-12-31',
);
const PRIMARY_WITHDRAWAL_71 = cite(
  'Ala. Code § 17-6-21(c)',
  CALENDAR_2026,
  'The deadline for persons who do not wish to accept nomination in a primary is 71 days before the date of the election. [§ 17-6-21(c)]',
  '2025-01-01',
);
const GENERAL_WITHDRAWAL_71 = cite(
  'Ala. Code § 17-6-21(c)',
  CALENDAR_2026,
  'The last day candidates can withdraw their name from ballot is 71 days before the date of the election. [§ 17-6-21(c)]',
  '2025-01-01',
);
/** The declaration is due 116 days before the primary; the calendars leave it there (2024: a holiday). */
const DECLARATION_DAYS_BEFORE = 116;

const INDEPENDENT_PETITION = cite(
  "Code of Ala. 1975, § 17-9-3(a)(3), as the Secretary of State's 2026 Administrative Calendar states it",
  CALENDAR_2026,
  'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. [§ 17-9-3(a)(3)]',
);
const INDEPENDENT_SIGNATURES = cite(
  "Code of Ala. 1975, § 17-9-3(a)(3), as the Secretary of State's 2026 Candidate Filing Guide states it",
  FILING_GUIDE_2026,
  'The number of signatures on the petition must equal or exceed at least three (3) percent of the qualified electors who cast ballots for the office of Governor in the last general election in the statewide, county, district, or other political subdivision for which they are seeking ballot access.',
);
const INDEPENDENT_NO_FEE = cite(
  "Code of Ala. 1975, § 17-9-3(a)(3), as the Secretary of State's 2026 Candidate Filing Guide states it",
  FILING_GUIDE_2026,
  'No qualifying fee is required.',
);

const COUNTY_CANVASS = cite(
  "Code of Ala. 1975, § 17-12-15, as the Secretary of State's 2026 Administrative Calendar states it",
  CALENDAR_2026,
  'The county canvassing board must make in writing a public declaration of results by noon on the second Friday after the election. (§ 17-12-15)',
);
/** The second Friday after a Tuesday election is ten days after it. */
const CANVASS_DAYS_AFTER = 10;

/** The political parties whose county primaries the published calendars and certifications show. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`al counties: no rules for ${String(year)}`);
  }
}

function assertSchedule(id: string): void {
  if (id !== AL_COUNTY_PARTISAN && id !== AL_COUNTY_PRESIDENTIAL_QUADRENNIAL) {
    throw new RangeError(`al counties: unknown schedule ${id}`);
  }
}

/** Whether the track set is the circuit officers'; throws for an id this part does not export. */
function isCircuit(id: string): boolean {
  if (id !== AL_COUNTY_PARTISAN && id !== AL_COUNTY_CIRCUIT) {
    throw new RangeError(`al counties: unknown track set ${id}`);
  }
  return id === AL_COUNTY_CIRCUIT;
}

function presidentialYear(year: number): boolean {
  return year % 4 === 0;
}

/** The primary of an even year and the citation of its date (§ 17-13-3(a) and (b)). */
function primary(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  const from2025 = year >= 2025;
  if (presidentialYear(year)) {
    return {
      date: nthWeekdayOfMonth(year, 3, TUESDAY, 1),
      citation: from2025 ? PRESIDENTIAL_PRIMARY_2025 : PRESIDENTIAL_PRIMARY_2019,
    };
  }
  if (from2025) {
    // The Tuesday in May before Memorial Day, the last Monday in May: six days before it.
    return {
      date: daysBefore(nthWeekdayOfMonth(year, 5, MONDAY, -1), 6),
      citation: OFF_YEAR_PRIMARY_2025,
    };
  }
  return { date: nthWeekdayOfMonth(year, 5, TUESDAY, 4), citation: OFF_YEAR_PRIMARY_2019 };
}

/** The runoff and its citation: six weeks after the 2024 primary, four weeks otherwise. */
function runoff(
  year: number,
  primaryDate: IsoDate,
): { readonly date: IsoDate; readonly citation: Citation } {
  if (year === 2024) {
    return { date: addDays(primaryDate, 42), citation: RUNOFF_2024 };
  }
  return { date: addDays(primaryDate, 28), citation: year >= 2025 ? RUNOFF_2025 : RUNOFF_2019 };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertSchedule(office.schedule);
  if (year % 2 !== 0) {
    return [];
  }
  if (office.schedule === AL_COUNTY_PRESIDENTIAL_QUADRENNIAL && !presidentialYear(year)) {
    return [];
  }
  const first = primary(year);
  const second = runoff(year, first.date);
  const byParty = (date: IsoDate, kind: 'primary' | 'primary_runoff', citation: Citation) =>
    PRIMARY_PARTIES.map((party): ContestOut => ({
      date,
      kind,
      party,
      dateCitation: citation,
      electsOutright: false,
    }));
  return [
    ...byParty(first.date, 'primary', first.citation),
    ...byParty(second.date, 'primary_runoff', second.citation),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

const NO_TRACK_FIELDS = {
  petitionOpens: null,
  petitionDue: null,
  alternatives: [],
  withdrawalDeadline: null,
} as const;

/**
 * The declaration of candidacy with the county party chairman (a circuit office: the state party
 * chairman), by 5 p.m. 116 days before the primary (§ 17-13-5(a)). The opening of qualifying and the
 * qualifying fee are each party's: no section read sets them, so both are null.
 */
function partyPrimaryTrack(primaryDate: IsoDate, circuit: boolean): TrackOut {
  const year = Number(primaryDate.slice(0, 4));
  return {
    ...NO_TRACK_FIELDS,
    track: 'party_primary',
    opensOn: openingNotSet(DECLARATION, '2026-12-24', [DECLARATION.citation]),
    closesOn: computed(daysBefore(primaryDate, DECLARATION_DAYS_BEFORE), DECLARATION),
    closesTime: computed('17:00', DECLARATION),
    fee: null,
    signatures: computed({ kind: 'none' } as const, DECLARATION),
    whereToFile: computed(
      circuit ? 'The state party chairman' : 'The county party chairman',
      DECLARATION,
    ),
    withdrawalDeadline:
      year <= 2024
        ? computed(daysBefore(primaryDate, 76), PRIMARY_WITHDRAWAL_76)
        : computed(daysBefore(primaryDate, 71), PRIMARY_WITHDRAWAL_71),
  };
}

/**
 * The independent candidate's petition, filed with the judge of probate (a circuit office: the
 * Secretary of State) by 5 p.m. on the day of the primary (§ 17-9-3(a)(3)), signed by three percent
 * of the votes for Governor in the county or circuit.
 */
function independentTrack(primaryDate: IsoDate, generalDate: IsoDate, circuit: boolean): TrackOut {
  const due = computed(primaryDate, INDEPENDENT_PETITION);
  const year = Number(generalDate.slice(0, 4));
  return {
    ...NO_TRACK_FIELDS,
    track: 'independent',
    opensOn: openingNotSet(INDEPENDENT_PETITION, '2026-12-24', [INDEPENDENT_PETITION.citation]),
    closesOn: due,
    closesTime: computed('17:00', INDEPENDENT_PETITION),
    petitionDue: due,
    fee: computed({ kind: 'none' } as const, INDEPENDENT_NO_FEE),
    signatures: computed(
      { kind: 'percent_of_votes', percent: 3, base: 'last_governor' } as const,
      INDEPENDENT_SIGNATURES,
    ),
    whereToFile: computed(
      circuit ? 'The Secretary of State' : 'The judge of probate of the county',
      INDEPENDENT_PETITION,
    ),
    withdrawalDeadline:
      year >= 2025 ? computed(daysBefore(generalDate, 71), GENERAL_WITHDRAWAL_71) : null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  const circuit = isCircuit(office.trackSet);
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const primaryDate = primary(year).date;
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(primaryDate, circuit)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(primaryDate, contest.date, circuit)];
  }
  // A runoff takes no filing.
  return [];
}

/**
 * The county canvassing board's declaration of the general election's results (§ 17-12-15). A
 * circuit office's result is the state's to declare, by a section not read: null.
 */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertSchedule(office.schedule);
  if (isCircuit(office.trackSet) || contest.kind !== 'general') {
    return null;
  }
  return computed(addDays(contest.date, CANVASS_DAYS_AFTER), COUNTY_CANVASS);
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchors and
// form kinds. An independent candidate's petition is the filing itself, due when the track closes.
// The campaign committee is due within five days of becoming a candidate, a date no track carries,
// so the plan has no register_committee step.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function runPlanFor(filer: 'party_primary' | 'independent'): RunPlanTemplate {
  const independent = filer === 'independent';
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], independent ? null : note(DECLARATION)),
      independent
        ? step(
            'collect_signatures',
            'signatures',
            'closes_on',
            ['petition'],
            note(INDEPENDENT_PETITION),
          )
        : step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: every type the fragment gives an office. */
export const AL_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'sheriff',
  'district-attorney',
  'county-assessor',
  'county-treasurer',
  'county-row-other',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(AL_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const alCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [AL_COUNTY_PARTISAN, AL_COUNTY_PRESIDENTIAL_QUADRENNIAL],
  trackSets: [AL_COUNTY_PARTISAN, AL_COUNTY_CIRCUIT],
  runPlanOfficeTypes: AL_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
