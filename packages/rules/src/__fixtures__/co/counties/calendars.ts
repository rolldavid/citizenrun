// The election officials' publications the counties family's fixtures reproduce, each downloaded
// once and hashed (PIPE-rules-fixtures rule 1). The Secretary of State's 2026 calendar is read from
// the copy the owner saved, dated by its save (D-989, D-990).
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const LARIMER_GUIDE_2022: FixtureSource = {
  title: 'Larimer County Clerk and Recorder, 2022 Larimer County Candidate Qualifications',
  url: 'https://www.larimer.org/sites/default/files/uploads/2021/020821_candidate_qualifications_and_access_to_ballot_2022.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'd5df79b87956f86681755eb64726186e29e8332ce2bd27e200696825f15f6b69',
};

export const ELBERT_PACKET_2022: FixtureSource = {
  title: 'Elbert County Elections Office, 2022 Candidate Packet',
  url: 'https://elbertcounty-co.gov/DocumentCenter/View/1723/2022-Elbert-County-Candidate-Packet-PDF',
  retrievedOn: '2026-12-07',
  sha256: '2439c5d96684cecf61dba2607468fc0239dac4dbc0eaa624a9713c1c8d00d91f',
};

export const BOULDER_GUIDE_2024: FixtureSource = {
  title: 'Boulder County Clerk & Recorder, County Candidate Information Guide (May 2024)',
  url: 'https://assets.bouldercounty.gov/wp-content/uploads/2024/06/Candidate-Guide-May-2024.pdf',
  retrievedOn: '2026-12-07',
  sha256: '996b569a1e9d97cc4faa7b597da83f959728da6e3dbcc922536cb9cfbe08c87d',
};

export const SOS_CALENDAR_2026: FixtureSource = {
  title: 'Colorado Secretary of State, 2026 Election Calendar (last updated 07/31/2026)',
  url: 'https://www.coloradosos.gov/pubs/elections/calendars/2026ElectionCalendar.pdf',
  retrievedOn: '2026-12-06',
  sha256: '6cb2bd245f1376ebd919218c953d9f4f54a472f9e12ab6bd95924ba8a16042bc',
};
