// The Washington rows the finance-registration contest-map and election tests place filings against:
// jurisdictions, offices and elections copied unchanged from the WA stage outputs read on 2026-12-07
// (s01-base, s02-coops, s04-expand). Only the rows the cases need are kept; `today` is a day before the
// 2026 primary, so the fixture list's 2026 rows are still ahead.
import type { ParseContext } from '../../../types.ts';

export const waFinanceParseContext: ParseContext = {
  "state": "WA",
  "today": "2026-06-01",
  "checkedAt": "2026-06-01T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:158973",
      "kind": "special_district",
      "name": "Port of Seattle",
      "parentKey": null
    },
    {
      "key": "census:176798",
      "kind": "county",
      "name": "Kitsap County",
      "parentKey": null
    },
    {
      "key": "census:176803",
      "kind": "county",
      "name": "Snohomish County",
      "parentKey": null
    },
    {
      "key": "census:176808",
      "kind": "county",
      "name": "Yakima County",
      "parentKey": null
    },
    {
      "key": "census:183785",
      "kind": "county",
      "name": "Franklin County",
      "parentKey": null
    },
    {
      "key": "census:202760",
      "kind": "city",
      "name": "Lynnwood city",
      "parentKey": null
    },
    {
      "key": "census:205596",
      "kind": "city",
      "name": "Darrington town",
      "parentKey": null
    },
    {
      "key": "census:205599",
      "kind": "city",
      "name": "Spokane city",
      "parentKey": null
    },
    {
      "key": "state:WA",
      "kind": "state",
      "name": "Washington",
      "parentKey": null
    }
  ],
  "districts": [],
  "offices": [
    {
      "slug": "wa-darrington-town-council-member",
      "title": "Darrington town Council Member",
      "jurisdictionKey": "census:205596",
      "districtKey": "tiger:place:5316690",
      "officeTypeId": "city-council",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "wa-darrington-town-mayor",
      "title": "Darrington town Mayor",
      "jurisdictionKey": "census:205596",
      "districtKey": "tiger:place:5316690",
      "officeTypeId": "mayor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-franklin-county-sheriff",
      "title": "Franklin County Sheriff",
      "jurisdictionKey": "census:183785",
      "districtKey": "tiger:county:53021",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-kitsap-county-commissioner-district-1",
      "title": "Kitsap County Commissioner, District 1",
      "jurisdictionKey": "census:176798",
      "districtKey": "parent_fallback:census:176798:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-kitsap-county-commissioner-district-2",
      "title": "Kitsap County Commissioner, District 2",
      "jurisdictionKey": "census:176798",
      "districtKey": "parent_fallback:census:176798:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-kitsap-county-commissioner-district-3",
      "title": "Kitsap County Commissioner, District 3",
      "jurisdictionKey": "census:176798",
      "districtKey": "parent_fallback:census:176798:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-lynnwood-city",
      "title": "Lynnwood city",
      "jurisdictionKey": "census:202760",
      "districtKey": "tiger:place:5340840",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "wa-port-of-seattle-commissioner-district-1",
      "title": "Port of Seattle Commissioner, District 1",
      "jurisdictionKey": "census:158973",
      "districtKey": "parent_fallback:census:158973:district-1",
      "officeTypeId": "special-district-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-port-of-seattle-commissioner-district-2",
      "title": "Port of Seattle Commissioner, District 2",
      "jurisdictionKey": "census:158973",
      "districtKey": "parent_fallback:census:158973:district-2",
      "officeTypeId": "special-district-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-port-of-seattle-commissioner-district-3",
      "title": "Port of Seattle Commissioner, District 3",
      "jurisdictionKey": "census:158973",
      "districtKey": "parent_fallback:census:158973:district-3",
      "officeTypeId": "special-district-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-spokane-city-council-member-district-3-position-1",
      "title": "Spokane city Council Member, District 3, Position 1",
      "jurisdictionKey": "census:205599",
      "districtKey": "ward:5367000:district-3",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-spokane-city-council-member-district-3-position-2",
      "title": "Spokane city Council Member, District 3, Position 2",
      "jurisdictionKey": "census:205599",
      "districtKey": "ward:5367000:district-3",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-spokane-city-mayor",
      "title": "Spokane city Mayor",
      "jurisdictionKey": "census:205599",
      "districtKey": "tiger:place:5367000",
      "officeTypeId": "mayor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-washington-attorney-general",
      "title": "Attorney General",
      "jurisdictionKey": "state:WA",
      "districtKey": "tiger:state:53",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-washington-governor",
      "title": "Governor",
      "jurisdictionKey": "state:WA",
      "districtKey": "tiger:state:53",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-washington-lieutenant-governor",
      "title": "Lieutenant Governor",
      "jurisdictionKey": "state:WA",
      "districtKey": "tiger:state:53",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-yakima-county-commissioner-district-1",
      "title": "Yakima County Commissioner, District 1",
      "jurisdictionKey": "census:176808",
      "districtKey": "parent_fallback:census:176808:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-yakima-county-commissioner-district-2",
      "title": "Yakima County Commissioner, District 2",
      "jurisdictionKey": "census:176808",
      "districtKey": "parent_fallback:census:176808:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wa-yakima-county-commissioner-district-3",
      "title": "Yakima County Commissioner, District 3",
      "jurisdictionKey": "census:176808",
      "districtKey": "parent_fallback:census:176808:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "wa-franklin-county-sheriff|2026-08-04|primary|",
      "officeSlug": "wa-franklin-county-sheriff",
      "date": "2026-08-04",
      "kind": "primary",
      "party": null
    },
    {
      "key": "wa-franklin-county-sheriff|2026-11-03|general|",
      "officeSlug": "wa-franklin-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "wa-washington-attorney-general|2028-08-01|primary|",
      "officeSlug": "wa-washington-attorney-general",
      "date": "2028-08-01",
      "kind": "primary",
      "party": null
    },
    {
      "key": "wa-washington-attorney-general|2028-11-07|general|",
      "officeSlug": "wa-washington-attorney-general",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "wa-washington-governor|2028-08-01|primary|",
      "officeSlug": "wa-washington-governor",
      "date": "2028-08-01",
      "kind": "primary",
      "party": null
    },
    {
      "key": "wa-washington-governor|2028-11-07|general|",
      "officeSlug": "wa-washington-governor",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "wa-washington-lieutenant-governor|2028-08-01|primary|",
      "officeSlug": "wa-washington-lieutenant-governor",
      "date": "2028-08-01",
      "kind": "primary",
      "party": null
    },
    {
      "key": "wa-washington-lieutenant-governor|2028-11-07|general|",
      "officeSlug": "wa-washington-lieutenant-governor",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
