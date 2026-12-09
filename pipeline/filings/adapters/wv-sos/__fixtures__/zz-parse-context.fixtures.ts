// The West Virginia rows the adapter and contest-map tests place filings against: jurisdictions,
// districts, offices and elections copied unchanged from the newest complete WV stage outputs
// (s01-base, s02-known, s04-expand), with today the run date of the adapter's first copy.
import type { ParseContext } from '../../../types.ts';

export const wvParseContext: ParseContext = {
  "state": "WV",
  "today": "2026-12-08",
  "checkedAt": "2026-12-08T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:176927",
      "kind": "county",
      "name": "Barbour County",
      "parentKey": null
    },
    {
      "key": "census:183451",
      "kind": "school_district",
      "name": "Barbour County School District",
      "parentKey": null
    },
    {
      "key": "state:WV",
      "kind": "state",
      "name": "West Virginia",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "county_union:WV:court-circuit-7",
      "jurisdictionKey": "state:WV",
      "name": "Seventh Judicial Circuit"
    },
    {
      "key": "county_union:WV:court-family-6",
      "jurisdictionKey": "state:WV",
      "name": "Sixth Family Court Circuit"
    },
    {
      "key": "tiger:cd:5401",
      "jurisdictionKey": "state:WV",
      "name": "Congressional District 1"
    },
    {
      "key": "tiger:county:54001",
      "jurisdictionKey": "census:176927",
      "name": "Barbour County"
    },
    {
      "key": "tiger:sldl:54001",
      "jurisdictionKey": "state:WV",
      "name": "Delegate District 1"
    },
    {
      "key": "tiger:sldl:54007",
      "jurisdictionKey": "state:WV",
      "name": "Delegate District 7"
    },
    {
      "key": "tiger:sldl:54017",
      "jurisdictionKey": "state:WV",
      "name": "Delegate District 17"
    },
    {
      "key": "tiger:sldl:54039",
      "jurisdictionKey": "state:WV",
      "name": "Delegate District 39"
    },
    {
      "key": "tiger:sldl:54079",
      "jurisdictionKey": "state:WV",
      "name": "Delegate District 79"
    },
    {
      "key": "tiger:sldu:54001",
      "jurisdictionKey": "state:WV",
      "name": "State Senate District 1"
    },
    {
      "key": "tiger:sldu:54003",
      "jurisdictionKey": "state:WV",
      "name": "State Senate District 3"
    },
    {
      "key": "tiger:sldu:54004",
      "jurisdictionKey": "state:WV",
      "name": "State Senate District 4"
    },
    {
      "key": "tiger:sldu:54007",
      "jurisdictionKey": "state:WV",
      "name": "State Senate District 7"
    },
    {
      "key": "tiger:sldu:54013",
      "jurisdictionKey": "state:WV",
      "name": "State Senate District 13"
    },
    {
      "key": "tiger:sldu:54015",
      "jurisdictionKey": "state:WV",
      "name": "State Senate District 15"
    },
    {
      "key": "tiger:state:54",
      "jurisdictionKey": "state:WV",
      "name": "West Virginia"
    },
    {
      "key": "tiger:unsd:5400030",
      "jurisdictionKey": "census:183451",
      "name": "Barbour County School District"
    }
  ],
  "offices": [
    {
      "slug": "wv-barbour-county-commission",
      "title": "Barbour County Commission",
      "jurisdictionKey": "census:176927",
      "districtKey": "tiger:county:54001",
      "officeTypeId": "county-commission",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "wv-barbour-county-school-district-board-of-education",
      "title": "Barbour County School District Board of Education",
      "jurisdictionKey": "census:183451",
      "districtKey": "tiger:unsd:5400030",
      "officeTypeId": "school-board",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-delegate-district-1",
      "title": "Member of the House of Delegates, District 1",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldl:54001",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-delegate-district-17",
      "title": "Member of the House of Delegates, District 17",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldl:54017",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-delegate-district-39",
      "title": "Member of the House of Delegates, District 39",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldl:54039",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-delegate-district-7",
      "title": "Member of the House of Delegates, District 7",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldl:54007",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-delegate-district-79",
      "title": "Member of the House of Delegates, District 79",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldl:54079",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-family-court-judge-sixth-family-court-circuit",
      "title": "Family Court Judge, Sixth Family Court Circuit",
      "jurisdictionKey": "state:WV",
      "districtKey": "county_union:WV:court-family-6",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-judge-of-the-circuit-court-seventh-judicial-circuit",
      "title": "Judge of the Circuit Court, Seventh Judicial Circuit",
      "jurisdictionKey": "state:WV",
      "districtKey": "county_union:WV:court-circuit-7",
      "officeTypeId": "trial-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-state-senate-district-1",
      "title": "State Senator, District 1",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldu:54001",
      "officeTypeId": "state-senate",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-state-senate-district-13",
      "title": "State Senator, District 13",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldu:54013",
      "officeTypeId": "state-senate",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-state-senate-district-15",
      "title": "State Senator, District 15",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldu:54015",
      "officeTypeId": "state-senate",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-state-senate-district-3",
      "title": "State Senator, District 3",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldu:54003",
      "officeTypeId": "state-senate",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-state-senate-district-4",
      "title": "State Senator, District 4",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldu:54004",
      "officeTypeId": "state-senate",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-state-senate-district-7",
      "title": "State Senator, District 7",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:sldu:54007",
      "officeTypeId": "state-senate",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-u-s-representative-congressional-district-1",
      "title": "U.S. Representative, Congressional District 1",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:cd:5401",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-u-s-senator-class-1",
      "title": "U.S. Senator, Class 1",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:state:54",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "wv-west-virginia-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:WV",
      "districtKey": "tiger:state:54",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "wv-barbour-county-commission|2026-05-12|primary|democratic",
      "officeSlug": "wv-barbour-county-commission",
      "date": "2026-05-12",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "wv-barbour-county-school-district-board-of-education|2026-05-12|general|",
      "officeSlug": "wv-barbour-county-school-district-board-of-education",
      "date": "2026-05-12",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-barbour-county-school-district-board-of-education|2028-05-09|general|",
      "officeSlug": "wv-barbour-county-school-district-board-of-education",
      "date": "2028-05-09",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-13|2026-11-03|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-13",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-13|2028-11-07|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-13",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-15|2026-11-03|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-15",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-15|2028-11-07|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-15",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-1|2026-11-03|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-1|2028-11-07|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-1",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-3|2026-11-03|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-3|2028-11-07|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-4|2026-11-03|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-4",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-4|2028-11-07|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-4",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-7|2026-11-03|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-state-senate-district-7|2028-11-07|general|",
      "officeSlug": "wv-west-virginia-state-senate-district-7",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-u-s-representative-congressional-district-1|2026-11-03|general|",
      "officeSlug": "wv-west-virginia-u-s-representative-congressional-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-u-s-representative-congressional-district-1|2028-11-07|general|",
      "officeSlug": "wv-west-virginia-u-s-representative-congressional-district-1",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-u-s-senator-class-1|2030-11-05|general|",
      "officeSlug": "wv-west-virginia-u-s-senator-class-1",
      "date": "2030-11-05",
      "kind": "general",
      "party": null
    },
    {
      "key": "wv-west-virginia-u-s-senator-class-2|2032-11-02|general|",
      "officeSlug": "wv-west-virginia-u-s-senator-class-2",
      "date": "2032-11-02",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
