// The terms of the U.S. House and Senate, each cited to the Constitution and grounded like a
// template quote (PIPE-known-bodies), the day their terms begin (O-D), the eligibility of their
// Members, the Senate classes' election years, the days of the regular federal general elections
// (D-940) and the pay of a Member of Congress.
import { novemberElectionDay } from '@citizenrun/rules';
import type { Citation } from '@citizenrun/rules';
import { EligibilityItemSchema } from '@citizenrun/shared';
import type { EligibilityItem } from '@citizenrun/shared';
import type { RunContext } from '../lib/runner.ts';
import type { CitedNode } from '../templates/cited.ts';
import { groundCited } from '../templates/ground.ts';
import type { GroundedMark } from '../templates/ground.ts';
import type { TermStartRule } from '../templates/schema.ts';
import { termStartDate } from '../templates/term-start.ts';
import { electionWindow } from './shared/contests.ts';
import type { WindowContest } from './shared/contests.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';

export const HOUSE_TERM: CitedNode & { readonly value: 2 } = {
  value: 2,
  source_url: 'https://www.archives.gov/founding-docs/constitution-transcript',
  quote:
    'The House of Representatives shall be composed of Members chosen every second Year by the People of the several States',
  citation: 'U.S. Constitution, Article I, Section 2',
};

/** The four-year statutory term of the Resident Commissioner of Puerto Rico (48 U.S.C. § 891). */
export const PR_RESIDENT_COMMISSIONER_TERM: CitedNode & { readonly value: 4 } = {
  value: 4,
  source_url: 'https://uscode.house.gov/us/usc/t48/s891/',
  quote:
    'The qualified electors of Puerto Rico shall choose a Resident Commissioner to the United States at each general election, whose term of office shall be four years from the 3d of January following such general election',
  citation: '48 U.S.C. 891',
};

export const SENATE_TERM: CitedNode & { readonly value: 6 } = {
  value: 6,
  source_url: 'https://www.archives.gov/founding-docs/amendments-11-27',
  quote:
    'The Senate of the United States shall be composed of two Senators from each State, elected by the people thereof, for six years',
  citation: 'U.S. Constitution, Amendment XVII',
};

const CONSTITUTION_TRANSCRIPT = 'https://www.archives.gov/founding-docs/constitution-transcript';

/** The day the terms of Senators and Representatives begin (O-D): January 3 after the election. */
export const CONGRESS_TERM_START: CitedNode & { readonly value: TermStartRule } = {
  value: { month: 1, day: 3, nth_weekday: null, year_offset: 1 },
  source_url: 'https://www.archives.gov/founding-docs/amendments-11-27',
  quote:
    'the terms of Senators and Representatives at noon on the 3d day of January, of the years in which such terms would have ended if this article had not been ratified; and the terms of their successors shall then begin.',
  citation: 'U.S. Constitution, Amendment XX, Section 1',
};

/** One constitutional qualification of a Member of Congress, in the shape of an eligibility item. */
export type FederalEligibility = CitedNode & {
  readonly kind: 'min_age' | 'other' | 'residency';
  readonly value: string;
};

/** Article I, Section 2: the qualifications of a Representative. */
export const HOUSE_ELIGIBILITY = [
  {
    kind: 'min_age',
    value: '25',
    source_url: CONSTITUTION_TRANSCRIPT,
    quote:
      'No Person shall be a Representative who shall not have attained to the Age of twenty five Years',
    citation: 'U.S. Constitution, Article I, Section 2',
  },
  {
    kind: 'other',
    value: 'a citizen of the United States for seven years',
    source_url: CONSTITUTION_TRANSCRIPT,
    quote: 'and been seven Years a Citizen of the United States',
    citation: 'U.S. Constitution, Article I, Section 2',
  },
  {
    kind: 'residency',
    value: 'an inhabitant of the State',
    source_url: CONSTITUTION_TRANSCRIPT,
    quote:
      'who shall not, when elected, be an Inhabitant of that State in which he shall be chosen',
    citation: 'U.S. Constitution, Article I, Section 2',
  },
] as const satisfies readonly FederalEligibility[];

/** Article I, Section 3: the qualifications of a Senator. */
export const SENATE_ELIGIBILITY = [
  {
    kind: 'min_age',
    value: '30',
    source_url: CONSTITUTION_TRANSCRIPT,
    quote: 'No Person shall be a Senator who shall not have attained to the Age of thirty Years',
    citation: 'U.S. Constitution, Article I, Section 3',
  },
  {
    kind: 'other',
    value: 'a citizen of the United States for nine years',
    source_url: CONSTITUTION_TRANSCRIPT,
    quote: 'and been nine Years a Citizen of the United States',
    citation: 'U.S. Constitution, Article I, Section 3',
  },
  {
    kind: 'residency',
    value: 'an inhabitant of the State',
    source_url: CONSTITUTION_TRANSCRIPT,
    quote:
      'who shall not, when elected, be an Inhabitant of that State for which he shall be chosen',
    citation: 'U.S. Constitution, Article I, Section 3',
  },
] as const satisfies readonly FederalEligibility[];

/**
 * A year of each Senate class's regular election; each class is elected again every six years.
 * U.S. Constitution, Article I, Section 3 divides the Senate into three classes elected in turn.
 */
export const SENATE_CLASS_FIRST = { 1: 2024, 2: 2026, 3: 2028 } as const;

/**
 * The two constitutional U.S. Senate classes assigned to each of the 50 states (and none for DC),
 * from U.S. Constitution, Article I, Section 3. Used so a vacant Senate class still keeps its
 * office page when no current senator is listed for that seat.
 */
export const STATE_SENATE_CLASSES: Readonly<Record<string, readonly (1 | 2 | 3)[]>> = Object.freeze(
  {
    AL: [2, 3],
    AK: [2, 3],
    AZ: [1, 3],
    AR: [2, 3],
    CA: [1, 3],
    CO: [2, 3],
    CT: [1, 3],
    DE: [1, 2],
    DC: [],
    FL: [1, 3],
    GA: [2, 3],
    HI: [1, 3],
    ID: [2, 3],
    IL: [2, 3],
    IN: [1, 3],
    IA: [2, 3],
    KS: [2, 3],
    KY: [2, 3],
    LA: [2, 3],
    ME: [1, 2],
    MD: [1, 3],
    MA: [1, 2],
    MI: [1, 2],
    MN: [1, 2],
    MS: [1, 2],
    MO: [1, 3],
    MT: [1, 2],
    NE: [1, 2],
    NV: [1, 3],
    NH: [2, 3],
    NJ: [1, 2],
    NM: [1, 2],
    NY: [1, 3],
    NC: [2, 3],
    ND: [1, 3],
    OH: [1, 3],
    OK: [2, 3],
    OR: [2, 3],
    PA: [1, 3],
    RI: [1, 2],
    SC: [2, 3],
    SD: [2, 3],
    TN: [1, 2],
    TX: [1, 2],
    UT: [1, 3],
    VT: [1, 3],
    VA: [1, 2],
    WA: [1, 3],
    WV: [1, 2],
    WI: [1, 3],
    WY: [1, 2],
  },
);

/** The constitutional Senate classes of `state`, or null for synthetic/unknown state codes. */
export function senateClassesOfState(state: string): readonly (1 | 2 | 3)[] | null {
  return STATE_SENATE_CLASSES[state] ?? null;
}

/** The day of every regular election of the House (2 U.S.C. 7), as last amended on 1934-06-05. */
export const HOUSE_ELECTION_DAY: Citation = {
  citation: '2 U.S.C. 7',
  sourceUrl: 'https://uscode.house.gov/us/usc/t2/s7/',
  quote:
    'The Tuesday next after the 1st Monday in November, in every even numbered year, is established as the day for the election, in each of the States and Territories of the United States, of Representatives and Delegates to the Congress commencing on the 3d day of January next thereafter.',
  validFrom: '1934-06-05',
  validTo: null,
};

/** The quadrennial election of the Resident Commissioner of Puerto Rico (48 U.S.C. 891). */
export const PR_RESIDENT_COMMISSIONER_ELECTION_DAY: Citation = {
  citation: '48 U.S.C. 891',
  sourceUrl: 'https://uscode.house.gov/us/usc/t48/s891/',
  quote:
    'The qualified electors of Puerto Rico shall choose a Resident Commissioner to the United States at each general election, whose term of office shall be four years from the 3d of January following such general election',
  validFrom: '1934-06-05',
  validTo: null,
};

/** A Senator is elected at the regular election of Representatives (2 U.S.C. 1), as last amended on 1934-06-05. */
export const SENATE_ELECTION_DAY: Citation = {
  citation: '2 U.S.C. 1',
  sourceUrl: 'https://uscode.house.gov/us/usc/t2/s1/',
  quote:
    'At the regular election held in any State next preceding the expiration of the term for which any Senator was elected to represent such State in Congress, at which election a Representative to Congress is regularly by law to be chosen, a United States Senator from said State shall be elected by the people thereof for the term commencing on the 3d day of January next thereafter.',
  validFrom: '1934-06-05',
  validTo: null,
};

/** The day the pay pages below were read and their figures confirmed. */
export const CONGRESS_PAY_AS_OF = '2026-12-16';

export type CongressPay = CitedNode & { readonly value: number };

/** The annual salary of a Senator who holds no leadership post, in cents. */
export const CONGRESS_PAY_SENATE: CitedNode & { readonly value: 17_400_000 } = {
  value: 17_400_000,
  source_url: 'https://www.senate.gov/senators/SenateSalariesSince1789.htm',
  quote: '$174,000 per annum',
  citation: 'U.S. Senate, Senate Salaries since 1789',
};

/** The ordinary annual rate for Representatives and Delegates, in cents. */
export const CONGRESS_PAY_HOUSE: CitedNode & { readonly value: 17_400_000 } = {
  value: 17_400_000,
  source_url: 'https://uscode.house.gov/us/usc/t5/s5332/',
  quote:
    'Members of the House of Representatives 174,000 Delegates to the House of Representatives 174,000',
  citation: 'Executive Order 14368, Schedule 6 (2 U.S.C. 4501)',
};

/** Base salary by office, excluding leadership supplements. */
export const CONGRESS_PAY: Readonly<Record<'us-house' | 'us-senate', CongressPay | null>> = {
  'us-house': CONGRESS_PAY_HOUSE,
  'us-senate': CONGRESS_PAY_SENATE,
};

export const FEDERAL_PATHS = {
  house: 'federal.house_term',
  senate: 'federal.senate_term',
  house_election_day: 'federal.house_election_day',
  senate_election_day: 'federal.senate_election_day',
  house_pay: 'federal.house_pay',
  senate_pay: 'federal.senate_pay',
  term_start: 'federal.term_start',
  house_eligibility_0: 'federal.house_eligibility.0',
  house_eligibility_1: 'federal.house_eligibility.1',
  house_eligibility_2: 'federal.house_eligibility.2',
  senate_eligibility_0: 'federal.senate_eligibility.0',
  senate_eligibility_1: 'federal.senate_eligibility.1',
  senate_eligibility_2: 'federal.senate_eligibility.2',
} as const;

/** The marks of each chamber's eligibility items, in the constants' order. */
const ELIGIBILITY_MARKS = {
  'us-house': ['house_eligibility_0', 'house_eligibility_1', 'house_eligibility_2'],
  'us-senate': ['senate_eligibility_0', 'senate_eligibility_1', 'senate_eligibility_2'],
} as const satisfies Readonly<Record<string, readonly (keyof typeof FEDERAL_PATHS)[]>>;

/** A chamber's eligibility constants, each with the key of its grounding mark. */
function eligibilityItems(
  officeTypeId: 'us-house' | 'us-senate',
): readonly { key: keyof typeof FEDERAL_PATHS; node: FederalEligibility }[] {
  const [age, citizen, inhabitant] =
    officeTypeId === 'us-house' ? HOUSE_ELIGIBILITY : SENATE_ELIGIBILITY;
  const [ageKey, citizenKey, inhabitantKey] = ELIGIBILITY_MARKS[officeTypeId];
  return [
    { key: ageKey, node: age },
    { key: citizenKey, node: citizen },
    { key: inhabitantKey, node: inhabitant },
  ];
}

export type FederalMarks = { readonly [K in keyof typeof FEDERAL_PATHS]: GroundedMark };

const grounded = new WeakMap<RunContext, Promise<FederalMarks>>();

const UNCHECKED: GroundedMark = {
  grounded: false,
  checked_at: null,
  text_sha256: null,
  reason: 'fetch_error',
};

/** A citation as the cited node the grounding reads. */
function citedOf(c: Citation): CitedNode {
  return { source_url: c.sourceUrl, quote: c.quote, citation: c.citation };
}

/**
 * Grounds every federal quote against its page once per run: the two terms, the term start, the
 * eligibility items, the two election days and each defined pay constant. A page that cannot be fetched (the Archives is a `crawl`
 * host, refused during the working day) leaves its quote ungrounded, never a failure.
 */
export function groundFederalTerms(ctx: RunContext): Promise<FederalMarks> {
  let marks = grounded.get(ctx);
  if (marks === undefined) {
    marks = (async () => {
      const housePay = CONGRESS_PAY['us-house'];
      const senatePay = CONGRESS_PAY['us-senate'];
      const result = await groundCited(
        ctx,
        [
          { path: FEDERAL_PATHS.house, node: HOUSE_TERM },
          { path: FEDERAL_PATHS.senate, node: SENATE_TERM },
          { path: FEDERAL_PATHS.house_election_day, node: citedOf(HOUSE_ELECTION_DAY) },
          { path: FEDERAL_PATHS.senate_election_day, node: citedOf(SENATE_ELECTION_DAY) },
          ...(housePay === null ? [] : [{ path: FEDERAL_PATHS.house_pay, node: housePay }]),
          ...(senatePay === null ? [] : [{ path: FEDERAL_PATHS.senate_pay, node: senatePay }]),
          { path: FEDERAL_PATHS.term_start, node: CONGRESS_TERM_START },
          ...[...eligibilityItems('us-house'), ...eligibilityItems('us-senate')].map(
            ({ key, node }) => ({ path: FEDERAL_PATHS[key], node }),
          ),
        ],
        { state: null, previous: null },
      );
      const marks = {} as Record<keyof typeof FEDERAL_PATHS, GroundedMark>; // filled for every key below
      for (const [key, path] of Object.entries(FEDERAL_PATHS)) {
        marks[key as keyof typeof FEDERAL_PATHS] = result[path] ?? UNCHECKED; // Object.entries widens the key
      }
      return marks;
    })();
    grounded.set(ctx, marks);
  }
  return marks;
}

export type FederalOffice = {
  readonly officeTypeId: 'us-house' | 'us-senate';
  readonly senateClass: 1 | 2 | 3 | null;
  readonly residentCommissioner?: boolean;
};

/**
 * The eligibility of a congressional office from its chamber's constants: each item medium when its
 * quote is grounded, low otherwise (PIPE-known-bodies step 4).
 */
export function congressEligibility(
  officeTypeId: 'us-house' | 'us-senate',
  marks: FederalMarks,
): EligibilityItem[] {
  return eligibilityItems(officeTypeId).map(({ key, node }) =>
    EligibilityItemSchema.parse({
      kind: node.kind,
      value: node.value,
      quote: node.quote,
      source_url: node.source_url,
      confidence: marks[key].grounded ? 'medium' : 'low',
    }),
  );
}

/** The office's Senate class: its stagger row's first year matched to SENATE_CLASS_FIRST. */
export function senateClassOf(ref: OfficeRefRow): 1 | 2 | 3 {
  const first = ref.stagger[0]?.first;
  if (first === undefined) {
    throw new TypeError('a Senate office has no stagger row');
  }
  for (const senateClass of [1, 2, 3] as const) {
    if (SENATE_CLASS_FIRST[senateClass] === first) {
      return senateClass;
    }
  }
  throw new TypeError(`no Senate class is first elected in ${String(first)}`);
}

/** The federal office of a congressional office ref, or null for any other office. */
export function federalOfficeOf(ref: OfficeRefRow): FederalOffice | null {
  if (ref.office_type_id === 'us-house') {
    const residentCommissioner = ref.jurisdiction_key === 'state:PR' || ref.term_years === 4;
    return residentCommissioner
      ? { officeTypeId: 'us-house', senateClass: null, residentCommissioner: true }
      : { officeTypeId: 'us-house', senateClass: null };
  }
  if (ref.office_type_id === 'us-senate') {
    return { officeTypeId: 'us-senate', senateClass: senateClassOf(ref) };
  }
  return null;
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/** Whether the office's seat is up at the regular general election of `year`. */
function electedIn(office: FederalOffice, year: number): boolean {
  if (office.officeTypeId === 'us-house') {
    return office.residentCommissioner === true ? year % 4 === 0 : year % 2 === 0;
  }
  if (office.senateClass === null) {
    throw new TypeError('a Senate office needs its class');
  }
  return mod(year - SENATE_CLASS_FIRST[office.senateClass], 6) === 0;
}

function generalOn(office: FederalOffice, date: string): WindowContest {
  return {
    date,
    kind: 'general',
    party: null,
    dateCitation:
      office.officeTypeId === 'us-house'
        ? office.residentCommissioner === true
          ? PR_RESIDENT_COMMISSIONER_ELECTION_DAY
          : HOUSE_ELECTION_DAY
        : SENATE_ELECTION_DAY,
    electsOutright: false,
    seatsUp: 1,
  };
}

/** The office's regular general elections whose date lies in the election window of `today`. */
export function federalGeneralContests(office: FederalOffice, today: string): WindowContest[] {
  const window = electionWindow(today);
  const contests: WindowContest[] = [];
  for (const year of window.years) {
    if (!electedIn(office, year)) {
      continue;
    }
    const date = novemberElectionDay(year);
    if (date >= window.from && date <= window.to) {
      contests.push(generalOn(office, date));
    }
  }
  return contests;
}

/** The office's first regular general election strictly after `today`, with no window bound. */
export function nextFederalGeneral(office: FederalOffice, today: string): WindowContest {
  for (let year = Number(today.slice(0, 4)); ; year += 1) {
    if (!electedIn(office, year)) {
      continue;
    }
    const date = novemberElectionDay(year);
    if (date > today) {
      return generalOn(office, date);
    }
  }
}

/**
 * The year of the regular general election that elects the successor of the office's current
 * holder: the first year, from the year before `today`, whose general elects the seat and whose
 * term under `rule` has not begun by `today` (between an election and January 3 that is the
 * election just held).
 */
export function successorElectionYear(
  office: FederalOffice,
  rule: TermStartRule,
  today: string,
): number {
  for (let year = Number(today.slice(0, 4)) - 1; ; year += 1) {
    if (electedIn(office, year) && termStartDate(rule, year) > today) {
      return year;
    }
  }
}
