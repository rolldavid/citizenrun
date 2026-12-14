-- L-name-key, D-1016: a hyphen or dash separates two words of a name key, so a hyphenated surname
-- keys as its parts ('Doe-Smith' is 'doe smith') and matches the name written with a space.
set lock_timeout = '5s';

create or replace function os_name_key(first_name text, last_name text)
returns text
language sql
immutable parallel safe
return nullif(
  btrim(regexp_replace(
    regexp_replace(
      translate(lower(os_unaccent(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))), '-', ' '),
      '[^a-z0-9 ]', '', 'g'),
    ' +', ' ', 'g')),
  '');

-- The stored keys are generated columns: an update of a name part computes them again.
update people set first_name = first_name
 where name_key is distinct from os_name_key(first_name, last_name);
update candidacies set first_name = first_name
 where name_key is distinct from os_name_key(first_name, last_name);
