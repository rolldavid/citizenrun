# County candidate lists

Configured table adapters (the schema and rules of `../README.md`) for candidate lists that a county election office publishes as one CSV file, HTML table or XLSX workbook. Each state has a folder named by its lower-case code: `<st>/<source>.yaml`, with the fixture of each list in `<st>/__fixtures__/`:

- `<source>.<format>`: the list as fetched, cut to a few rows, with every contact column overwritten by fixture values;
- `<source>.<format>.meta.json`: where and when the list was fetched, the SHA-256 of the fixture and of the original, and each change made to it;
- `<source>.expected.json`: what the configuration's parse gives for the fixture with no stage outputs (no office placed): each allow-listed row, its filing key, its election kind, the error count and the party and status labels read.

## Florida

Most Florida supervisors of elections publish their candidates on the county's VoterFocus campaign finance site, which exports the candidates of one reporting group (an election or an election cycle) as CSV: `https://www.voterfocus.com/CampaignFinance/export.php?op=candidates&county=<county>&election=<group id>`. The export has one header for every county: `Name`, the address, email and phone columns (never mapped), `party`, `office` and `status`. A configuration is for one reporting group, so its election date is the date the county gives that group; a new cycle's group is a new configuration. A group with no candidates answers a short page instead of a CSV, which parses to no row.

The status labels the export uses across counties are mapped once: `Prefiled` and `Filed` (the candidate has filed the appointment of a campaign treasurer) are `filed`; `Qualified` and `Unopposed` are `qualified`; `Runoff` is `advanced`; `Withdrawn` and `Redesignated` (the candidate moved to another office) are `withdrawn`; `Did not Qualify` is `disqualified`. `Elected`, `Defeated`, `Incumbent`, `Disbanded` and `Now files with State of Florida` are not candidacy statuses and stay unmapped, as does an empty status.

Each contest rule is written from the office texts the county itself used, in the configured group and in the group of the same seats four years earlier; special districts (community development, fire, water control and similar districts), party offices and committees have no rule and are left to the matcher.
