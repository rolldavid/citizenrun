// The fixture offices of Minnesota's statewide family: only the keys the part reads.
import type { OfficeRef, RulesFixture } from '../../../types.ts';

type Office = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

/** A member of the House of Representatives: two-year terms (Minn. Const. art. IV, sec. 4). */
export const STATE_HOUSE: Office = {
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'mn_state_primary_general',
  trackSet: 'mn_partisan',
};

/** A senator: elected in the Senate's years (Minn. Const. art. IV, secs. 3 and 4). */
export const STATE_SENATE: Office = {
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'mn_senate',
  trackSet: 'mn_partisan',
};

/** The Governor: four-year terms (Minn. Const. art. V, sec. 2). */
export const GOVERNOR: Office = {
  templateKey: 'governor',
  officeTypeId: 'governor',
  jurisdictionKind: 'state',
  partisan: true,
  schedule: 'mn_state_primary_general',
  trackSet: 'mn_partisan',
};

/** The day each fixture's document was saved and hashed. */
export const RETRIEVED_ON = '2026-12-04';

export const SOURCE_2022: RulesFixture['source'] = {
  title: '2022 MINNESOTA POLITICIAL PARTIES ELECTIONS CALENDAR (Updated 1/24/2022)',
  url: 'https://sos.mn.gov/media/4721/2022-political-parties-elections-calendar.pdf',
  retrievedOn: RETRIEVED_ON,
  sha256: '778183f9951475656b0dab78129e41eb25a1334ed9653b999d7881704300f1a1',
};

export const SOURCE_2024: RulesFixture['source'] = {
  title: '2024 MINNESOTA SECRETARY OF STATE ELECTIONS CALENDAR (Updated 1/24/2024)',
  url: 'https://sos.mn.gov/media/5210/secretary-of-state-elections-calendar.pdf',
  retrievedOn: RETRIEVED_ON,
  sha256: 'e8c03533ee66173daac1b4a31c63b239eb6acaf21c2e32cc90f981f2407d2b81',
};

export const SOURCE_2026: RulesFixture['source'] = {
  title: '2026 MINNESOTA SECRETARY OF STATE ELECTIONS CALENDAR (Updated 2/12/2026)',
  url: 'https://www.sos.mn.gov/media/444mstt3/secretary-of-state-elections-calendar.pdf',
  retrievedOn: RETRIEVED_ON,
  sha256: '35b2e3f5beea15b63bf12c2e053c1266a8b6a5ff57eb6ae9f55775c19b00c1ab',
};
