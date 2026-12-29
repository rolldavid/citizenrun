import { z } from 'zod';
import { LIMITS } from '../policy/limits.ts';
import { ReportReasonSchema } from './safety.ts';
import { optionalText } from './text-input.ts';

/** The body of a report on a discussion from the page of its record, by anybody who is signed in. */
export const ReportDiscussionBodySchema = z
  .object({ reason: ReportReasonSchema, note: optionalText(LIMITS.reportNoteChars) })
  .meta({ id: 'ReportDiscussionBody' });

export type ReportDiscussionBody = z.infer<typeof ReportDiscussionBodySchema>;

/** The one answer to it: whether there is such a room, or was reported before, is not said. */
export const ReportDiscussionResponseSchema = z
  .object({ received: z.literal(true) })
  .meta({ id: 'ReportDiscussionResponse' });

export type ReportDiscussionResponse = z.infer<typeof ReportDiscussionResponseSchema>;
