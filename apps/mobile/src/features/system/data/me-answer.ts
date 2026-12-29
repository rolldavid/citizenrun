import { MeSchema } from '@citizenrun/shared';
import type { Me } from '@citizenrun/shared';

// Apart from its one caller, which every page loads: this file brings the schemas with it.

/** The account an answer holds, or null when it is not one. */
export function meOf(answer: unknown): Me | null {
  const parsed = MeSchema.safeParse(answer);
  return parsed.success ? parsed.data : null;
}
