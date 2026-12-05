-- MIG-M14-05: add_money_records_staging
create unlogged table staging.money_records_rows (
  bundle_id uuid not null,
  kind text not null,
  file text not null,
  part text not null,
  line int not null,
  id uuid,
  source_key text,
  data jsonb not null,
  primary key (bundle_id, file, part, line),
  constraint money_records_rows_kind_check check (kind in ('money', 'records'))
);
create index money_records_rows_key on staging.money_records_rows (bundle_id, file, source_key);
