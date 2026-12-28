import { describe, expect, it } from 'vitest';
import { SYSTEM_ADMIN_ACTIONS, SystemAdminActionSchema } from './admin-actions.ts';

describe('SYSTEM_ADMIN_ACTIONS', () => {
  it('holds the actions public code writes', () => {
    expect(SYSTEM_ADMIN_ACTIONS[0]).toBe('admin.bootstrap');
    for (const action of SYSTEM_ADMIN_ACTIONS) {
      expect(SystemAdminActionSchema.safeParse(action).success, action).toBe(true);
    }
  });

  it("refuses an admin route's action", () => {
    expect(SystemAdminActionSchema.safeParse('bundle.reload').success).toBe(false);
    expect(SystemAdminActionSchema.safeParse('').success).toBe(false);
  });

  it('system actions of the moderation tools', () => {
    expect(SYSTEM_ADMIN_ACTIONS).toEqual([
      'admin.bootstrap',
      'legal_hold.create',
      'legal_hold.destroy',
      'restore.reconcile',
      'admin.break_glass',
      'person.parted_kept_down',
      'person.pair_allowed',
    ]);
    expect(new Set(SYSTEM_ADMIN_ACTIONS).size).toBe(SYSTEM_ADMIN_ACTIONS.length);
    const listed: readonly string[] = SYSTEM_ADMIN_ACTIONS;
    for (const routeAction of ['report.decide', 'user.suspend', 'legal_hold.request']) {
      expect(listed, routeAction).not.toContain(routeAction);
      expect(SystemAdminActionSchema.safeParse(routeAction).success, routeAction).toBe(false);
    }
    // No value of the later records tools (D-575).
    expect(listed.filter((action) => action.startsWith('record_'))).toEqual([]);
  });
});
