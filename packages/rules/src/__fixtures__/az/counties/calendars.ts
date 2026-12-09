// The county election calendars the counties family's fixtures reproduce, each downloaded once and
// hashed (PIPE-rules-fixtures rule 1). The Secretary of State's calendar host answered with a
// challenge, so the calendars are the county elections departments' own publications.
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const GREENLEE_2022: FixtureSource = {
  title: 'Greenlee County, Arizona, 2022 Election Dates',
  url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2022-Election-Dates.pdf',
  retrievedOn: '2026-12-08',
  sha256: '10e40054710f3abe3c1674f837a59d0762fad4a134ff85b3288b417fbfaec0b3',
};

export const YAVAPAI_2024: FixtureSource = {
  title: 'Yavapai County Elections, 2024 Elections (important dates)',
  url: 'https://www.yavapaivotes.gov/Elections/Election-Results-Livestream/2024-Elections',
  retrievedOn: '2026-12-08',
  sha256: '112f383a1d8bebef9f5809e1063ba12a15a0182391c4eb2fdeca0b14c2946796',
};

export const GREENLEE_2026: FixtureSource = {
  title: 'Greenlee County, Arizona, 2026 Election Dates',
  url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2026-Election-Dates.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'f9321c46b38de1ec2d467da80b22a8c79128793a5dc61c7e76032c2e30682d04',
};
