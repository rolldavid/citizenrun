// Connecticut's party family part (D-318, D-950): the members of each party's town committee,
// elected at the town committee primary on the first Tuesday in March of the even years (Conn. Gen.
// Stat. § 9-425). The party's caucus endorses its candidates (§ 9-390(c)); any other enrolled member
// files a primary petition with the registrars by four o'clock on the thirty-fourth day before the
// primary (§§ 9-405(a)(1), 9-406), and the primary is held only when the opponents number at least a
// quarter of the seats (§§ 9-411, 9-417). The endorsement is no filing track, so the primary
// petition is the one party_primary track and the run plan's collect_signatures step quotes
// § 9-390(c) (08 PIPE-rules-api; 03b section 4.14). A primary ballot has no write-in space (§ 9-377)
// and only enrolled members file, so no other track exists.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { TUESDAY, daysBefore, nthWeekdayOfMonth, roll } from '../../dates.ts';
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

const STATE = 'CT';

/** The town committee primary: the first Tuesday in March of every even year. */
export const CT_PARTY_TOWN_COMMITTEE = 'ct_party_town_committee';
/** The town committee primary petition: filed with the registrars of voters. */
export const CT_PARTY_TOWN_COMMITTEE_TRACKS = 'ct_party_town_committee';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

const MARCH = 3;
/** Days from the primary back to the last day to file a primary petition (§ 9-405(a)(1)). */
const PETITION_DAYS_BEFORE_PRIMARY = 34;
const FOUR_PM = '16:00';
const SIGNATURE_PERCENT = 5;

const CHAPTER_153 = 'https://www.cga.ct.gov/current/pub/chap_153.htm';
const CHAPTER_155 = 'https://www.cga.ct.gov/current/pub/chap_155.htm';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The day of the town committee primary (§ 9-425). */
export const PRIMARY_DAY = cite(
  'Conn. Gen. Stat. § 9-425',
  CHAPTER_153,
  'The day for holding a primary for the election of town committee members shall be the first Tuesday in March in even-numbered years.',
);
/** The plurality at the primary elects the members (D-329). */
export const ELECTED_BY_PLURALITY = cite(
  'Conn. Gen. Stat. § 9-444',
  CHAPTER_153,
  'In the case of a primary for members of a town committee, such moderator shall declare elected the persons having the greatest number of votes for such positions up to the number to be chosen for such positions.',
);
/** The last day and hour to file a primary petition with the registrar. */
export const PETITION_DAY = cite(
  'Conn. Gen. Stat. § 9-405(a)(1)',
  CHAPTER_153,
  "Candidacies of persons other than party-endorsed candidates for nomination by a political party to a municipal office to be voted upon at a municipal election, or for election as town committee members shall be filed with the registrar, as provided in section 9-406, not later than four o'clock p.m. on the thirty-fourth day preceding the day of the primary of such party for the nomination of candidates for such office or for the election of town committee members.",
);
/** The signatures a primary petition needs: five per cent of the party's enrolled members. */
export const PETITION_SIGNATURES = cite(
  'Conn. Gen. Stat. § 9-406',
  CHAPTER_153,
  'a petition signed by (1) at least five per cent of the electors whose names appear upon the last-completed enrollment list of such party in such municipality or in such political subdivision, senatorial district or assembly district, or (2) such lesser number of such electors as such party by its rules prescribes',
);
/** Only the party's enrolled members may file (the party-member limit of P7 item 3). */
export const PARTY_ENROLLMENT = cite(
  'Conn. Gen. Stat. § 9-406',
  CHAPTER_153,
  'A candidacy for nomination by a political party to a municipal office or a candidacy for election as a member of a town committee may be filed by or on behalf of any person whose name appears upon the last-completed enrollment list of such party within the senatorial district within which a person is to be nominated in the case of the municipal office of state senator, or the assembly district within which a person is to be nominated in the case of the municipal office of state representative, or the municipality or political subdivision within which a person is to be nominated in the case of a town committee member or for any other municipal office.',
);
/** § 9-390(c): the caucus endorsement, beside the primary petition. */
export const CAUCUS_ENDORSEMENT = cite(
  'Conn. Gen. Stat. § 9-390(c)',
  CHAPTER_153,
  'Except as provided in subsection (g) of this section, party-endorsed candidates of any party in any municipality for town committee members shall be selected, in accordance with the rules of such party, by the method prescribed in subdivision (1) of subsection (a) of this section.',
);
/** § 9-604(a): a town committee candidate forms a candidate committee. */
export const CANDIDATE_COMMITTEE = cite(
  'Conn. Gen. Stat. § 9-604(a)',
  CHAPTER_155,
  "Each candidate for a particular public office or the position of town committee member shall form a single candidate committee for which he shall designate a treasurer and a depository institution situated in this state as the depository for the committee's funds and shall file a committee statement containing such designations, not later than ten days after becoming a candidate",
);

const REGISTRARS = 'The registrars of voters of the town';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE} party: no rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The town committee primary of an even `year`: the first Tuesday in March (§ 9-425). */
export function townCommitteePrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, MARCH, TUESDAY, 1);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== CT_PARTY_TOWN_COMMITTEE) {
    throw new RangeError(`${STATE} party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  // One contest; the pipeline gives it the party of the office's party jurisdiction. It is held
  // only on a valid petition (§ 9-417); the plurality elects (§ 9-444, D-329).
  return [
    {
      date: townCommitteePrimary(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: true,
    },
  ];
}

/** The primary petition of a candidate the caucus did not endorse (§§ 9-405, 9-406). */
function primaryPetition(primary: IsoDate, holidays: StateHolidays): TrackOut {
  // The thirty-fourth day before a primary on 1 to 7 March is a Wednesday from 26 January to 2
  // February; § 9-2 moves it off a Saturday, Sunday or holiday, which never falls there.
  const due = daysBefore(primary, PETITION_DAYS_BEFORE_PRIMARY);
  const closes = computed(roll(due, 'next_business_day', holidays(yearOf(due))), PETITION_DAY);
  return {
    track: 'party_primary',
    // The forms are available from the day after the caucus endorses, a day the party chooses
    // within the week § 9-391(a) gives (§ 9-409(a)): no fixed first day.
    opensOn: null,
    closesOn: closes,
    closesTime: computed(FOUR_PM, PETITION_DAY),
    petitionOpens: null,
    petitionDue: closes,
    // Petition-only filing; no fee is charged for a town committee candidacy.
    fee: computed({ kind: 'none' }, PETITION_DAY),
    signatures: computed(
      { kind: 'percent_of_registered', percent: SIGNATURE_PERCENT },
      PETITION_SIGNATURES,
    ),
    alternatives: [],
    whereToFile: computed(REGISTRARS, PETITION_DAY),
    // No section read sets a last day for a petitioning candidate to withdraw.
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== CT_PARTY_TOWN_COMMITTEE_TRACKS) {
    throw new RangeError(`${STATE} party: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  assertServed(year);
  if (contest.kind !== 'primary' || year % 2 !== 0 || contest.date !== townCommitteePrimary(year)) {
    return [];
  }
  return [primaryPetition(contest.date, holidays)];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  citation: Citation | null = null,
): RunPlanTemplateStep {
  return {
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: citation === null ? null : note(citation),
  };
}

/**
 * The run plan of a town committee candidate who petitions: the seven generic steps with their
 * generic `when`, anchors and form kinds, the caucus endorsement quoted on collect_signatures, and
 * the candidate committee of § 9-604(a) after the declaration.
 */
const TOWN_COMMITTEE_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], CAUCUS_ENDORSEMENT),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // Section 9-604 counts ten days from becoming a candidate, a day no calendar fixes: no anchor.
    step('register_committee', 'always', null, ['finance_registration'], CANDIDATE_COMMITTEE),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARTY_OFFICE_TYPE || track !== 'party_primary' || on < SERVED_FROM) {
    return null;
  }
  return TOWN_COMMITTEE_PLAN;
}

export const ctPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [CT_PARTY_TOWN_COMMITTEE],
  trackSets: [CT_PARTY_TOWN_COMMITTEE_TRACKS],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => {
    if (office.schedule !== CT_PARTY_TOWN_COMMITTEE) {
      throw new RangeError(`${STATE} party: unknown schedule ${office.schedule}`);
    }
    assertServed(yearOf(contest.date));
    // The head moderator returns the votes to the Secretary within forty-eight hours (§ 9-440); no
    // section read certifies the town committee result on a day it fixes (D-322).
    return null;
  },
  runPlan,
};
