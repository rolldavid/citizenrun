// North Carolina's parse context for the nc-sbe contest-map and election tests: rows copied unchanged
// from the NC stage outputs read on 2026-12-02 (jurisdictions and districts from s01-base, s02-coops and
// s04-expand; offices from s04-expand and, for the legislative and congressional seats, s02-known;
// elections from s04-expand). Only the rows the cases need are kept; `today` is the list fixture's date.
import type { ParseContext } from '../../../types.ts';

export const ncParseContext: ParseContext = {
  "state": "NC",
  "today": "2026-11-29",
  "checkedAt": "2026-11-29T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "state:NC",
      "kind": "state",
      "name": "North Carolina",
      "parentKey": null
    },
    {
      "key": "census:171094",
      "kind": "county",
      "name": "Durham County",
      "parentKey": null
    },
    {
      "key": "census:212079",
      "kind": "county",
      "name": "Granville County",
      "parentKey": null
    },
    {
      "key": "census:194511",
      "kind": "county",
      "name": "Orange County",
      "parentKey": null
    },
    {
      "key": "census:183767",
      "kind": "school_district",
      "name": "Durham Public Schools",
      "parentKey": "census:171094"
    },
    {
      "key": "census:110014",
      "kind": "school_district",
      "name": "Orange County Schools",
      "parentKey": "census:194511"
    },
    {
      "key": "census:202295",
      "kind": "school_district",
      "name": "Chapel Hill-Carrboro Schools",
      "parentKey": "census:194511"
    },
    {
      "key": "census:171305",
      "kind": "city",
      "name": "Raleigh city",
      "parentKey": null
    },
    {
      "key": "census:191055",
      "kind": "city",
      "name": "Dobson town",
      "parentKey": null
    },
    {
      "key": "census:131787",
      "kind": "special_district",
      "name": "Brown Creek Soil and Water Conservation District",
      "parentKey": null
    },
    {
      "key": "census:153429",
      "kind": "special_district",
      "name": "Camden Soil and Water Conservation District",
      "parentKey": null
    },
    {
      "key": "census:110154",
      "kind": "special_district",
      "name": "Junaluska Sanitary District",
      "parentKey": null
    },
    {
      "key": "census:171099",
      "kind": "county",
      "name": "Haywood County",
      "parentKey": null
    },
    {
      "key": "census:131674",
      "kind": "county",
      "name": "Anson County",
      "parentKey": null
    },
    {
      "key": "census:211405",
      "kind": "county",
      "name": "Surry County",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "tiger:state:37",
      "jurisdictionKey": "state:NC",
      "name": "North Carolina"
    },
    {
      "key": "tiger:cd:3704",
      "jurisdictionKey": "state:NC",
      "name": "Congressional District 4"
    },
    {
      "key": "tiger:sldu:37023",
      "jurisdictionKey": "state:NC",
      "name": "State Senate District 23"
    },
    {
      "key": "tiger:sldl:37030",
      "jurisdictionKey": "state:NC",
      "name": "State House District 30"
    },
    {
      "key": "tiger:county:37063",
      "jurisdictionKey": "census:171094",
      "name": "Durham County"
    },
    {
      "key": "tiger:county:37077",
      "jurisdictionKey": "census:212079",
      "name": "Granville County"
    },
    {
      "key": "tiger:county:37135",
      "jurisdictionKey": "census:194511",
      "name": "Orange County"
    },
    {
      "key": "tiger:unsd:3701260",
      "jurisdictionKey": "census:183767",
      "name": "Durham Public Schools"
    },
    {
      "key": "tiger:unsd:3703480",
      "jurisdictionKey": "census:110014",
      "name": "Orange County Schools"
    },
    {
      "key": "tiger:unsd:3700720",
      "jurisdictionKey": "census:202295",
      "name": "Chapel Hill-Carrboro Schools"
    },
    {
      "key": "tiger:place:3755000",
      "jurisdictionKey": "census:171305",
      "name": "Raleigh city"
    },
    {
      "key": "parent_fallback:census:171305:district-a",
      "jurisdictionKey": "census:171305",
      "name": "Raleigh city District A"
    },
    {
      "key": "parent_fallback:census:171305:district-e",
      "jurisdictionKey": "census:171305",
      "name": "Raleigh city District E"
    },
    {
      "key": "tiger:place:3717340",
      "jurisdictionKey": "census:191055",
      "name": "Dobson town"
    },
    {
      "key": "county_approx:census:131787",
      "jurisdictionKey": "census:131787",
      "name": "Brown Creek Soil and Water Conservation District"
    },
    {
      "key": "county_approx:census:153429",
      "jurisdictionKey": "census:153429",
      "name": "Camden Soil and Water Conservation District"
    },
    {
      "key": "county_approx:census:110154",
      "jurisdictionKey": "census:110154",
      "name": "Junaluska Sanitary District"
    }
  ],
  "offices": [
    {
      "slug": "nc-north-carolina-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:NC",
      "districtKey": "tiger:state:37",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-north-carolina-u-s-senator-class-3",
      "title": "U.S. Senator, Class 3",
      "jurisdictionKey": "state:NC",
      "districtKey": "tiger:state:37",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "title": "U.S. Representative, Congressional District 4",
      "jurisdictionKey": "state:NC",
      "districtKey": "tiger:cd:3704",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-north-carolina-state-senate-district-23",
      "title": "State Senator, District 23",
      "jurisdictionKey": "state:NC",
      "districtKey": "tiger:sldu:37023",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-north-carolina-state-house-district-30",
      "title": "State Representative, District 30",
      "jurisdictionKey": "state:NC",
      "districtKey": "tiger:sldl:37030",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-durham-county-sheriff",
      "title": "Durham County Sheriff",
      "jurisdictionKey": "census:171094",
      "districtKey": "tiger:county:37063",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-granville-county-sheriff",
      "title": "Granville County Sheriff",
      "jurisdictionKey": "census:212079",
      "districtKey": "tiger:county:37077",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-durham-county-clerk-of-superior-court",
      "title": "Durham County Clerk of Superior Court",
      "jurisdictionKey": "census:171094",
      "districtKey": "tiger:county:37063",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-orange-county-register-of-deeds",
      "title": "Orange County Register of Deeds",
      "jurisdictionKey": "census:194511",
      "districtKey": "tiger:county:37135",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-durham-county-board-of-commissioners",
      "title": "Durham County Board of Commissioners",
      "jurisdictionKey": "census:171094",
      "districtKey": "tiger:county:37063",
      "officeTypeId": "county-commission",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "nc-durham-public-schools",
      "title": "Durham Public Schools",
      "jurisdictionKey": "census:183767",
      "districtKey": "tiger:unsd:3701260",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "nc-orange-county-schools",
      "title": "Orange County Schools",
      "jurisdictionKey": "census:110014",
      "districtKey": "tiger:unsd:3703480",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "nc-chapel-hill-carrboro-schools",
      "title": "Chapel Hill-Carrboro Schools",
      "jurisdictionKey": "census:202295",
      "districtKey": "tiger:unsd:3700720",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "nc-raleigh-city-mayor-of-raleigh",
      "title": "Mayor of Raleigh",
      "jurisdictionKey": "census:171305",
      "districtKey": "tiger:place:3755000",
      "officeTypeId": "mayor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-raleigh-city-council-at-large",
      "title": "Raleigh City Council, At Large",
      "jurisdictionKey": "census:171305",
      "districtKey": "tiger:place:3755000",
      "officeTypeId": "city-council",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "nc-raleigh-city-council-district-a",
      "title": "Raleigh City Council, District A",
      "jurisdictionKey": "census:171305",
      "districtKey": "parent_fallback:census:171305:district-a",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-raleigh-city-council-district-e",
      "title": "Raleigh City Council, District E",
      "jurisdictionKey": "census:171305",
      "districtKey": "parent_fallback:census:171305:district-e",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nc-dobson-town",
      "title": "Dobson town",
      "jurisdictionKey": "census:191055",
      "districtKey": "tiger:place:3717340",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "nc-brown-creek-soil-and-water-conservation-district-board-of-supervisors",
      "title": "Brown Creek Soil and Water Conservation District Board of Supervisors",
      "jurisdictionKey": "census:131787",
      "districtKey": "county_approx:census:131787",
      "officeTypeId": "soil-water-conservation-board",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "nc-camden-soil-and-water-conservation-district-board-of-supervisors",
      "title": "Camden Soil and Water Conservation District Board of Supervisors",
      "jurisdictionKey": "census:153429",
      "districtKey": "county_approx:census:153429",
      "officeTypeId": "soil-water-conservation-board",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "nc-junaluska-sanitary-district",
      "title": "Junaluska Sanitary District",
      "jurisdictionKey": "census:110154",
      "districtKey": "county_approx:census:110154",
      "officeTypeId": "special-district-other",
      "seats": 1,
      "placeholder": true
    }
  ],
  "elections": [
    {
      "key": "nc-brown-creek-soil-and-water-conservation-district-board-of-supervisors|2026-11-03|general|",
      "officeSlug": "nc-brown-creek-soil-and-water-conservation-district-board-of-supervisors",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-brown-creek-soil-and-water-conservation-district-board-of-supervisors|2028-11-07|general|",
      "officeSlug": "nc-brown-creek-soil-and-water-conservation-district-board-of-supervisors",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-camden-soil-and-water-conservation-district-board-of-supervisors|2026-11-03|general|",
      "officeSlug": "nc-camden-soil-and-water-conservation-district-board-of-supervisors",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-camden-soil-and-water-conservation-district-board-of-supervisors|2028-11-07|general|",
      "officeSlug": "nc-camden-soil-and-water-conservation-district-board-of-supervisors",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-durham-county-board-of-commissioners|2028-03-07|primary|democratic",
      "officeSlug": "nc-durham-county-board-of-commissioners",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-durham-county-board-of-commissioners|2028-03-07|primary|green",
      "officeSlug": "nc-durham-county-board-of-commissioners",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-durham-county-board-of-commissioners|2028-03-07|primary|libertarian",
      "officeSlug": "nc-durham-county-board-of-commissioners",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-durham-county-board-of-commissioners|2028-03-07|primary|republican",
      "officeSlug": "nc-durham-county-board-of-commissioners",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-durham-county-board-of-commissioners|2028-11-07|general|",
      "officeSlug": "nc-durham-county-board-of-commissioners",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-durham-county-sheriff|2026-03-03|primary|democratic",
      "officeSlug": "nc-durham-county-sheriff",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-durham-county-sheriff|2026-03-03|primary|green",
      "officeSlug": "nc-durham-county-sheriff",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-durham-county-sheriff|2026-03-03|primary|libertarian",
      "officeSlug": "nc-durham-county-sheriff",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-durham-county-sheriff|2026-03-03|primary|republican",
      "officeSlug": "nc-durham-county-sheriff",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-durham-county-sheriff|2026-05-12|primary_runoff|democratic",
      "officeSlug": "nc-durham-county-sheriff",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "nc-durham-county-sheriff|2026-05-12|primary_runoff|green",
      "officeSlug": "nc-durham-county-sheriff",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "green"
    },
    {
      "key": "nc-durham-county-sheriff|2026-05-12|primary_runoff|libertarian",
      "officeSlug": "nc-durham-county-sheriff",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "nc-durham-county-sheriff|2026-05-12|primary_runoff|republican",
      "officeSlug": "nc-durham-county-sheriff",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "nc-durham-county-sheriff|2026-11-03|general|",
      "officeSlug": "nc-durham-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-granville-county-sheriff|2026-03-03|primary|democratic",
      "officeSlug": "nc-granville-county-sheriff",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-granville-county-sheriff|2026-03-03|primary|green",
      "officeSlug": "nc-granville-county-sheriff",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-granville-county-sheriff|2026-03-03|primary|libertarian",
      "officeSlug": "nc-granville-county-sheriff",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-granville-county-sheriff|2026-03-03|primary|republican",
      "officeSlug": "nc-granville-county-sheriff",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-granville-county-sheriff|2026-05-12|primary_runoff|democratic",
      "officeSlug": "nc-granville-county-sheriff",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "nc-granville-county-sheriff|2026-05-12|primary_runoff|green",
      "officeSlug": "nc-granville-county-sheriff",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "green"
    },
    {
      "key": "nc-granville-county-sheriff|2026-05-12|primary_runoff|libertarian",
      "officeSlug": "nc-granville-county-sheriff",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "nc-granville-county-sheriff|2026-05-12|primary_runoff|republican",
      "officeSlug": "nc-granville-county-sheriff",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "nc-granville-county-sheriff|2026-11-03|general|",
      "officeSlug": "nc-granville-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2026-03-03|primary|democratic",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2026-03-03|primary|green",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2026-03-03|primary|libertarian",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2026-03-03|primary|republican",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2026-05-12|primary_runoff|democratic",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2026-05-12|primary_runoff|green",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2026-05-12|primary_runoff|libertarian",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2026-05-12|primary_runoff|republican",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2026-11-03|general|",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2028-03-07|primary|democratic",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2028-03-07|primary|green",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2028-03-07|primary|libertarian",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2028-03-07|primary|republican",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-state-house-district-30|2028-11-07|general|",
      "officeSlug": "nc-north-carolina-state-house-district-30",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2026-03-03|primary|democratic",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2026-03-03|primary|green",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2026-03-03|primary|libertarian",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2026-03-03|primary|republican",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2026-05-12|primary_runoff|democratic",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2026-05-12|primary_runoff|green",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2026-05-12|primary_runoff|libertarian",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2026-05-12|primary_runoff|republican",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2026-11-03|general|",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2028-03-07|primary|democratic",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2028-03-07|primary|green",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2028-03-07|primary|libertarian",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2028-03-07|primary|republican",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-state-senate-district-23|2028-11-07|general|",
      "officeSlug": "nc-north-carolina-state-senate-district-23",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2026-03-03|primary|democratic",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2026-03-03|primary|green",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2026-03-03|primary|libertarian",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2026-03-03|primary|republican",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2026-05-12|primary_runoff|democratic",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2026-05-12|primary_runoff|green",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2026-05-12|primary_runoff|libertarian",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2026-05-12|primary_runoff|republican",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2026-11-03|general|",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2028-03-07|primary|democratic",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2028-03-07|primary|green",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2028-03-07|primary|libertarian",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2028-03-07|primary|republican",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-u-s-representative-congressional-district-4|2028-11-07|general|",
      "officeSlug": "nc-north-carolina-u-s-representative-congressional-district-4",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-2|2026-03-03|primary|democratic",
      "officeSlug": "nc-north-carolina-u-s-senator-class-2",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-2|2026-03-03|primary|green",
      "officeSlug": "nc-north-carolina-u-s-senator-class-2",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-2|2026-03-03|primary|libertarian",
      "officeSlug": "nc-north-carolina-u-s-senator-class-2",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-2|2026-03-03|primary|republican",
      "officeSlug": "nc-north-carolina-u-s-senator-class-2",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-2|2026-05-12|primary_runoff|democratic",
      "officeSlug": "nc-north-carolina-u-s-senator-class-2",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-2|2026-05-12|primary_runoff|green",
      "officeSlug": "nc-north-carolina-u-s-senator-class-2",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-2|2026-05-12|primary_runoff|libertarian",
      "officeSlug": "nc-north-carolina-u-s-senator-class-2",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-2|2026-05-12|primary_runoff|republican",
      "officeSlug": "nc-north-carolina-u-s-senator-class-2",
      "date": "2026-05-12",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-2|2026-11-03|general|",
      "officeSlug": "nc-north-carolina-u-s-senator-class-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-3|2028-03-07|primary|democratic",
      "officeSlug": "nc-north-carolina-u-s-senator-class-3",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-3|2028-03-07|primary|green",
      "officeSlug": "nc-north-carolina-u-s-senator-class-3",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-3|2028-03-07|primary|libertarian",
      "officeSlug": "nc-north-carolina-u-s-senator-class-3",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-3|2028-03-07|primary|republican",
      "officeSlug": "nc-north-carolina-u-s-senator-class-3",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nc-north-carolina-u-s-senator-class-3|2028-11-07|general|",
      "officeSlug": "nc-north-carolina-u-s-senator-class-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-raleigh-city-council-at-large|2026-10-06|primary|",
      "officeSlug": "nc-raleigh-city-council-at-large",
      "date": "2026-10-06",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nc-raleigh-city-council-at-large|2026-11-03|general|",
      "officeSlug": "nc-raleigh-city-council-at-large",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-raleigh-city-council-at-large|2028-11-07|general|",
      "officeSlug": "nc-raleigh-city-council-at-large",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-raleigh-city-council-district-a|2026-10-06|primary|",
      "officeSlug": "nc-raleigh-city-council-district-a",
      "date": "2026-10-06",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nc-raleigh-city-council-district-a|2026-11-03|general|",
      "officeSlug": "nc-raleigh-city-council-district-a",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-raleigh-city-council-district-e|2026-10-06|primary|",
      "officeSlug": "nc-raleigh-city-council-district-e",
      "date": "2026-10-06",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nc-raleigh-city-council-district-e|2026-11-03|general|",
      "officeSlug": "nc-raleigh-city-council-district-e",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-raleigh-city-council-district-e|2028-11-07|general|",
      "officeSlug": "nc-raleigh-city-council-district-e",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nc-raleigh-city-mayor-of-raleigh|2026-10-06|primary|",
      "officeSlug": "nc-raleigh-city-mayor-of-raleigh",
      "date": "2026-10-06",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nc-raleigh-city-mayor-of-raleigh|2026-11-03|general|",
      "officeSlug": "nc-raleigh-city-mayor-of-raleigh",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
