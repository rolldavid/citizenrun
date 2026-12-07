import { z } from 'zod';
import { RecordTargetTypeSchema } from '../bundle/kinds-common.ts';
import { FUNDING_TEMPLATE_IDS, RECORD_TEMPLATE_IDS } from '../record/templates.ts';
import { MEMBER_VOTE_OPTIONS, YES_MEANS } from '../record/vocab.ts';
import { pageSchema } from './common.ts';

// The dispute and correction shapes of the records and funding feature (REC), the line every
// record or funding route sends, and the override value the read-time layer applies.

export type { RenderedLine, TemplateId } from '../record/templates.ts';

/** Every record target type; the bundle's one list, named for the API. */
export const RecordTargetTypeApiSchema = RecordTargetTypeSchema.meta({ id: 'RecordTargetType' });
export type RecordTargetType = z.infer<typeof RecordTargetTypeApiSchema>;

/** The targets built for the money part of the feature (E-REC-05). */
export const MoneyTargetTypeSchema = z
  .enum(['money_row', 'entity_link', 'entity_platform', 'finance_link', 'funding_none'])
  .meta({ id: 'MoneyTargetType' });
export type MoneyTargetType = z.infer<typeof MoneyTargetTypeSchema>;
export const MONEY_TARGET_TYPES = MoneyTargetTypeSchema.options;

export const RecordReportReasonSchema = z
  .enum([
    'wrong_value',
    'wrong_person',
    'wrong_placement',
    'not_netted',
    'not_theirs',
    'newer_statement',
    'missing',
  ])
  .meta({ id: 'RecordReportReason' });
export type RecordReportReason = z.infer<typeof RecordReportReasonSchema>;

export const RecordReportStatusSchema = z
  .enum(['open', 'upheld', 'rejected'])
  .meta({ id: 'RecordReportStatus' });
export type RecordReportStatus = z.infer<typeof RecordReportStatusSchema>;

export const RecordReportChannelSchema = z
  .enum(['app', 'support_form'])
  .meta({ id: 'RecordReportChannel' });
export type RecordReportChannel = z.infer<typeof RecordReportChannelSchema>;

export const RecordHoldStatusSchema = z
  .enum(['active', 'released'])
  .meta({ id: 'RecordHoldStatus' });
export type RecordHoldStatus = z.infer<typeof RecordHoldStatusSchema>;

export const RecordOverrideStatusSchema = z
  .enum(['active', 'retired'])
  .meta({ id: 'RecordOverrideStatus' });
export type RecordOverrideStatus = z.infer<typeof RecordOverrideStatusSchema>;

export const RecordReportResolutionSchema = z
  .enum(['pending', 'fixed', 'not_supported'])
  .meta({ id: 'RecordReportResolution' });
export type RecordReportResolution = z.infer<typeof RecordReportResolutionSchema>;

export const RecordSourceCheckSchema = z
  .enum(['supported', 'source_differs', 'not_supported', 'host_not_allowed', 'unreachable'])
  .meta({ id: 'RecordSourceCheck' });
export type RecordSourceCheck = z.infer<typeof RecordSourceCheckSchema>;

export const HoldReleaseReasonSchema = z
  .enum(['upheld', 'rejected', 'fixed', 'admin', 'recomputed', 'target_gone'])
  .meta({ id: 'HoldReleaseReason' });
export type HoldReleaseReason = z.infer<typeof HoldReleaseReasonSchema>;

export const HoldPlacedBySchema = z.enum(['report', 'admin', 'split']).meta({ id: 'HoldPlacedBy' });
export type HoldPlacedBy = z.infer<typeof HoldPlacedBySchema>;

export const LabelChangeReasonSchema = z
  .enum([
    'rubric_edit',
    'new_text_version',
    'audit_correction',
    'dispute_upheld',
    'source_correction',
    'owner_review',
  ])
  .meta({ id: 'LabelChangeReason' });
export type LabelChangeReason = z.infer<typeof LabelChangeReasonSchema>;

/** A line a person reads: a template id and its scalar values; the client renders it from the catalog. */
export const RenderedLineSchema = z
  .object({
    template: z.enum([...FUNDING_TEMPLATE_IDS, ...RECORD_TEMPLATE_IDS]),
    values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  })
  .meta({ id: 'RenderedLine' });

/** An official link built from stored ids (L-money-links), with its label and host. */
export const ReceiptLinkSchema = z
  .object({
    label: RenderedLineSchema,
    url: z.url().startsWith('https://'),
    host: z.string(),
  })
  .meta({ id: 'ReceiptLink' });
export type ReceiptLink = z.infer<typeof ReceiptLinkSchema>;

/** What a reportable item carries, sent back as received in a report. */
export const ReportTargetSchema = z
  .object({
    targetType: RecordTargetTypeApiSchema,
    targetKey: z.string().min(1).max(300),
  })
  .meta({ id: 'ReportTarget' });
export type ReportTarget = z.infer<typeof ReportTargetSchema>;

/** The body of `POST /v1/record-reports` (E-REC-05). */
export const RecordReportInputSchema = z
  .object({
    targetType: RecordTargetTypeApiSchema,
    targetKey: z.string().min(1).max(300),
    sourceUrl: z.string().min(1).max(2048),
    reason: RecordReportReasonSchema,
    note: z.string().trim().min(1).max(1000).nullable().optional(),
  })
  .meta({ id: 'RecordReportInput' });
export type RecordReportInput = z.infer<typeof RecordReportInputSchema>;

export const RecordReportCreatedSchema = z
  .object({
    id: z.uuid(),
    held: z.boolean(),
    dueAt: z.iso.datetime(),
  })
  .meta({ id: 'RecordReportCreated' });
export type RecordReportCreated = z.infer<typeof RecordReportCreatedSchema>;

const CorrectionTargetTypeSchema = z.union([
  RecordTargetTypeApiSchema,
  z.literal('entity_display_name'),
]);

/** One entry of the public change log (E-REC-06). */
export const CorrectionItemSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['label_change', 'correction']),
    date: z.iso.date(),
    targetType: CorrectionTargetTypeSchema,
    subject: z.object({
      kind: z.enum(['measure', 'committee', 'person']),
      key: z.string(),
      name: z.string(),
      href: z.string(),
    }),
    line: RenderedLineSchema,
  })
  .meta({ id: 'CorrectionItem' });
export type CorrectionItem = z.infer<typeof CorrectionItemSchema>;

/** The query of `GET /v1/corrections` (E-REC-06). */
export const ListCorrectionsQuerySchema = z.object({
  targetType: CorrectionTargetTypeSchema.optional(),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListCorrectionsQuery = z.infer<typeof ListCorrectionsQuerySchema>;

export const CorrectionsPageSchema = pageSchema(CorrectionItemSchema, 'CorrectionsPage');
export type CorrectionsPage = z.infer<typeof CorrectionsPageSchema>;

/** The correction an override applies at read time, by target type; no value holds typed text. */
export const OverrideValueSchema = z
  .union([
    z.strictObject({ targetType: z.literal('money_row'), action: z.literal('withdraw') }),
    z.strictObject({
      targetType: z.literal('money_row'),
      action: z.literal('set'),
      amountNetCents: z.number().int().min(0),
      count: z.number().int().min(0).nullable(),
    }),
    z.strictObject({ targetType: z.literal('funding_none'), action: z.literal('under_review') }),
    z.strictObject({ targetType: z.literal('entity_link'), action: z.literal('withdraw') }),
    z.strictObject({
      targetType: z.literal('entity_platform'),
      action: z.literal('set_platform'),
    }),
    z.strictObject({ targetType: z.literal('finance_link'), action: z.literal('withdraw') }),
    z.strictObject({ targetType: z.literal('measure_label'), action: z.literal('withdraw') }),
    z.strictObject({
      targetType: z.literal('measure_label'),
      action: z.literal('set'),
      yesMeans: z.enum(YES_MEANS).nullable(),
      familyId: z
        .string()
        .max(120)
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*\.[a-z0-9]+(-[a-z0-9]+)*$/)
        .nullable(),
      clean: z.enum(['clean', 'mixed']),
    }),
    z.strictObject({
      targetType: z.literal('member_vote'),
      action: z.literal('set'),
      option: z.enum(MEMBER_VOTE_OPTIONS),
    }),
    z.strictObject({ targetType: z.literal('member_vote'), action: z.literal('withdraw') }),
    z.strictObject({ targetType: z.literal('person_quote'), action: z.literal('withdraw') }),
    z.strictObject({ targetType: z.literal('topic_line'), action: z.literal('under_review') }),
    z.strictObject({ targetType: z.literal('entity_topic_link'), action: z.literal('withdraw') }),
  ])
  .meta({ id: 'OverrideValue' });
export type OverrideValue = z.infer<typeof OverrideValueSchema>;
