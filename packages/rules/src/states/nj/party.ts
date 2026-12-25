// New Jersey's party offices (D-318, D-950). N.J.S.A. 19:5-3 elects the members of each party's
// county committee at the primary for the general election, at the intervals the county committee's
// bylaws provide, one male and one female member from each unit of representation; the highest vote
// elects (D-329). No section names the year, so the schedule gives an office its contests only from
// its result-derived cycle (D-330, D-923); with none, it gives none. Candidates file a primary
// petition with the municipal clerk (N.J.S.A. 19:23-6) before 4:00 p.m. of the 71st day before the
// primary (N.J.S.A. 19:23-14). P.L.2024, c.107 moved the 2025 primary to June 10 and kept the
// petition deadline on the original date of June 3, 2025. The members of the State committee are
// elected by the county committee members (N.J.S.A. 19:5-4b), so this part has no office for them.
import { MONDAY, addDays, daysBefore, nthWeekdayOfMonth, selectVersion } from '../../dates.ts';
import { openingNotSet } from '../../opening.ts';
import type { Versioned } from '../../dates.ts';
import { NJ_NO_FEE } from './statewide.ts';
import type { StateRulesPart } from '../../compose.ts';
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

/** Title 19, chapters 1 to 9, in the Division of Elections' compilation of the election statutes. */
export const STATUTES_1_9_URL = 'https://nj.gov/state/dos-statutes-elections-19-01-09.shtml';
/** Title 19, chapters 20 to 29, in the same compilation. */
export const STATUTES_20_29_URL = 'https://nj.gov/state/dos-statutes-elections-19-20-29.shtml';
/** P.L.2024, c.107, which moved the 2025 primary, on the Legislature's site. */
export const PL_2024_C107_URL = 'https://pub.njleg.gov/Bills/2024/PL24/107_.HTM';
/** P.L.2023, c.288, the signature counts in force from January 16, 2024, on the Legislature's site. */
export const PL_2023_C288_URL = 'https://pub.njleg.gov/Bills/2022/PL23/288_.HTM';

/** The schedule and track set of a county committee seat. */
export const NJ_PARTY_COUNTY_COMMITTEE = 'nj_party_county_committee';
/** The schedule of a county committee chair chosen at the county committee's organization meeting. */
export const NJ_PARTY_COUNTY_CHAIR = 'nj_party_county_chair';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const NJ_PARTY_NO_FILING = 'nj_party_no_filing';

/** The office type whose run plan the part answers. */
export const COUNTY_COMMITTEE_TYPE = 'party-precinct-committee';

/** The parties whose primaries elect these offices: the only ones that hold a primary. */
export const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The first year the part serves: the earliest published timeline its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2023;
const LAST_SERVED_YEAR = 2100;
const JUNE = 6;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

function statute(section: string, url: string, quote: string, from = SERVED_FROM): Citation {
  return { citation: `N.J.S.A. ${section}`, sourceUrl: url, quote, validFrom: from, validTo: null };
}

/** The primary: the Tuesday next after the first Monday in June. */
export const PRIMARY_DATE = statute(
  '19:23-40',
  STATUTES_20_29_URL,
  'The primary election for the general election shall be held for all political parties upon the Tuesday next after the first Monday in June between the hours of 6:00 A.M. and 8:00 P.M., Standard Time.',
);
/** County committees are elected at the primary, at the intervals each committee's bylaws provide. */
export const COUNTY_COMMITTEE_ELECTED = statute(
  '19:5-3',
  STATUTES_1_9_URL,
  'The members of the county committees of political parties shall be elected at the primary for the general election in the manner provided in this Title for the selection of party candidates to be voted for at the general election by voters of a municipality at such intervals as shall be provided in the bylaws of the county committee.',
);
/** The highest vote among each sex's candidates elects. */
export const HIGHEST_VOTE_ELECTS = statute(
  '19:5-3',
  STATUTES_1_9_URL,
  'The male receiving the highest number of votes among the male candidates and the female receiving the highest number of votes among the female candidates shall be declared elected.',
);
/** Only a member of the party named in the petition may be indorsed. */
export const PARTY_MEMBER = statute(
  '19:23-7',
  STATUTES_20_29_URL,
  'The petition shall further state the residence and post-office address of each person so indorsed, and shall certify that the person or persons so indorsed is or are legally qualified under the laws of this State to be nominated, and is or are a member or members of the political party named in the petition.',
);
/** A petition for an office within one municipality is addressed to its clerk. */
export const PLACE_OF_FILING = statute(
  '19:23-6',
  STATUTES_20_29_URL,
  'Petitions nominating candidates to be voted for by the voters of a political party throughout a county or any county election district or subdivision of a county comprising more than a single municipality, shall be addressed to the clerk of the county. All other petitions shall be addressed to the clerks of municipalities.',
);
/** The petition deadline: before 4:00 p.m. of the 71st day before the primary. */
export const FILING_DEADLINE = statute(
  '19:23-14',
  STATUTES_20_29_URL,
  'Petitions addressed to the Secretary of State, the county clerks, or the municipal clerks shall be filed with such officers, respectively, before 4:00 p.m. of the 71st day next preceding the day of the holding of the primary election for the general election.',
);
/** A candidate may decline in writing within three days after the last filing day. */
export const DECLINATION = statute(
  '19:23-13',
  STATUTES_20_29_URL,
  'or in writing filed within three days after the last day for filing such petition with the county clerk or municipal clerk with whom such petition had been filed, decline to stand as a candidate',
);
/** From February 3, 2025: at least 10 signers, or five per cent of the party's vote if fewer, and at least one. */
export const SIGNATURES = statute(
  '19:23-8(d), (e)',
  STATUTES_20_29_URL,
  "d. The petitions for candidates to be voted for by the voters of a political party within a single election district shall in the aggregate be signed by at least 10 of such voters or five percent in number of the total votes cast by the voters of that political party at the last preceding primary election held for the election of that party's candidates for the General Assembly, whichever is less. e. In no case shall there be fewer than one signer of any such petition.",
  '2025-02-03',
);
/** From January 16, 2024 to February 2, 2025: P.L.2023, c.288's text of section 19:23-8. */
export const SIGNATURES_2024: Citation = {
  citation: 'N.J.S.A. 19:23-8, as amended by P.L.2023, c.288',
  sourceUrl: PL_2023_C288_URL,
  quote:
    "in the case of a candidate to be voted for by the voters of a political party within a single election district by at least 10 of such voters. Notwithstanding the above provisions, in the case of petitions for candidates to be voted for by the voters of a political party throughout any municipality having a population that is less than 7,000 as ascertained by the last federal census, or any ward or election district of any municipality, the number of signers of any such petition may be fewer than the minimum number specified above, but shall be at least five percent in number of the total vote cast by the voters of that political party at the last preceding primary election held for the election of that party's candidates for the General Assembly. In no case, however, shall there be fewer than one signer of any such petition.",
  validFrom: '2024-01-16',
  validTo: '2025-02-02',
};
/** The county clerk certifies the county committee members elected within thirteen days. */
export const CERTIFICATION = statute(
  '19:23-54',
  STATUTES_20_29_URL,
  'The county clerk shall within thirteen days after the primary election certify to the county board two copies of the names and post-office addresses of the persons elected as members of the county committee of the several political parties, together with the ward, district or unit which they respectively represent.',
);
/** P.L.2024, c.107 moved the 2025 primary from June 3 to June 10. */
export const PRIMARY_2025: Citation = {
  citation: 'P.L.2024, c.107, s.1',
  sourceUrl: PL_2024_C107_URL,
  quote:
    'Notwithstanding the provisions of any law, rule, or regulation to the contrary, the primary election currently scheduled to take place on June 3, 2025 shall be rescheduled to take place on June 10, 2025.',
  validFrom: '2025-01-01',
  validTo: '2025-12-31',
};
/** It kept the petition deadlines on the original date. */
export const PETITIONS_2025: Citation = {
  citation: 'P.L.2024, c.107, s.1',
  sourceUrl: PL_2024_C107_URL,
  quote:
    'except that the deadlines related to nominating petitions and the drawing for ballot position pursuant to chapter 23 of Title 19 of the Revised Statutes, and the deadlines for mailing vote by mail ballots to voters pursuant to "The Vote By Mail Law," P.L.2009, c.79 (C.19:63-1 et seq.), shall correspond to the original primary election date of June 3, 2025.',
  validFrom: '2025-01-01',
  validTo: '2025-12-31',
};

/** Days back from the primary to the last filing day (section 19:23-14). */
const FILING_DAYS = 71;
/** Days from the last filing day to the last day to decline (section 19:23-13). */
const DECLINATION_DAYS = 3;
/** Days from the primary to the county clerk's certification of the members elected (section 19:23-54). */
const CERTIFICATION_DAYS = 13;
/** "before 4:00 p.m." (section 19:23-14). */
const FOUR_PM: LocalTime = '16:00';
const MAX_SIGNERS = 10;
const MIN_SIGNERS = 1;

/** A primary: its date, and the date its petition deadline counts back from. */
type Primary = {
  readonly date: IsoDate;
  readonly dateCitation: Citation;
  readonly deadlineAnchor: IsoDate;
  readonly deadlineCitation: Citation;
};

/** The Tuesday next after the first Monday in June of `year`. */
export function statutoryPrimary(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, JUNE, MONDAY, 1), 1);
}

/** The primary rule by year: the statute's, or a one-time act's. */
const PRIMARY_RULES: readonly Versioned<(year: number) => Primary>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: '2024-12-31',
    rule: (year) => regularPrimary(year),
  },
  {
    validFrom: '2025-01-01',
    validTo: '2025-12-31',
    rule: (year) => ({
      date: '2025-06-10',
      dateCitation: PRIMARY_2025,
      deadlineAnchor: statutoryPrimary(year),
      deadlineCitation: PETITIONS_2025,
    }),
  },
  { validFrom: '2026-01-01', validTo: null, rule: (year) => regularPrimary(year) },
];

function regularPrimary(year: number): Primary {
  const date = statutoryPrimary(year);
  return {
    date,
    dateCitation: PRIMARY_DATE,
    deadlineAnchor: date,
    deadlineCitation: FILING_DEADLINE,
  };
}

/** The signature rule by contest date; no text before P.L.2023, c.288 was read. */
const SIGNATURE_RULES: readonly Versioned<Citation | null>[] = [
  { validFrom: SERVED_FROM, validTo: '2024-01-15', rule: null },
  { validFrom: '2024-01-16', validTo: '2025-02-02', rule: SIGNATURES_2024 },
  { validFrom: '2025-02-03', validTo: null, rule: SIGNATURES },
];

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NJ party: no rules for ${String(year)}`);
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The primary of `year`. */
export function primaryOf(year: number): Primary {
  assertServed(year);
  return selectVersion(PRIMARY_RULES, `${String(year)}-01-01`)(year);
}

/** Whether the office's result-derived cycle (D-923) elects it in `year`; no cycle, no year. */
function electedIn(office: OfficeRef, year: number): boolean {
  const cycle = office.derivedCycle;
  if (cycle === null || !Number.isInteger(cycle.every) || cycle.every < 1) {
    return false;
  }
  return (year - cycle.first) % cycle.every === 0;
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== NJ_PARTY_COUNTY_COMMITTEE && office.schedule !== NJ_PARTY_COUNTY_CHAIR) {
    throw new RangeError(`NJ party: unknown schedule ${office.schedule}`);
  }
}

function assertTrackSet(office: OfficeRef): void {
  if (office.trackSet !== NJ_PARTY_COUNTY_COMMITTEE && office.trackSet !== NJ_PARTY_NO_FILING) {
    throw new RangeError(`NJ party: unknown track set ${office.trackSet}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  if (office.schedule === NJ_PARTY_COUNTY_CHAIR) {
    return [];
  }
  // Section 19:5-3 leaves the interval to each committee's bylaws: only a derived cycle gives a year.
  if (!electedIn(office, year)) {
    return [];
  }
  const { date, dateCitation } = primaryOf(year);
  // The highest vote among each sex's candidates elects (section 19:5-3; D-329).
  return PRIMARY_PARTIES.map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation,
    electsOutright: true,
  }));
}

/** The primary of the contest's year, when the contest is it. */
function primaryOfContest(contest: ContestRef): Primary | null {
  if (contest.kind !== 'primary') {
    return null;
  }
  const primary = primaryOf(yearOf(contest.date));
  return primary.date === contest.date ? primary : null;
}

/** The primary petition: filed with the municipal clerk before four o'clock of the 71st day. */
function petitionTrack(primary: Primary): TrackOut {
  const closes = daysBefore(primary.deadlineAnchor, FILING_DAYS);
  const signatures = selectVersion(SIGNATURE_RULES, primary.date);
  return {
    track: 'party_primary',
    opensOn: openingNotSet(primary.deadlineCitation, '2026-12-24', [
      primary.deadlineCitation.citation,
    ]),
    closesOn: computed(closes, primary.deadlineCitation),
    closesTime: computed(FOUR_PM, FILING_DEADLINE),
    petitionOpens: null,
    petitionDue: computed(closes, primary.deadlineCitation),
    fee: computed({ kind: 'none' }, NJ_NO_FEE),
    signatures:
      signatures === null
        ? null
        : computed<SignatureRule>(
            { kind: 'range', min: MIN_SIGNERS, max: MAX_SIGNERS },
            signatures,
          ),
    alternatives: [],
    whereToFile: computed('the municipal clerk', PLACE_OF_FILING),
    withdrawalDeadline: computed(addDays(closes, DECLINATION_DAYS), DECLINATION),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertTrackSet(office);
  assertServed(yearOf(contest.date));
  if (office.trackSet === NJ_PARTY_NO_FILING) {
    return [];
  }
  const primary = primaryOfContest(contest);
  // A write-in needs no filing (section 19:23-8(f) counts votes only), so there is no write-in track.
  return primary === null ? [] : [petitionTrack(primary)];
}

/** The county clerk's certification of the members elected, thirteen days after the primary. */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertSchedule(office);
  assertServed(yearOf(contest.date));
  if (office.schedule === NJ_PARTY_COUNTY_CHAIR) {
    return null;
  }
  const primary = primaryOfContest(contest);
  return primary === null
    ? null
    : computed(addDays(primary.date, CERTIFICATION_DAYS), CERTIFICATION);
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

/** The run plan of a county committee seat on the primary ballot. */
const COMMITTEE_PLAN: Versioned<RunPlanTemplate> = {
  validFrom: SERVED_FROM,
  validTo: null,
  rule: {
    state: 'NJ',
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], PARTY_MEMBER),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], FILING_DEADLINE),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], PLACE_OF_FILING),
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
  if (
    officeTypeId !== COUNTY_COMMITTEE_TYPE ||
    track !== 'party_primary' ||
    on < COMMITTEE_PLAN.validFrom
  ) {
    return null;
  }
  const plan = selectVersion([COMMITTEE_PLAN], on);
  const formula = selectVersion(SIGNATURE_RULES, on);
  if (!formula) return plan;
  return {
    ...plan,
    validFrom: formula.validFrom,
    steps: plan.steps.map((s) =>
      s.id === 'prepare_declaration'
        ? step('prepare_declaration', 'always', 'closes_on', ['declaration'], formula)
        : s,
    ),
  };
}

export const njPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [NJ_PARTY_COUNTY_COMMITTEE, NJ_PARTY_COUNTY_CHAIR],
  trackSets: [NJ_PARTY_COUNTY_COMMITTEE, NJ_PARTY_NO_FILING],
  runPlanOfficeTypes: [COUNTY_COMMITTEE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
