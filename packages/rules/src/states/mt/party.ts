// Montana's party offices (D-318, D-950). Each party appoints or elects one male and one female
// committee representative for each election precinct, and a party that elects them may do so in
// the primary (13-38-201), held on the first Tuesday after the first Monday in June before each
// even-year general election (13-1-107(1)); the primary elects the seat (D-329). A candidate files a
// declaration for nomination with the county election administrator (13-10-201(2)(b)) in the window
// of 13-10-201(7), which Ch. 643, L. 2025 (HB 207, effective on approval) moved from 145 to 85 days
// before the primary to 105 to 90 days; no filing fee is required of a party officer (13-10-202(6)).
// A write-in vote counts only for a candidate whose declaration of intent was filed by the deadline
// of 13-10-211(1) (13-38-201(4)(c)); before HB 207 that deadline ran from the first day a ballot had
// to be available under 13-13-205, which no rule here computes, so the write-in track is given for
// contests under HB 207's text only.
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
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

const MCA = 'https://mca.legmt.gov/bills/mca/';
const MCA_2023 = 'https://archive.legmt.gov/bills/2023/mca/';
/** Ch. 643, L. 2025 (HB 207), as enrolled. */
const CH_643 = 'https://archive.legmt.gov/content/Sessions/69th/Contractor_index/CH0643.pdf';

/** The schedule of a precinct committee seat: the primary in each even-numbered year. */
export const MT_PARTY_PRIMARY = 'mt_party_primary';
/** The track set of a precinct committee seat: the declaration for nomination and the write-in declaration. */
export const MT_PARTY_PRECINCT_COMMITTEE = 'mt_party_precinct_committee';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/**
 * The parties whose precinct committee seats are on the primary ballot: the parties the Flathead
 * County election office's final list of 2026 precinct committee candidates shows filing (13-38-201(2)
 * and (3) leave the choice to each party).
 */
export const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The first year the part serves: the earliest published notice its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** HB 207 "is effective on passage and approval"; the Legislature records the Governor's signature on 12 May 2025. */
export const HB_207_FROM: IsoDate = '2025-05-12';
const BEFORE_HB_207: IsoDate = '2025-05-11';

/** A section of the Montana Code Annotated 2025 as the Legislature publishes it. */
function mca(title: number, chapter: number, part: number, section: number): string {
  const pad = (n: number, w: number) => String(n).padStart(w, '0');
  const t = pad(title, 3);
  const c = pad(chapter, 3);
  const p = pad(part, 3);
  const s = pad(section, 3);
  return `title_${t}0/chapter_${c}0/part_${p}0/section_${s}0/${t}0-${c}0-${p}0-${s}0.html`;
}

function cite(
  citation: string,
  path: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
  base: string = MCA,
): Citation {
  return { citation, sourceUrl: `${base}${path}`, quote, validFrom, validTo };
}

/** The primary's date: the first Tuesday after the first Monday in June before an even-year general election. */
export const PRIMARY_DATE = cite(
  'MCA 13-1-107(1)',
  mca(13, 1, 1, 7),
  'On the first Tuesday after the first Monday in June preceding a general election held in an even-numbered year, a primary election must be held throughout the state.',
);
/** A party that elects its precinct committee representatives may elect them in the primary. */
export const PRIMARY_ELECTS = cite(
  'MCA 13-38-201(3)(b)',
  mca(13, 38, 2, 1),
  'elect precinct committee representatives in a primary election, subject to 13-10-209 and subsection (4) of this section.',
);
/** The representatives' residence and registration. */
export const RESIDENT_VOTER = cite(
  'MCA 13-38-201(1)',
  mca(13, 38, 2, 1),
  'The committee representatives must be residents and registered voters of the precinct.',
);
/** A precinct office's declaration is filed with the county election administrator. */
export const WHERE_TO_FILE = cite(
  'MCA 13-10-201(2)(b)',
  mca(13, 10, 2, 1),
  'the election administrator for a county, municipal, precinct, or district office (other than a member of the legislature or a judge of the district court) to be voted for in only one county.',
);
/** No filing fee for a party officer. */
export const NO_FEE = cite(
  'MCA 13-10-202(6)',
  mca(13, 10, 2, 2),
  'for officers of political parties, presidential electors, and officers who receive no salary or fees, no filing fee is required.',
);
/** The write-in vote for a precinct committee seat counts only with a timely declaration of intent. */
export const WRITE_IN_COUNTS = cite(
  'MCA 13-38-201(4)(c)',
  mca(13, 38, 2, 1),
  'write-in votes for a precinct committee representative may be counted as specified in 13-15-206(5) only if the individual whose name is written in has filed a declaration of intent as a write-in candidate by the deadline prescribed in 13-10-211(1);',
);
/** The county canvass, within 14 days after the election. */
export const COUNTY_CANVASS = cite(
  'MCA 13-15-401(1)',
  mca(13, 15, 4, 1),
  'The governing body of a county or consolidated local government is ex officio a board of county canvassers and shall meet as the board of county canvassers at the usual meeting place of the governing body at a time determined by the board and within 14 days after each election to complete the canvass of returns.',
);

/** 13-10-201(7) before HB 207: from 145 days before the primary to 5 p.m. 85 days before it. */
export const WINDOW_BEFORE_HB_207 = cite(
  'MCA 13-10-201(7) (2023)',
  mca(13, 10, 2, 1),
  "Except as provided in 13-10-211, a candidate's declaration for nomination must be filed no sooner than 145 days before the election in which the office first appears on the ballot and no later than 5 p.m., 85 days before the date of the primary election.",
  SERVED_FROM,
  BEFORE_HB_207,
  MCA_2023,
);
/** 13-10-201(7) as HB 207 amended it: from 105 days before the primary to 5 p.m. 90 days before it. */
export const WINDOW = cite(
  'MCA 13-10-201(7)',
  mca(13, 10, 2, 1),
  "Except as provided in 13-10-211, a candidate's declaration for nomination must be filed no sooner than 105 days before the election and no later than 5 p.m., 90 days before the date of the primary election.",
  HB_207_FROM,
);
/** 13-10-211(1) as HB 207 amended it: the declaration of intent by 5 p.m. on the 90th day before the election. */
export const WRITE_IN_DEADLINE = cite(
  'MCA 13-10-211(1)',
  mca(13, 10, 2, 11),
  'the declaration must be filed no later than 5 p.m. on the 90th day before the election',
  HB_207_FROM,
);
/** HB 207's effective-date section. */
export const HB_207_EFFECTIVE: Citation = {
  citation: 'Ch. 643, L. 2025, sec. 8',
  sourceUrl: CH_643,
  quote: 'Effective date. [This act] is effective on passage and approval.',
  validFrom: HB_207_FROM,
  validTo: null,
};

/** One text of 13-10-201(7): days before the primary that open and close the window. */
type WindowRule = {
  readonly opensDays: number;
  readonly closesDays: number;
  readonly window: Citation;
  readonly writeIn: Citation | null;
};

const WINDOW_RULES: readonly Versioned<WindowRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_HB_207,
    rule: { opensDays: 145, closesDays: 85, window: WINDOW_BEFORE_HB_207, writeIn: null },
  },
  {
    validFrom: HB_207_FROM,
    validTo: null,
    rule: { opensDays: 105, closesDays: 90, window: WINDOW, writeIn: WRITE_IN_DEADLINE },
  },
];

/** Days from election day to the last day of the county canvass (13-15-401(1)). */
const CANVASS_DAYS = 14;
/** The hour 13-10-201(7) and 13-10-211(1) state: 5 p.m. */
const FIVE_PM = '17:00';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`MT party: no rules for ${String(year)}`);
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The primary of `year` (13-1-107(1)), or null in an odd-numbered year. */
export function primaryDate(year: number): IsoDate | null {
  if (year % 2 !== 0) {
    return null;
  }
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== MT_PARTY_PRIMARY) {
    throw new RangeError(`MT party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  const date = primaryDate(year);
  if (date === null) {
    return [];
  }
  // The contest stays when the seat is uncontested: an election the administrator does not hold is
  // decided by the filing, which the deadline still governs (13-38-201(4)(a), (b)).
  return PRIMARY_PARTIES.map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DATE,
    electsOutright: true,
  }));
}

function isPrimary(contest: ContestRef): boolean {
  return contest.kind === 'primary' && primaryDate(yearOf(contest.date)) === contest.date;
}

const DECLARATION_ONLY = cite(
  'MCA 13-10-201(3)',
  mca(13, 10, 2, 1),
  '(3) Each candidate shall sign the declaration and send with it the required filing fee or, in the case of an indigent candidate, send with it the documents required by 13-10-203.',
);
const WITHDRAWAL = cite(
  'MCA 13-10-325(1)(b)',
  mca(13, 10, 3, 25),
  '(b) A candidate may not withdraw after the candidate filing deadline established in 13-10-201(7).',
);

/**
 * The declaration for nomination, in the window of 13-10-201(7). Both texts count whole weeks and
 * days back from a Tuesday, so each date falls on one weekday every year.
 */
function declarationTrack(rule: WindowRule, primary: IsoDate): TrackOut {
  const closes = addDays(primary, -rule.closesDays);
  return {
    track: 'party_primary',
    opensOn: computed(addDays(primary, -rule.opensDays), rule.window),
    closesOn: computed(closes, rule.window),
    closesTime: computed(FIVE_PM, rule.window),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, DECLARATION_ONLY),
    alternatives: [],
    whereToFile: computed('the county election administrator', WHERE_TO_FILE),
    withdrawalDeadline: computed(closes, WITHDRAWAL),
  };
}

/** The write-in declaration of intent, under HB 207's text of 13-10-211(1). */
function writeInTrack(deadline: Citation, primary: IsoDate): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(addDays(primary, -90), deadline),
    closesTime: computed(FIVE_PM, deadline),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, deadline),
    alternatives: [],
    whereToFile: computed('the county election administrator', COUNTY_INTENT),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== MT_PARTY_PRECINCT_COMMITTEE) {
    throw new RangeError(`MT party: unknown track set ${office.trackSet}`);
  }
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest)) {
    return [];
  }
  const rule = selectVersion(WINDOW_RULES, contest.date);
  const tracks = [declarationTrack(rule, contest.date)];
  if (rule.writeIn !== null) {
    tracks.push(writeInTrack(rule.writeIn, contest.date));
  }
  return tracks;
}

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== MT_PARTY_PRIMARY) {
    throw new RangeError(`MT party: unknown schedule ${office.schedule}`);
  }
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest)) {
    return null;
  }
  return computed(addDays(contest.date, CANVASS_DAYS), COUNTY_CANVASS);
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Citation | null,
): RunPlanTemplateStep {
  return {
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note:
      note === null
        ? null
        : { quote: note.quote, sourceUrl: note.sourceUrl, ruleCitation: note.citation },
  };
}

/** The run plan of a precinct committee seat on the primary ballot: the declaration, no fee. */
const PARTY_OFFICE_PLAN: Versioned<RunPlanTemplate> = {
  validFrom: SERVED_FROM,
  validTo: null,
  rule: {
    state: 'MT',
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], RESIDENT_VOTER),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  },
};

// A private election or appointment is not the county-administered primary.
// The declaration of intent has its own methods and deadline. Section
// 13-10-201(7)'s 105-day opening expressly excepts 13-10-211.
const PARTY_CHOICE = cite(
  'MCA 13-38-201(3)',
  mca(13, 38, 2, 1),
  "(3) If a political party chooses to elect precinct committee representatives, the party may: (a) administer the election itself as provided in the party's rules; or (b) elect precinct committee representatives in a primary election, subject to 13-10-209 and subsection (4) of this section.",
);
// County administrators can provide the current prescribed blank. This is a
// separate step from filing a precinct declaration with the county. The
// electronic exception in subsection (3) is for Secretary of State filings.
const REQUEST_BLANK = cite(
  'MCA 13-10-201(6)(c) (obtaining the nomination form)',
  mca(13, 10, 2, 1),
  'The secretary of state and election administrator shall furnish declaration for nomination forms to individuals requesting them.',
);
const ACKNOWLEDGMENT = cite(
  'MCA 13-10-201(3) (acknowledgment of a county filing)',
  mca(13, 10, 2, 1),
  'the declaration for nomination must be acknowledged by an officer empowered to acknowledge signatures or by the officer of the office at which the filing is made.',
);

const PRIMARY_PLAN: RunPlanTemplate = {
  ...PARTY_OFFICE_PLAN.rule,
  validFrom: '2026-12-20',
  steps: [
    step('check_eligibility', 'always', null, [], RESIDENT_VOTER),
    step('choose_ballot_line', 'partisan', null, [], PARTY_CHOICE),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], REQUEST_BLANK),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], ACKNOWLEDGMENT),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
};

// Quote the method list only. The lead-in also names the Secretary of
// State, who is not the recipient of a single-county precinct filing.
const INTENT_DELIVERY = cite(
  'MCA 13-10-211(5) (delivery of the completed, signed declaration to the county election administrator)',
  mca(13, 10, 2, 11),
  '(a) by facsimile transmission; (b) in person; (c) by mail; or (d) by electronic mail.',
  HB_207_FROM,
);
const COUNTY_INTENT = cite(
  'MCA 13-10-201(2)(b) via 13-10-211(1)',
  mca(13, 10, 2, 1),
  WHERE_TO_FILE.quote,
  HB_207_FROM,
);

const WRITE_IN_PLAN: RunPlanTemplate = {
  ...PARTY_OFFICE_PLAN.rule,
  validFrom: '2026-12-20',
  steps: [
    step('check_eligibility', 'always', null, [], RESIDENT_VOTER),
    step('choose_ballot_line', 'partisan', null, [], PARTY_CHOICE),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], WRITE_IN_COUNTS),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], INTENT_DELIVERY),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARTY_OFFICE_TYPE) return null;
  if (track === 'write_in') return on >= WRITE_IN_PLAN.validFrom ? WRITE_IN_PLAN : null;
  if (track !== 'party_primary') return null;
  if (on >= PRIMARY_PLAN.validFrom) return PRIMARY_PLAN;
  if (on < PARTY_OFFICE_PLAN.validFrom) {
    return null;
  }
  return selectVersion([PARTY_OFFICE_PLAN], on);
}

export const mtPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [MT_PARTY_PRIMARY],
  trackSets: [MT_PARTY_PRECINCT_COMMITTEE],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
