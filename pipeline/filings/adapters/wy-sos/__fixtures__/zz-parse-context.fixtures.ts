// 2026 contests from the Wyoming pilot expansion and the registered rules. The two
// Senate classes and all congressional and legislative slugs come from the captured
// office references. Legislative slugs predate the template's titles.
import type { ContestElection, ContestOffice, ParseContext } from '../../../types.ts';

const offices: ContestOffice[] = [];
const elections: ContestElection[] = [];

function add(
  type: string,
  title: string,
  slug: string,
  districtKey: string,
  seats: number,
  scheduled: boolean,
) {
  const officeSlug = 'wy-' + slug;
  offices.push({
    slug: officeSlug,
    title,
    jurisdictionKey: 'state:WY',
    districtKey,
    officeTypeId: type,
    seats,
    placeholder: false,
  });
  if (!scheduled) return;
  for (const party of ['democratic', 'republican']) {
    elections.push({
      key: officeSlug + '|2026-08-18|primary|' + party,
      officeSlug,
      date: '2026-08-18',
      kind: 'primary',
      party,
    });
  }
  elections.push({
    key: officeSlug + '|2026-11-03|general|',
    officeSlug,
    date: '2026-11-03',
    kind: 'general',
    party: null,
  });
}

const STATE = 'tiger:state:56';
add('us-senate', 'U.S. Senator, Class 1', 'wyoming-u-s-senator-class-1', STATE, 1, false);
add('us-senate', 'U.S. Senator, Class 2', 'wyoming-u-s-senator-class-2', STATE, 1, true);
add(
  'us-house',
  'U.S. Representative, Congressional District (at Large)',
  'wyoming-u-s-representative-congressional-district-at-large',
  'tiger:cd:5600',
  1,
  true,
);
add('governor', 'Governor of Wyoming', 'governor-of-wyoming', STATE, 1, true);
add(
  'secretary-of-state',
  'Wyoming Secretary of State',
  'wyoming-secretary-of-state',
  STATE,
  1,
  true,
);
add('statewide-executive-other', 'Wyoming State Auditor', 'wyoming-state-auditor', STATE, 1, true);
add('state-treasurer', 'Wyoming State Treasurer', 'wyoming-state-treasurer', STATE, 1, true);
add(
  'state-education-board',
  'Wyoming Superintendent of Public Instruction',
  'wyoming-superintendent-of-public-instruction',
  STATE,
  1,
  true,
);
for (let n = 1; n <= 62; n++) {
  const id = String(n);
  const geoid = '56' + id.padStart(3, '0');
  add(
    'state-house',
    'State Representative, District ' + id,
    'wyoming-state-house-district-' + id,
    'tiger:sldl:' + geoid,
    1,
    true,
  );
  if (n <= 31)
    add(
      'state-senate',
      'State Senator, District ' + id,
      'wyoming-state-senate-district-' + id,
      'tiger:sldu:' + geoid,
      1,
      n % 2 === 1,
    );
}

add(
  'state-appellate-judge',
  'Justice of the Wyoming Supreme Court',
  'justice-of-the-wyoming-supreme-court',
  STATE,
  5,
  false,
);
add(
  'trial-judge',
  'Judge of the Chancery Court of the State of Wyoming',
  'judge-of-the-chancery-court-of-the-state-of-wyoming',
  STATE,
  1,
  false,
);
const COURTS = [
  ['First', 4, 3],
  ['Second', 2, 2],
  ['Third', 4, 4],
  ['Fourth', 2, 1],
  ['Fifth', 2, 2],
  ['Sixth', 4, 3],
  ['Seventh', 4, 3],
  ['Eighth', 2, 2],
  ['Ninth', 3, 4],
] as const;
for (const [index, [ordinal, district, circuit]] of COURTS.entries()) {
  for (const court of ['District', 'Circuit']) {
    add(
      'trial-judge',
      'Judge of the ' + court + ' Court, ' + ordinal + ' Judicial District',
      'wyoming-judge-of-the-' +
        court.toLowerCase() +
        '-court-' +
        ordinal.toLowerCase() +
        '-judicial-district',
      'county_union:WY:court-judicial-district-' + String(index + 1),
      court === 'District' ? district : circuit,
      false,
    );
  }
}

export const wyParseContext: ParseContext = {
  state: 'WY',
  today: '2026-12-16',
  checkedAt: '2026-12-16T12:00:00.000Z',
  jurisdictions: [{ key: 'state:WY', kind: 'state', name: 'Wyoming', parentKey: null }],
  offices,
  elections,
  districts: [],
  tracks: [],
  officeholders: [],
};
