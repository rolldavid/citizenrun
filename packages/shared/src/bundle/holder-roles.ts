import { z } from 'zod';
import { HOLDER_ROLES } from '../constants/people-over-time.ts';
import { clearlyAfter, lastDayOf } from '../freshness/part-day.ts';
import { FieldMetaMapSchema, text } from './common.ts';
import { PartDaySchema } from './part-day.ts';

// The roles of a holder inside the body (B-officeholders `roles`): Speaker, president of the board,
// mayor pro tem. A role stands on the row of a holder and nowhere else, so it never makes an office
// and never adds a seat.

/** The most roles one holder has. */
export const HOLDER_ROLES_MAX = 20;

const ROLE_META_KEYS: ReadonlySet<string> = new Set([
  'role',
  'chosen_by',
  'since',
  'until',
  'pay_annual_cents',
]);

export const BHolderRoleSchema = z
  .strictObject({
    role: z.enum(HOLDER_ROLES),
    /** The words of the source, `Speaker of the House`. */
    role_as_written: text(200),
    /** Who gave the role, in a few words of the source: `the council`. */
    chosen_by: text(200).nullable(),
    since: PartDaySchema.nullable(),
    until: PartDaySchema.nullable(),
    /** The whole year's pay in the post; null where only an extra is printed. */
    pay_annual_cents: z.int().min(0).nullable(),
    field_meta: FieldMetaMapSchema.refine(
      (meta) => Object.keys(meta).every((key) => ROLE_META_KEYS.has(key)),
      'the proofs of a role are of its own fields',
    ),
  })
  .refine(
    (r) => (r.field_meta.role?.source_url ?? null) !== null,
    'a role needs its proof with a source URL',
  )
  .refine(
    (r) =>
      r.pay_annual_cents === null
        ? r.field_meta.pay_annual_cents === undefined
        : (r.field_meta.pay_annual_cents?.source_url ?? null) !== null,
    'the pay of a role needs its proof with a source URL, and no pay no proof',
  )
  .refine(
    (r) => r.since === null || r.until === null || !clearlyAfter(r.since, r.until),
    'a role ends after it began',
  );
export type BHolderRole = z.infer<typeof BHolderRoleSchema>;

/** Whether the role is held on `today`: it has begun, and no last day before `today` is known. */
export function roleIsOpen(
  role: { readonly since: string | null; readonly until: string | null },
  today: string,
): boolean {
  return (
    (role.since === null || role.since <= today.slice(0, role.since.length)) &&
    (role.until === null || (lastDayOf(role.until) ?? role.until) >= today)
  );
}

/** The two chambers whose leaders are chosen again with every Congress. */
const CONGRESS_OFFICE_TYPES: ReadonlySet<string> = new Set(['us-house', 'us-senate']);

/** The first day of the Congress that sits on `today`: 3 January of an odd year. */
export function congressBeganOn(today: string): string {
  const year = Number(today.slice(0, 4));
  const odd = year % 2 === 1 ? year : year - 1;
  return today >= `${String(odd)}-01-03` ? `${String(odd)}-01-03` : `${String(odd - 2)}-01-03`;
}

/**
 * Whether the holder of an office has the role on `today`. In the chambers of Congress a role ends with
 * the Congress that gave it, so one that began before the present one, or of which no first day is known
 * and that was last read before it, is over whatever the source has not said yet.
 */
export function roleStands(role: BHolderRole, officeTypeId: string, today: string): boolean {
  if (!roleIsOpen(role, today)) {
    return false;
  }
  if (!CONGRESS_OFFICE_TYPES.has(officeTypeId)) {
    return true;
  }
  const began = congressBeganOn(today);
  const from = role.since ?? role.field_meta.role?.checked_at.slice(0, 10) ?? '';
  return !clearlyAfter(began, from);
}

/**
 * The body a holder of an office sits in, as one text: a chamber of Congress is one body in every state,
 * and any other is of its place.
 */
export function bodyOfOffice(officeTypeId: string, jurisdictionKey: string): string {
  return CONGRESS_OFFICE_TYPES.has(officeTypeId)
    ? officeTypeId
    : `${jurisdictionKey}|${officeTypeId}`;
}
