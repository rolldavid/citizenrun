import { z } from 'zod';
import { IsoDateSchema, IsoInstantSchema, SafeUrlSchema, text } from './common.ts';
import {
  FamilyIdSchema,
  IssueIdSchema,
  LabelQuoteSchema,
  OfficeKeySchema,
  PersonKeySchema,
  RecordScopeSchema,
  RubricVersionSchema,
} from './kinds-common.ts';

// B-executive_actions (T-executive_actions): one executive act of an office, with the holder on its
// date when the officeholder rows place one there. The refinements repeat the table's checks; each
// issue message is the constraint's name. The loader checks the key with L-record-keys' parser.

/** The acts an office's holder takes (T-executive_actions `kind`). */
export const EXECUTIVE_ACTION_KINDS = [
  'bill_signed',
  'bill_vetoed',
  'bill_line_item_veto',
  'bill_pocket_veto',
  'bill_became_law_unsigned',
  'veto_overridden',
  'executive_order',
  'tie_breaking_vote',
  'agreement_287g',
  'matter_vetoed',
] as const;
export type ExecutiveActionKind = (typeof EXECUTIVE_ACTION_KINDS)[number];

/** The kinds about a bill: their key's reference is the bill's measure key. */
export const EXECUTIVE_BILL_KINDS = [
  'bill_signed',
  'bill_vetoed',
  'bill_line_item_veto',
  'bill_pocket_veto',
  'bill_became_law_unsigned',
] as const satisfies readonly ExecutiveActionKind[];

/** The kinds that name a measure (executive_actions_measure_check). */
export const EXECUTIVE_MEASURE_KINDS = [
  ...EXECUTIVE_BILL_KINDS,
  'veto_overridden',
  'matter_vetoed',
] as const satisfies readonly ExecutiveActionKind[];

/** The support models of a 287(g) agreement (executive_actions_model_check). */
export const AGREEMENT_287G_MODELS = [
  'jail_enforcement',
  'task_force',
  'warrant_service_officer',
] as const;
export type Agreement287gModel = (typeof AGREEMENT_287G_MODELS)[number];

/** How the holder on the act's date was found (executive_actions_holder_check). */
export const EXECUTIVE_HOLDER_BASES = ['term_dates', 'term_dates_and_source'] as const;
export type ExecutiveHolderBasis = (typeof EXECUTIVE_HOLDER_BASES)[number];

/** executive_actions_source_key_check, at most this many characters. */
export const EXECUTIVE_ACTION_KEY_MAX = 300;
const EXECUTIVE_KEY = /^exec:(US|[A-Z]{2}):[a-z_0-9]+:.+$/; // executive_actions_source_key_check
const MEASURE_KEY =
  /^(congress:[0-9]{1,3}:[a-z]+:[0-9]+|openstates:ocd-bill\/[0-9a-f-]{36}|legistar:[a-z0-9]+(-[a-z0-9]+)*:[0-9]+)$/; // measures_source_key_check
const MEASURE_KINDS: readonly string[] = EXECUTIVE_MEASURE_KINDS;

function check(ctx: z.RefinementCtx, ok: boolean, name: string): void {
  if (!ok) {
    ctx.addIssue({ code: 'custom', message: name });
  }
}

/** One executive action row of `executive_actions/<scope>.ndjson.gz`. */
export const BExecutiveActionSchema = z
  .strictObject({
    key: z.string().max(EXECUTIVE_ACTION_KEY_MAX), // exec:<scope>:<kind>:<ref> (L-record-keys)
    kind: z.enum(EXECUTIVE_ACTION_KINDS),
    scope: RecordScopeSchema,
    office_key: OfficeKeySchema,
    person_key: PersonKeySchema.nullable(),
    holder_basis: z.enum(EXECUTIVE_HOLDER_BASES).nullable(),
    holder_conflict: z.boolean(),
    measure_key: z.string().regex(MEASURE_KEY).nullable(),
    identifier: text(80).nullable(),
    title: text(2000),
    action_date: IsoDateSchema,
    action_text: text(500),
    number: text(40).nullable(),
    agreement_model: z.enum(AGREEMENT_287G_MODELS).nullable(),
    source_url: SafeUrlSchema,
    document_url: SafeUrlSchema.nullable(),
    checked_at: IsoInstantSchema,
  })
  .superRefine((a, ctx) => {
    check(ctx, EXECUTIVE_KEY.test(a.key), 'executive_actions_source_key_check');
    check(
      ctx,
      a.key.startsWith(`exec:${a.scope}:${a.kind}:`),
      'key must be the executive action key of its scope and kind',
    );
    check(
      ctx,
      (a.person_key === null) === (a.holder_basis === null),
      'executive_actions_holder_check',
    );
    check(
      ctx,
      !a.holder_conflict || a.person_key === null,
      'a holder conflict leaves the person unset',
    );
    check(
      ctx,
      MEASURE_KINDS.includes(a.kind) === (a.measure_key !== null),
      'executive_actions_measure_check',
    );
    check(
      ctx,
      (a.kind === 'agreement_287g') === (a.agreement_model !== null),
      'executive_actions_model_check',
    );
  });
export type BExecutiveAction = z.infer<typeof BExecutiveActionSchema>;

// B-executive_action_labels (T-executive_action_labels): an executive action tied to an issue by
// the two passes over an executive order's text, by the one-pass fallback, or by a published rule.
// No field holds a direction: none reaches a bundle for an executive document (R2).

/** How an executive action label was made (executive_action_labels_method_check). */
export const EXECUTIVE_LABEL_METHODS = ['two_pass', 'tag_only', 'rule'] as const;
export type ExecutiveLabelMethod = (typeof EXECUTIVE_LABEL_METHODS)[number];

/** Where a label's quote stands (executive_action_labels_quote_source_check). */
export const EXECUTIVE_LABEL_QUOTE_SOURCES = ['text', 'title'] as const;

/** A rule entry's id (DATA-records-executive-action-issues), the `rule_basis` of a rule label. */
export const ExecutiveRuleIdSchema = z
  .string()
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** The kinds of action whose subject a statute fixes, so a published rule ties them to an issue. */
export const EXECUTIVE_RULE_KINDS = [
  'agreement_287g',
] as const satisfies readonly ExecutiveActionKind[];
/** The kinds of action whose own text is labelled by the passes. */
export const EXECUTIVE_DOCUMENT_KINDS = [
  'executive_order',
] as const satisfies readonly ExecutiveActionKind[];
const RULE_KINDS: readonly string[] = EXECUTIVE_RULE_KINDS;
const DOCUMENT_KINDS: readonly string[] = EXECUTIVE_DOCUMENT_KINDS;

/** The kind named by an executive action key, or null when the key has no kind part. */
function kindOfActionKey(key: string): string | null {
  return EXECUTIVE_KEY.test(key) ? (key.split(':')[2] ?? null) : null;
}

/** One label row of `executive_action_labels/<scope>.ndjson.gz`. */
export const BExecutiveActionLabelSchema = z
  .strictObject({
    source_key: z.string().max(600), // <executive action key>|<issue id>|<family id or empty>
    action_key: z.string().max(EXECUTIVE_ACTION_KEY_MAX),
    issue_id: IssueIdSchema,
    family_id: FamilyIdSchema.nullable(),
    quote: LabelQuoteSchema.nullable(),
    quote_source: z.enum(EXECUTIVE_LABEL_QUOTE_SOURCES).nullable(),
    method: z.enum(EXECUTIVE_LABEL_METHODS),
    rule_basis: ExecutiveRuleIdSchema.nullable(),
    rubric_version: RubricVersionSchema.nullable(),
    model: text(60).nullable(),
    checked_at: IsoInstantSchema,
  })
  .superRefine((l, ctx) => {
    check(ctx, EXECUTIVE_KEY.test(l.action_key), 'executive_actions_source_key_check');
    check(
      ctx,
      l.source_key === `${l.action_key}|${l.issue_id}|${l.family_id ?? ''}`,
      'source_key must be the label key',
    );
    check(
      ctx,
      l.family_id === null || l.family_id.startsWith(`${l.issue_id}.`),
      'family_id must be a family of issue_id',
    );
    check(
      ctx,
      (l.method === 'two_pass' &&
        l.family_id !== null &&
        l.quote !== null &&
        l.quote_source === 'text' &&
        l.rubric_version !== null &&
        l.model !== null &&
        l.rule_basis === null) ||
        (l.method === 'tag_only' &&
          l.family_id === null &&
          l.quote !== null &&
          l.quote_source === 'text' &&
          l.model !== null &&
          l.rule_basis === null) ||
        (l.method === 'rule' &&
          l.family_id === null &&
          l.quote === null &&
          l.quote_source === null &&
          l.model === null &&
          l.rule_basis !== null),
      'executive_action_labels_shape_check',
    );
    const kind = kindOfActionKey(l.action_key);
    check(
      ctx,
      kind !== null &&
        (l.method === 'rule' ? RULE_KINDS.includes(kind) : DOCUMENT_KINDS.includes(kind)),
      'a rule label is on a rule kind, a pass label on an executive order',
    );
  });
export type BExecutiveActionLabel = z.infer<typeof BExecutiveActionLabelSchema>;
