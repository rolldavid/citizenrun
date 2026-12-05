// Louisiana's parse context for the state results tests: rows copied unchanged from the LA stage
// outputs read on 2026-12-04 (jurisdictions and districts from s01-base, s02-coops and s04-expand; offices
// and elections from s04-expand). Only the jurisdictions of the offices the saved export's contests map to
// are kept, with all their offices, and every Louisiana election on the export's date; tracks and officeholders are empty.
import type { ParseContext } from '../../../filings/types.ts';

export const laResultsParseContext: ParseContext = {
  state: 'LA',
  today: '2026-12-04',
  checkedAt: '2026-12-04T00:00:00.000Z',
  jurisdictions: [
    {
      key: 'census:204580',
      kind: 'county',
      name: 'Jackson Parish',
      parentKey: null,
    },
  ],
  districts: [
    {
      key: 'tiger:county:22049',
      jurisdictionKey: 'census:204580',
      name: 'Jackson Parish',
    },
  ],
  offices: [
    {
      slug: 'la-jackson-parish-assessor',
      title: 'Jackson Parish Assessor',
      jurisdictionKey: 'census:204580',
      districtKey: 'tiger:county:22049',
      officeTypeId: 'county-assessor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'la-jackson-parish-clerk-of-court',
      title: 'Jackson Parish Clerk of Court',
      jurisdictionKey: 'census:204580',
      districtKey: 'tiger:county:22049',
      officeTypeId: 'county-clerk',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'la-jackson-parish-coroner',
      title: 'Jackson Parish Coroner',
      jurisdictionKey: 'census:204580',
      districtKey: 'tiger:county:22049',
      officeTypeId: 'county-row-other',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'la-jackson-parish-sheriff',
      title: 'Jackson Parish Sheriff',
      jurisdictionKey: 'census:204580',
      districtKey: 'tiger:county:22049',
      officeTypeId: 'sheriff',
      seats: 1,
      placeholder: false,
    },
  ],
  elections: [
    {
      key: 'la-jackson-parish-assessor|2027-10-09|primary|',
      officeSlug: 'la-jackson-parish-assessor',
      date: '2027-10-09',
      kind: 'primary',
      party: null,
    },
    {
      key: 'la-jackson-parish-assessor|2027-11-20|general|',
      officeSlug: 'la-jackson-parish-assessor',
      date: '2027-11-20',
      kind: 'general',
      party: null,
    },
    {
      key: 'la-jackson-parish-clerk-of-court|2027-10-09|primary|',
      officeSlug: 'la-jackson-parish-clerk-of-court',
      date: '2027-10-09',
      kind: 'primary',
      party: null,
    },
    {
      key: 'la-jackson-parish-clerk-of-court|2027-11-20|general|',
      officeSlug: 'la-jackson-parish-clerk-of-court',
      date: '2027-11-20',
      kind: 'general',
      party: null,
    },
    {
      key: 'la-jackson-parish-coroner|2027-10-09|primary|',
      officeSlug: 'la-jackson-parish-coroner',
      date: '2027-10-09',
      kind: 'primary',
      party: null,
    },
    {
      key: 'la-jackson-parish-coroner|2027-11-20|general|',
      officeSlug: 'la-jackson-parish-coroner',
      date: '2027-11-20',
      kind: 'general',
      party: null,
    },
    {
      key: 'la-jackson-parish-sheriff|2027-10-09|primary|',
      officeSlug: 'la-jackson-parish-sheriff',
      date: '2027-10-09',
      kind: 'primary',
      party: null,
    },
    {
      key: 'la-jackson-parish-sheriff|2027-11-20|general|',
      officeSlug: 'la-jackson-parish-sheriff',
      date: '2027-11-20',
      kind: 'general',
      party: null,
    },
    {
      key: 'la-louisiana-u-s-senator-class-2|2026-06-27|primary_runoff|democratic',
      officeSlug: 'la-louisiana-u-s-senator-class-2',
      date: '2026-06-27',
      kind: 'primary_runoff',
      party: 'democratic',
    },
    {
      key: 'la-louisiana-u-s-senator-class-2|2026-06-27|primary_runoff|republican',
      officeSlug: 'la-louisiana-u-s-senator-class-2',
      date: '2026-06-27',
      kind: 'primary_runoff',
      party: 'republican',
    },
  ],
  tracks: [],
  officeholders: [],
};
