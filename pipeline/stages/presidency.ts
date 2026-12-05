// The President's and the Vice President's facts, each cited to the page that states it and grounded
// like a template quote (PIPE-known-bodies step 4b, D-943): the term and the day it begins, the
// President's two-election limit, the eligibility of each office, the pay of each office, the day of
// the election, the electors each State appoints, the majority that elects, and the two States
// that choose electors by congressional district.
import type { Citation } from '@citizenrun/rules';
import { EligibilityItemSchema } from '@citizenrun/shared';
import type { EligibilityItem } from '@citizenrun/shared';
import type { RunContext } from '../lib/runner.ts';
import type { CitedNode } from '../templates/cited.ts';
import { groundCited } from '../templates/ground.ts';
import type { GroundedMark } from '../templates/ground.ts';
import type { TermStartRule } from '../templates/schema.ts';

const CONSTITUTION_TRANSCRIPT = 'https://www.archives.gov/founding-docs/constitution-transcript';
const AMENDMENTS_11_27 = 'https://www.archives.gov/founding-docs/amendments-11-27';

/** U.S. Constitution, Article II, Section 1, Clause 1: the President's term. */
export const PRESIDENT_TERM: CitedNode & { readonly value: 4 } = {
  value: 4,
  source_url: CONSTITUTION_TRANSCRIPT,
  quote:
    'The executive Power shall be vested in a President of the United States of America. He shall hold his Office during the Term of four Years',
  citation: 'U.S. Constitution, Article II, Section 1, Clause 1',
};

/** U.S. Constitution, Article II, Section 1, Clause 1: the Vice President is chosen for the same term. */
export const VICE_PRESIDENT_TERM: CitedNode & { readonly value: 4 } = {
  value: 4,
  source_url: CONSTITUTION_TRANSCRIPT,
  quote:
    'He shall hold his Office during the Term of four Years, and, together with the Vice President, chosen for the same Term, be elected, as follows',
  citation: 'U.S. Constitution, Article II, Section 1, Clause 1',
};

/** The day the terms of the President and Vice President begin: noon, January 20 after the election. */
export const PRESIDENTIAL_TERM_START: CitedNode & { readonly value: TermStartRule } = {
  value: { month: 1, day: 20, nth_weekday: null, year_offset: 1 },
  source_url: AMENDMENTS_11_27,
  quote:
    'The terms of the President and Vice President shall end at noon on the 20th day of January, and the terms of Senators and Representatives at noon on the 3d day of January, of the years in which such terms would have ended if this article had not been ratified; and the terms of their successors shall then begin.',
  citation: 'U.S. Constitution, Amendment XX, Section 1',
};

/** The number of times a person may be elected President. No provision limits the Vice President. */
export const PRESIDENT_TERM_LIMIT: CitedNode & { readonly value: 2 } = {
  value: 2,
  source_url: AMENDMENTS_11_27,
  quote: 'No person shall be elected to the office of the President more than twice',
  citation: 'U.S. Constitution, Amendment XXII, Section 1',
};

/** One constitutional qualification of the President or Vice President, as an eligibility item. */
export type PresidencyEligibility = CitedNode & {
  readonly kind: 'min_age' | 'other' | 'residency';
  readonly value: string;
};

const PRESIDENT_QUALIFICATIONS = 'U.S. Constitution, Article II, Section 1, Clause 5';

/** Article II, Section 1, Clause 5: the qualifications of the President. */
export const PRESIDENT_ELIGIBILITY = [
  {
    kind: 'other',
    value: 'a natural born citizen of the United States',
    source_url: CONSTITUTION_TRANSCRIPT,
    quote:
      'No Person except a natural born Citizen, or a Citizen of the United States, at the time of the Adoption of this Constitution, shall be eligible to the Office of President',
    citation: PRESIDENT_QUALIFICATIONS,
  },
  {
    kind: 'min_age',
    value: '35',
    source_url: CONSTITUTION_TRANSCRIPT,
    quote:
      'neither shall any Person be eligible to that Office who shall not have attained to the Age of thirty five Years',
    citation: PRESIDENT_QUALIFICATIONS,
  },
  {
    kind: 'residency',
    value: 'a resident within the United States for fourteen years',
    source_url: CONSTITUTION_TRANSCRIPT,
    quote: 'and been fourteen Years a Resident within the United States',
    citation: PRESIDENT_QUALIFICATIONS,
  },
] as const satisfies readonly PresidencyEligibility[];

const VICE_PRESIDENT_QUOTE =
  'But no person constitutionally ineligible to the office of President shall be eligible to that of Vice-President of the United States.';

/**
 * Amendment XII, its last sentence: the Vice President must be eligible to the office of President,
 * so each of the President's qualifications, quoted from that sentence.
 */
export const VICE_PRESIDENT_ELIGIBILITY = PRESIDENT_ELIGIBILITY.map((item) => ({
  kind: item.kind,
  value: item.value,
  source_url: AMENDMENTS_11_27,
  quote: VICE_PRESIDENT_QUOTE,
  citation: 'U.S. Constitution, Amendment XII',
})) satisfies readonly PresidencyEligibility[];

/** The day the pay pages below were read and their figures confirmed. */
export const PRESIDENCY_PAY_AS_OF = '2026-12-05';

export type PresidencyPay = CitedNode & { readonly value: number };

/** The President's salary (3 U.S.C. 102), in cents a year; the expense allowance is not pay. */
export const PRESIDENT_PAY: CitedNode & { readonly value: 40_000_000 } = {
  value: 40_000_000,
  source_url: 'https://uscode.house.gov/us/usc/t3/s102/',
  quote:
    'The President shall receive in full for his services during the term for which he shall have been elected compensation in the aggregate amount of $400,000 a year',
  citation: '3 U.S.C. 102',
};

/**
 * The Vice President's salary in force, in cents a year: 3 U.S.C. 104 sets it by adjustment, and
 * the executive order adjusting rates of pay states the amount in its Schedule 6, printed in the
 * notes of 5 U.S.C. 5332.
 */
export const VICE_PRESIDENT_PAY: CitedNode & { readonly value: 29_230_000 } = {
  value: 29_230_000,
  source_url: 'https://uscode.house.gov/us/usc/t5/s5332/',
  quote:
    'Vice President and Members Of Congress (Effective on the first day of the first applicable pay period beginning on or after January 1, 2026) Vice President $292,300',
  citation: 'Executive Order 14368, Schedule 6 (3 U.S.C. 104)',
};

/** The pay of each office; null when no official page stating it has been read. */
export const PRESIDENCY_PAY: Readonly<
  Record<'us-president' | 'us-vice-president', PresidencyPay | null>
> = {
  'us-president': PRESIDENT_PAY,
  'us-vice-president': VICE_PRESIDENT_PAY,
};

/** The day of the election of the President and Vice President (3 U.S.C. 21), as last amended on 2022-12-29. */
export const PRESIDENTIAL_ELECTION_DAY: Citation = {
  citation: '3 U.S.C. 21(1)',
  sourceUrl: 'https://uscode.house.gov/us/usc/t3/s21/',
  quote:
    '"election day" means the Tuesday next after the first Monday in November, in every fourth year succeeding every election of a President and Vice President held in each State',
  validFrom: '2022-12-29',
  validTo: null,
};

/** The electors are appointed on election day (3 U.S.C. 1), as enacted on 2022-12-29. */
export const ELECTOR_APPOINTMENT_DAY: CitedNode & { readonly value: 'election_day' } = {
  value: 'election_day',
  source_url: 'https://uscode.house.gov/us/usc/t3/s1/',
  quote:
    'The electors of President and Vice President shall be appointed, in each State, on election day, in accordance with the laws of the State enacted prior to election day.',
  citation: '3 U.S.C. 1',
};

/** Each State's electors: its Senators and Representatives together (two Senators per State). */
export const ELECTORS_PER_STATE: CitedNode & { readonly value: 'senators_and_representatives' } = {
  value: 'senators_and_representatives',
  source_url: CONSTITUTION_TRANSCRIPT,
  quote:
    'Each State shall appoint, in such Manner as the Legislature thereof may direct, a Number of Electors, equal to the whole Number of Senators and Representatives to which the State may be entitled in the Congress',
  citation: 'U.S. Constitution, Article II, Section 1, Clause 2',
};

/**
 * The District of Columbia's electors: as many as a State of its population, never more than the
 * least populous State, which has three (one Representative and two Senators).
 */
export const DC_ELECTORS: CitedNode & { readonly value: 3 } = {
  value: 3,
  source_url: AMENDMENTS_11_27,
  quote:
    'A number of electors of President and Vice President equal to the whole number of Senators and Representatives in Congress to which the District would be entitled if it were a State, but in no event more than the least populous State',
  citation: 'U.S. Constitution, Amendment XXIII, Section 1',
};

/** The President and the Vice President are each elected by a majority of the electors appointed. */
export const ELECTORAL_MAJORITY: CitedNode & {
  readonly value: 'majority_of_electors_appointed';
} = {
  value: 'majority_of_electors_appointed',
  source_url: AMENDMENTS_11_27,
  quote:
    'The person having the greatest number of votes for President, shall be the President, if such number be a majority of the whole number of Electors appointed',
  citation: 'U.S. Constitution, Amendment XII',
};

/** Maine chooses one elector in each congressional district and two at large. */
export const MAINE_DISTRICT_ALLOCATION: CitedNode & { readonly value: 'district' } = {
  value: 'district',
  source_url: 'https://legislature.maine.gov/statutes/21-A/title21-Asec802.html',
  quote:
    'One presidential elector shall be chosen from each congressional district and 2 at large.',
  citation: 'Maine Revised Statutes, Title 21-A, Section 802',
};

/** Nebraska elects two electors statewide and one in each congressional district. */
export const NEBRASKA_DISTRICT_ALLOCATION: CitedNode & { readonly value: 'district' } = {
  value: 'district',
  source_url: 'https://nebraskalegislature.gov/laws/statutes.php?statute=32-1038',
  quote:
    'Receipt by the presidential electors of a party or a group of petitioners of the highest number of votes statewide shall constitute election of the two at-large presidential electors of that party or group of petitioners. Receipt by the presidential electors of a party or a group of petitioners of the highest number of votes in a congressional district shall constitute election of the congressional district presidential elector of that party or group of petitioners.',
  citation: 'Nebraska Revised Statutes, Section 32-1038',
};

/** The States that choose electors by congressional district; every other State and DC: statewide. */
export const DISTRICT_ALLOCATION: Readonly<Record<'ME' | 'NE', CitedNode>> = {
  ME: MAINE_DISTRICT_ALLOCATION,
  NE: NEBRASKA_DISTRICT_ALLOCATION,
};

export const PRESIDENCY_PATHS = {
  president_term: 'presidency.president_term',
  vice_president_term: 'presidency.vice_president_term',
  term_start: 'presidency.term_start',
  president_term_limit: 'presidency.president_term_limit',
  president_eligibility_0: 'presidency.president_eligibility.0',
  president_eligibility_1: 'presidency.president_eligibility.1',
  president_eligibility_2: 'presidency.president_eligibility.2',
  vice_president_eligibility_0: 'presidency.vice_president_eligibility.0',
  vice_president_eligibility_1: 'presidency.vice_president_eligibility.1',
  vice_president_eligibility_2: 'presidency.vice_president_eligibility.2',
  president_pay: 'presidency.president_pay',
  vice_president_pay: 'presidency.vice_president_pay',
  election_day: 'presidency.election_day',
  elector_appointment_day: 'presidency.elector_appointment_day',
  electors_per_state: 'presidency.electors_per_state',
  dc_electors: 'presidency.dc_electors',
  electoral_majority: 'presidency.electoral_majority',
  maine_allocation: 'presidency.maine_allocation',
  nebraska_allocation: 'presidency.nebraska_allocation',
} as const;

export type PresidencyMarkKey = keyof typeof PRESIDENCY_PATHS;
export type PresidencyMarks = { readonly [K in PresidencyMarkKey]: GroundedMark };

/** The marks of each office's eligibility items, in the constants' order. */
const ELIGIBILITY_MARKS = {
  'us-president': ['president_eligibility_0', 'president_eligibility_1', 'president_eligibility_2'],
  'us-vice-president': [
    'vice_president_eligibility_0',
    'vice_president_eligibility_1',
    'vice_president_eligibility_2',
  ],
} as const satisfies Readonly<Record<string, readonly PresidencyMarkKey[]>>;

/** An office's eligibility constants, each with the key of its grounding mark. */
function eligibilityItems(
  officeTypeId: 'us-president' | 'us-vice-president',
): readonly { key: PresidencyMarkKey; node: PresidencyEligibility }[] {
  const items =
    officeTypeId === 'us-president' ? PRESIDENT_ELIGIBILITY : VICE_PRESIDENT_ELIGIBILITY;
  const keys = ELIGIBILITY_MARKS[officeTypeId];
  return keys.map((key, index) => {
    const node = items[index];
    if (node === undefined) {
      throw new TypeError(`no eligibility constant for ${key}`);
    }
    return { key, node };
  });
}

/** A citation as the cited node the grounding reads. */
function citedOf(c: Citation): CitedNode {
  return { source_url: c.sourceUrl, quote: c.quote, citation: c.citation };
}

/** Every cited constant of this module with its mark key; a pay constant that is null is left out. */
export function presidencyCitedNodes(): readonly { key: PresidencyMarkKey; node: CitedNode }[] {
  const presidentPay = PRESIDENCY_PAY['us-president'];
  const vicePresidentPay = PRESIDENCY_PAY['us-vice-president'];
  return [
    { key: 'president_term', node: PRESIDENT_TERM },
    { key: 'vice_president_term', node: VICE_PRESIDENT_TERM },
    { key: 'term_start', node: PRESIDENTIAL_TERM_START },
    { key: 'president_term_limit', node: PRESIDENT_TERM_LIMIT },
    ...eligibilityItems('us-president'),
    ...eligibilityItems('us-vice-president'),
    ...(presidentPay === null ? [] : [{ key: 'president_pay' as const, node: presidentPay }]),
    ...(vicePresidentPay === null
      ? []
      : [{ key: 'vice_president_pay' as const, node: vicePresidentPay }]),
    { key: 'election_day', node: citedOf(PRESIDENTIAL_ELECTION_DAY) },
    { key: 'elector_appointment_day', node: ELECTOR_APPOINTMENT_DAY },
    { key: 'electors_per_state', node: ELECTORS_PER_STATE },
    { key: 'dc_electors', node: DC_ELECTORS },
    { key: 'electoral_majority', node: ELECTORAL_MAJORITY },
    { key: 'maine_allocation', node: MAINE_DISTRICT_ALLOCATION },
    { key: 'nebraska_allocation', node: NEBRASKA_DISTRICT_ALLOCATION },
  ];
}

const grounded = new WeakMap<RunContext, Promise<PresidencyMarks>>();

const UNCHECKED: GroundedMark = {
  grounded: false,
  checked_at: null,
  text_sha256: null,
  reason: 'fetch_error',
};

/**
 * Grounds every quote of this module against its page once per run (memoised by the run's
 * context), like `groundFederalTerms`. A page that cannot be fetched leaves its quotes ungrounded,
 * never a failure.
 */
export function groundPresidency(ctx: RunContext): Promise<PresidencyMarks> {
  let marks = grounded.get(ctx);
  if (marks === undefined) {
    marks = (async () => {
      const result = await groundCited(
        ctx,
        presidencyCitedNodes().map(({ key, node }) => ({ path: PRESIDENCY_PATHS[key], node })),
        { state: null, previous: null },
      );
      const out = {} as Record<PresidencyMarkKey, GroundedMark>; // filled for every key below
      for (const [key, path] of Object.entries(PRESIDENCY_PATHS)) {
        out[key as PresidencyMarkKey] = result[path] ?? UNCHECKED; // Object.entries widens the key
      }
      return out;
    })();
    grounded.set(ctx, marks);
  }
  return marks;
}

/**
 * The eligibility of the President or the Vice President from its constants: each item medium when
 * its quote is grounded, low otherwise (PIPE-known-bodies step 4b).
 */
export function presidencyEligibility(
  officeTypeId: 'us-president' | 'us-vice-president',
  marks: PresidencyMarks,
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
