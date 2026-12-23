import type { Computed, IsoDate, OfficeRef, TrackOut } from '../../types.ts';

// Chapter 9's definition applies to the declaration, unaffiliated certificate,
// and write-in routes (§§ 20A-9-202, 20A-9-502, 20A-9-601). Its subsection
// numbers changed on May 6, 2026, after that year's primary filing period.
const DEFINITIONS = 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9-S101_2026050620260506.pdf';
const DEFINITIONS_PRIOR =
  'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9-S101_1800010118000101.pdf';
const CHAPTER = 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9_1800010118000101.pdf';
function officer(
  value: string,
  section: string,
  quote: string,
  sourceUrl = DEFINITIONS,
  validFrom: '2020-01-01' | '2026-05-06' = '2026-05-06',
  validTo: '2026-05-05' | null = null,
): Computed<string> {
  return {
    value,
    citation: {
      citation: 'Utah Code 20A-9-101' + section,
      sourceUrl,
      quote,
      validFrom,
      validTo,
    },
  };
}
const county = officer(
  'the county clerk',
  '(6)(c)',
  'the county clerk, for county offices and local school district offices',
);
const countyPrior = officer(
  'the county clerk',
  '(5)(b)',
  'the county clerk, for county offices and local school district offices',
  DEFINITIONS_PRIOR,
  '2020-01-01',
  '2026-05-05',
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
const statewidePrior = officer(
  'the lieutenant governor',
  '(5)(a)',
  'the lieutenant governor, for: (i) offices whose political division contains territory in two or more counties; (ii) the office of United States Senator and United States Representative; and (iii) all constitutional offices',
  DEFINITIONS_PRIOR,
  '2020-01-01',
  '2026-05-05',
);

type OfficerVersions = {
  readonly current: Computed<string>;
  readonly prior: Computed<string> | null;
};

function filingOfficer(office: OfficeRef): OfficerVersions | null {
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
      ? { current: county, prior: countyPrior }
      : null;
  }
  if (office.jurisdictionKind !== 'state') return null;
  if (office.schedule === 'ut_legislature' && (type === 'state-house' || type === 'state-senate'))
    return { current: district, prior: null };
  if (office.schedule === 'ut_school_state_board' && type === 'state-education-board')
    return { current: district, prior: null };
  if (office.schedule === 'ut_federal' && (type === 'us-house' || type === 'us-senate'))
    return { current: statewide, prior: statewidePrior };
  if (
    office.schedule === 'ut_state_executive' &&
    (['governor', 'attorney-general', 'state-treasurer'].includes(type) ||
      (type === 'statewide-executive-other' &&
        ['lieutenant-governor', 'state-auditor'].includes(office.templateKey)))
  )
    return { current: statewide, prior: statewidePrior };
  return null;
}

type TrackWithoutWhere = Omit<TrackOut, 'whereToFile'> & {
  readonly whereToFile?: TrackOut['whereToFile'];
};

// Never replace office-specific evidence.
export function withUtahFilingOfficer(
  office: OfficeRef,
  contestDate: IsoDate,
  tracks: readonly TrackWithoutWhere[],
): readonly TrackOut[] {
  const materialize = (list: readonly TrackWithoutWhere[]): readonly TrackOut[] =>
    list.map((track) => ({ ...track, whereToFile: track.whereToFile ?? null }));
  const versions = filingOfficer(office);
  if (!versions) return materialize(tracks);
  const whereToFile =
    contestDate >= versions.current.citation.validFrom
      ? versions.current
      : versions.prior !== null && contestDate >= versions.prior.citation.validFrom
        ? versions.prior
        : null;
  if (!whereToFile) return materialize(tracks);
  return tracks.map((track) => {
    const existing = track.whereToFile ?? null;
    return { ...track, whereToFile: existing === null ? whereToFile : existing };
  });
}
