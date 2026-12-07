insert into office_types (id, name, level, illustration, electorate, aliases) values
  ('university-regent', 'Elected university regent, trustee or governor', 'state', 'state-education-board', 'public', array['board of regents']::text[]),
  ('school-superintendent', 'Elected school superintendent (county or district)', 'county', 'school-board', 'public', array['county superintendent of schools', 'county superintendent of education']::text[]),
  ('township-officer', 'Township clerk, treasurer, assessor or highway commissioner', 'local', 'township-board', 'public', array['township clerk', 'township treasurer', 'township assessor', 'township highway commissioner']::text[])
on conflict (id) do update set name = excluded.name, level = excluded.level, illustration = excluded.illustration, electorate = excluded.electorate, aliases = excluded.aliases;
