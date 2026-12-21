import type { Computed, OfficeRef, TrackOut } from '../../types.ts';

// Chapter 9's definition applies to the declaration, unaffiliated certificate,
// and write-in routes (§§ 20A-9-202, 20A-9-502, 20A-9-601). Its subsection
// numbers changed on May 6, 2026, after that year's primary filing period.
const DEFINITIONS = 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9-S101_2026050620260506.pdf';
const CHAPTER = 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9_1800010118000101.pdf';
function officer(
  value: string,
  section: string,
  quote: string,
  sourceUrl = DEFINITIONS,
): Computed<string> {
  return {
    value,
    citation: {
      citation: 'Utah Code 20A-9-101' + section,
      sourceUrl,
      quote,
      validFrom: '2026-05-06',
      validTo: null,
    },
  };
}
const county = officer(
  'the county clerk',
  '(6)(c)',
  'the county clerk, for county offices and local school district offices',
);
const district = officer(
  'the lieutenant governor or the county clerk (for a multicounty district, the clerk in your county of residence)',
  '(6)(b)–(d)',
  'the lieutenant governor or the applicable clerk described in Subsection (6)(c) or (d)',
);
const statewide = officer(
  'the lieutenant governor',
  '(6)(a) and (15)',
  'the lieutenant governor, for: (i) the office of United States Senator and United States Representative; and (ii) all constitutional offices',
  CHAPTER,
);

function filingOfficer(office: OfficeRef): Computed<string> | null {
  const type = office.officeTypeId;
  if (office.state !== 'UT') return null;
  if (office.jurisdictionKind === 'county' && office.schedule === 'ut_county_partisan') {
    // A prosecution district can have its own designated clerk (§ 20A-9-202).
    return [
      'county-assessor',
      'county-treasurer',
      'county-clerk',
      'county-commission',
      'county-executive',
      'county-row-other',
      'sheriff',
    ].includes(type)
      ? county
      : null;
  }
  if (office.jurisdictionKind !== 'state') return null;
  if (office.schedule === 'ut_legislature' && (type === 'state-house' || type === 'state-senate'))
    return district;
  if (office.schedule === 'ut_school_state_board' && type === 'state-education-board')
    return district;
  if (office.schedule === 'ut_federal' && (type === 'us-house' || type === 'us-senate'))
    return statewide;
  if (
    office.schedule === 'ut_state_executive' &&
    (['governor', 'attorney-general', 'state-treasurer'].includes(type) ||
      (type === 'statewide-executive-other' &&
        ['lieutenant-governor', 'state-auditor'].includes(office.templateKey)))
  )
    return statewide;
  return null;
}

// Apply only to the next full cycles. Never replace office-specific evidence.
export function withUtahFilingOfficer(
  office: OfficeRef,
  tracks: readonly TrackOut[],
): readonly TrackOut[] {
  const whereToFile = filingOfficer(office);
  if (!whereToFile) return tracks;
  return tracks.map((track) =>
    track.whereToFile === null &&
    track.closesOn.value >= '2027-01-01' &&
    (track.opensOn === null || track.opensOn.value >= whereToFile.citation.validFrom)
      ? { ...track, whereToFile }
      : track,
  );
}
