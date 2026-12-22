-- The dispute tables take two more target types, a committee seat and an executive act; a seat's
-- dispute names its person. Every existing row passes, and the previous code writes neither type.
ALTER TABLE "record_holds" DROP CONSTRAINT "record_holds_target_type_check", ADD CONSTRAINT "record_holds_target_type_check" CHECK (target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link', 'person_document',
    'committee_assignment', 'executive_action'));--> statement-breakpoint
ALTER TABLE "record_holds" DROP CONSTRAINT "record_holds_target_parts_check", ADD CONSTRAINT "record_holds_target_parts_check" CHECK ((target_type not in ('member_vote', 'claim', 'person_quote', 'finance_link', 'person_document',
    'committee_assignment') or person_id is not null)
    and (target_type not in ('member_vote', 'measure_label') or measure_id is not null)
    and (target_type <> 'entity_topic_link' or issue_id is not null));--> statement-breakpoint
ALTER TABLE "record_overrides" DROP CONSTRAINT "record_overrides_target_type_check", ADD CONSTRAINT "record_overrides_target_type_check" CHECK (target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link', 'person_document',
    'committee_assignment', 'executive_action'));--> statement-breakpoint
ALTER TABLE "record_reports" DROP CONSTRAINT "record_reports_target_type_check", ADD CONSTRAINT "record_reports_target_type_check" CHECK (target_type in (
    'member_vote', 'measure_label', 'claim', 'person_quote', 'money_row', 'topic_line', 'funding_none',
    'entity_topic_link', 'entity_link', 'entity_platform', 'finance_link', 'person_document',
    'committee_assignment', 'executive_action'));--> statement-breakpoint
ALTER TABLE "record_reports" DROP CONSTRAINT "record_reports_target_parts_check", ADD CONSTRAINT "record_reports_target_parts_check" CHECK ((target_type not in ('member_vote', 'claim', 'person_quote', 'finance_link', 'person_document',
    'committee_assignment') or person_id is not null)
    and (target_type not in ('member_vote', 'measure_label') or measure_id is not null)
    and (target_type <> 'entity_topic_link' or issue_id is not null));