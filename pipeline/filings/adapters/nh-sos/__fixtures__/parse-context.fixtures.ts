// A subset of the captured known-office refs and the county and governor expansion,
// with the state primary and general contests of the 2026 calendar.
import { electionKey } from '@citizenrun/shared';
import type { ContestOffice, ContestElection, ParseContext } from '../../../types.ts';

const offices: ContestOffice[] = [];
const elections: ContestElection[] = [];
const STATE = 'state:NH';
const BELKNAP = 'census:130730';

function add(
  officeTypeId: string,
  districtKey: string,
  title: string,
  slug: string,
  seats = 1,
  jurisdictionKey = STATE,
) {
  offices.push({
    officeTypeId,
    districtKey,
    title,
    slug,
    seats,
    jurisdictionKey,
    placeholder: false,
  });
  if (slug === 'nh-new-hampshire-u-s-senator-class-3') return;
  for (const party of ['democratic', 'republican', null]) {
    const date = party === null ? '2026-11-03' : '2026-09-08';
    const kind = party === null ? 'general' : 'primary';
    elections.push({
      key: electionKey(slug, date, kind, party),
      officeSlug: slug,
      date,
      kind,
      party,
    });
  }
}

add('governor', 'tiger:state:33', 'Governor of New Hampshire', 'nh-governor-of-new-hampshire');
add('us-senate', 'tiger:state:33', 'U.S. Senator, Class 2', 'nh-new-hampshire-u-s-senator-class-2');
add('us-senate', 'tiger:state:33', 'U.S. Senator, Class 3', 'nh-new-hampshire-u-s-senator-class-3');
add(
  'us-house',
  'tiger:cd:3301',
  'U.S. Representative, Congressional District 1',
  'nh-new-hampshire-u-s-representative-congressional-district-1',
);
add(
  'state-senate',
  'tiger:sldu:33001',
  'State Senator, District 1',
  'nh-new-hampshire-state-senate-district-1',
);
add(
  'state-house',
  'tiger:sldl:33001',
  'State Representative, District 1',
  'nh-new-hampshire-state-house-district-belknap-01',
);
add(
  'state-house',
  'tiger:sldl:33101',
  'State Representative, District 101',
  'nh-new-hampshire-state-house-district-carroll-01',
  3,
);
// These four districts have filings but no current legislator in the roster.
add(
  'state-house',
  'tiger:sldl:33201',
  'State Representative, District 201',
  'nh-new-hampshire-state-house-district-cheshire-01',
);
add(
  'state-house',
  'tiger:sldl:33306',
  'State Representative, District 306',
  'nh-new-hampshire-state-house-district-coos-06',
);
add(
  'state-house',
  'tiger:sldl:33409',
  'State Representative, District 409',
  'nh-new-hampshire-state-house-district-grafton-09',
);
add(
  'state-house',
  'tiger:sldl:33722',
  'State Representative, District 722',
  'nh-new-hampshire-state-house-district-rockingham-22',
);
add(
  'state-house',
  'tiger:sldl:33709',
  'State Representative, District 709',
  'nh-new-hampshire-state-house-district-rockingham-09',
  2,
);
add(
  'state-house',
  'tiger:sldl:33730',
  'State Representative, District 730',
  'nh-new-hampshire-state-house-district-rockingham-30',
  2,
);
add(
  'sheriff',
  'tiger:county:33001',
  'Belknap County Sheriff',
  'nh-belknap-county-sheriff',
  1,
  BELKNAP,
);
add(
  'district-attorney',
  'tiger:county:33001',
  'Belknap County Attorney',
  'nh-belknap-county-attorney',
  1,
  BELKNAP,
);
add(
  'county-treasurer',
  'tiger:county:33001',
  'Belknap County Treasurer',
  'nh-belknap-county-treasurer',
  1,
  BELKNAP,
);
add(
  'county-row-other',
  'tiger:county:33001',
  'Belknap County Register of Deeds',
  'nh-belknap-county-register-of-deeds',
  1,
  BELKNAP,
);
add(
  'county-row-other',
  'tiger:county:33001',
  'Belknap County Register of Probate',
  'nh-belknap-county-register-of-probate',
  1,
  BELKNAP,
);
add(
  'county-commission',
  'parent_fallback:census:130730:district-1',
  'Belknap County Commissioner, District 1',
  'nh-belknap-county-commissioner-district-1',
  1,
  BELKNAP,
);

export const nhParseContext: ParseContext = {
  state: 'NH',
  today: '2026-12-16',
  checkedAt: '2026-12-16T12:00:00.000Z',
  jurisdictions: [
    { key: STATE, kind: 'state', name: 'New Hampshire', parentKey: null },
    { key: BELKNAP, kind: 'county', name: 'Belknap County', parentKey: null },
  ],
  districts: [],
  offices,
  elections,
  tracks: [],
  officeholders: [],
};
