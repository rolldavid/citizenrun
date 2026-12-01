import { z } from 'zod';

import type { PushData } from './types';

const url = z
  .string()
  .min(1)
  .max(300)
  .refine((value) => value.startsWith('/') && !value.startsWith('//'));

/** A push's data as the app accepts it (PM-push): url 1 to 300 characters starting with "/" and not "//", nid a UUID or null, t 1 to 40 characters of a-z and _. */
export const PushDataSchema: z.ZodType<PushData> = z.object({
  url,
  nid: z.uuid().nullable(),
  t: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-z_]+$/),
});

/** The validated data, or null when anything fails (the tap then opens the app where it was). */
export function parsePushData(raw: unknown): PushData | null {
  return PushDataSchema.safeParse(raw).data ?? null;
}
