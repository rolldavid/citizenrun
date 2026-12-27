// The FEC contest map (PIPE-adapter-fec, P8-51): a row's office codes and the cycle of its file to an
// office slug and an election. The file has no office text, so the codes are read as written.
import { novemberElectionDay } from '@citizenrun/rules';
import type { ElectionKind } from '@citizenrun/shared';
import type { ContestElection, ContestOffice, ParseContext } from '../../types.ts';

export type FecOfficeInput = {
  readonly kind: 'H' | 'S';
  readonly state: string;
  readonly district: string;
  readonly cycle: number;
  readonly party: string | null;
};

export type FecContest = {
  officeSlug: string | null;
  electionDate: string;
  electionKind: ElectionKind;
  party: string | null;
};

const TWO_DIGITS = /^\d{2}$/u;

function byDateThenKey(a: ContestElection, b: ContestElection): number {
  if (a.date !== b.date) {
    return a.date < b.date ? -1 : 1;
  }
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

function inYear(election: ContestElection, year: number): boolean {
  return election.date.slice(0, 4) === String(year);
}

/** The state's offices of one federal type. */
function officesOf(
  parse: ParseContext,
  type: 'us-house' | 'us-senate',
  state: string,
): ContestOffice[] {
  const jurisdiction = `state:${state}`;
  return parse.offices.filter(
    (office) => office.officeTypeId === type && office.jurisdictionKey === jurisdiction,
  );
}

/** `H`: the office whose district key ends with the two-digit district; else the state's only House office (at large, the delegate seat). */
function houseOffice(input: FecOfficeInput, parse: ParseContext): ContestOffice | null {
  const offices = officesOf(parse, 'us-house', input.state);
  const district = input.district.trim();
  if (TWO_DIGITS.test(district) && district !== '00') {
    const matches = offices.filter((office) => office.districtKey.endsWith(district));
    if (matches.length === 1) {
      return matches[0] ?? null;
    }
    if (matches.length > 1) {
      return null;
    }
  }
  return offices.length === 1 ? (offices[0] ?? null) : null;
}

/** `S`: the state's Senate office with a general election in the cycle year, when exactly one has one. */
function senateOffice(input: FecOfficeInput, parse: ParseContext): ContestOffice | null {
  const matches = officesOf(parse, 'us-senate', input.state).filter((office) =>
    parse.elections.some(
      (election) =>
        election.officeSlug === office.slug &&
        election.kind === 'general' &&
        inYear(election, input.cycle),
    ),
  );
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/**
 * The office hint and election of one FEC row. With an office: its earliest primary of the cycle year
 * with the row's party, or its earliest primary with no party (top-two, nonpartisan), else its general
 * of the cycle year.
 * Without an office, or with no such election: the federal general date of the cycle, kind general,
 * party null, so the matcher can still place the row or queue it.
 */
export function resolveFecOffice(input: FecOfficeInput, parse: ParseContext): FecContest {
  const office = input.kind === 'H' ? houseOffice(input, parse) : senateOffice(input, parse);
  return fecContestOf(office?.slug ?? null, input, parse.elections);
}

/**
 * The election of one FEC row whose office is `officeSlug` (null when none was placed), from
 * `elections`: as `resolveFecOffice` describes it.
 */
export function fecContestOf(
  officeSlug: string | null,
  input: Pick<FecOfficeInput, 'cycle' | 'party'>,
  all: readonly ContestElection[],
): FecContest {
  const fallback: FecContest = {
    officeSlug,
    electionDate: novemberElectionDay(input.cycle),
    electionKind: 'general',
    party: null,
  };
  if (officeSlug === null) {
    return fallback;
  }
  const elections = all
    .filter((election) => election.officeSlug === officeSlug && inYear(election, input.cycle))
    .sort(byDateThenKey);
  const primaries = elections.filter((election) => election.kind === 'primary');
  const open = primaries.find((election) => election.party === null);
  const partyPrimary =
    input.party === null ? undefined : primaries.find((election) => election.party === input.party);
  const general = elections.find((election) => election.kind === 'general');
  const chosen = partyPrimary ?? open ?? general;
  if (chosen === undefined) {
    return fallback;
  }
  return {
    officeSlug,
    electionDate: chosen.date,
    electionKind: chosen.kind,
    party: chosen.party,
  };
}

function chooseSpecialElection(
  elections: readonly ContestElection[],
  party: string | null,
): ContestElection | null {
  const primaries = elections.filter((election) => election.kind === 'primary');
  const partyPrimary =
    party === null ? undefined : primaries.find((election) => election.party === party);
  const openPrimary = primaries.find((election) => election.party === null);
  const specials = elections.filter((election) => election.kind === 'special');
  const partySpecial =
    party === null ? undefined : specials.find((election) => election.party === party);
  const openSpecial = specials.find((election) => election.party === null);
  return partyPrimary ?? openPrimary ?? partySpecial ?? openSpecial ?? elections[0] ?? null;
}

/**
 * The office hint and election of an odd-year Congressional special election filing (e.g. a 2027
 * Form 2 during the 2028 cycle). Returns null unless `parse.elections` holds a dated election for
 * that office in `input.cycle`, so an odd-year typo on a regular cycle filing never invents a
 * nonexistent election.
 */
export function resolveFecSpecialOffice(
  input: FecOfficeInput,
  parse: ParseContext,
): FecContest | null {
  let office: ContestOffice | null;
  if (input.kind === 'H') {
    office = houseOffice(input, parse);
  } else {
    const matches = officesOf(parse, 'us-senate', input.state).filter((candidate) =>
      parse.elections.some(
        (election) => election.officeSlug === candidate.slug && inYear(election, input.cycle),
      ),
    );
    office = matches.length === 1 ? (matches[0] ?? null) : null;
  }
  if (office === null) {
    return null;
  }
  const elections = parse.elections
    .filter((election) => election.officeSlug === office.slug && inYear(election, input.cycle))
    .sort(byDateThenKey);
  const chosen = chooseSpecialElection(elections, input.party);
  if (chosen === null) {
    return null;
  }
  return {
    officeSlug: office.slug,
    electionDate: chosen.date,
    electionKind: chosen.kind,
    party: chosen.party,
  };
}
