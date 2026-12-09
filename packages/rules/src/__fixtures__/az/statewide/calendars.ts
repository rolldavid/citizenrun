// The published calendars Arizona's statewide fixtures reproduce: the Greenlee County Elections
// Department's election dates for 2022, 2024 and 2026 (the consolidated election dates of
// A.R.S. 16-204), and its list of the offices up in 2026. Each was downloaded once for its hash.
import type { RulesFixture } from '../../../types.ts';

type Source = RulesFixture['source'];

export const GREENLEE_2022: Source = {
  title: 'Greenlee County 2022 Election Dates',
  url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2022-Election-Dates-1.pdf',
  retrievedOn: '2026-12-08',
  sha256: '10e40054710f3abe3c1674f837a59d0762fad4a134ff85b3288b417fbfaec0b3',
};

export const GREENLEE_2024: Source = {
  title: 'Greenlee County 2024 Election Dates',
  url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2024-Election-Dates.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'e29c842789ee5e85e1b8aa69e3457cd3d4f126da1a1f454bb849481e736d1ad9',
};

export const GREENLEE_2026: Source = {
  title: 'Greenlee County 2026 Election Dates',
  url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2026-Election-Dates.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'f9321c46b38de1ec2d467da80b22a8c79128793a5dc61c7e76032c2e30682d04',
};

export const GREENLEE_2026_OFFICES: Source = {
  title: 'Greenlee County Offices up for 2026 Elections',
  url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/Offices-Up-For-Election-2026.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'a336a7a91fbea3f879c7c03ee29ed4793070bb544c35362100187884036f45ba',
};
