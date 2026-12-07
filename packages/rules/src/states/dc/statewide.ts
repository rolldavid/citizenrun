// The District of Columbia's statewide family part (D-950, D-951; 08 section 5.6 rule 11): the June
// primary and the November general of the Council's ward seats, its at-large seats and its Chairman,
// the Attorney General, the Delegate and the shadow delegation; the primary nominating petition, the
// general election nominating petition of a candidate nominated directly, and the write-in
// declaration filed after the election; the member-elected trustees of the Retirement Board, whose
// elections the Board holds; no contest for the United States Senate. A final date that falls on a
// Saturday, Sunday or legal holiday moves to the next business day under D.C. Code § 1-1021.01
// (D-330).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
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

const STATE = 'DC';

/** The Council's ward seats: wards 1, 3, 5 and 6 from 2022, wards 2, 4, 7 and 8 from 2024. */
export const DC_COUNCIL_WARD = 'dc_council_ward';
/** The four at-large Council seats: two each even year. */
export const DC_COUNCIL_AT_LARGE = 'dc_council_at_large';
/** The Chairman of the Council: every fourth year from 2022. */
export const DC_COUNCIL_CHAIR = 'dc_council_chair';
/**
 * The Mayor: every fourth year from 2022. The municipal family's `mayor` entry names it; it is held
 * until a fragment may carry a `statewide` entry of that type (08 section 5.6 rule 11).
 */
export const DC_MAYOR = 'dc_mayor';
/** The Attorney General: every fourth year from 2022. */
export const DC_ATTORNEY_GENERAL = 'dc_attorney_general';
/** The Delegate to the House of Representatives: every even year. */
export const DC_DELEGATE = 'dc_delegate';
/** The two shadow United States Senators: one in 2024 and every sixth year, one in 2026 and every sixth year. */
export const DC_SHADOW = 'dc_shadow';
/** The shadow United States Representative: every even year. */
export const DC_SHADOW_REPRESENTATIVE = 'dc_shadow_representative';
/** The Retirement Board's member-elected trustees: the Board holds the elections. */
export const DC_PENSION_BOARD = 'dc_pension_board';
/** The United States Senate: no seat for the District, so no contest. */
export const DC_NO_SENATE = 'dc_no_senate';

/** The primary petition, the general election petition and the write-in declaration. */
export const DC_PARTISAN = 'dc_partisan';
/** No filing track: the Senate, which has no seat for the District, and the Retirement Board. */
export const DC_NONE = 'dc_none';

/** The office types whose run plan this part answers. */
export const DC_RUN_PLAN_OFFICE_TYPES: readonly string[] = ['state-senate', 'attorney-general'];

const CODE = 'https://code.dccouncil.gov/us/dc/council/code/sections';
const LAWS = 'https://code.dccouncil.gov/us/dc/council/laws';

/**
 * Every section cited here was last amended before 2022 except the write-in declaration's, which
 * is versioned; the part serves the elections of 2022 and later.
 */
const SERVED_FROM: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** D.C. Law 23-192 set the write-in declaration on the third and seventh days after the election. */
const MARCH_2021_TEXT: IsoDate = '2021-03-16';
/** D.C. Law 24-342 moved the write-in declaration's hour from 4:45 to 5:00 p.m. */
const APRIL_2023_TEXT: IsoDate = '2023-04-06';

function code(section: string, citation: string, quote: string, validFrom = SERVED_FROM): Citation {
  return {
    citation: `D.C. Code § ${citation}`,
    sourceUrl: `${CODE}/${section}`,
    quote,
    validFrom,
    validTo: null,
  };
}

// --- election days ---

const DELEGATE_AND_COUNCIL_PRIMARY_TEXT =
  'primary elections of each political party for the office of Delegate to the House of Representatives shall be held on the 1st Tuesday in June in a presidential election year and on the 3rd Tuesday in June of each even-numbered non-presidential election year, and general elections for such office shall be held on the Tuesday next after the 1st Monday in November of each even-numbered year.';
const DELEGATE_DAYS = code('1-1001.10', '1-1001.10(a)(3)(A)', DELEGATE_AND_COUNCIL_PRIMARY_TEXT);
const COUNCIL_DAYS = code(
  '1-1001.10',
  '1-1001.10(a)(3)(B)',
  'primary elections of each political party for the office of member of the Council shall be held on the 1st Tuesday in June in a presidential election year and on the 3rd Tuesday in June of each even-numbered non-presidential election year, and general election for such offices shall be held on the 1st Tuesday after the 1st Monday in November in 1974 and every 2nd year thereafter.',
);
const CHAIR_AND_ATTORNEY_GENERAL_DAYS = code(
  '1-1001.10',
  '1-1001.10(a)(3)(C)',
  'primary elections of each political party for the office of Chairman of the Council, Mayor and Attorney General shall be held on the 3rd Tuesday in June of 2018 and every 4th year thereafter, and the general election for such office shall be held on the 1st Tuesday after the 1st Monday in November in 1974 and every 4th year thereafter.',
);
const SHADOW_DAYS = code(
  '1-123',
  '1-123(d)(2)',
  'The qualifications for candidates for the offices of Senator and Representative shall conform with the provisions of Article I of the United States Constitution and the primary and general elections shall follow the same electoral procedures as provided for candidates for nonvoting Delegate of the District of Columbia in the District of Columbia Election Code of 1955, subchapter I of Chapter 10 of this title.',
);

/** The 1st Tuesday in June of a presidential election year, else the 3rd. */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, year % 4 === 0 ? 1 : 3);
}

/**
 * The parties that held a primary each year, as the Board's records of that election name them:
 * 2022 from the certified results of the June 21, 2022 primary, 2024 and 2026 from the parties the
 * Board found eligible (§ 1-1001.08(h)(2)) in each year's primary calendar. A later year keeps the
 * last list published.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['d_c_statehood_green', 'democratic', 'libertarian', 'republican']],
  [2024, ['d_c_statehood_green', 'democratic', 'republican']],
  [2026, ['d_c_statehood_green', 'democratic', 'republican']],
]);
const LAST_PARTY_YEAR = 2026;

function primaryParties(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_PARTY_YEAR)) ?? [];
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const mod = (a: number, b: number): number => ((a % b) + b) % b;

/** The party primaries of `year` (one contest per party) and the November general. */
function partisanContests(year: number, dateCitation: Citation): readonly ContestOut[] {
  const date = primaryDate(year);
  const primaries: ContestOut[] = primaryParties(year).map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation,
    electsOutright: false,
  }));
  return [
    ...primaries,
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation,
      electsOutright: false,
    },
  ];
}

/**
 * The years of a staggered body, by group: each group's first year and its term, in years. With no
 * group, every year of any group (an at-large office carries its entry's groups, PIPE-expand step 8).
 */
type Groups = ReadonlyMap<string, number>;

function inGroupYear(groups: Groups, every: number, group: string | null, year: number): boolean {
  if (group === null) {
    return [...groups.values()].some((first) => mod(year - first, every) === 0);
  }
  const first = groups.get(group);
  return first !== undefined && mod(year - first, every) === 0;
}

/**
 * The ward groups as the template's district groups name them (the Board's ballot access page:
 * wards 1, 3, 5 and 6 in each non-presidential election year, wards 2, 4, 7 and 8 in each
 * presidential election year), each for four years (D.C. Code § 1-204.01(b)(1)).
 */
const WARD_GROUPS: Groups = new Map([
  ['A', 2022],
  ['B', 2024],
]);
/** The at-large seats' groups: two in each presidential and two in each non-presidential year. */
const AT_LARGE_GROUPS: Groups = new Map([
  ['A', 2024],
  ['B', 2026],
]);
/**
 * The shadow Senators' seats (§ 1-123(d)(2)): the first terms ended on January 2, 1995 and 1997,
 * each later term is six years, and its election is in the year before it ends, so 1994 and 1996
 * and every sixth year after: 2024 and 2026.
 */
const SHADOW_SENATE_GROUPS: Groups = new Map([
  ['A', 2024],
  ['B', 2026],
]);

const isEven = (year: number): boolean => year % 2 === 0;
/** The Chairman, the Mayor and the Attorney General: 2018 and every fourth year (§ 1-1001.10(a)(3)(C)). */
const isChairYear = (year: number): boolean => mod(year - 2018, 4) === 0;

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (!isEven(year)) {
    return [];
  }
  switch (office.schedule) {
    case DC_COUNCIL_WARD:
      return inGroupYear(WARD_GROUPS, 4, office.staggerGroup, year)
        ? partisanContests(year, COUNCIL_DAYS)
        : [];
    case DC_COUNCIL_AT_LARGE:
      return inGroupYear(AT_LARGE_GROUPS, 4, office.staggerGroup, year)
        ? partisanContests(year, COUNCIL_DAYS)
        : [];
    case DC_COUNCIL_CHAIR:
    case DC_MAYOR:
    case DC_ATTORNEY_GENERAL:
      return isChairYear(year) ? partisanContests(year, CHAIR_AND_ATTORNEY_GENERAL_DAYS) : [];
    case DC_DELEGATE:
      return partisanContests(year, DELEGATE_DAYS);
    case DC_SHADOW:
      return inGroupYear(SHADOW_SENATE_GROUPS, 6, office.staggerGroup, year)
        ? partisanContests(year, SHADOW_DAYS)
        : [];
    case DC_SHADOW_REPRESENTATIVE:
      return partisanContests(year, SHADOW_DAYS);
    default:
      // DC_PENSION_BOARD: § 1-711(b)(2) leaves the elections to the Retirement Board, so no date
      // can be given (P6 item 3). DC_NO_SENATE: the Senate has no seat for the District.
      return [];
  }
}

// --- filing ---

const FILED_BY_HOUR = code(
  '1-1001.08',
  '1-1001.08(q)',
  'Any petition required to be filed under this subchapter by a particular date must be filed no later than 5:00 p.m. on such date.',
);
const PRIMARY_PETITION_FILED = code(
  '1-1001.08',
  '1-1001.08(i)(1)(A)',
  'Each individual in a primary election for candidate for the office of Delegate, Chairman of the Council, at-large member of the Council, Mayor, or Attorney General shall be nominated for any such office by a petition: (A) Filed with the Board not later than 90 days before the date of such primary election; and',
);
const WARD_PRIMARY_PETITION = code(
  '1-1001.08',
  '1-1001.08(i)(2)',
  'Each individual in a primary election for candidate for the office of member of the Council (other than Chairman and at-large members) shall be nominated for such office by a petition filed with the Board not later than 90 days before the date of such primary election, and signed by at least 250 persons, or by 1 per centum of persons (whichever is less, in the ward from which such individual seeks election) who are duly registered in such ward under § 1-1001.07 and who are of the same political party as the nominee.',
);
const PRIMARY_SIGNATURES = code(
  '1-1001.08',
  '1-1001.08(i)(1)(B)',
  'Signed by at least 2,000 registered qualified electors of the same political party as the nominee, or by 1 per centum of the duly registered members of such political party, whichever is less, as shown by the records of the Board as of the 144th day before the date of such election.',
);
const PRIMARY_PETITION_WINDOW = code(
  '1-1001.08',
  '1-1001.08(i)(4)',
  'A nominating petition for a candidate in a primary election for any such office may not be circulated for signature before the 144th day preceding the date of such election and may not be filed with the Board before the 115th day preceding such date.',
);
const DIRECT_NOMINATION_TEXT =
  'A duly qualified candidate for the office of Delegate, Chairman of the Council, member of the Council, Mayor, or Attorney General, may, subject to the provisions of this subsection, be nominated directly as such a candidate for election for such office (including any such election to be held to fill a vacancy). Such person shall be nominated by petition: (A) Filed with the Board not less than 90 days before the date of such general election; and (B) In the case of a person who is a candidate for the office of member of the Council (other than the Chairman or an at-large member), signed by 500 voters who are duly registered under § 1-1001.07 in the ward from which the candidate seeks election; and in the case of a person who is a candidate for the office of Delegate, Chairman of the Council, at-large member of the Council, Mayor, or Attorney General, signed by duly registered voters equal in number to 11/2 per centum of the total number of registered voters in the District, as shown by the records of the Board as of 144 days before the date of such election, or by 3,000 persons duly registered under § 1-1001.07, whichever is less. No signatures on such a petition may be counted which have been made on such petition more than 144 days before the date of such election.';
const DIRECT_NOMINATION = code('1-1001.08', '1-1001.08(j)(1)', DIRECT_NOMINATION_TEXT);

/**
 * The write-in declaration: the third day after a primary and the seventh after a general, at 4:45
 * p.m. under D.C. Law 23-192's text and at 5:00 p.m. from D.C. Law 24-342's.
 */
type WriteIn = { readonly days: number; readonly hour: string; readonly citation: Citation };
type WriteInRule = { readonly primary: WriteIn; readonly general: WriteIn };

const LAW_24_342_HOUR_TEXT =
  '(A) Paragraph (2) is amended by striking the phrase "4:45" and inserting the phrase "5:00" in its place.';

const WRITE_IN: readonly Versioned<WriteInRule>[] = [
  {
    validFrom: MARCH_2021_TEXT,
    validTo: '2023-04-05',
    rule: {
      primary: {
        days: 3,
        hour: '16:45',
        citation: {
          citation:
            'D.C. Code § 1-1001.08(r)(2) (D.C. Law 23-192, § 2(g)(4); D.C. Law 24-342, § 2(f)(7))',
          sourceUrl: `${LAWS}/23-192`,
          quote:
            '(ii) Strike the phrase "on the day following the date of the election" and insert the phrase "on the third day immediately following the date of the election" in its place.',
          validFrom: MARCH_2021_TEXT,
          validTo: '2023-04-05',
        },
      },
      general: {
        days: 7,
        hour: '16:45',
        citation: {
          citation: 'D.C. Code § 1-1001.08(r)(3) (D.C. Law 23-192, § 2(g)(4))',
          sourceUrl: `${LAWS}/23-192`,
          quote:
            '"(3) To be eligible for election to public office, a write-in candidate shall be a duly registered elector and shall meet all of the other qualifications required for election to the office and shall declare the candidate\'s candidacy not later than 4:45 p.m. on the seventh day immediately following the date of the election in which the candidate was a candidate on a form or forms prescribed by the Board.".',
          validFrom: MARCH_2021_TEXT,
          validTo: '2023-04-05',
        },
      },
    },
  },
  {
    validFrom: APRIL_2023_TEXT,
    validTo: null,
    rule: {
      primary: {
        days: 3,
        hour: '17:00',
        citation: code(
          '1-1001.08',
          '1-1001.08(r)(2)',
          "To be eligible to receive the nomination of a political party for public office, a write-in candidate shall be a duly registered member of the party nominated and shall meet all the other qualifications required for election to the office and shall declare the candidate's candidacy not later than 5:00 p.m. on the third day immediately following the date of the election on a form or forms prescribed by the Board.",
          APRIL_2023_TEXT,
        ),
      },
      general: {
        days: 7,
        hour: '17:00',
        citation: code(
          '1-1001.08',
          '1-1001.08(r)(3)',
          "To be eligible for election to public office, a write-in candidate shall be a duly registered elector and shall meet all of the other qualifications required for election to the office and shall declare the candidate's candidacy not later than 5:00 p.m. on the seventh day immediately following the date of the election in which the candidate was a candidate on a form or forms prescribed by the Board.",
          APRIL_2023_TEXT,
        ),
      },
    },
  },
];

/** The hour of the write-in declaration under D.C. Law 23-192's text, as D.C. Law 24-342 struck it. */
const WRITE_IN_HOUR_2021: Citation = {
  citation: 'D.C. Code § 1-1001.08(r)(2) (D.C. Law 24-342, § 2(f)(7)(A))',
  sourceUrl: `${LAWS}/24-342`,
  quote: LAW_24_342_HOUR_TEXT,
  validFrom: MARCH_2021_TEXT,
  validTo: '2023-04-05',
};

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** A final date moved to the next regular business day (§ 1-1021.01), cited to its own rule. */
function rolled(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  return computed(roll(date, 'next_business_day', holidays(yearOf(date))), citation);
}

const FIVE_PM = '17:00';
const BOARD = 'District of Columbia Board of Elections';

const isWard = (office: OfficeRef): boolean => office.schedule === DC_COUNCIL_WARD;

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  rest: Partial<Omit<TrackOut, 'track' | 'closesOn'>>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(FIVE_PM, FILED_BY_HOUR),
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: computed(BOARD, closesOn.citation),
    withdrawalDeadline: null,
    ...rest,
  };
}

/** The nominating petition of a party's primary (§ 1-1001.08(i)). */
function partyPrimary(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const filedBy = isWard(office) ? WARD_PRIMARY_PETITION : PRIMARY_PETITION_FILED;
  const closesOn = rolled(daysBefore(contest.date, 90), holidays, filedBy);
  return track('party_primary', closesOn, {
    // The first filing day is a Saturday in every year (115 days before a Tuesday); the Board's
    // calendars move it to the Monday after under § 1-1021.01.
    opensOn: rolled(daysBefore(contest.date, 115), holidays, PRIMARY_PETITION_WINDOW),
    petitionOpens: computed(daysBefore(contest.date, 144), PRIMARY_PETITION_WINDOW),
    petitionDue: closesOn,
    signatures: isWard(office)
      ? computed({ kind: 'fixed', count: 250 }, WARD_PRIMARY_PETITION)
      : computed({ kind: 'fixed', count: 2000 }, PRIMARY_SIGNATURES),
  });
}

/** The petition of a candidate nominated directly for the general election (§ 1-1001.08(j)(1)). */
function independent(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const closesOn = rolled(daysBefore(contest.date, 90), holidays, DIRECT_NOMINATION);
  return track('independent', closesOn, {
    petitionOpens: computed(daysBefore(contest.date, 144), DIRECT_NOMINATION),
    petitionDue: closesOn,
    signatures: computed({ kind: 'fixed', count: isWard(office) ? 500 : 3000 }, DIRECT_NOMINATION),
  });
}

/** The declaration of a write-in candidate, due after the election (§ 1-1001.08(r)). */
function writeIn(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const rule = selectVersion(WRITE_IN, contest.date);
  const { days, hour, citation } = contest.kind === 'primary' ? rule.primary : rule.general;
  const hourCitation =
    hour === FIVE_PM ? citation : contest.kind === 'primary' ? WRITE_IN_HOUR_2021 : citation;
  return track('write_in', rolled(addDays(contest.date, days), holidays, citation), {
    closesTime: computed(hour, hourCitation),
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== DC_PARTISAN) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimary(office, contest, holidays), writeIn(contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [independent(office, contest, holidays), writeIn(contest, holidays)];
  }
  return [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

/** The generic steps in the generic order; the District charges no filing fee, so `fee` hides that step. */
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

const RUN_PLAN_TRACKS: readonly (TrackKind | null)[] = ['party_primary', 'independent', 'write_in'];

function runPlan(
  officeTypeId: string,
  trackKind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !DC_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    !RUN_PLAN_TRACKS.includes(trackKind) ||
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

export const dcStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [
    DC_COUNCIL_WARD,
    DC_COUNCIL_AT_LARGE,
    DC_COUNCIL_CHAIR,
    DC_MAYOR,
    DC_ATTORNEY_GENERAL,
    DC_DELEGATE,
    DC_SHADOW,
    DC_SHADOW_REPRESENTATIVE,
    DC_PENSION_BOARD,
    DC_NO_SENATE,
  ],
  trackSets: [DC_PARTISAN, DC_NONE],
  runPlanOfficeTypes: DC_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // § 1-1001.05(a)(11) has the Board certify results "in sufficient time" for UOCAVA and gives no
  // computable date; the calendars print the day as tentative (D-322).
  certificationDate: () => null,
  runPlan,
};

/** Exported for the family test: the primary's date of `year`. */
export const dcPrimaryDate = (year: number): IsoDate => {
  assertServed(year);
  return primaryDate(year);
};
