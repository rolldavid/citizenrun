// Mississippi's counties family part (D-950, D-951): the county officers elected at the general
// state election every fourth year from 2023 (Miss. Code Ann. 23-15-193(1)) with their party
// primaries and second primaries (23-15-191), and the county election commissioners elected from
// the supervisors districts at the general elections of 2023 and 2024 and every fourth year after
// (23-15-213(2)), with the runoff 23-15-213(4) holds when no candidate has a majority. No section
// read requires a majority for a county officer at the general election, so a county officer's
// general has no runoff. The sheriff's salary follows the county's population (25-3-25(1)); every
// other county officer's pay is left to the crawl (D-317).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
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

export const MS_COUNTY_GENERAL = 'ms_county_general';
export const MS_COUNTY_PARTISAN = 'ms_county_partisan';
export const MS_COUNTY_ELECTION_COMMISSION = 'ms_county_election_commission';

const STATE = 'MS';
const CONSTITUTION =
  'https://www.sos.ms.gov/sites/default/files/publications/Mississippi_Constitution.pdf';
const HB1048_2021 =
  'https://billstatus.ls.state.ms.us/documents/2021/html/HB/1000-1099/HB1048SG.htm';
const SB2144_2024 =
  'https://billstatus.ls.state.ms.us/documents/2024/html/SB/2100-2199/SB2144SG.htm';
const SB2311_2024 =
  'https://billstatus.ls.state.ms.us/documents/2024/html/SB/2300-2399/SB2311SG.htm';
const HB293_2025 =
  'https://billstatus.ls.state.ms.us/documents/2025/html/HB/0200-0299/HB0293SG.htm';

/** The first year the county officers' rules serve: the earliest published guide they reproduce. */
const FIRST_SERVED_YEAR = 2019;
/** The election commissioners' staggered terms begin with the 2023 election (23-15-213(2)). */
const FIRST_COMMISSION_YEAR = 2023;
const LAST_SERVED_YEAR = 2100;

// Laws 2021, H.B. 1048 (in force July 1, 2021) moved the county qualifying deadline from March 1 to
// February 1; Laws 2024, S.B. 2144 (in force January 1, 2025) moved every runoff from three weeks
// after the first election to four; Laws 2025, H.B. 293 (in force July 1, 2025) left 23-15-299(2)'s
// dates as they were.
const MARCH_1_FROM: IsoDate = '2019-01-01';
const MARCH_1_TO: IsoDate = '2021-06-30';
const HB1048_IN_FORCE: IsoDate = '2021-07-01';
const HB293_IN_FORCE: IsoDate = '2025-07-01';
const COMMISSION_FROM: IsoDate = '2023-01-01';
const THREE_WEEKS_TO: IsoDate = '2024-12-31';
const SB2144_IN_FORCE: IsoDate = '2025-01-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days.
const PRIMARY_DAY = cite(
  'Miss. Code Ann. § 23-15-191',
  SB2144_2024,
  'The first primary shall be held on the first Tuesday after the first Monday of August preceding any regular or general election;',
  MARCH_1_FROM,
);
const SECOND_PRIMARY: readonly Versioned<{
  readonly weeks: number;
  readonly citation: Citation;
}>[] = [
  {
    validFrom: MARCH_1_FROM,
    validTo: THREE_WEEKS_TO,
    rule: {
      weeks: 3,
      citation: cite(
        'Miss. Code Ann. § 23-15-191 (before Laws 2024, S.B. 2144)',
        SB2144_2024,
        'and the second primary shall be held three (3) weeks thereafter.',
        MARCH_1_FROM,
        THREE_WEEKS_TO,
      ),
    },
  },
  {
    validFrom: SB2144_IN_FORCE,
    validTo: null,
    rule: {
      weeks: 4,
      citation: cite(
        'Miss. Code Ann. § 23-15-191',
        SB2144_2024,
        'and the second primary shall be held four (4) weeks thereafter.',
        SB2144_IN_FORCE,
      ),
    },
  },
];
const GENERAL_DAY = cite(
  'Miss. Const. art. 12, § 252',
  CONSTITUTION,
  'A general election for all elective officers shall be held on the Tuesday next after the first Monday of November, A.D. 1895, and every four years thereafter;',
  '1895-01-01',
);

// The election commissioners' years (23-15-213(2)) and their runoff (23-15-213(4)).
const COMMISSION_ODD_DISTRICTS: readonly Versioned<Citation>[] = [
  {
    validFrom: COMMISSION_FROM,
    validTo: THREE_WEEKS_TO,
    rule: cite(
      'Miss. Code Ann. § 23-15-213(2)(a)',
      HB1048_2021,
      "(2) (a) At the general election in 2024 and every four (4) years thereafter, the qualified electors of the board of supervisors' Districts One, Three and Five shall elect in their district one (1) election commissioner.",
      COMMISSION_FROM,
      THREE_WEEKS_TO,
    ),
  },
  {
    validFrom: SB2144_IN_FORCE,
    validTo: null,
    rule: cite(
      'Miss. Code Ann. § 23-15-213(2)(a)',
      SB2144_2024,
      "(2) (a) At the general election in 2024 and every four (4) years thereafter, the qualified electors of the board of supervisors' Districts One, Three and Five shall elect in their district one (1) election commissioner.",
      SB2144_IN_FORCE,
    ),
  },
];
const COMMISSION_EVEN_DISTRICTS: readonly Versioned<Citation>[] = [
  {
    validFrom: COMMISSION_FROM,
    validTo: THREE_WEEKS_TO,
    rule: cite(
      'Miss. Code Ann. § 23-15-213(2)(b)',
      HB1048_2021,
      "(b) At the general election in 2023 and every four (4) years thereafter, the qualified electors of the board of supervisors' Districts Two and Four shall elect in their district one (1) election commissioner.",
      COMMISSION_FROM,
      THREE_WEEKS_TO,
    ),
  },
  {
    validFrom: SB2144_IN_FORCE,
    validTo: null,
    rule: cite(
      'Miss. Code Ann. § 23-15-213(2)(b)',
      SB2144_2024,
      "(b) At the general election in 2023 and every four (4) years thereafter, the qualified electors of the board of supervisors' Districts Two and Four shall elect in their district one (1) election commissioner.",
      SB2144_IN_FORCE,
    ),
  },
];
const COMMISSION_RUNOFF: readonly Versioned<{
  readonly weeks: number;
  readonly citation: Citation;
}>[] = [
  {
    validFrom: COMMISSION_FROM,
    validTo: THREE_WEEKS_TO,
    rule: {
      weeks: 3,
      citation: cite(
        'Miss. Code Ann. § 23-15-213(4)',
        HB1048_2021,
        'If a majority vote is not received in the first election, then the two (2) candidates receiving the most votes for each position or post shall be placed upon the ballot for a second election to be held three (3) weeks later in accordance with appropriate procedures followed in other elections involving runoff candidates.',
        COMMISSION_FROM,
        THREE_WEEKS_TO,
      ),
    },
  },
  {
    validFrom: SB2144_IN_FORCE,
    validTo: null,
    rule: {
      weeks: 4,
      citation: cite(
        'Miss. Code Ann. § 23-15-213(4)',
        SB2144_2024,
        'If a majority vote is not received in the first election, then the two (2) candidates receiving the most votes for each position or post shall be placed upon the ballot for a second election to be held four (4) weeks later in accordance with appropriate procedures followed in other elections involving runoff candidates.',
        SB2144_IN_FORCE,
      ),
    },
  },
];

// The qualifying deadline of a county or county district office (23-15-299(2)): the fee is due by
// 5:00 p.m. on March 1, from July 1, 2021 on February 1, of the election year, and on the next
// business day when that date is a Saturday, Sunday or legal holiday; not before January 1.
type Qualifying = {
  readonly month: number;
  readonly party: Citation;
  readonly independent: Citation;
};
const QUALIFYING: readonly Versioned<Qualifying>[] = [
  {
    validFrom: MARCH_1_FROM,
    validTo: MARCH_1_TO,
    rule: {
      month: 3,
      party: cite(
        'Miss. Code Ann. § 23-15-299(2)(a) (before Laws 2021, H.B. 1048)',
        HB1048_2021,
        "shall be paid by each candidate who seeks a nomination in the political party election to the circuit clerk of that candidate's county of residence by 5:00 p.m. on March 1 of the year in which the primary election for the office is held or on the date of the qualifying deadline provided by statute for the office, whichever is earlier; however, no such assessments may be paid before January 1 of the year in which the election for the office is held. If March 1 or the date of the qualifying deadline provided by statute for the office occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (a) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.",
        MARCH_1_FROM,
        MARCH_1_TO,
      ),
      independent: cite(
        'Miss. Code Ann. § 23-15-299(2)(b) (before Laws 2021, H.B. 1048)',
        HB1048_2021,
        "shall be paid by each independent candidate or special election candidate to the circuit clerk of that candidate's county of residence by 5:00 p.m. on March 1 of the year in which the primary election for the office is held or on the date of the qualifying deadline provided by statute for the office, whichever is earlier; however, no such assessments may be paid before January 1 of the year in which the primary election for the office is held.",
        MARCH_1_FROM,
        MARCH_1_TO,
      ),
    },
  },
  {
    validFrom: HB1048_IN_FORCE,
    validTo: '2025-06-30',
    rule: {
      month: 2,
      party: cite(
        'Miss. Code Ann. § 23-15-299(2)(a)',
        HB1048_2021,
        "shall be paid by each candidate who seeks a nomination in the political party election to the circuit clerk of that candidate's county of residence by 5:00 p.m. on February 1 of the year in which the primary election for the office is held or on the date of the qualifying deadline provided by statute for the office, whichever is earlier; however, no such assessments may be paid before January 1 of the year in which the election for the office is held. If February 1 or the date of the qualifying deadline provided by statute for the office occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (a) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.",
        HB1048_IN_FORCE,
        '2025-06-30',
      ),
      independent: cite(
        'Miss. Code Ann. § 23-15-299(2)(b)',
        HB1048_2021,
        "shall be paid by each independent candidate or special election candidate to the circuit clerk of that candidate's county of residence by 5:00 p.m. on February 1 of the year in which the primary election for the office is held or on the date of the qualifying deadline provided by statute for the office, whichever is earlier; however, no such assessments may be paid before January 1 of the year in which the primary election for the office is held.",
        HB1048_IN_FORCE,
        '2025-06-30',
      ),
    },
  },
  {
    validFrom: HB293_IN_FORCE,
    validTo: null,
    rule: {
      month: 2,
      party: cite(
        'Miss. Code Ann. § 23-15-299(2)(a)',
        HB293_2025,
        "shall be paid by each candidate who seeks a nomination in the political party election to the circuit clerk of that candidate's county of residence by 5:00 p.m. on February 1 of the year in which the primary election for the office is held or on the date of the qualifying deadline provided by statute for the office, whichever is earlier; however, no such assessments may be paid before January 1 of the year in which the election for the office is held. If February 1 or the date of the qualifying deadline provided by statute for the office occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (a) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.",
        HB293_IN_FORCE,
      ),
      independent: cite(
        'Miss. Code Ann. § 23-15-299(2)(b)',
        HB293_2025,
        "shall be paid by each independent candidate or special election candidate to the circuit clerk of that candidate's county of residence by 5:00 p.m. on February 1 of the year in which the primary election for the office is held or on the date of the qualifying deadline provided by statute for the office, whichever is earlier; however, no such assessments may be paid before January 1 of the year in which the primary election for the office is held.",
        HB293_IN_FORCE,
      ),
    },
  },
];

// The independent petition (23-15-359(1)(f), (1)(g) and (4)), cited from the text Laws 2025, H.B.
// 293 sets out; before that act's day the part gives no count and no petition date of its own.
const COUNTY_SIGNERS = cite(
  'Miss. Code Ann. § 23-15-359(1)(f)',
  HB293_2025,
  '(f) For an office elected by the qualified electors of a county, not less than fifty (50) qualified electors.',
  HB293_IN_FORCE,
);
const DISTRICT_SIGNERS = cite(
  'Miss. Code Ann. § 23-15-359(1)(g)',
  HB293_2025,
  '(g) For an office elected by the qualified electors of a supervisors district, not less than fifteen (15) qualified electors.',
  HB293_IN_FORCE,
);
const PETITION_DUE = cite(
  'Miss. Code Ann. § 23-15-359(4)',
  HB293_2025,
  '(4) Petitions for offices described in paragraphs (f) and (g) of subsection (1) of this section shall be filed with the proper circuit clerk by no later than 5:00 p.m. on the same date by which candidates are required to pay the fee provided for in Section 23-15-297;',
  HB293_IN_FORCE,
);

// The election commissioner's petition (23-15-213(3)): by 5:00 p.m. on February 1 of the election
// year, with no clause that moves the day off a weekend or holiday.
type CommissionFiling = {
  readonly deadline: Citation;
  readonly signers: Citation;
};
const COMMISSION_FILING: readonly Versioned<CommissionFiling>[] = [
  {
    validFrom: COMMISSION_FROM,
    validTo: THREE_WEEKS_TO,
    rule: {
      deadline: cite(
        'Miss. Code Ann. § 23-15-213(3)',
        HB1048_2021,
        'Candidates for county election commissioner shall qualify by filing with the clerk of the board of supervisors of their respective counties a petition personally signed by not less than fifty (50) qualified electors of the supervisors district in which they reside, requesting that they be a candidate, by 5:00 p.m. not later than February 1 of the year in which the election occurs',
        COMMISSION_FROM,
        THREE_WEEKS_TO,
      ),
      signers: cite(
        'Miss. Code Ann. § 23-15-213(3)',
        HB1048_2021,
        'a petition personally signed by not less than fifty (50) qualified electors of the supervisors district in which they reside',
        COMMISSION_FROM,
        THREE_WEEKS_TO,
      ),
    },
  },
  {
    validFrom: SB2144_IN_FORCE,
    validTo: null,
    rule: {
      deadline: cite(
        'Miss. Code Ann. § 23-15-213(3)',
        SB2144_2024,
        'requesting that they be a candidate, by 5:00 p.m. not later than February 1 of the year in which the election occurs and unless the petition is filed within the required time, their names shall not be placed upon the ballot.',
        SB2144_IN_FORCE,
      ),
      signers: cite(
        'Miss. Code Ann. § 23-15-213(3)',
        SB2144_2024,
        'Candidates for county election commissioner shall qualify by filing with the clerk of the board of supervisors of their respective counties a petition personally signed by not less than fifty (50) qualified electors',
        SB2144_IN_FORCE,
      ),
    },
  },
];

// The sheriff's salary by the county's population (25-3-25(1)), as the section read in the 2024
// session's S.B. 2311, which left those categories as they were.
const SHERIFF_PAY_FROM: IsoDate = '2024-01-01';
type PayCategory = {
  readonly over: number; // more than this population (0 for the smallest category)
  readonly cents: number;
  readonly citation: Citation;
};
function payCategory(letter: string, over: number, dollars: number, quote: string): PayCategory {
  return {
    over,
    cents: dollars * 100,
    citation: cite(`Miss. Code Ann. § 25-3-25(1)(${letter})`, SB2311_2024, quote, SHERIFF_PAY_FROM),
  };
}
const SHERIFF_PAY: readonly PayCategory[] = [
  payCategory(
    'a',
    100_000,
    104_000,
    '(a) For counties with a total population of more than one hundred thousand (100,000), a salary of One Hundred Four Thousand Dollars ($104,000.00).',
  ),
  payCategory(
    'b',
    44_000,
    95_000,
    '(b) For counties with a total population of more than forty-four thousand (44,000) and not more than one hundred thousand (100,000), a salary of Ninety-five Thousand Dollars ($95,000.00).',
  ),
  payCategory(
    'c',
    30_000,
    90_000,
    '(c) For counties with a total population of more than thirty thousand (30,000) and not more than forty-four thousand (44,000), a salary of Ninety Thousand Dollars ($90,000.00).',
  ),
  payCategory(
    'd',
    12_500,
    85_000,
    '(d) For counties with a total population of more than twelve thousand five hundred (12,500) and not more than thirty thousand (30,000), a salary of Eighty-five Thousand Dollars ($85,000.00).',
  ),
  payCategory(
    'e',
    0,
    80_000,
    '(e) For counties with a total population of not more than twelve thousand five hundred (12,500), a salary of Eighty Thousand Dollars ($80,000.00).',
  ),
];

/**
 * The parties whose county primaries the Secretary of State's County Elections Handbook describes:
 * "Republican and Democratic Primary Elections are conducted simultaneously, sharing polling places."
 */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

const COMMISSION_KEY = /^election-commissioner-district-([1-5])$/;

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function assertYear(year: number, first: number): void {
  if (!Number.isInteger(year) || year < first || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ms counties: no rules for ${String(year)}`);
  }
}

/** The supervisors district of an election commissioner's template key, or null. */
function commissionDistrict(templateKey: string): number | null {
  const match = COMMISSION_KEY.exec(templateKey);
  return match === null ? null : Number(match[1]);
}

/** The first Tuesday after the first Monday of August (23-15-191). */
function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 8, MONDAY, 1), TUESDAY);
}

function countyContests(year: number): readonly ContestOut[] {
  assertYear(year, FIRST_SERVED_YEAR);
  if ((year - 2023) % 4 !== 0) {
    return [];
  }
  const primary = primaryDate(year);
  const second = selectVersion(SECOND_PRIMARY, primary);
  const runoff = addDays(primary, second.weeks * 7);
  const contest = (
    date: IsoDate,
    kind: ContestOut['kind'],
    party: string | null,
    dateCitation: Citation,
  ): ContestOut => ({ date, kind, party, dateCitation, electsOutright: false });
  return [
    ...PRIMARY_PARTIES.map((party) => contest(primary, 'primary', party, PRIMARY_DAY)),
    ...PRIMARY_PARTIES.map((party) => contest(runoff, 'primary_runoff', party, second.citation)),
    contest(novemberElectionDay(year), 'general', null, GENERAL_DAY),
  ];
}

function commissionContests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertYear(year, FIRST_COMMISSION_YEAR);
  const district = commissionDistrict(office.templateKey);
  if (district === null) {
    throw new RangeError(`ms counties: no election commission district in ${office.templateKey}`);
  }
  const first = district % 2 === 1 ? 2024 : 2023;
  if ((year - first) % 4 !== 0) {
    return [];
  }
  const general = novemberElectionDay(year);
  const years = selectVersion(
    district % 2 === 1 ? COMMISSION_ODD_DISTRICTS : COMMISSION_EVEN_DISTRICTS,
    general,
  );
  const runoff = selectVersion(COMMISSION_RUNOFF, general);
  return [
    { date: general, kind: 'general', party: null, dateCitation: years, electsOutright: false },
    {
      date: addDays(general, runoff.weeks * 7),
      kind: 'general_runoff',
      party: null,
      dateCitation: runoff.citation,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule === MS_COUNTY_GENERAL) {
    return countyContests(year);
  }
  if (office.schedule === MS_COUNTY_ELECTION_COMMISSION) {
    return commissionContests(office, year);
  }
  throw new RangeError(`ms counties: unknown schedule ${office.schedule}`);
}

type TrackFields = Pick<
  TrackOut,
  'track' | 'opensOn' | 'closesOn' | 'petitionDue' | 'signatures' | 'whereToFile'
>;

function track(fields: TrackFields, fivePm: Citation): TrackOut {
  return {
    ...fields,
    closesTime: computed('17:00', fivePm),
    petitionOpens: null,
    fee: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** `month`/1 of the year, moved past a Saturday, Sunday or legal holiday (23-15-299(2)). */
function qualifyingDeadline(year: number, month: number, holidays: StateHolidays): IsoDate {
  return roll(`${String(year)}-0${String(month)}-01`, 'next_business_day', holidays(year));
}

/** A supervisor is elected by the voters of a supervisors district, every other officer by the county's. */
function signersFor(office: OfficeRef): Citation {
  return office.officeTypeId === 'county-commission' ? DISTRICT_SIGNERS : COUNTY_SIGNERS;
}

function countyTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertYear(year, FIRST_SERVED_YEAR);
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return [];
  }
  const rule = selectVersion(QUALIFYING, contest.date);
  const deadline = qualifyingDeadline(year, rule.month, holidays);
  if (contest.kind === 'primary') {
    return [
      track(
        {
          track: 'party_primary',
          opensOn: computed(`${String(year)}-01-01`, rule.party),
          closesOn: computed(deadline, rule.party),
          petitionDue: null,
          signatures: null,
          whereToFile: computed(
            "the circuit clerk of the candidate's county of residence",
            rule.party,
          ),
        },
        rule.party,
      ),
    ];
  }
  const petition = contest.date >= HB293_IN_FORCE;
  const signers = signersFor(office);
  const count = signers === DISTRICT_SIGNERS ? 15 : 50;
  return [
    track(
      {
        track: 'independent',
        opensOn: computed(`${String(year)}-01-01`, rule.independent),
        closesOn: computed(deadline, rule.independent),
        petitionDue: petition ? computed(deadline, PETITION_DUE) : null,
        signatures: petition ? computed({ kind: 'fixed', count }, signers) : null,
        whereToFile: computed(
          "the circuit clerk of the candidate's county of residence",
          rule.independent,
        ),
      },
      rule.independent,
    ),
  ];
}

function commissionTracks(contest: ContestRef): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertYear(year, FIRST_COMMISSION_YEAR);
  if (contest.kind !== 'general') {
    return [];
  }
  const rule = selectVersion(COMMISSION_FILING, contest.date);
  // February 1 stays where it falls: 23-15-213(3) moves no day off a weekend or holiday.
  const deadline = `${String(year)}-02-01`;
  return [
    track(
      {
        track: 'nonpartisan',
        opensOn: null,
        closesOn: computed(deadline, rule.deadline),
        petitionDue: computed(deadline, rule.deadline),
        signatures: computed({ kind: 'fixed', count: 50 }, rule.signers),
        whereToFile: computed('the clerk of the board of supervisors', rule.signers),
      },
      rule.deadline,
    ),
  ];
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet === MS_COUNTY_PARTISAN) {
    return countyTracks(office, contest, holidays);
  }
  if (office.trackSet === MS_COUNTY_ELECTION_COMMISSION) {
    return commissionTracks(contest);
  }
  throw new RangeError(`ms counties: unknown track set ${office.trackSet}`);
}

function countyPay(
  office: OfficeRef,
  year: number,
): ReturnType<NonNullable<StateRulesPart['countyPay']>> {
  if (office.officeTypeId !== 'sheriff' || office.population === null || year < 2024) {
    return null;
  }
  const population = office.population;
  const category = SHERIFF_PAY.find((entry) => population > entry.over) ?? SHERIFF_PAY.at(-1);
  if (category === undefined) {
    return null;
  }
  return computed({ amountCents: category.cents, period: 'year' as const }, category.citation);
}

// The run plans (PIPE-runplan-format): the generic steps, each with its generic `when`, anchor and
// form kinds, with the sections a county candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const QUALIFIED = note(
  cite(
    'Miss. Const. art. 12, § 250',
    CONSTITUTION,
    'All qualified electors and no others shall be eligible to office, except as otherwise provided in this Constitution;',
    '1962-11-16',
  ),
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

function plan(
  validFrom: IsoDate,
  ballotLine: Note | null,
  petition: Note | null,
  filing: Note,
): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: [
      step('check_eligibility', 'always', null, [], QUALIFIED),
      step('choose_ballot_line', 'partisan', null, [], ballotLine),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], petition),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], filing),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notary's fee or a required notice for these filings.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const MS_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'sheriff',
  'county-assessor',
  'county-row-other',
  'county-clerk',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(MS_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) || filer === null) {
    return null;
  }
  if (officeTypeId === 'county-clerk') {
    if (filer !== 'nonpartisan' || on < COMMISSION_FROM) {
      return null;
    }
    const rule = selectVersion(COMMISSION_FILING, on);
    return plan(COMMISSION_FROM, null, note(rule.signers), note(rule.deadline));
  }
  if ((filer !== 'party_primary' && filer !== 'independent') || on < MARCH_1_FROM) {
    return null;
  }
  const rule = selectVersion(QUALIFYING, on);
  if (filer === 'party_primary') {
    return plan(MARCH_1_FROM, note(rule.party), null, note(rule.party));
  }
  const petition = on >= HB293_IN_FORCE ? note(PETITION_DUE) : null;
  return plan(MARCH_1_FROM, null, petition, note(rule.independent));
}

export const msCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [MS_COUNTY_GENERAL, MS_COUNTY_ELECTION_COMMISSION],
  trackSets: [MS_COUNTY_PARTISAN, MS_COUNTY_ELECTION_COMMISSION],
  runPlanOfficeTypes: MS_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The canvass sections were not read; no certification date is computed (D-322).
  certificationDate: () => null,
  runPlan,
  countyPay: ({ office, year }) => countyPay(office, year),
};
