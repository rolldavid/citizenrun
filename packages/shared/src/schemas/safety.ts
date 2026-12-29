import { z } from 'zod';
import { LIMITS } from '../policy/limits.ts';
import { optionalText } from './text-input.ts';

/** The reasons a report gives, in the order the report sheet lists them (D-352, D-404). */
export const REPORT_REASONS = [
  'harassment',
  'threat',
  'doxxing',
  'impersonation',
  'sexual',
  'violence',
  'voting_misinfo',
  'spam',
  'copyright',
  'intimate_image',
  'under_18',
  'child_safety',
  'manipulated_media',
  'other',
] as const;

export const ReportReasonSchema = z.enum(REPORT_REASONS).meta({ id: 'ReportReason' });

export type ReportReason = z.infer<typeof ReportReasonSchema>;

/** The target types a report accepts now; each later type is an added enum value. For `conversation` the id is the conversation's. */
export const REPORT_INPUT_TARGET_TYPES = [
  'post',
  'comment',
  'user',
  'message',
  'conversation',
  'person',
  'declaration',
  'candidacy',
  'room_message',
  'room',
] as const;

/** The body of `POST /v1/reports` (E-SAFE-01). */
export const ReportInputSchema = z
  .object({
    targetType: z.enum(REPORT_INPUT_TARGET_TYPES),
    targetId: z.uuid(),
    reason: ReportReasonSchema,
    note: optionalText(LIMITS.reportNoteChars),
  })
  .meta({ id: 'ReportInput' });

export type ReportInput = z.infer<typeof ReportInputSchema>;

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

/** The answer of E-SAFE-01: the new report's id, or the existing one's on a repeat. */
export const CreateReportResponseSchema = z
  .object({ id: z.uuid() })
  .meta({ id: 'CreateReportResponse' });

export type CreateReportResponse = z.infer<typeof CreateReportResponseSchema>;

// Every pattern below admits no space, so no free-text message can be sent (E-SAFE-02, PC3C-47).

/** One stack frame of a client error report: a file, a line and a column (E-SAFE-02). */
export const ClientErrorFrameSchema = z
  .object({
    file: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_\-/.@]+$/),
    line: z.number().int().min(0).max(10_000_000),
    column: z.number().int().min(0).max(10_000_000),
  })
  .meta({ id: 'ClientErrorFrame' });

export type ClientErrorFrame = z.infer<typeof ClientErrorFrameSchema>;

/**
 * The body of `POST /v1/client-errors` (E-SAFE-02): the fixed schema and nothing else.
 * Unknown keys are dropped.
 */
export const CreateClientErrorBodySchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9_$.]+$/),
    code: z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/),
    route: z
      .string()
      .min(1)
      .max(200)
      .regex(/^\/[A-Za-z0-9_\-/[\]().+]*$/)
      .nullable(),
    component: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9_$.]+$/)
      .nullable(),
    appVersion: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/),
    platform: z.enum(['ios', 'android', 'web']),
    frames: z.array(ClientErrorFrameSchema).max(20),
    requestId: z.uuid().nullable(),
  })
  .meta({ id: 'CreateClientErrorBody' });

export type CreateClientErrorBody = z.infer<typeof CreateClientErrorBodySchema>;
