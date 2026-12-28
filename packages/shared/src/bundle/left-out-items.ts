import { FieldMetaRowSchema } from './common.ts';
import { seatIdentity } from '../office/seat-key.ts';
import { BHolderRoleSchema, HOLDER_ROLES_MAX } from './holder-roles.ts';
import { personalHits } from './personal-scan.ts';
import { BUnnamedSeatSchema, UNNAMED_SEATS_MAX, isUnnamedSeatReason } from './unnamed-seats.ts';
import type { BUnnamedSeat } from './unnamed-seats.ts';

// One wrong item costs that item and nothing else: the answers for an office's seats without a name,
// the day of a holder's list and a holder's roles are judged before the row's strict schema, and what
// fails is left out and counted. The row it stands on is taken. The bundle writer can run the same
// function.

/**
 * Why an item was left out; `names_a_person` and those after it are found by the loader's
 * `unnamed_seats_fit`. `outlived`: something newer is known of the seat. Of the last three only the
 * quote, the seat's label or the address of the source was withheld: the answer stands. Of a role,
 * `outlived` is one with no last day on the row of a holder who has left, and `two_presiding`, found by
 * the loader, one of two people who preside over one body at the same time. `unknown_person`, found by
 * the loader too, is the link of a past term to somebody who is not on file: the term stands without it.
 */
export type LeftOutReason =
  | 'not_valid'
  | 'unknown_reason'
  | 'personal_data'
  | 'repeated'
  | 'list_day'
  | 'names_a_person'
  | 'no_room'
  | 'outlived'
  | 'quote_withheld'
  | 'label_withheld'
  | 'link_withheld'
  | 'two_presiding'
  | 'unknown_person';

export type LeftOut = Partial<Record<LeftOutReason, number>>;

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Adds `more` to `total`. */
export function addLeftOut(total: LeftOut, more: LeftOut): void {
  for (const [reason, count] of Object.entries(more) as [LeftOutReason, number][]) {
    total[reason] = (total[reason] ?? 0) + count;
  }
}

/** What is wrong with one answer; null where nothing is. */
function problemOf(item: unknown): LeftOutReason | null {
  if (isRecord(item) && typeof item.reason === 'string' && !isUnnamedSeatReason(item.reason)) {
    return 'unknown_reason';
  }
  const read = BUnnamedSeatSchema.safeParse(item);
  // An edition always says where an answer comes from; only the loader takes an address away.
  if (!read.success || read.data.source_url === null) {
    return 'not_valid';
  }
  return personalHits('offices', { unnamed_seats: [item] }).length > 0 ? 'personal_data' : null;
}

function withSoundSeats(row: Row): { row: Row; leftOut: LeftOut } {
  const leftOut: LeftOut = {};
  const listed = row.unnamed_seats;
  if (listed === undefined || listed === null) {
    return { row, leftOut };
  }
  if (!Array.isArray(listed) || listed.length === 0) {
    return { row: { ...row, unnamed_seats: null }, leftOut: { not_valid: 1 } };
  }
  const labelOf = (item: unknown): string | null =>
    isRecord(item) && typeof item.seat_label === 'string' ? item.seat_label : null;
  const written = (listed as unknown[]).map(labelOf);
  const labels = new Set<string>();
  let taken = 0;
  const kept = (listed as unknown[]).filter((item) => {
    const said = labelOf(item);
    const label = said === null ? null : seatIdentity(said, written);
    const problem =
      problemOf(item) ??
      (label !== null && labels.has(label) ? ('repeated' as const) : null) ??
      (taken === UNNAMED_SEATS_MAX ? ('no_room' as const) : null);
    if (problem !== null) {
      addLeftOut(leftOut, { [problem]: 1 });
      return false;
    }
    taken += 1;
    if (label !== null) {
      labels.add(label);
    }
    return true;
  }) as BUnnamedSeat[];
  return { row: { ...row, unnamed_seats: kept.length === 0 ? null : kept }, leftOut };
}

function withSoundListDays(row: Row): { row: Row; leftOut: LeftOut } {
  const meta = row.field_meta;
  if (!isRecord(meta)) {
    return { row, leftOut: {} };
  }
  let leftOut: LeftOut = {};
  const next: Row = {};
  for (const [key, proof] of Object.entries(meta)) {
    next[key] = proof;
    if (!isRecord(proof) || (proof.stated_on === undefined && proof.stated_by === undefined)) {
      continue;
    }
    const rest = Object.fromEntries(
      Object.entries(proof).filter(([name]) => name !== 'stated_on' && name !== 'stated_by'),
    );
    // Judged against the same proof without the day, so a proof wrong for another reason stays to be
    // refused by the schema.
    const sound =
      key === 'person' &&
      (FieldMetaRowSchema.safeParse(proof).success || !FieldMetaRowSchema.safeParse(rest).success);
    if (!sound) {
      next[key] = rest;
      leftOut = { list_day: (leftOut.list_day ?? 0) + 1 };
    }
  }
  return leftOut.list_day === undefined
    ? { row, leftOut }
    : { row: { ...row, field_meta: next }, leftOut };
}

/** What makes two roles of one holder the same one. */
const roleIdentity = (role: Row): string =>
  JSON.stringify([role.role, role.role_as_written, role.since]);

/** The holder's roles that are right; a role never costs the holder it stands on. */
function withSoundRoles(row: Row): { row: Row; leftOut: LeftOut } {
  const leftOut: LeftOut = {};
  const listed = row.roles;
  if (listed === undefined || listed === null) {
    return { row, leftOut };
  }
  if (!Array.isArray(listed) || listed.length === 0) {
    return { row: { ...row, roles: null }, leftOut: { not_valid: 1 } };
  }
  const seen = new Set<string>();
  const kept = (listed as unknown[]).filter((item) => {
    const read = BHolderRoleSchema.safeParse(item);
    let problem: LeftOutReason | null = null;
    if (!read.success) {
      problem = 'not_valid';
    } else if (personalHits('officeholders', { roles: [item] }).length > 0) {
      problem = 'personal_data';
    } else if (typeof row.until === 'string' && read.data.until === null) {
      problem = 'outlived';
    } else if (seen.has(roleIdentity(read.data))) {
      problem = 'repeated';
    } else if (seen.size === HOLDER_ROLES_MAX) {
      problem = 'no_room';
    } else {
      seen.add(roleIdentity(read.data));
    }
    if (problem !== null) {
      addLeftOut(leftOut, { [problem]: 1 });
    }
    return problem === null;
  });
  return { row: { ...row, roles: kept.length === 0 ? null : kept }, leftOut };
}

/** A row of `file` as its schema will read it, without the items that are wrong, and what was left out. */
export function withoutWrongItems(file: string, row: Row): { row: Row; leftOut: LeftOut } {
  if (file === 'offices') {
    return withSoundSeats(row);
  }
  if (file !== 'officeholders') {
    return { row, leftOut: {} };
  }
  const days = withSoundListDays(row);
  const roles = withSoundRoles(days.row);
  addLeftOut(days.leftOut, roles.leftOut);
  return { row: roles.row, leftOut: days.leftOut };
}
