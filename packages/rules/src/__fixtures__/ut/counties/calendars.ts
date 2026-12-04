// The Lieutenant Governor's candidate manuals and election calendar the counties family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const MANUAL_2022: FixtureSource = {
  title: 'Utah Lieutenant Governor, State of Utah 2022 Candidate Manual',
  url: 'https://vote.utah.gov/wp-content/uploads/2022/03/2022-candidate-manual.pdf',
  retrievedOn: '2026-12-04',
  sha256: '4944ef9a2b2703e9048cc6b0a19f26195676d7da8003af80c1b3a4f93a2cec9a',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'Utah Lieutenant Governor, 2024 Utah Election Calendar, Candidate Version',
  url: 'https://vote.utah.gov/wp-content/uploads/2024/03/2024-Utah-Election-Calendar-Candidates-1.pdf',
  retrievedOn: '2026-12-04',
  sha256: '006895b7d3f6c57683721b4b6fde986041e5cd41f3d863b7502a87735afd545c',
};

export const MANUAL_2026: FixtureSource = {
  title: 'Utah Lieutenant Governor, State of Utah 2026 Candidate Manual',
  url: 'https://vote.utah.gov/wp-content/uploads/2026/01/2026-Candidate-Manual.pdf',
  retrievedOn: '2026-12-04',
  sha256: 'eb7ebf91f9bb441c8728ffeb305bf33a2cffc03846f132942f1aa04d9346f30b',
};
