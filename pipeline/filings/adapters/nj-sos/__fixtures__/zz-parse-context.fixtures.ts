// New Jersey's parse context for the nj-sos tests. The congressional, legislative and U.S. Senate
// offices are rows copied unchanged from the NJ stage output s02-known (read on 2026-12-13). The
// pipeline's home held no s04-expand or s05-deadlines output for New Jersey yet, so the governor and
// lieutenant governor offices, every election and every track are the rows the expand and deadlines
// stages give when run in memory (the pilot harness) over the statewide family's saved units with
// the merged template and the registered rules module, stage 2's refs given the template's
// legislature and federal values. Only the rows the cases need are kept; today is fixed.
import type { ParseContext } from '../../../types.ts';

export const njParseContext: ParseContext = {
  "state": "NJ",
  "today": "2026-12-13",
  "checkedAt": "2026-12-13T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "state:NJ",
      "kind": "state",
      "name": "New Jersey",
      "parentKey": null
    }
  ],
  "districts": [],
  "offices": [
    {
      "slug": "nj-governor-of-new-jersey",
      "title": "Governor of New Jersey",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:state:34",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-lieutenant-governor-of-new-jersey",
      "title": "Lieutenant Governor of New Jersey",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:state:34",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-assembly-district-01",
      "title": "Assembly District 01",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:sldl:34001",
      "officeTypeId": "state-house",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-assembly-district-02",
      "title": "Assembly District 02",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:sldl:34002",
      "officeTypeId": "state-house",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-state-senate-district-1",
      "title": "State Senate District 1",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:sldu:34001",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-state-senate-district-2",
      "title": "State Senate District 2",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:sldu:34002",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-u-s-representative-congressional-district-1",
      "title": "U.S. Representative, Congressional District 1",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:cd:3401",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-u-s-representative-congressional-district-2",
      "title": "U.S. Representative, Congressional District 2",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:cd:3402",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-u-s-representative-congressional-district-3",
      "title": "U.S. Representative, Congressional District 3",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:cd:3403",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-u-s-representative-congressional-district-6",
      "title": "U.S. Representative, Congressional District 6",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:cd:3406",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-u-s-representative-congressional-district-7",
      "title": "U.S. Representative, Congressional District 7",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:cd:3407",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-u-s-representative-congressional-district-8",
      "title": "U.S. Representative, Congressional District 8",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:cd:3408",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-u-s-senator-class-1",
      "title": "U.S. Senator, Class 1",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:state:34",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nj-new-jersey-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:NJ",
      "districtKey": "tiger:state:34",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "nj-governor-of-new-jersey|2029-06-05|primary|democratic",
      "officeSlug": "nj-governor-of-new-jersey",
      "date": "2029-06-05",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-governor-of-new-jersey|2029-06-05|primary|republican",
      "officeSlug": "nj-governor-of-new-jersey",
      "date": "2029-06-05",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-governor-of-new-jersey|2029-11-06|general|",
      "officeSlug": "nj-governor-of-new-jersey",
      "date": "2029-11-06",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-lieutenant-governor-of-new-jersey|2029-11-06|general|",
      "officeSlug": "nj-lieutenant-governor-of-new-jersey",
      "date": "2029-11-06",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-assembly-district-01|2027-06-08|primary|democratic",
      "officeSlug": "nj-new-jersey-assembly-district-01",
      "date": "2027-06-08",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-assembly-district-01|2027-06-08|primary|republican",
      "officeSlug": "nj-new-jersey-assembly-district-01",
      "date": "2027-06-08",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-assembly-district-01|2027-11-02|general|",
      "officeSlug": "nj-new-jersey-assembly-district-01",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-assembly-district-01|2029-06-05|primary|democratic",
      "officeSlug": "nj-new-jersey-assembly-district-01",
      "date": "2029-06-05",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-assembly-district-01|2029-06-05|primary|republican",
      "officeSlug": "nj-new-jersey-assembly-district-01",
      "date": "2029-06-05",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-assembly-district-01|2029-11-06|general|",
      "officeSlug": "nj-new-jersey-assembly-district-01",
      "date": "2029-11-06",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-assembly-district-02|2027-06-08|primary|democratic",
      "officeSlug": "nj-new-jersey-assembly-district-02",
      "date": "2027-06-08",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-assembly-district-02|2027-06-08|primary|republican",
      "officeSlug": "nj-new-jersey-assembly-district-02",
      "date": "2027-06-08",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-assembly-district-02|2027-11-02|general|",
      "officeSlug": "nj-new-jersey-assembly-district-02",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-assembly-district-02|2029-06-05|primary|democratic",
      "officeSlug": "nj-new-jersey-assembly-district-02",
      "date": "2029-06-05",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-assembly-district-02|2029-06-05|primary|republican",
      "officeSlug": "nj-new-jersey-assembly-district-02",
      "date": "2029-06-05",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-assembly-district-02|2029-11-06|general|",
      "officeSlug": "nj-new-jersey-assembly-district-02",
      "date": "2029-11-06",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-state-senate-district-1|2027-06-08|primary|democratic",
      "officeSlug": "nj-new-jersey-state-senate-district-1",
      "date": "2027-06-08",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-state-senate-district-1|2027-06-08|primary|republican",
      "officeSlug": "nj-new-jersey-state-senate-district-1",
      "date": "2027-06-08",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-state-senate-district-1|2027-11-02|general|",
      "officeSlug": "nj-new-jersey-state-senate-district-1",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-state-senate-district-2|2027-06-08|primary|democratic",
      "officeSlug": "nj-new-jersey-state-senate-district-2",
      "date": "2027-06-08",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-state-senate-district-2|2027-06-08|primary|republican",
      "officeSlug": "nj-new-jersey-state-senate-district-2",
      "date": "2027-06-08",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-state-senate-district-2|2027-11-02|general|",
      "officeSlug": "nj-new-jersey-state-senate-district-2",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-1|2026-06-02|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-1",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-1|2026-06-02|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-1",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-1|2026-11-03|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-1|2028-06-06|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-1",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-1|2028-06-06|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-1",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-1|2028-11-07|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-1",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-2|2026-06-02|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-2",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-2|2026-06-02|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-2",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-2|2026-11-03|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-2|2028-06-06|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-2",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-2|2028-06-06|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-2",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-2|2028-11-07|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-2",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-3|2026-06-02|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-3",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-3|2026-06-02|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-3",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-3|2026-11-03|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-3|2028-06-06|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-3",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-3|2028-06-06|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-3",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-3|2028-11-07|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-6|2026-06-02|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-6",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-6|2026-06-02|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-6",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-6|2026-11-03|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-6",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-6|2028-06-06|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-6",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-6|2028-06-06|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-6",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-6|2028-11-07|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-6",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-7|2026-06-02|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-7",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-7|2026-06-02|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-7",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-7|2026-11-03|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-7|2028-06-06|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-7",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-7|2028-06-06|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-7",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-7|2028-11-07|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-7",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-8|2026-06-02|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-8",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-8|2026-06-02|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-8",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-8|2026-11-03|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-8",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-8|2028-06-06|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-8",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-8|2028-06-06|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-8",
      "date": "2028-06-06",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-representative-congressional-district-8|2028-11-07|general|",
      "officeSlug": "nj-new-jersey-u-s-representative-congressional-district-8",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-senator-class-1|2030-11-05|general|",
      "officeSlug": "nj-new-jersey-u-s-senator-class-1",
      "date": "2030-11-05",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-senator-class-2|2026-06-02|primary|democratic",
      "officeSlug": "nj-new-jersey-u-s-senator-class-2",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nj-new-jersey-u-s-senator-class-2|2026-06-02|primary|republican",
      "officeSlug": "nj-new-jersey-u-s-senator-class-2",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nj-new-jersey-u-s-senator-class-2|2026-11-03|general|",
      "officeSlug": "nj-new-jersey-u-s-senator-class-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nj-new-jersey-u-s-senator-class-2|2032-11-02|general|",
      "officeSlug": "nj-new-jersey-u-s-senator-class-2",
      "date": "2032-11-02",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [
    {
      "electionKey": "nj-governor-of-new-jersey|2029-06-05|primary|democratic",
      "opensOn": null,
      "closesOn": "2029-03-26"
    },
    {
      "electionKey": "nj-governor-of-new-jersey|2029-06-05|primary|republican",
      "opensOn": null,
      "closesOn": "2029-03-26"
    },
    {
      "electionKey": "nj-governor-of-new-jersey|2029-11-06|general|",
      "opensOn": null,
      "closesOn": "2029-06-05"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-01|2027-06-08|primary|democratic",
      "opensOn": null,
      "closesOn": "2027-03-29"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-01|2027-06-08|primary|republican",
      "opensOn": null,
      "closesOn": "2027-03-29"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-01|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-08"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-01|2029-06-05|primary|democratic",
      "opensOn": null,
      "closesOn": "2029-03-26"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-01|2029-06-05|primary|republican",
      "opensOn": null,
      "closesOn": "2029-03-26"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-01|2029-11-06|general|",
      "opensOn": null,
      "closesOn": "2029-06-05"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-02|2027-06-08|primary|democratic",
      "opensOn": null,
      "closesOn": "2027-03-29"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-02|2027-06-08|primary|republican",
      "opensOn": null,
      "closesOn": "2027-03-29"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-02|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-08"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-02|2029-06-05|primary|democratic",
      "opensOn": null,
      "closesOn": "2029-03-26"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-02|2029-06-05|primary|republican",
      "opensOn": null,
      "closesOn": "2029-03-26"
    },
    {
      "electionKey": "nj-new-jersey-assembly-district-02|2029-11-06|general|",
      "opensOn": null,
      "closesOn": "2029-06-05"
    },
    {
      "electionKey": "nj-new-jersey-state-senate-district-1|2027-06-08|primary|democratic",
      "opensOn": null,
      "closesOn": "2027-03-29"
    },
    {
      "electionKey": "nj-new-jersey-state-senate-district-1|2027-06-08|primary|republican",
      "opensOn": null,
      "closesOn": "2027-03-29"
    },
    {
      "electionKey": "nj-new-jersey-state-senate-district-1|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-08"
    },
    {
      "electionKey": "nj-new-jersey-state-senate-district-2|2027-06-08|primary|democratic",
      "opensOn": null,
      "closesOn": "2027-03-29"
    },
    {
      "electionKey": "nj-new-jersey-state-senate-district-2|2027-06-08|primary|republican",
      "opensOn": null,
      "closesOn": "2027-03-29"
    },
    {
      "electionKey": "nj-new-jersey-state-senate-district-2|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-08"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-1|2026-06-02|primary|democratic",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-1|2026-06-02|primary|republican",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-1|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-06-02"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-1|2028-06-06|primary|democratic",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-1|2028-06-06|primary|republican",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-1|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-06"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-2|2026-06-02|primary|democratic",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-2|2026-06-02|primary|republican",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-2|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-06-02"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-2|2028-06-06|primary|democratic",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-2|2028-06-06|primary|republican",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-2|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-06"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-3|2026-06-02|primary|democratic",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-3|2026-06-02|primary|republican",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-3|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-06-02"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-3|2028-06-06|primary|democratic",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-3|2028-06-06|primary|republican",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-3|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-06"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-6|2026-06-02|primary|democratic",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-6|2026-06-02|primary|republican",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-6|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-06-02"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-6|2028-06-06|primary|democratic",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-6|2028-06-06|primary|republican",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-6|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-06"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-7|2026-06-02|primary|democratic",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-7|2026-06-02|primary|republican",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-7|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-06-02"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-7|2028-06-06|primary|democratic",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-7|2028-06-06|primary|republican",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-7|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-06"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-8|2026-06-02|primary|democratic",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-8|2026-06-02|primary|republican",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-8|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-06-02"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-8|2028-06-06|primary|democratic",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-8|2028-06-06|primary|republican",
      "opensOn": null,
      "closesOn": "2028-03-27"
    },
    {
      "electionKey": "nj-new-jersey-u-s-representative-congressional-district-8|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-06"
    },
    {
      "electionKey": "nj-new-jersey-u-s-senator-class-1|2030-11-05|general|",
      "opensOn": null,
      "closesOn": "2030-06-04"
    },
    {
      "electionKey": "nj-new-jersey-u-s-senator-class-2|2026-06-02|primary|democratic",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-senator-class-2|2026-06-02|primary|republican",
      "opensOn": null,
      "closesOn": "2026-03-23"
    },
    {
      "electionKey": "nj-new-jersey-u-s-senator-class-2|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-06-02"
    },
    {
      "electionKey": "nj-new-jersey-u-s-senator-class-2|2032-11-02|general|",
      "opensOn": null,
      "closesOn": "2032-06-08"
    }
  ],
  "officeholders": []
};
