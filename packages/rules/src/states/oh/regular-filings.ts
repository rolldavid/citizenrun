// Regular partisan filings only, after the June 2026 version of R.C. 3513.05.
// Keep charter, judicial, joint-ticket and party-office rules separate.
import type { Citation, OfficeRef, TrackOut } from '../../types.ts';
import { OHIO_COUNTY_CENSUS } from './county-census.ts';

const ORC = 'https://codes.ohio.gov/ohio-revised-code/section-';
const COUNTY = new Map([
  ['county-commissioner', 'county-commission'],
  ['county-auditor', 'county-clerk'],
  ['sheriff', 'sheriff'],
  ['prosecuting-attorney', 'district-attorney'],
  ['county-treasurer', 'county-treasurer'],
  ['clerk-of-courts', 'county-row-other'],
  ['county-coroner', 'county-row-other'],
  ['county-engineer', 'county-row-other'],
  ['county-recorder', 'county-row-other'],
]);
const STATEWIDE_SINGLE = new Map([
  ['us-senate', 'us-senate'],
  ['secretary-of-state', 'secretary-of-state'],
  ['attorney-general', 'attorney-general'],
  ['treasurer-of-state', 'state-treasurer'],
  ['auditor-of-state', 'statewide-executive-other'],
]);
const SUPREME_COURT_KEYS = new Set([
  'chief-justice-of-the-supreme-court',
  'justice-of-the-supreme-court',
]);

type Scope = 'county' | 'district' | 'statewide';
function scope(office: OfficeRef): Scope | null {
  if (office.state !== 'OH' || office.partisan !== true) return null;
  if (office.jurisdictionKind === 'county') {
    const geoid = office.countyGeoid;
    // Never transfer a statutory county rule to Cuyahoga or Summit charter offices.
    if (geoid === null || geoid === '39035' || geoid === '39153' || !OHIO_COUNTY_CENSUS.has(geoid))
      return null;
    return COUNTY.get(office.templateKey) === office.officeTypeId ? 'county' : null;
  }
  if (office.jurisdictionKind !== 'state') return null;
  if (STATEWIDE_SINGLE.get(office.templateKey) === office.officeTypeId) return 'statewide';
  if (office.templateKey !== office.officeTypeId) return null;
  return ['state-senate', 'state-house', 'us-house'].includes(office.officeTypeId)
    ? 'district'
    : null;
}

// R.C. 3513.10(A) expressly covers declarations of intent. R.C. 3513.261
// requires both fees at the time of filing the independent nominating petition.
const FEE_VALID_FROM = '2025-09-30';
const FEES = {
  county: [50, 30],
  district: [50, 35],
  statewide: [100, 50],
  judicial_local: [50, 30],
} as const;
type FeeKind = keyof typeof FEES;
const FEE_LABELS: Readonly<Record<FeeKind, string>> = {
  county: 'county office',
  district: 'district office',
  statewide: 'statewide office',
  judicial_local: 'judicial office (appeals, common pleas, county, or municipal court)',
};
function fee(kind: FeeKind, track: TrackOut['track']): NonNullable<TrackOut['fee']> {
  const [base, additional] = FEES[kind];
  const basis =
    track === 'independent' ? '3513.261' : track === 'party_primary' ? '3513.05' : '3513.10(A)';
  return {
    value: { kind: 'fixed', cents: (base + additional) * 100 },
    citation: {
      citation: `R.C. 3513.10(A), (B)(1), (F)(2)${kind === 'statewide' ? ', (G)' : ''}, ${FEE_LABELS[kind]} ($${String(base)} + $${String(additional)}), filing under R.C. ${basis}`,
      sourceUrl: ORC + '3513.10',
      quote:
        'At the same time the fee required under division (A) of this section is paid, each candidate shall pay an additional fee as follows:',
      validFrom: FEE_VALID_FROM,
      validTo: null,
    },
  };
}

function authority(
  section: string,
  validFrom: string,
  value: string,
  quote: string,
): NonNullable<TrackOut['whereToFile']> {
  const citation: Citation = {
    citation: 'R.C. ' + section,
    sourceUrl: ORC + section,
    quote,
    validFrom,
    validTo: null,
  };
  return { value, citation };
}

// A district's population inside each county is not necessarily the full
// county population. Keep the three statutory tests distinct, with no inferred
// county name or reliance on the county census table to pick a filing office.
const DISTRICT = {
  party_primary: authority(
    '3513.05',
    '2026-06-16',
    'the county board of elections. For a district spanning counties, use the board in the county containing the largest share of the district population at the preceding federal census',
    'If the declaration of candidacy is of one that is to be submitted only to electors of a district or subdivision or part thereof that is situated in more than one county, the petition shall be filed with the board of elections of the county within which the major portion of the population thereof, as ascertained by the next preceding federal census, is located.',
  ),
  independent: authority(
    '3513.257',
    '2021-09-30',
    'the county board of elections. For a district spanning counties, compare the portions inside the district and file with the board for the most populous portion at the last federal decennial census',
    'Nominating petitions of candidates for offices to be voted on by electors within a district or political subdivision comprised of more than one county but less than all counties of the state shall be filed with the boards of elections of that county or part of a county within the district or political subdivision which had a population greater than that of any other county or part of a county within the district or political subdivision according to the last federal decennial census.',
  ),
  write_in: authority(
    '3513.041',
    '2010-07-02',
    'the county board of elections. For a district spanning counties, file with the board of the most populous county in the district',
    'If the election is to be determined by electors of a district comprised of more than one county but less than all of the counties of the state, such declaration shall be filed with the board of elections of the most populous county in such district.',
  ),
};

const SECRETARY = 'the Ohio Secretary of State';
const STATEWIDE = {
  party_primary: authority(
    '3513.05',
    '2026-06-16',
    SECRETARY,
    'the declaration of candidacy and petition shall be filed with the secretary of state',
  ),
  independent: authority(
    '3513.257',
    '2021-09-30',
    SECRETARY,
    'All nominating petitions of candidates for offices to be voted on by electors throughout the entire state shall be filed in the office of the secretary of state.',
  ),
  write_in: authority(
    '3513.041',
    '2010-07-02',
    SECRETARY,
    'Any candidate for an office to be voted upon by electors throughout the entire state shall file a declaration of intent to be a write-in candidate with the secretary of state',
  ),
};

export function regularFilings(
  office: OfficeRef,
  tracks: readonly TrackOut[],
): readonly TrackOut[] {
  const kind = scope(office);
  if (kind === null) return tracks;
  return tracks.map((out) => {
    const track = out.track;
    if (track !== 'party_primary' && track !== 'independent' && track !== 'write_in') return out;
    const destination =
      kind === 'county' ? null : (kind === 'district' ? DISTRICT : STATEWIDE)[track];
    return {
      ...out,
      fee: out.fee ?? fee(kind, track),
      whereToFile: out.whereToFile ?? destination,
    };
  });
}

/** R.C. 3513.10 filing fee ($50 + $30 = $80) for appeals, common pleas, county, and municipal court judges. */
export function localJudicialFee(
  track: TrackOut['track'],
  due: string,
): NonNullable<TrackOut['fee']> | null {
  if (due < FEE_VALID_FROM) return null;
  if (track !== 'party_primary' && track !== 'independent' && track !== 'write_in') return null;
  return fee('judicial_local', track);
}

/** R.C. 3513.10 fees (and Secretary of State filing authority for Supreme Court) on statutory judicial tracks. */
export function judicialFilings(
  office: OfficeRef,
  tracks: readonly TrackOut[],
  contestDate: string,
): readonly TrackOut[] {
  if (office.state !== 'OH') return tracks;
  const supreme =
    office.jurisdictionKind === 'state' &&
    office.officeTypeId === 'state-appellate-judge' &&
    SUPREME_COURT_KEYS.has(office.templateKey);
  const commonPleas = office.jurisdictionKind === 'county' && office.officeTypeId === 'trial-judge';
  if (!supreme && !commonPleas) return tracks;
  return tracks.map((out) => {
    const track = out.track;
    if (track !== 'party_primary' && track !== 'independent' && track !== 'write_in') return out;
    const due = out.closesOn.value;
    const computedFee =
      due >= FEE_VALID_FROM ? fee(supreme ? 'statewide' : 'judicial_local', track) : null;
    const candidateWhere = supreme ? STATEWIDE[track] : null;
    const destination =
      candidateWhere !== null && contestDate >= candidateWhere.citation.validFrom
        ? candidateWhere
        : null;
    return {
      ...out,
      fee: out.fee ?? computedFee,
      whereToFile: out.whereToFile ?? destination,
    };
  });
}
