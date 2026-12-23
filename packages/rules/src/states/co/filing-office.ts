// Only for the petition route to a partisan ballot and the separate write-in
// affidavit. An assembly designation is a different filing (C.R.S. 1-4-601).
import type { Citation, ContestRef, OfficeRef, TrackOut } from '../../types.ts';

const sourceUrl = 'https://olls.info/crs/crs2026-title-01.pdf';
const validFrom = '2022-01-01'; // C.R.S. 1-4-907 (amended 1995) and 1-4-1101(1) (enacted 1993)
const PETITION: Citation = {
  citation: 'C.R.S. 1-4-907',
  sourceUrl,
  validFrom,
  validTo: null,
  quote:
    'With the secretary of state if it is for an office that is voted on by the electors of the entire state or of a congressional district or for the offices of members of the general assembly or district attorney or a district office of state concern; with the county clerk and recorder if it is for a county office',
};
const AFFIDAVIT: Citation = {
  citation: 'C.R.S. 1-4-1101(1)',
  sourceUrl,
  validFrom,
  validTo: null,
  quote:
    'The affidavit shall be filed with the secretary of state if it is for a statewide office, a seat in congress, a seat in the general assembly, the office of district attorney, or any other district office of state concern. The affidavit shall be filed with the county clerk and recorder if it is for a county office',
};

function recipient(office: OfficeRef): string | null {
  const type = office.officeTypeId;
  switch (office.trackSet) {
    case 'co_county_partisan':
      // The office may be attached to a county or Denver in the inventory.
      if (type === 'district-attorney') return 'Colorado Secretary of State';
      if (
        [
          'county-commission',
          'county-clerk',
          'county-treasurer',
          'county-assessor',
          'sheriff',
        ].includes(type) ||
        (type === 'county-row-other' &&
          ['county-coroner', 'county-surveyor'].includes(office.templateKey))
      )
        return 'County clerk and recorder';
      return null;
    case 'co_major_party':
      return [
        'us-senate',
        'us-house',
        'state-senate',
        'state-house',
        'governor',
        'secretary-of-state',
        'attorney-general',
        'state-treasurer',
      ].includes(type)
        ? 'Colorado Secretary of State'
        : null;
    case 'co_school_statewide_board':
      return ['university-regent', 'state-education-board'].includes(type)
        ? 'Colorado Secretary of State'
        : null;
    default:
      return null;
  }
}

type TrackWithoutWhere = Omit<TrackOut, 'whereToFile'> & {
  readonly whereToFile?: TrackOut['whereToFile'];
};

export function withPartisanOffice(
  office: OfficeRef,
  contest: ContestRef,
  tracks: readonly TrackWithoutWhere[],
): readonly TrackOut[] {
  const materialize = (list: readonly TrackWithoutWhere[]): readonly TrackOut[] =>
    list.map((track) => ({ ...track, whereToFile: track.whereToFile ?? null }));
  if (
    contest.date < validFrom ||
    (contest.kind !== 'primary' && contest.kind !== 'general') ||
    tracks.length === 0
  )
    return materialize(tracks);
  const value = recipient(office);
  if (!value) return materialize(tracks);
  return tracks.map((track) => {
    const existing = track.whereToFile ?? null;
    if (existing !== null) return { ...track, whereToFile: existing };
    const citation =
      track.track === 'write_in'
        ? AFFIDAVIT
        : (track.track === 'party_primary' || track.track === 'independent') &&
            track.petitionDue !== null
          ? PETITION
          : null;
    return { ...track, whereToFile: citation ? { value, citation } : null };
  });
}
