set lock_timeout = '5s';
insert into office_types (id, name, level, illustration, electorate, aliases) values
  ('us-house', 'U.S. Representative', 'federal', 'congress', 'public', array['united states representative', 'u.s. house of representatives', 'representative in congress', 'us house']::text[]),
  ('statewide-executive-other', 'Other statewide executive (lieutenant governor, auditor, agriculture commissioner)', 'state', 'statewide-executive-other', 'public', array['lieutenant governor', 'state auditor', 'agriculture commissioner', 'commissioner of agriculture', 'board of equalization member', 'auditor of state']::text[]),
  ('state-treasurer', 'State treasurer, comptroller or controller', 'state', 'state-treasurer', 'public', array['state treasurer', 'comptroller', 'controller', 'state controller', 'treasurer of state']::text[]),
  ('state-house', 'State representative', 'state', 'legislature', 'public', array['state representative', 'house of representatives', 'house of delegates', 'state assembly', 'state assembly member']::text[])
on conflict (id) do update set name = excluded.name, level = excluded.level, illustration = excluded.illustration, electorate = excluded.electorate, aliases = excluded.aliases;
