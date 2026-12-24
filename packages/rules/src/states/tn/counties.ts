// Tennessee's counties family part (D-950, D-951): the contests, filing tracks and run plans of the
// county offices the constitution makes elective (art. VII, sec. 1 and art. VI, sec. 13). Their
// contests are the county primary of each statewide political party and the regular August
// election; which of the even years an office is elected in follows from its template's stagger
// groups (PIPE-expand step 8), except the county legislative bodies, whose by-district offices carry
// no group and whose years tn_county_commission gives from Tenn. Code Ann. 5-5-102(e)(2). A county
// party may nominate by a method other than a primary, and its county primary may fall in March of
// a presidential year or in May: the part gives the state default of 2-13-203(e)(3), March in a
// presidential year as the published calendars show it, and a county's own call arrives as a notice
// (D-330). Tenn. Code Ann. 8-24-102 sets only a minimum salary, which the county legislative body
// may exceed, so the template's `county_pay` is local and this part gives no `countyPay` (D-317).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { tnLocalCertification } from '../statutory-certification.ts';
import { THURSDAY, TUESDAY, addDays, daysBefore, nthWeekdayOfMonth, roll } from '../../dates.ts';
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

export const TN_COUNTY_PARTISAN = 'tn_county_partisan';
export const TN_COUNTY_COMMISSION = 'tn_county_commission';

const STATE = 'TN';

// The General Assembly's own copies: the Tennessee Code Commission's annual reenactment volumes and
// the constitution as the House's legislative manual prints it, and the bill that set the
// presidential preference primary's day.
const CODE_2026 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2026/TNCodeBill_Volume1_2026.pdf';
const CODE_2025 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2025/TNCodeBill_Volume1_2025.pdf';
const HB1933_2018 = 'https://www.capitol.tn.gov/Bills/110/Bill/HB1933.pdf';
const CONSTITUTION =
  'https://www.capitol.tn.gov/Archives/House/104GA/Publications/LegManual/appendix%20V.pdf';
const SB0599_2011 = 'https://www.capitol.tn.gov/Bills/107/Bill/SB0599.pdf';
const HAMILTON_GUIDE =
  'https://elect.hamiltontn.gov/CandidateInfo/QualificationsforElectedOfficesinTN.aspx';
/** The Williamson County Election Commission's candidate questions, which name the write-in section. */
const WILLIAMSON_FAQ = 'https://www.williamsoncounty-tn.gov/2136/Candidate-FAQ';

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

const AUGUST_DAY = cite(
  'Tenn. Const. art. VII, sec. 5',
  CONSTITUTION,
  'Elections for judicial and other civil officers shall be held on the first Thursday in August, one thousand eight hundred and seventy, and forever thereafter on the first Thursday in August next preceding the expiration of their respective terms of service.',
);
const COMMISSION_YEARS = cite(
  'Tenn. Code Ann. 5-5-102(e)(2)',
  CODE_2025,
  'Members of the county legislative body shall be elected in the regular August election in 1978 and every four (4) years thereafter.',
);
const PRIMARY_DAY = cite(
  'Tenn. Code Ann. 2-13-203(e)(3)',
  CODE_2026,
  'Primaries, if any, for nominating candidates for any office which will appear on the regular August election ballot shall be held on the first Tuesday in May before the August election. In the years in which an election will be held for president of the United States, a political party primary for offices to be elected in the regular August election may be held on the same day as the presidential preference primary.',
);
const PRESIDENTIAL_PRIMARY_DAY = cite(
  'Tenn. Code Ann. 2-13-205, as amended by 2011 Senate Bill 599, sec. 1',
  SB0599_2011,
  'Tennessee Code Annotated, Section 2-13-205, is amended by deleting the language "first Tuesday in February" and substituting instead the language "first Tuesday in March".',
);

// The qualifying deadlines of 2-5-101(a)(3), the same words as the 2022 reenactment's (a)(2).
const MAY_QUALIFYING = cite(
  'Tenn. Code Ann. 2-5-101(a)(3)',
  CODE_2026,
  'Independent and primary candidates for any office to be filled in a regular August general election for which a May primary has been called under § 2-13-203 shall qualify by filing their petitions for the August election no later than twelve o’clock (12:00) noon, prevailing time, on the third Thursday in February.',
);
const MARCH_QUALIFYING = cite(
  'Tenn. Code Ann. 2-5-101(a)(3)',
  CODE_2026,
  'In presidential election years, if a political party calls for the county primary in March, the qualifying deadline for candidates in the primary and independent candidates for those offices shall be twelve o’clock (12:00) noon, prevailing time, on the second Thursday in December.',
);
const INDEPENDENTS_WITH_PRIMARY = cite(
  'Tenn. Code Ann. 2-5-101(a)(3)',
  CODE_2026,
  'Independent candidates for offices which will appear on the county primary ballot shall qualify by filing their petitions at the same time primary candidates qualify.',
);
const PREVIOUS_BUSINESS_DAY = cite(
  'Tenn. Code Ann. 2-5-101(g)(2)',
  CODE_2026,
  'If the qualifying deadline falls on a Saturday, Sunday, or state holiday, the qualifying deadline shall be twelve o’clock (12:00) noon, prevailing time, on the previous business day.',
);
const SIGNATURES = cite(
  'Tenn. Code Ann. 2-5-101(b)(1)',
  CODE_2026,
  'Nominating petitions shall be signed by the candidate and twenty-five (25) or more registered voters who are eligible to vote to fill the office.',
);
const WITHDRAWAL = cite(
  'Tenn. Code Ann. 2-5-204(b)(1)',
  CODE_2026,
  'A candidate’s request to withdraw shall be filed no later than twelve o’clock (12:00) noon prevailing time on the seventh day after the qualifying deadline for the election.',
);
const NO_FEE = cite(
  'Hamilton County Election Commission, Candidate Qualifications & Petitions',
  HAMILTON_GUIDE,
  'The State of Tennessee does not use filing fees.',
);

const WRITE_IN = cite(
  'Tenn. Code Ann. 2-7-133',
  WILLIAMSON_FAQ,
  'If an individual wishes to become a write-in candidate, they must file a certificate of write-in candidacy no later than 12:00 noon prevailing time fifty (50) days before the date of the election. Otherwise, any other names which are written in for election to an elected office will not be counted in the official results. (See T.C.A. § 2-7-133)',
);
const WRITE_IN_DAYS = 50;

/** The statewide political parties whose county primaries the published calendars show. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`tn counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, ids: readonly string[], kind: 'schedule' | 'track set'): void {
  if (!ids.includes(id)) {
    throw new RangeError(`tn counties: unknown ${kind} ${id}`);
  }
}

/** A presidential election year, in which the county primary falls on the preference primary's day. */
function isPresidentialYear(year: number): boolean {
  return year % 4 === 0;
}

/** The county primary: the first Tuesday in March of a presidential year, else the first Tuesday in May. */
function countyPrimary(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  if (isPresidentialYear(year)) {
    return { date: nthWeekdayOfMonth(year, 3, TUESDAY, 1), citation: PRESIDENTIAL_PRIMARY_DAY };
  }
  return { date: nthWeekdayOfMonth(year, 5, TUESDAY, 1), citation: PRIMARY_DAY };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(office.schedule, [TN_COUNTY_PARTISAN, TN_COUNTY_COMMISSION], 'schedule');
  if (year % 2 !== 0) {
    return [];
  }
  const commission = office.schedule === TN_COUNTY_COMMISSION;
  if (commission && (year - 1978) % 4 !== 0) {
    return [];
  }
  const primary = countyPrimary(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary.date,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    {
      date: nthWeekdayOfMonth(year, 8, THURSDAY, 1),
      kind: 'general',
      party: null,
      dateCitation: commission ? COMMISSION_YEARS : AUGUST_DAY,
      electsOutright: false,
    },
  ];
}

/**
 * The qualifying deadline of the county primary held in `year` (2-5-101(a)(3)): the second Thursday
 * in December before a March primary, the third Thursday in February before a May primary, moved to
 * the previous business day when it falls on a weekend or a state holiday (2-5-101(g)(2)).
 */
function qualifyingDeadline(
  year: number,
  holidays: StateHolidays,
): { readonly date: IsoDate; readonly citation: Citation } {
  const presidential = isPresidentialYear(year);
  const unrolled = presidential
    ? nthWeekdayOfMonth(year - 1, 12, THURSDAY, 2)
    : nthWeekdayOfMonth(year, 2, THURSDAY, 3);
  const date = roll(unrolled, 'previous_business_day', holidays(Number(unrolled.slice(0, 4))));
  const rule = presidential ? MARCH_QUALIFYING : MAY_QUALIFYING;
  return { date, citation: date === unrolled ? rule : PREVIOUS_BUSINESS_DAY };
}

type TrackFields = Pick<TrackOut, 'track' | 'closesOn'>;

function track(fields: TrackFields): TrackOut {
  return {
    ...fields,
    opensOn: null,
    closesTime: computed('12:00', fields.closesOn.citation),
    petitionOpens: computed(daysBefore(fields.closesOn.value, 60), PETITION_ISSUE),
    // § 2-5-101(a)(1) ties original and duplicate petitions to the qualifying
    // deadline. Keep the county primary call and holiday adjustment intact.
    petitionDue:
      fields.closesOn.value >= '2027-01-01'
        ? computed(fields.closesOn.value, PETITION_WITH_QUALIFYING)
        : null,
    fee: computed({ kind: 'none' } as const, NO_FEE),
    signatures: computed({ kind: 'fixed', count: 25 } as const, SIGNATURES),
    alternatives: [],
    whereToFile: computed('the county election commission', WHERE_COUNTY),
    withdrawalDeadline: computed(addDays(fields.closesOn.value, 7), WITHDRAWAL),
  };
}

/**
 * The write-in certificate of the regular August election, due by noon fifty days before it
 * (2-7-133): always a Wednesday from June 12 to 18, on which no legal holiday falls. The county
 * primary's is not given: before a March primary the fiftieth day is a Monday in mid-January, which
 * the third Monday in January can be, and no text read says where the deadline then moves.
 */
function writeInTrack(electionDate: IsoDate): TrackOut {
  const closesOn = computed(daysBefore(electionDate, WRITE_IN_DAYS), WRITE_IN);
  return {
    track: 'write_in',
    opensOn: null,
    closesOn,
    closesTime: computed('12:00', WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' } as const, NO_FEE),
    signatures: computed({ kind: 'none' } as const, WRITE_IN_NOTICE),
    alternatives: [],
    whereToFile: computed('the county election commission', WRITE_IN_NOTICE),
    withdrawalDeadline: computed(daysBefore(electionDate, 5), WRITE_IN_NOTICE),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertKnown(office.trackSet, [TN_COUNTY_PARTISAN], 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  const deadline = qualifyingDeadline(year, holidays);
  if (contest.kind === 'primary') {
    return [
      track({ track: 'party_primary', closesOn: computed(deadline.date, deadline.citation) }),
    ];
  }
  if (contest.kind === 'general') {
    // Independents for an office on the county primary ballot qualify with the primary candidates.
    const citation =
      deadline.citation === PREVIOUS_BUSINESS_DAY ? deadline.citation : INDEPENDENTS_WITH_PRIMARY;
    return [
      track({ track: 'independent', closesOn: computed(deadline.date, citation) }),
      writeInTrack(contest.date),
    ];
  }
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when` and form kinds.
// Tennessee's candidate files the nominating petition, with its signatures, by the qualifying
// deadline, so the signature step is anchored to closes_on with the rule that sets it. No section
// read gives the Registry of Election Finance's treasurer appointment a deadline, so the plan has no
// register_committee step.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const PARTY_NOMINATION = cite(
  'Tenn. Code Ann. 2-13-203(a)(1)',
  CODE_2026,
  'Statewide political parties may nominate their candidates for any office other than those required by § 2-13-202 to be nominated in a primary election by any method authorized under the rules of the party or by primary election under this title.',
);
const PETITION_WITH_QUALIFYING = cite(
  'Tenn. Code Ann. 2-5-101(a)(1)',
  CODE_2026,
  'Candidates shall qualify by filing all nominating petitions, including any duplicate nominating petitions, by the deadlines set out in the schedule in this section.',
);
const PETITION_ISSUE = cite(
  'Tenn. Code Ann. 2-5-102(b)(5)',
  HB1933_2018,
  "Nominating petitions must not be issued by any administrator, deputy, county election commissioner, or employee of the coordinator's office more than sixty (60) days before the qualifying deadline for the office for which the petition is issued",
);
const WHERE_COUNTY = cite(
  'Tenn. Code Ann. 2-5-104(a)',
  CODE_2026,
  "Each independent or primary candidate, other than those filing under § 2-5-103, and those filing under subsection (b) or subsection (c), shall file the candidate's original nominating petition with the chair or the administrator of elections of the county election commission in the county in which the candidate is a resident and shall file certified duplicates of the nominating petition with the chairs or administrators of the county election commissions in all counties wholly or partially within the area served by the office which the candidate seeks.",
);
const WRITE_IN_NOTICE = cite(
  'Tenn. Code Ann. 2-7-133(i)(1)',
  CODE_2026,
  'The notice shall be on a form prescribed by the coordinator of elections and shall not require signatures of any person other than the write-in candidate requesting ballots be counted. Upon timely receiving the notice required by this subsection, the county election commission shall promptly inform the state coordinator of elections, the registry of election finance, as well as all other candidates participating in the affected election. A write-in candidate may withdraw the notice by filing a letter of withdrawal in the same manner as the original notice was filed no later than the fifth day before the election.',
);
const OFFICE_HOURS = cite(
  'Tenn. Code Ann. 2-5-101(d)',
  CODE_2026,
  'Offices in which petitions are to be filed shall be open until four o’clock (4:00 p.m.) prevailing time on the final day of any qualifying period.',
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

const RUN_PLAN_VALID_FROM: IsoDate = SERVED_FROM;

function runPlanFor(filer: TrackKind): RunPlanTemplate {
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
        filer === 'party_primary' ? note(PARTY_NOMINATION) : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'closes_on',
        ['petition'],
        note(PETITION_WITH_QUALIFYING),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], note(NO_FEE)),
      step('file_paperwork', 'always', 'closes_on', [], note(OFFICE_HOURS)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const TN_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'county-treasurer',
  'county-clerk',
  'county-assessor',
  'county-row-other',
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
    !(TN_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const tnCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [TN_COUNTY_PARTISAN, TN_COUNTY_COMMISSION],
  trackSets: [TN_COUNTY_PARTISAN],
  runPlanOfficeTypes: TN_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }) => tnLocalCertification(contest),
  runPlan,
};
