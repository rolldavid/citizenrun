// Vermont's courts family part (D-950): the contests, filing tracks and run plans of the judicial
// offices the voters elect, as the courts fragment writes them. The assistant judges and the probate
// judge of each county are county officers (17 V.S.A. § 2103(10)) elected for four years (Vt.
// Const. ch. II, §§ 50, 51) on the cycle of the 2022 and 2026 official returns: major party
// candidates file primary petitions with the county clerk (17 V.S.A. §§ 2355 to 2357, 2361),
// independent candidates a statement of nomination with the Secretary of State (§§ 2401, 2402).
// The justices of the peace of each town and city are elected every two years at the general
// election (Vt. Const. ch. II, §§ 43, 52; 4 V.S.A. § 491) with no primary (17 V.S.A. § 2351): a
// party nominates them by town caucus or town committee (§ 2413), so no candidate's paper is filed
// for a party's nomination, and an independent files a statement of nomination with the town clerk
// (§§ 2401(a), 2402(d)(1)(B)). A last filing day on a Saturday, Sunday or legal holiday moves to the
// next day that is not one (§ 2103(13)). The Supreme Court and the other courts are appointed and
// continued in office by the General Assembly (ch. II, §§ 32 to 34): no part of this file serves them.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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

/** The schedule of the assistant judges and the probate judges. */
export const VT_COURT_FOUR_YEAR = 'vt_court_four_year';
/** The schedule, and the track set, of the justices of the peace. */
export const VT_COURT_JP = 'vt_court_jp';
/** The track set of the assistant judges and the probate judges. */
export const VT_COURT_PARTISAN = 'vt_court_partisan';

const STATE = 'VT';
const STATUTES = 'https://legislature.vermont.gov/statutes/section/';
const CONSTITUTION =
  'https://legislature.vermont.gov/statutes/constitution-of-the-state-of-vermont/';
const ACT_70_OF_2025 =
  'https://legislature.vermont.gov/Documents/2026/Docs/ACTS/ACT070/ACT070%20As%20Enacted.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** A general election year of the four-year offices (the 2026 official returns list both). */
const FOUR_YEAR_ANCHOR = 2026;
const SERVED_FROM: IsoDate = '2022-01-01';
/** 2025, No. 70 took effect on passage, signed on 25 June 2025 (its Sec. 40). */
const ACT_70_FROM: IsoDate = '2025-06-25';

/** <title> V.S.A. § <section> of chapter <chapter>, as the Vermont Statutes Online addresses it. */
function statute(title: string, chapter: string, section: string): string {
  return `${STATUTES}${title}/${chapter}/${section}`;
}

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

// --- the election dates ---

const PRIMARY_DAY = cite(
  '17 V.S.A. § 2351',
  statute('17', '049', '02351'),
  'A primary election shall be held on the second Tuesday in August in each even-numbered year for the nomination of candidates of major political parties for all offices to be voted for at the succeeding general election, except candidates for President and Vice President of the United States, their electors, and justices of the peace.',
);
const GENERAL_DAY = cite(
  '17 V.S.A. § 2103(15)',
  statute('17', '041', '02103'),
  '“General election” means the election held on the first Tuesday after the first Monday in November, in even-numbered years.',
);
const INDEPENDENT_WITHDRAWAL = cite(
  '17 V.S.A. § 2412(a)(1)',
  statute('17', '049', '02412'),
  'A candidate who has been validly nominated by one of the methods prescribed in this chapter shall have a right to withdraw his or her candidacy up until 5:00 p.m. on the tenth day following the primary by filing a written notice of withdrawal with the town clerk in the case of a candidate for justice of the peace, and with the Secretary of State in the case of all other offices.',
);
const BIENNIAL = cite(
  'Vt. Const. ch. II, § 43',
  CONSTITUTION,
  'The Governor, Lieutenant-Governor, Treasurer, Secretary of State, Auditor of Accounts, Senators, Town Representatives, Assistant Judges of the County Court, Sheriffs, High Bailiffs, State’s Attorneys, Judges of Probate and Justices of the Peace, shall be elected biennially on the first Tuesday next after the first Monday of November, beginning in A.D. 1914.',
);

/**
 * The major parties whose primaries each year's official canvass reports (2022, 2024) or the
 * Secretary of State's turnout report by party (2026); a later year takes 2026's until its own
 * report is published.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'progressive', 'republican']],
  [2024, ['democratic', 'progressive', 'republican']],
  [2026, ['democratic', 'progressive', 'republican']],
]);
const LAST_REPORTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_REPORTED_YEAR)) ?? [];
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`vt courts: no rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The second Tuesday in August (17 V.S.A. § 2351). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

function general(year: number, citation: Citation): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: citation,
    electsOutright: false,
  };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (office.schedule === VT_COURT_JP) {
    // Elected biennially at the general election; § 2351 holds no primary for them.
    return [general(year, BIENNIAL)];
  }
  if (office.schedule !== VT_COURT_FOUR_YEAR) {
    throw new RangeError(`vt courts: unknown schedule ${office.schedule}`);
  }
  if ((year - FOUR_YEAR_ANCHOR) % 4 !== 0) {
    return [];
  }
  const primary = primaryDate(year);
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    general(year, GENERAL_DAY),
  ];
}

// --- the papers ---

const PRIMARY_PETITION_WINDOW = cite(
  '17 V.S.A. § 2356(a)',
  statute('17', '049', '02356'),
  'Primary petitions for major party candidates shall be filed not earlier than the fourth Monday in April and not later than 5:00 p.m. on the fourth Thursday after the first Monday in May preceding the primary election prescribed by section 2351 of this chapter',
);
const PRIMARY_PETITION_DUE = cite(
  '17 V.S.A. §§ 2356(a), 2103(13)',
  statute('17', '049', '02356'),
  PRIMARY_PETITION_WINDOW.quote,
);
const PRIMARY_SIGNATURES = cite(
  '17 V.S.A. § 2355(2)',
  statute('17', '049', '02355'),
  'The number of signatures on primary petitions shall be not less than: (1) for State and congressional officers, 500; (2) for county officers or State senator, 100; and (3) for Representative to the General Assembly, 50.',
);
const PRIMARY_WHERE = cite(
  '17 V.S.A. § 2357(a)(2)',
  statute('17', '049', '02357'),
  'Primary petitions and consent forms shall be filed as follows: (1) For State and congressional officers, with the Secretary of State; (2) For county officers with the county clerk;',
);

const INDEPENDENT_WINDOW = cite(
  '17 V.S.A. § 2402(d)(1)(C)',
  statute('17', '049', '02402'),
  'in the case of any other independent candidate, not earlier than the fourth Monday in April and not later than 5:00 p.m. on the Thursday preceding the primary election prescribed by section 2351 of this chapter',
);
const INDEPENDENT_DUE = cite(
  '17 V.S.A. §§ 2402(d)(1)(C), 2103(13)',
  statute('17', '049', '02402'),
  INDEPENDENT_WINDOW.quote,
);
const INDEPENDENT_SIGNATURES = cite(
  '17 V.S.A. § 2402(b)(1)(C)',
  statute('17', '049', '02402'),
  'To constitute a valid nomination, a statement shall contain signatures of voters qualified to vote in an election for the office in question, equal in number to at least: (A) for presidential and vice presidential offices, 1,000; (B) for State and congressional offices, 500; (C) for county officers or State Senators, 100;',
);
const INDEPENDENT_WHERE = cite(
  '17 V.S.A. § 2401(a)',
  statute('17', '049', '02401'),
  'A person may be nominated and have the person’s name printed on the general election ballot for any office by filing a consent similar in form to the consent prescribed by section 2361 of this title and a statement of nomination with the Secretary of State.',
);

/** The justice of the peace's statement opens with every other independent's (§ 2402(d)(1)(B)). */
const JP_WINDOW = cite(
  '17 V.S.A. § 2402(d)(1)(B)',
  statute('17', '049', '02402'),
  'in the case of nomination for justice of the peace, not earlier than the fourth Monday in April and not later than 5:00 p.m. on the third Monday in July before each primary election',
  ACT_70_FROM,
);
/**
 * The last day of a justice of the peace's statement, by the text in force on the contest's day:
 * the third day after the primary until 2025, No. 70, § 26 made it the third Monday in July before
 * the primary. The session law prints the struck words and the words it enacts side by side.
 */
type JpDue = { readonly due: (year: number) => IsoDate; readonly citation: Citation };
const JP_DUE: readonly Versioned<JpDue>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: '2025-06-24',
    rule: {
      due: (year) => addDays(primaryDate(year), 3),
      citation: cite(
        '17 V.S.A. §§ 2402(d)(1)(B) (before 2025, No. 70, § 26), 2103(13)',
        ACT_70_OF_2025,
        'in the case of nomination for justice of the peace, not earlier than the fourth Monday in April and not later than 5:00 p.m. on the third day following the Monday in July before each primary election',
        SERVED_FROM,
        '2025-06-24',
      ),
    },
  },
  {
    validFrom: ACT_70_FROM,
    validTo: null,
    rule: {
      due: (year) => nthWeekdayOfMonth(year, 7, MONDAY, 3),
      citation: cite(
        '17 V.S.A. §§ 2402(d)(1)(B), 2103(13)',
        statute('17', '049', '02402'),
        JP_WINDOW.quote,
        ACT_70_FROM,
      ),
    },
  },
];
/** "The lesser of" is the stated number, with the whole clause quoted. */
const JP_SIGNATURES = cite(
  '17 V.S.A. § 2402(b)(1)(E)',
  statute('17', '049', '02402'),
  'for justice of the peace, 30 or one percent of the legal voters of the municipality, whichever is less.',
);
const JP_WHERE = cite(
  '17 V.S.A. § 2401(a)',
  statute('17', '049', '02401'),
  'In the case of a nomination for justice of the peace, the consent form and statement of nomination shall be filed with the town clerk.',
);

/** `date`, moved past a Saturday, Sunday or legal holiday (17 V.S.A. § 2103(13)). */
function lastFilingDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(yearOf(date)));
}

/** The fourth Monday in April: the first filing day of every track of the part. */
function firstFilingDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 4, MONDAY, 4);
}

/** The fourth Thursday after the first Monday in May (17 V.S.A. § 2356(a)). */
function primaryPetitionDay(year: number): IsoDate {
  const firstMonday = nthWeekdayOfMonth(year, 5, MONDAY, 1);
  return addDays(firstWeekdayAfter(firstMonday, THURSDAY), 21);
}

type TrackFields = Pick<
  TrackOut,
  'track' | 'opensOn' | 'closesOn' | 'closesTime' | 'petitionDue' | 'signatures' | 'whereToFile'
> & {
  readonly withdrawalDeadline?: TrackOut['withdrawalDeadline'];
};

function track(fields: TrackFields): TrackOut {
  return {
    withdrawalDeadline: null,
    ...fields,
    // No section read sets a day before which signatures may not be gathered; nomination is by petition and consent without a fee.
    petitionOpens: null,
    fee: computed({ kind: 'none' }, fields.whereToFile?.citation ?? fields.closesOn.citation),
    alternatives: [],
  };
}

function partyPrimaryTrack(year: number, holidays: StateHolidays): TrackOut {
  const due = computed(lastFilingDay(primaryPetitionDay(year), holidays), PRIMARY_PETITION_DUE);
  return track({
    track: 'party_primary',
    opensOn: computed(firstFilingDay(year), PRIMARY_PETITION_WINDOW),
    closesOn: due,
    closesTime: computed('17:00', PRIMARY_PETITION_WINDOW),
    petitionDue: due,
    signatures: computed({ kind: 'fixed', count: 100 }, PRIMARY_SIGNATURES),
    whereToFile: computed('the county clerk', PRIMARY_WHERE),
  });
}

function independentTrack(year: number, holidays: StateHolidays): TrackOut {
  const due = computed(lastFilingDay(addDays(primaryDate(year), -5), holidays), INDEPENDENT_DUE);
  return track({
    track: 'independent',
    opensOn: computed(firstFilingDay(year), INDEPENDENT_WINDOW),
    closesOn: due,
    closesTime: computed('17:00', INDEPENDENT_WINDOW),
    petitionDue: due,
    signatures: computed({ kind: 'fixed', count: 100 }, INDEPENDENT_SIGNATURES),
    whereToFile: computed('the Secretary of State', INDEPENDENT_WHERE),
    withdrawalDeadline: computed(
      lastFilingDay(addDays(primaryDate(year), 10), holidays),
      INDEPENDENT_WITHDRAWAL,
    ),
  });
}

function justiceOfThePeaceTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const { due, citation } = selectVersion(JP_DUE, contest.date);
  const closes = computed(lastFilingDay(due(year), holidays), citation);
  return track({
    track: 'independent',
    opensOn: computed(firstFilingDay(year), citation),
    closesOn: closes,
    closesTime: computed('17:00', citation),
    petitionDue: closes,
    signatures: computed({ kind: 'fixed', count: 30 }, JP_SIGNATURES),
    whereToFile: computed('the town clerk', JP_WHERE),
    withdrawalDeadline: computed(
      lastFilingDay(addDays(primaryDate(year), 10), holidays),
      INDEPENDENT_WITHDRAWAL,
    ),
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertServed(yearOf(contest.date));
  // A county or justice of the peace write-in candidate files nothing (17 V.S.A. § 2370 names only
  // the General Assembly, State and federal offices), so no write-in track is returned.
  if (office.trackSet === VT_COURT_JP) {
    // The party's own nomination is the caucus's (§ 2413): the candidate files no paper for it.
    return contest.kind === 'general' ? [justiceOfThePeaceTrack(contest, holidays)] : [];
  }
  if (office.trackSet !== VT_COURT_PARTISAN) {
    throw new RangeError(`vt courts: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(year, holidays)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(year, holidays)];
  }
  return [];
}

// --- the run plans (PIPE-runplan-format, D-479) ---
// The generic steps in the generic order, each with its generic `when`, anchor and form kinds. One
// office type serves the county judges and the justices of the peace, so the independent plan quotes
// the sections that name both filing offices. No campaign finance registration step: its section was
// not read (no `register_committee`).

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const PRIMARY_NOMINATES = note(PRIMARY_DAY);
const PRIMARY_SIGNERS = note(
  cite(
    '17 V.S.A. § 2354(b)(1)',
    statute('17', '049', '02354'),
    'A voter’s signature shall not be valid unless at the time he or she signs, the voter is registered and qualified to vote for the candidate whose petition he or she signs.',
  ),
);
const PRIMARY_CONSENT = note(
  cite(
    '17 V.S.A. § 2361(c)',
    statute('17', '049', '02361'),
    'The consent shall be filed on or before the day petitions are due. Unless a consent is filed, the candidate’s name shall not be printed on the primary ballot.',
  ),
);
const PRIMARY_FILED = note(
  cite(
    '17 V.S.A. § 2357(b)',
    statute('17', '049', '02357'),
    'The public official designated to accept a petition shall not accept a nominating petition unless a completed and signed consent form is filed at the same time.',
  ),
);
const INDEPENDENT_SIGNERS = note(
  cite(
    '17 V.S.A. § 2402(c)',
    statute('17', '049', '02402'),
    'A statement shall state that each signer is qualified to vote in an election for the office in question and that the voter’s residence is as set forth next to the voter’s name.',
  ),
);
const INDEPENDENT_CONSENT = note(
  cite(
    '17 V.S.A. § 2402(d)(2)',
    statute('17', '049', '02402'),
    'A public official receiving nominations shall not accept a petition unless a completed and signed consent form is filed at the same time.',
  ),
);
const INDEPENDENT_FILED = note(
  cite(
    '17 V.S.A. § 2401(a)',
    statute('17', '049', '02401'),
    'A person may be nominated and have the person’s name printed on the general election ballot for any office by filing a consent similar in form to the consent prescribed by section 2361 of this title and a statement of nomination with the Secretary of State. In the case of a nomination for justice of the peace, the consent form and statement of nomination shall be filed with the town clerk.',
  ),
);
/** A justice of the peace's party nomination is the town caucus's. */
const CAUCUS_NOMINATES = note(
  cite(
    '17 V.S.A. § 2413(a)(1)',
    statute('17', '049', '02413'),
    'The party members in each town, on or before the third Monday in July before each primary election, upon the call of the town committee, may meet in caucus and nominate candidates for justice of the peace.',
  ),
);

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

/** The run plans apply from the first filing day of the earliest cycle the fixtures reproduce. */
const RUN_PLAN_VALID_FROM: IsoDate = SERVED_FROM;

type Filer = 'party_primary' | 'independent' | 'caucus';

function runPlanFor(filer: Filer): RunPlanTemplate {
  const primary = filer === 'party_primary';
  const caucus = filer === 'caucus';
  const pick = (forPrimary: Note | null, forIndependent: Note | null): Note | null =>
    primary ? forPrimary : caucus ? null : forIndependent;
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        primary ? PRIMARY_NOMINATES : caucus ? CAUCUS_NOMINATES : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        pick(PRIMARY_SIGNERS, INDEPENDENT_SIGNERS),
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        pick(PRIMARY_CONSENT, INDEPENDENT_CONSENT),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], pick(PRIMARY_FILED, INDEPENDENT_FILED)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read requires a notarized form or a paid notice of candidacy.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office type whose run plan this part answers. */
export const VT_COURT_RUN_PLAN_TYPES = ['trial-judge'] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(VT_COURT_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  if (filer === 'party_primary' || filer === 'independent') {
    return runPlanFor(filer);
  }
  // No track: a justice of the peace nominated by the party's town caucus.
  return filer === null ? runPlanFor('caucus') : null;
}

export const vtCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [VT_COURT_FOUR_YEAR, VT_COURT_JP],
  trackSets: [VT_COURT_PARTISAN, VT_COURT_JP],
  runPlanOfficeTypes: VT_COURT_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The county canvassing committee meets on the third day after a primary (17 V.S.A. § 2368(2));
  // no section read fixes the day results are final, so none is computed (D-322).
  certificationDate: () => null,
  runPlan,
};
