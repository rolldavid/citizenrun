import { FieldMetaRowSchema } from './common.ts';
import { seatIdentity } from '../office/seat-key.ts';
import { personalHits } from './personal-scan.ts';
import { BUnnamedSeatSchema, UNNAMED_SEATS_MAX, isUnnamedSeatReason } from './unnamed-seats.ts';
import type { BUnnamedSeat } from './unnamed-seats.ts';

// One wrong item costs that item and nothing else: the answers for an office's seats without a name and
// the day of a holder's list are judged before the row's strict schema, and what fails is left out and
// counted. The row it stands on is taken. The bundle writer can run the same function.

/**
 * Why an item was left out; `names_a_person` and those after it are found by the loader's
 * `unnamed_seats_fit`. `outlived`: something newer is known of the seat. Of the last three only the
 * quote, the seat's label or the address of the source was withheld: the answer stands.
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
  | 'link_withheld';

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

/** A row of `file` as its schema will read it, without the items that are wrong, and what was left out. */
export function withoutWrongItems(file: string, row: Row): { row: Row; leftOut: LeftOut } {
  if (file === 'offices') {
    return withSoundSeats(row);
  }
  return file === 'officeholders' ? withSoundListDays(row) : { row, leftOut: {} };
}
