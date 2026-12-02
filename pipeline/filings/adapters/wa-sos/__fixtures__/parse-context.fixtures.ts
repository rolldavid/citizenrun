// The Washington rows the contest-map and election tests place filings against: jurisdictions,
// districts, offices and elections copied unchanged from the newest complete WA stage outputs
// (s01-base, s04-expand), with today the run date of those outputs.
import type { ParseContext } from '../../../types.ts';

export const waParseContext: ParseContext = {
  state: 'WA',
  today: '2026-12-02',
  checkedAt: '2026-12-02T00:00:00.000Z',
  jurisdictions: [
    {
      key: 'census:114608',
      kind: 'county',
      name: 'Mason County',
      parentKey: null
    },
    {
      key: 'census:114756',
      kind: 'special_district',
      name: 'Mason County Cemetery District 1',
      parentKey: null
    },
    {
      key: 'census:119056',
      kind: 'school_district',
      name: 'Olympia School District',
      parentKey: null
    },
    {
      key: 'census:136133',
      kind: 'city',
      name: 'Bucoda town',
      parentKey: null
    },
    {
      key: 'census:136138',
      kind: 'special_district',
      name: 'Adams County (othello) Park and Recreation District 1',
      parentKey: null
    },
    {
      key: 'census:136250',
      kind: 'special_district',
      name: 'Port of Allyn',
      parentKey: null
    },
    {
      key: 'census:140721',
      kind: 'special_district',
      name: 'Belfair Water District',
      parentKey: null
    },
    {
      key: 'census:159273',
      kind: 'special_district',
      name: 'Thurston County Fire Protection District 3',
      parentKey: null
    },
    {
      key: 'census:176805',
      kind: 'county',
      name: 'Thurston County',
      parentKey: null
    },
    {
      key: 'census:207351',
      kind: 'special_district',
      name: 'Mason County Public Utility District 3',
      parentKey: null
    },
    {
      key: 'state:WA',
      kind: 'state',
      name: 'Washington',
      parentKey: null
    },
    {
      key: 'party:WA:53067:democratic',
      kind: 'party',
      name: 'Thurston County Democratic Party',
      parentKey: null
    }
  ],
  districts: [
    {
      key: 'county_approx:census:114756',
      jurisdictionKey: 'census:114756',
      name: 'Mason County Cemetery District 1'
    },
    {
      key: 'county_approx:census:136138',
      jurisdictionKey: 'census:136138',
      name: 'Adams County (othello) Park and Recreation District 1'
    },
    {
      key: 'county_approx:census:140721',
      jurisdictionKey: 'census:140721',
      name: 'Belfair Water District'
    },
    {
      key: 'county_approx:census:159273',
      jurisdictionKey: 'census:159273',
      name: 'Thurston County Fire Protection District 3'
    },
    {
      key: 'tiger:county:53045',
      jurisdictionKey: 'census:114608',
      name: 'Mason County'
    },
    {
      key: 'tiger:place:5308605',
      jurisdictionKey: 'census:136133',
      name: 'Bucoda town'
    },
    {
      key: 'tiger:state:53',
      jurisdictionKey: 'state:WA',
      name: 'Washington'
    },
    {
      key: 'tiger:unsd:5306180',
      jurisdictionKey: 'census:119056',
      name: 'Olympia School District'
    },
    {
      key: 'county_approx:party:WA:53067:democratic',
      jurisdictionKey: 'party:WA:53067:democratic',
      name: 'Thurston County Democratic Party'
    },
    {
      key: 'parent_fallback:census:136250:district-1',
      jurisdictionKey: 'census:136250',
      name: 'Port of Allyn District 1'
    },
    {
      key: 'parent_fallback:census:136250:district-2',
      jurisdictionKey: 'census:136250',
      name: 'Port of Allyn District 2'
    },
    {
      key: 'parent_fallback:census:136250:district-3',
      jurisdictionKey: 'census:136250',
      name: 'Port of Allyn District 3'
    },
    {
      key: 'parent_fallback:census:176805:district-1',
      jurisdictionKey: 'census:176805',
      name: 'Thurston County District 1'
    },
    {
      key: 'parent_fallback:census:176805:district-2',
      jurisdictionKey: 'census:176805',
      name: 'Thurston County District 2'
    },
    {
      key: 'parent_fallback:census:176805:district-3',
      jurisdictionKey: 'census:176805',
      name: 'Thurston County District 3'
    },
    {
      key: 'parent_fallback:census:176805:district-4',
      jurisdictionKey: 'census:176805',
      name: 'Thurston County District 4'
    },
    {
      key: 'parent_fallback:census:176805:district-5',
      jurisdictionKey: 'census:176805',
      name: 'Thurston County District 5'
    },
    {
      key: 'parent_fallback:census:207351:district-1',
      jurisdictionKey: 'census:207351',
      name: 'Mason County Public Utility District 3 District 1'
    },
    {
      key: 'parent_fallback:census:207351:district-2',
      jurisdictionKey: 'census:207351',
      name: 'Mason County Public Utility District 3 District 2'
    },
    {
      key: 'parent_fallback:census:207351:district-3',
      jurisdictionKey: 'census:207351',
      name: 'Mason County Public Utility District 3 District 3'
    }
  ],
  offices: [
    {
      slug: 'wa-washington-secretary-of-state',
      title: 'Secretary of State',
      jurisdictionKey: 'state:WA',
      districtKey: 'tiger:state:53',
      officeTypeId: 'secretary-of-state',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-thurston-county-democratic-party-precinct-committee-officer',
      title: 'Thurston County Democratic Party Precinct Committee Officer',
      jurisdictionKey: 'party:WA:53067:democratic',
      districtKey: 'county_approx:party:WA:53067:democratic',
      officeTypeId: 'party-precinct-committee',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-mason-county-public-utility-district-3-commissioner-district-1',
      title: 'Mason County Public Utility District 3 Commissioner, District 1',
      jurisdictionKey: 'census:207351',
      districtKey: 'parent_fallback:census:207351:district-1',
      officeTypeId: 'public-power-board',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-mason-county-public-utility-district-3-commissioner-district-2',
      title: 'Mason County Public Utility District 3 Commissioner, District 2',
      jurisdictionKey: 'census:207351',
      districtKey: 'parent_fallback:census:207351:district-2',
      officeTypeId: 'public-power-board',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-mason-county-public-utility-district-3-commissioner-district-3',
      title: 'Mason County Public Utility District 3 Commissioner, District 3',
      jurisdictionKey: 'census:207351',
      districtKey: 'parent_fallback:census:207351:district-3',
      officeTypeId: 'public-power-board',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-thurston-county-fire-protection-district-3-commissioner',
      title: 'Thurston County Fire Protection District 3 Commissioner',
      jurisdictionKey: 'census:159273',
      districtKey: 'county_approx:census:159273',
      officeTypeId: 'fire-district-board',
      seats: 3,
      placeholder: false
    },
    {
      slug: 'wa-belfair-water-district-commissioner',
      title: 'Belfair Water District Commissioner',
      jurisdictionKey: 'census:140721',
      districtKey: 'county_approx:census:140721',
      officeTypeId: 'water-district-board',
      seats: 3,
      placeholder: false
    },
    {
      slug: 'wa-port-of-allyn-commissioner-district-1',
      title: 'Port of Allyn Commissioner, District 1',
      jurisdictionKey: 'census:136250',
      districtKey: 'parent_fallback:census:136250:district-1',
      officeTypeId: 'special-district-other',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-port-of-allyn-commissioner-district-2',
      title: 'Port of Allyn Commissioner, District 2',
      jurisdictionKey: 'census:136250',
      districtKey: 'parent_fallback:census:136250:district-2',
      officeTypeId: 'special-district-other',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-port-of-allyn-commissioner-district-3',
      title: 'Port of Allyn Commissioner, District 3',
      jurisdictionKey: 'census:136250',
      districtKey: 'parent_fallback:census:136250:district-3',
      officeTypeId: 'special-district-other',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-adams-county-othello-park-and-recreation-district-1-commissioner',
      title: 'Adams County (othello) Park and Recreation District 1 Commissioner',
      jurisdictionKey: 'census:136138',
      districtKey: 'county_approx:census:136138',
      officeTypeId: 'special-district-other',
      seats: 5,
      placeholder: false
    },
    {
      slug: 'wa-mason-county-cemetery-district-1-commissioner',
      title: 'Mason County Cemetery District 1 Commissioner',
      jurisdictionKey: 'census:114756',
      districtKey: 'county_approx:census:114756',
      officeTypeId: 'special-district-other',
      seats: 3,
      placeholder: false
    },
    {
      slug: 'wa-olympia-school-district-director',
      title: 'Olympia School District Director',
      jurisdictionKey: 'census:119056',
      districtKey: 'tiger:unsd:5306180',
      officeTypeId: 'school-board',
      seats: 5,
      placeholder: false
    },
    {
      slug: 'wa-thurston-county-commissioner-district-1',
      title: 'Thurston County Commissioner, District 1',
      jurisdictionKey: 'census:176805',
      districtKey: 'parent_fallback:census:176805:district-1',
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-thurston-county-commissioner-district-2',
      title: 'Thurston County Commissioner, District 2',
      jurisdictionKey: 'census:176805',
      districtKey: 'parent_fallback:census:176805:district-2',
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-thurston-county-commissioner-district-3',
      title: 'Thurston County Commissioner, District 3',
      jurisdictionKey: 'census:176805',
      districtKey: 'parent_fallback:census:176805:district-3',
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-thurston-county-commissioner-district-4',
      title: 'Thurston County Commissioner, District 4',
      jurisdictionKey: 'census:176805',
      districtKey: 'parent_fallback:census:176805:district-4',
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-thurston-county-commissioner-district-5',
      title: 'Thurston County Commissioner, District 5',
      jurisdictionKey: 'census:176805',
      districtKey: 'parent_fallback:census:176805:district-5',
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-mason-county-sheriff',
      title: 'Mason County Sheriff',
      jurisdictionKey: 'census:114608',
      districtKey: 'tiger:county:53045',
      officeTypeId: 'sheriff',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-bucoda-town-mayor',
      title: 'Bucoda town Mayor',
      jurisdictionKey: 'census:136133',
      districtKey: 'tiger:place:5308605',
      officeTypeId: 'mayor',
      seats: 1,
      placeholder: false
    },
    {
      slug: 'wa-bucoda-town-council-member',
      title: 'Bucoda town Council Member',
      jurisdictionKey: 'census:136133',
      districtKey: 'tiger:place:5308605',
      officeTypeId: 'city-council',
      seats: 5,
      placeholder: false
    }
  ],
  elections: [
    {
      key: 'wa-mason-county-sheriff|2026-08-04|primary|',
      officeSlug: 'wa-mason-county-sheriff',
      date: '2026-08-04',
      kind: 'primary',
      party: null
    },
    {
      key: 'wa-mason-county-sheriff|2026-11-03|general|',
      officeSlug: 'wa-mason-county-sheriff',
      date: '2026-11-03',
      kind: 'general',
      party: null
    },
    {
      key: 'wa-thurston-county-democratic-party-precinct-committee-officer|2026-08-04|primary|democratic',
      officeSlug: 'wa-thurston-county-democratic-party-precinct-committee-officer',
      date: '2026-08-04',
      kind: 'primary',
      party: 'democratic'
    },
    {
      key: 'wa-thurston-county-democratic-party-precinct-committee-officer|2028-08-01|primary|democratic',
      officeSlug: 'wa-thurston-county-democratic-party-precinct-committee-officer',
      date: '2028-08-01',
      kind: 'primary',
      party: 'democratic'
    },
    {
      key: 'wa-washington-secretary-of-state|2028-08-01|primary|',
      officeSlug: 'wa-washington-secretary-of-state',
      date: '2028-08-01',
      kind: 'primary',
      party: null
    },
    {
      key: 'wa-washington-secretary-of-state|2028-11-07|general|',
      officeSlug: 'wa-washington-secretary-of-state',
      date: '2028-11-07',
      kind: 'general',
      party: null
    }
  ],
  tracks: [],
  officeholders: []
};
