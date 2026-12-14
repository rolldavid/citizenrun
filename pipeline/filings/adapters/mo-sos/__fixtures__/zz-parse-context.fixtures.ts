// Missouri's parse context for the mo-sos adapter and contest-map tests: rows copied unchanged from
// the MO stage outputs (the state unit and districts from s01-base; the congressional and
// legislative seats from s02-known) and from an in-process run of the expansion over the whole
// state's saved units with the merged template and rules module (offices and their elections from
// 2026 to 2028), the home holding no s04-expand output for the state on 2026-12-09. Only the rows
// the cases need are kept, with a county office's 2026 elections as the state's other contests;
// tracks and officeholders are not read by the adapter and are left empty. Today is the list
// fixture's date.
import type { ParseContext } from '../../../types.ts';

export const moParseContext: ParseContext = {
  "state": "MO",
  "today": "2026-12-04",
  "checkedAt": "2026-12-04T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:129424",
      "kind": "county",
      "name": "Boone County",
      "parentKey": null
    },
    {
      "key": "state:MO",
      "kind": "state",
      "name": "Missouri",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "tiger:cd:2901",
      "jurisdictionKey": "state:MO",
      "name": "Congressional District 1"
    },
    {
      "key": "tiger:cd:2902",
      "jurisdictionKey": "state:MO",
      "name": "Congressional District 2"
    },
    {
      "key": "tiger:cd:2905",
      "jurisdictionKey": "state:MO",
      "name": "Congressional District 5"
    },
    {
      "key": "tiger:county:29019",
      "jurisdictionKey": "census:129424",
      "name": "Boone County"
    },
    {
      "key": "tiger:sldl:29001",
      "jurisdictionKey": "state:MO",
      "name": "State House District 1"
    },
    {
      "key": "tiger:sldu:29002",
      "jurisdictionKey": "state:MO",
      "name": "State Senate District 2"
    },
    {
      "key": "tiger:state:29",
      "jurisdictionKey": "state:MO",
      "name": "Missouri"
    }
  ],
  "offices": [
    {
      "slug": "mo-boone-county-circuit-clerk",
      "title": "Boone County Circuit Clerk",
      "jurisdictionKey": "census:129424",
      "districtKey": "tiger:county:29019",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-governor-of-missouri",
      "title": "Governor of Missouri",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:state:29",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-lieutenant-governor-of-missouri",
      "title": "Lieutenant Governor of Missouri",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:state:29",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-attorney-general",
      "title": "Missouri Attorney General",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:state:29",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-circuit-judge-circuit-11-division-1",
      "title": "Circuit Judge, Circuit 11, Division 1",
      "jurisdictionKey": "state:MO",
      "districtKey": "county_union:MO:court-circuit-11",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-circuit-judge-circuit-11-division-2",
      "title": "Circuit Judge, Circuit 11, Division 2",
      "jurisdictionKey": "state:MO",
      "districtKey": "county_union:MO:court-circuit-11",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-1982",
      "title": "Circuit Judge, Circuit 19, seat first elected 1982",
      "jurisdictionKey": "state:MO",
      "districtKey": "county_union:MO:court-circuit-19",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-1984",
      "title": "Circuit Judge, Circuit 19, seat first elected 1984",
      "jurisdictionKey": "state:MO",
      "districtKey": "county_union:MO:court-circuit-19",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-2002",
      "title": "Circuit Judge, Circuit 19, seat first elected 2002",
      "jurisdictionKey": "state:MO",
      "districtKey": "county_union:MO:court-circuit-19",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-2030",
      "title": "Circuit Judge, Circuit 19, seat first elected 2030",
      "jurisdictionKey": "state:MO",
      "districtKey": "county_union:MO:court-circuit-19",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-circuit-judge-circuit-36",
      "title": "Circuit Judge, Circuit 36",
      "jurisdictionKey": "state:MO",
      "districtKey": "county_union:MO:court-circuit-36",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-secretary-of-state",
      "title": "Missouri Secretary of State",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:state:29",
      "officeTypeId": "secretary-of-state",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-state-auditor",
      "title": "Missouri State Auditor",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:state:29",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-state-treasurer",
      "title": "Missouri State Treasurer",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:state:29",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-state-house-district-1",
      "title": "State House District 1",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:sldl:29001",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-state-senate-district-2",
      "title": "State Senate District 2",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:sldu:29002",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-u-s-representative-congressional-district-1",
      "title": "U.S. Representative, Congressional District 1",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:cd:2901",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-u-s-representative-congressional-district-2",
      "title": "U.S. Representative, Congressional District 2",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:cd:2902",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "mo-missouri-u-s-representative-congressional-district-5",
      "title": "U.S. Representative, Congressional District 5",
      "jurisdictionKey": "state:MO",
      "districtKey": "tiger:cd:2905",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "mo-boone-county-circuit-clerk|2026-08-04|primary|democratic",
      "officeSlug": "mo-boone-county-circuit-clerk",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-boone-county-circuit-clerk|2026-08-04|primary|libertarian",
      "officeSlug": "mo-boone-county-circuit-clerk",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-boone-county-circuit-clerk|2026-08-04|primary|republican",
      "officeSlug": "mo-boone-county-circuit-clerk",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-boone-county-circuit-clerk|2026-11-03|general|",
      "officeSlug": "mo-boone-county-circuit-clerk",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-governor-of-missouri|2028-08-08|primary|democratic",
      "officeSlug": "mo-governor-of-missouri",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-governor-of-missouri|2028-08-08|primary|libertarian",
      "officeSlug": "mo-governor-of-missouri",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-governor-of-missouri|2028-08-08|primary|republican",
      "officeSlug": "mo-governor-of-missouri",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-governor-of-missouri|2028-11-07|general|",
      "officeSlug": "mo-governor-of-missouri",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-lieutenant-governor-of-missouri|2028-08-08|primary|democratic",
      "officeSlug": "mo-lieutenant-governor-of-missouri",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-lieutenant-governor-of-missouri|2028-08-08|primary|libertarian",
      "officeSlug": "mo-lieutenant-governor-of-missouri",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-lieutenant-governor-of-missouri|2028-08-08|primary|republican",
      "officeSlug": "mo-lieutenant-governor-of-missouri",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-lieutenant-governor-of-missouri|2028-11-07|general|",
      "officeSlug": "mo-lieutenant-governor-of-missouri",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-attorney-general|2028-08-08|primary|democratic",
      "officeSlug": "mo-missouri-attorney-general",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-missouri-attorney-general|2028-08-08|primary|libertarian",
      "officeSlug": "mo-missouri-attorney-general",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-missouri-attorney-general|2028-08-08|primary|republican",
      "officeSlug": "mo-missouri-attorney-general",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-missouri-attorney-general|2028-11-07|general|",
      "officeSlug": "mo-missouri-attorney-general",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-11-division-1|2026-08-04|primary|democratic",
      "officeSlug": "mo-missouri-circuit-judge-circuit-11-division-1",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-11-division-1|2026-08-04|primary|libertarian",
      "officeSlug": "mo-missouri-circuit-judge-circuit-11-division-1",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-11-division-1|2026-08-04|primary|republican",
      "officeSlug": "mo-missouri-circuit-judge-circuit-11-division-1",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-11-division-1|2026-11-03|general|",
      "officeSlug": "mo-missouri-circuit-judge-circuit-11-division-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-11-division-2|2028-08-08|primary|democratic",
      "officeSlug": "mo-missouri-circuit-judge-circuit-11-division-2",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-11-division-2|2028-08-08|primary|libertarian",
      "officeSlug": "mo-missouri-circuit-judge-circuit-11-division-2",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-11-division-2|2028-08-08|primary|republican",
      "officeSlug": "mo-missouri-circuit-judge-circuit-11-division-2",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-11-division-2|2028-11-07|general|",
      "officeSlug": "mo-missouri-circuit-judge-circuit-11-division-2",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-1984|2026-08-04|primary|democratic",
      "officeSlug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-1984",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-1984|2026-08-04|primary|libertarian",
      "officeSlug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-1984",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-1984|2026-08-04|primary|republican",
      "officeSlug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-1984",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-1984|2026-11-03|general|",
      "officeSlug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-1984",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-2002|2026-08-04|primary|democratic",
      "officeSlug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-2002",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-2002|2026-08-04|primary|libertarian",
      "officeSlug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-2002",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-2002|2026-08-04|primary|republican",
      "officeSlug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-2002",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-2002|2026-11-03|general|",
      "officeSlug": "mo-missouri-circuit-judge-circuit-19-seat-first-elected-2002",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-36|2026-08-04|primary|democratic",
      "officeSlug": "mo-missouri-circuit-judge-circuit-36",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-36|2026-08-04|primary|libertarian",
      "officeSlug": "mo-missouri-circuit-judge-circuit-36",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-36|2026-08-04|primary|republican",
      "officeSlug": "mo-missouri-circuit-judge-circuit-36",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-missouri-circuit-judge-circuit-36|2026-11-03|general|",
      "officeSlug": "mo-missouri-circuit-judge-circuit-36",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-secretary-of-state|2028-08-08|primary|democratic",
      "officeSlug": "mo-missouri-secretary-of-state",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-missouri-secretary-of-state|2028-08-08|primary|libertarian",
      "officeSlug": "mo-missouri-secretary-of-state",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-missouri-secretary-of-state|2028-08-08|primary|republican",
      "officeSlug": "mo-missouri-secretary-of-state",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-missouri-secretary-of-state|2028-11-07|general|",
      "officeSlug": "mo-missouri-secretary-of-state",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-state-auditor|2026-08-04|primary|democratic",
      "officeSlug": "mo-missouri-state-auditor",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-missouri-state-auditor|2026-08-04|primary|libertarian",
      "officeSlug": "mo-missouri-state-auditor",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-missouri-state-auditor|2026-08-04|primary|republican",
      "officeSlug": "mo-missouri-state-auditor",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-missouri-state-auditor|2026-11-03|general|",
      "officeSlug": "mo-missouri-state-auditor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-state-treasurer|2028-08-08|primary|democratic",
      "officeSlug": "mo-missouri-state-treasurer",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "mo-missouri-state-treasurer|2028-08-08|primary|libertarian",
      "officeSlug": "mo-missouri-state-treasurer",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "mo-missouri-state-treasurer|2028-08-08|primary|republican",
      "officeSlug": "mo-missouri-state-treasurer",
      "date": "2028-08-08",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "mo-missouri-state-treasurer|2028-11-07|general|",
      "officeSlug": "mo-missouri-state-treasurer",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-u-s-representative-congressional-district-1|2028-11-07|general|",
      "officeSlug": "mo-missouri-u-s-representative-congressional-district-1",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-u-s-representative-congressional-district-2|2028-11-07|general|",
      "officeSlug": "mo-missouri-u-s-representative-congressional-district-2",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "mo-missouri-u-s-representative-congressional-district-5|2028-11-07|general|",
      "officeSlug": "mo-missouri-u-s-representative-congressional-district-5",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
