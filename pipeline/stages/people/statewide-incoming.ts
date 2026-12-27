// Statewide second-source reconciliation and incoming 2027 officer integration for stage 9 people.
//
// Integrates:
//   - Existing `pipeline/sources/statewide-associations.ts` (NGA, NLGA, NASS, NASDA, Wikipedia AGs)
//   - New `pipeline/sources/statewide-elected-list.ts` (statewide officers, boards, incoming list)
//
// Strict verification & safety invariants:
//   1. ALWAYS prefer cited statutory `OfficeEntry.term_start` rules over raw CSV/list start dates
//      (29% of raw list dates differ from cited rules — e.g. Oklahoma Jan 14 vs. statutory Jan 11,
//      Texas State Board of Education Jan 19 vs. statutory Jan 1). Use a raw list date ONLY when
//      no cited statutory rule exists, and explicitly mark `dateBasis: 'expected_from_list'`.
//   2. Second-source reconciliation fills ONLY empty cells or vacant/missing holders; whenever a
//      second source disagrees with the current holder on screen (beyond suffix/nickname variants),
//      the current holder stays on screen and a structured conflict flag is emitted for verification
//      against the official office website.
//   3. Handover guard: never switch an incumbent out on calendar date alone if the official office
//      page still names the outgoing holder; emit a pending-handover conflict instead.
//   4. Re-elected officers are absent from the incoming list: absence from the incoming list NEVER
//      empties or clears a sitting holder.
//   5. Failed second-source reads preserve all last-good officeholders unchanged.
import { looksPersonal, parseName } from '@citizenrun/shared';
import type {
  StatewideAssociationHolder,
  StatewideParty,
} from '../../sources/statewide-associations.ts';
import type {
  IncomingStatewideOfficer,
  StatewideListedHolder,
} from '../../sources/statewide-elected-list.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termEndFor, termStartDate } from '../../templates/term-start.ts';

export type StatewideConflictRow = {
  readonly entity_key: string;
  readonly field: string;
  readonly source_a: string;
  readonly value_a: string;
  readonly source_b: string;
  readonly value_b: string;
  readonly chosen: string;
};

const MS_PER_DAY = 86_400_000;

function dayNumber(isoDate: string): number {
  return Date.parse(`${isoDate}T00:00:00.000Z`) / MS_PER_DAY;
}

/** Normalizes a seat/district/place label into a stable kebab-case key segment, or null if absent. */
export function normalizeSeatKeyPart(seat: string | null | undefined): string | null {
  if (seat === null || seat === undefined) return null;
  const normalized = seat
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return normalized === '' ? null : normalized;
}

/**
 * Builds the canonical statewide officer key including the seat segment when present so
 * multi-seat commissions and boards never collapse distinct seats into one person.
 */
export function statewideSeatKey(state: string, officeKey: string, seat?: string | null): string {
  const stateUpper = state.toUpperCase();
  const seatPart = normalizeSeatKeyPart(seat);
  if (seatPart === null) {
    return `${stateUpper}:${officeKey}`;
  }
  const suffix = `-${seatPart}`;
  const baseOfficeKey =
    officeKey.endsWith(suffix) && officeKey.length > suffix.length
      ? officeKey.slice(0, -suffix.length)
      : officeKey;
  return `${stateUpper}:${baseOfficeKey}:${seatPart}`;
}

function stripSeatFromTitle(title: string, seat: string | null): string {
  if (seat === null) return title.toLowerCase().trim();
  const escaped = seat.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return title
    .replace(new RegExp(`[,\\-–—\\s]+${escaped}\\s*$`, 'iu'), '')
    .toLowerCase()
    .trim();
}

/** Extracts a normalized lowercase surname for suffix/nickname-tolerant person comparison. */
export function familyNameKey(fullName: string): string {
  const cleaned = fullName
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/["“”'‘’][^"“”'‘’]+["“”'‘’]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const parsed = parseName(cleaned, 'first_last');
  if (parsed.last !== null && parsed.last !== '') {
    return parsed.last.toLowerCase().replace(/[^a-z]+/gu, '');
  }
  const tokens = cleaned.split(' ').filter((t) => t !== '');
  return (tokens.at(-1) ?? '').toLowerCase().replace(/[^a-z]+/gu, '');
}

/** True when two names likely refer to the same person (ignoring suffixes and nicknames). */
export function samePersonByFamilyAndInitial(leftName: string, rightName: string): boolean {
  const leftFamily = familyNameKey(leftName);
  const rightFamily = familyNameKey(rightName);
  if (leftFamily === '' || leftFamily !== rightFamily) return false;
  const leftFirst = parseName(leftName, 'first_last').first;
  const rightFirst = parseName(rightName, 'first_last').first;
  if (!leftFirst || !rightFirst) return true;
  return leftFirst.charAt(0).toLowerCase() === rightFirst.charAt(0).toLowerCase();
}

export type IncomingDateBasis = 'cited_statute' | 'expected_from_list' | 'unknown';

export type ResolvedIncomingStart = {
  readonly startDate: string | null;
  readonly dateBasis: IncomingDateBasis;
  readonly expected: boolean;
  readonly statutoryCitation: string | null;
  readonly statutorySourceUrl: string | null;
  readonly listedStartDate: string | null;
  /** Non-zero when a cited statutory rule overrode a differing raw CSV/list date. */
  readonly discrepancyDays: number | null;
  readonly termEnd: string | null;
};

/**
 * Resolves the authoritative start date and term end for an incoming statewide officer.
 *
 * ALWAYS prefers `entry.term_start` (cited statutory rule) over `incoming.listedStartDate`.
 * Falls back to `incoming.listedStartDate` ONLY when `entry.term_start === null`, marking
 * `expected: true` and `dateBasis: 'expected_from_list'`.
 */
export function resolveIncomingStartDate(
  incoming: IncomingStatewideOfficer,
  entry: Pick<OfficeEntry, 'key' | 'term_start' | 'term_years'> | null,
  electionYear: number,
  opts?: { readonly electionDate?: string | null },
): ResolvedIncomingStart {
  const listed = incoming.listedStartDate;
  let startDate: string | null = null;
  let dateBasis: IncomingDateBasis = 'unknown';
  let expected = false;
  let statutoryCitation: string | null = null;
  let statutorySourceUrl: string | null = null;
  let discrepancyDays: number | null = null;
  let termEnd: string | null = null;

  if (entry?.term_start !== null && entry?.term_start !== undefined) {
    try {
      const ruleDate = termStartDate(entry.term_start.value, electionYear, {
        electionDate: opts?.electionDate ?? null,
        seatLabel: incoming.seat,
      });
      startDate = ruleDate;
      dateBasis = 'cited_statute';
      expected = false;
      statutoryCitation = entry.term_start.citation;
      statutorySourceUrl = entry.term_start.source_url;
      if (listed !== null) {
        const diff = dayNumber(listed) - dayNumber(ruleDate);
        discrepancyDays = diff === 0 ? null : diff;
      }
      if (incoming.nextElectionYear !== null) {
        try {
          termEnd = termEndFor(entry.term_start.value, incoming.nextElectionYear, {
            electionDate: opts?.electionDate ?? null,
            seatLabel: incoming.seat,
          });
        } catch {
          termEnd = null;
        }
      }
    } catch {
      // If a rule requires an unavailable electionDate, fall back cleanly to expected list date.
    }
  }

  if (startDate === null && listed !== null) {
    startDate = listed;
    dateBasis = 'expected_from_list';
    expected = true;
  }

  return {
    startDate,
    dateBasis,
    expected,
    statutoryCitation,
    statutorySourceUrl,
    listedStartDate: listed,
    discrepancyDays,
    termEnd,
  };
}

export type IncomingOfficeholderRecord = {
  readonly state: string;
  readonly officeKey: string;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly holderName: string;
  readonly party: StatewideParty | null;
  readonly startDate: string | null;
  readonly dateBasis: IncomingDateBasis;
  readonly expected: boolean;
  readonly termEnd: string | null;
  readonly nextElectionYear: number | null;
  readonly statutoryCitation: string | null;
  readonly statutorySourceUrl: string | null;
  readonly listSourceUrl: string;
  readonly listedStartDate: string | null;
  readonly discrepancyDays: number | null;
};

export type HandoverDecision =
  | { readonly status: 'upcoming'; readonly daysUntilStart: number }
  | { readonly status: 'ready_to_seat' }
  | { readonly status: 'held_pending_office_page'; readonly conflict: StatewideConflictRow }
  | { readonly status: 'missing_start_date' };

/**
 * Evaluates whether an incoming statewide officer is ready to replace the outgoing incumbent on
 * `today`. Refuses to switch on calendar date alone if the official office page still shows the
 * sitting incumbent (emitting a structured conflict flag instead).
 */
export function evaluateIncomingHandover(
  record: IncomingOfficeholderRecord,
  opts: {
    readonly today: string;
    readonly currentHolderName: string | null;
    readonly officePageStillShowsIncumbent?: boolean;
    readonly officePageUrl?: string | null;
  },
): HandoverDecision {
  if (record.startDate === null) {
    return { status: 'missing_start_date' };
  }
  if (opts.today < record.startDate) {
    return {
      status: 'upcoming',
      daysUntilStart: Math.round(dayNumber(record.startDate) - dayNumber(opts.today)),
    };
  }
  if (opts.officePageStillShowsIncumbent === true && opts.currentHolderName !== null) {
    return {
      status: 'held_pending_office_page',
      conflict: {
        entity_key: statewideSeatKey(record.state, record.officeKey, record.seat),
        field: 'officeholder_handover',
        source_a: opts.officePageUrl ?? 'official_office_page',
        value_a: opts.currentHolderName,
        source_b: record.listSourceUrl,
        value_b: `${record.holderName} (starts ${record.startDate})`,
        chosen: 'kept_incumbent_pending_official_update',
      },
    };
  }
  return { status: 'ready_to_seat' };
}

/**
 * Builds verified incoming statewide officer records, enforcing cited statutory `term_start` rules
 * over raw list dates and surfacing any date discrepancies for audit.
 */
export function buildIncomingStatewideRecords(input: {
  readonly state: string;
  readonly electionYear: number;
  readonly electionDate?: string | null;
  readonly incoming: readonly IncomingStatewideOfficer[];
  readonly entriesByOfficeTitle: ReadonlyMap<
    string,
    Pick<OfficeEntry, 'key' | 'term_start' | 'term_years'>
  >;
}): {
  readonly records: readonly IncomingOfficeholderRecord[];
  readonly dateDiscrepancies: readonly StatewideConflictRow[];
} {
  const stateUpper = input.state.toUpperCase();
  const records: IncomingOfficeholderRecord[] = [];
  const dateDiscrepancies: StatewideConflictRow[] = [];

  for (const officer of input.incoming) {
    if (officer.state.toUpperCase() !== stateUpper) continue;
    if (looksPersonal(officer.holder.full) || looksPersonal(officer.office)) continue;

    const keyNorm = officer.office.toLowerCase().trim();
    const baseTitleNorm = stripSeatFromTitle(officer.office, officer.seat);
    const entry =
      input.entriesByOfficeTitle.get(keyNorm) ??
      input.entriesByOfficeTitle.get(baseTitleNorm) ??
      null;
    const resolved = resolveIncomingStartDate(officer, entry, input.electionYear, {
      electionDate: input.electionDate ?? null,
    });

    const officeKey =
      entry?.key ??
      officer.office
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, '-')
        .replace(/^-+|-+$/gu, '');

    if (
      resolved.discrepancyDays !== null &&
      resolved.startDate !== null &&
      resolved.listedStartDate !== null
    ) {
      dateDiscrepancies.push({
        entity_key: statewideSeatKey(stateUpper, officeKey, officer.seat),
        field: 'incoming_term_start',
        source_a: resolved.statutorySourceUrl ?? resolved.statutoryCitation ?? 'cited_statute',
        value_a: resolved.startDate,
        source_b: officer.sourceUrl,
        value_b: resolved.listedStartDate,
        chosen: resolved.startDate,
      });
    }

    records.push({
      state: stateUpper,
      officeKey,
      officeTitle: officer.office,
      seat: officer.seat,
      holderName: officer.holder.full,
      party: officer.party,
      startDate: resolved.startDate,
      dateBasis: resolved.dateBasis,
      expected: resolved.expected,
      termEnd: resolved.termEnd,
      nextElectionYear: officer.nextElectionYear,
      statutoryCitation: resolved.statutoryCitation,
      statutorySourceUrl: resolved.statutorySourceUrl,
      listSourceUrl: officer.sourceUrl,
      listedStartDate: resolved.listedStartDate,
      discrepancyDays: resolved.discrepancyDays,
    });
  }

  return { records, dateDiscrepancies };
}

// --- Second-Source Statewide Reconciliation (Associations + Statewide List) ---------------------

export type PrimaryStatewideSeatState = {
  readonly state: string;
  readonly officeKey: string;
  readonly officeTitle: string;
  /** Distinguishing seat, district, place, or role on a multi-seat board; null/omitted for single-seat offices. */
  readonly seat?: string | null;
  readonly holderName: string | null;
  readonly party: StatewideParty | null;
  readonly since: string | null;
  readonly termEnd: string | null;
  readonly sourceUrl: string | null;
};

export type SecondSourceReconciliationResult = {
  readonly seats: readonly PrimaryStatewideSeatState[];
  readonly filledHolders: number;
  readonly filledCells: number;
  readonly conflicts: readonly StatewideConflictRow[];
};

const ROLE_TO_OFFICE_KEY: Readonly<Record<StatewideAssociationHolder['role'], string>> = {
  governor: 'governor',
  'lieutenant-governor': 'lieutenant-governor',
  'secretary-of-state': 'secretary-of-state',
  'attorney-general': 'attorney-general',
  'agriculture-commissioner': 'agriculture-commissioner',
};

function officeKeyFromTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\b(?:of|the|state)\b/gu, ' ')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/**
 * Reconciles primary statewide seats with second-source directories (`statewide-associations.ts`
 * and `statewide-elected-list.ts`).
 *
 * Rules:
 *   - Fills ONLY empty holders or empty cells (`party`, earlier unbroken `since` date).
 *   - When a second source names a DIFFERENT person than the current holder on screen (checked via
 *     family name + first initial so suffixes/nicknames do not trigger false alarms), KEEPS the
 *     current holder on screen and records a `ConflictRow` for official-site review.
 *   - When second sources are empty (e.g., failed fetch), returns the primary seats unchanged.
 */
export function reconcileStatewideSecondSource(input: {
  readonly primarySeats: readonly PrimaryStatewideSeatState[];
  readonly associationHolders: readonly StatewideAssociationHolder[];
  readonly listedHolders: readonly StatewideListedHolder[];
}): SecondSourceReconciliationResult {
  const bySeatKey = new Map<string, PrimaryStatewideSeatState>();
  const ambiguousKeys = new Set<string>();
  const primaryKeys: string[] = [];

  for (const seat of input.primarySeats) {
    const key = statewideSeatKey(seat.state, seat.officeKey, seat.seat);
    primaryKeys.push(key);
    if (bySeatKey.has(key)) {
      // Never collapse multiple seats that share an unseated key into one person.
      ambiguousKeys.add(key);
    } else {
      bySeatKey.set(key, seat);
    }
  }
  for (const key of ambiguousKeys) {
    bySeatKey.delete(key);
  }

  type CandidateEvidence = {
    readonly state: string;
    readonly officeKey: string;
    readonly seat: string | null;
    readonly holderName: string;
    readonly party: StatewideParty | null;
    readonly since: string | null;
    readonly sourceUrl: string;
  };

  const evidence: CandidateEvidence[] = [];
  for (const assoc of input.associationHolders) {
    if (looksPersonal(assoc.holder.full)) continue;
    evidence.push({
      state: assoc.state.toUpperCase(),
      officeKey: ROLE_TO_OFFICE_KEY[assoc.role],
      seat: null,
      holderName: assoc.holder.full,
      party: assoc.party,
      since: null,
      sourceUrl: assoc.sourceUrl,
    });
  }
  for (const listed of input.listedHolders) {
    if (looksPersonal(listed.holder.full)) continue;
    evidence.push({
      state: listed.state.toUpperCase(),
      officeKey: officeKeyFromTitle(listed.office),
      seat: listed.seat,
      holderName: listed.holder.full,
      party: listed.party,
      since: listed.tookOffice,
      sourceUrl: listed.sourceUrl,
    });
  }

  let filledHolders = 0;
  let filledCells = 0;
  const conflicts: StatewideConflictRow[] = [];

  for (const item of evidence) {
    const primaryKey = statewideSeatKey(item.state, item.officeKey, item.seat);
    let key = primaryKey;
    let seat = bySeatKey.get(key);
    if (!seat && item.seat !== null) {
      // Support template keys that embed the seat segment with a hyphen (e.g. `board-of-education-district-2`)
      // when primarySeats left `seat` unset. Never fall back to an unseated multi-member key.
      const seatPart = normalizeSeatKeyPart(item.seat);
      if (seatPart !== null) {
        const suffix = `-${seatPart}`;
        const baseOfficeKey =
          item.officeKey.endsWith(suffix) && item.officeKey.length > suffix.length
            ? item.officeKey.slice(0, -suffix.length)
            : item.officeKey;
        const dashKey = `${item.state}:${baseOfficeKey}-${seatPart}`;
        const dashSeat = bySeatKey.get(dashKey);
        if (dashSeat !== undefined) {
          key = dashKey;
          seat = dashSeat;
        }
      }
    }
    if (!seat) continue;

    if (seat.holderName === null) {
      bySeatKey.set(key, {
        ...seat,
        holderName: item.holderName,
        party: seat.party ?? item.party,
        since: seat.since ?? item.since,
        sourceUrl: seat.sourceUrl ?? item.sourceUrl,
      });
      filledHolders += 1;
      continue;
    }

    if (!samePersonByFamilyAndInitial(seat.holderName, item.holderName)) {
      conflicts.push({
        entity_key: key,
        field: 'statewide_holder',
        source_a: seat.sourceUrl ?? 'primary_archive',
        value_a: seat.holderName,
        source_b: item.sourceUrl,
        value_b: item.holderName,
        chosen: seat.holderName,
      });
      continue;
    }

    // Same person: fill only empty cells (or earlier unbroken start date).
    let nextParty = seat.party;
    let nextSince = seat.since;
    let changed = false;

    if (nextParty === null && item.party !== null) {
      nextParty = item.party;
      filledCells += 1;
      changed = true;
    }
    if (item.since !== null && (nextSince === null || item.since < nextSince)) {
      nextSince = item.since;
      filledCells += 1;
      changed = true;
    }
    if (changed) {
      bySeatKey.set(key, { ...seat, party: nextParty, since: nextSince });
    }
  }

  return {
    seats: input.primarySeats.map((s, idx) => {
      const key = primaryKeys[idx] ?? statewideSeatKey(s.state, s.officeKey, s.seat);
      return ambiguousKeys.has(key) ? s : (bySeatKey.get(key) ?? s);
    }),
    filledHolders,
    filledCells,
    conflicts,
  };
}
