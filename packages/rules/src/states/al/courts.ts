// Alabama's courts (D-950): the Supreme Court, the Court of Civil Appeals and the Court of Criminal
// Appeals, elected statewide; the circuit judges, elected by judicial circuit; and the district and
// probate judges, elected by county. Every one is nominated at a party primary or by an independent's
// petition and elected at the November general election (Ala. Code §§ 12-2-1, 12-13-30, 17-13-3);
// Alabama holds no retention election. A party's candidate files the declaration of candidacy with
// the party's state chairman (a state office, which takes in circuit and district judges) or county
// chairman (the probate judge, a county office) by 5 p.m. on the 116th day before the primary
// (§ 17-13-5(a)); an independent files the petition with the Secretary of State or the judge of
// probate by 5 p.m. on the day of the primary (§ 17-9-3(a)(3)). The dates are cited to the
// Secretary of State's calendars and election chart, which name the sections.
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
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

/** The primary, its runoff and the general election of every elected judge. */
export const AL_COURT_JUDICIAL = 'al_court_judicial';
/** A state office: the appellate courts and the circuit and district courts. */
export const AL_COURT_STATE = 'al_court_state';
/** A county office: the judge of probate. */
export const AL_COURT_COUNTY = 'al_court_county';

/** The office types this part answers the run plan of. */
export const AL_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

const STATE = 'AL';

/** The first contest date the part serves: the earliest calendar its fixtures reproduce is 2022's. */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
/** The last year the part answers; a later year is a RangeError, which the pipeline reads as none. */
const LAST_SERVED_YEAR = 2100;

/**
 * The parties whose primaries nominate: the Secretary of State certifies the Democratic and the
 * Republican Parties' primary candidates.
 */
export const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

const SOS = 'https://www.sos.alabama.gov/sites/default/files';
const CHART = `${SOS}/election-data/Alabama%20Election%20Chart%202026-2036%208.7.2026.pdf`;
const CALENDAR_2022 = `${SOS}/Admin%20Calendar%20-2022%20-%2020220603.pdf`;
const CALENDAR_2024 = `${SOS}/election-2024/2024AdminCalendar.pdf`;
const CALENDAR_2026 = `${SOS}/election-2026/AdminCalendar%20-2026.pdf`;
const GUIDE_2026 = `${SOS}/election-2026/2026CandidateFilingGuide.pdf`;
const CODE = 'https://alison.legislature.state.al.us/code-of-alabama?section=';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

// --- the election days (Ala. Code § 17-13-3) ---

/** The day Act 2025-283's text of § 17-13-3(a) took effect. */
const MEMORIAL_DAY_TEXT_FROM: IsoDate = '2025-04-24';

/** The May primary from 2025: the Tuesday before Memorial Day. */
const PRIMARY_DAY = cite(
  'Ala. Code § 17-13-3(a)',
  `${CODE}17-13-3`,
  'Except as otherwise provided in subsections (b) and (d), primary elections held at the expense of the state or counties shall be held on the Tuesday in May preceding Memorial Day.',
  MEMORIAL_DAY_TEXT_FROM,
);
/** The May primary before 2025 (the fourth Tuesday in May), as the 2022 calendar publishes it. */
const PRIMARY_DAY_TO_2024 = cite(
  'Ala. Code § 17-13-3(a) (Act 2019-318)',
  CALENDAR_2022,
  'Alabama Statewide Primary Election - May 24, 2022',
  FIRST_SERVED_DATE,
  '2025-04-23',
);
const PRESIDENTIAL_PRIMARY_DAY = cite(
  'Ala. Code § 17-13-3(b)',
  `${CODE}17-13-3`,
  'In years in which a presidential primary is conducted, the primary election shall be the first Tuesday in March.',
);
const RUNOFF_DAY = cite(
  'Ala. Code § 17-13-3(a)',
  `${CODE}17-13-3`,
  'When necessary, as provided in this chapter, a second or runoff primary election shall be held on the fourth Tuesday following the primary election.',
);
/** 2024's runoff, six weeks after the March primary, as that year's calendar publishes it. */
const RUNOFF_DAY_2024 = cite(
  'Secretary of State, 2024 Administrative Calendar',
  CALENDAR_2024,
  'Primary Runoff Election - April 16, 2024',
  '2024-01-01',
  '2024-12-31',
);
const GENERAL_DAY = cite(
  'Secretary of State, Alabama Election Cycle Calendar',
  CHART,
  'General Election is held 1st Tuesday after the 1st Monday in November.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`AL courts: no rules for ${String(year)}`);
  }
}

/** A presidential preference primary is held in every fourth year (§ 17-13-3(b)). */
function presidentialYear(year: number): boolean {
  return year % 4 === 0;
}

/**
 * The primary: the first Tuesday in March in a presidential year (§ 17-13-3(b)); else, from 2025,
 * the Tuesday in May before Memorial Day, the last Monday in May, and before 2025 the fourth
 * Tuesday in May (§ 17-13-3(a)).
 */
export function primaryOf(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  if (presidentialYear(year)) {
    return { date: nthWeekdayOfMonth(year, 3, TUESDAY, 1), citation: PRESIDENTIAL_PRIMARY_DAY };
  }
  if (year < 2025) {
    return { date: nthWeekdayOfMonth(year, 5, TUESDAY, 4), citation: PRIMARY_DAY_TO_2024 };
  }
  return { date: daysBefore(nthWeekdayOfMonth(year, 5, MONDAY, -1), 6), citation: PRIMARY_DAY };
}

export function primaryDay(year: number): IsoDate {
  return primaryOf(year).date;
}

/** The runoff: the fourth Tuesday after the primary; 2024's was the sixth, as its calendar shows. */
export function runoffDay(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  const primary = primaryDay(year);
  if (year === 2024) {
    return { date: addDays(primary, 42), citation: RUNOFF_DAY_2024 };
  }
  return { date: addDays(primary, 28), citation: RUNOFF_DAY };
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/**
 * The year's contests: each party's primary and runoff, and the general election. Which seats of a
 * court are filled in a year follows each judge's term: the template's stagger groups give the
 * appellate courts' and the probate judges' years; the circuit and district judges' are not known.
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (office.schedule !== AL_COURT_JUDICIAL) {
    throw new RangeError(`AL courts: unknown schedule ${office.schedule}`);
  }
  if (year % 2 !== 0) {
    return [];
  }
  const primary = primaryOf(year);
  const runoff = runoffDay(year);
  return [
    ...PRIMARY_PARTIES.map((party) => contest(primary.date, 'primary', party, primary.citation)),
    ...PRIMARY_PARTIES.map((party) =>
      contest(runoff.date, 'primary_runoff', party, runoff.citation),
    ),
    contest(novemberElectionDay(year), 'general', null, GENERAL_DAY),
  ];
}

// --- the declaration of candidacy (party_primary) ---

const DECLARATION = cite(
  'Ala. Code § 17-13-5(a)',
  CALENDAR_2026,
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)]',
);
/** The 2024 calendar's statement, which sets the deadline on a state holiday it does not move. */
export const DECLARATION_2024 = cite(
  'Ala. Code § 17-13-5(a)',
  CALENDAR_2024,
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5PM; 116 days before the election. [§ 17-13-5(a)]',
);
const DECLINE_76 = cite(
  'Ala. Code § 17-6-21(c)',
  CALENDAR_2024,
  'The deadline for persons who do not wish to accept nomination in a primary is 76 days before the date of the election. [§ 17-6-21(c)]',
  FIRST_SERVED_DATE,
  '2024-12-31',
);
const DECLINE_71 = cite(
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

const FIVE_PM = '17:00';
const STATE_CHAIRMAN = 'the state party chairman';
const COUNTY_CHAIRMAN = 'the county party chairman';

function countyOffice(office: OfficeRef): boolean {
  return office.trackSet === AL_COURT_COUNTY;
}

/** The last day to decline the nomination: 76 days before the primary to 2024, 71 from 2026. */
function declineDeadline(primary: IsoDate): Computed<IsoDate> {
  return Number(primary.slice(0, 4)) <= 2024
    ? { value: daysBefore(primary, 76), citation: DECLINE_76 }
    : { value: daysBefore(primary, 71), citation: DECLINE_71 };
}

function partyPrimaryTrack(office: OfficeRef, primary: IsoDate): TrackOut {
  // The 116th day before the primary is left where it falls: the 2024 calendar keeps it on
  // Veterans Day observed (Friday, November 10, 2023), a state holiday.
  const closes = { value: daysBefore(primary, 116), citation: DECLARATION };
  return {
    track: 'party_primary',
    opensOn: openingNotSet(DECLARATION, '2026-12-24', [DECLARATION.citation]),
    closesOn: closes,
    closesTime: { value: FIVE_PM, citation: DECLARATION },
    petitionOpens: null,
    petitionDue: null,
    // The qualifying fee is the party's to set; no read source states it.
    fee: null,
    signatures: { value: { kind: 'none' }, citation: DECLARATION },
    alternatives: [],
    whereToFile: {
      value: countyOffice(office) ? COUNTY_CHAIRMAN : STATE_CHAIRMAN,
      citation: DECLARATION,
    },
    withdrawalDeadline: declineDeadline(primary),
  };
}

// --- the independent's petition ---

const PETITION_DUE = cite(
  'Ala. Code § 17-9-3(a)(3)',
  CALENDAR_2026,
  'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. [§ 17-9-3(a)(3)]',
);
const PETITION_WHERE = cite(
  'Ala. Code § 17-9-3(a)(3)',
  GUIDE_2026,
  'The petition must be submitted to the Secretary of State, if seeking a state or federal office, or to the probate judge for a county office.',
);
const NO_FEE = cite('Ala. Code § 17-9-3', GUIDE_2026, 'No qualifying fee is required.');
const THREE_PERCENT = cite(
  'Ala. Code § 17-9-3(a)(3)',
  GUIDE_2026,
  'The number of signatures on the petition must equal or exceed at least three (3) percent of the qualified electors who cast ballots for the office of Governor in the last general election in the statewide, county, district, or other political subdivision for which they are seeking ballot access.',
);

const SECRETARY = 'the Secretary of State';
const PROBATE_JUDGE = 'the judge of probate';

function independentTrack(office: OfficeRef, election: IsoDate): TrackOut {
  const due = { value: primaryDay(Number(election.slice(0, 4))), citation: PETITION_DUE };
  return {
    track: 'independent',
    opensOn: openingNotSet(PETITION_DUE, '2026-12-24', [PETITION_DUE.citation]),
    closesOn: due,
    closesTime: { value: FIVE_PM, citation: PETITION_DUE },
    petitionOpens: null,
    petitionDue: due,
    fee: { value: { kind: 'none' }, citation: NO_FEE },
    signatures: {
      value: { kind: 'percent_of_votes', percent: 3, base: 'last_governor' },
      citation: THREE_PERCENT,
    },
    alternatives: [],
    whereToFile: {
      value: countyOffice(office) ? PROBATE_JUDGE : SECRETARY,
      citation: PETITION_WHERE,
    },
    withdrawalDeadline:
      Number(election.slice(0, 4)) >= 2025
        ? { value: daysBefore(election, 71), citation: GENERAL_WITHDRAWAL_71 }
        : null,
  };
}

function assertTrackSet(office: OfficeRef): void {
  if (office.trackSet !== AL_COURT_STATE && office.trackSet !== AL_COURT_COUNTY) {
    throw new RangeError(`AL courts: unknown track set ${office.trackSet}`);
  }
}

function filingTracks(office: OfficeRef, contestRef: ContestRef): readonly TrackOut[] {
  assertTrackSet(office);
  if (contestRef.date < FIRST_SERVED_DATE) {
    return [];
  }
  switch (contestRef.kind) {
    case 'primary':
      return [partyPrimaryTrack(office, contestRef.date)];
    case 'general':
      return [independentTrack(office, contestRef.date)];
    // The runoff takes no new filing; the part gives no retention or special contest.
    case 'primary_runoff':
    case 'general_runoff':
    case 'retention':
    case 'special':
      return [];
  }
}

// --- certification of the general election ---

const STATE_CANVASS = cite(
  'Ala. Code § 17-12-17',
  CALENDAR_2026,
  'The last day for the Governor, Secretary of State, and Attorney General to canvass election returns required by law to be sent to Secretary of State is within 22 days after the election. (§ 17-12-17)',
);
const COUNTY_DECLARATION = cite(
  'Ala. Code § 17-12-15',
  CALENDAR_2026,
  'The county canvassing board must make in writing a public declaration of results by noon on the second Friday after the election. (§ 17-12-15)',
);

/**
 * A state office's general election is canvassed by the 22nd day after it (§ 17-12-17); a county
 * office's results are declared by the county canvassing board on the second Friday after it
 * (§ 17-12-15). The party committees canvass the primaries on no day a read source fixes.
 */
function certificationDate(office: OfficeRef, contestRef: ContestRef): Computed<IsoDate> | null {
  assertTrackSet(office);
  if (contestRef.kind !== 'general' || contestRef.date < FIRST_SERVED_DATE) {
    return null;
  }
  if (countyOffice(office)) {
    return {
      value: addDays(firstWeekdayAfter(contestRef.date, FRIDAY), 7),
      citation: COUNTY_DECLARATION,
    };
  }
  return { value: addDays(contestRef.date, 22), citation: STATE_CANVASS };
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const LICENSED = cite(
  'Ala. Code § 12-10B-2(a)',
  `${CODE}12-10B-2`,
  'All supreme court justices, judges of the appellate courts, circuit court judges, and district court judges must be licensed attorneys.',
);
const BY_PETITION = cite(
  'Ala. Code § 17-9-3(a)(3)',
  GUIDE_2026,
  'Those not qualifying through a political party may obtain ballot access by submitting a petition on or before 5 PM on the date of the statewide primary election.',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The seven generic steps in the generic order with their generic `when`, anchor and form kinds. */
function steps(notes: StepNotes): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: notes[id] ?? null,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

function template(notes: StepNotes): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: FIRST_SERVED_DATE,
    steps: steps(notes),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A null eligibility leaves the generic step's own text. */
function eligibilityNote(eligibility: Citation | null): StepNotes {
  return eligibility === null ? {} : { check_eligibility: note(eligibility) };
}

function declarationPlan(eligibility: Citation | null): RunPlanTemplate {
  return template({
    ...eligibilityNote(eligibility),
    choose_ballot_line: note(DECLARATION),
    prepare_declaration: note(DECLARATION),
    file_paperwork: note(DECLARATION),
  });
}

function petitionPlan(eligibility: Citation | null): RunPlanTemplate {
  return template({
    ...eligibilityNote(eligibility),
    choose_ballot_line: note(BY_PETITION),
    collect_signatures: note(THREE_PERCENT),
    prepare_declaration: note(PETITION_DUE),
    pay_filing_fee: note(NO_FEE),
    file_paperwork: note(PETITION_WHERE),
  });
}

const PLANS: Readonly<
  Record<string, { readonly declaration: RunPlanTemplate; readonly petition: RunPlanTemplate }>
> = {
  'state-appellate-judge': {
    declaration: declarationPlan(LICENSED),
    petition: petitionPlan(LICENSED),
  },
  // A circuit or district judge must be a licensed attorney (§ 12-10B-2); a judge of probate need
  // not be (§ 12-13-31): one plan serves both, so it names neither rule.
  'trial-judge': {
    declaration: declarationPlan(null),
    petition: petitionPlan(null),
  },
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  const plans = PLANS[officeTypeId];
  if (plans === undefined || on < FIRST_SERVED_DATE) {
    return null;
  }
  if (track === 'party_primary' || track === null) {
    return plans.declaration;
  }
  return track === 'independent' ? plans.petition : null;
}

export const alCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [AL_COURT_JUDICIAL],
  trackSets: [AL_COURT_STATE, AL_COURT_COUNTY],
  runPlanOfficeTypes: AL_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  // Nothing the part gives moves for a holiday: the declaration's day falls where it falls and the
  // petition is due on the primary.
  filingTracks: ({ office, contest: contestRef }) => filingTracks(office, contestRef),
  certificationDate: ({ office, contest: contestRef }) => certificationDate(office, contestRef),
  runPlan,
};
