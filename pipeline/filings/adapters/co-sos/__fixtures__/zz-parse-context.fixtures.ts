// Colorado's parse context for the co-sos tests: rows copied unchanged from the CO stage outputs
// read on 2026-12-07 (offices from s04-expand and, for the congressional and legislative seats and
// the two U.S. Senate seats, s02-known; their elections from 2026 to 2028 from the same stages). Only
// the offices the cases need are kept, with a neighbour of each kind; today is the list fixture's date.
import type { ParseContext } from '../../../types.ts';

export const coParseContext: ParseContext = {
  "state": "CO",
  "today": "2026-12-06",
  "checkedAt": "2026-12-06T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:143592",
      "kind": "special_district",
      "name": "Regional Transportation District",
      "parentKey": null
    },
    {
      "key": "state:CO",
      "kind": "state",
      "name": "Colorado",
      "parentKey": null
    }
  ],
  "districts": [],
  "offices": [
    {
      "slug": "co-colorado-attorney-general",
      "title": "Colorado Attorney General",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:state:08",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-colorado-judge-of-the-county-court-adams-county",
      "title": "Judge of the County Court, Adams County",
      "jurisdictionKey": "state:CO",
      "districtKey": "county_union:CO:court-county-08001",
      "officeTypeId": "trial-judge",
      "seats": 8,
      "placeholder": false
    },
    {
      "slug": "co-colorado-judge-of-the-county-court-rio-blanco-county",
      "title": "Judge of the County Court, Rio Blanco County",
      "jurisdictionKey": "state:CO",
      "districtKey": "county_union:CO:court-county-08103",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-colorado-judge-of-the-district-court-first-judicial-district",
      "title": "Judge of the District Court, First Judicial District",
      "jurisdictionKey": "state:CO",
      "districtKey": "county_union:CO:court-judicial-district-1",
      "officeTypeId": "trial-judge",
      "seats": 14,
      "placeholder": false
    },
    {
      "slug": "co-colorado-judge-of-the-district-court-second-judicial-district",
      "title": "Judge of the District Court, Second Judicial District",
      "jurisdictionKey": "state:CO",
      "districtKey": "county_union:CO:court-judicial-district-2",
      "officeTypeId": "trial-judge",
      "seats": 27,
      "placeholder": false
    },
    {
      "slug": "co-colorado-judge-of-the-juvenile-court-of-the-city-and-county-of-denver",
      "title": "Judge of the Juvenile Court of the City and County of Denver",
      "jurisdictionKey": "state:CO",
      "districtKey": "county_union:CO:court-county-08031",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "co-colorado-judge-of-the-probate-court-of-the-city-and-county-of-denver",
      "title": "Judge of the Probate Court of the City and County of Denver",
      "jurisdictionKey": "state:CO",
      "districtKey": "county_union:CO:court-county-08031",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-colorado-secretary-of-state",
      "title": "Colorado Secretary of State",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:state:08",
      "officeTypeId": "secretary-of-state",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-colorado-state-house-district-38",
      "title": "State House District 38",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:sldl:08038",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-colorado-state-senate-district-35",
      "title": "State Senate District 35",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:sldu:08035",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-colorado-state-treasurer",
      "title": "Colorado State Treasurer",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:state:08",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-colorado-u-s-representative-congressional-district-5",
      "title": "U.S. Representative, Congressional District 5",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:cd:0805",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-colorado-u-s-representative-congressional-district-6",
      "title": "U.S. Representative, Congressional District 6",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:cd:0806",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-colorado-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:state:08",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-colorado-u-s-senator-class-3",
      "title": "U.S. Senator, Class 3",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:state:08",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-governor-of-colorado",
      "title": "Governor of Colorado",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:state:08",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-judge-of-the-colorado-court-of-appeals",
      "title": "Judge of the Colorado Court of Appeals",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:state:08",
      "officeTypeId": "state-appellate-judge",
      "seats": 22,
      "placeholder": false
    },
    {
      "slug": "co-justice-of-the-colorado-supreme-court",
      "title": "Justice of the Colorado Supreme Court",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:state:08",
      "officeTypeId": "state-appellate-judge",
      "seats": 7,
      "placeholder": false
    },
    {
      "slug": "co-lieutenant-governor-of-colorado",
      "title": "Lieutenant Governor of Colorado",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:state:08",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-regent-of-the-university-of-colorado-at-large",
      "title": "Regent of the University of Colorado, At Large",
      "jurisdictionKey": "state:CO",
      "districtKey": "tiger:state:08",
      "officeTypeId": "university-regent",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-regent-of-the-university-of-colorado-congressional-district-2",
      "title": "Regent of the University of Colorado, Congressional District 2",
      "jurisdictionKey": "state:CO",
      "districtKey": "parent_fallback:state:CO:congressional-district-2",
      "officeTypeId": "university-regent",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-regent-of-the-university-of-colorado-congressional-district-6",
      "title": "Regent of the University of Colorado, Congressional District 6",
      "jurisdictionKey": "state:CO",
      "districtKey": "parent_fallback:state:CO:congressional-district-6",
      "officeTypeId": "university-regent",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-regional-transportation-district-director-district-b",
      "title": "Regional Transportation District Director, District B",
      "jurisdictionKey": "census:143592",
      "districtKey": "parent_fallback:census:143592:district-b",
      "officeTypeId": "transit-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "co-regional-transportation-district-director-district-c",
      "title": "Regional Transportation District Director, District C",
      "jurisdictionKey": "census:143592",
      "districtKey": "parent_fallback:census:143592:district-c",
      "officeTypeId": "transit-board",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "co-colorado-attorney-general|2026-06-30|primary|democratic",
      "officeSlug": "co-colorado-attorney-general",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "co-colorado-attorney-general|2026-06-30|primary|libertarian",
      "officeSlug": "co-colorado-attorney-general",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "co-colorado-attorney-general|2026-06-30|primary|republican",
      "officeSlug": "co-colorado-attorney-general",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "co-colorado-attorney-general|2026-06-30|primary|unity",
      "officeSlug": "co-colorado-attorney-general",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "unity"
    },
    {
      "key": "co-colorado-attorney-general|2026-11-03|general|",
      "officeSlug": "co-colorado-attorney-general",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-secretary-of-state|2026-06-30|primary|democratic",
      "officeSlug": "co-colorado-secretary-of-state",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "co-colorado-secretary-of-state|2026-06-30|primary|libertarian",
      "officeSlug": "co-colorado-secretary-of-state",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "co-colorado-secretary-of-state|2026-06-30|primary|republican",
      "officeSlug": "co-colorado-secretary-of-state",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "co-colorado-secretary-of-state|2026-06-30|primary|unity",
      "officeSlug": "co-colorado-secretary-of-state",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "unity"
    },
    {
      "key": "co-colorado-secretary-of-state|2026-11-03|general|",
      "officeSlug": "co-colorado-secretary-of-state",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-state-treasurer|2026-06-30|primary|democratic",
      "officeSlug": "co-colorado-state-treasurer",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "co-colorado-state-treasurer|2026-06-30|primary|libertarian",
      "officeSlug": "co-colorado-state-treasurer",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "co-colorado-state-treasurer|2026-06-30|primary|republican",
      "officeSlug": "co-colorado-state-treasurer",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "co-colorado-state-treasurer|2026-06-30|primary|unity",
      "officeSlug": "co-colorado-state-treasurer",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "unity"
    },
    {
      "key": "co-colorado-state-treasurer|2026-11-03|general|",
      "officeSlug": "co-colorado-state-treasurer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-u-s-representative-congressional-district-5|2026-11-03|general|",
      "officeSlug": "co-colorado-u-s-representative-congressional-district-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-u-s-representative-congressional-district-5|2028-11-07|general|",
      "officeSlug": "co-colorado-u-s-representative-congressional-district-5",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-u-s-representative-congressional-district-5|2028-11-07|general|",
      "officeSlug": "co-colorado-u-s-representative-congressional-district-5",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-u-s-representative-congressional-district-6|2026-11-03|general|",
      "officeSlug": "co-colorado-u-s-representative-congressional-district-6",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-u-s-representative-congressional-district-6|2028-11-07|general|",
      "officeSlug": "co-colorado-u-s-representative-congressional-district-6",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-u-s-representative-congressional-district-6|2028-11-07|general|",
      "officeSlug": "co-colorado-u-s-representative-congressional-district-6",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-u-s-senator-class-2|2026-11-03|general|",
      "officeSlug": "co-colorado-u-s-senator-class-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-u-s-senator-class-3|2028-11-07|general|",
      "officeSlug": "co-colorado-u-s-senator-class-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-colorado-u-s-senator-class-3|2028-11-07|general|",
      "officeSlug": "co-colorado-u-s-senator-class-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-governor-of-colorado|2026-06-30|primary|democratic",
      "officeSlug": "co-governor-of-colorado",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "co-governor-of-colorado|2026-06-30|primary|libertarian",
      "officeSlug": "co-governor-of-colorado",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "co-governor-of-colorado|2026-06-30|primary|republican",
      "officeSlug": "co-governor-of-colorado",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "co-governor-of-colorado|2026-06-30|primary|unity",
      "officeSlug": "co-governor-of-colorado",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "unity"
    },
    {
      "key": "co-governor-of-colorado|2026-11-03|general|",
      "officeSlug": "co-governor-of-colorado",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-lieutenant-governor-of-colorado|2026-11-03|general|",
      "officeSlug": "co-lieutenant-governor-of-colorado",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-regent-of-the-university-of-colorado-congressional-district-2|2026-06-30|primary|democratic",
      "officeSlug": "co-regent-of-the-university-of-colorado-congressional-district-2",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "co-regent-of-the-university-of-colorado-congressional-district-2|2026-06-30|primary|republican",
      "officeSlug": "co-regent-of-the-university-of-colorado-congressional-district-2",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "co-regent-of-the-university-of-colorado-congressional-district-2|2026-11-03|general|",
      "officeSlug": "co-regent-of-the-university-of-colorado-congressional-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "co-regent-of-the-university-of-colorado-congressional-district-6|2026-06-30|primary|democratic",
      "officeSlug": "co-regent-of-the-university-of-colorado-congressional-district-6",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "co-regent-of-the-university-of-colorado-congressional-district-6|2026-06-30|primary|republican",
      "officeSlug": "co-regent-of-the-university-of-colorado-congressional-district-6",
      "date": "2026-06-30",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "co-regent-of-the-university-of-colorado-congressional-district-6|2026-11-03|general|",
      "officeSlug": "co-regent-of-the-university-of-colorado-congressional-district-6",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
