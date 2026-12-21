// Mississippi's special districts (D-950): the elections of the two levee boards whose commissioners
// the voters elect (Miss. Const. 1890, Art. 11, sections 229 to 231). Section 231 leaves the time
// of the election to law; the dates come from the Secretary of State's published election calendars
// and candidate qualifying guides, which name the levee acts for them, and no other year is given
// (D-330).
//
// The Mississippi Levee District elects in June: the runoff is held three weeks after the general
// (Section 3, Chapter 85, Laws of 1930, as amended in 2010), and a candidate is put on the ballot by
// a petition of fifty electors filed not less than thirty days before the election (Section 2,
// Chapter 85, Laws of 1930, as amended in 1983); that day is always a Sunday, and the 2024 and 2026
// calendars move it to the Monday after.
//
// The Yazoo-Mississippi Delta Levee District (D-962) elects with the presidential preference
// primary: party primaries, a primary runoff and the November general (Section 8, Chapter 12, Laws
// of 1928). Party and independent candidates qualify with the circuit clerk by the deadline the
// 2024 calendar and guide publish; the next election (2028) has no published date yet. From
// 1 July 2025 the qualifying deadline is the one Laws 2025, House Bill 293, section 4 sets in place
// of the 1928 section it repeals: seventy-five days before the congressional primary, moved to the
// next business day (D-330). Those filing tracks are given for the statute cases of D-969; the
// contests stay unpublished until a calendar gives them.
import { TUESDAY, addDays, daysBefore, nthWeekdayOfMonth, roll } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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

const STATE = 'MS';
const CONSTITUTION =
  'https://sos.ms.gov/content/documents/ed_pubs/pubs/Mississippi_Constitution.pdf';
const RUNOFF_ACT =
  'https://billstatus.ls.state.ms.us/documents/2010/html/SB/2800-2899/SB2803SG.htm';
const GUIDE_2022 =
  'https://www.sos.ms.gov/content/documents/elections/candidate%20qualifying/2022%20Candidate%20Qualifying%20Guide_FINAL.pdf';
const CALENDAR_2024 =
  'https://www.sos.ms.gov/content/documents/Elections/2024%20Website%20Calendar.pdf';
const GUIDE_2024 =
  'https://www.sos.ms.gov/content/documents/elections/2024%20Candidate%20Qualifying%20Guide.pdf';
const GUIDE_2026 =
  'https://www.sos.ms.gov/content/documents/elections/candidate%20qualifying/2026%20Candidate%20Qualifying%20Guide%20revised%20and%20final%20for%20pubs.pdf';
/** Laws 2025, House Bill 293 (the district's nominations; 23-15-1031), from 1 July 2025. */
const HB293 = 'https://billstatus.ls.state.ms.us/documents/2025/pdf/HB/0200-0299/HB0293SG.pdf';
/** Laws 2025, House Bill 811 (23-15-359 as amended last in the 2025 session), from 1 July 2025. */
const HB811 = 'https://billstatus.ls.state.ms.us/documents/2025/pdf/HB/0800-0899/HB0811SG.pdf';

/** The Mississippi Levee District's June general election and its runoff. */
export const MS_DISTRICT_LEVEE = 'ms_district_levee';
/** A levee commissioner's petition of fifty electors, filed with the circuit clerk. */
export const MS_DISTRICT_LEVEE_PETITION = 'ms_district_levee_petition';
/** The Yazoo-Mississippi Delta Levee District's party primaries, primary runoff and general. */
export const MS_DISTRICT_YMD_LEVEE = 'ms_district_ymd_levee';
/** Its party candidates' and independent candidates' qualifying with the circuit clerk. */
export const MS_DISTRICT_YMD_LEVEE_PARTISAN = 'ms_district_ymd_levee_partisan';

/** The earliest contest the fixtures reproduce (D-330). */
const VALID_FROM: IsoDate = '2022-01-01';

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** A citation of one year's published calendar or guide, in force for that year's contests only. */
function yearCitation(year: number, citation: string, url: string, quote: string): Citation {
  return {
    citation,
    sourceUrl: url,
    quote,
    validFrom: `${String(year)}-01-01`,
    validTo: `${String(year)}-12-31`,
  };
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

// ---------------------------------------------------------------------------------------------
// The Mississippi Levee District.

const RUNOFF: Citation = {
  citation: 'Section 3, Chapter 85, Laws of 1930, as amended by Chapter 438, Laws of 2010',
  sourceUrl: RUNOFF_ACT,
  quote:
    'The elections to be held as provided for in Section 4 and Section 5 of Chapter 85, Laws of 1930, shall be general elections, and runoff general elections shall be held three (3) weeks thereafter.',
  validFrom: VALID_FROM,
  validTo: null,
};

const PETITION: Citation = {
  citation: 'Section 2(b), Chapter 85, Laws of 1930, as amended by Chapter 317, Laws of 1983',
  sourceUrl: CONSTITUTION,
  quote:
    'The County Election Commissioners shall have printed on the ballot for any election provided for hereunder the name of any candidate who shall have been requested to be a candidate for the office of commissioner from his county by a petition filed not less than thirty (30) days previous to the date of the election and signed by not less than fifty (50) qualified electors of the county and of the levee district wherein the candidate resides.',
  validFrom: '1983-04-15',
  validTo: null,
};

const WHERE_TO_FILE: Citation = {
  citation: 'Mississippi Secretary of State, 2022 Candidate Qualifying Guide',
  sourceUrl: GUIDE_2022,
  quote:
    'Filed with the Circuit Clerk’s Office in the county and levee district from which election is sought',
  validFrom: VALID_FROM,
  validTo: null,
};

function leveeCalendar(year: number, url: string, quote: string): Citation {
  return yearCitation(
    year,
    'Chapter 85, Laws of 1930, as the Secretary of State’s election calendar applies it',
    url,
    quote,
  );
}

/**
 * The general election of each year a published calendar gives. A year no calendar has published
 * has no contest: the date is not known yet.
 */
const LEVEE_GENERALS: Readonly<Record<number, Computed<IsoDate>>> = {
  2022: computed(
    '2022-06-07',
    leveeCalendar(
      2022,
      'https://www.sos.ms.gov/content/documents/elections/2022%20Elections%20Calendar.pdf',
      'Mississippi Levee Commissioners General Election. Bolivar, Humphreys, Sharkey & Washington counties (General Laws: 1930, Ch. 85; 1968, Ch. 574; 1983, Ch. 317; and 2010, Ch. 438)',
    ),
  ),
  2024: computed(
    '2024-06-04',
    leveeCalendar(
      2024,
      CALENDAR_2024,
      '4th GENERAL ELECTION DAY: Mississippi Levee Commissioner Districts (Washington, Bolivar, and Issaquena Counties) Ch. 85 of the Laws of 1930, Section 5.',
    ),
  ),
  2026: computed(
    '2026-06-02',
    leveeCalendar(
      2026,
      'https://www.sos.ms.gov/content/documents/elections/2026%20Elections%20Calendar.pdf',
      '2nd Mississippi Levee Board General Election. Bolivar, Humphreys, Sharkey & Washington counties (General Laws: 1930, Ch. 85; 1968, Ch. 574; 1983, Ch. 317; and 2010, Ch. 438).',
    ),
  ),
};

function leveeContests(year: number): readonly ContestOut[] {
  const general = LEVEE_GENERALS[year];
  if (general === undefined) {
    return [];
  }
  return [
    contest(general.value, 'general', null, general.citation),
    contest(addDays(general.value, 21), 'general_runoff', null, RUNOFF),
  ];
}

/** A last day that falls when the circuit clerk's office is closed moves to the next business day. */
function nextBusinessDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  const year = yearOf(d);
  const calendar: HolidayCalendar = {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
  return roll(d, 'next_business_day', calendar);
}

/**
 * The independent candidate's petition, due thirty days before the general election and filed
 * with the qualifying statement. The runoff has no filing: its candidates are the general's two
 * leaders.
 */
function leveeTracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  const closes = computed(nextBusinessDay(daysBefore(contestRef.date, 30), holidays), PETITION);
  return [
    {
      track: 'independent',
      opensOn: null,
      closesOn: closes,
      closesTime: null,
      petitionOpens: null,
      petitionDue: closes,
      // The 2022 and 2024 guides ask a fee of one hundred dollars and the 2026 guide none: no
      // value is given.
      fee: null,
      signatures: computed<SignatureRule>({ kind: 'fixed', count: 50 }, PETITION),
      alternatives: [],
      whereToFile: computed(
        'the circuit clerk of the county and levee district from which election is sought',
        WHERE_TO_FILE,
      ),
      withdrawalDeadline: null,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The Yazoo-Mississippi Delta Levee District.

/**
 * The parties that hold party primaries in Mississippi, as the statewide family cites them: the
 * Democratic and Republican primaries the Secretary of State publishes results for.
 */
const PRIMARY_PARTIES = ['republican', 'democratic'] as const;

const YMD_ACT = 'Section 8, Chapter 12, Laws of 1928';
const YMD_QUALIFYING =
  'Miss. Code Ann. 23-15-299 and 23-15-359, and Section 8, Chapter 12, Laws of 1928';

/** One election year of the district, every date and value as that year's publications give it. */
type YmdCycle = {
  readonly primary: Computed<IsoDate>;
  readonly primaryRunoff: Computed<IsoDate>;
  readonly general: Computed<IsoDate>;
  readonly opensOn: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  readonly closesTime: Computed<LocalTime>;
  readonly party: {
    readonly fee: Computed<FeeRule>;
    readonly whereToFile: Computed<string>;
  };
  readonly independent: {
    readonly closesOn: Computed<IsoDate>;
    readonly fee: Computed<FeeRule>;
    readonly signatures: Computed<SignatureRule>;
    readonly whereToFile: Computed<string>;
  };
};

const CALENDAR_CITATION_2024 = `${YMD_ACT}, as the Secretary of State’s 2024 Elections Calendar applies it`;
const GUIDE_CITATION_2024 = `${YMD_QUALIFYING}, as the Secretary of State’s 2024 Candidate Qualifying Guide applies them`;

const YMD_PARTY_2024 = yearCitation(
  2024,
  GUIDE_CITATION_2024,
  GUIDE_2024,
  'must file a Qualifying Statement of Intent for a Party Candidate, together with a qualifying fee in the amount of $100.00 with the Circuit Clerk’s office located in the county of the candidate’s residence, no later than 5:00 p.m. on January 12, 2024.',
);
const YMD_INDEPENDENT_PETITION_2024 = yearCitation(
  2024,
  GUIDE_CITATION_2024,
  GUIDE_2024,
  'petition signed by not less than fifty (50) qualified electors of the county and levee district from which the candidate seeks election and in which the candidate resides with the Circuit Clerk’s office fee in the amount of One Hundred Dollars',
);
const YMD_INDEPENDENT_DUE_2024 = yearCitation(
  2024,
  GUIDE_CITATION_2024,
  GUIDE_2024,
  'made payable to the Circuit Clerk of the county of the candidate’s residence no later than 5:00 p.m. on January 12, 2024.',
);
const YMD_DEADLINE_2024 = yearCitation(
  2024,
  `${YMD_QUALIFYING}, as the Secretary of State’s 2024 Elections Calendar applies them`,
  CALENDAR_2024,
  '12th Qualifying Deadline, 5:00 p.m.: Party Primary and General Election qualifying deadline for all candidates for U. S. Senate, U. S. Representative and Yazoo-Mississippi Delta Levee Commission. (Miss. Code Ann. §§ 23-15-299, 23-15-359; and Section 8, Ch.12, Laws of 1928)',
);

const YMD_CYCLES: Readonly<Record<number, YmdCycle>> = {
  2024: {
    primary: computed(
      '2024-03-12',
      yearCitation(
        2024,
        CALENDAR_CITATION_2024,
        CALENDAR_2024,
        'PRIMARY ELECTION DAY: Yazoo-Mississippi Delta Levee District Commissioner (Gen. Laws of 1928, Ch. 12, Sec. 8)',
      ),
    ),
    primaryRunoff: computed(
      '2024-04-02',
      yearCitation(
        2024,
        CALENDAR_CITATION_2024,
        CALENDAR_2024,
        'PRIMARY RUNOFF ELECTION DAY: Yazoo-Mississippi Delta Levee District Commissioner (General Laws of 1928, Ch. 12, Sec. 8)',
      ),
    ),
    general: computed(
      '2024-11-05',
      yearCitation(
        2024,
        CALENDAR_CITATION_2024,
        CALENDAR_2024,
        'GENERAL ELECTION DAY: Yazoo-Mississippi Delta Levee District Commissioners (General Laws of 1928, Ch. 12, Sec. 8)',
      ),
    ),
    opensOn: computed(
      '2024-01-02',
      yearCitation(
        2024,
        `${YMD_QUALIFYING}, as the Secretary of State’s 2024 Elections Calendar applies them`,
        CALENDAR_2024,
        '2nd Qualifying Period Begins. First day candidates may file petitions and/or qualifying statements and pay qualifying fees for the offices of President, U. S. Senate, U. S. Representative, Supreme Court Justice, County Election Commission, Yazoo-Mississippi Delta Levee Commission and Miss. Levee Commission.',
      ),
    ),
    closesOn: computed('2024-01-12', YMD_DEADLINE_2024),
    closesTime: computed('17:00', YMD_DEADLINE_2024),
    party: {
      fee: computed<FeeRule>({ kind: 'fixed', cents: 10_000 }, YMD_PARTY_2024),
      whereToFile: computed(
        'the circuit clerk of the county of the candidate’s residence',
        YMD_PARTY_2024,
      ),
    },
    independent: {
      closesOn: computed('2024-01-12', YMD_INDEPENDENT_DUE_2024),
      fee: computed<FeeRule>({ kind: 'fixed', cents: 10_000 }, YMD_INDEPENDENT_PETITION_2024),
      signatures: computed<SignatureRule>(
        { kind: 'fixed', count: 50 },
        YMD_INDEPENDENT_PETITION_2024,
      ),
      whereToFile: computed(
        'the circuit clerk of the county of the candidate’s residence',
        YMD_INDEPENDENT_DUE_2024,
      ),
    },
  },
};

function ymdContests(year: number): readonly ContestOut[] {
  const cycle = YMD_CYCLES[year];
  if (cycle === undefined) {
    return [];
  }
  return [
    ...PRIMARY_PARTIES.map((party) =>
      contest(cycle.primary.value, 'primary', party, cycle.primary.citation),
    ),
    ...PRIMARY_PARTIES.map((party) =>
      contest(cycle.primaryRunoff.value, 'primary_runoff', party, cycle.primaryRunoff.citation),
    ),
    contest(cycle.general.value, 'general', null, cycle.general.citation),
  ];
}

// From 1 July 2025 (Laws 2025, HB 293, section 7: "in force from and after July 1, 2025").

const HB293_FROM: IsoDate = '2025-07-01';

function from2025(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: HB293_FROM, validTo: null };
}

const YMD_DEADLINE_HB293 = from2025(
  'Laws 2025, HB 293, sec. 4 (Yazoo-Mississippi Delta Levee District nominations)',
  HB293,
  'The qualification deadline for such election shall be by 5:00 p.m. seventy-five (75) days before the congressional preference primary in years in which a congressional preference primary is held. If seventy-five (75) days before the congressional preference primary in years in which a congressional preference primary is held, occurs on a Saturday, Sunday or legal holiday, then the qualifying deadline shall be by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.',
);
const YMD_PETITION_HB811 = from2025(
  'Miss. Code Ann. 23-15-359(4) (as amended by Laws 2025, HB 811, sec. 4), with Laws 2025, HB 293, sec. 4',
  HB811,
  'Petitions for offices described in paragraphs (f) and (g) of subsection (1) of this section shall be filed with the proper circuit clerk, on a form prescribed by the Secretary of State, by no later than 5:00 p.m. on the same date by which candidates are required to pay the fee provided for in Section 23-15-297;',
);
const YMD_PARTY_GUIDE_2026 = from2025(
  'Laws 2025, HB 293, sec. 4, as the Secretary of State’s 2026 Candidate Qualifying Guide applies it',
  GUIDE_2026,
  'must file a Qualifying Statement of Intent for a Party Candidate with the Circuit Clerk’s office located in the county of the candidate’s residence, no later than 5:00 p.m. on the applicable deadline.',
);
const YMD_INDEPENDENT_GUIDE_2026 = from2025(
  'Miss. Code Ann. 23-15-359, as the Secretary of State’s 2026 Candidate Qualifying Guide applies it',
  GUIDE_2026,
  'must file a Qualifying Statement of Intent for an Independent Candidate and petition signed by not less than fifty (50) qualified electors of the county and levee district from which the candidate seeks election and in which the candidate resides with the Circuit Clerk’s office of the county of the candidate’s residence no later than 5:00 p.m. on the applicable deadline.',
);
const YMD_NO_FEE_2026 = from2025(
  'Secretary of State, 2026 Candidate Qualifying Guide',
  GUIDE_2026,
  'There are no qualifying fees for Yazoo-Mississippi Delta Levee District Commissioner candidates.',
);

/**
 * The qualifying deadline from HB 293: seventy-five days before the congressional primary of the
 * contest's year, which is held on the second Tuesday in March (23-15-1031 as HB 293, section 1
 * amends it), moved off a weekend or legal holiday to the next business day.
 */
function ymdDeadline(year: number, holidays: StateHolidays): IsoDate {
  return nextBusinessDay(daysBefore(nthWeekdayOfMonth(year, 3, TUESDAY, 2), 75), holidays);
}

/**
 * HB 293's tracks. No section read gives the first day to qualify: 23-15-359(4)'s "no petition may
 * be filed before January 1 of the year in which the election for the office is held" would fall
 * after the December deadline, so no opening day is given.
 */
function ymdStatuteTracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const deadline = ymdDeadline(yearOf(contestRef.date), holidays);
  const noFee = computed<FeeRule>({ kind: 'none' }, YMD_NO_FEE_2026);
  if (contestRef.kind === 'primary') {
    return [
      {
        track: 'party_primary',
        opensOn: null,
        closesOn: computed(deadline, YMD_DEADLINE_HB293),
        closesTime: computed('17:00', YMD_DEADLINE_HB293),
        petitionOpens: null,
        petitionDue: null,
        fee: noFee,
        signatures: computed<SignatureRule>({ kind: 'none' }, YMD_PARTY_GUIDE_2026),
        alternatives: [],
        whereToFile: computed(
          'the circuit clerk of the county of the candidate’s residence',
          YMD_PARTY_GUIDE_2026,
        ),
        withdrawalDeadline: null,
      },
    ];
  }
  if (contestRef.kind === 'general') {
    const due = computed(deadline, YMD_PETITION_HB811);
    return [
      {
        track: 'independent',
        opensOn: null,
        closesOn: due,
        closesTime: computed('17:00', YMD_PETITION_HB811),
        petitionOpens: null,
        petitionDue: due,
        fee: noFee,
        signatures: computed<SignatureRule>(
          { kind: 'fixed', count: 50 },
          YMD_INDEPENDENT_GUIDE_2026,
        ),
        alternatives: [],
        whereToFile: computed(
          'the circuit clerk of the county of the candidate’s residence',
          YMD_INDEPENDENT_GUIDE_2026,
        ),
        withdrawalDeadline: null,
      },
    ];
  }
  return [];
}

/**
 * Party candidates qualify for the first primary and independents for the general, by the same
 * deadline: the published one before HB 293, the statute's from it. A runoff is a contest, never a
 * filing (D-322).
 */
function ymdTracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contestRef.date >= HB293_FROM) {
    return ymdStatuteTracks(contestRef, holidays);
  }
  const cycle = YMD_CYCLES[yearOf(contestRef.date)];
  if (cycle === undefined) {
    return [];
  }
  if (contestRef.kind === 'primary') {
    return [
      {
        track: 'party_primary',
        opensOn: cycle.opensOn,
        closesOn: cycle.closesOn,
        closesTime: cycle.closesTime,
        petitionOpens: null,
        petitionDue: null,
        fee: cycle.party.fee,
        signatures: computed<SignatureRule>({ kind: 'none' }, YMD_PARTY_2024),
        alternatives: [],
        whereToFile: cycle.party.whereToFile,
        withdrawalDeadline: null,
      },
    ];
  }
  if (contestRef.kind === 'general') {
    const { independent } = cycle;
    return [
      {
        track: 'independent',
        opensOn: cycle.opensOn,
        closesOn: independent.closesOn,
        closesTime: cycle.closesTime,
        petitionOpens: null,
        // The petition is filed with the qualifying statement, by the same day.
        petitionDue: independent.closesOn,
        fee: independent.fee,
        signatures: independent.signatures,
        alternatives: [],
        whereToFile: independent.whereToFile,
        withdrawalDeadline: null,
      },
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, each with its
// generic anchor, for both levee boards' commissioners (one office type).

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELECTORS_NOTE: Note = {
  quote:
    'All of said commissioners shall be qualified electors of the respective counties or parts of counties from which they may be chosen',
  sourceUrl: CONSTITUTION,
  ruleCitation: 'Miss. Const. 1890, Art. 11, section 230',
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

const LEVEE_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], ELECTORS_NOTE),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], null),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  // No section read states a notarization cost or a required notice.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const RUN_PLAN_TYPES = ['water-district-board'] as const;
const RUN_PLAN_TRACKS: readonly (TrackKind | null)[] = [null, 'party_primary', 'independent'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  return RUN_PLAN_TRACKS.includes(track) ? LEVEE_PLAN : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case MS_DISTRICT_LEVEE:
      return leveeContests(year);
    case MS_DISTRICT_YMD_LEVEE:
      return ymdContests(year);
    default:
      throw new RangeError(`ms special districts: unknown schedule ${office.schedule}`);
  }
}

export const msSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [MS_DISTRICT_LEVEE, MS_DISTRICT_YMD_LEVEE],
  trackSets: [MS_DISTRICT_LEVEE_PETITION, MS_DISTRICT_YMD_LEVEE_PARTISAN],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    switch (office.trackSet) {
      case MS_DISTRICT_LEVEE_PETITION:
        return leveeTracks(contestRef, holidays);
      case MS_DISTRICT_YMD_LEVEE_PARTISAN:
        return ymdTracks(contestRef, holidays);
      default:
        throw new RangeError(`ms special districts: unknown track set ${office.trackSet}`);
    }
  },
  // No canvass section of either levee act was read, so no date is computed (D-322).
  certificationDate: () => null,
  runPlan,
};
