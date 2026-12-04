// Louisiana's parse context for the la-sos contest-map and election tests: rows copied unchanged from
// the LA stage outputs read on 2026-12-04 (jurisdictions and districts from s01-base, s02-coops and
// s04-expand; offices from s04-expand and, for the congressional and legislative seats, s02-known;
// elections from s04-expand; tracks from s05-deadlines; officeholders from s09-people). Only the rows
// the cases need are kept; today is the day they were read.
import type { ParseContext } from '../../../types.ts';

export const laParseContext: ParseContext = {
  "state": "LA",
  "today": "2026-12-04",
  "checkedAt": "2026-12-04T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:105811",
      "kind": "school_district",
      "name": "Acadia Parish School District",
      "parentKey": null
    },
    {
      "key": "census:127793",
      "kind": "county",
      "name": "Acadia Parish",
      "parentKey": null
    },
    {
      "key": "census:165993",
      "kind": "county",
      "name": "Allen Parish",
      "parentKey": null
    },
    {
      "key": "census:166054",
      "kind": "city",
      "name": "Baton Rouge city",
      "parentKey": null
    },
    {
      "key": "census:208195",
      "kind": "city",
      "name": "Abbeville city",
      "parentKey": null
    },
    {
      "key": "state:LA",
      "kind": "state",
      "name": "Louisiana",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "tiger:cd:2201",
      "jurisdictionKey": "state:LA",
      "name": "Congressional District 1"
    },
    {
      "key": "tiger:county:22001",
      "jurisdictionKey": "census:127793",
      "name": "Acadia Parish"
    },
    {
      "key": "tiger:county:22003",
      "jurisdictionKey": "census:165993",
      "name": "Allen Parish"
    },
    {
      "key": "tiger:sldl:22001",
      "jurisdictionKey": "state:LA",
      "name": "State House District 1"
    },
    {
      "key": "tiger:sldu:22001",
      "jurisdictionKey": "state:LA",
      "name": "State Senate District 1"
    },
    {
      "key": "tiger:state:22",
      "jurisdictionKey": "state:LA",
      "name": "Louisiana"
    }
  ],
  "offices": [
    {
      "slug": "la-abbeville-city",
      "title": "Abbeville city",
      "jurisdictionKey": "census:208195",
      "districtKey": "tiger:place:2200100",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "la-acadia-parish-assessor",
      "title": "Acadia Parish Assessor",
      "jurisdictionKey": "census:127793",
      "districtKey": "tiger:county:22001",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-acadia-parish-clerk-of-court",
      "title": "Acadia Parish Clerk of Court",
      "jurisdictionKey": "census:127793",
      "districtKey": "tiger:county:22001",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-acadia-parish-coroner",
      "title": "Acadia Parish Coroner",
      "jurisdictionKey": "census:127793",
      "districtKey": "tiger:county:22001",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-acadia-parish-school-district",
      "title": "Acadia Parish School District",
      "jurisdictionKey": "census:105811",
      "districtKey": "tiger:unsd:2200030",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "la-acadia-parish-sheriff",
      "title": "Acadia Parish Sheriff",
      "jurisdictionKey": "census:127793",
      "districtKey": "tiger:county:22001",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-allen-parish-sheriff",
      "title": "Allen Parish Sheriff",
      "jurisdictionKey": "census:165993",
      "districtKey": "tiger:county:22003",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-baton-rouge-city-mayor-president-of-the-city-of-baton-rouge-and-parish-of-east-baton-rouge",
      "title": "Mayor-President of the City of Baton Rouge and Parish of East Baton Rouge",
      "jurisdictionKey": "census:166054",
      "districtKey": "county_union:LA:east-baton-rouge-parish",
      "officeTypeId": "mayor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-attorney-general",
      "title": "Attorney General",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:state:22",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-commissioner-of-insurance",
      "title": "Commissioner of Insurance",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:state:22",
      "officeTypeId": "insurance-commissioner",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-governor",
      "title": "Governor",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:state:22",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-justice-of-the-supreme-court-district-1",
      "title": "Justice of the Supreme Court, District 1",
      "jurisdictionKey": "state:LA",
      "districtKey": "parent_fallback:state:LA:district-1",
      "officeTypeId": "state-appellate-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-lieutenant-governor",
      "title": "Lieutenant Governor",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:state:22",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-public-service-commission-district-1",
      "title": "Public Service Commission, District 1",
      "jurisdictionKey": "state:LA",
      "districtKey": "parent_fallback:state:LA:district-1",
      "officeTypeId": "utility-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-secretary-of-state",
      "title": "Secretary of State",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:state:22",
      "officeTypeId": "secretary-of-state",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1",
      "title": "State Board of Elementary and Secondary Education, District 1",
      "jurisdictionKey": "state:LA",
      "districtKey": "parent_fallback:state:LA:district-1",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-state-house-district-1",
      "title": "State Representative, District 1",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:sldl:22001",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-state-senate-district-1",
      "title": "State Senator, District 1",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:sldu:22001",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-state-treasurer",
      "title": "State Treasurer",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:state:22",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-u-s-representative-congressional-district-1",
      "title": "U.S. Representative, Congressional District 1",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:cd:2201",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:state:22",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "la-louisiana-u-s-senator-class-3",
      "title": "U.S. Senator, Class 3",
      "jurisdictionKey": "state:LA",
      "districtKey": "tiger:state:22",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "la-acadia-parish-assessor|2027-10-09|primary|",
      "officeSlug": "la-acadia-parish-assessor",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-acadia-parish-assessor|2027-11-20|general|",
      "officeSlug": "la-acadia-parish-assessor",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-acadia-parish-clerk-of-court|2027-10-09|primary|",
      "officeSlug": "la-acadia-parish-clerk-of-court",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-acadia-parish-clerk-of-court|2027-11-20|general|",
      "officeSlug": "la-acadia-parish-clerk-of-court",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-acadia-parish-coroner|2027-10-09|primary|",
      "officeSlug": "la-acadia-parish-coroner",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-acadia-parish-coroner|2027-11-20|general|",
      "officeSlug": "la-acadia-parish-coroner",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-acadia-parish-sheriff|2027-10-09|primary|",
      "officeSlug": "la-acadia-parish-sheriff",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-acadia-parish-sheriff|2027-11-20|general|",
      "officeSlug": "la-acadia-parish-sheriff",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-allen-parish-sheriff|2027-10-09|primary|",
      "officeSlug": "la-allen-parish-sheriff",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-allen-parish-sheriff|2027-11-20|general|",
      "officeSlug": "la-allen-parish-sheriff",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-attorney-general|2027-10-09|primary|",
      "officeSlug": "la-louisiana-attorney-general",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-louisiana-attorney-general|2027-11-20|general|",
      "officeSlug": "la-louisiana-attorney-general",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-commissioner-of-insurance|2027-10-09|primary|",
      "officeSlug": "la-louisiana-commissioner-of-insurance",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-louisiana-commissioner-of-insurance|2027-11-20|general|",
      "officeSlug": "la-louisiana-commissioner-of-insurance",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-governor|2027-10-09|primary|",
      "officeSlug": "la-louisiana-governor",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-louisiana-governor|2027-11-20|general|",
      "officeSlug": "la-louisiana-governor",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-lieutenant-governor|2027-10-09|primary|",
      "officeSlug": "la-louisiana-lieutenant-governor",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-louisiana-lieutenant-governor|2027-11-20|general|",
      "officeSlug": "la-louisiana-lieutenant-governor",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-secretary-of-state|2027-10-09|primary|",
      "officeSlug": "la-louisiana-secretary-of-state",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-louisiana-secretary-of-state|2027-11-20|general|",
      "officeSlug": "la-louisiana-secretary-of-state",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1|2027-04-17|primary|democratic",
      "officeSlug": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1",
      "date": "2027-04-17",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1|2027-04-17|primary|republican",
      "officeSlug": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1",
      "date": "2027-04-17",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1|2027-05-29|primary_runoff|democratic",
      "officeSlug": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1",
      "date": "2027-05-29",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1|2027-05-29|primary_runoff|republican",
      "officeSlug": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1",
      "date": "2027-05-29",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1|2027-10-09|general|",
      "officeSlug": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1",
      "date": "2027-10-09",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-state-house-district-1|2027-10-09|primary|",
      "officeSlug": "la-louisiana-state-house-district-1",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-louisiana-state-house-district-1|2027-11-20|general|",
      "officeSlug": "la-louisiana-state-house-district-1",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-state-senate-district-1|2027-10-09|primary|",
      "officeSlug": "la-louisiana-state-senate-district-1",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-louisiana-state-senate-district-1|2027-11-20|general|",
      "officeSlug": "la-louisiana-state-senate-district-1",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-state-treasurer|2027-10-09|primary|",
      "officeSlug": "la-louisiana-state-treasurer",
      "date": "2027-10-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-louisiana-state-treasurer|2027-11-20|general|",
      "officeSlug": "la-louisiana-state-treasurer",
      "date": "2027-11-20",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-u-s-representative-congressional-district-1|2026-11-03|primary|",
      "officeSlug": "la-louisiana-u-s-representative-congressional-district-1",
      "date": "2026-11-03",
      "kind": "primary",
      "party": null
    },
    {
      "key": "la-louisiana-u-s-representative-congressional-district-1|2026-12-12|general|",
      "officeSlug": "la-louisiana-u-s-representative-congressional-district-1",
      "date": "2026-12-12",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-u-s-representative-congressional-district-1|2028-03-25|primary|democratic",
      "officeSlug": "la-louisiana-u-s-representative-congressional-district-1",
      "date": "2028-03-25",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "la-louisiana-u-s-representative-congressional-district-1|2028-03-25|primary|republican",
      "officeSlug": "la-louisiana-u-s-representative-congressional-district-1",
      "date": "2028-03-25",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "la-louisiana-u-s-representative-congressional-district-1|2028-05-06|primary_runoff|democratic",
      "officeSlug": "la-louisiana-u-s-representative-congressional-district-1",
      "date": "2028-05-06",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "la-louisiana-u-s-representative-congressional-district-1|2028-05-06|primary_runoff|republican",
      "officeSlug": "la-louisiana-u-s-representative-congressional-district-1",
      "date": "2028-05-06",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "la-louisiana-u-s-representative-congressional-district-1|2028-11-07|general|",
      "officeSlug": "la-louisiana-u-s-representative-congressional-district-1",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-u-s-senator-class-2|2026-05-16|primary|democratic",
      "officeSlug": "la-louisiana-u-s-senator-class-2",
      "date": "2026-05-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "la-louisiana-u-s-senator-class-2|2026-05-16|primary|republican",
      "officeSlug": "la-louisiana-u-s-senator-class-2",
      "date": "2026-05-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "la-louisiana-u-s-senator-class-2|2026-06-27|primary_runoff|democratic",
      "officeSlug": "la-louisiana-u-s-senator-class-2",
      "date": "2026-06-27",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "la-louisiana-u-s-senator-class-2|2026-06-27|primary_runoff|republican",
      "officeSlug": "la-louisiana-u-s-senator-class-2",
      "date": "2026-06-27",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "la-louisiana-u-s-senator-class-2|2026-11-03|general|",
      "officeSlug": "la-louisiana-u-s-senator-class-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-u-s-senator-class-2|2032-11-02|general|",
      "officeSlug": "la-louisiana-u-s-senator-class-2",
      "date": "2032-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "la-louisiana-u-s-senator-class-3|2028-03-25|primary|democratic",
      "officeSlug": "la-louisiana-u-s-senator-class-3",
      "date": "2028-03-25",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "la-louisiana-u-s-senator-class-3|2028-03-25|primary|republican",
      "officeSlug": "la-louisiana-u-s-senator-class-3",
      "date": "2028-03-25",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "la-louisiana-u-s-senator-class-3|2028-05-06|primary_runoff|democratic",
      "officeSlug": "la-louisiana-u-s-senator-class-3",
      "date": "2028-05-06",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "la-louisiana-u-s-senator-class-3|2028-05-06|primary_runoff|republican",
      "officeSlug": "la-louisiana-u-s-senator-class-3",
      "date": "2028-05-06",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "la-louisiana-u-s-senator-class-3|2028-11-07|general|",
      "officeSlug": "la-louisiana-u-s-senator-class-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [
    {
      "electionKey": "la-acadia-parish-assessor|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-acadia-parish-clerk-of-court|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-acadia-parish-coroner|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-acadia-parish-sheriff|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-allen-parish-sheriff|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-louisiana-attorney-general|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-louisiana-commissioner-of-insurance|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-louisiana-governor|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-louisiana-lieutenant-governor|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-louisiana-secretary-of-state|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1|2027-04-17|primary|democratic",
      "opensOn": "2027-01-13",
      "closesOn": "2027-01-15"
    },
    {
      "electionKey": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1|2027-04-17|primary|republican",
      "opensOn": "2027-01-13",
      "closesOn": "2027-01-15"
    },
    {
      "electionKey": "la-louisiana-state-board-of-elementary-and-secondary-education-district-1|2027-10-09|general|",
      "opensOn": "2027-01-13",
      "closesOn": "2027-01-15"
    },
    {
      "electionKey": "la-louisiana-state-house-district-1|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-louisiana-state-senate-district-1|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-louisiana-state-treasurer|2027-10-09|primary|",
      "opensOn": "2027-08-03",
      "closesOn": "2027-08-05"
    },
    {
      "electionKey": "la-louisiana-u-s-representative-congressional-district-1|2026-11-03|primary|",
      "opensOn": "2026-08-05",
      "closesOn": "2026-08-07"
    },
    {
      "electionKey": "la-louisiana-u-s-representative-congressional-district-1|2028-03-25|primary|democratic",
      "opensOn": "2027-12-15",
      "closesOn": "2027-12-17"
    },
    {
      "electionKey": "la-louisiana-u-s-representative-congressional-district-1|2028-03-25|primary|republican",
      "opensOn": "2027-12-15",
      "closesOn": "2027-12-17"
    },
    {
      "electionKey": "la-louisiana-u-s-representative-congressional-district-1|2028-11-07|general|",
      "opensOn": "2027-12-15",
      "closesOn": "2027-12-17"
    },
    {
      "electionKey": "la-louisiana-u-s-senator-class-2|2026-05-16|primary|democratic",
      "opensOn": "2026-02-11",
      "closesOn": "2026-02-13"
    },
    {
      "electionKey": "la-louisiana-u-s-senator-class-2|2026-05-16|primary|republican",
      "opensOn": "2026-02-11",
      "closesOn": "2026-02-13"
    },
    {
      "electionKey": "la-louisiana-u-s-senator-class-2|2026-11-03|general|",
      "opensOn": "2026-02-11",
      "closesOn": "2026-02-13"
    },
    {
      "electionKey": "la-louisiana-u-s-senator-class-2|2032-11-02|general|",
      "opensOn": "2031-12-17",
      "closesOn": "2031-12-19"
    },
    {
      "electionKey": "la-louisiana-u-s-senator-class-3|2028-03-25|primary|democratic",
      "opensOn": "2027-12-15",
      "closesOn": "2027-12-17"
    },
    {
      "electionKey": "la-louisiana-u-s-senator-class-3|2028-03-25|primary|republican",
      "opensOn": "2027-12-15",
      "closesOn": "2027-12-17"
    },
    {
      "electionKey": "la-louisiana-u-s-senator-class-3|2028-11-07|general|",
      "opensOn": "2027-12-15",
      "closesOn": "2027-12-17"
    }
  ],
  "officeholders": [
    {
      "key": "la-louisiana-attorney-general|openstates:ocd-person/6beaac02-1e0d-4aee-96d3-9033f9f918e8|",
      "officeSlug": "la-louisiana-attorney-general",
      "personKey": "openstates:ocd-person/6beaac02-1e0d-4aee-96d3-9033f9f918e8",
      "seatLabel": null,
      "seatUpNext": null,
      "until": null
    },
    {
      "key": "la-louisiana-governor|openstates:ocd-person/90d9e851-bec3-4bde-b883-bfa43d63194f|",
      "officeSlug": "la-louisiana-governor",
      "personKey": "openstates:ocd-person/90d9e851-bec3-4bde-b883-bfa43d63194f",
      "seatLabel": null,
      "seatUpNext": null,
      "until": null
    },
    {
      "key": "la-louisiana-justice-of-the-supreme-court-district-1|wikidata:Q131702692|",
      "officeSlug": "la-louisiana-justice-of-the-supreme-court-district-1",
      "personKey": "wikidata:Q131702692",
      "seatLabel": null,
      "seatUpNext": null,
      "until": null
    },
    {
      "key": "la-louisiana-lieutenant-governor|openstates:ocd-person/003d1e83-14f4-4bda-8484-c552e036f421|",
      "officeSlug": "la-louisiana-lieutenant-governor",
      "personKey": "openstates:ocd-person/003d1e83-14f4-4bda-8484-c552e036f421",
      "seatLabel": null,
      "seatUpNext": null,
      "until": null
    }
  ]
};
