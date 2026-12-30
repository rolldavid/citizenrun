import type { SignatureChecks } from '@citizenrun/messaging/server/protected';
import * as wire from '@citizenrun/messaging/schemas/protected';
import { z } from 'zod';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';

// What one person signs or seals stands in the answers of others. A signature says who made something,
// not that it makes sense, so each value is held to what an answer can carry before it is stored. Should
// one get through all the same, it costs its own row and nobody else's, and somebody is told.

export type CheckedList = ReturnType<SignatureChecks['checkList']>;

const { device: DeviceIdSchema } = wire.ProtectedDevicesSchema.shape.devices.element.shape;
const { identity: HashSchema } = wire.ProtectedDeviceListSchema.shape;

/** What of a checked list goes into answers. */
const SayableListSchema = z.object({
  identity: HashSchema,
  hash: HashSchema,
  number: z.int32().min(1),
  newest: z.object({ device: DeviceIdSchema, by: DeviceIdSchema }),
  devices: z.array(z.object({ device: DeviceIdSchema })),
});

/**
 * The checks of signatures, which also refuse a list that names something no answer can carry. `heard`
 * is told of each list whose signatures held.
 */
export function sayableChecks(
  checks: SignatureChecks,
  heard?: (list: CheckedList) => void,
): SignatureChecks {
  const sayable = (list: CheckedList): CheckedList => {
    SayableListSchema.parse(list);
    heard?.(list);
    return list;
  };
  return {
    ...checks,
    checkList: (...of) => sayable(checks.checkList(...of)),
    checkNext: (...of) => sayable(checks.checkNext(...of)),
  };
}

type LeftOut = 'chat' | 'person' | 'device';
const ALERT_ONCE_SECONDS = 6 * 60 * 60;

/** Says that something was left out of an answer: what, how often and in which chat, never whose. */
async function noteLeftOut(
  deps: Deps,
  what: LeftOut,
  count: number,
  chat: string | null,
): Promise<void> {
  deps.logger.error('protected.left_out', { what, count, chat });
  try {
    await enqueueOf(deps)(
      'ops.alert',
      { kind: 'protected_answer_left_out', values: { what, count } },
      { throttle: { seconds: ALERT_ONCE_SECONDS, key: `protected_answer_left_out:${what}` } },
    );
  } catch {
    // The answer matters more. The line above is there.
    deps.logger.warn('protected.left_out_alert_failed', { what });
  }
}

/** Of these rows those that an answer can carry. Never within a transaction: it may raise an alert. */
export async function sayable<T>(
  deps: Deps,
  what: LeftOut,
  schema: z.ZodType<T>,
  rows: readonly T[],
  chatOf: (row: T) => string | null = () => null,
): Promise<T[]> {
  const isSayable = rows.map((row) => schema.safeParse(row).success);
  const out = rows.filter((_, at) => isSayable[at] !== true);
  const [first] = out;
  if (first !== undefined) {
    await noteLeftOut(deps, what, out.length, chatOf(first));
  }
  return rows.filter((_, at) => isSayable[at] === true);
}
