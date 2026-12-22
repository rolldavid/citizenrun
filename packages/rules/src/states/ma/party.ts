// Massachusetts's party family part (D-318, D-950): the members of each political party's ward
// committees (in cities) and town committees (in towns), elected on the party's ballot at the
// presidential primaries every four years (M.G.L. c. 52, s. 2). A candidate's nomination paper is
// signed by at least five voters (c. 53, s. 70D), submitted to the local registrars for
// certification by 5 p.m. on the eleventh day before the final day for filing (c. 53, s. 46), and
// filed with the state secretary on or before the third Tuesday in November of the year before the
// primary (c. 53, s. 48). Neither the statute nor the Secretary's calendars give a first day to
// circulate or file, and no write-in declaration exists, so the one track is the party's.
import { TUESDAY, addDays, daysBefore, nthWeekdayOfMonth } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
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

/** The presidential primaries: the first Tuesday in March of every year presidential electors are chosen. */
export const MA_PARTY_PRESIDENTIAL_PRIMARY = 'ma_party_presidential_primary';
/** The ward and town committee nomination paper: certified by the local registrars, filed with the Secretary. */
export const MA_PARTY_WARD_TOWN_COMMITTEE = 'ma_party_ward_town_committee';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2016;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

const MARCH = 3;
const NOVEMBER = 11;
/** Days from the registrars' deadline to the final day for filing with the state secretary. */
const REGISTRARS_DAYS_BEFORE_FILING = 11;
const FIVE_PM = '17:00';
const SIGNATURES = 5;

const C52_S2 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter52/Section2';
const C53_S28 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter53/Section28';
const C53_S46 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter53/Section46';
const C53_S48 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter53/Section48';
const C53_S70D = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter53/Section70D';
const C55B_S5 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter55B/Section5';
const GUIDE_2026 =
  'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-2026.pdf';
// The Secretary of the Commonwealth's page for ward and town committee candidates of the 2024
// presidential primary (the owner's saved copy of its web.archive.org capture of 3 September 2024;
// D-987, D-990).
const HOW_TO_RUN_2024 =
  'https://www.sec.state.ma.us/divisions/elections/getting-on-the-ballot/how-to-run-ward.htm';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The presidential primary's date (c. 53, s. 28). */
export const PRESIDENTIAL_PRIMARY_DAY = cite(
  'M.G.L. c. 53, § 28',
  C53_S28,
  'Presidential primaries shall be held on the first Tuesday in March in any year in which presidential electors are to be elected.',
);
/** The ward and town committees are elected at the presidential primaries (D-329). */
export const ELECTED_AT_PRESIDENTIAL_PRIMARY = cite(
  'M.G.L. c. 52, § 2',
  C52_S2,
  'Each political party shall, in every ward and town, elect at the presidential primaries a ward or town committee from among the members of the party',
);
/** Who may be a candidate: the party's enrolled members. */
export const PARTY_ENROLLMENT = cite(
  'M.G.L. c. 52, § 2',
  C52_S2,
  'from among the members of the party who either have enrolled on or before the ninetieth day prior to the last day for filing nomination papers for such committees with the state secretary, or are newly registered voters in their city or town enrolled in that political party and have not been enrolled in another political party during the year preceding such last day for filing nomination papers.',
);
/** The final day for filing with the state secretary. */
export const FILING_DEADLINE = cite(
  'M.G.L. c. 53, § 48',
  C53_S48,
  'Nomination papers of candidates for election to state, ward and town committees at presidential primaries shall be filed with the state secretary on or before the third Tuesday in November of the year preceding said presidential primaries.',
);
/** The local registrars' certification deadline, eleven days before the final day for filing. */
export const REGISTRARS_DEADLINE = cite(
  'M.G.L. c. 53, § 46',
  C53_S46,
  "Nomination papers for candidates for state, ward, and town committees shall be submitted to said registrars on or before five o'clock post meridian on the eleventh day before the final day for filing with the state secretary and certification shall be completed no later than the fourth day before the final day for filing said papers with the state secretary.",
);
/** The hour of the Secretary's deadlines, as the Secretary's calendar states it. */
export const DEADLINE_HOUR = cite(
  'M.G.L. c. 53, § 48; Secretary of the Commonwealth, How to Run for Ward or Town Committee',
  HOW_TO_RUN_2024,
  'All deadlines are at 5 p.m., unless otherwise noted.',
);
/** The signatures a ward or town committee nomination paper needs. */
export const SIGNATURES_NEEDED = cite(
  'M.G.L. c. 53, § 70D',
  C53_S70D,
  'Nomination papers for candidates for state committees shall be signed by at least fifty voters, and nomination papers for candidates for ward and town committees shall be signed by at least five voters.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`MA party: no rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** A year in which presidential electors are chosen. */
function isPresidentialYear(year: number): boolean {
  return year % 4 === 0;
}

/** The presidential primary of `year`: the first Tuesday in March (c. 53, s. 28). */
export function presidentialPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, MARCH, TUESDAY, 1);
}

/** The final day to file with the state secretary: the third Tuesday in November before the primary. */
export function filingDeadline(primaryYear: number): IsoDate {
  return nthWeekdayOfMonth(primaryYear - 1, NOVEMBER, TUESDAY, 3);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== MA_PARTY_PRESIDENTIAL_PRIMARY) {
    throw new RangeError(`MA party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  if (!isPresidentialYear(year)) {
    return [];
  }
  // One contest; the pipeline gives it the party of the office's party jurisdiction. The
  // plurality of the party's primary vote elects the committee (D-329).
  return [
    {
      date: presidentialPrimary(year),
      kind: 'primary',
      party: null,
      dateCitation: PRESIDENTIAL_PRIMARY_DAY,
      electsOutright: true,
    },
  ];
}

const NO_FEE = cite(
  "The Secretary of the Commonwealth's 2026 guide",
  GUIDE_2026,
  'There are no filing fees to qualify for the ballot in Massachusetts.',
);
// M.G.L. c. 53, § 13 sets withdrawal within the objection window of c. 55B, § 5: seventy-two hours
// after 5 p.m. on the final day for filing nomination papers (always Friday, Nov 18 to 24).
const WITHDRAWAL = cite(
  'M.G.L. c. 55B, § 5',
  C55B_S5,
  "Objections to certificates of nomination and nomination papers for candidates at a presidential primary, state primary, or state election shall be filed with the state secretary within seventy-two hours succeeding five o'clock post meridian of the last day fixed for filing nomination papers.",
);

/** The nomination paper: certified by the registrars, then filed with the state secretary. */
function nominationTrack(primaryYear: number): TrackOut {
  // The final day is a Tuesday from 15 to 21 November and the registrars' day a Friday from 4 to
  // 10 November; no legal holiday falls on either, so neither date ever moves.
  const closes = filingDeadline(primaryYear);
  return {
    track: 'party_primary',
    opensOn: null,
    closesOn: computed(closes, FILING_DEADLINE),
    closesTime: computed(FIVE_PM, DEADLINE_HOUR),
    petitionOpens: null,
    petitionDue: computed(daysBefore(closes, REGISTRARS_DAYS_BEFORE_FILING), REGISTRARS_DEADLINE),
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed<SignatureRule>({ kind: 'fixed', count: SIGNATURES }, SIGNATURES_NEEDED),
    alternatives: [],
    whereToFile: computed('the Secretary of the Commonwealth, Elections Division', FILING_DEADLINE),
    withdrawalDeadline: computed(addDays(closes, 3), WITHDRAWAL),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== MA_PARTY_WARD_TOWN_COMMITTEE) {
    throw new RangeError(`MA party: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  assertServed(year);
  if (
    contest.kind !== 'primary' ||
    !isPresidentialYear(year) ||
    contest.date !== presidentialPrimary(year)
  ) {
    return [];
  }
  return [nominationTrack(year)];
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
 * The run plan of a ward or town committee candidate: the seven generic steps with their generic
 * `when`, anchors and form kinds. The signatures are due at the registrars first, so
 * `collect_signatures` keeps its `petition_due` anchor; no campaign-finance registration step is
 * written for a party office.
 */
const WARD_TOWN_COMMITTEE_PLAN: RunPlanTemplate = {
  state: 'MA',
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], PARTY_ENROLLMENT),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], REGISTRARS_DEADLINE),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], FILING_DEADLINE),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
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
  return WARD_TOWN_COMMITTEE_PLAN;
}

export const maPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [MA_PARTY_PRESIDENTIAL_PRIMARY],
  trackSets: [MA_PARTY_WARD_TOWN_COMMITTEE],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => {
    if (office.schedule !== MA_PARTY_PRESIDENTIAL_PRIMARY) {
      throw new RangeError(`MA party: unknown schedule ${office.schedule}`);
    }
    assertServed(yearOf(contest.date));
    // The ward and town committee results are declared by each city and town and not certified to
    // the state secretary; no section read fixes a day (D-322).
    return null;
  },
  runPlan,
};
