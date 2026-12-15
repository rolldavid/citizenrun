import { z } from 'zod';
import { IsoDateSchema, IsoInstantSchema, SafeUrlSchema, text } from './common.ts';
import { OfficeKeySchema, PersonKeySchema, RecordScopeSchema } from './kinds-common.ts';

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
