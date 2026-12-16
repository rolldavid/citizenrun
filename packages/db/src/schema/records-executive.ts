import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { offices } from './civic.ts';
import { people } from './people.ts';
import { issueFamilies, measures } from './records.ts';
import { issues } from './reference.ts';

// T-executive_actions (MIG-DL17-01). Not re-exported by schema/index.ts: it is reached only
// through the records entry (CTL-109). Loaded from a `records` bundle per scope part; the id is
// civicId('executive_actions', source_key).

/**
 * One executive act of an office: a bill signed or vetoed, an order, a tie-breaking vote, a 287(g)
 * agreement or a mayoral veto, in the source's own words, with the holder on its date when the
 * officeholder rows place one there.
 */
export const executiveActions = pgTable(
  'executive_actions',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    kind: text('kind').notNull(),
    scope: text('scope').notNull(),
    officeId: uuid('office_id').notNull(),
    personId: uuid('person_id'),
    holderBasis: text('holder_basis'),
    holderConflict: boolean('holder_conflict').notNull(),
    measureKey: text('measure_key'),
    measureId: uuid('measure_id'),
    identifier: text('identifier'),
    title: text('title').notNull(),
    actionDate: date('action_date', { mode: 'string' }).notNull(),
    actionText: text('action_text').notNull(),
    number: text('number'),
    agreementModel: text('agreement_model'),
    sourceUrl: text('source_url').notNull(),
    documentUrl: text('document_url'),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'executive_actions_office_id_fkey',
      columns: [table.officeId],
      foreignColumns: [offices.id],
    }),
    foreignKey({
      name: 'executive_actions_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'executive_actions_measure_id_fkey',
      columns: [table.measureId],
      foreignColumns: [measures.id],
    }),
    unique('executive_actions_source_key_key').on(table.sourceKey),
    check(
      'executive_actions_source_key_check',
      sql`source_key ~ '^exec:(US|[A-Z]{2}):[a-z_0-9]+:.+$' and char_length(source_key) <= 300`,
    ),
    check(
      'executive_actions_kind_check',
      sql`kind in (
    'bill_signed', 'bill_vetoed', 'bill_line_item_veto', 'bill_pocket_veto', 'bill_became_law_unsigned',
    'veto_overridden', 'executive_order', 'tie_breaking_vote', 'agreement_287g', 'matter_vetoed')`,
    ),
    check('executive_actions_scope_check', sql`scope ~ '^(US|[A-Z]{2})$'`),
    check(
      'executive_actions_holder_check',
      sql`(person_id is null) = (holder_basis is null)
    and holder_basis in ('term_dates', 'term_dates_and_source')`,
    ),
    check(
      'executive_actions_measure_check',
      sql`(kind in ('bill_signed', 'bill_vetoed', 'bill_line_item_veto', 'bill_pocket_veto', 'bill_became_law_unsigned',
              'veto_overridden', 'matter_vetoed')) = (measure_key is not null)
    and (measure_id is null or measure_key is not null)`,
    ),
    check(
      'executive_actions_model_check',
      sql`(kind = 'agreement_287g') = (agreement_model is not null)
    and (agreement_model is null or agreement_model in ('jail_enforcement', 'task_force', 'warrant_service_officer'))`,
    ),
    check('executive_actions_source_url_check', sql`source_url like 'https://%'`),
    check('executive_actions_document_url_check', sql`document_url like 'https://%'`),
    index('executive_actions_person')
      .on(table.personId, table.actionDate.desc().nullsFirst())
      .where(sql`person_id is not null`),
    index('executive_actions_office').on(table.officeId, table.actionDate.desc().nullsFirst()),
    index('executive_actions_measure')
      .on(table.measureId)
      .where(sql`measure_id is not null`),
  ],
);

export type ExecutiveActionRow = typeof executiveActions.$inferSelect;
export type NewExecutiveActionRow = typeof executiveActions.$inferInsert;

// T-executive_action_labels (MIG-DL18-01). Loaded from a `records` bundle per scope part, after
// that part's actions; the id is civicId('executive_action_labels', source_key). No direction
// column exists: none reaches a bundle for an executive document.

/**
 * An executive action tied to an issue: by the two passes over an order's text (with its family),
 * by the one-pass fallback (no family), or by a published rule (no quote, no model).
 */
export const executiveActionLabels = pgTable(
  'executive_action_labels',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    executiveActionId: uuid('executive_action_id').notNull(),
    issueId: text('issue_id').notNull(),
    familyId: uuid('family_id'),
    quote: text('quote'),
    quoteSource: text('quote_source'),
    method: text('method').notNull(),
    ruleBasis: text('rule_basis'),
    rubricVersion: text('rubric_version'),
    model: text('model'),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'executive_action_labels_executive_action_id_fkey',
      columns: [table.executiveActionId],
      foreignColumns: [executiveActions.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'executive_action_labels_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    foreignKey({
      name: 'executive_action_labels_family_id_fkey',
      columns: [table.familyId],
      foreignColumns: [issueFamilies.id],
    }),
    unique('executive_action_labels_source_key_key').on(table.sourceKey),
    check('executive_action_labels_method_check', sql`method in ('two_pass', 'tag_only', 'rule')`),
    check('executive_action_labels_quote_source_check', sql`quote_source in ('text', 'title')`),
    check(
      'executive_action_labels_shape_check',
      sql`(method = 'two_pass' and family_id is not null and quote is not null and quote_source = 'text'
      and rubric_version is not null and model is not null and rule_basis is null)
    or (method = 'tag_only' and family_id is null and quote is not null and quote_source = 'text'
      and model is not null and rule_basis is null)
    or (method = 'rule' and family_id is null and quote is null and quote_source is null
      and model is null and rule_basis is not null)`,
    ),
    check(
      'executive_action_labels_rubric_version_check',
      sql`rubric_version ~ '^[0-9]{4}\\.[0-9]+$'`,
    ),
    index('executive_action_labels_action').on(table.executiveActionId),
    index('executive_action_labels_issue').on(table.issueId, table.executiveActionId),
  ],
);

export type ExecutiveActionLabelRow = typeof executiveActionLabels.$inferSelect;
export type NewExecutiveActionLabelRow = typeof executiveActionLabels.$inferInsert;
