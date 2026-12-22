import { z } from 'zod';
import {
  IsoDateSchema,
  IsoInstantSchema,
  RefIdSchema,
  SourceKeySchema,
  StateCodeSchema,
  text,
} from './common.ts';

export const CentsSchema = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
export const NonNegCentsSchema = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
export const FecCommitteeIdSchema = z.string().regex(/^C\d{8}$/);
export const FecCandidateIdSchema = z.string().regex(/^[HSP]\d[A-Z0-9]{2}\d{5}$/);
export const CycleSchema = z
  .int()
  .min(1976)
  .max(2100)
  .refine((n) => n % 2 === 0, 'a federal cycle is even');
export const WindowYearSchema = z.int().min(1976).max(2100); // a state window's cycle (F7)
export const MoneyScopeSchema = z.union([z.literal('federal'), StateCodeSchema]);
export const RecordScopeSchema = z.union([z.literal('US'), StateCodeSchema]);
export const PersonKeySchema = SourceKeySchema; // a people key or filing:<filing key> (F9)
export const OfficeKeySchema = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/); // an office's key is its slug
export const IssueIdSchema = RefIdSchema;
export const FamilyIdSchema = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*\.[a-z0-9]+(-[a-z0-9]+)*$/);
export const CountrySchema = z.string().regex(/^[A-Z]{2}$/);
export const RubricVersionSchema = z.string().regex(/^\d{4}\.\d+$/);
export const EntityKeySchema = z
  .string()
  .max(200)
  .regex(
    /^(fec:C\d{8}|org:[a-z0-9]+(-[a-z0-9]+)*|state:[A-Z]{2}(-[A-Z0-9]{2,8})?:[a-z0-9]+(-[a-z0-9]+)*)$/,
  ); // the scope of a state key may be local
export const GroupKeySchema = z
  .string()
  .max(200)
  .regex(/^group:[a-z0-9]+(-[a-z0-9]+)*$/);
export const BodyKeySchema = z
  .string()
  .max(80)
  .regex(/^(us-house|us-senate|[a-z]{2}-[a-z]+(-[a-z]+)*|legistar:[a-z0-9]+(-[a-z0-9]+)*)$/);
export const MeasurePartSchema = z
  .string()
  .max(80)
  .regex(/^(US|[A-Z]{2}|legistar:[a-z0-9]+(-[a-z0-9]+)*)$/);
export const FileNumbersSchema = z.array(z.int().min(1).max(99_999_999)).min(1).max(500);
export const LabelQuoteSchema = text(1000); // F12
export const CommitteeQuoteSchema = text(300);
export const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
export const HostPatternSchema = z
  .string()
  .max(253)
  .regex(/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/); // a host, or *.<domain> for its subdomains
/** True when `host` equals the pattern, or, for a `*.<domain>` pattern, ends in `.<domain>`; `<domain>` itself matches only when it is listed as its own pattern. The one matcher for official_hosts. */
export function hostMatchesPattern(pattern: string, host: string): boolean {
  return pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : host === pattern;
}
export const RubricPhraseSchema = text(120).refine(
  (s) => !/^would\b/i.test(s),
  'a phrase begins without "would"',
); // L-never-used

// Files both kinds carry ---------------------------------------------------------------------

const YES_MEANS_VALUES = ['advances', 'reverses'] as const;
const MEMBER_VOTE_OPTION_VALUES = [
  'yes',
  'no',
  'present',
  'abstain',
  'absent',
  'excused',
  'not_voting',
] as const;

/** record_overrides.value: the members of OverrideValue, snake case. No member exists for a claim. */
export const OverrideValueRowSchema = z.union([
  z.strictObject({ target_type: z.literal('money_row'), action: z.literal('withdraw') }),
  z.strictObject({
    target_type: z.literal('money_row'),
    action: z.literal('set'),
    amount_net_cents: CentsSchema,
    count: z.int().min(0).nullable(),
  }),
  z.strictObject({ target_type: z.literal('funding_none'), action: z.literal('under_review') }),
  z.strictObject({ target_type: z.literal('entity_link'), action: z.literal('withdraw') }),
  z.strictObject({ target_type: z.literal('entity_platform'), action: z.literal('set_platform') }),
  z.strictObject({ target_type: z.literal('finance_link'), action: z.literal('withdraw') }),
  z.strictObject({ target_type: z.literal('measure_label'), action: z.literal('withdraw') }),
  z.strictObject({
    target_type: z.literal('measure_label'),
    action: z.literal('set'),
    yes_means: z.enum(YES_MEANS_VALUES).nullable(),
    family_id: FamilyIdSchema.nullable(),
    clean: z.enum(['clean', 'mixed']),
  }),
  z.strictObject({
    target_type: z.literal('member_vote'),
    action: z.literal('set'),
    option: z.enum(MEMBER_VOTE_OPTION_VALUES),
  }),
  z.strictObject({ target_type: z.literal('member_vote'), action: z.literal('withdraw') }),
  z.strictObject({ target_type: z.literal('person_quote'), action: z.literal('withdraw') }),
  z.strictObject({ target_type: z.literal('person_document'), action: z.literal('withdraw') }),
  z.strictObject({ target_type: z.literal('committee_assignment'), action: z.literal('withdraw') }),
  z.strictObject({ target_type: z.literal('executive_action'), action: z.literal('withdraw') }),
  z.strictObject({ target_type: z.literal('topic_line'), action: z.literal('under_review') }),
  z.strictObject({ target_type: z.literal('entity_topic_link'), action: z.literal('withdraw') }),
]);
/** record_reports.source_official_value for a money_row report. */
export const SourceOfficialValueSchema = z.strictObject({
  amount_net_cents: CentsSchema,
  count: z.int().min(0).nullable(),
});
/** record_reports.source_official_value for a member_vote report. */
export const MemberVoteOfficialValueSchema = z.strictObject({
  option: z.enum(MEMBER_VOTE_OPTION_VALUES),
});
/** label_changes.old_value and new_value, by subject type. */
export const MeasureLabelLabelValueSchema = z.strictObject({
  issue_id: IssueIdSchema,
  family: FamilyIdSchema.nullable(),
  yes_means: z.enum(YES_MEANS_VALUES).nullable(),
  clean: z.enum(['clean', 'mixed']).nullable(),
  status: z.enum(['tagged', 'audited', 'withdrawn']),
});
export const EntityTopicLinkLabelValueSchema = z.strictObject({
  issue_id: IssueIdSchema,
  status: z.enum(['queued', 'listed', 'rejected', 'withdrawn']),
  basis: z.enum(['name', 'own_statement', 'connected_org_statement']).nullable(),
});
export const EntityLinkLabelValueSchema = z.strictObject({
  link_type: z.enum([
    'affiliated_transfer',
    'connected_org',
    'own_words',
    'funded_by',
    'transfer_to',
  ]),
  to_key: EntityKeySchema,
  shown: z.boolean(),
});
export const EntityPlatformLabelValueSchema = z.strictObject({ is_platform: z.boolean() });
export const EntityDisplayNameLabelValueSchema = z.strictObject({ display_name: text(300) });

const LABEL_VALUE: Readonly<Record<string, z.ZodType>> = {
  measure_label: MeasureLabelLabelValueSchema,
  entity_topic_link: EntityTopicLinkLabelValueSchema,
  entity_link: EntityLinkLabelValueSchema,
  entity_platform: EntityPlatformLabelValueSchema,
  entity_display_name: EntityDisplayNameLabelValueSchema,
};

export const BLabelChangeSchema = z
  .strictObject({
    source_key: SourceKeySchema, // <subject type>|<subject key>|<YYYY-MM-DD>|<n>
    subject_type: z.enum([
      'measure_label',
      'entity_topic_link',
      'entity_link',
      'entity_platform',
      'entity_display_name',
    ]),
    subject_key: SourceKeySchema,
    measure_key: SourceKeySchema.nullable(),
    entity_key: EntityKeySchema.nullable(),
    issue_id: IssueIdSchema.nullable(),
    old_value: z.record(z.string(), z.unknown()).nullable(), // shapes of label_changes.old_value, by subject type
    new_value: z.record(z.string(), z.unknown()).nullable(),
    reason: z.enum([
      'rubric_edit',
      'new_text_version',
      'audit_correction',
      'dispute_upheld',
      'source_correction',
      'owner_review',
    ]),
    report_id: z.uuid().nullable(),
    changed_on: IsoDateSchema,
  })
  .superRefine((c, ctx) => {
    if (c.old_value === null && c.new_value === null) {
      ctx.addIssue({ code: 'custom', message: 'label_changes_values_check' });
    }
    const shape = LABEL_VALUE[c.subject_type];
    if (shape === undefined) {
      return;
    }
    if (c.subject_type === 'measure_label') {
      // The subject of a label change is the measure; the issue names the label.
      if (c.measure_key === null || c.issue_id === null || c.entity_key !== null) {
        ctx.addIssue({ code: 'custom', message: 'label_changes_kind_subject_check' });
      } else if (c.subject_key !== c.measure_key) {
        ctx.addIssue({ code: 'custom', message: 'subject_key must be the measure key' });
      }
    } else if (c.subject_type === 'entity_topic_link') {
      if (c.entity_key === null || c.issue_id === null || c.measure_key !== null) {
        ctx.addIssue({ code: 'custom', message: 'label_changes_kind_subject_check' });
      } else if (c.subject_key !== `${c.entity_key}|${c.issue_id}`) {
        ctx.addIssue({ code: 'custom', message: 'subject_key must be the topic link key' });
      }
    } else if (c.entity_key === null || c.measure_key !== null) {
      ctx.addIssue({ code: 'custom', message: 'label_changes_kind_subject_check' });
    }
    for (const side of ['old_value', 'new_value'] as const) {
      const value = c[side];
      if (value !== null && !shape.safeParse(value).success) {
        ctx.addIssue({
          code: 'custom',
          message: `${side} is not the ${c.subject_type} shape`,
          path: [side],
        });
      }
    }
  });

export const RecordTargetTypeSchema = z.enum([
  'member_vote',
  'measure_label',
  'claim',
  'person_quote',
  'money_row',
  'topic_line',
  'funding_none',
  'entity_topic_link',
  'entity_link',
  'entity_platform',
  'finance_link',
  'person_document',
  'committee_assignment',
  'executive_action',
]);

export const BOverrideResolutionSchema = z
  .strictObject({
    source_key: z.uuid(), // the override id
    override_id: z.uuid(),
    target_type: RecordTargetTypeSchema,
    target_key: SourceKeySchema,
    source: z.enum(['repository', 'bucket']),
  })
  .refine((r) => r.source_key === r.override_id, 'source_key must be the override id');

export const BRecordReportResolutionSchema = z
  .strictObject({
    source_key: z.uuid(), // the report id
    report_id: z.uuid(),
    target_key: SourceKeySchema,
    source_check: z.enum([
      'supported',
      'source_differs',
      'not_supported',
      'host_not_allowed',
      'unreachable',
    ]),
    official_value: z.record(z.string(), z.unknown()).nullable(), // null, or one of the two official value shapes (a refinement)
    result: z.enum(['fixed', 'not_supported']),
    checked_at: IsoInstantSchema,
  })
  .superRefine((r, ctx) => {
    if (r.source_key !== r.report_id) {
      ctx.addIssue({ code: 'custom', message: 'source_key must be the report id' });
    }
    if (r.result === 'fixed' && r.source_check !== 'source_differs') {
      ctx.addIssue({ code: 'custom', message: 'record_reports_check_shape_check' });
    }
    if (
      r.official_value !== null &&
      !SourceOfficialValueSchema.safeParse(r.official_value).success &&
      !MemberVoteOfficialValueSchema.safeParse(r.official_value).success
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'official_value is not a source official value',
        path: ['official_value'],
      });
    }
  });
