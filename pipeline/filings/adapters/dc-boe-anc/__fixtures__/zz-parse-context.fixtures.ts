// The District of Columbia's parse context for the dc-boe-anc tests: rows copied unchanged from the
// DC stage outputs read on 2026-12-08 (offices, elections and districts from s04-expand; tracks from
// s05-deadlines). Only the commissioner offices the cases need are kept, with the 2026 general
// election's contests; today is the list fixture's date.
import type { ParseContext } from '../../../types.ts';

export const dcAncParseContext: ParseContext = {
  "state": "DC",
  "today": "2026-11-29",
  "checkedAt": "2026-11-29T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:124214",
      "kind": "city",
      "name": "Washington city",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "parent_fallback:census:124214:1a01",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 1A01"
    },
    {
      "key": "parent_fallback:census:124214:1a02",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 1A02"
    },
    {
      "key": "parent_fallback:census:124214:1a04",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 1A04"
    },
    {
      "key": "parent_fallback:census:124214:1a07",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 1A07"
    },
    {
      "key": "parent_fallback:census:124214:1d03",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 1D03"
    },
    {
      "key": "parent_fallback:census:124214:3g01",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 3G01"
    },
    {
      "key": "parent_fallback:census:124214:4b10",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 4B10"
    },
    {
      "key": "parent_fallback:census:124214:4c04",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 4C04"
    },
    {
      "key": "parent_fallback:census:124214:6-8f01",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 6/8F01"
    },
    {
      "key": "parent_fallback:census:124214:6-8f02",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 6/8F02"
    },
    {
      "key": "parent_fallback:census:124214:6-8f05",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 6/8F05"
    },
    {
      "key": "parent_fallback:census:124214:6d08",
      "jurisdictionKey": "census:124214",
      "name": "Washington city 6D08"
    }
  ],
  "offices": [
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a01",
      "title": "Advisory Neighborhood Commissioner, Single Member District 1A01",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:1a01",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a02",
      "title": "Advisory Neighborhood Commissioner, Single Member District 1A02",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:1a02",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a04",
      "title": "Advisory Neighborhood Commissioner, Single Member District 1A04",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:1a04",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a07",
      "title": "Advisory Neighborhood Commissioner, Single Member District 1A07",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:1a07",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1d03",
      "title": "Advisory Neighborhood Commissioner, Single Member District 1D03",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:1d03",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-3g01",
      "title": "Advisory Neighborhood Commissioner, Single Member District 3G01",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:3g01",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-4b10",
      "title": "Advisory Neighborhood Commissioner, Single Member District 4B10",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:4b10",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-4c04",
      "title": "Advisory Neighborhood Commissioner, Single Member District 4C04",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:4c04",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f01",
      "title": "Advisory Neighborhood Commissioner, Single Member District 6/8F01",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:6-8f01",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f02",
      "title": "Advisory Neighborhood Commissioner, Single Member District 6/8F02",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:6-8f02",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f05",
      "title": "Advisory Neighborhood Commissioner, Single Member District 6/8F05",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:6-8f05",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6d08",
      "title": "Advisory Neighborhood Commissioner, Single Member District 6D08",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:6d08",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a01|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a01",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a02|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a02",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a04|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a04",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a07|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a07",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1d03|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1d03",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-3g01|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-3g01",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-4b10|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-4b10",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-4c04|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-4c04",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f01|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f01",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f02|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f02",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f05|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f05",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6d08|2026-11-03|general|",
      "officeSlug": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6d08",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a01|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a02|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a04|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1a07|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-1d03|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-3g01|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-4b10|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-4c04|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f01|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f02|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6-8f05|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-advisory-neighborhood-commissioner-single-member-district-6d08|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    }
  ],
  "officeholders": []
};
