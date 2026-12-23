// North Dakota's statewide family part (D-950): the Governor and Lieutenant Governor, the other
// elected executives of Const. art. V, § 2, the Public Service Commission, both houses of the
// Legislative Assembly, the state's seats in Congress, and the members of the Public Employees
// Retirement System's board that the active members elect.
// The primary is the second Tuesday in June (N.D.C.C. § 16.1-11-01) and the general the first
// Tuesday after the first Monday in November (§ 16.1-13-01). A party's candidate reaches the
// primary ballot by the party's certificate of endorsement or by a nominating petition, filed with
// the Secretary of State before 4 p.m. of the sixty-fourth day before the primary (§ 16.1-11-06);
// one party_primary track carries the petition route and the run plan's note quotes the
// endorsement (PIPE-rules-api). An independent files a certificate of nomination by petition
// by 4 p.m. on the sixty-fourth day before the general (§ 16.1-12-04(3)); a write-in candidate
// files a certificate of write-in candidacy by 4 p.m. on the twenty-first day before the election
// (§ 16.1-12-02.2), the fourth day for a legislative office before 2025 ch. 200 took effect. A day
// that falls on a Saturday or a holiday moves to the next business day (§ 1-03-05). The state
// canvassing board meets not later than seventeen days after the election (§ 16.1-15-35).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'ND';

/** The Governor and Lieutenant Governor, Auditor, Treasurer and Insurance Commissioner: 2024 and every fourth year. */
export const ND_EXECUTIVE_PRESIDENTIAL = 'nd_executive_presidential';
/** The Secretary of State, Attorney General, Agriculture and Tax Commissioners: 2022 and every fourth year. */
export const ND_EXECUTIVE_MIDTERM = 'nd_executive_midterm';
/** The Public Service Commission: one seat every even year. */
export const ND_PSC = 'nd_psc';
/** The Senate: odd districts in 2022 and every fourth year, even districts in 2024 and every fourth year. */
export const ND_SENATE = 'nd_senate';
/** The House: as the Senate, with subdistricts 4A and 4B in the even districts' years. */
export const ND_HOUSE = 'nd_house';
/** The seats in Congress: every even year. */
export const ND_BIENNIAL = 'nd_biennial';
/** The retirement board members the active members elect at an election the board calls: no contest. */
export const ND_PENSION_BOARD = 'nd_pension_board';
/** A party's nominating petition, an independent's certificate of nomination, a write-in certificate. */
export const ND_PARTISAN = 'nd_partisan';

/** The parties the Secretary of State lists as established, each with a section on the primary ballot. */
export const ND_PRIMARY_PARTIES = ['democratic_nonpartisan_league', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const ND_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'insurance-commissioner',
  'utility-commission',
  'state-senate',
  'state-house',
] as const;

/** The template key of the Lieutenant Governor, who runs jointly with the Governor. */
export const ND_LIEUTENANT_GOVERNOR_KEY = 'lieutenant-governor';

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const PRESIDENTIAL_FIRST = 2024;
const MIDTERM_FIRST = 2022;
const EVERY_FOURTH = 4;
const JUNE = 6;
const FILING_DAYS_BEFORE = 64;
const CIRCULATION_DAYS_BEFORE_FILING = 150;
const WITHDRAWAL_DAYS_AFTER = 2;
const WRITE_IN_DAYS_BEFORE = 21;
const LEGISLATIVE_WRITE_IN_DAYS_BEFORE_2025 = 4;
const CANVASS_DAYS_AFTER = 17;
const FOUR_PM = '16:00';
const STATEWIDE_INDEPENDENT_SIGNATURES = 1_000;
const DISTRICT_INDEPENDENT_CAP = 300;
/** At two percent, a district of at least this many residents reaches the 300-signature cap. */
const DISTRICT_INDEPENDENT_CAP_POPULATION = 15_000;
const RULES_FROM: IsoDate = '2022-01-01';
/** 2025 ch. 200 (H.B. 1165), filed April 28, 2025, took effect on August 1 (Const. art. IV, § 13). */
export const ND_WRITE_IN_2025_FROM: IsoDate = '2025-08-01';

const T01C03 = 'https://ndlegis.gov/cencode/t01c03.pdf';
const T16_1C11 = 'https://ndlegis.gov/cencode/t16-1c11.pdf';
const T16_1C12 = 'https://ndlegis.gov/cencode/t16-1c12.pdf';
const T16_1C13 = 'https://ndlegis.gov/cencode/t16-1c13.pdf';
const T16_1C15 = 'https://ndlegis.gov/cencode/t16-1c15.pdf';
const CONST_A05 = 'https://ndlegis.gov/constit/a05.pdf';
const SOS_2024_CALENDAR =
  'https://www.sos.nd.gov/sites/www/files/documents/elections/electioncalendar.pdf';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = RULES_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const PRIMARY = cite(
  'N.D.C.C. § 16.1-11-01',
  T16_1C11,
  'On the second Tuesday in June of every general election year, a primary election must be held for the nomination of candidates for the following offices in the years of their regular election: United States senators, member of the United States house of representatives, members of the legislative assembly, elected state officials, judges of the supreme court and district court, county officers, and county commissioners.',
);
const GENERAL = cite(
  'N.D.C.C. § 16.1-13-01',
  T16_1C13,
  'The general election must be held in all the election districts of this state on the first Tuesday after the first Monday in November of each even-numbered year.',
);
/** The executives' years: four-year terms, two years in 2004 for four of them (Const. art. V, § 5). */
const EXECUTIVE_YEARS = cite(
  'N.D. Const. art. V, § 5',
  CONST_A05,
  'Terms of office of the elected officials except the public service commissioners are four years, except that in 2004 the agriculture commissioner, attorney general, secretary of state, and tax commissioner are elected to a term of two years.',
);
const PSC_YEARS = cite(
  'N.D. Const. art. V, § 5',
  CONST_A05,
  'The terms of the public service commissioners are six years, so arranged that one of them is elected every two years.',
);

/** § 16.1-11-06(1): the certificate of endorsement or the petition, by 4 p.m. of the sixty-fourth day. */
export const ND_ENDORSEMENT_SECTION = cite(
  'N.D.C.C. § 16.1-11-06(1)',
  T16_1C11,
  "1. Every candidate for United States senator, United States representative, a state office, including the office of state senator or state representative, and judges of the supreme and district courts shall present to the secretary of state, between the first date candidates may begin circulating nominating petitions according to this chapter and before four p.m. of the sixty-fourth day before any primary election, either: a. The certificate of endorsement signed by the state or district chairman of any legally recognized political party containing the candidate's name, post-office address, nongovernment issued electronic mail address, and telephone number, the title of the office to which the candidate aspires, and the party which the candidate represents; or b. The nominating petition containing the following:",
);
const CIRCULATION = cite(
  'N.D.C.C. § 16.1-11-15',
  T16_1C11,
  'No nominating petition provided for in sections 16.1-11-06 and 16.1-11-11 may be circulated or signed prior to January first preceding the primary election.',
);
const PRIMARY_WITHDRAWAL = cite(
  'N.D.C.C. § 16.1-11-12(3)',
  T16_1C11,
  "3. A candidate whose name was placed on the ballot under this section may have the candidate's name removed from the ballot by submitting a written request to the appropriate filing officer within forty-eight hours after the filing deadline under sections 16.1-11-06 and 16.1-11-11.",
);
const PARTY_SIGNATURES = cite(
  'N.D.C.C. § 16.1-11-06(1)(b)(3)(a)',
  T16_1C11,
  '(a) If the office is under party designation, the signatures of three percent of the total vote cast for the candidates of the party with which the candidate affiliates for the same position at the last general election. However, no more than three hundred signatures may be required.',
);
const INDEPENDENT_DEADLINE = cite(
  'N.D.C.C. § 16.1-12-04(3)',
  T16_1C12,
  '3. Certificates of nomination must, without regard to the means of delivery, be filed and in the actual possession of the appropriate officer not later than four p.m. on the sixty-fourth day prior to the day of election.',
);
const INDEPENDENT_CIRCULATION = cite(
  'N.D.C.C. § 16.1-12-02.3',
  T16_1C12,
  'A petition provided for in this chapter may not be circulated or signed more than one hundred fifty days before the date when any petition must be filed under this chapter.',
);
const INDEPENDENT_WHERE = cite(
  'N.D.C.C. § 16.1-12-02.1',
  T16_1C12,
  "Upon receipt by the secretary of state of the certificate of nomination provided for in section 16.1-12-02 accompanied by the following affidavit, the secretary of state shall place the applicant's name upon the general election ballot.",
);
const INDEPENDENT_WITHDRAWAL = cite(
  'N.D.C.C. § 16.1-12-07',
  T16_1C12,
  'If the written notice is filed with the appropriate officer within forty-eight hours after four p.m. on the sixty-fourth day before the election, the nomination is void.',
);
const STATEWIDE_INDEPENDENT = cite(
  'N.D.C.C. § 16.1-12-02(1)',
  T16_1C12,
  '1. Except as provided in subsection 3, if the nomination is for an office to be filled by the qualified electors of the entire state, there must be no fewer than one thousand signatures.',
);
const DISTRICT_INDEPENDENT = cite(
  'N.D.C.C. § 16.1-12-02(2)',
  T16_1C12,
  '2. If the nomination is for an office to be filled by the qualified electors of a district less than the entire state, the number of signatures must be at least two percent of the resident population of the district as determined by the most recent federal decennial census, but in no case may more than three hundred signatures be required.',
);
const STATEWIDE_WRITE_IN = cite(
  'N.D.C.C. § 16.1-12-02.2(1)',
  T16_1C12,
  '1. An individual who intends to be a write-in candidate for president of the United States or for statewide or judicial district office at any election shall file a certificate of write-in candidacy with the secretary of state by four p.m. on the twenty-first day before the election.',
);
/** § 16.1-12-02.2(3) as 2025 ch. 200 amended it: the twenty-first day. */
const LEGISLATIVE_WRITE_IN = cite(
  'N.D.C.C. § 16.1-12-02.2(3)',
  T16_1C12,
  '3. An individual who intends to be a write-in candidate for any legislative district office shall file a certificate of write-in candidacy with the secretary of state. The certificate must contain the name, address, and signature of the candidate. Certificates must be filed by four p.m. on the twenty-first day before the election.',
  ND_WRITE_IN_2025_FROM,
);
/**
 * § 16.1-12-02.2(3) before 2025 ch. 200: the fourth day. The Code's page now holds the amended
 * text, so the rule is cited to the Secretary of State's 2024 calendar, which states it.
 */
const LEGISLATIVE_WRITE_IN_BEFORE_2025 = cite(
  'N.D.C.C. § 16.1-12-02.2 (before 2025 ch. 200)',
  SOS_2024_CALENDAR,
  'A person who intends to be a write-in candidate for legislative office at the Primary Election shall file a Certificate of Write-In Candidacy with the Secretary of State no later than 4:00 p.m. on the 4th day before the Primary Election.',
  RULES_FROM,
  '2025-07-31',
);
const LEGISLATIVE_WRITE_IN_VERSIONS: readonly Versioned<{
  readonly daysBefore: number;
  readonly citation: Citation;
}>[] = [
  {
    validFrom: RULES_FROM,
    validTo: '2025-07-31',
    rule: {
      daysBefore: LEGISLATIVE_WRITE_IN_DAYS_BEFORE_2025,
      citation: LEGISLATIVE_WRITE_IN_BEFORE_2025,
    },
  },
  {
    validFrom: ND_WRITE_IN_2025_FROM,
    validTo: null,
    rule: { daysBefore: WRITE_IN_DAYS_BEFORE, citation: LEGISLATIVE_WRITE_IN },
  },
];
const CANVASS = cite(
  'N.D.C.C. § 16.1-15-35',
  T16_1C15,
  'Not later than seventeen days next following a primary, general, or special election, the state canvassing board shall meet at the office of the secretary of state for the purpose of canvassing and ascertaining the result of the election.',
);
/** § 1-03-05, the next business day. */
const NEXT_BUSINESS_DAY = cite(
  'N.D.C.C. § 1-03-05',
  T01C03,
  'Whenever an act of a secular nature, other than a work of necessity or mercy, is appointed by law or contract to be performed upon a particular day, that falls upon a Saturday or a holiday, the act may be performed upon the next business day with the same effect as if it had been performed upon the day appointed.',
);

const LEGISLATIVE_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);
const PARTISAN_TYPES: ReadonlySet<string> = new Set([
  ...ND_STATEWIDE_RUN_PLAN_TYPES,
  'us-house',
  'us-senate',
]);
const LEGISLATURE_GROUP_FIRST: ReadonlyMap<string, number> = new Map([
  ['A', 2022],
  ['B', 2024],
  ['C', 2024],
]);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** The primary of a year: the second Tuesday in June (§ 16.1-11-01). */
export function ndPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, JUNE, TUESDAY, 2);
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/** An even year's contests: each party's primary, then the general. */
function cycle(year: number, generalCitation: Citation = GENERAL): readonly ContestOut[] {
  const primary = ndPrimary(year);
  return [
    ...ND_PRIMARY_PARTIES.map((party) => contest(primary, 'primary', party, PRIMARY)),
    contest(novemberElectionDay(year), 'general', null, generalCitation),
  ];
}

/** A legislative office's group gives its years; an office with no group, or another, is refused. */
function legislatureYear(office: OfficeRef, year: number): boolean {
  const first =
    office.staggerGroup === null ? undefined : LEGISLATURE_GROUP_FIRST.get(office.staggerGroup);
  if (first === undefined) {
    throw new RangeError(
      `${STATE}: no legislative group ${String(office.staggerGroup)} for ${office.templateKey}`,
    );
  }
  return mod(year - first, EVERY_FOURTH) === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case ND_EXECUTIVE_PRESIDENTIAL:
      assertServed(year);
      return mod(year - PRESIDENTIAL_FIRST, EVERY_FOURTH) === 0 ? cycle(year, EXECUTIVE_YEARS) : [];
    case ND_EXECUTIVE_MIDTERM:
      assertServed(year);
      return mod(year - MIDTERM_FIRST, EVERY_FOURTH) === 0 ? cycle(year, EXECUTIVE_YEARS) : [];
    case ND_PSC:
      assertServed(year);
      return mod(year, 2) === 0 ? cycle(year, PSC_YEARS) : [];
    case ND_SENATE:
    case ND_HOUSE:
      assertServed(year);
      return legislatureYear(office, year) ? cycle(year) : [];
    case ND_BIENNIAL:
      assertServed(year);
      return mod(year, 2) === 0 ? cycle(year) : [];
    case ND_PENSION_BOARD:
      // The board calls the election of its members (§ 54-52-03(4)); no date is fixed by law.
      return [];
    default:
      return [];
  }
}

/** A day the law fixes, moved off a Saturday, Sunday or holiday to the next business day (§ 1-03-05). */
function moved(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(yearOf(date)));
}

function isLieutenantGovernor(office: OfficeRef): boolean {
  return office.templateKey === ND_LIEUTENANT_GOVERNOR_KEY;
}

/** The party petition's signatures: 3 percent of the party's last vote for the office (capped at 300). */
function partySignatures(office: OfficeRef): Computed<SignatureRule> | null {
  // A legislative petition asks one percent of the district's resident population (§
  // 16.1-11-06(1)(b)(3)(d)); the census figure the Secretary of State counts it from is not the
  // office's population, so the count is left unknown.
  if (LEGISLATIVE_TYPES.has(office.officeTypeId)) {
    return null;
  }
  return {
    value: { kind: 'percent_of_votes', percent: 3, base: 'last_same_office' },
    citation: PARTY_SIGNATURES,
  };
}

/** A party's nominating petition (or the party's certificate of endorsement) for the primary. */
function partyPetition(primary: IsoDate, office: OfficeRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(primary);
  const january = `${String(year)}-01-01`;
  const closesOn = moved(daysBefore(primary, FILING_DAYS_BEFORE), holidays);
  return {
    track: 'party_primary',
    opensOn: { value: moved(january, holidays), citation: ND_ENDORSEMENT_SECTION },
    closesOn: { value: closesOn, citation: ND_ENDORSEMENT_SECTION },
    closesTime: { value: FOUR_PM, citation: ND_ENDORSEMENT_SECTION },
    petitionOpens: { value: january, citation: CIRCULATION },
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: ND_ENDORSEMENT_SECTION },
    signatures: partySignatures(office),
    alternatives: [],
    whereToFile: { value: 'Secretary of State', citation: ND_ENDORSEMENT_SECTION },
    withdrawalDeadline: {
      value: addDays(closesOn, WITHDRAWAL_DAYS_AFTER),
      citation: PRIMARY_WITHDRAWAL,
    },
  };
}

function independentSignatures(office: OfficeRef): Computed<SignatureRule> | null {
  if (!LEGISLATIVE_TYPES.has(office.officeTypeId)) {
    return {
      value: { kind: 'fixed', count: STATEWIDE_INDEPENDENT_SIGNATURES },
      citation: STATEWIDE_INDEPENDENT,
    };
  }
  // Two percent reaches the cap of 300 from 15,000 residents; a smaller district's count depends on
  // the census figure, which is left unknown.
  const population = office.population;
  return population !== null && population >= DISTRICT_INDEPENDENT_CAP_POPULATION
    ? {
        value: { kind: 'fixed', count: DISTRICT_INDEPENDENT_CAP },
        citation: DISTRICT_INDEPENDENT,
      }
    : null;
}

/** An independent's certificate of nomination by petition for the general (§ 16.1-12-04(3)). */
function independentPetition(
  general: IsoDate,
  office: OfficeRef,
  holidays: StateHolidays,
): TrackOut {
  const due = daysBefore(general, FILING_DAYS_BEFORE);
  const closesOn = moved(due, holidays);
  return {
    track: 'independent',
    opensOn: null,
    closesOn: { value: closesOn, citation: INDEPENDENT_DEADLINE },
    closesTime: { value: FOUR_PM, citation: INDEPENDENT_DEADLINE },
    petitionOpens: {
      value: daysBefore(due, CIRCULATION_DAYS_BEFORE_FILING),
      citation: INDEPENDENT_CIRCULATION,
    },
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: INDEPENDENT_DEADLINE },
    signatures: independentSignatures(office),
    alternatives: [],
    whereToFile: { value: 'Secretary of State', citation: INDEPENDENT_WHERE },
    withdrawalDeadline: {
      value: addDays(closesOn, WITHDRAWAL_DAYS_AFTER),
      citation: INDEPENDENT_WITHDRAWAL,
    },
  };
}

/** A write-in candidate's certificate for one election (§ 16.1-12-02.2). */
function writeIn(election: IsoDate, office: OfficeRef, holidays: StateHolidays): TrackOut {
  const rule = LEGISLATIVE_TYPES.has(office.officeTypeId)
    ? selectVersion(LEGISLATIVE_WRITE_IN_VERSIONS, election)
    : { daysBefore: WRITE_IN_DAYS_BEFORE, citation: STATEWIDE_WRITE_IN };
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: {
      value: moved(daysBefore(election, rule.daysBefore), holidays),
      citation: rule.citation,
    },
    closesTime: { value: FOUR_PM, citation: rule.citation },
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: rule.citation },
    signatures: { value: { kind: 'none' }, citation: rule.citation },
    alternatives: [],
    whereToFile: { value: 'Secretary of State', citation: rule.citation },
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== ND_PARTISAN || !PARTISAN_TYPES.has(office.officeTypeId)) {
    return [];
  }
  assertServed(yearOf(c.date));
  // The Lieutenant Governor is named on the Governor's certificate, petition or write-in
  // certificate (§ 16.1-11-06(2), § 16.1-12-02(4)) and files nothing of his own.
  if (isLieutenantGovernor(office)) {
    return [];
  }
  if (c.kind === 'primary') {
    return [partyPetition(c.date, office, holidays), writeIn(c.date, office, holidays)];
  }
  if (c.kind === 'general') {
    return [independentPetition(c.date, office, holidays), writeIn(c.date, office, holidays)];
  }
  return [];
}

/** The state canvassing board meets not later than the seventeenth day after (§ 16.1-15-35). */
function certificationDate(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (
    office.trackSet !== ND_PARTISAN ||
    !PARTISAN_TYPES.has(office.officeTypeId) ||
    (c.kind !== 'primary' && c.kind !== 'general')
  ) {
    return null;
  }
  assertServed(yearOf(c.date));
  return { value: moved(addDays(c.date, CANVASS_DAYS_AFTER), holidays), citation: CANVASS };
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/**
 * A filer's plan: the petition is the filing, so collecting signatures runs to the filing deadline,
 * with the section that sets the deadline (and, for a party candidate, offers the party's
 * certificate of endorsement in place of the petition) as its note.
 */
function filerPlan(petition: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], noteOf(petition)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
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
    !(ND_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RULES_FROM
  ) {
    return null;
  }
  if (kind === 'party_primary') {
    return filerPlan(ND_ENDORSEMENT_SECTION);
  }
  if (kind === 'independent') {
    return filerPlan(INDEPENDENT_DEADLINE);
  }
  return null;
}

/** The citation of the roll every date of this part takes. */
export const ND_ROLL_CITATION: Citation = NEXT_BUSINESS_DAY;

export const ndStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [
    ND_EXECUTIVE_PRESIDENTIAL,
    ND_EXECUTIVE_MIDTERM,
    ND_PSC,
    ND_SENATE,
    ND_HOUSE,
    ND_BIENNIAL,
    ND_PENSION_BOARD,
  ],
  trackSets: [ND_PARTISAN, ND_PENSION_BOARD],
  runPlanOfficeTypes: [...ND_STATEWIDE_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  certificationDate: ({ office, contest: c }, holidays) => certificationDate(office, c, holidays),
  runPlan,
};
