// Oregon's special districts (D-950). The districts of ORS 255.012 elect their boards at the regular
// district election on the third Tuesday in May of odd-numbered years (255.335); a candidate files a
// declaration with a $10 fee, or a nominating petition, with the elections officer from the 40th day
// before the deadline to the 61st day before the election (255.235(2)(a)), and an elected incumbent
// seeking the same office files seven days before that deadline (260.034). People's utility
// district directors are elected at the general election of even years (261.410, 261.420); chapter
// 261 sets no filing deadline this part could read, so their track set gives no track. The
// deadlines fall on a Thursday that no holiday of ORS 187.010 or of the federal list reaches, so none
// is rolled.
import { TUESDAY, daysBefore, nthWeekdayOfMonth, novemberElectionDay } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import { orLocalCertification } from '../statutory-certification.ts';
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

const STATE = 'OR';

/** The regular district election: the third Tuesday in May of odd-numbered years (ORS 255.335). */
export const OR_DISTRICT_MAY_ODD = 'or_district_may_odd';
/** The general election of even-numbered years (people's utility districts, ORS 261.410; soil and water conservation districts, ORS 568.520). */
export const OR_DISTRICT_GENERAL_EVEN = 'or_district_general_even';
/** The declaration or nominating petition of ORS 255.235, with the incumbent deadline of 260.034. */
export const OR_DISTRICT_NONPARTISAN = 'or_district_nonpartisan';
/** People's utility district directors: no filing deadline read (ORS 261.410), so no track. */
export const OR_DISTRICT_PUD = 'or_district_pud';
/** Soil and water conservation district directors: nominating petitions are filed with the Oregon Department of Agriculture by a department-set deadline (ORS 568.520(2)), not with the county clerk under ORS 255.235. */
export const OR_DISTRICT_SWCD = 'or_district_swcd';

/** The first year this part models: every published calendar from 2022 on gives the cited text's dates. */
const VALID_FROM: IsoDate = '2022-01-01';
/**
 * ORS 260.034 (2024 c.9 §17b): the Secretary of State's calendars apply the incumbent deadline from
 * the elections of 2026; the 2025 calendar has none.
 */
const INCUMBENT_FROM: IsoDate = '2026-01-01';
/** ORS 255.235(2)(a): the deadline is the 61st day before a regular district election. */
const CLOSES_DAYS_BEFORE = 61;
/** ORS 255.235(2): filing opens on the 40th day before the deadline. */
const OPENS_DAYS_BEFORE_CLOSE = 40;
/** ORS 260.034: an incumbent files at least seven days before the deadline for others. */
const INCUMBENT_DAYS_EARLIER = 7;
/** ORS 255.235(1)(b): the filing fee for a declaration of candidacy, in cents. */
const FEE_CENTS = 1000;

function ors(chapter: number): string {
  return `https://www.oregonlegislature.gov/bills_laws/ors/ors${String(chapter)}.html`;
}

function cite(
  chapter: number,
  citation: string,
  quote: string,
  validFrom: IsoDate = VALID_FROM,
): Citation {
  return { citation, sourceUrl: ors(chapter), quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const MAY_DATE = cite(
  255,
  'ORS 255.335(1)',
  'The election shall be held in each such district in each odd-numbered year on the third Tuesday in May.',
);
const GENERAL_DATE = cite(
  254,
  'ORS 254.056(1)',
  '(1) The general election shall be held on the first Tuesday after the first Monday in November of each even-numbered year.',
);
const SWCD_ELECTION_DATE = cite(
  568,
  'ORS 568.520(1)',
  '(1) A regular election shall be held in each soil and water conservation district on the first Tuesday following the first Monday of November in each even-numbered year for the purpose of electing directors to succeed the directors whose terms expire the following January.',
);
const BY_FIVE = cite(
  246,
  'ORS 246.021(1)',
  'an election document and an accompanying payment of fees required to be filed with the Secretary of State, county clerk or other filing officer must be delivered to and actually received at the office of the designated officer not later than 5 p.m. of the day the document or fee is due or, if the day due is a Saturday, Sunday or holiday, on the next business day.',
);
const WINDOW = cite(
  255,
  'ORS 255.235(2)(a)',
  '(2) A petition for nomination or a declaration of candidacy shall be filed with the elections officer not sooner than the 40th day before the deadline specified in paragraph (a) or (b) of this subsection and: (a) Not later than the 61st day before the date of the district election if the election is a regular district election or the first election at which members of the district board are elected.',
);
const INCUMBENT = cite(
  260,
  'ORS 260.034',
  'Notwithstanding any other provision of law, an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
  INCUMBENT_FROM,
);
const FEE = cite(
  255,
  'ORS 255.235(1)(b)',
  '(b) A declaration of candidacy accompanied by a filing fee of $10.',
);
const WHERE = cite(
  255,
  'ORS 255.005(5)(a)',
  '(a) County clerk of the county in which the administrative office of the district is located regarding a measure, or a candidate for an office, to be voted on in a district located in more than one county.',
);
const WITHDRAWAL = cite(
  255,
  'ORS 255.235(7)',
  '(7) A nominee for election to the district board may withdraw the nomination not later than 5 p.m. of the last day specified for filing a petition or declaration under this section by filing with the elections officer a written withdrawal of candidacy.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The third Tuesday in May (ORS 255.335(1)). */
function mayElectionDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

function general(date: IsoDate, dateCitation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation, electsOutright: false };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  const odd = year % 2 === 1;
  switch (office.schedule) {
    case OR_DISTRICT_MAY_ODD:
      return odd ? [general(mayElectionDay(year), MAY_DATE)] : [];
    case OR_DISTRICT_GENERAL_EVEN:
      return odd
        ? []
        : [
            general(
              novemberElectionDay(year),
              office.officeTypeId === 'soil-water-conservation-board'
                ? SWCD_ELECTION_DATE
                : GENERAL_DATE,
            ),
          ];
    default:
      throw new RangeError(`or special districts: unknown schedule ${office.schedule}`);
  }
}

/** ORS 255.235 and 260.034 on a regular district election; none on any other contest. */
function nonpartisanTracks(contestRef: ContestRef): readonly TrackOut[] {
  const election = contestRef.date;
  const year = yearOf(election);
  if (
    contestRef.kind !== 'general' ||
    election < VALID_FROM ||
    year % 2 === 0 ||
    election !== mayElectionDay(year)
  ) {
    return [];
  }
  const closes = daysBefore(election, CLOSES_DAYS_BEFORE);
  const opens = computed(daysBefore(closes, OPENS_DAYS_BEFORE_CLOSE), WINDOW);
  const closesOut = computed(closes, WINDOW);
  const base = {
    opensOn: opens,
    closesTime: computed('17:00', BY_FIVE),
    petitionOpens: null,
    fee: computed({ kind: 'fixed', cents: FEE_CENTS } as const, FEE),
    signatures: computed({ kind: 'none' } as const, FEE),
    alternatives: [],
    whereToFile: computed(
      'the county clerk of the county in which the administrative office of the district is located',
      WHERE,
    ),
    withdrawalDeadline: computed(closes, WITHDRAWAL),
  };
  const tracks: TrackOut[] = [
    { track: 'nonpartisan', closesOn: closesOut, petitionDue: closesOut, ...base },
  ];
  if (election >= INCUMBENT_FROM) {
    const incumbentCloses = computed(daysBefore(closes, INCUMBENT_DAYS_EARLIER), INCUMBENT);
    tracks.push({
      track: 'incumbent',
      closesOn: incumbentCloses,
      petitionDue: incumbentCloses,
      ...base,
    });
  }
  return tracks;
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// anchors; the declaration step quotes the deadline of the track. No registration step: the
// campaign-finance chapter was read only for 260.034, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

function steps(rule: Citation): readonly Generic[] {
  const declaration: Note = {
    quote: rule.quote,
    sourceUrl: rule.sourceUrl,
    ruleCitation: rule.citation,
  };
  return [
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
      note: declaration,
    },
    { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
    { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: null },
    { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
  ];
}

function plan(validFrom: IsoDate, rule: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps(rule).map((step) => ({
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
}

const RUN_PLAN_TYPES = [
  'fire-district-board',
  'water-district-board',
  'hospital-district-board',
  'transit-board',
  'special-district-other',
] as const;

const PLAN = plan(VALID_FROM, WINDOW);
const INCUMBENT_PLAN = plan(INCUMBENT_FROM, INCUMBENT);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  if (track === 'incumbent') {
    return on < INCUMBENT_FROM ? null : INCUMBENT_PLAN;
  }
  return track === null || track === 'nonpartisan' ? PLAN : null;
}

export const orSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [OR_DISTRICT_MAY_ODD, OR_DISTRICT_GENERAL_EVEN],
  trackSets: [OR_DISTRICT_NONPARTISAN, OR_DISTRICT_PUD, OR_DISTRICT_SWCD],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }) => {
    switch (office.trackSet) {
      case OR_DISTRICT_NONPARTISAN:
        return nonpartisanTracks(contestRef);
      case OR_DISTRICT_PUD:
        // ORS 261.410 leaves the nominating petitions to the district and names no deadline.
        return [];
      case OR_DISTRICT_SWCD:
        // ORS 568.520(2): nominating petitions are filed with the State Department of Agriculture
        // no later than a date set by the department, not under ORS 255.235 with the county clerk.
        return [];
      default:
        throw new RangeError(`or special districts: unknown track set ${office.trackSet}`);
    }
  },
  certificationDate: ({ contest }, holidays) => orLocalCertification(contest, holidays),
  runPlan,
};
