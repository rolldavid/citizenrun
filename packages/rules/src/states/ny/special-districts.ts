// New York's special districts (D-950). The district boards the fragment elects are the boards of
// fire commissioners and the fire district treasurers (Town Law §§ 174 to 176). The annual fire
// district election is held on the second Tuesday in December, except in the six Fire Island fire
// districts (the second Tuesday in July), the fire districts of the town of Salisbury, Herkimer
// county (the Tuesday next succeeding the first Monday in November) and the Belfast fire district
// (the first Tuesday in December), each its own schedule (Town Law § 175(1)). A candidate files
// their name with the fire district secretary at least twenty days before the election (Town Law
// § 176(7)); a period that ends on a Saturday, a Sunday or a public holiday extends to the next
// business day (General Construction Law § 25-a). The December rule has its own track set, whose
// day is always a Wednesday from November 18 to 24 and never moves; the three other days share
// one, whose day can fall on a holiday (Juneteenth, Veterans Day).
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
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
import { nyFireDistrictFilingRule } from './fire-district-rules.ts';

const STATE = 'NY';
const LAWS = 'https://legislation.nysenate.gov/pdf/laws/';

/** The annual election on the second Tuesday in December (Town Law § 175(1)). */
export const NY_DISTRICT_FIRE = 'ny_district_fire';
/** The six Fire Island fire districts, Suffolk county: the second Tuesday in July. */
export const NY_DISTRICT_FIRE_JULY = 'ny_district_fire_july';
/** The town of Salisbury, Herkimer county: the Tuesday next succeeding the first Monday in November. */
export const NY_DISTRICT_FIRE_NOVEMBER = 'ny_district_fire_november';
/** The Belfast fire district, Allegany county: the first Tuesday in December. */
export const NY_DISTRICT_FIRE_BELFAST = 'ny_district_fire_belfast';
/** The candidate filing of the fire districts that vote on another day than the December one. */
export const NY_DISTRICT_FIRE_OTHER_DAY = 'ny_district_fire_other_day';

/**
 * The earliest contest the fixtures reproduce under the cited text: the sections as read carry no
 * note of a later amendment, so their text applies from 1 January 2024, the year of the earliest
 * fixtured contest (D-330).
 */
const VALID_FROM: IsoDate = '2024-01-01';

function cite(section: string, citation: string, quote: string): Citation {
  return {
    citation,
    sourceUrl: `${LAWS}${section}/`,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const ELECTION_DAY = cite(
  'TWN175',
  'N.Y. Town Law § 175(1)',
  'An annual election shall be held in each fire district on the second Tuesday in December',
);
const JULY_DAY = cite(
  'TWN175',
  'N.Y. Town Law § 175(1)',
  'in the Ocean Bay Park fire district, the Lonelyville fire district, the Davis Park fire district, the Cherry Grove fire district, the Fair Harbor fire district and the Fire Island Pines fire district, Suffolk county, such annual election shall be held on the second Tuesday in July',
);
const NOVEMBER_DAY = cite(
  'TWN175',
  'N.Y. Town Law § 175(1)',
  'in the town of Salisbury, Herkimer county, such annual election shall be held on the Tuesday next succeeding the first Monday in November',
);
const BELFAST_DAY = cite(
  'TWN175',
  'N.Y. Town Law § 175(1)',
  'in the Belfast fire district, Allegany county, such annual election shall be held on the first Tuesday in December.',
);
const FILE_NAMES = cite(
  'TWN176',
  'N.Y. Town Law § 176(7)',
  'Shall require that candidates for district offices file their names with the secretary of the fire district at least twenty days prior to the date of such fire district elections',
);
const PETITION_RESOLUTION = cite(
  'TWN176',
  'N.Y. Town Law § 176(7)',
  'and in addition may provide by resolution that such nominations be submitted in petition form subscribed by twenty-five qualified voters of the district.',
);
const NOTICE_REQUIREMENTS = cite(
  'TWN176',
  'N.Y. Town Law § 176(7)',
  'If any such resolution shall be adopted, the requirements thereof shall be specified in the notice of each fire district election held thereafter.',
);
const EXTENSION = cite(
  'GCN25-A',
  'N.Y. General Construction Law § 25-a(1)',
  'When any period of time, computed from a certain day, within which or after which or before which an act is authorized or required to be done, ends on a Saturday, Sunday or a public holiday, such act may be done on the next succeeding business day',
);
const SECRETARY = 'the secretary of the fire district';

/** Days before the election by which a candidate files (Town Law § 176(7)). */
const FILING_DAYS = 20;

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function electionDay(schedule: string, year: number): { date: IsoDate; citation: Citation } {
  switch (schedule) {
    case NY_DISTRICT_FIRE:
      return { date: nthWeekdayOfMonth(year, 12, TUESDAY, 2), citation: ELECTION_DAY };
    case NY_DISTRICT_FIRE_JULY:
      return { date: nthWeekdayOfMonth(year, 7, TUESDAY, 2), citation: JULY_DAY };
    case NY_DISTRICT_FIRE_NOVEMBER:
      return {
        date: firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY),
        citation: NOVEMBER_DAY,
      };
    case NY_DISTRICT_FIRE_BELFAST:
      return { date: nthWeekdayOfMonth(year, 12, TUESDAY, 1), citation: BELFAST_DAY };
    default:
      throw new RangeError(`ny special districts: unknown schedule ${schedule}`);
  }
}

/** One annual election every year, on its schedule's day. */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  const { date, citation } = electionDay(office.schedule, year);
  return [{ date, kind: 'general', party: null, dateCitation: citation, electsOutright: false }];
}

/** Statutory petition size when a fire district board adopts a Town Law § 176(7) resolution. */
const PETITION_SIGNATURE_COUNT = 25;

/**
 * The candidate's filing with the district secretary: twenty days before, extended by § 25-a.
 * When a district's published annual election notice establishes its Town Law § 176(7) ballot-access
 * rule (25-voter petition resolution vs. written name filing) or closing hour, those verified
 * per-district requirements are surfaced dynamically for every election year.
 */
function fireTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  const unrolled = daysBefore(contestRef.date, FILING_DAYS);
  const closes = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  const closeCitation = closes === unrolled ? FILE_NAMES : EXTENSION;
  const districtRule = nyFireDistrictFilingRule(office.jurisdictionKey);
  const signatures: Computed<SignatureRule> | null =
    districtRule?.ballotAccess === 'petition_25'
      ? computed<SignatureRule>(
          { kind: 'fixed', count: PETITION_SIGNATURE_COUNT },
          PETITION_RESOLUTION,
        )
      : districtRule?.ballotAccess === 'written_name'
        ? computed<SignatureRule>({ kind: 'none' }, FILE_NAMES)
        : null;
  const petitionDue =
    districtRule?.ballotAccess === 'petition_25' ? computed(closes, closeCitation) : null;
  const closesTime =
    districtRule?.closesTime != null
      ? computed(districtRule.closesTime, NOTICE_REQUIREMENTS)
      : null;

  return [
    {
      track: 'nonpartisan',
      opensOn: openingNotSet(FILE_NAMES, '2026-12-24', [FILE_NAMES.citation]),
      // The day is § 176(7)'s; a day § 25-a moved cites § 25-a.
      closesOn: computed(closes, closeCitation),
      // The section states no hour; a district's verified annual election notice may (D-330).
      closesTime,
      petitionOpens: null,
      // A petition of twenty-five voters is the district's own choice by resolution (§ 176(7)).
      petitionDue,
      // New York Town Law § 176(7) requires only a written name filing with no statutory fee.
      fee: computed({ kind: 'none' }, FILE_NAMES),
      signatures,
      alternatives: [],
      whereToFile: computed(SECRETARY, FILE_NAMES),
      withdrawalDeadline: null,
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// anchors; the declaration step quotes § 176(7). No registration step: the campaign-finance
// sections were not read for this family, and the step is optional.
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

const STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: null },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'petition_due',
    formKinds: ['petition'],
    note: null,
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: {
      quote: FILE_NAMES.quote,
      sourceUrl: FILE_NAMES.sourceUrl,
      ruleCitation: FILE_NAMES.citation,
    },
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
];

const PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
  })),
  // No section read states a notarization cost, a required advertisement or childcare use.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** The fire district commissioners and the fire district treasurers. */
const RUN_PLAN_TYPES = ['fire-district-board', 'special-district-other'] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? PLAN : null;
}

export const nySpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [
    NY_DISTRICT_FIRE,
    NY_DISTRICT_FIRE_JULY,
    NY_DISTRICT_FIRE_NOVEMBER,
    NY_DISTRICT_FIRE_BELFAST,
  ],
  trackSets: [NY_DISTRICT_FIRE, NY_DISTRICT_FIRE_OTHER_DAY],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    switch (office.trackSet) {
      case NY_DISTRICT_FIRE:
      case NY_DISTRICT_FIRE_OTHER_DAY:
        return fireTracks(office, contestRef, holidays);
      default:
        throw new RangeError(`ny special districts: unknown track set ${office.trackSet}`);
    }
  },
  // The inspectors file a certificate of the canvass within seventy-two hours (Town Law § 175(5));
  // no section read gives a certification date (D-322).
  certificationDate: () => null,
  runPlan,
};

// ---------------------------------------------------------------------------------------------
// New York Town Law §§ 210–215: Special Improvement Districts (CR-65)
// Covers water, sewer, park, refuse, and public parking districts with separate elected boards
// of improvement district commissioners.

const TOWN_LAW_210 = cite(
  'TWN210',
  'N.Y. Town Law § 210',
  'The provisions of this article shall apply to any improvement district which shall have adopted a proposition therefor pursuant to section three hundred forty-one of this chapter, including water, sewer, park, refuse and garbage, and public parking districts.',
);
const TOWN_LAW_212 = cite(
  'TWN212',
  'N.Y. Town Law § 212',
  'The district commissioners of such improvement district shall publish at the expense of the district the notice of each election of improvement district officers held pursuant to this article on the second Tuesday in December.',
);
const TOWN_LAW_213 = cite(
  'TWN213',
  'N.Y. Town Law § 213',
  'Every elector of the town who shall be a registered voter of the town and who shall have resided in the district for the period of thirty days next preceding any election of district officers shall be qualified to vote for such officers.',
);
const TOWN_LAW_215_20 = cite(
  'TWN215',
  'N.Y. Town Law § 215(20)',
  'May provide by resolution that candidates for district offices shall file their names with the secretary of the board of commissioners at least twenty days prior to the date of such district elections, and in addition may provide by resolution that such nominations be submitted in petition form.',
);
const TOWN_LAW_215_21 = cite(
  'TWN215',
  'N.Y. Town Law § 215(21)',
  'Whenever a vacancy shall occur or exist in any elective district office, the town board of the town in which such district is located shall appoint a qualified person to fill the vacancy. If the appointment be made to fill a vacancy in an appointive office, the person so appointed shall hold office for the remainder of the unexpired term. If the appointment be made to fill a vacancy in an elective office, the person so appointed shall hold office until the thirty-first day of December next succeeding the first annual district election held at least sixty days after such vacancy shall occur.',
);

export type NyImprovementDistrictKind =
  'water' | 'sewer' | 'park' | 'refuse' | 'public_parking' | 'ferry' | 'other';

export type NyElectorateBasis = 'resident_registered_voters' | 'landowner_only' | 'unproved';

export type NyImprovementDistrictFilingCutoff = {
  /** Days prior to election day set by the district's § 215(20) resolution (typically 20). */
  readonly daysBefore: number;
  /** District-specific local closing hour in `America/New_York`; NEVER propagated across districts. */
  readonly closesTime: LocalTime | null;
  readonly timeZone: 'America/New_York';
  readonly petitionSignatures?: number | null;
  readonly citation?: Citation;
};

export type NyImprovementDistrictSpec = {
  readonly districtKey: string;
  readonly name: string;
  readonly kind: NyImprovementDistrictKind;
  readonly electorate: NyElectorateBasis;
  readonly boardSize: number;
  readonly localElectionDateOverride?: (year: number) => IsoDate;
  readonly localElectionCitation?: Citation;
  readonly filingCutoff?: NyImprovementDistrictFilingCutoff | null;
};

export type NyElectorateCheck =
  | { readonly eligible: true; readonly holdReason: null; readonly citation: Citation }
  | {
      readonly eligible: false;
      readonly holdReason: 'landowner_only_or_unproved_electorate';
      readonly citation: Citation;
    };

const RESIDENT_IMPROVEMENT_KINDS: ReadonlySet<NyImprovementDistrictKind> = new Set([
  'water',
  'sewer',
  'park',
  'refuse',
  'public_parking',
]);

/**
 * Verifies Town Law § 213 resident electorate eligibility. Holds landowner-only or unproved
 * bodies (such as unproved ferry districts) rather than treating them as general resident-voter
 * improvement districts.
 */
export function checkImprovementDistrictElectorate(
  spec: Pick<NyImprovementDistrictSpec, 'kind' | 'electorate'>,
): NyElectorateCheck {
  if (
    spec.electorate === 'resident_registered_voters' &&
    (RESIDENT_IMPROVEMENT_KINDS.has(spec.kind) || spec.kind === 'other')
  ) {
    return { eligible: true, holdReason: null, citation: TOWN_LAW_213 };
  }
  return {
    eligible: false,
    holdReason: 'landowner_only_or_unproved_electorate',
    citation: TOWN_LAW_213,
  };
}

/**
 * Annual election date for a Town Law §§ 210–215 improvement district: second Tuesday in December
 * (e.g. `2027-12-14`) unless a local act overrides it.
 */
export function improvementDistrictElectionDay(
  spec: Pick<NyImprovementDistrictSpec, 'localElectionDateOverride' | 'localElectionCitation'>,
  year: number,
): { readonly date: IsoDate; readonly citation: Citation } {
  if (spec.localElectionDateOverride !== undefined) {
    return {
      date: spec.localElectionDateOverride(year),
      citation: spec.localElectionCitation ?? TOWN_LAW_212,
    };
  }
  return {
    date: nthWeekdayOfMonth(year, 12, TUESDAY, 2),
    citation: TOWN_LAW_212,
  };
}

export type NyImprovementDistrictCutoffOut = {
  readonly districtKey: string;
  readonly closesOn: Computed<IsoDate>;
  readonly closesTime: Computed<LocalTime> | null;
  readonly timeZone: 'America/New_York';
  readonly signatures: Computed<SignatureRule> | null;
  readonly citation: Citation;
};

/**
 * Computes a single district's Town Law § 215(20) candidate filing cutoff in `America/New_York`.
 * Strictly isolated per district: a missing cutoff or closing hour on district B NEVER inherits
 * district A's cutoff time.
 */
export function improvementDistrictFilingCutoff(
  spec: Pick<NyImprovementDistrictSpec, 'districtKey' | 'filingCutoff'>,
  electionDate: IsoDate,
  holidays: StateHolidays,
): NyImprovementDistrictCutoffOut | null {
  const cutoff = spec.filingCutoff;
  if (cutoff === null || cutoff === undefined) return null;
  const unrolled = daysBefore(electionDate, cutoff.daysBefore);
  const closes = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  const closeCitation = closes === unrolled ? (cutoff.citation ?? TOWN_LAW_215_20) : EXTENSION;
  const closesTime =
    cutoff.closesTime !== null
      ? computed(cutoff.closesTime, cutoff.citation ?? TOWN_LAW_215_20)
      : null;
  const signatures: Computed<SignatureRule> | null =
    cutoff.petitionSignatures !== undefined && cutoff.petitionSignatures !== null
      ? cutoff.petitionSignatures > 0
        ? computed<SignatureRule>(
            { kind: 'fixed', count: cutoff.petitionSignatures },
            cutoff.citation ?? TOWN_LAW_215_20,
          )
        : computed<SignatureRule>({ kind: 'none' }, cutoff.citation ?? TOWN_LAW_215_20)
      : null;
  return {
    districtKey: spec.districtKey,
    closesOn: computed(closes, closeCitation),
    closesTime,
    timeZone: cutoff.timeZone,
    signatures,
    citation: TOWN_LAW_215_20,
  };
}

export type NyDistrictContestInput = {
  readonly role: string;
  readonly termStart: IsoDate;
  readonly durationYears: number;
  readonly seats: number;
  readonly isUnexpired: boolean;
};

export type NyDistrictContestEntry = NyDistrictContestInput & {
  readonly contestKey: string;
  readonly body: string;
  readonly date: IsoDate;
  readonly citation: Citation;
};

export type NyDistrictContestSlate = {
  readonly ok: boolean;
  readonly holdReason: null | 'landowner_only_or_unproved_electorate' | 'exceeds_board_size';
  readonly boardSize: number;
  readonly totalContestSeats: number;
  readonly contests: readonly NyDistrictContestEntry[];
};

/**
 * Models multiple contests on the same special-district election date keyed by
 * `(body, date, role, term_start, duration)` (e.g. a 2-year unexpired seat alongside a 3-year full
 * seat on the same December election day) without inflating the district's statutory board size.
 */
export function buildImprovementDistrictContests(
  spec: NyImprovementDistrictSpec,
  year: number,
  contestInputs: readonly NyDistrictContestInput[],
): NyDistrictContestSlate {
  const electorate = checkImprovementDistrictElectorate(spec);
  if (!electorate.eligible) {
    return {
      ok: false,
      holdReason: electorate.holdReason,
      boardSize: spec.boardSize,
      totalContestSeats: 0,
      contests: [],
    };
  }
  const { date, citation } = improvementDistrictElectionDay(spec, year);
  const byKey = new Map<string, NyDistrictContestEntry>();
  for (const item of contestInputs) {
    const contestKey = [
      spec.districtKey,
      date,
      item.role.trim().toLowerCase(),
      item.termStart,
      `${String(item.durationYears)}y`,
    ].join('|');
    if (byKey.has(contestKey)) continue;
    byKey.set(contestKey, {
      ...item,
      contestKey,
      body: spec.districtKey,
      date,
      citation: TOWN_LAW_210.citation ? citation : TOWN_LAW_212,
    });
  }
  const contests = [...byKey.values()];
  const totalContestSeats = contests.reduce((sum, c) => sum + c.seats, 0);
  if (totalContestSeats > spec.boardSize) {
    return {
      ok: false,
      holdReason: 'exceeds_board_size',
      boardSize: spec.boardSize,
      totalContestSeats,
      contests: [],
    };
  }
  return {
    ok: true,
    holdReason: null,
    boardSize: spec.boardSize,
    totalContestSeats,
    contests,
  };
}

function daysBetweenIso(from: IsoDate, to: IsoDate): number {
  const a = Date.UTC(
    Number(from.slice(0, 4)),
    Number(from.slice(5, 7)) - 1,
    Number(from.slice(8, 10)),
  );
  const b = Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)) - 1, Number(to.slice(8, 10)));
  return Math.round((b - a) / 86_400_000);
}

export type NyVacancyServiceResult = {
  readonly vacancyDate: IsoDate;
  readonly originalTermEnd: IsoDate;
  readonly nextQualifyingElectionDate: IsoDate;
  readonly daysUntilQualifyingElection: number;
  readonly appointeeServesThrough: IsoDate;
  readonly cappedByOriginalTermEnd: boolean;
  readonly unexpiredContestRequired: boolean;
  readonly unexpiredTermStart: IsoDate | null;
  readonly unexpiredTermEnd: IsoDate | null;
  readonly unexpiredDurationYears: number | null;
  readonly citation: Citation;
};

/**
 * Computes Town Law § 215(21) appointee service end and unexpired election trigger:
 * an appointee serves through December 31 following the first annual district election held at
 * least 60 calendar days after `vacancyDate`, capped by `originalTermEnd`.
 */
export function townLaw215_21VacancyServiceEnd(input: {
  readonly vacancyDate: IsoDate;
  readonly originalTermEnd: IsoDate;
  readonly electionDayForYear?: (year: number) => IsoDate;
}): NyVacancyServiceResult {
  const electionForYear =
    input.electionDayForYear ?? ((year: number) => nthWeekdayOfMonth(year, 12, TUESDAY, 2));
  let electionYear = yearOf(input.vacancyDate);
  let electionDate = electionForYear(electionYear);
  let gapDays = daysBetweenIso(input.vacancyDate, electionDate);
  while (gapDays < 60) {
    electionYear += 1;
    electionDate = electionForYear(electionYear);
    gapDays = daysBetweenIso(input.vacancyDate, electionDate);
  }
  const dec31OfElectionYear: IsoDate = `${String(electionYear)}-12-31`;
  const capped = input.originalTermEnd < dec31OfElectionYear;
  const appointeeServesThrough: IsoDate = capped ? input.originalTermEnd : dec31OfElectionYear;
  const unexpiredContestRequired = !capped && input.originalTermEnd > dec31OfElectionYear;
  const unexpiredTermStart: IsoDate | null = unexpiredContestRequired
    ? `${String(electionYear + 1)}-01-01`
    : null;
  const unexpiredTermEnd: IsoDate | null = unexpiredContestRequired ? input.originalTermEnd : null;
  const unexpiredDurationYears: number | null = unexpiredContestRequired
    ? yearOf(input.originalTermEnd) - electionYear
    : null;

  return {
    vacancyDate: input.vacancyDate,
    originalTermEnd: input.originalTermEnd,
    nextQualifyingElectionDate: electionDate,
    daysUntilQualifyingElection: gapDays,
    appointeeServesThrough,
    cappedByOriginalTermEnd: capped,
    unexpiredContestRequired,
    unexpiredTermStart,
    unexpiredTermEnd,
    unexpiredDurationYears,
    citation: TOWN_LAW_215_21,
  };
}
