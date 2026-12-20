// Fixed excerpt of the Delaware pilot offices and contests. The captured known-office
// references predate registration, so the chamber cycles come from the registered rules.
import type { ContestElection, ContestOffice, ParseContext } from '../../../types.ts';

const offices: ContestOffice[] = [];
const elections: ContestElection[] = [];
function add(
  jurisdictionKey: string,
  districtKey: string,
  officeTypeId: string,
  title: string,
  slug: string,
  onBallot: boolean,
) {
  const officeSlug = 'de-' + slug;
  offices.push({
    slug: officeSlug,
    jurisdictionKey,
    districtKey,
    officeTypeId,
    title,
    placeholder: false,
    seats: officeTypeId === 'school-board' ? 7 : 1,
  });
  if (!onBallot) return;
  const school = officeTypeId === 'school-board';
  const date = school ? '2027-05-11' : '2026-11-03';
  elections.push({
    officeSlug,
    date,
    kind: 'general',
    party: null,
    key: officeSlug + '|' + date + '|general|',
  });
  if (!school) {
    for (const party of ['democratic', 'republican']) {
      elections.push({
        officeSlug,
        date: '2026-09-15',
        kind: 'primary',
        party,
        key: officeSlug + '|2026-09-15|primary|' + party,
      });
    }
  }
}

const STATE = 'state:DE';
const WHOLE = 'tiger:state:10';
add(STATE, WHOLE, 'us-senate', 'U.S. Senator, Class 1', 'delaware-u-s-senator-class-1', false);
add(STATE, WHOLE, 'us-senate', 'U.S. Senator, Class 2', 'delaware-u-s-senator-class-2', true);
add(
  STATE,
  'tiger:cd:1000',
  'us-house',
  'U.S. Representative, Congressional District (at Large)',
  'delaware-u-s-representative-congressional-district-at-large',
  true,
);
add(
  STATE,
  WHOLE,
  'attorney-general',
  'Attorney General of Delaware',
  'attorney-general-of-delaware',
  true,
);
add(
  STATE,
  WHOLE,
  'statewide-executive-other',
  'Auditor of Accounts of Delaware',
  'auditor-of-accounts-of-delaware',
  true,
);
add(
  STATE,
  WHOLE,
  'statewide-executive-other',
  'Lieutenant Governor of Delaware',
  'lieutenant-governor-of-delaware',
  false,
);
add(
  STATE,
  WHOLE,
  'state-treasurer',
  'State Treasurer of Delaware',
  'state-treasurer-of-delaware',
  true,
);
add(STATE, WHOLE, 'governor', 'Governor of Delaware', 'governor-of-delaware', false);
add(
  STATE,
  WHOLE,
  'insurance-commissioner',
  'Insurance Commissioner of Delaware',
  'insurance-commissioner-of-delaware',
  false,
);
for (let i = 1; i <= 41; i++) {
  const n = String(i);
  const geoid = '10' + n.padStart(3, '0');
  add(
    STATE,
    'tiger:sldl:' + geoid,
    'state-house',
    'State Representative, District ' + n,
    'delaware-state-representative-district-' + n,
    true,
  );
  if (i <= 21)
    add(
      STATE,
      'tiger:sldu:' + geoid,
      'state-senate',
      'State Senator, District ' + n,
      'delaware-state-senate-district-' + n,
      [1, 5, 7, 8, 9, 12, 13, 14, 15, 19, 20].includes(i),
    );
}
const COUNTIES = [
  ['New Castle County', 'census:101811', '10003', [1, 2, 3, 4, 5, 6]],
  ['Kent County', 'census:124143', '10001', [2, 4, 6]],
  ['Sussex County', 'census:193140', '10005', [4, 5]],
] as const;
for (const [name, key, geoid, districts] of COUNTIES) {
  const prefix = name.toLowerCase().replaceAll(' ', '-') + '-';
  const county = 'tiger:county:' + geoid;
  const kent = name === 'Kent County';
  add(
    key,
    county,
    'county-row-other',
    name + ' Recorder of Deeds',
    prefix + 'recorder-of-deeds',
    true,
  );
  add(
    key,
    county,
    'county-row-other',
    name + ' Register of Wills',
    prefix + 'register-of-wills',
    !kent,
  );
  add(key, county, 'sheriff', name + ' Sheriff', prefix + 'sheriff', true);
  if (kent)
    add(
      key,
      county,
      'county-commission',
      name + ' Levy Court Commissioner, At-Large',
      prefix + 'levy-court-commissioner-at-large',
      true,
    );
  for (const n of districts) {
    const district = 'district-' + String(n);
    add(
      key,
      'parent_fallback:' + key + ':' + district,
      'county-commission',
      name + (kent ? ' Levy Court Commissioner' : ' Council Member') + ', District ' + String(n),
      prefix + (kent ? 'levy-court-commissioner-' : 'council-member-') + district,
      true,
    );
  }
}
const CHRISTINA = 'census:178596';
add(
  CHRISTINA,
  'tiger:unsd:1000200',
  'school-board',
  'Christina School District Board of Education',
  'christina-school-district-board-of-education',
  true,
);

export const deParseContext: ParseContext = {
  state: 'DE',
  today: '2026-12-16',
  checkedAt: '2026-12-16T12:00:00.000Z',
  jurisdictions: [
    { key: STATE, kind: 'state', name: 'Delaware', parentKey: null },
    ...COUNTIES.map(([name, key]) => ({ name, key, kind: 'county', parentKey: STATE })),
    {
      key: CHRISTINA,
      kind: 'school_district',
      name: 'Christina School District',
      parentKey: STATE,
    },
  ],
  offices,
  elections,
  districts: [],
  tracks: [],
  officeholders: [],
};
