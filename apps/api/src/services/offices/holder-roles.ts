import {
  BHolderRoleSchema,
  fieldFamily,
  HOLDER_ROLES,
  roleStands,
  toFieldMeta,
} from '@citizenrun/shared';
import type { HolderRoleView } from '@citizenrun/shared';

/**
 * The roles a holder has inside the body on `today`, from `officeholders.roles` as stored, in the order
 * of HOLDER_ROLES. A role that is over, or not begun, is left out; `invalid` says that an item did not
 * parse. The caller gives no roles for a seat whose term is over.
 */
export function holderRolesOf(
  stored: unknown,
  read: { officeTypeId: string; today: string; now: Date },
): { roles: HolderRoleView[]; invalid: string[] } {
  if (!Array.isArray(stored)) {
    return { roles: [], invalid: stored === null || stored === undefined ? [] : ['roles'] };
  }
  const opts = { family: fieldFamily('officeholders', 'roles'), now: read.now };
  const invalid = new Set<string>();
  const roles = (stored as unknown[]).flatMap((item): HolderRoleView[] => {
    const parsed = BHolderRoleSchema.safeParse(item);
    const role = parsed.data;
    const meta = role === undefined ? null : toFieldMeta(role.field_meta.role, opts);
    if (role === undefined || meta === null) {
      invalid.add('roles');
      return [];
    }
    if (!roleStands(role, read.officeTypeId, read.today)) {
      return [];
    }
    const payMeta =
      role.pay_annual_cents === null ? null : toFieldMeta(role.field_meta.pay_annual_cents, opts);
    return [
      {
        role: role.role,
        roleAsWritten: role.role_as_written,
        chosenBy: role.chosen_by,
        since: role.since,
        until: role.until,
        meta,
        pay:
          role.pay_annual_cents === null || payMeta === null
            ? null
            : { annualCents: role.pay_annual_cents, meta: payMeta },
      },
    ];
  });
  return {
    roles: roles.sort((a, b) => HOLDER_ROLES.indexOf(a.role) - HOLDER_ROLES.indexOf(b.role)),
    invalid: [...invalid],
  };
}
