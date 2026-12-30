import {
  nameKey,
  namesShareKey,
  type BJurisdiction,
  type BOffice,
  type BResult,
} from '@citizenrun/shared';
import {
  AR_COUNTY_TERM_END,
  arCounties,
  arOfficer,
  arPeriod,
  arQuote,
} from '../../sources/state-local-rosters/ar.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import {
  evaluateLocalTermHold,
  evaluateRosterTurnover,
  isDirectoryListRefreshedAfter,
  isRosterReadKept,
  matchCertifiedWinnerForTermEnd,
  normalizeTermEndIso,
  type CertifiedWinnersByOffice,
  type LocalTermHoldResult,
} from './roster-retention.ts';
import type { DirectoryHolder } from './state.ts';

/** Arkansas statutory handover date for county and municipal terms elected in 2026. */
export const AR_NEW_TERM_START = '2027-01-01';

/** Arkansas municipal 2026 term end and post-handover hold ceiling for undated council pages. */
export const AR_MUNICIPAL_TERM_END = '2026-12-31';
export const AR_MUNICIPAL_HOLD_UNTIL = '2027-03-15';

export type ArPersonName = {
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
};

export type ArCertified2026CountyBallot = {
  /** Certified 2026 winners (Nov majority general/runoff, or Mar majority primary with no Nov contest) by office slug. */
  readonly winnersByOffice: ReadonlyMap<string, readonly ArPersonName[]>;
  /** Certified 2026 defeated candidates by office slug. */
  readonly losersByOffice: ReadonlyMap<string, readonly ArPersonName[]>;
  /** Certified 2024 winners by office slug, when present, to confirm a 2026 winner is new to the post. */
  readonly priorWinnersByOffice: ReadonlyMap<string, readonly ArPersonName[]>;
};

export type ArCountyRolloverRow = {
  readonly countyUnitKey: string;
  readonly officeSlug: string;
  readonly officeFamily: 'quorum_court' | 'county_officer';
  readonly holder: ArPersonName;
  readonly firstSeenOn: string | null;
  readonly asOf: string | null;
  readonly readOn: string;
};

export type ArMunicipalNov2026Ballot = {
  readonly winnersByOffice: ReadonlyMap<string, readonly ArPersonName[]>;
  readonly winnersByUnit: ReadonlyMap<string, readonly ArPersonName[]>;
  readonly losersByOffice: ReadonlyMap<string, readonly ArPersonName[]>;
  readonly losersByUnit: ReadonlyMap<string, readonly ArPersonName[]>;
};

const normToken = (value: string): string =>
  value
    .toLowerCase()
    .replaceAll('\u2019', "'")
    .replace(/[^a-z0-9]/gu, '')
    .trim();

/**
 * Strict full-name agreement between an Arkansas roster/page holder and an election candidate.
 * Never matches on surname alone (protecting counties where two Justices of the Peace share a
 * surname across different districts) and rejects conflicting suffixes or middle names.
 */
export function arPersonNameAgrees(a: ArPersonName, b: ArPersonName): boolean {
  if (a.first === null || a.last === null || b.first === null || b.last === null) {
    return false;
  }
  if (!namesShareKey(a, b)) return false;
  if (a.suffix !== null && b.suffix !== null) {
    if (normToken(a.suffix) !== normToken(b.suffix)) return false;
  }
  if (a.middle !== null && b.middle !== null) {
    const am = normToken(a.middle);
    const bm = normToken(b.middle);
    if (am !== '' && bm !== '' && am !== bm) {
      const initialMatches = (am.length === 1 || bm.length === 1) && am[0] === bm[0];
      if (!initialMatches) return false;
    }
  }
  return true;
}

function parseCandidateName(raw: string): ArPersonName | null {
  const parsed = holderName(raw);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return {
    first: parsed.first,
    middle: parsed.middle,
    last: parsed.last,
    suffix: parsed.suffix,
  };
}

function appendUniqueName(map: Map<string, ArPersonName[]>, key: string, name: ArPersonName): void {
  let list = map.get(key);
  if (list === undefined) {
    list = [];
    map.set(key, list);
  }
  if (!list.some((existing) => arPersonNameAgrees(existing, name))) {
    list.push(name);
  }
}

type ArResultRow = Pick<
  BResult,
  'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates' | 'total_votes'
>;

function hasStrictMajority(result: ArResultRow, votes: number): boolean {
  const candidates = result.candidates ?? [];
  const total = result.total_votes ?? candidates.reduce((sum, c) => sum + c.votes, 0);
  return total > 0 && votes * 2 > total;
}

function hasArkansasMunicipalWinThreshold(result: ArResultRow, topVotes: number): boolean {
  const candidates = result.candidates ?? [];
  const total = result.total_votes ?? candidates.reduce((sum, c) => sum + c.votes, 0);
  if (total <= 0) return false;
  if (topVotes * 2 > total) return true;
  const runnerUpVotes = candidates
    .filter((c) => !c.winner)
    .reduce((max, c) => Math.max(max, c.votes), 0);
  return topVotes * 5 >= total * 2 && (topVotes - runnerUpVotes) * 5 >= total;
}

/**
 * Indexes certified 2026 Arkansas county election outcomes (and any 2024 certified winners) by
 * office slug so county directory pages can be promoted to the 2027+ term only when a known 2026
 * winner stands in the exact right post.
 *
 * - November 2026 general results require a strict majority (>50% of votes cast, Ark. Code
 *   § 7-5-106); a December general runoff settles contests without a November majority.
 * - March 2026 primary / primary runoff winners count only for offices that had no November 2026
 *   general contest.
 */
export function arCertified2026CountyBallot(
  results: readonly ArResultRow[],
): ArCertified2026CountyBallot {
  const winnersByOffice = new Map<string, ArPersonName[]>();
  const losersByOffice = new Map<string, ArPersonName[]>();
  const priorWinnersByOffice = new Map<string, ArPersonName[]>();
  const officesWithNov2026General = new Set<string>();

  for (const result of results) {
    if (!result.certified || result.candidates === null) continue;
    if (
      result.election_date >= '2026-11-01' &&
      result.election_date < '2027-01-01' &&
      (result.kind === 'general' || result.kind === 'general_runoff')
    ) {
      officesWithNov2026General.add(result.office_key);
    }
    if (
      result.election_date >= '2024-11-01' &&
      result.election_date < '2025-01-01' &&
      (result.kind === 'general' || result.kind === 'general_runoff')
    ) {
      for (const candidate of result.candidates) {
        if (!candidate.winner) continue;
        const parsed = parseCandidateName(candidate.name);
        if (parsed !== null) appendUniqueName(priorWinnersByOffice, result.office_key, parsed);
      }
    }
  }

  for (const result of results) {
    if (!result.certified || result.candidates === null) continue;
    const isNov2026General =
      result.election_date >= '2026-11-01' &&
      result.election_date < '2027-01-01' &&
      (result.kind === 'general' || result.kind === 'general_runoff');
    const isMar2026Primary =
      result.election_date >= '2026-03-01' &&
      result.election_date < '2026-06-01' &&
      (result.kind === 'primary' || result.kind === 'primary_runoff') &&
      !officesWithNov2026General.has(result.office_key);

    if (!isNov2026General && !isMar2026Primary) continue;

    const declaredWinners = result.candidates.filter((c) => c.winner);
    if (declaredWinners.length !== 1) continue;
    const top = declaredWinners[0];
    if (top === undefined) continue;
    // General and primary contests in Arkansas require a strict majority (>50%) to win outright;
    // a general_runoff or primary_runoff already resolves the runoff.
    const decidedOutright =
      result.kind === 'general_runoff' ||
      result.kind === 'primary_runoff' ||
      hasStrictMajority(result, top.votes);
    if (!decidedOutright) continue;

    const winnerName = parseCandidateName(top.name);
    if (winnerName !== null) {
      appendUniqueName(winnersByOffice, result.office_key, winnerName);
    }
    for (const candidate of result.candidates) {
      if (candidate.winner) continue;
      const loserName = parseCandidateName(candidate.name);
      if (loserName !== null) {
        appendUniqueName(losersByOffice, result.office_key, loserName);
      }
    }
  }

  return { winnersByOffice, losersByOffice, priorWinnersByOffice };
}

/**
 * Determines which Arkansas counties' AAC county pages have rolled over to the 2027+ term.
 *
 * A county page is taken as new on `today > 2026-12-31` ONLY when:
 * 1. Zero offices on that county page conflict with a known certified 2026 winner (e.g. a seat
 *    still displaying a defeated incumbent blocks rollover for the entire page); AND
 * 2. At least one office on that county page shows a known certified 2026 winner (matched on full
 *    name in the exact right office/district) who was NOT in that post before 2027-01-01 — proved
 *    either by differing from a certified 2024 winner for that office, OR by appearing after
 *    2026-12-31 on a county whose same office family (`county_officer` or `quorum_court`) already
 *    had pre-turnover history on or before 2026-12-31.
 */
export function evaluateArCountyPageRollover(input: {
  readonly today: string;
  readonly rows: readonly ArCountyRolloverRow[];
  readonly ballot2026: ArCertified2026CountyBallot | undefined;
}): ReadonlySet<string> {
  const confirmed = new Set<string>();
  if (input.today <= AR_COUNTY_TERM_END || input.ballot2026 === undefined) return confirmed;
  const { winnersByOffice, priorWinnersByOffice } = input.ballot2026;
  if (winnersByOffice.size === 0) return confirmed;

  const byCounty = new Map<string, ArCountyRolloverRow[]>();
  for (const row of input.rows) {
    let list = byCounty.get(row.countyUnitKey);
    if (list === undefined) {
      list = [];
      byCounty.set(row.countyUnitKey, list);
    }
    list.push(row);
  }

  for (const [countyKey, countyRows] of byCounty) {
    const familyHasPreTurnover = new Set<'quorum_court' | 'county_officer'>();
    for (const row of countyRows) {
      const observedOn = row.firstSeenOn ?? row.asOf ?? row.readOn;
      if (observedOn <= AR_COUNTY_TERM_END) {
        familyHasPreTurnover.add(row.officeFamily);
      }
    }

    let hasConflict = false;
    let hasConfirmedNewWinner = false;

    for (const row of countyRows) {
      const winners = winnersByOffice.get(row.officeSlug);
      if (winners === undefined || winners.length === 0) continue;

      const matchedWinner = winners.find((winner) => arPersonNameAgrees(row.holder, winner));
      if (matchedWinner === undefined) {
        hasConflict = true;
        break;
      }

      const observedOn = row.firstSeenOn ?? row.asOf ?? row.readOn;
      const priorWinners = priorWinnersByOffice.get(row.officeSlug);
      const provedNewVs2024 =
        priorWinners !== undefined &&
        priorWinners.length > 0 &&
        !priorWinners.some((prior) => arPersonNameAgrees(matchedWinner, prior));
      const provedNewVsPreTurnover =
        familyHasPreTurnover.has(row.officeFamily) && observedOn > AR_COUNTY_TERM_END;

      if (provedNewVs2024 || provedNewVsPreTurnover) {
        hasConfirmedNewWinner = true;
      }
    }

    if (!hasConflict && hasConfirmedNewWinner) {
      confirmed.add(countyKey);
    }
  }

  return confirmed;
}

/**
 * Evaluates a single Arkansas county directory row against the 2026-12-31 term boundary and the
 * county-page rollover decision:
 * - Before 2027-01-01: current.
 * - County page confirmed new by a known 2026 winner: current (even for re-elected incumbents).
 * - Unconfirmed county page: pre-turnover rows (`observedOn <= 2026-12-31`) stay held for 60 days
 *   with `termEndedOn: '2026-12-31'` and expire on 2027-03-02; newly observed post-turnover rows
 *   without a known winner are rejected when `requireKnownWinner` is true so old pages never go up
 *   as the new court and never replace a sitting name.
 */
export function arCountyRowTurnoverDecision(input: {
  readonly today: string;
  readonly observedOn: string;
  readonly countyConfirmedNew: boolean;
  readonly requireKnownWinner: boolean;
}): LocalTermHoldResult {
  if (input.today <= AR_COUNTY_TERM_END) return { status: 'current' };
  if (input.countyConfirmedNew) return { status: 'current' };
  if (input.observedOn <= AR_COUNTY_TERM_END) {
    return evaluateLocalTermHold(AR_COUNTY_TERM_END, input.today);
  }
  return input.requireKnownWinner ? { status: 'expired' } : { status: 'current' };
}

/**
 * Indexes certified November 2026 Arkansas municipal election winners and losers by office slug
 * and by municipal unit key. Respects Arkansas's municipal runoff threshold (strict majority, or
 * >=40% with >=20-point lead over second place; Ark. Code § 7-5-106).
 */
export function arMunicipalNov2026BallotOutcomes(
  results: readonly ArResultRow[],
  refBySlug: ReadonlyMap<string, Pick<OfficeRefRow, 'jurisdiction_key' | 'office_type_id'>>,
): ArMunicipalNov2026Ballot {
  const winnersByOffice = new Map<string, ArPersonName[]>();
  const winnersByUnit = new Map<string, ArPersonName[]>();
  const losersByOffice = new Map<string, ArPersonName[]>();
  const losersByUnit = new Map<string, ArPersonName[]>();

  for (const result of results) {
    if (!result.certified || result.candidates === null) continue;
    if (
      result.election_date < '2026-11-01' ||
      result.election_date >= '2027-01-01' ||
      (result.kind !== 'general' && result.kind !== 'general_runoff')
    ) {
      continue;
    }
    const ref = refBySlug.get(result.office_key);
    if (ref === undefined) continue;
    if (ref.office_type_id !== 'city-council' && ref.office_type_id !== 'mayor') continue;

    const declaredWinners = result.candidates.filter((c) => c.winner);
    const top = declaredWinners.length === 1 ? declaredWinners[0] : undefined;

    if (
      top !== undefined &&
      (result.kind === 'general_runoff' || hasArkansasMunicipalWinThreshold(result, top.votes))
    ) {
      const winnerName = parseCandidateName(top.name);
      if (winnerName !== null) {
        appendUniqueName(winnersByOffice, result.office_key, winnerName);
        appendUniqueName(winnersByUnit, ref.jurisdiction_key, winnerName);
      }
      for (const candidate of result.candidates) {
        if (candidate.winner) continue;
        const loserName = parseCandidateName(candidate.name);
        if (loserName !== null) {
          appendUniqueName(losersByOffice, result.office_key, loserName);
          appendUniqueName(losersByUnit, ref.jurisdiction_key, loserName);
        }
      }
    } else if (result.kind === 'general' && result.candidates.length > 2) {
      // In a multi-candidate race heading to a runoff, candidates outside the top two are
      // definitively eliminated and cannot be carried forward as sitting incumbents.
      const sorted = [...result.candidates].sort((a, b) => b.votes - a.votes);
      const secondVotes = sorted[1]?.votes ?? 0;
      for (const candidate of sorted.slice(2)) {
        if (candidate.votes >= secondVotes) continue;
        const loserName = parseCandidateName(candidate.name);
        if (loserName !== null) {
          appendUniqueName(losersByOffice, result.office_key, loserName);
          appendUniqueName(losersByUnit, ref.jurisdiction_key, loserName);
        }
      }
    }
  }

  return { winnersByOffice, winnersByUnit, losersByOffice, losersByUnit };
}

export type ArMunicipalTurnoverDecision =
  | { readonly status: 'current' }
  | { readonly status: 'held'; readonly termEndedOn: string }
  | {
      readonly status: 'drop';
      readonly reason:
        | 'future_term_start'
        | 'printed_term_ended'
        | 'lost_election'
        | 'replaced_by_winner'
        | 'hold_expired';
    };

/**
 * Arkansas municipal council & mayor rollover rule across January 1, 2027:
 * - Never seats a member whose printed start date is in the future relative to `today`.
 * - Ends any member whose page explicitly prints a term ending before `today` (e.g. `2026`).
 * - Ends any member who lost on the certified November 2026 ballot.
 * - Keeps members whose printed term runs to `2028` or later (unless they lost in 2026).
 * - Keeps members who won on the certified November 2026 ballot as current.
 * - For single-seat offices (`seats === 1`, e.g. mayor or single-seat ward seat), ends an
 *   unupdated pre-2027 holder when a different certified November 2026 winner exists for that seat.
 * - For council members (and mayors) NOT on the November 2026 ballot on an undated page (unopposed
 *   Arkansas council members do not appear on the ballot, and many seats hold 4-year terms to 2028):
 *   NEVER drops them on January 1! Keeps them current if the page updated on/after 2027-01-01, or
 *   keeps them with their original check date and `termEndedOn: '2026-12-31'` until 2027-03-15.
 */
export function evaluateArkansasMunicipalHolding(input: {
  readonly today: string;
  readonly officeSlug: string;
  readonly unitKey: string;
  readonly officeSeats: number;
  readonly holder: ArPersonName;
  readonly since: string | null;
  readonly termEnd: string | null;
  readonly pageUpdatedAfterTurnover?: boolean | undefined;
  readonly ballot?: ArMunicipalNov2026Ballot | undefined;
}): ArMunicipalTurnoverDecision {
  const { today, officeSlug, officeSeats, holder, since, termEnd, ballot } = input;
  if (since !== null && since !== '' && since > today.slice(0, since.length)) {
    return { status: 'drop', reason: 'future_term_start' };
  }

  const endedOn = termEnd !== null && termEnd !== '' ? normalizeTermEndIso(termEnd) : null;
  if (endedOn !== null && endedOn < today) {
    return { status: 'drop', reason: 'printed_term_ended' };
  }

  if (today <= AR_MUNICIPAL_TERM_END) {
    return { status: 'current' };
  }

  if (endedOn !== null && endedOn >= today) {
    return { status: 'current' };
  }

  const officeWinners = ballot?.winnersByOffice.get(officeSlug) ?? [];
  const officeLosers = ballot?.losersByOffice.get(officeSlug) ?? [];

  const wonOffice = officeWinners.some((w) => arPersonNameAgrees(holder, w));
  const lostOffice = !wonOffice && officeLosers.some((l) => arPersonNameAgrees(holder, l));

  if (lostOffice) {
    return { status: 'drop', reason: 'lost_election' };
  }

  if (wonOffice) {
    return { status: 'current' };
  }

  if (officeSeats === 1 && officeWinners.length > 0 && input.pageUpdatedAfterTurnover !== true) {
    return { status: 'drop', reason: 'replaced_by_winner' };
  }

  if (input.pageUpdatedAfterTurnover === true) {
    return { status: 'current' };
  }

  if (today <= AR_MUNICIPAL_HOLD_UNTIL) {
    return { status: 'held', termEndedOn: AR_MUNICIPAL_TERM_END };
  }

  return { status: 'drop', reason: 'hold_expired' };
}

const sources = new Map(arCounties.map((s) => [s.key, s]));
const roles = new Map([
  ['County Judge', { suffix: 'Judge', template: 'county-judge', type: 'county-executive' }],
  [
    'County Circuit Clerk',
    { suffix: 'Circuit Clerk', template: 'circuit-clerk', type: 'county-row-other' },
  ],
]);
export function arkansasSeats(input: {
  readonly today: string;
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly certifiedWinners?: CertifiedWinnersByOffice;
  readonly editionChangedOn?: Readonly<Record<string, string>>;
}) {
  const result = new Map<DirectoryHolder, { unit: string; slug: string }>();
  if (!input.refs || !input.records || !arPeriod(input.today)) return result;
  const units = new Map<string, string | null>();
  for (const unit of input.units) {
    if (unit.state === 'AR' && unit.kind === 'county' && unit.census_active === true)
      units.set(unit.name, units.has(unit.name) ? null : unit.source_key);
  }
  const refs = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    if (!ref.template_key || ref.jurisdiction_kind !== 'county') continue;
    const id = ref.jurisdiction_key + '|' + ref.template_key;
    refs.set(id, refs.has(id) ? null : ref);
  }
  const unique = new Map<string, DirectoryHolder | null>();
  const arRows: DirectoryHolder[] = [];
  for (const r of input.rows) {
    if (!sources.has(r.directory) || !r.office_title) continue;
    arRows.push(r);
    const id = r.directory + '|' + r.office_title;
    unique.set(id, unique.has(id) ? null : r);
  }
  let latestEditionChanged: string | undefined;
  if (input.editionChangedOn !== undefined) {
    for (const [key, day] of Object.entries(input.editionChangedOn)) {
      if (sources.has(key) && (latestEditionChanged === undefined || day > latestEditionChanged)) {
        latestEditionChanged = day;
      }
    }
  }
  const listRefreshedAfterTermEnd = isDirectoryListRefreshedAfter({
    termEnd: AR_COUNTY_TERM_END,
    today: input.today,
    rows: arRows,
    editionChangedOn: latestEditionChanged,
  });
  for (const row of unique.values()) {
    if (!row?.name || !row.office_title) continue;
    const source = sources.get(row.directory);
    const title = row.office_title;
    if (
      !source ||
      row.unit_kind !== 'county' ||
      row.unit_name !== source.county ||
      row.source_url !== source.url ||
      row.quote !== arQuote(row.unit_name, title, row.name) ||
      row.term_start !== null ||
      row.term_end !== null ||
      row.saved_at !== undefined ||
      row.as_of !== undefined ||
      row.seat !== null ||
      !arPeriod(row.read_on) ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const h = arOfficer(row.name);
    if (
      !h ||
      h.first !== row.first ||
      h.last !== row.last ||
      h.middle !== row.middle ||
      h.suffix !== row.suffix
    )
      continue;
    const unit = units.get(source.county),
      role = roles.get(title);
    if (!unit || !role) continue;
    const ref = refs.get(unit + '|' + role.template);
    const boundary = 'tiger:county:' + source.fips;
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.office_type_id !== role.type ||
      ref.county_geoid !== source.fips ||
      ref.district_key !== boundary ||
      ref.seats !== 1
    )
      continue;
    const office = input.records.get(ref.slug);
    if (
      !office ||
      office.placeholder ||
      office.title !== source.county + ' ' + role.suffix ||
      office.district_key !== boundary
    )
      continue;
    const certMatch = matchCertifiedWinnerForTermEnd({
      officeKey: ref.slug,
      termEnd: AR_COUNTY_TERM_END,
      holder: { first: row.first, middle: row.middle, last: row.last, suffix: row.suffix },
      certifiedWinners: input.certifiedWinners,
    });
    if (
      evaluateRosterTurnover({
        termEnd: AR_COUNTY_TERM_END,
        today: input.today,
        firstSeenOn: row.first_seen_on ?? null,
        readOn: row.read_on,
        confirmedByResult: certMatch === 'confirmed',
        contradictedByResult: certMatch === 'contradicted',
        listRefreshedAfterTermEnd,
      }).status === 'expired'
    )
      continue;
    result.set(row, { unit, slug: ref.slug });
  }
  return result;
}

export type ArMunicipalCarryoverDecision =
  | {
      readonly action: 'keep';
      readonly reason: 'printed_term_future' | 'unopposed_or_not_on_ballot';
    }
  | {
      readonly action: 'end';
      readonly reason: 'lost_election' | 'printed_term_ended';
      readonly endedOn: string;
    };

/**
 * Evaluates whether an Arkansas municipal council member or mayor carries over across the
 * January 1 turnover:
 * - Keeps any holder whose printed `termEnd` is after `today` (even if they lost an election for
 *   a different office such as mayor).
 * - Ends a holder whose page prints a `2026` term end (`termEnd <= '2026-12-31'`) once `today`
 *   passes `termEnd`.
 * - Ends a holder ONLY if they lost an election for THAT SAME OFFICE (`sameOfficeLosers` keyed to
 *   the same `officeSlug` only, never losers of another city office).
 * - Keeps a holder not on the ballot: unopposed Arkansas council members do not appear on the
 *   ballot, so absence from a ballot never ends their seat.
 */
export function evaluateArMunicipalCarryover(input: {
  readonly officeSlug: string;
  readonly holderFirst: string | null;
  readonly holderLast: string | null;
  readonly printedTermEnd: string | null;
  readonly today: string;
  readonly losersByOfficeSlug: ReadonlyMap<string, ReadonlySet<string>>;
}): ArMunicipalCarryoverDecision {
  if (input.printedTermEnd !== null && input.printedTermEnd > input.today) {
    return { action: 'keep', reason: 'printed_term_future' };
  }
  if (
    input.printedTermEnd !== null &&
    input.printedTermEnd <= AR_COUNTY_TERM_END &&
    input.today > input.printedTermEnd
  ) {
    return { action: 'end', reason: 'printed_term_ended', endedOn: input.printedTermEnd };
  }
  const holderKey = nameKey(input.holderFirst, input.holderLast);
  const sameOfficeLosers = input.losersByOfficeSlug.get(input.officeSlug);
  if (
    input.today > AR_COUNTY_TERM_END &&
    holderKey !== null &&
    sameOfficeLosers?.has(holderKey) === true
  ) {
    return { action: 'end', reason: 'lost_election', endedOn: AR_COUNTY_TERM_END };
  }
  return { action: 'keep', reason: 'unopposed_or_not_on_ballot' };
}
