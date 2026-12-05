// Virginia's parse context for the state results tests: rows copied unchanged from the VA stage
// outputs read on 2026-12-04 (jurisdictions and districts from s01-base, s02-coops and s04-expand; offices
// and elections from s04-expand). Only the jurisdictions of the offices the saved export's contests map to
// are kept, with all their offices; tracks and officeholders are empty.
import type { ParseContext } from '../../../filings/types.ts';

export const vaResultsParseContext: ParseContext = {
  state: 'VA',
  today: '2026-12-04',
  checkedAt: '2026-12-04T00:00:00.000Z',
  jurisdictions: [
    {
      key: 'state:VA',
      kind: 'state',
      name: 'Virginia',
      parentKey: null,
    },
  ],
  districts: [
    {
      key: 'tiger:state:51',
      jurisdictionKey: 'state:VA',
      name: 'Virginia',
    },
  ],
  offices: [
    {
      slug: 'va-virginia-attorney-general',
      title: 'Attorney General',
      jurisdictionKey: 'state:VA',
      districtKey: 'tiger:state:51',
      officeTypeId: 'attorney-general',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'va-virginia-governor',
      title: 'Governor',
      jurisdictionKey: 'state:VA',
      districtKey: 'tiger:state:51',
      officeTypeId: 'governor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'va-virginia-lieutenant-governor',
      title: 'Lieutenant Governor',
      jurisdictionKey: 'state:VA',
      districtKey: 'tiger:state:51',
      officeTypeId: 'statewide-executive-other',
      seats: 1,
      placeholder: false,
    },
  ],
  elections: [
    {
      key: 'va-virginia-attorney-general|2025-11-04|general|',
      officeSlug: 'va-virginia-attorney-general',
      date: '2025-11-04',
      kind: 'general',
      party: null,
    },
    {
      key: 'va-virginia-attorney-general|2029-06-19|primary|democratic',
      officeSlug: 'va-virginia-attorney-general',
      date: '2029-06-19',
      kind: 'primary',
      party: 'democratic',
    },
    {
      key: 'va-virginia-attorney-general|2029-06-19|primary|republican',
      officeSlug: 'va-virginia-attorney-general',
      date: '2029-06-19',
      kind: 'primary',
      party: 'republican',
    },
    {
      key: 'va-virginia-attorney-general|2029-11-06|general|',
      officeSlug: 'va-virginia-attorney-general',
      date: '2029-11-06',
      kind: 'general',
      party: null,
    },
    {
      key: 'va-virginia-governor|2025-11-04|general|',
      officeSlug: 'va-virginia-governor',
      date: '2025-11-04',
      kind: 'general',
      party: null,
    },
    {
      key: 'va-virginia-governor|2029-06-19|primary|democratic',
      officeSlug: 'va-virginia-governor',
      date: '2029-06-19',
      kind: 'primary',
      party: 'democratic',
    },
    {
      key: 'va-virginia-governor|2029-06-19|primary|republican',
      officeSlug: 'va-virginia-governor',
      date: '2029-06-19',
      kind: 'primary',
      party: 'republican',
    },
    {
      key: 'va-virginia-governor|2029-11-06|general|',
      officeSlug: 'va-virginia-governor',
      date: '2029-11-06',
      kind: 'general',
      party: null,
    },
    {
      key: 'va-virginia-lieutenant-governor|2025-11-04|general|',
      officeSlug: 'va-virginia-lieutenant-governor',
      date: '2025-11-04',
      kind: 'general',
      party: null,
    },
    {
      key: 'va-virginia-lieutenant-governor|2029-06-19|primary|democratic',
      officeSlug: 'va-virginia-lieutenant-governor',
      date: '2029-06-19',
      kind: 'primary',
      party: 'democratic',
    },
    {
      key: 'va-virginia-lieutenant-governor|2029-06-19|primary|republican',
      officeSlug: 'va-virginia-lieutenant-governor',
      date: '2029-06-19',
      kind: 'primary',
      party: 'republican',
    },
    {
      key: 'va-virginia-lieutenant-governor|2029-11-06|general|',
      officeSlug: 'va-virginia-lieutenant-governor',
      date: '2029-11-06',
      kind: 'general',
      party: null,
    },
  ],
  tracks: [],
  officeholders: [],
};
