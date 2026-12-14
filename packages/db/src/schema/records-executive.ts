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
import { measures } from './records.ts';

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
