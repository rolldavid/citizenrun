// New York's statewide family part (D-950, D-951): the June primary (one contest per party with a
// primary) and the November general election of the statewide executive offices, both chambers and
// the federal offices; the designating petition, filed from the 13th Monday to the 12th Thursday
// before the primary (in 2026 to the 12th Monday), the opportunity-to-ballot petition and the
// independent nominating petition; the member-elected seats of the Teachers' Retirement System,
// which have no public contest; and the run plans of the family's office types.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { nyGeneralCertification } from '../statutory-certification.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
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
  IsoDate,
  LocalTime,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { districtPetitionBoard } from './district-petitions.ts';
import { NY_COMPUTATION_OF_TIME } from './holidays.ts';
import { opportunityPlan } from './opportunity-plan.ts';

const STATE = 'NY';

/** The schedule of the even-year June primary and November general election. */
export const NY_PRIMARY_GENERAL = 'ny_primary_general';
/** The member-elected seats of a retirement board: the system conducts the election, no public contest. */
export const NY_PENSION_BOARD = 'ny_pension_board';
/** The tracks of a partisan office: the designating, opportunity-to-ballot and independent petitions. */
export const NY_PARTISAN = 'ny_partisan';
/** The retirement board seats: no track the Election Law provides. */
export const NY_PENSION_BOARD_TRACKS = 'ny_pension_board';

/** The office types whose run plan this part answers. */
export const NY_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'state-senate',
  'state-house',
  'us-house',
  'us-senate',
];

/** The office types elected by the voters of the whole state. */
const STATEWIDE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'us-senate',
]);

/** The office types the state committee may designate (Election Law § 6-104). */
const COMMITTEE_DESIGNATED_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
]);

/**
 * The office types whose 2022 primary a court order moved to 23 August with new districts; the part
 * does not serve them in 2022.
 */
const MOVED_IN_2022: ReadonlySet<string> = new Set(['us-house', 'state-senate']);

const LAWS = 'https://www.nysenate.gov/legislation/laws';
const ELN = (section: string): string => `${LAWS}/ELN/${section}`;

/**
 * The part serves the elections of 2022 and later: the June primary of Election Law § 8-100(1)(a)
 * and the petition periods of § 6-158 stand in the words quoted for each of them.
 */
const SERVED_FROM: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo };
}

const PRIMARY = cite(
  'N.Y. Election Law § 8-100(1)(a)',
  ELN('8-100'),
  '(a) A primary election shall be held on the fourth Tuesday in June before every general election unless otherwise changed by an act of the legislature.',
);
const GENERAL = cite(
  'N.Y. Election Law § 8-100(1)(c)',
  ELN('8-100'),
  '(c) The general election shall be held annually on the Tuesday next succeeding the first Monday in November.',
);
const DESIGNATION_FILED = cite(
  'N.Y. Election Law § 6-158(1)',
  ELN('6-158'),
  'A designating petition shall be filed not earlier than the thirteenth Monday before, and not later than the twelfth Thursday preceding the primary election.',
);
/** Subdivision 1-a, repealed on 31 December 2026: the 2026 period ends on the twelfth Monday. */
const DESIGNATION_FILED_2026: Citation = {
  citation: 'N.Y. Election Law § 6-158(1-a)',
  sourceUrl: ELN('6-158'),
  quote:
    'Notwithstanding the time fixed in subdivision one of this section, for the year two thousand twenty-six, such designating petition required to be filed by such subdivision shall be filed not earlier than the thirteenth Monday before, and not later than the twelfth Monday preceding the primary election.',
  validFrom: '2026-01-01',
  validTo: '2026-12-31',
};
const DESIGNATION_SIGNED = cite(
  'N.Y. Election Law § 6-134(4)',
  ELN('6-134'),
  '4. A signature made earlier than thirty-seven days before the last day to file designating petitions for the primary election shall not be counted.',
);
/** Subdivision 4-a, repealed on 31 December 2026. */
const DESIGNATION_SIGNED_2026: Citation = {
  citation: 'N.Y. Election Law § 6-134(4-a)',
  sourceUrl: ELN('6-134'),
  quote:
    'Notwithstanding the time fixed in subdivision four of this section, for the year two thousand twenty-six, a signature made earlier than forty-one days before the last day to file designating petitions for the primary election, or a signature made later than the twelfth Thursday preceding the primary election, shall not be counted.',
  validFrom: '2026-01-01',
  validTo: '2026-12-31',
};
/**
 * L. 2024, ch. 93: the 2024 designating petitions for Member of Congress were signed from Thursday,
 * February 29, when the congressional districts of L. 2024, ch. 92 were drawn. The chapter's text
 * was not read; the State Board of Elections' 2024 political calendar states the day.
 */
const CONGRESS_SIGNED_2024_DAY: IsoDate = '2024-02-29';
const CONGRESS_SIGNED_2024: Citation = {
  citation: 'L. 2024, ch. 93, as the State Board of Elections’ 2024 Political Calendar states it',
  sourceUrl:
    'https://elections.ny.gov/system/files/documents/2024/03/2024-political-calendar-quad-fold-final-draftv3.pdf',
  quote:
    'Pursuant to Chapter 93 of the Laws of 2024, the first day to circulate designating petitions for Member of Congress (House of Representatives) or any party position elected by Congressional District is Thursday, February 29, 2024.',
  validFrom: '2024-01-01',
  validTo: '2024-12-31',
};
const DESIGNATION_DECLINED = cite(
  'N.Y. Election Law § 6-158(2)',
  ELN('6-158'),
  'A certificate of acceptance or declination of a designation shall be filed not later than the fourth day after the last day to file such designation.',
);
const OTB_FILED = cite(
  'N.Y. Election Law § 6-158(4)',
  ELN('6-158'),
  'A petition of enrolled members of a party requesting an opportunity to write in the name of an undesignated candidate for a public office or party position at a primary election shall be filed not later than the eleventh Thursday preceding the primary election.',
);
const OTB_SIGNED = cite(
  'N.Y. Election Law § 6-164',
  ELN('6-164'),
  'A signature to a petition for an opportunity to ballot in primary elections made earlier than sixteen days before the last day to file designating petitions for the primary election shall not be counted.',
);
const OTB_SIGNERS = cite(
  'N.Y. Election Law § 6-164',
  ELN('6-164'),
  'Enrolled members of a party entitled to vote in the nomination of a candidate for public office or the election of a candidate for party position in a primary election of such party, and equal in number to at least the number of signers required to designate a candidate for such office or position may file with the officer or board with whom or which are filed designating petitions for such office or position a petition requesting an opportunity to write in the name of a candidate or candidates enrolled in such party, who need not be specified, for such office or position.',
);
const INDEPENDENT_FILED = cite(
  'N.Y. Election Law § 6-158(9)',
  ELN('6-158'),
  'A petition for an independent nomination for an office to be filled at the time of a general election shall be filed not earlier than twenty-four weeks and not later than twenty-three weeks preceding such election.',
);
const INDEPENDENT_SIGNED = cite(
  'N.Y. Election Law § 6-138(4)',
  ELN('6-138'),
  '4. A signature made earlier than six weeks prior to the last day to file independent petitions shall not be counted.',
);
const INDEPENDENT_DECLINED = cite(
  'N.Y. Election Law § 6-158(11)',
  ELN('6-158'),
  'A certificate of acceptance or declination of an independent nomination for an office to be filled at the time of a general election shall be filed not later than the third day after the twenty-third Tuesday preceding such election.',
);
const FILED_WITH_STATE_BOARD = cite(
  'N.Y. Election Law § 6-144',
  ELN('6-144'),
  'for an office or position to be voted for in a district greater than one county, or portions of two or more counties, in the office of the state board of elections;',
);
const FILING_HOURS = cite(
  'N.Y. Election Law § 1-106(1)',
  ELN('1-106'),
  '1. All papers required to be filed pursuant to the provisions of this chapter shall, unless otherwise provided, be filed between the hours of nine A.M. and five P.M.',
);

const DESIGNATION_OPENING =
  'All other petitions must be signed by not less than five per centum, as determined by the preceding enrollment, of the then enrolled voters of the party residing within the political unit in which the office or position is to be voted for (excluding voters in inactive status), provided, however, that for the following public offices the number of signatures need not exceed the following limits:';
/** Election Law § 6-136: the designating petition's signers, "the lesser of" (P6 item 5). */
const DESIGNATING_SIGNERS: ReadonlyMap<
  string,
  { readonly count: number; readonly citation: Citation }
> = new Map(
  (
    [
      [
        'statewide',
        15_000,
        cite(
          'N.Y. Election Law § 6-136(1)',
          ELN('6-136'),
          'Petitions for any office to be filled by the voters of the entire state must be signed by not less than fifteen thousand or five per centum, whichever is less,',
        ),
      ],
      [
        'us-house',
        1250,
        cite(
          'N.Y. Election Law § 6-136(2)(g)',
          ELN('6-136'),
          `${DESIGNATION_OPENING} … For any office to be filled by all the voters of any congressional district, twelve hundred fifty signatures;`,
        ),
      ],
      [
        'state-senate',
        1000,
        cite(
          'N.Y. Election Law § 6-136(2)(h)',
          ELN('6-136'),
          `${DESIGNATION_OPENING} … For any office to be filled by all the voters of any state senatorial district, one thousand signatures;`,
        ),
      ],
      [
        'state-house',
        500,
        cite(
          'N.Y. Election Law § 6-136(2)(i)',
          ELN('6-136'),
          `${DESIGNATION_OPENING} … For any office to be filled by all voters of any assembly district, five hundred signatures;`,
        ),
      ],
    ] as const
  ).map(([key, count, citation]) => [key, { count, citation }]),
);

const INDEPENDENT_FORMULA =
  'An independent nominating petition for the nomination of candidates for an office to be filled by the voters of any other political unit must be signed by voters numbering five per centum of the total number of votes cast for governor at the last gubernatorial election in such unit, excluding blank and void votes';
const INDEPENDENT_OPENING = INDEPENDENT_FORMULA + ', except that not more than';
/** Election Law § 6-142: the independent petition's signers, "whichever is less" (P6 item 5). */
const INDEPENDENT_SIGNERS: ReadonlyMap<
  string,
  { readonly count: number; readonly citation: Citation }
> = new Map(
  (
    [
      [
        'statewide',
        45_000,
        cite(
          'N.Y. Election Law § 6-142(1)',
          ELN('6-142'),
          'An independent nominating petition for candidates to be voted for by all the voters of the state must be signed by at least forty-five thousand voters, or one percent of the total number of votes, excluding blank and void ballots, cast for the office of governor at the last gubernatorial election, whichever is less,',
        ),
      ],
      [
        'us-house',
        3500,
        cite(
          'N.Y. Election Law § 6-142(2)(e)',
          ELN('6-142'),
          `${INDEPENDENT_OPENING} … (e) for any office to be filled by all the voters of any congressional district, three thousand five hundred;`,
        ),
      ],
      [
        'state-senate',
        3000,
        cite(
          'N.Y. Election Law § 6-142(2)(f)',
          ELN('6-142'),
          `${INDEPENDENT_OPENING} … (f) for any office to be filled by all the voters of any state senatorial district, three thousand;`,
        ),
      ],
      [
        'state-house',
        1500,
        cite(
          'N.Y. Election Law § 6-142(2)(g)',
          ELN('6-142'),
          `${INDEPENDENT_OPENING} … (g) for any office to be filled by all the voters of an assembly district, one thousand five hundred;`,
        ),
      ],
    ] as const
  ).map(([key, count, citation]) => [key, { count, citation }]),
);

/** The parties with primaries in every year the part serves. */
const PRIMARY_PARTIES: readonly string[] = [
  'democratic',
  'republican',
  'conservative',
  'working_families',
];

const STATE_BOARD = 'New York State Board of Elections';
const FIVE_PM: LocalTime = '17:00';

/** Throws a RangeError for a year the part does not serve for the office. */
function assertServed(year: number, office: OfficeRef): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no ${NY_PRIMARY_GENERAL} rules for ${String(year)}`);
  }
  if (year === 2022 && MOVED_IN_2022.has(office.officeTypeId)) {
    throw new RangeError(
      `${STATE}: the 2022 ${office.officeTypeId} primary was moved by a court order the part does not model`,
    );
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

/** The fourth Tuesday in June of § 8-100(1)(a). */
function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 4);
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** A last day moved off a Saturday, a Sunday or a public holiday (Election Law § 1-106(1)). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  const moved = roll(date, 'next_business_day', holidays(yearOf(date)));
  return computed(
    moved,
    moved === date
      ? citation
      : {
          ...citation,
          citation: `${citation.citation}; ${NY_COMPUTATION_OF_TIME.citation}`,
          quote: `${citation.quote} … ${NY_COMPUTATION_OF_TIME.quote}`,
        },
  );
}

function primaryGeneralContests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year, office);
  if (year % 2 !== 0) {
    return [];
  }
  const primary = primaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL,
      electsOutright: false,
    },
  ];
}

/** The row of a signature table: by the statewide group, else by office type. */
function signersOf(
  table: ReadonlyMap<string, { readonly count: number; readonly citation: Citation }>,
  office: OfficeRef,
): Computed<SignatureRule> | null {
  const row = table.get(
    STATEWIDE_TYPES.has(office.officeTypeId) ? 'statewide' : office.officeTypeId,
  );
  return row === undefined ? null : computed({ kind: 'fixed', count: row.count }, row.citation);
}

/** Where a statewide office's petitions go; a district office's depend on its district (§ 6-144). */
function whereToFile(office: OfficeRef, contest: ContestRef): Computed<string> | null {
  if (STATEWIDE_TYPES.has(office.officeTypeId))
    return computed(STATE_BOARD, FILED_WITH_STATE_BOARD);
  const year = yearOf(contest.date);
  if (
    (year !== 2026 && year !== 2028) ||
    office.state !== STATE ||
    office.jurisdictionKind !== 'state' ||
    office.templateKey !== office.officeTypeId ||
    office.schedule !== NY_PRIMARY_GENERAL ||
    office.trackSet !== NY_PARTISAN ||
    office.partisan !== true
  )
    return null;
  if (
    contest.kind === 'primary'
      ? contest.date !== primaryDay(year) || !PRIMARY_PARTIES.some((p) => p === contest.party)
      : contest.kind !== 'general' ||
        contest.date !== novemberElectionDay(year) ||
        contest.party !== null
  )
    return null;
  return districtPetitionBoard(office);
}

/** The filing hour at the State Board (§ 1-106(1)); a county board's hours differ by county. */
function closingHour(office: OfficeRef): Computed<LocalTime> | null {
  return STATEWIDE_TYPES.has(office.officeTypeId) ? computed(FIVE_PM, FILING_HOURS) : null;
}

/** The last day to file a designating petition of `year`, before any roll. */
function designationDue(year: number): Computed<IsoDate> {
  const primary = primaryDay(year);
  // The twelfth Monday before a Tuesday is 78 days earlier; the twelfth Thursday 82 days.
  return year === 2026
    ? computed(daysBefore(primary, 78), DESIGNATION_FILED_2026)
    : computed(daysBefore(primary, 82), DESIGNATION_FILED);
}

/** The designating petition: signed from 37 days (41 in 2026) before the last day to file it. */
function designating(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const primary = primaryDay(year);
  const due = designationDue(year);
  const opens = computed(
    daysBefore(primary, 85), // the thirteenth Monday before a Tuesday
    year === 2026 ? DESIGNATION_FILED_2026 : DESIGNATION_FILED,
  );
  const closes = lastDay(due.value, holidays, due.citation);
  const signed =
    year === 2026
      ? computed(daysBefore(due.value, 41), DESIGNATION_SIGNED_2026)
      : year === 2024 && office.officeTypeId === 'us-house'
        ? computed(CONGRESS_SIGNED_2024_DAY, CONGRESS_SIGNED_2024)
        : computed(daysBefore(due.value, 37), DESIGNATION_SIGNED);
  return {
    track: 'party_primary',
    opensOn: opens,
    closesOn: closes,
    closesTime: closingHour(office),
    petitionOpens: signed,
    petitionDue: closes,
    fee: computed({ kind: 'none' }, due.citation),
    signatures: signersOf(DESIGNATING_SIGNERS, office),
    alternatives: [],
    whereToFile: whereToFile(office, contest),
    withdrawalDeadline: lastDay(addDays(closes.value, 4), holidays, DESIGNATION_DECLINED),
  };
}

/** The opportunity-to-ballot petition (§ 6-164): enrolled members ask to write in a name. */
function opportunityToBallot(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = yearOf(contest.date);
  // The eleventh Thursday before a Tuesday is 75 days earlier.
  const closes = lastDay(daysBefore(primaryDay(year), 75), holidays, OTB_FILED);
  const designationClosed = lastDay(designationDue(year).value, holidays, OTB_SIGNED);
  const signers = signersOf(DESIGNATING_SIGNERS, office);
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: closes,
    closesTime: closingHour(office),
    petitionOpens: computed(daysBefore(designationClosed.value, 16), OTB_SIGNED),
    petitionDue: closes,
    fee: computed({ kind: 'none' }, OTB_FILED),
    signatures:
      signers === null
        ? null
        : computed(signers.value, {
            ...signers.citation,
            citation: `${OTB_SIGNERS.citation}; ${signers.citation.citation}`,
            quote: `${OTB_SIGNERS.quote} … ${signers.citation.quote}`,
          }),
    alternatives: [],
    whereToFile: whereToFile(office, contest),
    withdrawalDeadline: null,
  };
}

/** The independent nominating petition: filed 24 to 23 weeks before the general election. */
function independent(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const general = contest.date;
  const opens = computed(daysBefore(general, 24 * 7), INDEPENDENT_FILED);
  const closes = lastDay(daysBefore(general, 23 * 7), holidays, INDEPENDENT_FILED);
  return {
    track: 'independent',
    opensOn: opens,
    closesOn: closes,
    closesTime: closingHour(office),
    petitionOpens: computed(daysBefore(closes.value, 6 * 7), INDEPENDENT_SIGNED),
    petitionDue: closes,
    fee: computed({ kind: 'none' }, INDEPENDENT_FILED),
    signatures: signersOf(INDEPENDENT_SIGNERS, office),
    alternatives: [],
    whereToFile: whereToFile(office, contest),
    withdrawalDeadline: lastDay(
      addDays(daysBefore(general, 23 * 7), 3),
      holidays,
      INDEPENDENT_DECLINED,
    ),
  };
}

function partisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year, office);
  if (year % 2 !== 0) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [designating(office, contest, holidays), opportunityToBallot(office, contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [independent(office, contest, holidays)];
  }
  return [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const REGISTRATION: Note = {
  quote:
    'No officer, member or agent of any political committee shall receive any receipt, transfer or contribution, or make any expenditure or incur any liability until the committee shall have chosen a treasurer and depository and filed their names in accordance with this subdivision.',
  sourceUrl: ELN('14-118'),
  ruleCitation: 'N.Y. Election Law § 14-118(1)',
};

/** The state committee's designation beside the petition (P6 item 4). */
const COMMITTEE_OR_PETITION: Note = {
  quote:
    'Party designation of a candidate for nomination for any office to be filled by the voters of the entire state shall be made by the state committee. … Enrolled members of the party may make other designations by petition for members of the same party.',
  sourceUrl: ELN('6-104'),
  ruleCitation: 'N.Y. Election Law § 6-104',
};

/** The generic steps in the generic order, with the registration step after the declaration. */
function steps(officeTypeId: string): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
    note: Note | null = null,
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step(
      'collect_signatures',
      'signatures',
      'petition_due',
      ['petition'],
      COMMITTEE_DESIGNATED_TYPES.has(officeTypeId) ? COMMITTEE_OR_PETITION : null,
    ),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // Before the committee's first receipt or expenditure, a day the data does not hold: no anchor.
    step('register_committee', 'always', null, ['finance_registration'], REGISTRATION),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const REVIEWED_FROM = '2026-12-20';

// P6 represents a lesser-of formula by its ceiling and a citation. S05
// withholds that ceiling as an exact count. The conditional signature step
// is hidden in that case, so show the actual rule on a visible step.
function petitionNote(type: string, independent: boolean): Note | null {
  const statewide = STATEWIDE_TYPES.has(type);
  const table = independent ? INDEPENDENT_SIGNERS : DESIGNATING_SIGNERS;
  const row = table.get(statewide ? 'statewide' : type);
  if (!row) return null;
  const { citation, count } = row;
  const district = independent
    ? 'Compare it with 5% of the last gubernatorial vote in the district, excluding blank and void votes.'
    : 'Compare it with 5% of the preceding active enrollment for the party in this district.';
  const statewideRule = independent
    ? 'Compare against 1% of the last gubernatorial vote, excluding blank and void ballots. In each of half the congressional districts the lower of 500 or 1% of enrolled voters also applies.'
    : 'Compare against 5% of active statewide party enrollment. In each of half the congressional districts the lower of 100 or 5% of those enrolled party voters also applies.';
  const quote = statewide
    ? citation.quote
    : independent
      ? INDEPENDENT_FORMULA
      : DESIGNATION_OPENING;
  return {
    sourceUrl: citation.sourceUrl,
    ruleCitation: `${citation.citation}. The petition threshold is the lower number. The ceiling is ${String(count)} signatures. ${statewide ? statewideRule : district} Confirm the count with the board of elections.`,
    quote,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!NY_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || on < SERVED_FROM) return null;
  const federal = officeTypeId === 'us-house' || officeTypeId === 'us-senate';
  const reviewed = on >= REVIEWED_FROM;
  if (federal && !reviewed) return null;
  if (track !== 'party_primary' && track !== 'independent' && track !== 'write_in') return null;
  const threshold = reviewed ? petitionNote(officeTypeId, track === 'independent') : null;
  if (track === 'write_in') {
    // Do not extend the local opportunity instruction to state executive
    // offices where the state committee may designate a candidate.
    return threshold && !COMMITTEE_DESIGNATED_TYPES.has(officeTypeId)
      ? opportunityPlan(on, threshold)
      : null;
  }
  const committee = track === 'party_primary' && COMMITTEE_DESIGNATED_TYPES.has(officeTypeId);
  return {
    state: STATE,
    validFrom: reviewed ? REVIEWED_FROM : SERVED_FROM,
    // Federal candidates follow New York ballot law. The committee
    // registration step here is for state candidates.
    steps: steps(officeTypeId)
      .filter((s) => !federal || s.id !== 'register_committee')
      .map((s) => {
        if (!threshold) return s;
        if (s.id === 'check_eligibility') return { ...s, note: threshold };
        if (s.id === 'prepare_declaration' && committee)
          return { ...s, note: COMMITTEE_OR_PETITION };
        if (s.id === 'collect_signatures' && !committee) return { ...s, note: null };
        return s;
      }),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

export const nyStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [NY_PRIMARY_GENERAL, NY_PENSION_BOARD],
  trackSets: [NY_PARTISAN, NY_PENSION_BOARD_TRACKS],
  runPlanOfficeTypes: NY_RUN_PLAN_OFFICE_TYPES,
  // The retirement system conducts its own elections (Education Law §§ 505, 505-a): no public contest.
  contests: ({ office, year }) =>
    office.schedule === NY_PRIMARY_GENERAL ? primaryGeneralContests(office, year) : [],
  filingTracks: ({ office, contest }, holidays) =>
    office.trackSet === NY_PARTISAN ? partisanTracks(office, contest, holidays) : [],
  certificationDate: ({ contest }) => nyGeneralCertification(contest),
  runPlan,
};

/** Exported for the family test: § 8-100(1)(a)'s primary of `year`. */
export const nyPrimaryDay = (year: number): IsoDate => primaryDay(year);
