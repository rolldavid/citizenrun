// Seat placement for statewide judicial branch rosters (Supreme Courts, intermediate appellate
// courts, and statewide trial-court directories). Matches each row's canonical `office_title`
// against the state's expanded non-placeholder judicial offices (`state-appellate-judge` and
// `trial-judge`), deduplicating multi-county repeats, rejecting cross-office name conflicts, and
// failing closed if observed sitting judges exceed an office's statutory seat count.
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
import { ND_JUDGES } from '../../sources/state-local-rosters/nd-judges.ts';
import { NM_APPELLATE_JUDGES } from '../../sources/state-local-rosters/nm-appellate-judges.ts';
import { PA_APPELLATE_JUDGES } from '../../sources/state-local-rosters/pa-appellate-judges.ts';
import { SD_JUDGES } from '../../sources/state-local-rosters/sd-judges.ts';
import { TX_APPELLATE_JUDGES } from '../../sources/state-local-rosters/tx-appellate-judges.ts';
import { UT_JUDGES } from '../../sources/state-local-rosters/ut-judges.ts';
import { WI_JUDGES } from '../../sources/state-local-rosters/wi-judges.ts';
import { WV_APPELLATE_JUDGES } from '../../sources/state-local-rosters/wv-appellate-judges.ts';
import { WY_JUDGES } from '../../sources/state-local-rosters/wy-judges.ts';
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

const MAX_AGE_MS = 7 * 86_400_000;
const IsoDateSchema = z.iso.date();

function fullIsoDate(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && IsoDateSchema.safeParse(value).success
    ? value
    : null;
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

  const out: RosterHolding[] = [];
  const { payload } = read;

  for (const [directoryKey, outcome] of Object.entries(payload.outcomes)) {
    if (!STATE_JUDGE_DIRECTORIES.has(directoryKey)) continue;
    if (outcome !== 'ok' && outcome !== 'ok_partly_refused') continue;
    if (payload.retained_checks?.[directoryKey] !== undefined) continue;

    const at = payload.attempted_at?.[directoryKey] ?? read.read_at;
    const atMs = Date.parse(at);
    if (!Number.isFinite(atMs) || atMs > readAtMs || now.getTime() - atMs > MAX_AGE_MS) continue;

    const dirRows = payload.rows.filter((row) => row.directory === directoryKey);
    if (dirRows.length === 0) continue;

    const batches = new Map<
      string,
      { readonly seats: number; readonly members: Map<string, DirectoryHolder> }
    >();
    const personOffice = new Map<string, string>();
    const conflictedPersons = new Set<string>();

    for (const row of dirRows) {
      if (row.read_on > today) continue;
      if (row.term_end !== null && row.term_end < today.slice(0, row.term_end.length)) continue;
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
        batch = { seats: target.office.seats, members: new Map() };
        batches.set(target.ref.slug, batch);
      }
      if (!batch.members.has(personId)) {
        batch.members.set(personId, row);
      }
    }

    for (const [officeKey, batch] of batches) {
      if (batch.members.size === 0 || batch.members.size > batch.seats) continue;
      for (const [personId, row] of batch.members) {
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
          officeKey,
          name: row.name,
          first: row.first,
          middle: row.middle,
          last: row.last,
          suffix: row.suffix,
          seatLabel: row.seat,
          since,
          termEnd,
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
