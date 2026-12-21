import type { Citation, Computed, OfficeRef, TrackOut } from '../../types.ts';

const GUIDE =
  'https://www.sos.ms.gov/elections-and-voting/candidate-referenda-information/candidate-qualifying-forms';

// The county and county district tables are separate. Match the specific row
// before using its fee, recipient or independent petition requirement.
// Preserve the intervening link labels and qualification text. A fee sentence
// alone repeats across unrelated offices and cannot establish the correct row.
const headers = {
  sheriff:
    'Sheriff Link Link Link Not a defaulter to the state or any county or municipality or to the United States and a qualified elector. Must be a resident of the county they seek election in for two (2) years on the day before the election. Miss. Code Ann. §19-25-3; Miss. Const. of 1890, Art. V, §§135 and 138; Miss. Code Ann. §23-15-300',
  'board-of-supervisors':
    'Supervisor Link Link Link A qualified elector of the county and a resident for two (2) years, as of the day before the election, in the district in which he/she seeks election. Miss. Code Ann. §23-15-300 Miss. Code Ann. §19-3-3; Miss. Const. of 1890, Art. XII, §250.',
  'chancery-clerk':
    'Chancery Clerk Link Link Link A qualified elector of the county in which he/she seeks election.Must be a resident of the county they seek election in for two (2) years on the day before the election.Miss. Const. of 1890, Art. V, §§135 and 138; Art. VI,§168; ART XII,§250; Miss. Code Ann. §23-15-300',
  'circuit-clerk':
    'Circuit Clerk Link Link Link A qualified elector of the county in which he/she seeks election. Must be a resident of the county they seek election in for two (2) years on the day before the election. Miss. Const. of 1890, Art. V §§135 and 138; Art. VI, §168; Art. XII, §250; Miss. Code Ann. §23-15-300.',
  'tax-assessor':
    'Tax Assessor Link Link Link A qualified elector of the county in which he/she seeks election.Must be a resident of the county they seek election in for two (2) years on the day before the election. Miss. Const. of 1890, Art. V §§135 and 138; Art. VI, §168; Art. XII, §250; Miss. Code Ann. §23-15-300.',
  surveyor:
    'Surveyor Link Link Link A registered land surveyor and a qualified elector of the county in which he/she seeks election.Must be a resident of the county they seek election in for two (2) years on the day before the election. Miss. Code Ann. §19-27-1. Miss. Const. of 1890, Art. V §§135 and 138; Art. XII, §250; Miss. Code Ann. §23-15-300.',
  coroner:
    'Coroner Link Link Link A qualified elector, at least 21 years of age, possessing a high school diploma or its equivalent, of the county in which he/she seeks election. The minimum education requirement shall not apply to any Coroner holding office on July 1, 1986, who is re-elected in the 1987 general election and thereafter as long as he/she maintains continuous active service. Must be a resident of the county they seek election in for two (2) years on the day before the election. Miss. Code Ann. §19-21-103; Miss. Const. of 1890, Art. V, §§135 and 138; Art. XII, §250; Miss. Code Ann. §23-15-300.',
  'state-house':
    'Representative Link Link Link A qualified elector and resident citizen of the state four years, at least 21 years old, and a resident of the district represented for two years before the election. Miss. Const. of 1890, Art. IV, §41.',
  'state-senate':
    'Senator Link Link Link A qualified elector of the state four years, at least 25 years old, and an actual resident of the district or territory represented for two years before the election. Miss. Const. of 1890, Art. IV, §42.',
} as const;

function countyHeader(office: OfficeRef): string | null {
  const k = office.templateKey;
  if (k === 'board-of-supervisors' && office.officeTypeId === 'county-commission')
    return headers[k];
  if (k === 'tax-assessor' && office.officeTypeId === 'county-assessor') return headers[k];
  if (k === 'sheriff' && office.officeTypeId === 'sheriff') return headers[k];
  if (
    office.officeTypeId === 'county-row-other' &&
    (k === 'chancery-clerk' || k === 'circuit-clerk' || k === 'coroner' || k === 'surveyor')
  )
    return headers[k];
  return null;
}

function supported<T>(field: Computed<T>, quote: string): Computed<T> {
  const citation: Citation = {
    citation:
      field.citation.citation + ' (Mississippi Secretary of State, Candidate Qualifying Forms)',
    sourceUrl: GUIDE,
    quote,
    validFrom: '2027-01-01',
    validTo: '2027-12-31',
  };
  return { value: field.value, citation };
}

export function countyGuide(office: OfficeRef, track: TrackOut): TrackOut {
  const row = countyHeader(office);
  const party = track.track === 'party_primary';
  if (
    office.state !== 'MS' ||
    office.jurisdictionKind !== 'county' ||
    !row ||
    (!party && track.track !== 'independent') ||
    track.opensOn?.value !== '2027-01-04' ||
    track.closesOn.value !== '2027-02-01' ||
    track.fee?.value.kind !== 'fixed' ||
    track.fee.value.cents !== 10000 ||
    track.whereToFile?.value !== "the circuit clerk of the candidate's county of residence"
  )
    return track;
  const district = office.templateKey === 'board-of-supervisors';
  if (
    !party &&
    (track.signatures?.value.kind !== 'fixed' ||
      track.signatures.value.count !== (district ? 15 : 50))
  )
    return track;
  const partyText =
    'Political Party Candidates submit a Statement of Intent and $100 qualifying fee to the appropriate county party executive committee via the Circuit Clerk.';
  const signer = district
    ? '15 qualified electors of the district,'
    : office.templateKey === 'sheriff'
      ? '50 qualified electors of the county'
      : '50 qualified electors of the county,';
  const petition =
    'Independent Candidates file a Statement of Intent, petition containing signatures of not less than ' +
    signer +
    ' and a $100 qualifying fee to the county via the Circuit Clerk.';
  const quote = row + ' ' + partyText + (party ? '' : ' ' + petition);
  return {
    ...track,
    fee: supported(track.fee, quote),
    whereToFile: supported(track.whereToFile, quote),
    signatures: !party && track.signatures ? supported(track.signatures, quote) : track.signatures,
  };
}

// For these two rows the publisher refers party candidates to a separate guide.
// Only the independent column names an amount, destination and signature count.
export function legislativeGuide(office: OfficeRef, track: TrackOut): TrackOut {
  const chamber = office.officeTypeId;
  if (
    office.state !== 'MS' ||
    office.schedule !== 'ms_legislature' ||
    (chamber !== 'state-house' && chamber !== 'state-senate') ||
    track.track !== 'independent' ||
    track.opensOn?.value !== '2027-01-04' ||
    track.closesOn.value !== '2027-02-01' ||
    track.whereToFile?.value !== 'the Secretary of State' ||
    track.fee?.value.kind !== 'fixed' ||
    track.fee.value.cents !== 25000 ||
    track.signatures?.value.kind !== 'fixed' ||
    track.signatures.value.count !== 50
  )
    return track;
  const quote =
    headers[chamber] +
    ' Political Party Candidates submit a Statement of Intent and a qualifying fee as set forth in the Candidate Qualifying Guide to the appropriate executive party. Independent Candidates file a Statement of Intent, petition containing signatures of not less than 50 qualified electors of district, and a $250 qualifying fee to the Secretary of State’s Office.';
  return {
    ...track,
    fee: supported(track.fee, quote),
    signatures: supported(track.signatures, quote),
    whereToFile: supported(track.whereToFile, quote),
  };
}
