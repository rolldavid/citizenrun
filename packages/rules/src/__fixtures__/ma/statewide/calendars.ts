// The Secretary of the Commonwealth's publications the statewide family's fixtures reproduce, each
// hashed (PIPE-rules-fixtures rule 1). The Secretary's host answers a challenge page to the
// pipeline's user agent, so each is the owner's saved copy (D-990): the 2022 and 2026 candidate's
// guides saved from the host, and the 2024 "How to Run for Office in 2024" page saved from the
// web.archive.org capture of 13 June 2024 (D-987), whose digest matches the saved bytes.
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const GUIDE_2022: FixtureSource = {
  title: "Secretary of the Commonwealth of Massachusetts, A Candidate's Guide to the 2022 State Election",
  url: 'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-22.pdf',
  retrievedOn: '2026-12-08',
  sha256: '58a620a7c5451563b71e06bc9fde81b0c0e5565e054ac834781813b24f54b6a1',
};

export const PAGE_2024: FixtureSource = {
  title:
    'Secretary of the Commonwealth of Massachusetts, How to Run for Office in 2024 (web.archive.org capture 20240613184033)',
  url: 'https://www.sec.state.ma.us/divisions/elections/getting-on-the-ballot/how-to-run-for-office.htm',
  retrievedOn: '2026-12-08',
  sha256: 'f5ef84a68ad8b0f5f97096345c4663447d911e3414d63c7f57b1b90a73bb1c74',
};

export const GUIDE_2026: FixtureSource = {
  title: "Secretary of the Commonwealth of Massachusetts, A Candidate's Guide to Running for Office in 2026",
  url: 'https://www.sec.state.ma.us/divisions/elections/download/getting-on-the-ballot/Candidates-Guide-2026.pdf',
  retrievedOn: '2026-12-08',
  sha256: '9e4dfea9047591a83e9360196c7874f9999e9940c742c20e7c0e22787ce878f5',
};
