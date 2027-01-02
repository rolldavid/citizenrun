import { z } from 'zod';

/** Reports a private group by its id. Nothing of what was written there comes with it. */
export const ProtectedGroupReportBodySchema = z
  .strictObject({ room: z.uuid() })
  .meta({ id: 'ProtectedGroupReportBody' });

export type ProtectedGroupReportBody = z.infer<typeof ProtectedGroupReportBodySchema>;
