// West Virginia's party offices (D-950, D-951): the members of each party's executive committees,
// elected in the party's primary every fourth year from 2010 (W. Va. Code § 3-1-9(a) and (f)) on
// the second Tuesday in May (§ 3-5-1). A candidate files a certificate of announcement in the
// primary filing period (§ 3-5-7(c)): the state executive committee with the Secretary of State,
// the county and district committees with the county clerk (§ 3-5-7(b)), each with its fee
// (§ 3-5-8(a)(6)). From the 2026 cycle the Secretary of State also takes write-in certificates for
// the committees, by the close of business on the 49th day before the primary (§ 3-6-4a(c)(1)).
import type { StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  SATURDAY,
  TUESDAY,
  addDays,
  nthWeekdayOfMonth,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  LocalTime,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const WV_PARTY_COMMITTEE = 'wv_party_committee';

/** The template keys of data/templates/wv/party.yaml. */
export const COUNTY_COMMITTEE_KEY = 'county-executive-committee-member';
export const STATE_COMMITTEE_KEY = 'state-executive-committee-member';
/**
 * The district executive committees of § 3-1-9(b): one man and one woman from each county of a
 * multi-county district. The party block holds two offices (08 section 5.2), so these keys wait in
 * the family record for a template shape; the rules already answer them.
 */
export const DISTRICT_COMMITTEE_KEYS = [
  'congressional-district-executive-committee-member',
  'senatorial-district-executive-committee-member',
  'delegate-district-executive-committee-member',
] as const;

/** The office type whose run plan the part answers. */
export const WV_PARTY_RUN_PLAN_OFFICE_TYPE = 'party-committee';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2014;
const LAST_SERVED_YEAR = 2100;
/** § 3-1-9(f): the committees elected at the 2010 primary; § 3-1-9(a): every fourth year. */
export const CYCLE_ANCHOR = 2010;
const CYCLE_YEARS = 4;

/** The two parties whose executive committees the Secretary of State lists (§ 3-1-9(g)). */
export const COMMITTEE_PARTIES = ['democratic', 'republican'] as const;

const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** The 2024 amendments to § 3-5-7 "are effective January 1, 2025" (§ 3-5-7(j)). */
const AMENDED_2025: IsoDate = '2025-01-01';
const BEFORE_2025: IsoDate = '2024-12-31';
/** 2016 SB 379, the last act to amend § 3-5-8: "Effective from passage - (March 4, 2016)". */
const FEES_FROM: IsoDate = '2016-03-04';
/** The first cycle the Secretary of State's guide states the § 3-5-11(b)(1) withdrawal rule for. */
const WITHDRAWAL_FROM: IsoDate = '2022-01-01';

const CODE = 'https://code.wvlegislature.gov';
const FILING_PERIOD_2014 =
  'https://www.sos.wv.gov/elections/2014Election/Pages/2014-Filing-Period.aspx';
const CALENDAR_2026 = 'https://sos.wv.gov/media/467/download?inline=';
const GUIDE_2026 = 'https://sos.wv.gov/media/468/download?inline=';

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

/** The primary: the second Tuesday in May of every even year (§ 3-5-1). */
const PRIMARY_DATE = cite(
  'W. Va. Code § 3-5-1',
  `${CODE}/3-5-1/`,
  'Primary elections shall be held at the voting place in each of the voting precincts in the state, for the purposes set forth in this article, on the second Tuesday in May 1986 and in each second year thereafter.',
);
const PETITION_IN_LIEU = cite(
  'W. Va. Code § 3-5-8a',
  `${CODE}/3-5-8a/`,
  'The number of required signatures shall be four qualified voters for each whole dollar of the filing fee: Provided, That the filing fee shall be waived, in whole and not in part.',
  FEES_FROM,
);

type FilingPeriod = {
  readonly window: Citation;
  readonly whereToFile: Citation;
  /** The last day's closing hour by filing officer. */
  readonly closesTime: (secretaryOfState: boolean) => Computed<LocalTime>;
};

const WINDOW_2014 = cite(
  'W. Va. Code § 3-5-7(c), before the 2024 amendments',
  FILING_PERIOD_2014,
  '(c) The certificate of announcement shall be filed with the proper officer not earlier than the second Monday in January next preceding the primary election day, and not later than the last Saturday in January next preceding the primary election day, and must be received before midnight, eastern standard time, of that day or, if mailed, shall be postmarked by the United States Postal Service before that hour.',
  SERVED_FROM,
  BEFORE_2025,
);
const WHERE_2014 = cite(
  'W. Va. Code § 3-5-7(b), before the 2024 amendments',
  FILING_PERIOD_2014,
  '(1) Candidates for the House of Delegates or the State Senate and any other office or political position to be filled by the voters of more than one county shall file a certificate of announcement with the Secretary of State. (2) Candidates for an office or political position to be filled by the voters of a single county or a subdivision of a county, except for candidates for the House of Delegates or State Senate, shall file a certificate of announcement with the clerk of the county commission.',
  SERVED_FROM,
  BEFORE_2025,
);
const WINDOW_2025 = cite(
  'W. Va. Code § 3-5-7(c)',
  `${CODE}/3-5-7/`,
  '(c) The certificate of announcement shall be filed with the proper officer not earlier than the second Monday in January before the primary election day and not later than the last Saturday in January before the primary election day and must be received before midnight, eastern standard time, of that day or, if mailed, shall be postmarked by the United States Postal Service before that hour.',
  AMENDED_2025,
);
const FINAL_DAY_HOURS_2025 = cite(
  'W. Va. Code § 3-5-7(c)',
  `${CODE}/3-5-7/`,
  'Provided, That on the final day of a political filing period, the office of the Secretary of State shall be open from 9:00 a.m. until 11:59 p.m. The offices of the county clerk in all counties of the state shall be open on that final day of a political filing period from 9:00 a.m. until 12:00 p.m.',
  AMENDED_2025,
);
const WHERE_2025 = cite(
  'W. Va. Code § 3-5-7(b)',
  `${CODE}/3-5-7/`,
  '(1) Candidates for the House of Delegates, the State Senate, circuit judge, family court judge, and any other office or political position to be filled by the voters of more than one county shall file a certificate of announcement with the Secretary of State. (2) Candidates for an office or political position to be filled by the voters of a single county or a subdivision of a county, except for candidates for the House of Delegates, State Senate, circuit judge or family court judge, shall file a certificate of announcement with the clerk the county commission.',
  AMENDED_2025,
);

const MIDNIGHT: LocalTime = '23:59';
const NOON: LocalTime = '12:00';

/** The certificate-of-announcement rules by the law in force on the contest. */
const FILING: readonly Versioned<FilingPeriod>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_2025,
    rule: {
      window: WINDOW_2014,
      whereToFile: WHERE_2014,
      // "must be received before midnight ... of that day", whichever officer takes it.
      closesTime: () => computed(MIDNIGHT, WINDOW_2014),
    },
  },
  {
    validFrom: AMENDED_2025,
    validTo: null,
    rule: {
      window: WINDOW_2025,
      whereToFile: WHERE_2025,
      closesTime: (secretaryOfState) =>
        computed(secretaryOfState ? MIDNIGHT : NOON, FINAL_DAY_HOURS_2025),
    },
  },
];

const FEES = cite(
  'W. Va. Code § 3-5-8(a)(6)',
  `${CODE}/3-5-8/`,
  '(6) Candidates for members of political executive committees and other political committees shall pay the following filing fees: (A) A candidate for member of a state executive committee of any political party shall pay a fee of $20; (B) A candidate for member of a county executive committee of any political party shall pay a fee of $10; and (C) A candidate for member of a congressional, senatorial or delegate district committee of any political party shall pay a fee of $5.',
  FEES_FROM,
);
const WITHDRAWAL = cite(
  'W. Va. Code § 3-5-11(b)(1)',
  `${CODE}/3-5-11/`,
  '(1) For primary or special primary elections or nonpartisan elections held in conjunction with a primary election: The notarized statement of withdrawal must be received by the same officer with whom the certificate of announcement was filed by the close of business of that officer not later than the third Tuesday following the close of the candidate filing period.',
  WITHDRAWAL_FROM,
);
/** From the third day after the Saturday close (a Tuesday), two more weeks: the third Tuesday. */
const WITHDRAWAL_DAYS = 17;

/** Write-in certificates for the committees, which the 2026 guide first lists. */
const WRITE_IN_FROM: IsoDate = AMENDED_2025;
const WRITE_IN_DAYS = 49;
const WRITE_IN_DEADLINE = cite(
  'W. Va. Code § 3-6-4a(c)(1)',
  `${CODE}/3-6-4a/`,
  '(1) Except as provided in subdivision (2) of this subsection, the certificate of announcement for any office shall be received no later than the close of business on the forty-ninth day before the election at which the office is to be filled;',
  WRITE_IN_FROM,
);
const WRITE_IN_NO_FEE = cite(
  'West Virginia Secretary of State, 2026 Running for Office Guide (W. Va. Code § 3-6-4a)',
  GUIDE_2026,
  'Write-in candidates are not required to pay a filing fee or collect signatures.',
  WRITE_IN_FROM,
);
const WRITE_IN_WHERE = cite(
  'W. Va. Code § 3-6-4a(b)',
  `${CODE}/3-6-4a/`,
  '(b) The certificate of announcement shall be filed with the filing officer for the political division of the office as prescribed in section seven, article five of this chapter.',
  WRITE_IN_FROM,
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`WV party: no rules for ${String(year)}`);
  }
}

/** A year whose primary elects the executive committees: 2010 and every fourth year after. */
export function isCommitteeYear(year: number): boolean {
  return year >= CYCLE_ANCHOR && (year - CYCLE_ANCHOR) % CYCLE_YEARS === 0;
}

/** The primary election day: the second Tuesday in May. */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 2);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== WV_PARTY_COMMITTEE) {
    throw new RangeError(`WV party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  if (!isCommitteeYear(year)) {
    return [];
  }
  const date = primaryDay(year);
  return COMMITTEE_PARTIES.map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DATE,
    // "the voters of each political party ... shall elect": the primary elects (D-329).
    electsOutright: true,
  }));
}

type Committee = {
  readonly feeCents: number;
  readonly secretaryOfState: boolean;
  readonly where: string;
};

/** The fee of § 3-5-8(a)(6) and the filing officer of § 3-5-7(b) for each committee. */
function committeeOf(templateKey: string): Committee {
  if (templateKey === STATE_COMMITTEE_KEY) {
    // A senatorial district spans counties, except the 17th, inside Kanawha County.
    return {
      feeCents: 2000,
      secretaryOfState: true,
      where:
        'the Secretary of State (in a senatorial district within one county, the clerk of the county commission)',
    };
  }
  if (templateKey === COUNTY_COMMITTEE_KEY) {
    return { feeCents: 1000, secretaryOfState: false, where: 'the clerk of the county commission' };
  }
  if ((DISTRICT_COMMITTEE_KEYS as readonly string[]).includes(templateKey)) {
    // Each county elects its own members of a district committee (§ 3-1-9(b)).
    return { feeCents: 500, secretaryOfState: false, where: 'the clerk of the county commission' };
  }
  throw new RangeError(`WV party: unknown template key ${templateKey}`);
}

function partyPrimaryTrack(committee: Committee, contest: ContestRef, year: number): TrackOut {
  const filing = selectVersion(FILING, contest.date);
  const closesOn = nthWeekdayOfMonth(year, 1, SATURDAY, -1);
  const fee: Computed<FeeRule> | null =
    contest.date >= FEES_FROM ? computed({ kind: 'fixed', cents: committee.feeCents }, FEES) : null;
  return {
    track: 'party_primary',
    opensOn: computed(nthWeekdayOfMonth(year, 1, MONDAY, 2), filing.window),
    closesOn: computed(closesOn, filing.window),
    closesTime: filing.closesTime(committee.secretaryOfState),
    petitionOpens: null,
    petitionDue: null,
    fee,
    signatures: computed({ kind: 'none' }, filing.window),
    alternatives:
      fee === null
        ? []
        : [
            {
              kind: 'petition_in_lieu_of_fee',
              signatures: computed<SignatureRule>(
                { kind: 'fixed', count: (committee.feeCents / 100) * 4 },
                PETITION_IN_LIEU,
              ),
            },
          ],
    whereToFile: computed(committee.where, filing.whereToFile),
    withdrawalDeadline:
      contest.date >= WITHDRAWAL_FROM
        ? computed(addDays(closesOn, WITHDRAWAL_DAYS), WITHDRAWAL)
        : null,
  };
}

function writeInTrack(committee: Committee, contest: ContestRef): TrackOut {
  const closesOn = addDays(contest.date, -WRITE_IN_DAYS);
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(closesOn, WRITE_IN_DEADLINE),
    // "the close of business": no hour.
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, WRITE_IN_NO_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN_NO_FEE),
    alternatives: [],
    whereToFile: computed(committee.where, WRITE_IN_WHERE),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== WV_PARTY_COMMITTEE) {
    throw new RangeError(`WV party: unknown track set ${office.trackSet}`);
  }
  if (contest.kind !== 'primary' || contest.party === null) {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  const committee = committeeOf(office.templateKey);
  const tracks = [partyPrimaryTrack(committee, contest, year)];
  if (contest.date >= WRITE_IN_FROM) {
    tracks.push(writeInTrack(committee, contest));
  }
  return tracks;
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELIGIBILITY_NOTE: Note = {
  quote:
    'All members of executive committees, selected for each political division as herein provided, shall reside within the county or district from which chosen.',
  sourceUrl: `${CODE}/3-1-9/`,
  ruleCitation: 'W. Va. Code § 3-1-9(f)',
};
const DECLARATION_NOTE: Note = {
  quote:
    '(a) Any person who is eligible and seeks to hold an office or political party position to be filled by election in any primary or general election held under the provisions of this chapter shall file a certificate of announcement declaring his or her candidacy for the nomination or election to the office.',
  sourceUrl: `${CODE}/3-5-7/`,
  ruleCitation: 'W. Va. Code § 3-5-7(a)',
};
const FILE_NOTE: Note = {
  quote:
    'Hours for in-person filing on the final day, January 31, 2026: • Secretary of State: 9:00 a.m. until 11:59 p.m. • County Clerk’s office: 9:00 a.m. until 12:00 p.m. Mailed Certificate of Announcement Deadline: Must be postmarked by the U.S. Postal Service before midnight E.S.T. on January 31, 2026.',
  sourceUrl: CALENDAR_2026,
  ruleCitation: 'W. Va. Code § 3-5-7(c)',
};
const TERM_NOTE: Note = {
  quote:
    'The term of office of all members of executive committees elected at the primary election in the year 2010 will begin on July 1, following the primary election and continue for four years thereafter, except as provided in subsection (g) of this section.',
  sourceUrl: `${CODE}/3-1-9/`,
  ruleCitation: 'W. Va. Code § 3-1-9(f)',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/**
 * The seven generic steps in the generic order, with their generic `when`, anchors and form kinds.
 * No petition is filed (signatures null hides `collect_signatures`); the certificate is notarized,
 * at a cost no source read states.
 */
export const WV_PARTY_RUN_PLAN: RunPlanTemplate = {
  state: 'WV',
  validFrom: AMENDED_2025,
  steps: [
    step('check_eligibility', 'always', null, [], ELIGIBILITY_NOTE),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], DECLARATION_NOTE),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], FILE_NOTE),
    step('confirm_on_ballot', 'always', null, [], TERM_NOTE),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const PLAN_TRACKS: readonly (TrackKind | null)[] = ['party_primary', 'write_in', null];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== WV_PARTY_RUN_PLAN_OFFICE_TYPE || on < WV_PARTY_RUN_PLAN.validFrom) {
    return null;
  }
  // The committees are chosen in each party's primary: no independent filer exists.
  return PLAN_TRACKS.includes(track) ? WV_PARTY_RUN_PLAN : null;
}

export const wvPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [WV_PARTY_COMMITTEE],
  trackSets: [WV_PARTY_COMMITTEE],
  runPlanOfficeTypes: [WV_PARTY_RUN_PLAN_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  // The canvass and certification sections fix no day a primary's results are certified (D-322).
  certificationDate: () => null,
  runPlan,
};
