-- T-finance_report_deadlines
create table finance_report_deadlines (
  id uuid primary key,                                   -- civicId('finance_report_deadlines', source_key)
  source_key text not null,                              -- <ST>|<level>|<election date or 'cal'>|<election kind or 'none'>|<rule id>|<due_on>
  state text not null,                                   -- postal code; 'US' rows do not exist (federal rows carry the office's state)
  level text not null,                                   -- 'federal' | 'state' | 'county' | 'local'
  office_type_ids text[],                                -- null: every office of the level in the state
  election_date date,                                    -- null: a calendar report (quarterly, semiannual, year-end)
  election_kind text,                                    -- 02 ElectionKind; null with election_date
  rule_id text not null,                                 -- the rules module's id, ^[a-z][a-z0-9_]{2,40}$
  name text not null,                                    -- the report's name as the agency writes it
  due_on date not null,
  period_start date,
  period_end date,
  filed_with text not null,                              -- 'fec' | 'state_agency' | 'local_filing_officer'
  agency_name text,
  citation text not null,                                -- the statute or regulation
  source_url text not null,                              -- the statute's page
  quote text,                                            -- the grounded sentence
  calendar_source_url text,                              -- the agency's published calendar, when one exists
  calendar_agrees boolean,                               -- null: no calendar for the cycle; false: a conflict (D-944)
  field_meta jsonb not null default '{}',
  checked_at timestamptz not null,
  retired_at timestamptz,
  constraint finance_report_deadlines_source_key_key unique (source_key),
  constraint finance_report_deadlines_level_check check (level in ('federal', 'state', 'county', 'local')),
  constraint finance_report_deadlines_filed_with_check check (filed_with in ('fec', 'state_agency', 'local_filing_officer')),
  constraint finance_report_deadlines_source_url_check check (source_url like 'https://%'),
  constraint finance_report_deadlines_calendar_url_check check (calendar_source_url is null or calendar_source_url like 'https://%'),
  constraint finance_report_deadlines_election_check check ((election_date is null) = (election_kind is null))
);
--> statement-breakpoint
create index finance_report_deadlines_state_due on finance_report_deadlines (state, due_on) where retired_at is null;
--> statement-breakpoint
-- T-campaign_links
create table campaign_links (
  id uuid primary key,                                   -- civicId('campaign_links', source_key)
  source_key text not null,                              -- <subject key>|<kind>|<sha256 of url, 16 hex>
  person_id uuid not null references people,
  candidacy_id uuid references candidacies,              -- null for a holder's link with no candidacy
  kind text not null,                                    -- 'website' | 'donate' | 'volunteer'
  url text not null,
  source_kind text not null,                             -- 'fec_form1' | 'state_list' | 'state_finance' | 'campaign_site'
  source_url text not null,                              -- the filing, list or page the URL was read on
  reachable boolean,                                     -- null: robots.txt did not allow the check
  field_meta jsonb not null default '{}',
  checked_at timestamptz not null,
  retired_at timestamptz,
  constraint campaign_links_source_key_key unique (source_key),
  constraint campaign_links_kind_check check (kind in ('website', 'donate', 'volunteer')),
  constraint campaign_links_source_kind_check check (source_kind in ('fec_form1', 'state_list', 'state_finance', 'campaign_site')),
  constraint campaign_links_url_check check (url like 'https://%'),
  constraint campaign_links_source_url_check check (source_url like 'https://%')
);
--> statement-breakpoint
create index campaign_links_person on campaign_links (person_id) where retired_at is null;
--> statement-breakpoint
create index campaign_links_candidacy on campaign_links (candidacy_id) where retired_at is null;
