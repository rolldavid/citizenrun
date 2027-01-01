// Hawaii's counties family part (D-950): the nonpartisan county contests held with the state's
// primary and general elections, the nomination-paper track every county candidate files, and the
// run plan of that filer. One schedule per county carries what its charter says the primary does:
// in the County of Hawaii and the City and County of Honolulu a majority at the primary elects
// (D-329); in Maui and Kauai the primary only narrows the field. Which even years an office is elected in follows from its template's
// stagger group (PIPE-expand step 8). No write-in track: Hawaii counts no write-in vote.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { hiCertificationDate } from './statewide.ts';
import {
  SATURDAY,
  TUESDAY,
  addDays,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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

/** The County of Hawaii: a majority at the first special election elects. */
export const HI_COUNTY_HAWAII = 'hi_county_hawaii';
/** The County of Maui: the first special election narrows a field of three or more to two. */
export const HI_COUNTY_MAUI = 'hi_county_maui';
/** The County of Kauai: the primary narrows the field; a sole candidate is elected there. */
export const HI_COUNTY_KAUAI = 'hi_county_kauai';
/**
 * The City and County of Honolulu's prosecuting attorney, the one office of this family on the
 * municipal family's government type: a majority at the first special election elects.
 */
export const HI_COUNTY_HONOLULU = 'hi_county_honolulu';
/** The nomination paper every county candidate files with the county clerk. */
export const HI_COUNTY_NONPARTISAN = 'hi_county_nonpartisan';

const STATE = 'HI';
const HRS = 'https://data.capitol.hawaii.gov/hrscurrent/Vol01_Ch0001-0042F/';
const HRS_2021 = 'https://data.capitol.hawaii.gov/hrsarchive/hrs2021/Vol01_Ch0001-0042F/';
const CONSTITUTION = 'https://lrb.hawaii.gov/constitution/';
const MANUAL_2026 = 'https://elections.hawaii.gov/wp-content/uploads/2026-Candidates-Manual.pdf';
const HONOLULU_CHARTER =
  'https://www.honolulu.gov/cor/wp-content/uploads/sites/17/2025/09/Charter-FINAL-9-11-25.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

/** L 2021, c 14, § 9(2): HRS § 12-2.5's March text is repealed and reenacted on 9 November 2022. */
const MARCH_TEXT_TO: IsoDate = '2022-11-08';
const FEBRUARY_TEXT_FROM: IsoDate = '2022-11-09';

/** HRS § 12-6 as amended by L 2025, c 194 takes effect on 1 January 2028. */
const ACT_194_FROM: IsoDate = '2028-01-01';
const BEFORE_ACT_194: IsoDate = '2027-12-31';

function hrs(
  chapter: string,
  file: string,
  section: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
  base = HRS,
): Citation {
  return {
    citation: `HRS § ${section}`,
    sourceUrl: `${base}HRS${chapter}/HRS_${chapter}-${file}.htm`,
    quote,
    validFrom,
    validTo,
  };
}

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days: HRS § 12-2 and the Constitution, art. II, § 8.
const PRIMARY_DAY = hrs(
  '0012',
  '0002',
  '12-2',
  'The primary shall be held on the second Saturday of August in every even numbered year.',
);
const GENERAL_DAY = cite(
  'Haw. Const. art. II, § 8',
  CONSTITUTION,
  'General elections shall be held on the first Tuesday after the first Monday in November in all even-numbered years.',
);

/**
 * The County of Hawaii's charter host refused every request, so its majority rule is cited to the
 * Office of Elections' manual, which names the charter section (D-331); the 2022 and 2024 manuals
 * print the same text.
 */
const HAWAII_MAJORITY = cite(
  "Office of Elections, Candidate's Manual, 2026 Elections (Hawaii County Charter art. XIII, § 13-27)",
  MANUAL_2026,
  'A candidate who receives a majority of the votes cast, excluding blank and overvotes, or is unopposed for a seat at the Primary Election, is deemed elected and the contest will not appear on the General Election ballot.',
);
const HONOLULU_MAJORITY = cite(
  'Revised Charter of the City and County of Honolulu § 13-116(2)(c)',
  HONOLULU_CHARTER,
  'If any candidate receives a majority of votes cast in the first special election for that office, that candidate shall be deemed elected.',
);
/**
 * Each county's schedule, to the charter text that makes its primary elect a majority winner, or
 * null where the primary only narrows the field: Maui County Charter §§ 3-2(2) to (4) and 7-2(2)
 * to (4) (a field of three or more is cut to two; two or fewer go to the general), and Kauai
 * County Charter § 1.03(B) and (C) (the leading candidates go on to the general).
 */
const ELECTS_AT_PRIMARY: ReadonlyMap<string, Citation | null> = new Map([
  [HI_COUNTY_HAWAII, HAWAII_MAJORITY],
  [HI_COUNTY_MAUI, null],
  [HI_COUNTY_KAUAI, null],
  [HI_COUNTY_HONOLULU, HONOLULU_MAJORITY],
]);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`hi counties: no rules for ${String(year)}`);
  }
}

/** The second Saturday of August (HRS § 12-2). */
export function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, SATURDAY, 2);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  const elects = ELECTS_AT_PRIMARY.get(office.schedule);
  if (elects === undefined) {
    return [];
  }
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: primaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: elects ?? PRIMARY_DAY,
      electsOutright: elects !== null,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

type OpeningRule = {
  /** The month whose first working day the nomination papers are made available from. */
  readonly month: 2 | 3;
  readonly citation: Citation;
};

// HRS § 12-2.5: the first working day of March for the 2022 elections (L 2021, c 14, § 4), and of
// February from its reenactment on 9 November 2022.
const OPENING: readonly Versioned<OpeningRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: MARCH_TEXT_TO,
    rule: {
      month: 3,
      citation: hrs(
        '0012',
        '0002_0005',
        '12-2.5 (as amended by L 2021, c 14, § 4)',
        'Nomination papers shall be made available from the first working day of March in every even-numbered year',
        SERVED_FROM,
        MARCH_TEXT_TO,
        HRS_2021,
      ),
    },
  },
  {
    validFrom: FEBRUARY_TEXT_FROM,
    validTo: null,
    rule: {
      month: 2,
      citation: hrs(
        '0012',
        '0002_0005',
        '12-2.5',
        'Nomination papers shall be made available from the first working day of February in every even-numbered year',
        FEBRUARY_TEXT_FROM,
      ),
    },
  },
];

type FilingRule = {
  readonly deadline: Citation;
  readonly whereToFile: Citation;
  readonly mayorFee: Citation;
  readonly otherFee: Citation;
};

// HRS § 12-6: 4:30 p.m. on the first Tuesday in June, with the county clerk; the fee of subsection
// (c). L 2025, c 194 rewrites subsection (a) from 1 January 2028 and keeps the day, hour and fees.
const FILING: readonly Versioned<FilingRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_ACT_194,
    rule: {
      deadline: hrs(
        '0012',
        '0006',
        '12-6(a)',
        'For members of Congress, state offices, county offices, and the board of trustees for the office of Hawaiian affairs, nomination papers shall be filed with the chief election officer, or clerk in case of county offices, not later than 4:30 p.m. on the first Tuesday in June.',
        SERVED_FROM,
        BEFORE_ACT_194,
      ),
      whereToFile: hrs(
        '0012',
        '0006',
        '12-6(a)',
        'nomination papers shall be filed with the chief election officer, or clerk in case of county offices',
        SERVED_FROM,
        BEFORE_ACT_194,
      ),
      mayorFee: hrs(
        '0012',
        '0006',
        '12-6(c)(3)',
        '(3) For mayor--$500; and',
        SERVED_FROM,
        BEFORE_ACT_194,
      ),
      otherFee: hrs(
        '0012',
        '0006',
        '12-6(c)(4)',
        '(4) For all other offices--$250.',
        SERVED_FROM,
        BEFORE_ACT_194,
      ),
    },
  },
  {
    validFrom: ACT_194_FROM,
    validTo: null,
    rule: {
      deadline: hrs(
        '0012',
        '0006',
        '12-6(a) (as amended by L 2025, c 194)',
        'For members of Congress, state offices, county offices, and the board of trustees for the office of Hawaiian affairs, nomination papers shall be filed with the chief election officer, or clerk in case of county offices, no later than 4:30 p.m. on the first Tuesday in June',
        ACT_194_FROM,
      ),
      whereToFile: hrs(
        '0012',
        '0006',
        '12-6(a) (as amended by L 2025, c 194)',
        'nomination papers shall be filed with the chief election officer, or clerk in case of county offices, no later than 4:30 p.m. on the first Tuesday in June',
        ACT_194_FROM,
      ),
      mayorFee: hrs(
        '0012',
        '0006',
        '12-6(c)(3) (as amended by L 2025, c 194)',
        '(3) For mayor--$500; and',
        ACT_194_FROM,
      ),
      otherFee: hrs(
        '0012',
        '0006',
        '12-6(c)(4) (as amended by L 2025, c 194)',
        '(4) For all other offices--$250.',
        ACT_194_FROM,
      ),
    },
  },
];

const INDIGENT_PETITION = hrs(
  '0012',
  '0006',
  '12-6(f)',
  'The chief election officer or clerk shall waive the filing fee in the case of a person who declares, by affidavit, that the person is indigent and who has filed a petition signed by currently registered voters who constitute at least one-half of one per cent of the total voters registered at the last preceding general election in the respective district or districts which correspond to the specific office for which the indigent person is a candidate.',
);
const SIGNERS = hrs(
  '0012',
  '0005',
  '12-5(b)',
  'Nomination papers for candidates for either branch of the legislature and for county office shall be signed by not less than fifteen registered voters of the district or county or subdivision thereof for which the person nominated is a candidate.',
);
const WITHDRAWAL = hrs(
  '0011',
  '0117',
  '11-117(a)',
  'Any candidate may withdraw in writing not later than 4:30 p.m. on the day immediately following the close of filing for any reason',
);

const FOUR_THIRTY_PM = '16:30';
const MAYOR_CENTS = 50_000;
const OTHER_CENTS = 25_000;

/** The office type whose fee is the mayor's (HRS § 12-6(c)(3)). */
const MAYOR_TYPE = 'county-executive';

/** The first Tuesday in June (HRS § 12-6(a)). */
export function filingDeadline(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 1);
}

function nonpartisanTrack(
  office: OfficeRef,
  year: number,
  contestDate: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const opening = selectVersion(OPENING, contestDate);
  const filing = selectVersion(FILING, contestDate);
  const firstOfMonth = `${String(year)}-${String(opening.month).padStart(2, '0')}-01`;
  const deadline = filingDeadline(year);
  const mayor = office.officeTypeId === MAYOR_TYPE;
  return {
    track: 'nonpartisan',
    opensOn: computed(roll(firstOfMonth, 'next_business_day', holidays(year)), opening.citation),
    closesOn: computed(deadline, filing.deadline),
    closesTime: computed(FOUR_THIRTY_PM, filing.deadline),
    // The signatures are on the nomination paper itself, filed by the deadline.
    petitionOpens: null,
    petitionDue: null,
    fee: computed(
      { kind: 'fixed', cents: mayor ? MAYOR_CENTS : OTHER_CENTS } as const,
      mayor ? filing.mayorFee : filing.otherFee,
    ),
    signatures: computed({ kind: 'fixed', count: 15 } as const, SIGNERS),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed(
          { kind: 'percent_of_registered', percent: 0.5 } as const,
          INDIGENT_PETITION,
        ),
      },
    ],
    whereToFile: computed('the county clerk', filing.whereToFile),
    withdrawalDeadline: computed(addDays(deadline, 1), WITHDRAWAL),
  };
}

/** Candidates file once, for the primary; the general has no filing of its own. */
function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== HI_COUNTY_NONPARTISAN || contest.kind !== 'primary') {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  return [nonpartisanTrack(office, year, contest.date, holidays)];
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when` and form kinds;
// the signatures are collected on the nomination paper filed by the deadline (HRS § 12-6(a)), so
// collect_signatures is anchored on closes_on with that note.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const COMMITTEE = hrs(
  '0011',
  '0321',
  '11-321(d)',
  'The organizational report for a candidate committee shall be filed within ten days of the earlier of:',
);
const NONPARTISAN_CONTESTS = cite(
  "Office of Elections, Candidate's Manual, 2026 Elections: Become a Candidate",
  MANUAL_2026,
  'The Office of Hawaiian Affairs and County offices are nonpartisan special contests. All candidates for these contests run as nonpartisan candidates.',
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

/** The run plans apply from the first day of the earliest cycle the fixtures reproduce. */
const RUN_PLAN_VALID_FROM: IsoDate = SERVED_FROM;

function nonpartisanRunPlan(on: IsoDate): RunPlanTemplate {
  const filing = selectVersion(FILING, on);
  return {
    state: STATE,
    validFrom: on < ACT_194_FROM ? RUN_PLAN_VALID_FROM : ACT_194_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], noteOf(NONPARTISAN_CONTESTS)),
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], noteOf(filing.deadline)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(SIGNERS)),
      step('register_committee', 'always', null, ['finance_registration'], noteOf(COMMITTEE)),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], noteOf(filing.deadline)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const HI_COUNTY_RUN_PLAN_TYPES = [
  'county-executive',
  'county-commission',
  'district-attorney',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer !== 'nonpartisan' ||
    !(HI_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return nonpartisanRunPlan(on);
}

export const hiCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [HI_COUNTY_HAWAII, HI_COUNTY_MAUI, HI_COUNTY_KAUAI, HI_COUNTY_HONOLULU],
  trackSets: [HI_COUNTY_NONPARTISAN],
  runPlanOfficeTypes: HI_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // HRS § 11-155 certifies results after the contest window closes; return verified official
  // certification dates where published and null otherwise.
  certificationDate: ({ contest }) => hiCertificationDate(contest),
  runPlan,
};
