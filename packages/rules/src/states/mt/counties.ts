// Montana's counties family part (D-950): the contests, filing tracks, certification and run plans
// of the county offices nominated at the June primary (Title 13, chapter 10) and elected at the
// November general election of even-numbered years (13-1-104(2)(b)).
//
// - mt_county_commission: the board of county commissioners, some of whose members are elected at
//   each general election (7-4-2104(1), 7-4-2105: six-year terms).
// - mt_county_cycle: the officers of 7-4-2203, elected for four years (7-4-2205). No statute read
//   gives the year each county elects each officer, so an office gets contests only through its
//   result-derived cycle (D-942) and none without one (D-923).
// - mt_county_partisan: the declaration for nomination, the independent petition and, from HB 207
//   (Ch. 643, L. 2025), the write-in declaration of intent.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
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
  DerivedCycle,
  FeeRule,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const MT_COUNTY_COMMISSION = 'mt_county_commission';
export const MT_COUNTY_CYCLE = 'mt_county_cycle';
export const MT_COUNTY_PARTISAN = 'mt_county_partisan';
/**
 * The offices of a consolidated city-county government, whose charter sets its elections and
 * filing: no charter was read on the government's own host, so the schedule gives no contest and
 * the track set no track; the offices' years and deadlines are not known yet (D-923).
 */
export const MT_COUNTY_CHARTER = 'mt_county_charter';

const STATE = 'MT';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

/**
 * HB 207 (Ch. 643, L. 2025) is "effective on passage and approval" (its section 8) in the 2025
 * session. No county contest falls between the 2024 general and the 2026 primary, so the text
 * before it governs contests through 2024 and the text after it contests from 2025.
 */
const HB_207_FROM: IsoDate = '2025-01-01';
const BEFORE_HB_207: IsoDate = '2024-12-31';

/** The 2023 edition of the code, the text after the 2023 session, governs the 2024 contests. */
const EDITION_2023_FROM: IsoDate = '2024-01-01';

function mcaUrl(section: string, edition: string | null = null): string {
  const [title = '', chapter = '', rest = ''] = section.split('-');
  const part = rest.slice(0, -2);
  const number = rest.slice(-2);
  const pad = (n: string) => `${String(Number(n)).padStart(3, '0')}0`;
  const t = pad(title);
  const c = pad(chapter);
  const p = pad(part);
  const s = pad(number);
  const root = edition === null ? 'mca' : `${edition}/mca`;
  return `https://mca.legmt.gov/bills/${root}/title_${t}/chapter_${c}/part_${p}/section_${s}/${t}-${c}-${p}-${s}.html`;
}

function cite(
  section: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
  citation = `MCA ${section}`,
  edition: string | null = null,
): Citation {
  return { citation, sourceUrl: mcaUrl(section, edition), quote, validFrom, validTo };
}

/** A section as the 2023 edition prints it, before HB 207 amended it. */
function cite2023(section: string, quote: string, citation = `MCA ${section} (2023)`): Citation {
  return cite(section, quote, SERVED_FROM, BEFORE_HB_207, citation, '2023');
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days (13-1-107(1), 13-1-104).
const PRIMARY_DAY = cite(
  '13-1-107',
  '(1) On the first Tuesday after the first Monday in June preceding a general election held in an even-numbered year, a primary election must be held throughout the state.',
  SERVED_FROM,
  null,
  'MCA 13-1-107(1)',
);
const GENERAL_DAY = cite(
  '13-1-104',
  '(b) an election of federal officers, members of the legislature, state officers, multicounty district officers elected at a statewide election, district court judges, and county officers; and',
  SERVED_FROM,
  null,
  'MCA 13-1-104(2)(b)',
);
// 7-4-2205(1): county row officers named in 7-4-2203 (including sheriff and county attorney)
// serve four-year terms.
export const MT_COUNTY_OFFICER_TERM = cite(
  '7-4-2205',
  'Each person elected to an office named in 7-4-2203 holds the office for the term of 4 years and until a successor is elected and qualified.',
  SERVED_FROM,
  null,
  'MCA 7-4-2205(1)',
);

const UNEXPIRED_TERM_RE = /\b(?:unexpired\s+term|to\s+fill\s+(?:a\s+)?vacancy|remainder\s+of)\b/iu;

function isOfficialMontanaResultsUrl(sourceUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(sourceUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return host === 'electionresults.mt.gov' || host.endsWith('.mt.gov') || host.endsWith('.gov');
}

/**
 * Derives the next regular four-year election cycle for an ordinary Montana county officer
 * (such as sheriff or county attorney) from an official November general election results page
 * and MCA 7-4-2205(1). Rejects private publications. A regular November contest advances by four
 * years (e.g. November 2026 -> November 2030); a title naming an unexpired term advances by two
 * years to the next regular four-year general election (e.g. November 2026 -> November 2028).
 */
export function mtCountyOfficerNextCycle(input: {
  readonly electionDate: IsoDate;
  readonly contestTitle: string;
  readonly sourceUrl: string;
  readonly termYears?: number;
}): DerivedCycle | null {
  const termYears = input.termYears ?? 4;
  if (termYears !== 4 || !isOfficialMontanaResultsUrl(input.sourceUrl)) return null;
  const year = Number(input.electionDate.slice(0, 4));
  if (
    !Number.isInteger(year) ||
    year % 2 !== 0 ||
    year < FIRST_SERVED_YEAR ||
    year > LAST_SERVED_YEAR
  ) {
    return null;
  }
  if (input.electionDate !== novemberElectionDay(year)) return null;
  const title = input.contestTitle.trim();
  if (title === '') return null;
  const isUnexpired = UNEXPIRED_TERM_RE.test(title);
  const first = isUnexpired ? year + 2 : year;
  return {
    first,
    every: 4,
    citation: {
      citation: `Official ${String(year)} general results; ${MT_COUNTY_OFFICER_TERM.citation}`,
      sourceUrl: input.sourceUrl,
      quote: title,
      validFrom: input.electionDate,
      validTo: null,
    },
  };
}
// 7-4-2104(1): members of the board are elected at each general election.
const COMMISSION_EACH_GENERAL = cite(
  '7-4-2104',
  '(1) At each general election, the member or members of the board of county commissioners to be elected must be selected from the residents and electors of the district or districts in which the vacancy occurs, but the election of the member or members of the board must be submitted to the entire electorate of the county unless otherwise provided for under:',
  SERVED_FROM,
  null,
  'MCA 7-4-2104(1)',
);

/**
 * The parties whose primary ballots the county election administrators printed: Yellowstone
 * County's summary of the June 7, 2022 primary ("Ballots Cast - DEMOCRAT", "LIBERTARIAN",
 * "REPUBLICAN"), its abstract of the June 4, 2024 primary (Democratic, Green and Republican
 * ballots), and its 2026 filing list (Democratic and Republican candidates); another party's 2026
 * primary is not known yet. A later year takes the last listed year's parties until a newer list
 * is read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'libertarian', 'republican']],
  [2024, ['democratic', 'green', 'republican']],
  [2026, ['democratic', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

type DeclarationRule = {
  /** Days before the primary the declaration for nomination may first be filed. */
  readonly opensDaysBefore: number;
  /** Days before the primary by 5 p.m. of which it must be filed. */
  readonly closesDaysBefore: number;
  readonly window: Citation;
  readonly whereToFile: Citation;
};

// 13-10-201(7): 145 to 85 days before the primary until HB 207, 105 to 90 days after it.
const DECLARATION: readonly Versioned<DeclarationRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_HB_207,
    rule: {
      opensDaysBefore: 145,
      closesDaysBefore: 85,
      window: cite2023(
        '13-10-201',
        "a candidate's declaration for nomination must be filed no sooner than 145 days before the election in which the office first appears on the ballot and no later than 5 p.m., 85 days before the date of the primary election.",
        'MCA 13-10-201(7) (2023)',
      ),
      whereToFile: cite2023(
        '13-10-201',
        '(b) the election administrator for a county, municipal, precinct, or district office (other than a member of the legislature or a judge of the district court) to be voted for in only one county.',
        'MCA 13-10-201(2)(b) (2023)',
      ),
    },
  },
  {
    validFrom: HB_207_FROM,
    validTo: null,
    rule: {
      opensDaysBefore: 105,
      closesDaysBefore: 90,
      window: cite(
        '13-10-201',
        "a candidate's declaration for nomination must be filed no sooner than 105 days before the election and no later than 5 p.m., 90 days before the date of the primary election.",
        HB_207_FROM,
        null,
        'MCA 13-10-201(7)',
      ),
      whereToFile: cite(
        '13-10-201',
        '(b) the election administrator for a county, municipal, precinct, or district office (other than a member of the legislature or a judge of the district court) to be voted for in only one county.',
        HB_207_FROM,
        null,
        'MCA 13-10-201(2)(b)',
      ),
    },
  },
];

// 13-10-325(1)(b), unchanged over the served years.
const WITHDRAWAL = cite(
  '13-10-325',
  '(b) A candidate may not withdraw after the candidate filing deadline established in 13-10-201(7).',
  SERVED_FROM,
  null,
  'MCA 13-10-325(1)(b)',
);

// 13-10-201(3): the candidate files the declaration with the fee; no petition is signed.
const DECLARATION_ONLY = cite(
  '13-10-201',
  '(3) Each candidate shall sign the declaration and send with it the required filing fee or, in the case of an indigent candidate, send with it the documents required by 13-10-203.',
  SERVED_FROM,
  null,
  'MCA 13-10-201(3)',
);
const INDIGENT_PETITION = cite(
  '13-10-203',
  '(2) from a candidate for nomination, a statement that the candidate is unable to pay the filing fee and a written petition for nomination as a candidate that meets the following requirements: ... (b) the petition contains signatures numbering 5% or more of the total vote cast for the successful candidate for the same office at the last general election;',
  SERVED_FROM,
  null,
  'MCA 13-10-203(2)(b)',
);

// 13-10-202(2) as the 2023 edition and the code since print it. The 2021 text that governed the
// 2022 contests was not read, so no fee is given for them (not known yet).
const FEE = cite(
  '13-10-202',
  '(2) for county offices having an annual salary of more than $2,500, 0.5% of the total annual salary;',
  EDITION_2023_FROM,
  null,
  'MCA 13-10-202(2)',
);

/** The offices whose officers may be paid in fees (7-4-2501(1)): their fee depends on that. */
const FEE_PAID_KEYS: ReadonlySet<string> = new Set(['county-surveyor', 'public-administrator']);

type IndependentRule = {
  readonly deadline: Citation;
  readonly petitions: Citation;
  readonly whereToFile: Citation;
  readonly percent: number;
  readonly signatures: Citation;
};

// 13-10-503: the petition, declaration and fee are filed before the scheduled primary; the
// petitions go to the county election administrators at least one week before that deadline.
const INDEPENDENT: readonly Versioned<IndependentRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_HB_207,
    rule: {
      deadline: cite2023(
        '13-10-503',
        '(2) Except as provided in 13-10-504, each petition for nomination and the required filing fee must be filed before the scheduled primary election or the filing deadline for the special or general election if a primary election is not scheduled.',
        'MCA 13-10-503(2) (2023)',
      ),
      petitions: cite2023(
        '13-10-503',
        'Petitions must be submitted, at least 1 week before the deadline for filing, to the election administrator in the county where the signer resides for verification and certification by the procedures provided in 13-27-303 through 13-27-306.',
        'MCA 13-10-503(1) (2023)',
      ),
      whereToFile: cite2023(
        '13-10-503',
        '(1) A petition for nomination, the affidavits of circulation required by 13-27-302, and the required filing fee must be filed with the same officer with whom other nominations for the office sought are filed.',
        'MCA 13-10-503(1) (2023)',
      ),
      percent: 5,
      signatures: cite2023(
        '13-10-502',
        '(2) The number of signatures must be 5% or more of the total vote cast for the successful candidate for the same office at the last general election.',
        'MCA 13-10-502(2) (2023)',
      ),
    },
  },
  {
    validFrom: HB_207_FROM,
    validTo: null,
    rule: {
      deadline: cite(
        '13-10-503',
        '(2) Except as provided in 13-10-504, each petition for nomination must be filed before the scheduled primary election or the filing deadline for the special or general election if a primary election is not scheduled.',
        HB_207_FROM,
        null,
        'MCA 13-10-503(2)',
      ),
      petitions: cite(
        '13-10-503',
        'Petitions must be submitted, at least 1 week before the deadline for filing, to the election administrator in the county where the signer resides for verification and certification by the procedures provided in 13-27-303 through 13-27-306.',
        HB_207_FROM,
        null,
        'MCA 13-10-503(1)(a)',
      ),
      whereToFile: cite(
        '13-10-503',
        '(1) (a) A petition for nomination and the affidavits of circulation required by 13-27-302 must be filed with the same officer with whom other nominations for the office sought are filed.',
        HB_207_FROM,
        null,
        'MCA 13-10-503(1)(a)',
      ),
      percent: 4,
      signatures: cite(
        '13-10-502',
        '(b) For legislative districts and other races not included in subsection (2)(a), the number of signatures must be 4% or more of the total vote cast for the successful candidate for the same office at the last general election.',
        HB_207_FROM,
        null,
        'MCA 13-10-502(2)(b)',
      ),
    },
  },
];

// 13-10-211(1) since HB 207: the write-in declaration of intent by 5 p.m. on the 90th day before
// the election, with the fee (13-10-211(6)).
const WRITE_IN = cite(
  '13-10-211',
  'the declaration must be filed no later than 5 p.m. on the 90th day before the election and must contain:',
  HB_207_FROM,
  null,
  'MCA 13-10-211(1)',
);
const WRITE_IN_FILED_WITH = cite(
  '13-10-211',
  'The declaration of intent must be filed with the secretary of state or election administrator, depending on where a declaration of nomination for the desired office is required to be filed under 13-10-201, or with the school district clerk for a school district office.',
  HB_207_FROM,
  null,
  'MCA 13-10-211(1)',
);

// 13-15-401(1): the county canvass within 14 days after the election; 1-1-307 moves an act due on
// a holiday or a Saturday to the next business day.
const CANVASS = cite(
  '13-15-401',
  '(1) The governing body of a county or consolidated local government is ex officio a board of county canvassers and shall meet as the board of county canvassers at the usual meeting place of the governing body at a time determined by the board and within 14 days after each election to complete the canvass of returns.',
  SERVED_FROM,
  null,
  'MCA 13-15-401(1)',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`mt counties: no rules for ${String(year)}`);
  }
}

/** The first Tuesday after the first Monday in June (13-1-107(1)). */
function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

function electedIn(office: OfficeRef, year: number): boolean {
  if (year % 2 !== 0) {
    return false;
  }
  if (office.schedule === MT_COUNTY_COMMISSION) {
    return true;
  }
  if (office.schedule === MT_COUNTY_CYCLE) {
    // Derived from an official county election result and MCA 7-4-2205(1); an unexpired-term
    // contest on a four-year cycle falls two years ahead of the next regular four-year election.
    const cycle = cycleOf(office, undefined);
    if (cycle === undefined) return false;
    const adjusted =
      cycle.every === 4 &&
      UNEXPIRED_TERM_RE.test(cycle.citation.quote) &&
      cycle.first === Number(cycle.citation.validFrom.slice(0, 4))
        ? { ...cycle, first: cycle.first + 2 }
        : cycle;
    return inCycle(adjusted, year);
  }
  return false;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (!electedIn(office, year)) {
    return [];
  }
  const primary = primaryDate(year);
  const general = office.schedule === MT_COUNTY_COMMISSION ? COMMISSION_EACH_GENERAL : GENERAL_DAY;
  return [
    ...partiesOf(year).map((party): ContestOut => ({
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
      dateCitation: general,
      electsOutright: false,
    },
  ];
}

const FIVE_PM = '17:00';
const COUNTY_ADMINISTRATOR = 'the county election administrator';

function fee(office: OfficeRef, contestDate: IsoDate): Computed<FeeRule> | null {
  if (contestDate < EDITION_2023_FROM || FEE_PAID_KEYS.has(office.templateKey)) {
    return null;
  }
  return computed({ kind: 'percent_of_annual_pay', percent: 0.5 } as const, FEE);
}

function partyTrack(office: OfficeRef, contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const rule = selectVersion(DECLARATION, contest.date);
  const primary = primaryDate(year);
  const closes = computed(daysBefore(primary, rule.closesDaysBefore), rule.window);
  const filingFee = fee(office, contest.date);
  return {
    track: 'party_primary',
    opensOn: computed(daysBefore(primary, rule.opensDaysBefore), rule.window),
    closesOn: closes,
    closesTime: computed(FIVE_PM, rule.window),
    petitionOpens: null,
    petitionDue: null,
    fee: filingFee,
    signatures: computed({ kind: 'none' } as const, DECLARATION_ONLY),
    alternatives:
      filingFee === null
        ? []
        : [
            {
              kind: 'petition_in_lieu_of_fee',
              signatures: computed(
                { kind: 'percent_of_votes', percent: 5, base: 'last_same_office' } as const,
                INDIGENT_PETITION,
              ),
            },
          ],
    whereToFile: computed(COUNTY_ADMINISTRATOR, rule.whereToFile),
    withdrawalDeadline: computed(closes.value, WITHDRAWAL),
  };
}

function independentTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const rule = selectVersion(INDEPENDENT, contest.date);
  // "Before the scheduled primary election": the Monday before it.
  const deadline = addDays(primaryDate(year), -1);
  const weekBefore = addDays(deadline, -7);
  return {
    track: 'independent',
    opensOn: null,
    closesOn: computed(deadline, rule.deadline),
    closesTime: null,
    petitionOpens: null,
    petitionDue: computed(roll(weekBefore, 'next_business_day', holidays(year)), rule.petitions),
    fee: fee(office, contest.date),
    signatures: computed(
      { kind: 'percent_of_votes', percent: rule.percent, base: 'last_same_office' } as const,
      rule.signatures,
    ),
    alternatives: [],
    whereToFile: computed(COUNTY_ADMINISTRATOR, rule.whereToFile),
    withdrawalDeadline: null,
  };
}

function writeInTrack(office: OfficeRef, contest: ContestRef): TrackOut | null {
  if (contest.date < HB_207_FROM) {
    // The write-in deadline before HB 207 (13-10-211 as the 2023 edition prints it, counted from
    // the day ballots must be available) is not modelled: not known yet.
    return null;
  }
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(daysBefore(contest.date, 90), WRITE_IN),
    closesTime: computed(FIVE_PM, WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: fee(office, contest.date),
    signatures: computed({ kind: 'none' } as const, WRITE_IN),
    alternatives: [],
    whereToFile: computed(COUNTY_ADMINISTRATOR, WRITE_IN_FILED_WITH),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== MT_COUNTY_PARTISAN) {
    return [];
  }
  assertServed(Number(contest.date.slice(0, 4)));
  const writeIn = writeInTrack(office, contest);
  const extra = writeIn === null ? [] : [writeIn];
  if (contest.kind === 'primary') {
    return [partyTrack(office, contest), ...extra];
  }
  if (contest.kind === 'general') {
    return [independentTrack(office, contest, holidays), ...extra];
  }
  return [];
}

/** Fourteen days after the election, moved past a holiday or a Saturday (13-15-401, 1-1-307). */
function certificationDate(contest: ContestRef, holidays: StateHolidays): Computed<IsoDate> {
  const due = addDays(contest.date, 14);
  return computed(roll(due, 'next_business_day', holidays(Number(due.slice(0, 4)))), CANVASS);
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, the sections a county candidate reads, and the campaign treasurer's certification after
// the declaration.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const ELIGIBLE = noteOf(
  cite(
    '7-4-2201',
    'A person is not eligible for a county office who at the time of election is not:',
    SERVED_FROM,
    null,
    'MCA 7-4-2201',
  ),
);
const PARTY_LINE = noteOf(
  cite(
    '13-10-201',
    "The declaration, when filed, is conclusive evidence that the elector is a candidate for nomination by the elector's party.",
    SERVED_FROM,
    null,
    'MCA 13-10-201(5)',
  ),
);
const INDEPENDENT_LINE = noteOf(
  cite(
    '13-10-501',
    '(1) Except as provided in 13-10-504, nominations for public office by an independent candidate or a political party that does not meet the requirements of 13-10-601 may be made by filing a declaration of intent and paying the filing fee in accordance with 13-10-201 and by circulating a petition for nomination.',
    HB_207_FROM,
    null,
    'MCA 13-10-501(1)',
  ),
);
// 13-37-201(2)(a) counts from becoming a candidate, which no track date marks, so the step has no
// anchor.
const TREASURER = noteOf(
  cite(
    '13-37-201',
    '(2) (a) A candidate shall file the certification within 5 days after becoming a candidate.',
    SERVED_FROM,
    null,
    'MCA 13-37-201(2)(a)',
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

function runPlanFor(filer: 'party_primary' | 'independent', on: IsoDate): RunPlanTemplate {
  const independent = filer === 'independent';
  const declaration = selectVersion(DECLARATION, on);
  const petition = selectVersion(INDEPENDENT, on);
  return {
    state: STATE,
    validFrom: on < HB_207_FROM ? SERVED_FROM : HB_207_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBLE),
      step('choose_ballot_line', 'partisan', null, [], independent ? INDEPENDENT_LINE : PARTY_LINE),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        independent ? noteOf(petition.petitions) : null,
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        noteOf(declaration.window),
      ),
      step('register_committee', 'always', null, ['finance_registration'], TREASURER),
      step('pay_filing_fee', 'fee', 'closes_on', [], noteOf(FEE)),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        noteOf(independent ? petition.deadline : declaration.whereToFile),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const MT_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'district-attorney',
  'county-clerk',
  'sheriff',
  'county-treasurer',
  'county-assessor',
  'county-row-other',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(MT_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return runPlanFor(filer, on);
}

export const mtCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [MT_COUNTY_COMMISSION, MT_COUNTY_CYCLE, MT_COUNTY_CHARTER],
  trackSets: [MT_COUNTY_PARTISAN, MT_COUNTY_CHARTER],
  runPlanOfficeTypes: MT_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }, holidays) => certificationDate(contest, holidays),
  runPlan,
};
