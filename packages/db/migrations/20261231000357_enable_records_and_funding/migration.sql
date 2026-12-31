-- T-app_flags: turn records_on and funding_on on by default.
set lock_timeout = '5s';--> statement-breakpoint
update app_flags set enabled = true, updated_at = now() where key in ('records_on', 'funding_on');
