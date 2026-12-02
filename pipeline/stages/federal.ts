// The terms of the U.S. House and Senate, each cited to the Constitution and grounded like a
// template quote (PIPE-known-bodies), the Senate classes' election years, the days of the regular
// federal general elections (D-940) and the pay of a Member of Congress.
import { novemberElectionDay } from '@citizenrun/rules';
import type { Citation } from '@citizenrun/rules';
import type { RunContext } from '../lib/runner.ts';
import type { CitedNode } from '../templates/cited.ts';
import { groundCited } from '../templates/ground.ts';
import type { GroundedMark } from '../templates/ground.ts';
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

export const SENATE_TERM: CitedNode & { readonly value: 6 } = {
  value: 6,
  source_url: 'https://www.archives.gov/founding-docs/amendments-11-27',
  quote:
    'The Senate of the United States shall be composed of two Senators from each State, elected by the people thereof, for six years',
  citation: 'U.S. Constitution, Amendment XVII',
};

/**
 * A year of each Senate class's regular election; each class is elected again every six years.
 * U.S. Constitution, Article I, Section 3 divides the Senate into three classes elected in turn.
 */
export const SENATE_CLASS_FIRST = { 1: 2024, 2: 2026, 3: 2028 } as const;

/** The day of every regular election of the House (2 U.S.C. 7), as last amended on 1934-06-05. */
export const HOUSE_ELECTION_DAY: Citation = {
  citation: '2 U.S.C. 7',
  sourceUrl: 'https://uscode.house.gov/us/usc/t2/s7/',
  quote:
    'The Tuesday next after the 1st Monday in November, in every even numbered year, is established as the day for the election, in each of the States and Territories of the United States, of Representatives and Delegates to the Congress commencing on the 3d day of January next thereafter.',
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
export const CONGRESS_PAY_AS_OF = '2026-12-02';

export type CongressPay = CitedNode & { readonly value: number };

/** The annual salary of a Senator who holds no leadership post, in cents. */
export const CONGRESS_PAY_SENATE: CitedNode & { readonly value: 17_400_000 } = {
  value: 17_400_000,
  source_url: 'https://www.senate.gov/senators/SenateSalariesSince1789.htm',
  quote: '$174,000 per annum',
  citation: 'U.S. Senate, Senate Salaries since 1789',
};

/**
 * The pay of each chamber's rank-and-file Members. The House has no constant until an official page
 * stating a Representative's salary has been read (OI-local-fetches), so its offices keep no pay.
 */
export const CONGRESS_PAY: Readonly<Record<'us-house' | 'us-senate', CongressPay | null>> = {
  'us-house': null,
  'us-senate': CONGRESS_PAY_SENATE,
};

export const FEDERAL_PATHS = {
  house: 'federal.house_term',
  senate: 'federal.senate_term',
  house_election_day: 'federal.house_election_day',
  senate_election_day: 'federal.senate_election_day',
  house_pay: 'federal.house_pay',
  senate_pay: 'federal.senate_pay',
} as const;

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
 * Grounds every federal quote against its page once per run: the two terms, the two election
 * days and each defined pay constant. A page that cannot be fetched (the Archives is a `crawl`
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
        ],
        { state: null, previous: null },
      );
      return {
        house: result[FEDERAL_PATHS.house] ?? UNCHECKED,
        senate: result[FEDERAL_PATHS.senate] ?? UNCHECKED,
        house_election_day: result[FEDERAL_PATHS.house_election_day] ?? UNCHECKED,
        senate_election_day: result[FEDERAL_PATHS.senate_election_day] ?? UNCHECKED,
        house_pay: result[FEDERAL_PATHS.house_pay] ?? UNCHECKED,
        senate_pay: result[FEDERAL_PATHS.senate_pay] ?? UNCHECKED,
      };
    })();
    grounded.set(ctx, marks);
  }
  return marks;
}

export type FederalOffice = {
  readonly officeTypeId: 'us-house' | 'us-senate';
  readonly senateClass: 1 | 2 | 3 | null;
};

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
    return { officeTypeId: 'us-house', senateClass: null };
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
    return year % 2 === 0;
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
    dateCitation: office.officeTypeId === 'us-house' ? HOUSE_ELECTION_DAY : SENATE_ELECTION_DAY,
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
