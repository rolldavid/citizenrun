insert into office_types (id, name, level, illustration, electorate, aliases) values
  ('justice-of-the-peace', 'Justice of the peace (justice court, elected by precinct)', 'county', 'trial-judge', 'public', array[]::text[])
on conflict (id) do update set name = excluded.name, level = excluded.level, illustration = excluded.illustration, electorate = excluded.electorate, aliases = excluded.aliases;
