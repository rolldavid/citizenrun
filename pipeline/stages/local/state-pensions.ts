// Places member-elected statewide pension board trustees from state pension directory readers
// onto their exact non-placeholder `pension-board` offices in `s09-local`.
import { nameKey, type BOffice } from '@citizenrun/shared';
import { z } from 'zod';
import { MN_PENSION_BOARDS } from '../../sources/state-local-rosters/mn-pension-boards.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { resolveDirectoryCheck } from './roster-retention.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

const STATE_PENSION_KEYS_BY_STATE: Readonly<Record<string, readonly string[]>> = {
  MN: [MN_PENSION_BOARDS.key],
};

const ALL_STATE_PENSION_KEYS: ReadonlySet<string> = new Set(
  Object.values(STATE_PENSION_KEYS_BY_STATE).flat(),
);

const IsoDateSchema = z.iso.date();

/** True when `directory` is a state-level pension board roster directory key. */
export function isStatePensionDirectory(directory: string): boolean {
  return ALL_STATE_PENSION_KEYS.has(directory);
}

/** True when `state` has one or more state-level pension board roster readers. */
export function hasStatePensionBoards(state: string): boolean {
  return STATE_PENSION_KEYS_BY_STATE[state] !== undefined;
}

function fullIsoDate(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && IsoDateSchema.safeParse(value).success
    ? value
    : null;
}

export type StatePensionBoardSeatsInput = {
  readonly read: RosterRead<StoredDirectories>;
  readonly now: Date;
  readonly refs: readonly OfficeRefRow[];
  readonly records: ReadonlyMap<string, BOffice>;
  readonly blocked: ReadonlySet<string>;
};

/**
 * Matches stored state pension board directory rows onto their exact non-placeholder statewide
 * `pension-board` offices for `read.state`. Never overfills an office's seat count, skips blocked
 * or ambiguous offices, and withholds any trustee whose term has expired before `today` (for
 * example, Minnesota PERA elected seats vacant from February 1 under Minn. Stat. § 353.03).
 */
export function statePensionBoardSeats(input: StatePensionBoardSeatsInput): RosterHolding[] {
  const { read, now, refs, records, blocked } = input;
  if (read.source !== 'directories') return [];

  const keys = STATE_PENSION_KEYS_BY_STATE[read.state];
  if (!keys || keys.length === 0) return [];

  const readAtMs = Date.parse(read.read_at);
  if (!Number.isFinite(readAtMs) || readAtMs > now.getTime()) return [];

  const stateOfficesByTitle = new Map<string, OfficeRefRow[]>();
  for (const ref of refs) {
    if (ref.office_type_id !== 'pension-board') continue;
    if (ref.jurisdiction_kind !== 'state' || ref.jurisdiction_key !== `state:${read.state}`) {
      continue;
    }
    const office = records.get(ref.slug);
    if (
      !office ||
      office.placeholder ||
      office.slug !== ref.slug ||
      office.source_key !== ref.slug ||
      office.office_type_id !== ref.office_type_id ||
      ref.seats < 1 ||
      office.seats !== ref.seats
    ) {
      continue;
    }
    const list = stateOfficesByTitle.get(office.title) ?? [];
    list.push(ref);
    stateOfficesByTitle.set(office.title, list);
  }

  const { payload } = read;
  const todayIso = now.toISOString().slice(0, 10);
  const out: RosterHolding[] = [];
  const placedOffices = new Set<string>();

  for (const key of keys) {
    const check = resolveDirectoryCheck(read, key, now.getTime());
    if (check === null) continue;
    const { at } = check;

    const groups = new Map<
      string,
      { readonly target: OfficeRefRow; readonly rows: DirectoryHolder[] }
    >();

    for (const row of payload.rows) {
      if (row.directory !== key || row.unit_kind !== null || !row.office_title || !row.name) {
        continue;
      }
      const termEnd = fullIsoDate(row.term_end);
      if (termEnd !== null && termEnd < todayIso) continue;

      const candidates = stateOfficesByTitle.get(row.office_title);
      if (!candidates || candidates.length !== 1) continue;
      const target = candidates[0];
      if (!target || blocked.has(target.slug) || placedOffices.has(target.slug)) continue;

      const existing = groups.get(target.slug);
      if (existing) existing.rows.push(row);
      else groups.set(target.slug, { target, rows: [row] });
    }

    for (const { target, rows } of groups.values()) {
      const deduped = new Map<string, DirectoryHolder>();
      for (const row of rows) {
        const personKey = nameKey(row.first, row.last);
        if (!personKey || !row.name) continue;
        if (!deduped.has(personKey)) deduped.set(personKey, row);
      }

      if (deduped.size === 0 || deduped.size > target.seats) continue;
      placedOffices.add(target.slug);

      for (const row of deduped.values()) {
        if (!row.name) continue;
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
          officeKey: target.slug,
          name: row.name,
          first: row.first,
          middle: row.middle,
          last: row.last,
          suffix: row.suffix,
          seatLabel: row.seat ?? null,
          since,
          termEnd,
          website: null,
          proof,
          sinceProof: since ? proof : null,
          termEndProof: termEnd ? proof : null,
        });
      }
    }
  }

  return out;
}
