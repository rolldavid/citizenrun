// Georgia's statewide family part (D-950): the Governor, the Lieutenant Governor, the Secretary of
// State, the Attorney General, the Commissioners of Agriculture, Insurance and Labor, the five seats
// of the Public Service Commission, both chambers of the General Assembly and the state's seats in
// Congress. Every office is partisan and is elected at the November election (§ 21-2-9(a)); each
// party nominates at the general primary on the Tuesday of the twenty-fourth week before it
// (§ 21-2-150). A runoff follows a primary or an election no candidate wins by a majority on the
// twenty-eighth day (§ 21-2-501(a)(1)). The executive officers are elected every fourth year from
// 1986 (Const. art. V, §§ I, III), the General Assembly every even year from 1984 (Const. art. III,
// § II, ¶ V) and the seats in Congress every even year; the commission seats in the years the 2024
// act fixed seat by seat (§ 46-2-1.1), then every sixth year (§ 46-2-1). Party candidates qualify
// in the eleventh week before the primary (§ 21-2-153(c)(1)(A)); independent candidates file a
// notice of candidacy in the thirty-fifth week before the election and a nomination petition from
// the fourth Monday in June to the second Tuesday in July (§ 21-2-132(d)(2), (e)); write-in
// candidates give notice by the Tuesday after the first Monday in September (§ 21-2-133(a)).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'GA';

/** The executive officers: the primary, runoffs and general of every fourth year from 1986. */
export const GA_GUBERNATORIAL = 'ga_gubernatorial';
/** The General Assembly and the seats in Congress: every even year. */
export const GA_BIENNIAL = 'ga_biennial';
/** The Public Service Commission: each seat in the years its act fixes. */
export const GA_PSC = 'ga_psc';
/** A party's qualifying, an independent's notice and petition, and a write-in notice. */
export const GA_PARTISAN = 'ga_partisan';

/** The political parties that held the 2026 general primary. */
export const GA_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const GA_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'insurance-commissioner',
  'labor-commissioner',
  'utility-commission',
  'state-senate',
  'state-house',
] as const;

/** The office types voted upon statewide; every other type of this family is elected by district. */
const STATEWIDE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'insurance-commissioner',
  'labor-commissioner',
  'utility-commission',
  'us-senate',
]);
const GENERAL_ASSEMBLY_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);

/** The 28-day runoff of § 21-2-501(a)(1) holds from 2022 on; earlier years are not served. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const GUBERNATORIAL_FIRST = 1986;
const GUBERNATORIAL_EVERY = 4;
/** The Tuesday of the twenty-fourth week before the November election. */
const PRIMARY_DAYS_BEFORE_GENERAL = 24 * 7;
const RUNOFF_DAYS_AFTER = 28;
/** The Monday and the Friday of the eleventh week before the primary (a Tuesday). */
const QUALIFYING_OPENS_BEFORE_PRIMARY = 11 * 7 + 1;
const QUALIFYING_CLOSES_BEFORE_PRIMARY = 11 * 7 - 3;
/** The Monday and the Friday of the thirty-fifth week before the election (a Tuesday). */
const NOTICE_OPENS_BEFORE_GENERAL = 35 * 7 + 1;
const NOTICE_CLOSES_BEFORE_GENERAL = 35 * 7 - 3;
const CERTIFICATION_DAYS_AFTER = 17;
const NOON = '12:00';
const FEE_PERCENT = 3;
const GENERAL_ASSEMBLY_FEE_CENTS = 40_000;
const RULES_FROM: IsoDate = '2022-01-01';

const DOCS =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library';
/** The Official Code of Georgia Annotated, Title 21, 2023 edition, as the General Assembly publishes it. */
const TITLE_21 = `${DOCS}/t21-(v18)-2023-pdf.pdf`;
/** Its 2025 supplement. */
const TITLE_21_SUPPLEMENT = `${DOCS}/t21-(v18)-pdf.pdf`;
/** Title 46, 2025 edition. */
const TITLE_46 = `${DOCS}/t46-(v34)-2025-pdf.pdf?sfvrsn=48adb3c4_0`;
/** The Constitution of the State of Georgia as the Code prints it. */
const CONSTITUTION = `${DOCS}/2ga-const-(v2)-2016-pdf.pdf?sfvrsn=f5de823e_0`;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom = RULES_FROM,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

const NOVEMBER_ELECTION = cite(
  'O.C.G.A. §§ 21-2-9(a), 21-2-2(15)',
  TITLE_21,
  '(15) “November election” means the general election held on the Tuesday next following the first Monday in November in each even-numbered year.',
);
const GENERAL_PRIMARY = cite(
  'O.C.G.A. § 21-2-150',
  TITLE_21,
  'Whenever any political party holds a primary to nominate candidates for public offices to be filled in the ensuing November election, such primary shall be held on the Tuesday of the twenty-fourth week prior to the November general election in each even-numbered year',
);
const RUNOFF = cite(
  'O.C.G.A. § 21-2-501(a)(1)',
  TITLE_21,
  'Unless such date is postponed by a court order, such runoff shall be held on the twenty-eighth day after the day of holding the preceding general or special primary or general or special election.',
);
const GOVERNOR_ELECTION = cite(
  'Ga. Const. art. V, § I, ¶ II',
  CONSTITUTION,
  'An election for Governor shall take place quadrennially thereafter on said date unless another date be fixed by the General Assembly.',
);
const QUALIFYING = cite(
  'O.C.G.A. § 21-2-153(c)(1)(A)',
  TITLE_21_SUPPLEMENT,
  '(c)(1)(A) In the case of a general state or county primary, the candidates or their agents shall commence qualifying at 9:00 A.M. on the Monday of the eleventh week immediately prior to the state or county primary and shall cease qualifying at 12:00 Noon on the Friday immediately following such Monday, notwithstanding the fact that any such days may be legal holidays.',
);
const QUALIFY_AT_CAPITOL = cite(
  'O.C.G.A. § 21-2-153(c)(1)(A)',
  TITLE_21_SUPPLEMENT,
  'All qualifying for federal and state offices shall be conducted in the state capitol.',
);
const FEES = cite(
  'O.C.G.A. § 21-2-131(a)(2)',
  TITLE_21,
  'Such fee shall be 3 percent of the annual salary of the office if a salaried office, except that the fee for members of the General Assembly shall be $400.00.',
);
const PAUPER_PETITION_PRIMARY = cite(
  'O.C.G.A. § 21-2-153(a.1)(1)',
  TITLE_21_SUPPLEMENT,
  '(1) A qualifying petition of a candidate seeking an office which is voted upon state wide shall be signed by a number of voters equal to one-fourth of 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const PAUPER_PETITION_PRIMARY_OTHER = cite(
  'O.C.G.A. § 21-2-153(a.1)(1)',
  TITLE_21_SUPPLEMENT,
  'A qualifying petition of a candidate for any other office shall be signed by a number of voters equal to 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const PAUPER_PETITION_NOTICE = cite(
  'O.C.G.A. § 21-2-132(h)(1)',
  TITLE_21_SUPPLEMENT,
  '(1) A qualifying petition of a candidate seeking an office which is voted upon state wide shall be signed by a number of voters equal to one-fourth of 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const PAUPER_PETITION_NOTICE_OTHER = cite(
  'O.C.G.A. § 21-2-132(h)(1)',
  TITLE_21_SUPPLEMENT,
  'A qualifying petition of a candidate for any other office shall be signed by a number of voters equal to 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const NOTICE_OF_CANDIDACY = cite(
  'O.C.G.A. § 21-2-132(d)(2)',
  TITLE_21_SUPPLEMENT,
  'the period beginning at 9:00 A.M. on the Monday of the thirty-fifth week immediately prior to the election and ending at 12:00 Noon on the Friday immediately following such Monday, notwithstanding the fact that any such days may be legal holidays, in the case of a general election.',
);
const NOTICE_WITH_SECRETARY = cite(
  'O.C.G.A. § 21-2-132(d)(2)',
  TITLE_21_SUPPLEMENT,
  '(2) Each candidate for United States Senate, United States House of Representatives, or state office, or his or her agent, desiring to have his or her name placed on the election ballot shall file a notice of his or her candidacy, giving his or her name, residence address, and the office he or she is seeking, in the office of the Secretary of State during',
);
const NOMINATION_PETITION = cite(
  'O.C.G.A. § 21-2-132(e)',
  TITLE_21_SUPPLEMENT,
  '(e) Each candidate required to file a notice of candidacy by this Code section shall, no earlier than 9:00 A.M. on the fourth Monday in June immediately prior to the election and no later than 12:00 Noon on the second Tuesday in July immediately prior to the election, file with the same official with whom he or she filed his or her notice of candidacy a nomination petition in the form prescribed in Code Section 21-2-170,',
);
const PETITION_SIGNERS = cite(
  'O.C.G.A. § 21-2-170(b)',
  TITLE_21,
  '(b) A nomination petition of a candidate seeking an office which is voted upon state wide shall be signed by a number of voters equal to 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const PETITION_SIGNERS_OTHER = cite(
  'O.C.G.A. § 21-2-170(b)',
  TITLE_21,
  'A nomination petition of a candidate for any other office shall be signed by a number of voters equal to 5 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const WRITE_IN = cite(
  'O.C.G.A. § 21-2-133(a)',
  TITLE_21,
  '(a) No person elected on a write-in vote shall be eligible to hold office unless notice of his or her intention of candidacy was filed and published no earlier than January 1 and no later than the Tuesday after the first Monday in September prior to the election for county, state, and federal elections;',
);
const WRITE_IN_WITH_SECRETARY = cite(
  'O.C.G.A. § 21-2-133(a)(1)',
  TITLE_21,
  '(1) In a state general or special election, notice shall be filed with the Secretary of State and published in a newspaper of general circulation in the state;',
);
const CERTIFICATION = cite(
  'O.C.G.A. §§ 21-2-499(b), 21-2-14',
  TITLE_21,
  'Not later than 5:00 P.M. on the seventeenth day following the date on which such election was conducted, the Secretary of State shall certify the votes cast for all candidates described in subparagraph (a)(4)(A) of Code Section 21-2-497',
);

/** The 2024 act's special primaries and special elections of 2025 for seats 2 and 3 (§ 46-2-1.1). */
const PSC_SPECIAL_PRIMARY_2025: Computed<IsoDate> = {
  value: '2025-06-17',
  citation: cite(
    'O.C.G.A. § 46-2-1.1(c)',
    TITLE_46,
    '(c) Notwithstanding any other provision of law to the contrary on the timing of special primary elections, for the Public Service Commission District 2 and 3 special elections provided for in subsection (b) of this Code section, a special primary shall be held on the third Tuesday in June, 2025.',
    '2025-01-01',
  ),
};
const PSC_SPECIAL_2025: Computed<IsoDate> = {
  value: '2025-11-04',
  citation: cite(
    'O.C.G.A. § 46-2-1.1(b)(2), (3)',
    TITLE_46,
    '(2) A state-wide special election for Public Service Commission District 2 shall be held on the same day as the 2025 municipal general election, the Tuesday following the first Monday in November, 2025.',
    '2025-01-01',
  ),
};

/** Each commission seat: its first general election under its act, and its special election. */
type CommissionSeat = {
  readonly firstGeneral: number;
  readonly citation: Citation;
  readonly special2025: boolean;
};
const PSC_EVERY = 6;
const PSC_SEATS: ReadonlyMap<string, CommissionSeat> = new Map([
  [
    'public-service-commission-district-1',
    {
      firstGeneral: 2028,
      special2025: false,
      citation: cite(
        'O.C.G.A. §§ 46-2-1.1(b)(1), 46-2-1(d)(2)',
        TITLE_46,
        '(1) A state-wide general election for Public Service Commission District 1 shall be held on the Tuesday following the first Monday in November, 2028.',
      ),
    },
  ],
  [
    'public-service-commission-district-2',
    {
      firstGeneral: 2030,
      special2025: true,
      citation: cite(
        'O.C.G.A. §§ 46-2-1.1(b)(2), 46-2-1(d)(2)',
        TITLE_46,
        'The commissioner elected at such election shall serve a five-year term beginning on January 1, 2026, and ending on December 31, 2030;',
      ),
    },
  ],
  [
    'public-service-commission-district-3',
    {
      firstGeneral: 2026,
      special2025: true,
      citation: cite(
        'O.C.G.A. §§ 46-2-1.1(b)(3), 46-2-1(d)(2)',
        TITLE_46,
        'The commissioner elected at such election shall serve a one-year term beginning on January 1, 2026, and ending on December 31, 2026;',
      ),
    },
  ],
  [
    'public-service-commission-district-4',
    {
      firstGeneral: 2028,
      special2025: false,
      citation: cite(
        'O.C.G.A. §§ 46-2-1.1(b)(4), 46-2-1(d)(2)',
        TITLE_46,
        'The commissioner elected at such election shall serve a six-year term beginning on January 1, 2029, and ending on December 31, 2034; and',
      ),
    },
  ],
  [
    'public-service-commission-district-5',
    {
      firstGeneral: 2026,
      special2025: false,
      citation: cite(
        'O.C.G.A. §§ 46-2-1.1(b)(5), 46-2-1(d)(2)',
        TITLE_46,
        '(5) A state-wide general election for Public Service Commission District 5 shall be held on the Tuesday following the first Monday in November, 2026.',
      ),
    },
  ],
]);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function isGubernatorialYear(year: number): boolean {
  return (year - GUBERNATORIAL_FIRST) % GUBERNATORIAL_EVERY === 0;
}

function primaryOf(year: number): IsoDate {
  return addDays(novemberElectionDay(year), -PRIMARY_DAYS_BEFORE_GENERAL);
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
 * The contests of an even year: each party's primary, each party's runoff, the November election
 * and its runoff, in date order. `general` cites what makes the office's general fall in the year.
 */
function cycle(year: number, general: Citation): readonly ContestOut[] {
  const primary = primaryOf(year);
  const election = novemberElectionDay(year);
  return [
    ...GA_PRIMARY_PARTIES.map((party) => contest(primary, 'primary', party, GENERAL_PRIMARY)),
    ...GA_PRIMARY_PARTIES.map((party) =>
      contest(addDays(primary, RUNOFF_DAYS_AFTER), 'primary_runoff', party, RUNOFF),
    ),
    contest(election, 'general', null, general),
    contest(addDays(election, RUNOFF_DAYS_AFTER), 'general_runoff', null, RUNOFF),
  ];
}

/** The 2025 special primaries, their runoffs, the special election and its runoff (§ 46-2-1.1). */
function specialCycle2025(): readonly ContestOut[] {
  const primary = PSC_SPECIAL_PRIMARY_2025;
  const election = PSC_SPECIAL_2025;
  return [
    ...GA_PRIMARY_PARTIES.map((party) =>
      contest(primary.value, 'primary', party, primary.citation),
    ),
    ...GA_PRIMARY_PARTIES.map((party) =>
      contest(addDays(primary.value, RUNOFF_DAYS_AFTER), 'primary_runoff', party, RUNOFF),
    ),
    contest(election.value, 'special', null, election.citation),
    contest(addDays(election.value, RUNOFF_DAYS_AFTER), 'general_runoff', null, RUNOFF),
  ];
}

/** A commission seat's contests: its 2025 special, then its general every sixth year. */
function commissionContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const seat = PSC_SEATS.get(office.templateKey);
  if (seat === undefined) {
    return [];
  }
  if (year === 2025 && seat.special2025) {
    return specialCycle2025();
  }
  if (year >= seat.firstGeneral && (year - seat.firstGeneral) % PSC_EVERY === 0) {
    return cycle(year, seat.citation);
  }
  return [];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case GA_GUBERNATORIAL:
      assertServed(year);
      return isGubernatorialYear(year) ? cycle(year, GOVERNOR_ELECTION) : [];
    case GA_BIENNIAL:
      assertServed(year);
      return year % 2 === 0 ? cycle(year, NOVEMBER_ELECTION) : [];
    case GA_PSC:
      assertServed(year);
      return commissionContests(office, year);
    default:
      return [];
  }
}

/** § 21-2-131(a)(2): 3 percent of the annual salary, or $400 for the General Assembly. */
function feeOf(office: OfficeRef): Computed<FeeRule> {
  return GENERAL_ASSEMBLY_TYPES.has(office.officeTypeId)
    ? { value: { kind: 'fixed', cents: GENERAL_ASSEMBLY_FEE_CENTS }, citation: FEES }
    : { value: { kind: 'percent_of_annual_pay', percent: FEE_PERCENT }, citation: FEES };
}

/** The qualifying petition that lets a candidate file a pauper's affidavit in place of the fee. */
function pauperPetition(
  office: OfficeRef,
  statewide: Citation,
  other: Citation,
): TrackOut['alternatives'] {
  const signatures: Computed<SignatureRule> = STATEWIDE_TYPES.has(office.officeTypeId)
    ? { value: { kind: 'percent_of_registered', percent: 0.25 }, citation: statewide }
    : { value: { kind: 'percent_of_registered', percent: 1 }, citation: other };
  return [{ kind: 'petition_in_lieu_of_fee', signatures }];
}

/**
 * § 21-2-170(b): 1 percent statewide and 5 percent for any other office. A U.S. House candidate
 * gets none: the requirement for that office is not given here (the family record says why).
 */
function petitionSigners(office: OfficeRef): Computed<SignatureRule> | null {
  if (STATEWIDE_TYPES.has(office.officeTypeId)) {
    return { value: { kind: 'percent_of_registered', percent: 1 }, citation: PETITION_SIGNERS };
  }
  if (office.officeTypeId === 'us-house') {
    return null;
  }
  return { value: { kind: 'percent_of_registered', percent: 5 }, citation: PETITION_SIGNERS_OTHER };
}

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** Qualifying for a party's nomination: the Monday to the Friday of the eleventh week before. */
function partyPrimary(office: OfficeRef, primary: IsoDate): TrackOut {
  return {
    ...track('party_primary', {
      value: addDays(primary, -QUALIFYING_CLOSES_BEFORE_PRIMARY),
      citation: QUALIFYING,
    }),
    opensOn: { value: addDays(primary, -QUALIFYING_OPENS_BEFORE_PRIMARY), citation: QUALIFYING },
    closesTime: { value: NOON, citation: QUALIFYING },
    fee: feeOf(office),
    signatures: { value: { kind: 'none' }, citation: QUALIFYING },
    alternatives: pauperPetition(office, PAUPER_PETITION_PRIMARY, PAUPER_PETITION_PRIMARY_OTHER),
    whereToFile: { value: 'The state capitol', citation: QUALIFY_AT_CAPITOL },
  };
}

/** An independent's notice of candidacy in the thirty-fifth week and nomination petition in July. */
function independent(office: OfficeRef, general: IsoDate): TrackOut {
  const year = yearOf(general);
  return {
    ...track('independent', {
      value: addDays(general, -NOTICE_CLOSES_BEFORE_GENERAL),
      citation: NOTICE_OF_CANDIDACY,
    }),
    opensOn: {
      value: addDays(general, -NOTICE_OPENS_BEFORE_GENERAL),
      citation: NOTICE_OF_CANDIDACY,
    },
    closesTime: { value: NOON, citation: NOTICE_OF_CANDIDACY },
    petitionOpens: { value: nthWeekdayOfMonth(year, 6, MONDAY, 4), citation: NOMINATION_PETITION },
    petitionDue: { value: nthWeekdayOfMonth(year, 7, TUESDAY, 2), citation: NOMINATION_PETITION },
    fee: feeOf(office),
    signatures: petitionSigners(office),
    alternatives: pauperPetition(office, PAUPER_PETITION_NOTICE, PAUPER_PETITION_NOTICE_OTHER),
    whereToFile: { value: 'Secretary of State', citation: NOTICE_WITH_SECRETARY },
  };
}

/** The write-in notice: from 1 January to the Tuesday after the first Monday in September. */
function writeIn(general: IsoDate): TrackOut {
  const year = yearOf(general);
  return {
    ...track('write_in', {
      value: addDays(nthWeekdayOfMonth(year, 9, MONDAY, 1), 1),
      citation: WRITE_IN,
    }),
    opensOn: { value: `${String(year)}-01-01`, citation: WRITE_IN },
    fee: { value: { kind: 'none' }, citation: WRITE_IN },
    signatures: { value: { kind: 'none' }, citation: WRITE_IN },
    whereToFile: { value: 'Secretary of State', citation: WRITE_IN_WITH_SECRETARY },
  };
}

/**
 * The papers of a contest: a party's qualifying for its primary; for the November election, an
 * independent's notice and petition and a write-in notice. A runoff takes no filing, and a write-in
 * candidate is not eligible in one (§ 21-2-133(c)). The 2025 commission specials are dated by their
 * act, which names the week of qualifying but not its days, so no track is given for them.
 */
function filingTracks(office: OfficeRef, c: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== GA_PARTISAN) {
    return [];
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (c.kind === 'primary') {
    return [partyPrimary(office, c.date)];
  }
  if (c.kind === 'general') {
    return [independent(office, c.date), writeIn(c.date)];
  }
  return [];
}

/** The Secretary of State certifies by the seventeenth day; a last day on a non-business day moves. */
function certificationDate(c: ContestRef, holidays: StateHolidays): Computed<IsoDate> | null {
  const year = yearOf(c.date);
  assertServed(year);
  const due = addDays(c.date, CERTIFICATION_DAYS_AFTER);
  return {
    value: roll(due, 'next_business_day', holidays(yearOf(due))),
    citation: CERTIFICATION,
  };
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

const DECLARATION_OF_INTENTION: Note = {
  quote:
    '(g) Neither a candidate who is not a public officer nor his or her campaign committee may lawfully accept a campaign contribution until the candidate has filed with the commission a declaration of intention to accept campaign contributions',
  sourceUrl: TITLE_21,
  ruleCitation: 'O.C.G.A. § 21-5-30(g)',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/** The run-plan template of a party's candidate and of an independent candidate. */
function plan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      // No contribution may be taken before the declaration of intention; the Code sets no day.
      step(
        'register_committee',
        'always',
        null,
        ['finance_registration'],
        DECLARATION_OF_INTENTION,
      ),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(GA_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    (kind !== 'party_primary' && kind !== 'independent') ||
    on < RULES_FROM
  ) {
    return null;
  }
  return plan();
}

export const gaStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [GA_GUBERNATORIAL, GA_BIENNIAL, GA_PSC],
  trackSets: [GA_PARTISAN],
  runPlanOfficeTypes: [...GA_STATEWIDE_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }) => filingTracks(office, c),
  certificationDate: ({ contest: c }, holidays) => certificationDate(c, holidays),
  runPlan,
};
