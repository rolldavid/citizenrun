-- packages/db/sql/key-log.sql: the database of the key log and who may do what in it. Run with psql as
-- the superuser, after roles.sql. Idempotent.
do $$
begin
  if to_regrole('keylog_writer') is null then create role keylog_writer login; end if;
  if to_regrole('keylog_reader') is null then create role keylog_reader nologin; end if;
end
$$;
alter role keylog_writer login nosuperuser nocreatedb nocreaterole noreplication nobypassrls password '{{KEY_LOG_WRITER_VERIFIER}}';
alter role keylog_reader nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;

-- The writer is a login of its own and nobody's role. The API may do in the application's database what the
-- worker's own login may, so whatever that login could do here, the API could make it do. The API reads.
do $$
begin
  if pg_has_role('app_worker', 'keylog_writer', 'member') then revoke keylog_writer from app_worker; end if;
end
$$;
grant keylog_reader to app_api with inherit true, set true;

select 'create database keylog' where not exists (select 1 from pg_database where datname = 'keylog')
\gexec
alter database keylog owner to keylog_writer;
revoke connect, temporary on database keylog from public;
revoke connect, temporary on database keylog from app_worker;
grant connect on database keylog to app_api, app_backup;

-- roles.sql lets the API act as app_owner in every database. In this one it acts as what it is here.
alter role app_worker in database keylog reset role;
alter role app_api in database keylog set role = 'keylog_reader';

\connect keylog
alter schema public owner to keylog_writer;
grant usage on schema public to keylog_reader;
