// Hawaii's statewide family part (D-950, D-951): the August primary and the November general of
// the Governor, the Lieutenant Governor, both chambers and the federal offices, with the Senate's
// rotation after reapportionment (PIPE-template-schema); the nonpartisan special contests of
// the Office of Hawaiian Affairs trustees, whose primary elects a majority winner (D-329); the
// Employees' Retirement System's member trustees, whose elections the board holds; the nomination
// paper of a party candidate, of a nonpartisan candidate for a partisan office and of a trustee;
// and the run plans of the family's office types. The Hawaii Revised Statutes could not be read on
// the Legislature's host, so the election sections are cited to the Office of Elections'
// publications that state the dates and name the sections.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'HI';

/** The August primary (one contest per qualified party) and the November general of even years. */
export const HI_PRIMARY_GENERAL = 'hi_primary_general';
/** The Senate: the primary and general of the years its district's group is elected. */
export const HI_SENATE = 'hi_senate';
/** The Office of Hawaiian Affairs trustees' nonpartisan special contests. */
export const HI_OHA = 'hi_oha';
/** The Employees' Retirement System's member trustees: the board holds the elections. */
export const HI_PENSION_BOARD = 'hi_pension_board';

/** A party candidate's nomination paper (primary) and a nonpartisan candidate's (general). */
export const HI_PARTISAN = 'hi_partisan';
/** A trustee's nomination paper for the nonpartisan special contest. */
export const HI_NONPARTISAN = 'hi_nonpartisan';
/** No paper is filed with the Office of Elections. */
export const HI_PENSION_BOARD_TRACKS = 'hi_pension_board';

/** The office types whose run plan this part answers. */
export const HI_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'state-senate',
  'state-house',
];

const CONSTITUTION = 'https://lrb.hawaii.gov/constitution/';
const HRS = 'https://www.capitol.hawaii.gov/hrscurrent/Vol01_Ch0001-0042F';
const ACT_14_2021 = 'https://www.capitol.hawaii.gov/sessions/session2021/bills/SB1350_CD1_.htm';
const UPLOADS = 'https://elections.hawaii.gov/wp-content/uploads';
const CALENDAR_2022 = `${UPLOADS}/FS100BO011-Election-Calendar-2022.pdf`;
const MANUAL_2022 = `${UPLOADS}/Candidates-Manual.pdf`;
const MANUAL_2024 = `${UPLOADS}/2024-Candidates-Manual.pdf`;
const MANUAL_2026 = `${UPLOADS}/2026-Candidates-Manual.pdf`;

/** The part serves the elections from the 2022 reapportionment on. */
const SERVED_FROM: IsoDate = '2022-01-01';
const ACT_14_LAST_DAY: IsoDate = '2023-06-30';
const REENACTED_FROM: IsoDate = '2023-07-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

/** The primary: the Office of Elections' 2022 calendar names the section that sets its day. */
const PRIMARY_DAY = cite('HRS § 12-2', CALENDAR_2022, 'PRIMARY ELECTION (HRS §12-2)');
const GENERAL_DAY = cite(
  'Haw. Const. art. II, § 8',
  CONSTITUTION,
  'General elections shall be held on the first Tuesday after the first Monday in November in all even-numbered years.',
);
const SENATE_TERMS = cite(
  'Haw. Const. art. IV, §§ 7, 8',
  CONSTITUTION,
  'The reapportionment commission shall, as part of the reapportionment plan, assign two-year terms for twelve senate seats for the election immediately following the adoption of the reapportionment plan. The remaining seats shall be assigned four-year terms.',
);
/** The filing deadline: the 2022 calendar names the section that sets it. */
const NOMINATION_DUE = cite(
  'HRS § 12-6',
  CALENDAR_2022,
  'Last day to file nomination papers with the Office of Elections or County Elections Division (HRS §12-6)',
);
const WHERE_TO_FILE = cite(
  'HRS § 12-6',
  MANUAL_2026,
  'The Office of Elections will accept nomination papers for all federal and state elective offices, including the Office of Hawaiian Affairs (OHA).',
);

// HRS § 12-2.5: first working day of March in 2022 (Act 14, SLH 2021), February thereafter.
type OpeningRule = { readonly month: number; readonly citation: Citation };
const OPENING: readonly Versioned<OpeningRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: ACT_14_LAST_DAY,
    rule: {
      month: 3,
      citation: cite(
        'HRS § 12-2.5, as amended by Act 14, SLH 2021 (S.B. 1350, C.D. 1, section 4)',
        ACT_14_2021,
        'Nomination papers shall be made available from the first working day of [February] March in every even-numbered year',
        SERVED_FROM,
        ACT_14_LAST_DAY,
      ),
    },
  },
  {
    validFrom: REENACTED_FROM,
    validTo: null,
    rule: {
      month: 2,
      citation: cite(
        'HRS § 12-2.5',
        `${HRS}/HRS0012/HRS_0012-0002_0005.htm`,
        'Nomination papers shall be made available from the first working day of February in every even-numbered year',
        REENACTED_FROM,
      ),
    },
  },
];

const HRS_12_6 = `${HRS}/HRS0012/HRS_0012-0006.htm`;
const HRS_12_5 = `${HRS}/HRS0012/HRS_0012-0005.htm`;
const FEE_CONGRESS = cite(
  'HRS § 12-6(c)(1)',
  HRS_12_6,
  'For United States senators and United States representatives--$75;',
);
const FEE_GOVERNOR_LG = cite(
  'HRS § 12-6(c)(2)',
  HRS_12_6,
  'For governor and lieutenant governor--$750;',
);
const FEE_OTHER = cite('HRS § 12-6(c)(4)', HRS_12_6, 'For all other offices--$250.');
const INDIGENT_PETITION = cite(
  'HRS § 12-6(f)',
  HRS_12_6,
  'The chief election officer or clerk shall waive the filing fee in the case of a person who declares, by affidavit, that the person is indigent and who has filed a petition signed by currently registered voters who constitute at least one-half of one per cent of the total voters registered at the last preceding general election in the respective district or districts which correspond to the specific office for which the indigent person is a candidate.',
);
const SIGNERS_CONGRESS_EXECUTIVE = cite(
  'HRS § 12-5(a)',
  HRS_12_5,
  'Nomination papers for candidates for members of Congress, governor, and lieutenant governor shall be signed by not less than twenty-five registered voters of the State or of the Congressional district from which the candidates are running in the case of candidates for the United States House of Representatives.',
);
const SIGNERS_LEGISLATURE = cite(
  'HRS § 12-5(b)',
  HRS_12_5,
  'Nomination papers for candidates for either branch of the legislature and for county office shall be signed by not less than fifteen registered voters of the district or county or subdivision thereof for which the person nominated is a candidate.',
);
const SIGNERS_OHA = cite(
  'HRS § 12-5(c)',
  HRS_12_5,
  'Nomination papers for candidates for members of the board of trustees of the office of Hawaiian affairs shall be signed by not less than twenty-five persons registered to vote.',
);
const WITHDRAWAL = cite(
  'HRS § 11-117(a)',
  `${HRS}/HRS0011/HRS_0011-0117.htm`,
  'Any candidate may withdraw in writing not later than 4:30 p.m. on the day immediately following the close of filing for any reason',
);

/** The deadline's hour, from the manual of each cycle (LR-2: only where the text states it). */
const NOMINATION_HOUR: readonly Versioned<Citation>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: '2023-12-31',
    rule: {
      ...cite(
        'HRS § 12-6',
        MANUAL_2022,
        'Completed nomination papers must be filed by June 7, 2022, 4:30 PM, in order to become a candidate and appear on the ballot.',
      ),
      validTo: '2023-12-31',
    },
  },
  {
    validFrom: '2024-01-01',
    validTo: '2025-12-31',
    rule: {
      ...cite(
        'HRS § 12-6',
        MANUAL_2024,
        'Completed nomination papers must be filed by June 4, 2024, 4:30 PM, in order to become a candidate and appear on the ballot.',
        '2024-01-01',
      ),
      validTo: '2025-12-31',
    },
  },
  {
    validFrom: '2026-01-01',
    validTo: null,
    rule: cite(
      'HRS § 12-6',
      MANUAL_2026,
      'The deadline to file your nomination paper is June 2, 2026, 4:30 PM.',
      '2026-01-01',
    ),
  },
];

/**
 * The parties qualified for each year's primary, as the Candidate's Manual of that year lists them;
 * a later year keeps the last list published.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['aloha_aina', 'constitution', 'democratic', 'green', 'libertarian', 'republican']],
  [2024, ['democratic', 'libertarian', 'republican']],
  [2026, ['democratic', 'libertarian', 'republican']],
]);
const LAST_PARTY_YEAR = 2026;

function primaryParties(year: number): readonly string[] {
  const listed = [...PRIMARY_PARTIES.keys()].filter((y) => y <= Math.min(year, LAST_PARTY_YEAR));
  const last = listed[listed.length - 1];
  return last === undefined ? [] : (PRIMARY_PARTIES.get(last) ?? []);
}

/**
 * The Senate's groups (Haw. Const. art. IV, §§ 7 and 8): every seat is elected at the general
 * election at which a reapportionment plan takes effect (2022); the twelve seats given two-year
 * terms (group B) are elected again in 2024 and 2028, the others (group A) in 2026 and 2030. The
 * terms the next plan gives are not known yet.
 */
const SENATE_YEARS: Readonly<Record<string, readonly number[]>> = {
  A: [2022, 2026, 2030],
  B: [2022, 2024, 2028],
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

/** The second Saturday of August. */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, SATURDAY, 2);
}

/** The first Tuesday of June. */
function nominationDeadline(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 1);
}

function general(year: number, dateCitation: Citation = GENERAL_DAY): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation,
    electsOutright: false,
  };
}

/** One primary per qualified party and the general. */
function partisanContests(year: number, generalCitation?: Citation): readonly ContestOut[] {
  const primaries = primaryParties(year).map((party): ContestOut => ({
    date: primaryDate(year),
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: false,
  }));
  return [...primaries, general(year, generalCitation)];
}

/**
 * A trustee's seat: the nonpartisan primary, where a candidate with a majority of the votes cast is
 * elected (HRS § 13D-4, D-329), and the general.
 */
function ohaContests(year: number): readonly ContestOut[] {
  return [
    {
      date: primaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: true,
    },
    general(year),
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  switch (office.schedule) {
    case HI_PRIMARY_GENERAL:
      return partisanContests(year);
    case HI_SENATE: {
      const years = office.staggerGroup === null ? undefined : SENATE_YEARS[office.staggerGroup];
      return years !== undefined && years.includes(year)
        ? partisanContests(year, SENATE_TERMS)
        : [];
    }
    case HI_OHA:
      return ohaContests(year);
    // The board holds the member trustees' elections (D-415 row 10).
    case HI_PENSION_BOARD:
      return [];
    default:
      return [];
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function papersAvailable(contestDate: IsoDate, holidays: StateHolidays): Computed<IsoDate> {
  const rule = selectVersion(OPENING, contestDate);
  const year = yearOf(contestDate);
  const first = `${String(year)}-${String(rule.month).padStart(2, '0')}-01`;
  return computed(roll(first, 'next_business_day', holidays(year)), rule.citation);
}

function feeFor(office: OfficeRef): Computed<FeeRule> | null {
  if (office.officeTypeId === 'us-senate' || office.officeTypeId === 'us-house') {
    return computed({ kind: 'fixed', cents: 7_500 }, FEE_CONGRESS);
  }
  if (
    office.officeTypeId === 'governor' ||
    (office.officeTypeId === 'statewide-executive-other' &&
      office.templateKey === 'lieutenant-governor')
  ) {
    return computed({ kind: 'fixed', cents: 75_000 }, FEE_GOVERNOR_LG);
  }
  if (
    office.officeTypeId === 'state-senate' ||
    office.officeTypeId === 'state-house' ||
    office.schedule === HI_OHA
  ) {
    return computed({ kind: 'fixed', cents: 25_000 }, FEE_OTHER);
  }
  return null;
}

function signaturesFor(office: OfficeRef): Computed<SignatureRule> | null {
  if (office.schedule === HI_OHA) {
    return computed({ kind: 'fixed', count: 25 }, SIGNERS_OHA);
  }
  if (
    office.officeTypeId === 'us-senate' ||
    office.officeTypeId === 'us-house' ||
    office.officeTypeId === 'governor' ||
    (office.officeTypeId === 'statewide-executive-other' &&
      office.templateKey === 'lieutenant-governor')
  ) {
    return computed({ kind: 'fixed', count: 25 }, SIGNERS_CONGRESS_EXECUTIVE);
  }
  if (office.officeTypeId === 'state-senate' || office.officeTypeId === 'state-house') {
    return computed({ kind: 'fixed', count: 15 }, SIGNERS_LEGISLATURE);
  }
  return null;
}

/** The nomination paper: filed by 4:30 p.m. on the first Tuesday in June of the election year. */
function nominationPaper(
  kind: TrackKind,
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = yearOf(contest.date);
  const available = papersAvailable(contest.date, holidays);
  const closes = computed(nominationDeadline(year), NOMINATION_DUE);
  const fee = feeFor(office);
  return {
    track: kind,
    opensOn: null,
    closesOn: closes,
    closesTime: computed('16:30', selectVersion(NOMINATION_HOUR, contest.date)),
    petitionOpens: available,
    petitionDue: closes,
    fee,
    signatures: signaturesFor(office),
    alternatives:
      fee === null
        ? []
        : [
            {
              kind: 'petition_in_lieu_of_fee',
              signatures: computed(
                { kind: 'percent_of_registered', percent: 0.5 },
                INDIGENT_PETITION,
              ),
            },
          ],
    whereToFile: computed('Office of Elections', WHERE_TO_FILE),
    withdrawalDeadline: computed(addDays(closes.value, 1), WITHDRAWAL),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertServed(yearOf(contest.date));
  switch (office.trackSet) {
    case HI_PARTISAN:
      // A party's candidate files for its primary; a candidate of no party files the same paper by
      // the same day and reaches the general through the primary's nonpartisan ballot (HRS
      // § 12-41(b)), so the paper is that candidate's track on the general.
      if (contest.kind === 'primary' && contest.party !== null) {
        return [nominationPaper('party_primary', office, contest, holidays)];
      }
      return contest.kind === 'general'
        ? [nominationPaper('independent', office, contest, holidays)]
        : [];
    case HI_NONPARTISAN:
      return contest.kind === 'primary'
        ? [nominationPaper('nonpartisan', office, contest, holidays)]
        : [];
    default:
      return [];
  }
}

// --- run plans (PIPE-runplan-format, D-479) ---

/** The generic steps in the generic order. */
function steps(): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: null,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly (TrackKind | null)[] = [
  'party_primary',
  'independent',
  'nonpartisan',
];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !HI_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: steps(),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const HI_2026_GENERAL_CERTIFICATION: Citation = {
  citation:
    'Hawaii Office of Elections, 2026 General Election Certified Reports (November 24, 2026)',
  sourceUrl: 'https://elections.hawaii.gov/election-results/',
  quote:
    'General Election — November 3, 2026 — Last Updated: November 24, 2026 7:37 am — Certified Reports (PDF format)',
  validFrom: '2026-11-03',
  validTo: '2026-11-03',
};

export function hiCertificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.date === '2026-11-03' && contest.kind === 'general') {
    return computed('2026-11-24', HI_2026_GENERAL_CERTIFICATION);
  }
  return null;
}

export const hiStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [HI_PRIMARY_GENERAL, HI_SENATE, HI_OHA, HI_PENSION_BOARD],
  trackSets: [HI_PARTISAN, HI_NONPARTISAN, HI_PENSION_BOARD_TRACKS],
  runPlanOfficeTypes: HI_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // No general statutory certification formula was read; verified official certification dates are returned where published.
  certificationDate: ({ contest }) => hiCertificationDate(contest),
  runPlan,
};

/** Exported for the family test: the primary's and the filing deadline's dates of `year`. */
export const hiPrimaryDate = (year: number): IsoDate => {
  assertServed(year);
  return primaryDate(year);
};
export const hiNominationDeadline = (year: number): IsoDate => {
  assertServed(year);
  return nominationDeadline(year);
};
