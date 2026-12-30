import { SweepAllowanceSchema } from '@citizenrun/shared';
import type { SweepAllowance } from '@citizenrun/shared';
import { insertAdminAction } from './admin-actions.ts';
import type { Tx } from './client.ts';
import type { AdminCall } from './rooms/sanctions.ts';

/**
 * Lets the weekly sweep of files past its brake once (J-cleanup.retention W1): one run, now, in one
 * place, that deletes when it finds at most `objects`, the number of the alert. When it finds more, it
 * deletes nothing and a new alert tells how many. Only with the run it queues it writes its
 * admin_actions row, with why the admin did it in `note`; `already_queued` while an earlier one still
 * waits.
 */
export async function allowSweep(
  tx: Tx,
  admin: Pick<AdminCall, 'adminId' | 'enqueue'>,
  input: SweepAllowance,
  note: string | null = null,
): Promise<'queued' | 'already_queued'> {
  const allow = SweepAllowanceSchema.parse(input);
  const jobId = await admin.enqueue(
    'cleanup.retention',
    { scope: 'weekly', allow },
    { tx, singletonKey: `sweep:${allow.place}` },
  );
  if (jobId === null) {
    return 'already_queued';
  }
  await insertAdminAction(tx, {
    adminId: admin.adminId,
    action: 'media.sweep_allow',
    target: {
      type: 'sweep',
      id: allow.place,
      objects: allow.objects,
      job_id: jobId,
      ...(note === null ? {} : { note }),
    },
  });
  return 'queued';
}
