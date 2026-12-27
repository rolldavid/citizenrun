// Seat placement for statewide judicial branch rosters (Supreme Courts, intermediate appellate
// courts, and statewide trial-court directories). Matches each row's canonical `office_title`
// against the state's expanded non-placeholder judicial offices (`state-appellate-judge` and
// `trial-judge`), deduplicating multi-county repeats, rejecting cross-office name conflicts,
// holding recently ended terms for up to 60 days until replaced by a winner, and failing closed
// if observed sitting judges exceed an office's statutory seat count.
import { nameKey } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { z } from 'zod';
import { AK_JUDGES } from '../../sources/state-local-rosters/ak-judges.ts';
import { AL_APPELLATE_JUDGES } from '../../sources/state-local-rosters/al-appellate-judges.ts';
import { AR_APPELLATE_JUDGES } from '../../sources/state-local-rosters/ar-appellate-judges.ts';
import { CO_APPELLATE_JUDGES } from '../../sources/state-local-rosters/co-appellate-judges.ts';
import { CT_PROBATE_JUDGES } from '../../sources/state-local-rosters/ct-probate-judges.ts';
import { IA_APPELLATE_JUDGES } from '../../sources/state-local-rosters/ia-appellate-judges.ts';
import { ID_APPELLATE_JUDGES } from '../../sources/state-local-rosters/id-appellate-judges.ts';
import { LA_JUDGES } from '../../sources/state-local-rosters/la-judges.ts';
import { NC_COURTS_JUDGES } from '../../sources/state-local-rosters/nc-courts.ts';
import { ND_JUDGES } from '../../sources/state-local-rosters/nd-judges.ts';
import { NM_APPELLATE_JUDGES } from '../../sources/state-local-rosters/nm-appellate-judges.ts';
import { PA_APPELLATE_JUDGES } from '../../sources/state-local-rosters/pa-appellate-judges.ts';
import { SD_JUDGES } from '../../sources/state-local-rosters/sd-judges.ts';
import { TX_APPELLATE_JUDGES } from '../../sources/state-local-rosters/tx-appellate-judges.ts';
import { UT_JUDGES } from '../../sources/state-local-rosters/ut-judges.ts';
import { WI_JUDGES } from '../../sources/state-local-rosters/wi-judges.ts';
import { WV_APPELLATE_JUDGES } from '../../sources/state-local-rosters/wv-appellate-judges.ts';
import { WY_JUDGES } from '../../sources/state-local-rosters/wy-judges.ts';
import { resolveDirectoryCheck } from './roster-retention.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

/** Directory keys placed by `stateJudgeSeats` instead of generic local unit matching. */
export const STATE_JUDGE_DIRECTORIES: ReadonlySet<string> = new Set([
  AK_JUDGES.key,
  AL_APPELLATE_JUDGES.key,
  AR_APPELLATE_JUDGES.key,
  CO_APPELLATE_JUDGES.key,
  CT_PROBATE_JUDGES.key,
  IA_APPELLATE_JUDGES.key,
  ID_APPELLATE_JUDGES.key,
  LA_JUDGES.key,
  NC_COURTS_JUDGES.key,
  ND_JUDGES.key,
  NM_APPELLATE_JUDGES.key,
  PA_APPELLATE_JUDGES.key,
  SD_JUDGES.key,
  TX_APPELLATE_JUDGES.key,
  UT_JUDGES.key,
  WI_JUDGES.key,
  WV_APPELLATE_JUDGES.key,
  WY_JUDGES.key,
]);

const JUDICIAL_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'state-appellate-judge',
  'trial-judge',
]);

export const STATE_JUDGE_TERM_HOLD_DAYS = 60;

const IsoDateSchema = z.iso.date();

function fullIsoDate(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && IsoDateSchema.safeParse(value).success
    ? value
    : null;
}

function normalizeTermEndIso(termEnd: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/u.test(termEnd)) return termEnd;
  const ym = /^(\d{4})-(\d{2})$/u.exec(termEnd);
  if (ym !== null) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    if (month >= 1 && month <= 12) {
      return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    }
    return null;
  }
  if (/^\d{4}$/u.test(termEnd)) return `${termEnd}-12-31`;
  return null;
}

type JudgeTermStatus =
  | { readonly status: 'current' }
  | { readonly status: 'held'; readonly termEndedOn: string }
  | { readonly status: 'expired' };

function evaluateJudgeTermHold(
  termEnd: string | null,
  today: string,
  holdDays = STATE_JUDGE_TERM_HOLD_DAYS,
): JudgeTermStatus {
  if (termEnd === null) return { status: 'current' };
  const endedOn = normalizeTermEndIso(termEnd);
  if (endedOn === null) {
    return termEnd < today.slice(0, termEnd.length) ? { status: 'expired' } : { status: 'current' };
  }
  if (endedOn >= today) return { status: 'current' };
  const elapsed =
    (Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${endedOn}T00:00:00.000Z`)) / 86_400_000;
  if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays) {
    return { status: 'held', termEndedOn: endedOn };
  }
  return { status: 'expired' };
}

function normSeatKey(seat: string | null | undefined): string | null {
  const trimmed = seat?.trim().toLowerCase() ?? '';
  return trimmed === '' ? null : trimmed;
}

export type StateJudgeSeatsInput = {
  readonly state: string;
  readonly read: RosterRead<StoredDirectories>;
  readonly now: Date;
  readonly refs: readonly OfficeRefRow[];
  readonly records: ReadonlyMap<string, BOffice>;
  readonly blocked: ReadonlySet<string>;
};

/**
 * Places sitting judges from any active statewide judicial directory in `read` onto the state's
 * expanded non-placeholder judicial offices by exact canonical `BOffice.title`.
 * Holds judges whose printed `term_end` passed within 60 days (`termEndedOn` set) until a
 * current winner for that office or division replaces them cleanly.
 */
export function stateJudgeSeats(input: StateJudgeSeatsInput): RosterHolding[] {
  const { state, read, now, refs, records, blocked } = input;
  if (read.state !== state || read.source !== 'directories') return [];

  const readAtMs = Date.parse(read.read_at);
  if (!Number.isFinite(readAtMs) || readAtMs > now.getTime()) return [];
  const today = now.toISOString().slice(0, 10);

  // Map each unique judicial office title to its OfficeRefRow + BOffice. Ambiguous titles are null.
  const officeByTitle = new Map<
    string,
    { readonly ref: OfficeRefRow; readonly office: BOffice } | null
  >();
  for (const ref of refs) {
    if (!JUDICIAL_OFFICE_TYPES.has(ref.office_type_id)) continue;
    const office = records.get(ref.slug);
    if (
      office === undefined ||
      office.placeholder ||
      office.slug !== ref.slug ||
      office.source_key !== ref.slug ||
      office.office_type_id !== ref.office_type_id ||
      office.seats < 1
    ) {
      continue;
    }
    const existing = officeByTitle.get(office.title);
    if (existing !== undefined) {
      officeByTitle.set(office.title, null);
    } else {
      officeByTitle.set(office.title, { ref, office });
    }
  }

  type BatchMember = {
    readonly row: DirectoryHolder;
    readonly heldTermEndedOn: string | null;
  };

  const out: RosterHolding[] = [];
  const { payload } = read;

  for (const directoryKey of Object.keys(payload.outcomes)) {
    if (!STATE_JUDGE_DIRECTORIES.has(directoryKey)) continue;
    const check = resolveDirectoryCheck(read, directoryKey, now.getTime());
    if (check === null) continue;
    const { at } = check;

    const dirRows = payload.rows.filter((row) => row.directory === directoryKey);
    if (dirRows.length === 0) continue;

    const batches = new Map<
      string,
      {
        readonly seats: number;
        readonly office: BOffice;
        readonly members: Map<string, BatchMember>;
      }
    >();
    const personOffice = new Map<string, string>();
    const conflictedPersons = new Set<string>();

    for (const row of dirRows) {
      if (row.read_on > today) continue;
      const termStatus = evaluateJudgeTermHold(row.term_end, today);
      if (termStatus.status === 'expired') continue;
      if (
        row.office_title === null ||
        row.name === null ||
        row.first === null ||
        row.last === null
      ) {
        continue;
      }
      const target = officeByTitle.get(row.office_title);
      if (target === null || target === undefined) continue;
      if (blocked.has(target.ref.slug)) continue;

      const personId = nameKey(row.first, row.last);
      if (personId === null || personId === '') continue;

      const prevOffice = personOffice.get(personId);
      if (prevOffice !== undefined && prevOffice !== target.ref.slug) {
        conflictedPersons.add(personId);
      } else {
        personOffice.set(personId, target.ref.slug);
      }

      let batch = batches.get(target.ref.slug);
      if (batch === undefined) {
        batch = { seats: target.office.seats, office: target.office, members: new Map() };
        batches.set(target.ref.slug, batch);
      }
      const heldTermEndedOn = termStatus.status === 'held' ? termStatus.termEndedOn : null;
      const existing = batch.members.get(personId);
      if (
        existing === undefined ||
        (existing.heldTermEndedOn !== null && heldTermEndedOn === null)
      ) {
        batch.members.set(personId, { row, heldTermEndedOn });
      }
    }

    for (const [officeKey, batch] of batches) {
      // When a current (non-held) winner arrives for a division/seat or single-seat office,
      // supersede any held incumbent occupying that same seat/office before checking seat caps.
      const currentSeats = new Set<string>();
      let hasCurrent = false;
      for (const member of batch.members.values()) {
        if (member.heldTermEndedOn === null) {
          hasCurrent = true;
          const seat = normSeatKey(member.row.seat);
          if (seat !== null) currentSeats.add(seat);
        }
      }
      const effective = new Map<string, BatchMember>();
      for (const [personId, member] of batch.members) {
        if (member.heldTermEndedOn !== null) {
          const seat = normSeatKey(member.row.seat);
          if ((batch.seats === 1 && hasCurrent) || (seat !== null && currentSeats.has(seat))) {
            continue;
          }
        }
        effective.set(personId, member);
      }

      if (effective.size === 0 || effective.size > batch.seats) continue;
      for (const [personId, { row, heldTermEndedOn }] of effective) {
        if (conflictedPersons.has(personId) || row.name === null) continue;
        const proof = {
          source_url: row.source_url,
          quote: row.quote,
          confidence: 'medium' as const,
          checked_at: at,
        };
        const since = fullIsoDate(row.term_start);
        const termEnd = fullIsoDate(row.term_end);
        out.push({
          kind: 'directory',
          directory: row.directory,
          ...(check.carried ? { carried: true as const } : {}),
          officeKey,
          name: row.name,
          first: row.first,
          middle: row.middle,
          last: row.last,
          suffix: row.suffix,
          ...(row.roster_party && batch.office.partisan !== false
            ? { rosterParty: row.roster_party }
            : {}),
          seatLabel: row.seat,
          since,
          termEnd,
          ...(heldTermEndedOn !== null
            ? { termEndedOn: heldTermEndedOn, termEndedProof: proof }
            : {}),
          sinceProof: since !== null ? proof : null,
          termEndProof: termEnd !== null ? proof : null,
          website: null,
          proof,
        });
      }
    }
  }

  return out;
}
