import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.ts';
import { dataBundles } from './bundles.ts';
import { removalRequests } from './moderation.ts';
import { people } from './people.ts';
import { issues } from './reference.ts';
import { donorEntities } from './money.ts';

// The dispute tables (T-record_reports to T-record_notices). Not re-exported by schema/index.ts:
// they are reached only through the records entry (CTL-109). Reports, holds, overrides and
// notices are written by the API and the worker; `label_changes` is loaded from bundles.

/** A sourced dispute on a record or money item (T-record_reports). */
export const recordReports = pgTable(
  'record_reports',
  {
    id: uuid('id').primaryKey(),
    reporterId: uuid('reporter_id'),
    channel: text('channel').notNull(),
    removalRequestId: uuid('removal_request_id'),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id'),
    personId: uuid('person_id'),
    issueId: text('issue_id'),
    measureId: uuid('measure_id'),
    targetKey: text('target_key').notNull(),
    sourceUrl: text('source_url').notNull(),
    sourceHost: text('source_host').notNull(),
    reason: text('reason').notNull(),
    note: text('note'),
    status: text('status').notNull().default('open'),
    dueAt: timestamp('due_at', { withTimezone: true, mode: 'date' }).notNull(),
    electionWindow: boolean('election_window').notNull(),
    exportedAt: timestamp('exported_at', { withTimezone: true, mode: 'date' }),
    sourceCheck: text('source_check'),
    sourceOfficialValue: jsonb('source_official_value'),
    sourceCheckedAt: timestamp('source_checked_at', { withTimezone: true, mode: 'date' }),
    resolution: text('resolution'),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'date' }),
    decidedBy: uuid('decided_by'),
    decisionNote: text('decision_note'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'record_reports_reporter_id_fkey',
      columns: [table.reporterId],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'record_reports_removal_request_id_fkey',
      columns: [table.removalRequestId],
      foreignColumns: [removalRequests.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'record_reports_decided_by_fkey',
      columns: [table.decidedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check('record_reports_channel_check', sql`channel in ('app', 'support_form')`),
    check(
      'record_reports_target_type_check',
      sql`target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link', 'person_document',
    'committee_assignment', 'executive_action')`,
    ),
    check(
      'record_reports_target_check',
      sql`(target_type = 'topic_line' and target_id is null and person_id is not null and issue_id is not null)
    or (target_type = 'funding_none' and target_id is null and person_id is not null)
    or (target_type not in ('topic_line', 'funding_none') and target_id is not null)`,
    ),
    check(
      'record_reports_target_parts_check',
      sql`(target_type not in ('member_vote', 'claim', 'person_quote', 'finance_link', 'person_document',
    'committee_assignment') or person_id is not null)
    and (target_type not in ('member_vote', 'measure_label') or measure_id is not null)
    and (target_type <> 'entity_topic_link' or issue_id is not null)`,
    ),
    check(
      'record_reports_reason_check',
      sql`reason in (
    'wrong_value', 'wrong_person', 'wrong_placement', 'not_netted', 'not_theirs', 'newer_statement', 'missing')`,
    ),
    check('record_reports_status_check', sql`status in ('open', 'upheld', 'rejected')`),
    check('record_reports_decided_check', sql`(status = 'open') = (decided_at is null)`),
    check('record_reports_resolution_check', sql`resolution in ('fixed', 'not_supported')`),
    check(
      'record_reports_source_check_check',
      sql`source_check in (
    'supported', 'source_differs', 'not_supported', 'host_not_allowed', 'unreachable')`,
    ),
    check(
      'record_reports_check_shape_check',
      sql`(source_check is null) = (source_checked_at is null)
    and (source_check is null) = (resolution is null)
    and (source_official_value is null or source_check is not null)
    and (resolution is distinct from 'fixed'
         or (target_type in ('member_vote', 'money_row') and source_check is not distinct from 'source_differs'))`,
    ),
    check('record_reports_source_url_check', sql`source_url like 'https://%'`),
    check('record_reports_source_host_check', sql`source_host ~ '^[a-z0-9.-]+$'`),
    index('record_reports_queue')
      .on(table.dueAt)
      .where(sql`status = 'open'`),
    index('record_reports_target').on(table.targetType, table.targetKey, table.status),
    index('record_reports_measure')
      .on(table.measureId, table.createdAt)
      .where(sql`measure_id is not null`),
    index('record_reports_reporter')
      .on(table.reporterId, table.id)
      .where(sql`reporter_id is not null`),
    index('record_reports_decided')
      .on(table.decidedAt)
      .where(sql`decided_at is not null`),
    index('record_reports_unexported')
      .on(table.id)
      .where(sql`status = 'open' and exported_at is null`),
  ],
);

export type RecordReportRow = typeof recordReports.$inferSelect;
export type NewRecordReportRow = typeof recordReports.$inferInsert;

/** An item hidden while a sourced dispute is open, or by an admin's hand (T-record_holds). */
export const recordHolds = pgTable(
  'record_holds',
  {
    id: uuid('id').primaryKey(),
    reportId: uuid('report_id'),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id'),
    personId: uuid('person_id'),
    issueId: text('issue_id'),
    measureId: uuid('measure_id'),
    targetKey: text('target_key').notNull(),
    status: text('status').notNull().default('active'),
    placedBy: text('placed_by').notNull(),
    placedByUser: uuid('placed_by_user'),
    releasedAt: timestamp('released_at', { withTimezone: true, mode: 'date' }),
    releasedBy: uuid('released_by'),
    releaseReason: text('release_reason'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'record_holds_report_id_fkey',
      columns: [table.reportId],
      foreignColumns: [recordReports.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'record_holds_placed_by_user_fkey',
      columns: [table.placedByUser],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'record_holds_released_by_fkey',
      columns: [table.releasedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check(
      'record_holds_target_type_check',
      sql`target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link', 'person_document',
    'committee_assignment', 'executive_action')`,
    ),
    check(
      'record_holds_target_check',
      sql`(target_type = 'topic_line' and target_id is null and person_id is not null and issue_id is not null)
    or (target_type = 'funding_none' and target_id is null and person_id is not null)
    or (target_type = 'claim' and target_id is null and person_id is not null and target_key like '%|*')
    or (target_type not in ('topic_line', 'funding_none') and target_id is not null)`,
    ),
    check(
      'record_holds_target_parts_check',
      sql`(target_type not in ('member_vote', 'claim', 'person_quote', 'finance_link', 'person_document',
    'committee_assignment') or person_id is not null)
    and (target_type not in ('member_vote', 'measure_label') or measure_id is not null)
    and (target_type <> 'entity_topic_link' or issue_id is not null)`,
    ),
    check('record_holds_placed_by_check', sql`placed_by in ('report', 'admin', 'split')`),
    check('record_holds_status_check', sql`status in ('active', 'released')`),
    check(
      'record_holds_released_check',
      sql`(status = 'active' and released_at is null and release_reason is null)
    or (status = 'released' and released_at is not null and release_reason is not null)`,
    ),
    check(
      'record_holds_release_reason_check',
      sql`release_reason in (
    'upheld', 'rejected', 'fixed', 'admin', 'recomputed', 'target_gone')`,
    ),
    uniqueIndex('record_holds_one_target')
      .on(table.targetType, table.targetKey)
      .where(sql`status = 'active'`),
    uniqueIndex('record_holds_one_measure')
      .on(table.measureId)
      .where(sql`status = 'active' and target_type = 'measure_label'`),
    index('record_holds_active_person')
      .on(table.personId)
      .where(sql`status = 'active' and person_id is not null`),
    index('record_holds_active_measure')
      .on(table.measureId)
      .where(sql`status = 'active' and measure_id is not null`),
    index('record_holds_active_entity')
      .on(table.targetId)
      .where(
        sql`status = 'active' and target_type in ('entity_topic_link', 'entity_link', 'entity_platform', 'money_row')`,
      ),
    index('record_holds_guard')
      .on(table.measureId, table.releasedAt)
      .where(sql`release_reason = 'rejected'`),
    index('record_holds_released')
      .on(table.releasedAt)
      .where(sql`released_at is not null`),
  ],
);

export type RecordHoldRow = typeof recordHolds.$inferSelect;
export type NewRecordHoldRow = typeof recordHolds.$inferInsert;

/** An upheld correction applied at read time until a bundle carries it (T-record_overrides). */
export const recordOverrides = pgTable(
  'record_overrides',
  {
    id: uuid('id').primaryKey(),
    reportId: uuid('report_id'),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id'),
    personId: uuid('person_id'),
    issueId: text('issue_id'),
    measureId: uuid('measure_id'),
    targetKey: text('target_key').notNull(),
    action: text('action').notNull(),
    value: jsonb('value').notNull(),
    sourceUrl: text('source_url'),
    status: text('status').notNull().default('active'),
    createdBy: uuid('created_by'),
    exportedAt: timestamp('exported_at', { withTimezone: true, mode: 'date' }),
    retiredAt: timestamp('retired_at', { withTimezone: true, mode: 'date' }),
    retireReason: text('retire_reason'),
    retiredByBundleId: uuid('retired_by_bundle_id'),
    withdrawnBy: uuid('withdrawn_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'record_overrides_report_id_fkey',
      columns: [table.reportId],
      foreignColumns: [recordReports.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'record_overrides_created_by_fkey',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'record_overrides_retired_by_bundle_id_fkey',
      columns: [table.retiredByBundleId],
      foreignColumns: [dataBundles.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'record_overrides_withdrawn_by_fkey',
      columns: [table.withdrawnBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check(
      'record_overrides_target_type_check',
      sql`target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link', 'person_document',
    'committee_assignment', 'executive_action')`,
    ),
    check(
      'record_overrides_target_check',
      sql`(target_type = 'topic_line' and target_id is null and person_id is not null and issue_id is not null)
    or (target_type = 'funding_none' and target_id is null and person_id is not null)
    or (target_type not in ('topic_line', 'funding_none') and target_id is not null)`,
    ),
    check(
      'record_overrides_action_check',
      sql`action in ('withdraw', 'set', 'set_platform', 'under_review')`,
    ),
    check('record_overrides_source_url_check', sql`source_url like 'https://%'`),
    check('record_overrides_status_check', sql`status in ('active', 'retired')`),
    check(
      'record_overrides_retired_check',
      sql`(status = 'active' and retired_at is null and retire_reason is null)
    or (status = 'retired' and retired_at is not null and retire_reason is not null
        and retire_reason in ('carried_by_bundle', 'withdrawn'))`,
    ),
    check(
      'record_overrides_bundle_check',
      sql`(retire_reason is not distinct from 'carried_by_bundle') = (retired_by_bundle_id is not null)`,
    ),
    uniqueIndex('record_overrides_one_target')
      .on(table.targetType, table.targetKey)
      .where(sql`status = 'active'`),
    index('record_overrides_active_person')
      .on(table.personId)
      .where(sql`status = 'active' and person_id is not null`),
    index('record_overrides_active_measure')
      .on(table.measureId)
      .where(sql`status = 'active' and measure_id is not null`),
    index('record_overrides_retired')
      .on(table.retiredAt)
      .where(sql`retired_at is not null`),
  ],
);

export type RecordOverrideRow = typeof recordOverrides.$inferSelect;
export type NewRecordOverrideRow = typeof recordOverrides.$inferInsert;

/** The public change log of labels and committee facts, loaded from bundles (T-label_changes). */
export const labelChanges = pgTable(
  'label_changes',
  {
    id: uuid('id').primaryKey(),
    sourceKey: text('source_key').notNull(),
    bundleKind: text('bundle_kind').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectKey: text('subject_key').notNull(),
    // No foreign key: its table arrives with the records tables.
    measureId: uuid('measure_id'),
    entityId: uuid('entity_id'),
    issueId: text('issue_id'),
    oldValue: jsonb('old_value'),
    newValue: jsonb('new_value'),
    reason: text('reason').notNull(),
    reportId: uuid('report_id'),
    changedOn: date('changed_on', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'label_changes_entity_id_fkey',
      columns: [table.entityId],
      foreignColumns: [donorEntities.id],
    }),
    foreignKey({
      name: 'label_changes_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    foreignKey({
      name: 'label_changes_report_id_fkey',
      columns: [table.reportId],
      foreignColumns: [recordReports.id],
    }).onDelete('set null'),
    unique('label_changes_source_key_key').on(table.sourceKey),
    check('label_changes_bundle_kind_check', sql`bundle_kind in ('money', 'records')`),
    check(
      'label_changes_subject_type_check',
      sql`subject_type in (
    'measure_label', 'entity_topic_link', 'entity_link', 'entity_platform', 'entity_display_name')`,
    ),
    check(
      'label_changes_kind_subject_check',
      sql`(bundle_kind = 'records' and subject_type = 'measure_label' and measure_id is not null)
    or (bundle_kind = 'money' and subject_type <> 'measure_label' and entity_id is not null)`,
    ),
    check('label_changes_values_check', sql`old_value is not null or new_value is not null`),
    check(
      'label_changes_reason_check',
      sql`reason in (
    'rubric_edit', 'new_text_version', 'audit_correction', 'dispute_upheld', 'source_correction', 'owner_review')`,
    ),
    index('label_changes_recent').on(
      table.changedOn.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    index('label_changes_measure')
      .on(table.measureId, table.changedOn.desc().nullsFirst())
      .where(sql`measure_id is not null`),
    index('label_changes_entity')
      .on(table.entityId, table.changedOn.desc().nullsFirst())
      .where(sql`entity_id is not null`),
  ],
);

export type LabelChangeRow = typeof labelChanges.$inferSelect;
export type NewLabelChangeRow = typeof labelChanges.$inferInsert;

/**
 * The log of a notice run: each addressee and the send or the reason none was sent; no address is
 * ever stored here (T-record_notices).
 */
export const recordNotices = pgTable(
  'record_notices',
  {
    id: uuid('id').primaryKey(),
    runId: uuid('run_id').notNull(),
    kind: text('kind').notNull(),
    // No foreign key: its table arrives with the records tables.
    bodyId: uuid('body_id'),
    entityId: uuid('entity_id'),
    issueId: text('issue_id'),
    personId: uuid('person_id'),
    addressee: text('addressee').notNull(),
    delivery: text('delivery').notNull(),
    contactRef: text('contact_ref'),
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'date' }),
    failure: text('failure'),
    sentBy: uuid('sent_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'record_notices_entity_id_fkey',
      columns: [table.entityId],
      foreignColumns: [donorEntities.id],
    }),
    foreignKey({
      name: 'record_notices_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
    foreignKey({
      name: 'record_notices_person_id_fkey',
      columns: [table.personId],
      foreignColumns: [people.id],
    }),
    foreignKey({
      name: 'record_notices_sent_by_fkey',
      columns: [table.sentBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check('record_notices_kind_check', sql`kind in ('body_go_live', 'committee_listed')`),
    check('record_notices_addressee_check', sql`addressee in ('member', 'clerk', 'committee')`),
    check(
      'record_notices_shape_check',
      sql`(kind = 'body_go_live' and body_id is not null and entity_id is null and issue_id is null
      and ((addressee = 'member' and person_id is not null) or (addressee = 'clerk' and person_id is null)))
    or (kind = 'committee_listed' and addressee = 'committee' and entity_id is not null and issue_id is not null
      and body_id is null and person_id is null)`,
    ),
    check(
      'record_notices_delivery_check',
      sql`delivery in ('email', 'web_form', 'post', 'no_address')`,
    ),
    check(
      'record_notices_sent_check',
      sql`(delivery = 'no_address' and sent_at is null and contact_ref is null and failure is null and sent_by is null)
    or (delivery <> 'no_address' and contact_ref is not null and (sent_at is null or failure is null)
        and (failure is null or delivery = 'email') and (sent_by is null or sent_at is not null))`,
    ),
    check('record_notices_failure_check', sql`failure in ('send_failed', 'bounced')`),
    check('record_notices_contact_ref_check', sql`contact_ref ~ '^[0-9]{8}T[0-9]{6}Z/[0-9]{1,7}$'`),
    unique('record_notices_one_key')
      .on(
        table.runId,
        table.kind,
        table.bodyId,
        table.personId,
        table.entityId,
        table.issueId,
        table.addressee,
      )
      .nullsNotDistinct(),
    index('record_notices_run').on(table.runId),
    index('record_notices_recent').on(
      table.createdAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
  ],
);

export type RecordNoticeRow = typeof recordNotices.$inferSelect;
export type NewRecordNoticeRow = typeof recordNotices.$inferInsert;
