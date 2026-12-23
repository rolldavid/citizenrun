// South Dakota's party offices (D-318, D-950). Chapter 12-6 governs the election to party office
// (12-6-1), and a party may elect its precinct committeemen and committeewomen (12-5-2) and its
// delegates to the state convention (12-6-6) at the primary when its constitution or bylaws so
// provide. The primary is held in June of every even-numbered year (12-2-1), so the schedule gives a
// contest in even years only, and the party's primary vote elects outright (12-5-13; D-329).
// A precinct committee candidate files a statement with the county auditor by the last Tuesday in
// March (12-5-4); a convention delegate files a nominating petition under 12-6-4, whose deadline
// SL 2026, ch 35 moved from the last to the third Tuesday of March for contests from 1 July 2026
// (SDCL 2-14-16). No write-in vote is counted (12-20-21.2), so no track set gives a write-in track.
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import { SD_NO_FEE } from './statewide.ts';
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

const STATUTES = 'https://sdlegislature.gov/api/Statutes/';
/** HB 1095 (2026) as engrossed by the House, whose struck text is 12-6-4 before SL 2026, ch 35. */
const HB_1095_ENGROSSED = 'https://mylrc.sdlegislature.gov/api/Documents/301692.pdf';

/** The schedule of every party office: the party's primary in each even-numbered year. */
export const SD_PARTY_PRIMARY = 'sd_party_primary';
/** The track set of a precinct committee seat: the statement of candidacy filed with the county auditor. */
export const SD_PARTY_PRECINCT_COMMITTEE = 'sd_party_precinct_committee';
/** The track set of a delegate to the state convention: a nominating petition under 12-6-4. */
export const SD_PARTY_CONVENTION_DELEGATE = 'sd_party_convention_delegate';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/**
 * The parties whose party offices are on the primary ballot: the one party the Secretary of State's
 * 2024 and 2026 "Offices to be filled" pages show electing its precinct committee members and its
 * state convention delegates there (12-5-2 and the parties' bylaws leave the choice to each party).
 */
export const PRIMARY_PARTIES = ['republican'] as const;

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** Every unversioned text below applies to the contests of the years the part serves. */
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** SL 2026, ch 35 states no date, so it took effect on 1 July 2026 (SDCL 2-14-16). */
const SL_2026_CH_35_FROM: IsoDate = '2026-07-01';
const BEFORE_SL_2026_CH_35: IsoDate = '2026-06-30';

function cite(section: string, quote: string): Citation {
  return {
    citation: `SDCL ${section}`,
    sourceUrl: `${STATUTES}${section}.html`,
    quote,
    validFrom: SERVED_FROM,
    validTo: null,
  };
}

/** The primary's date: the first Tuesday after the first Monday in June of every even-numbered year. */
export const PRIMARY_DATE = cite(
  '12-2-1',
  'The primary election provided for in chapter 12-6 shall be held at the regular polling place in every voting precinct throughout the state on the first Tuesday after the first Monday in June of every even-numbered year.',
);
/** Each party's option to elect its precinct committee members at the primary. */
export const PARTY_OPTION = cite(
  '12-5-2',
  "Each political party may elect precinct committeemen and precinct committeewomen at each primary election. If a party chooses to elect precinct committeemen and committeewomen at the primary election pursuant to §§ 12-5-4 to 12-5-13, inclusive, the party shall provide for such election in the party's constitution or bylaws.",
);
/** A party office's candidate must be registered with the party. */
export const PARTY_REGISTRATION = cite(
  '12-6-3.2',
  'No person may sign a declaration of candidacy or be nominated as a political candidate for a party unless that person is a registered voter with that party affiliation.',
);
/** The precinct committee statement of candidacy, its office and its deadline. */
export const STATEMENT_DEADLINE = cite(
  '12-5-4',
  'A candidate for party precinct committeeman or committeewoman shall file a statement in writing, with the county auditor of the county in which he or she is a candidate, not later than the last Tuesday in March before the primary election.',
);
/** The statement stands for the nominating petition: no signatures are gathered. */
export const STATEMENT_IS_PETITION = cite(
  '12-5-4',
  'The statement, when properly filed, operates as a nominating petition for that office.',
);
/** The plurality of the party's primary vote elects, for two years. */
export const PLURALITY_ELECTS = cite(
  '12-5-13',
  "The person receiving the highest number of votes of his or her party, shall be declared elected precinct committeeman and committeewoman respectively, of their party, and shall hold such position for two years, or until his or her successor is elected unless otherwise provided by the party's Constitution or bylaws.",
);
/** No petition may be circulated before the first of January of the election year. */
export const CIRCULATION_OPENS = cite(
  '12-6-4.1',
  'No petition or certificate of nomination covered by this chapter may be circulated prior to the first day of January of the year in which the election will be held.',
);
/** The county canvass, within six calendar days of the election. */
export const COUNTY_CANVASS = cite(
  '12-20-36',
  'Within six calendar days after the close of any election, the officer in charge of the election, with the assistance of a majority of the governing board as the canvassing board, shall make the canvass of votes.',
);
/** No write-in vote is counted, so no write-in track exists. */
export const NO_WRITE_IN = cite(
  '12-20-21.2',
  "If a name is written on a ballot in an attempt to cast a write-in-vote, the write-in vote may not be counted. However, all other votes for which the voter's intent may be determined shall be counted.",
);

/** 12-6-4 before SL 2026, ch 35: the last Tuesday of March at five p.m., with the county auditor. */
export const PETITION_DEADLINE_BEFORE_2026_LAW: Citation = {
  citation: 'SDCL 12-6-4 (before SL 2026, ch 35, § 5)',
  sourceUrl: HB_1095_ENGROSSED,
  quote:
    "unless a petition has been filed on that person's behalf after December thirty-first and by the last Tuesday of March at five p.m. local time before the date of the primary election.",
  validFrom: SERVED_FROM,
  validTo: BEFORE_SL_2026_CH_35,
};
const PETITION_OFFICE_BEFORE_2026_LAW: Citation = {
  ...PETITION_DEADLINE_BEFORE_2026_LAW,
  quote:
    'Nominating petitions for all party and public offices except legislative and judicial offices shall be filed in the office of the county auditor of the county in which the person is a candidate.',
};
/** 12-6-4 as SL 2026, ch 35 amended it: before five p.m. on the third Tuesday of March. */
export const PETITION_DEADLINE: Citation = {
  citation: 'SDCL 12-6-4',
  sourceUrl: `${STATUTES}12-6-4.html`,
  quote:
    "Except as otherwise provided by § 12-5-4 and chapter 12-9, a candidate for nomination or election to any office, other than a presidential election, may not have the candidate's name printed on the official primary election ballot of the candidate's political party, unless a petition has been filed on the candidate's behalf after December thirty-first, but before five p.m. local time on the third Tuesday of March before the date of the primary election.",
  validFrom: SL_2026_CH_35_FROM,
  validTo: null,
};
const PETITION_OFFICE: Citation = {
  ...PETITION_DEADLINE,
  quote:
    'With the auditor of the county in which the individual is a candidate, for all county offices.',
};
const WITHDRAWAL_BEFORE_2026_LAW: Citation = {
  citation: 'SDCL 12-6-8.1 (before SL 2026, ch 35, § 6)',
  sourceUrl: HB_1095_ENGROSSED,
  quote: 'not later than two days after the last Tuesday in March at five p.m.',
  validFrom: SERVED_FROM,
  validTo: BEFORE_SL_2026_CH_35,
};
const WITHDRAWAL_AFTER_2026_LAW: Citation = {
  citation: 'SDCL 12-6-8.1',
  sourceUrl: `${STATUTES}12-6-8.1.html`,
  quote:
    'before five p.m. local time, on the first Thursday after the deadline for filing a nominating petition.',
  validFrom: SL_2026_CH_35_FROM,
  validTo: null,
};

/** Days from election day to the last day of the county canvass (12-20-36). */
const CANVASS_DAYS = 6;
/** The hour both texts of 12-6-4 state: five p.m. local time. */
const FIVE_PM = '17:00';

/** One text of 12-6-4: which Tuesday of March closes the petition, and where it is filed. */
type PetitionRule = {
  readonly tuesday: 3 | -1;
  readonly deadline: Citation;
  readonly office: Citation;
  readonly withdrawal: Citation;
};

const PETITION_RULES: readonly Versioned<PetitionRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_SL_2026_CH_35,
    rule: {
      tuesday: -1,
      deadline: PETITION_DEADLINE_BEFORE_2026_LAW,
      office: PETITION_OFFICE_BEFORE_2026_LAW,
      withdrawal: WITHDRAWAL_BEFORE_2026_LAW,
    },
  },
  {
    validFrom: SL_2026_CH_35_FROM,
    validTo: null,
    rule: {
      tuesday: 3,
      deadline: PETITION_DEADLINE,
      office: PETITION_OFFICE,
      withdrawal: WITHDRAWAL_AFTER_2026_LAW,
    },
  },
];

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`SD party: no rules for ${String(year)}`);
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The primary of `year` (12-2-1), or null in an odd-numbered year. */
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
  if (office.schedule !== SD_PARTY_PRIMARY) {
    throw new RangeError(`SD party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  const date = primaryDate(year);
  if (date === null) {
    return [];
  }
  // The primary elects the party office outright: the plurality of the party's vote (12-5-13; D-329).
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

/** The precinct committee statement: no opening day, no hour, no signatures (12-5-4). */
function statementTrack(year: number): TrackOut {
  // The last Tuesday in March is a named day, not the end of a computed period, and no legal
  // holiday of SDCL 1-5-1 falls in March: the date is never moved.
  return {
    track: 'party_primary',
    opensOn: null,
    closesOn: computed(nthWeekdayOfMonth(year, 3, TUESDAY, -1), STATEMENT_DEADLINE),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, SD_NO_FEE),
    signatures: computed({ kind: 'none' }, STATEMENT_IS_PETITION),
    alternatives: [],
    whereToFile: computed('the county auditor', STATEMENT_DEADLINE),
    withdrawalDeadline: null,
  };
}

/**
 * The delegate's nominating petition (12-6-4). The signatures are the lesser of one percent of the
 * party's last vote for governor in the county and fifty (12-6-7), which no signature rule states,
 * so they are not given.
 */
function petitionTrack(year: number, contestDate: IsoDate): TrackOut {
  const rule = selectVersion(PETITION_RULES, contestDate);
  const close = nthWeekdayOfMonth(year, 3, TUESDAY, rule.tuesday);
  return {
    track: 'party_primary',
    // SDCL 12-6-4 requires filing after December 31. The 12-5-4 statement above is exempt.
    opensOn: computed(`${String(year)}-01-01`, rule.deadline),
    closesOn: computed(close, rule.deadline),
    closesTime: computed(FIVE_PM, rule.deadline),
    petitionOpens: computed(`${String(year)}-01-01`, CIRCULATION_OPENS),
    petitionDue: computed(close, rule.deadline),
    fee: computed({ kind: 'none' }, SD_NO_FEE),
    // SDCL 12-6-7: the lesser of 1% of the party's last vote for governor and 50 voters (stated cap).
    signatures: computed({ kind: 'fixed', count: 50 }, rule.deadline),
    alternatives: [],
    whereToFile: computed('the county auditor', rule.office),
    withdrawalDeadline: computed(addDays(close, 2), rule.withdrawal),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (
    office.trackSet !== SD_PARTY_PRECINCT_COMMITTEE &&
    office.trackSet !== SD_PARTY_CONVENTION_DELEGATE
  ) {
    throw new RangeError(`SD party: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  assertServed(year);
  if (!isPrimary(contest)) {
    return [];
  }
  return office.trackSet === SD_PARTY_PRECINCT_COMMITTEE
    ? [statementTrack(year)]
    : [petitionTrack(year, contest.date)];
}

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== SD_PARTY_PRIMARY) {
    throw new RangeError(`SD party: unknown schedule ${office.schedule}`);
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

/**
 * The run plan of a party office on the primary ballot. The office type holds both the precinct
 * committee seat and the convention delegate, so a step carries only a note that holds for both.
 */
const PARTY_OFFICE_PLAN: Versioned<RunPlanTemplate> = {
  validFrom: SERVED_FROM,
  validTo: null,
  rule: {
    state: 'SD',
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], PARTY_REGISTRATION),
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

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARTY_OFFICE_TYPE || track !== 'party_primary') {
    return null;
  }
  if (on < PARTY_OFFICE_PLAN.validFrom) {
    return null;
  }
  return selectVersion([PARTY_OFFICE_PLAN], on);
}

export const sdPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [SD_PARTY_PRIMARY],
  trackSets: [SD_PARTY_PRECINCT_COMMITTEE, SD_PARTY_CONVENTION_DELEGATE],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
