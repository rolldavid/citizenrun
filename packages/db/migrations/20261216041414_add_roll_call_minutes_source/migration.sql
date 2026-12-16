-- MIG-DL-S27: add_roll_call_minutes_source
alter table roll_calls add column read_from text not null default 'structured';--> statement-breakpoint
alter table roll_calls add column source_quote text;--> statement-breakpoint
alter table roll_calls add constraint roll_calls_read_from_check check (read_from in ('structured', 'minutes'));--> statement-breakpoint
alter table roll_calls add constraint roll_calls_source_quote_check check (
  (read_from = 'structured' and source_quote is null)
  or (read_from = 'minutes' and source_quote is not null and char_length(source_quote) between 20 and 1200));
