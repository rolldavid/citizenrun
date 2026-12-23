// West Virginia's special districts (D-950, D-951): the election dates and filing tracks of the two
// district boards the special-district fragment elects. Conservation district supervisors (19-21A-6)
// and the Greater Huntington Park and Recreation District's commissioners (1925 Acts ch. 26, § 2, as
// amended in 2022) are both elected at the nonpartisan election held with the primary on the second
// Tuesday in May of each even year (3-5-1), and that election decides the office: one `general`
// contest on the primary date. Candidates file a certificate of announcement from the second Monday
// to the last Saturday in January (3-5-7(c)), or a write-in candidate's certificate by the
// forty-ninth day before the election (3-6-4a(c)). The fragment's other kinds are appointed and name
// no schedule.
import { writeInRecipient } from './write-in.ts';
import { MONDAY, SATURDAY, TUESDAY, addDays, daysBefore, nthWeekdayOfMonth } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'WV';
const CODE = 'https://code.wvlegislature.gov/';
const GUIDE_2026 = 'https://sos.wv.gov/media/468/download?inline=';
const HB4301 =
  'https://www.wvlegislature.gov/Bill_Status/bills_text.cfm?billdoc=HB4301+ENR.htm&yr=2022&sesstype=RS&i=4301';

/** The nonpartisan election held on the primary date (3-5-1), at which both boards are elected. */
export const WV_DISTRICT_PRIMARY_DAY = 'wv_district_primary_day';
/** The certificate of announcement (3-5-7) and the write-in certificate (3-6-4a) of those boards. */
export const WV_DISTRICT_NONPARTISAN = 'wv_district_nonpartisan';

/**
 * The earliest contest the fixtures reproduce under the cited text: the sections' pages carry no
 * effective date for their current wording, so the rules apply from 1 January 2022 (D-330).
 */
const VALID_FROM: IsoDate = '2022-01-01';
/** The park district's act took effect from passage on 14 February 2022 (2022 Acts ch. 288). */
const PARK_ACT_FROM: IsoDate = '2022-02-14';
/** The template keys of the park district's commissioners start with this. */
const PARK_KEY_PREFIX = 'greater-huntington-park-commissioners-';

function cite(section: string, citation: string, quote: string, validFrom = VALID_FROM): Citation {
  return { citation, sourceUrl: `${CODE}${section}/`, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DATE = cite(
  '3-5-1',
  'W. Va. Code § 3-5-1',
  'Primary elections shall be held at the voting place in each of the voting precincts in the state, for the purposes set forth in this article, on the second Tuesday in May 1986 and in each second year thereafter.',
);
const PARK_ELECTED: Citation = {
  citation: '1925 W. Va. Acts ch. 26, § 2(b)(1), as amended by 2022 W. Va. Acts ch. 288',
  sourceUrl: HB4301,
  quote:
    'Commissioners of the Park District shall be elected in the nonpartisan primary election for state officers on the second Tuesday in May and in the manner prescribed by law for the nomination and election of nonpartisan district officers, except as provided in this section.',
  validFrom: PARK_ACT_FROM,
  validTo: null,
};
const FILING_PERIOD = cite(
  '3-5-7',
  'W. Va. Code § 3-5-7(c)',
  'The certificate of announcement shall be filed with the proper officer not earlier than the second Monday in January before the primary election day and not later than the last Saturday in January before the primary election day and must be received before midnight, eastern standard time, of that day or, if mailed, shall be postmarked by the United States Postal Service before that hour.',
);
const COUNTY_CLERK = cite(
  '3-5-7',
  'W. Va. Code § 3-5-7(b)(2)',
  'Candidates for an office or political position to be filled by the voters of a single county or a subdivision of a county, except for candidates for the House of Delegates, State Senate, circuit judge or family court judge, shall file a certificate of announcement with the clerk the county commission.',
);
const TEN_DOLLARS = cite(
  '3-5-8',
  'W. Va. Code § 3-5-8(a)(4)',
  'A candidate for county board of education shall pay a fee of $25. A candidate for any other county office shall pay a fee of $10;',
);
const WRITE_IN_DUE = cite(
  '3-6-4a',
  'W. Va. Code § 3-6-4a(c)(1)',
  'Except as provided in subdivision (2) of this subsection, the certificate of announcement for any office shall be received no later than the close of business on the forty-ninth day before the election at which the office is to be filled;',
);
const PETITION_IN_LIEU = cite(
  '3-5-8a',
  'W. Va. Code § 3-5-8a',
  'The number of required signatures shall be four qualified voters for each whole dollar of the filing fee: Provided, That the filing fee shall be waived, in whole and not in part.',
);
const PRIMARY_WITHDRAWAL = cite(
  '3-5-11',
  'W. Va. Code § 3-5-11(b)(1)',
  'For primary or special primary elections or nonpartisan elections held in conjunction with a primary election: The notarized statement of withdrawal must be received by the same officer with whom the certificate of announcement was filed by the close of business of that officer not later than the third Tuesday following the close of the candidate filing period.',
);
const WRITE_IN_NO_FEE: Citation = {
  citation: 'W. Va. Code § 3-6-4a',
  sourceUrl: GUIDE_2026,
  quote: 'Write-in candidates are not required to pay a filing fee or collect signatures.',
  validFrom: VALID_FROM,
  validTo: null,
};

function isPark(office: OfficeRef): boolean {
  return office.templateKey.startsWith(PARK_KEY_PREFIX);
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The second Tuesday in May of `year` (3-5-1). */
function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 2);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case WV_DISTRICT_PRIMARY_DAY: {
      const park = isPark(office);
      const date = primaryDay(year);
      if (year % 2 !== 0 || date < (park ? PARK_ACT_FROM : VALID_FROM)) {
        return [];
      }
      return [
        {
          date,
          kind: 'general',
          party: null,
          dateCitation: park ? PARK_ELECTED : PRIMARY_DATE,
          electsOutright: false,
        },
      ];
    }
    default:
      throw new RangeError(`wv special districts: unknown schedule ${office.schedule}`);
  }
}

/** 3-5-7(c): from the second Monday to the last Saturday in January before the primary. */
function nonpartisanTrack(office: OfficeRef, year: number): TrackOut {
  const closesOn = nthWeekdayOfMonth(year, 1, SATURDAY, -1);
  return {
    track: 'nonpartisan',
    opensOn: computed(nthWeekdayOfMonth(year, 1, MONDAY, 2), FILING_PERIOD),
    closesOn: computed(closesOn, FILING_PERIOD),
    // Two hours apply on the last day (the clerk's office closes at noon; a mailed certificate may
    // be postmarked until midnight), so no one closing hour is given.
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed<FeeRule>({ kind: 'fixed', cents: 1000 }, TEN_DOLLARS),
    signatures: computed<SignatureRule>({ kind: 'none' }, FILING_PERIOD),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed<SignatureRule>({ kind: 'fixed', count: 40 }, PETITION_IN_LIEU),
      },
    ],
    // A supervisor is elected by the voters of one county (19-21A-6(a)); the park district's
    // voters live in two counties, and no section read names its filing officer.
    whereToFile: isPark(office)
      ? null
      : computed('the clerk of the county commission', COUNTY_CLERK),
    // Third Tuesday after the last Saturday in January (§ 3-5-11(b)(1)): Saturday + 3 + 14 days.
    withdrawalDeadline: computed(addDays(closesOn, 17), PRIMARY_WITHDRAWAL),
  };
}

/** 3-6-4a(c)(1): the write-in certificate by the close of business on the 49th day before. */
function writeInTrack(office: OfficeRef, contestDate: IsoDate): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(daysBefore(contestDate, 49), WRITE_IN_DUE),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed<FeeRule>({ kind: 'none' }, WRITE_IN_NO_FEE),
    signatures: computed<SignatureRule>({ kind: 'none' }, WRITE_IN_NO_FEE),
    alternatives: [],
    // § 19-21A-6(a) has voters in each county elect its own supervisors.
    // The park district has a separate act and mixed county representation.
    whereToFile:
      office.officeTypeId === 'soil-water-conservation-board' && !isPark(office)
        ? writeInRecipient(contestDate, 'the clerk of the county commission', COUNTY_CLERK)
        : null,
    withdrawalDeadline: null,
  };
}

function nonpartisanTracks(office: OfficeRef, contestRef: ContestRef): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  const year = yearOf(contestRef.date);
  if (contestRef.date !== primaryDay(year)) {
    return [];
  }
  return [nonpartisanTrack(office, year), writeInTrack(office, contestRef.date)];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, each with its generic
// anchor, and the words of 3-5-7 and 3-6-4a where a step needs them. No registration step: the
// campaign-finance article was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, ruleCitation: string, quote: string): Note {
  return { quote, sourceUrl: `${CODE}${section}/`, ruleCitation };
}

const LANDOWNER = note(
  '19-21A-7',
  'W. Va. Code § 19-21A-7(a)',
  'The supervisors shall be persons who are by training and experience qualified to perform the specialized skilled services which are required of them in the performance of their duties under this section and shall be legal residents and landowners in the district.',
);
const SWORN_CERTIFICATE = note(
  '3-5-7',
  'W. Va. Code § 3-5-7(d)',
  'The certificate of announcement shall be on a form prescribed by the Secretary of State on which the candidate shall make a sworn statement before a notary public or other officer authorized to administer oaths',
);
const WRITE_IN_CERTIFICATE = note(
  '3-6-4a',
  'W. Va. Code § 3-6-4a',
  "Any eligible person who seeks to be elected by write-in votes to an office, except delegate to national convention, which is to be filled in a primary, general or special election held under the provisions of this chapter, shall file a write-in candidate's certificate of announcement as provided in this section.",
);

type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

/** 03b's generic steps in their order, each with its generic `when`, anchor and form kinds. */
function steps(eligibility: Note | null, declaration: Note): readonly Generic[] {
  return [
    { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: eligibility },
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

function plan(generic: readonly Generic[]): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: generic.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      offsetDays: 0,
      ruleCitation: null,
    })),
    // 3-5-7(d): the certificate is sworn before a notary; no section read states a cost.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SUPERVISOR_PLAN = plan(steps(LANDOWNER, SWORN_CERTIFICATE));
const SUPERVISOR_WRITE_IN_PLAN = plan(steps(LANDOWNER, WRITE_IN_CERTIFICATE));
const PARK_PLAN = plan(steps(null, SWORN_CERTIFICATE));
const PARK_WRITE_IN_PLAN = plan(steps(null, WRITE_IN_CERTIFICATE));

const RUN_PLAN_TYPES = ['soil-water-conservation-board', 'special-district-other'] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM) {
    return null;
  }
  const supervisor = officeTypeId === 'soil-water-conservation-board';
  if (!supervisor && officeTypeId !== 'special-district-other') {
    return null;
  }
  if (track === null || track === 'nonpartisan') {
    return supervisor ? SUPERVISOR_PLAN : PARK_PLAN;
  }
  if (track === 'write_in') {
    return supervisor ? SUPERVISOR_WRITE_IN_PLAN : PARK_WRITE_IN_PLAN;
  }
  return null;
}

export const wvSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [WV_DISTRICT_PRIMARY_DAY],
  trackSets: [WV_DISTRICT_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }) => {
    switch (office.trackSet) {
      case WV_DISTRICT_NONPARTISAN:
        return nonpartisanTracks(office, contestRef);
      default:
        throw new RangeError(`wv special districts: unknown track set ${office.trackSet}`);
    }
  },
  // The canvass sections were not read for this family: no date is computed (D-322).
  certificationDate: () => null,
  runPlan,
};
