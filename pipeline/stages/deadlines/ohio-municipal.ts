// Franklin County Board of Elections, 2027 Primary Schedule pp. 1–3 and
// 2027 General Schedule pp. 1–4. The municipal template's population bands
// establish neither a charter's ballot line nor the seats open that year.
// https://vote.franklincountyohio.gov/getmedia/1d97d096-1d6c-4d47-83b6-92e41fcbd186/2027-GENERAL-SCHEDULE
import type { TrackOut } from '@citizenrun/rules';
import type { BElection } from '@citizenrun/shared';
import type { OfficeRefRow } from '../shared/office-ref.ts';

const PRIMARY =
  'https://www.vote.franklincountyohio.gov/getmedia/fa98e7a3-6a24-4a58-af62-6dd0e918ff4e/2027-Primary-Schedule';

// Census government IDs, not strings matched against city or county names.
// The listed councils use August petitions or a nonpartisan primary. A future
// reader can recover their own routes once the ballot seats also match.
const COUNCILS = new Map([
  ['census:172400', 'Bexley'],
  ['census:110735', 'Canal Winchester'],
  ['census:209050', 'Columbus'],
  ['census:110737', 'Dublin'],
  ['census:172402', 'Gahanna'],
  ['census:172403', 'Grandview Heights'],
  ['census:202328', 'Grove City'],
  ['census:194860', 'Groveport'],
  ['census:209052', 'New Albany'],
  ['census:186930', 'Obetz'],
  ['census:194847', 'Upper Arlington'],
  ['census:110739', 'Westerville'],
  ['census:209054', 'Whitehall'],
  ['census:205125', 'Worthington'],
]);

export type MunicipalReview = 'conflict' | 'write_in_only' | 'review' | 'Hilliard' | 'Reynoldsburg';

export function ohioMunicipalReview(
  ref: OfficeRefRow,
  election: BElection,
): MunicipalReview | null {
  if (
    ref.jurisdiction_kind !== 'city' ||
    ref.origin !== 's04-expand' ||
    ref.slug !== election.office_key
  )
    return null;
  const primary = election.kind === 'primary' && election.election_date === '2027-05-04';
  const general = election.kind === 'general' && election.election_date === '2027-11-02';
  if (!primary && !general) return null;
  if (
    ref.schedule === 'oh_municipal_general' &&
    ref.track_set === 'oh_nonpartisan' &&
    ref.jurisdiction_key === 'census:172409' &&
    ref.template_key === 'village-council' &&
    ref.office_type_id === 'city-council'
  ) {
    // Brice, p. 4: a nonpartisan primary, only write-in declarations at the general.
    return general && election.party === null && ref.district_key === 'tiger:place:3908532'
      ? 'write_in_only'
      : 'conflict';
  }
  if (ref.schedule !== 'oh_municipal_primary' || ref.track_set !== 'oh_partisan') return null;
  const president =
    (ref.template_key === 'city-council-president' ||
      ref.template_key === 'reynoldsburg-council-president') &&
    ref.office_type_id === 'city-officer';
  const council =
    ref.office_type_id === 'city-council' &&
    (ref.template_key === 'city-council-at-large' ||
      ref.template_key === 'hilliard-council-at-large' ||
      ref.template_key === 'reynoldsburg-council-at-large' ||
      ref.template_key === 'reynoldsburg-council-ward' ||
      /^city-council-\d+-wards$/.test(ref.template_key ?? ''));
  if (!president && !council) return ref.partisan === null ? 'review' : null;
  const regular =
    ref.partisan !== false &&
    (primary
      ? election.party === 'republican' || election.party === 'democratic'
      : election.party === null);
  // https://hilliardohio.gov/city-council/ — all members elected at large.
  if (ref.jurisdiction_key === 'census:209051')
    return regular &&
      (ref.template_key === 'city-council-at-large' ||
        ref.template_key === 'hilliard-council-at-large') &&
      ref.district_key === 'tiger:place:3935476'
      ? 'Hilliard'
      : 'conflict';
  // https://www.reynoldsburg.gov/256/City-Council — president and four wards.
  if (ref.jurisdiction_key === 'census:172406') {
    const ward =
      council &&
      ['city-council-7-wards', 'city-council-4-wards', 'reynoldsburg-council-ward'].includes(
        ref.template_key ?? '',
      ) &&
      /^(?:parent_fallback:census:172406|ward:3966390):ward-[1-4]$/.test(ref.district_key);
    return regular &&
      ref.seats === 1 &&
      ((president && ref.district_key === 'tiger:place:3966390') || ward)
      ? 'Reynoldsburg'
      : 'conflict';
  }
  // Whitehall's p. 4 list includes president and at-large council only at
  // this stage, both as write-ins following a nonpartisan primary.
  if (
    ref.jurisdiction_key === 'census:209054' &&
    general &&
    election.party === null &&
    ref.district_key === 'tiger:place:3984742' &&
    (president || ref.template_key === 'city-council-at-large')
  )
    return 'write_in_only';
  if (COUNCILS.has(ref.jurisdiction_key)) return 'conflict';
  return ref.partisan === null ? 'review' : null;
}

/** The county states the fee for both routes on p. 2. Its independent signature counts are TBD. */
export function reviewedMunicipalTrack(review: MunicipalReview, out: TrackOut): TrackOut | null {
  if (review === 'conflict' || (review === 'write_in_only' && out.track !== 'write_in'))
    return null;
  if (
    (review !== 'Hilliard' && review !== 'Reynoldsburg') ||
    (out.track !== 'party_primary' && out.track !== 'independent')
  )
    return out;
  return {
    ...out,
    fee: {
      value: { kind: 'fixed', cents: 4500 },
      citation: {
        citation: `Franklin County Board of Elections, 2027 Primary Schedule, p. 2, ${review} (${out.track === 'independent' ? 'independent' : 'partisan primary'})`,
        sourceUrl: PRIMARY,
        quote: '$45.00 ($20.00 petition fee and $25.00 OEC fee)',
        validFrom: '2027-01-01',
        validTo: '2027-12-31',
      },
    },
  };
}
