-- packages/db/sql/key-log.sql: the database of the key log and who may do what in it. Run with psql as
-- the superuser, after roles.sql. Idempotent.
do $$
begin
  if to_regrole('keylog_writer') is null then create role keylog_writer nologin; end if;
  if to_regrole('keylog_reader') is null then create role keylog_reader nologin; end if;
end
$$;
alter role keylog_writer nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
alter role keylog_reader nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;

-- Only the worker writes. The API reads, so whoever takes it over cannot change the log.
grant keylog_writer to app_worker with inherit true, set true;
grant keylog_reader to app_api with inherit true, set true;

select 'create database keylog' where not exists (select 1 from pg_database where datname = 'keylog')
\gexec
alter database keylog owner to keylog_writer;
revoke connect, temporary on database keylog from public;
grant connect on database keylog to app_worker, app_api, app_backup;

-- roles.sql lets both act as app_owner in every database. In this one each acts as what it is here.
alter role app_worker in database keylog set role = 'keylog_writer';
alter role app_api in database keylog set role = 'keylog_reader';

\connect keylog
alter schema public owner to keylog_writer;
grant usage on schema public to keylog_reader;
