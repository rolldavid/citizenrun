// Alaska's parse context for the ak-elections adapter and contest-map tests. The congressional,
// U.S. Senate and legislative offices and the federal elections are rows copied unchanged from the
// AK stage output s02-known (read on 2026-12-15), the districts and the state from s01-base. The
// pipeline's home held no s04-expand output for Alaska yet, so the Governor, Lieutenant Governor
// and appellate court offices and the 2026 elections of the Governor, the Lieutenant Governor,
// Senate District A and House District 1 are the rows the expand stage gives when run in memory
// (the pilot harness) over the statewide family's saved units with the merged template and the
// registered rules module, as of 2026-12-15, with stage 2's refs of those two districts given the
// schedule the statewide fragment states for them (as the state's expansion test gives them).
// Every contest has no party (the top-four primary). Only the rows the cases need are kept;
// tracks and officeholders are not read by the adapter and are left empty.
import type { ParseContext } from '../../../types.ts';

export const akParseContext: ParseContext = {
  "state": "AK",
  "today": "2026-12-15",
  "checkedAt": "2026-12-15T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "state:AK",
      "kind": "state",
      "name": "Alaska",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "tiger:cd:0200",
      "jurisdictionKey": "state:AK",
      "name": "Congressional District (at Large)"
    },
    {
      "key": "tiger:sldl:02001",
      "jurisdictionKey": "state:AK",
      "name": "State House District 1"
    },
    {
      "key": "tiger:sldl:02002",
      "jurisdictionKey": "state:AK",
      "name": "State House District 2"
    },
    {
      "key": "tiger:sldl:02008",
      "jurisdictionKey": "state:AK",
      "name": "State House District 8"
    },
    {
      "key": "tiger:sldl:02020",
      "jurisdictionKey": "state:AK",
      "name": "State House District 20"
    },
    {
      "key": "tiger:sldl:02028",
      "jurisdictionKey": "state:AK",
      "name": "State House District 28"
    },
    {
      "key": "tiger:sldu:0200A",
      "jurisdictionKey": "state:AK",
      "name": "State Senate District A"
    },
    {
      "key": "tiger:sldu:0200C",
      "jurisdictionKey": "state:AK",
      "name": "State Senate District C"
    },
    {
      "key": "tiger:state:02",
      "jurisdictionKey": "state:AK",
      "name": "Alaska"
    }
  ],
  "offices": [
    {
      "slug": "ak-governor-of-alaska",
      "title": "Governor of Alaska",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:state:02",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-judge-of-the-alaska-court-of-appeals",
      "title": "Judge of the Alaska Court of Appeals",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:state:02",
      "officeTypeId": "state-appellate-judge",
      "seats": 4,
      "placeholder": false
    },
    {
      "slug": "ak-justice-of-the-alaska-supreme-court",
      "title": "Justice of the Alaska Supreme Court",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:state:02",
      "officeTypeId": "state-appellate-judge",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "ak-lieutenant-governor-of-alaska",
      "title": "Lieutenant Governor of Alaska",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:state:02",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-alaska-u-s-representative-congressional-district-at-large",
      "title": "U.S. Representative, Congressional District (at Large)",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:cd:0200",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-alaska-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:state:02",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-alaska-u-s-senator-class-3",
      "title": "U.S. Senator, Class 3",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:state:02",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-alaska-state-senate-district-a",
      "title": "State Senate District A",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:sldu:0200A",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-alaska-state-senate-district-c",
      "title": "State Senate District C",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:sldu:0200C",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-alaska-state-house-district-1",
      "title": "State House District 1",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:sldl:02001",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-alaska-state-house-district-2",
      "title": "State House District 2",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:sldl:02002",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-alaska-state-house-district-8",
      "title": "State House District 8",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:sldl:02008",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-alaska-state-house-district-20",
      "title": "State House District 20",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:sldl:02020",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ak-alaska-state-house-district-28",
      "title": "State House District 28",
      "jurisdictionKey": "state:AK",
      "districtKey": "tiger:sldl:02028",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "ak-alaska-state-house-district-1|2026-08-18|primary|",
      "officeSlug": "ak-alaska-state-house-district-1",
      "date": "2026-08-18",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ak-alaska-state-house-district-1|2026-11-03|general|",
      "officeSlug": "ak-alaska-state-house-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ak-alaska-state-senate-district-a|2026-08-18|primary|",
      "officeSlug": "ak-alaska-state-senate-district-a",
      "date": "2026-08-18",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ak-alaska-state-senate-district-a|2026-11-03|general|",
      "officeSlug": "ak-alaska-state-senate-district-a",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ak-governor-of-alaska|2026-08-18|primary|",
      "officeSlug": "ak-governor-of-alaska",
      "date": "2026-08-18",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ak-governor-of-alaska|2026-11-03|general|",
      "officeSlug": "ak-governor-of-alaska",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ak-lieutenant-governor-of-alaska|2026-08-18|primary|",
      "officeSlug": "ak-lieutenant-governor-of-alaska",
      "date": "2026-08-18",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ak-lieutenant-governor-of-alaska|2026-11-03|general|",
      "officeSlug": "ak-lieutenant-governor-of-alaska",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ak-alaska-u-s-representative-congressional-district-at-large|2026-11-03|general|",
      "officeSlug": "ak-alaska-u-s-representative-congressional-district-at-large",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ak-alaska-u-s-representative-congressional-district-at-large|2028-11-07|general|",
      "officeSlug": "ak-alaska-u-s-representative-congressional-district-at-large",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ak-alaska-u-s-senator-class-2|2026-11-03|general|",
      "officeSlug": "ak-alaska-u-s-senator-class-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ak-alaska-u-s-senator-class-3|2028-11-07|general|",
      "officeSlug": "ak-alaska-u-s-senator-class-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
