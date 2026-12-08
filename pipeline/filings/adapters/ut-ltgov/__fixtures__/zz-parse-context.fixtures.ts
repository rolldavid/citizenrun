// Utah's parse context for the ut-ltgov adapter and contest-map tests: rows copied unchanged from the
// UT stage outputs read on 2026-12-06 (the state unit and districts from s01-base; offices from
// s04-expand and, for the congressional and legislative seats, s02-known; elections from s04-expand).
// Only the rows the cases need are kept, with one school district board's 2026 elections as the
// state's other contests; tracks and officeholders are not read by the adapter and are left empty.
// Today is the day the rows were read.
import type { ParseContext } from '../../../types.ts';

export const utParseContext: ParseContext = {
  "state": "UT",
  "today": "2026-12-06",
  "checkedAt": "2026-12-06T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "state:UT",
      "kind": "state",
      "name": "Utah",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "county_union:UT:court-judicial-district-3",
      "jurisdictionKey": "state:UT",
      "name": "Third Judicial District"
    },
    {
      "key": "county_union:UT:court-judicial-district-4",
      "jurisdictionKey": "state:UT",
      "name": "Fourth Judicial District"
    },
    {
      "key": "county_union:UT:court-judicial-district-5",
      "jurisdictionKey": "state:UT",
      "name": "Fifth Judicial District"
    },
    {
      "key": "parent_fallback:state:UT:district-1",
      "jurisdictionKey": "state:UT",
      "name": "Utah District 1"
    },
    {
      "key": "parent_fallback:state:UT:district-10",
      "jurisdictionKey": "state:UT",
      "name": "Utah District 10"
    },
    {
      "key": "tiger:cd:4901",
      "jurisdictionKey": "state:UT",
      "name": "Congressional District 1"
    },
    {
      "key": "tiger:cd:4902",
      "jurisdictionKey": "state:UT",
      "name": "Congressional District 2"
    },
    {
      "key": "tiger:cd:4903",
      "jurisdictionKey": "state:UT",
      "name": "Congressional District 3"
    },
    {
      "key": "tiger:sldl:49012",
      "jurisdictionKey": "state:UT",
      "name": "State House District 12"
    },
    {
      "key": "tiger:sldl:49036",
      "jurisdictionKey": "state:UT",
      "name": "State House District 36"
    },
    {
      "key": "tiger:sldl:49040",
      "jurisdictionKey": "state:UT",
      "name": "State House District 40"
    },
    {
      "key": "tiger:sldu:49001",
      "jurisdictionKey": "state:UT",
      "name": "State Senate District 1"
    },
    {
      "key": "tiger:state:49",
      "jurisdictionKey": "state:UT",
      "name": "Utah"
    }
  ],
  "offices": [
    {
      "slug": "ut-governor-of-utah",
      "title": "Governor of Utah",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:state:49",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-judge-of-the-utah-court-of-appeals",
      "title": "Judge of the Utah Court of Appeals",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:state:49",
      "officeTypeId": "state-appellate-judge",
      "seats": 9,
      "placeholder": false
    },
    {
      "slug": "ut-justice-of-the-utah-supreme-court",
      "title": "Justice of the Utah Supreme Court",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:state:49",
      "officeTypeId": "state-appellate-judge",
      "seats": 7,
      "placeholder": false
    },
    {
      "slug": "ut-lieutenant-governor-of-utah",
      "title": "Lieutenant Governor of Utah",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:state:49",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-attorney-general",
      "title": "Utah Attorney General",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:state:49",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-judge-of-the-district-court-fifth-judicial-district",
      "title": "Judge of the District Court, Fifth Judicial District",
      "jurisdictionKey": "state:UT",
      "districtKey": "county_union:UT:court-judicial-district-5",
      "officeTypeId": "trial-judge",
      "seats": 8,
      "placeholder": false
    },
    {
      "slug": "ut-utah-judge-of-the-district-court-fourth-judicial-district",
      "title": "Judge of the District Court, Fourth Judicial District",
      "jurisdictionKey": "state:UT",
      "districtKey": "county_union:UT:court-judicial-district-4",
      "officeTypeId": "trial-judge",
      "seats": 14,
      "placeholder": false
    },
    {
      "slug": "ut-utah-judge-of-the-juvenile-court-third-judicial-district",
      "title": "Judge of the Juvenile Court, Third Judicial District",
      "jurisdictionKey": "state:UT",
      "districtKey": "county_union:UT:court-judicial-district-3",
      "officeTypeId": "trial-judge",
      "seats": 9,
      "placeholder": false
    },
    {
      "slug": "ut-utah-state-auditor",
      "title": "Utah State Auditor",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:state:49",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-state-board-of-education-district-1",
      "title": "State Board of Education, District 1",
      "jurisdictionKey": "state:UT",
      "districtKey": "parent_fallback:state:UT:district-1",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-state-board-of-education-district-10",
      "title": "State Board of Education, District 10",
      "jurisdictionKey": "state:UT",
      "districtKey": "parent_fallback:state:UT:district-10",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-state-house-district-12",
      "title": "Utah State Representative, District 12",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:sldl:49012",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-state-house-district-36",
      "title": "Utah State Representative, District 36",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:sldl:49036",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-state-house-district-40",
      "title": "Utah State Representative, District 40",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:sldl:49040",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-state-senate-district-1",
      "title": "Utah State Senator, District 1",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:sldu:49001",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-state-treasurer",
      "title": "Utah State Treasurer",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:state:49",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-u-s-representative-congressional-district-1",
      "title": "U.S. Representative, Congressional District 1",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:cd:4901",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-u-s-representative-congressional-district-2",
      "title": "U.S. Representative, Congressional District 2",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:cd:4902",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-u-s-representative-congressional-district-3",
      "title": "U.S. Representative, Congressional District 3",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:cd:4903",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-u-s-senator-class-1",
      "title": "U.S. Senator, Class 1",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:state:49",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ut-utah-u-s-senator-class-3",
      "title": "U.S. Senator, Class 3",
      "jurisdictionKey": "state:UT",
      "districtKey": "tiger:state:49",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "ut-alpine-school-district-board-of-education|2026-06-23|primary|",
      "officeSlug": "ut-alpine-school-district-board-of-education",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ut-alpine-school-district-board-of-education|2026-11-03|general|",
      "officeSlug": "ut-alpine-school-district-board-of-education",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ut-utah-state-board-of-education-district-1|2026-06-23|primary|democratic",
      "officeSlug": "ut-utah-state-board-of-education-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ut-utah-state-board-of-education-district-1|2026-06-23|primary|republican",
      "officeSlug": "ut-utah-state-board-of-education-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ut-utah-state-board-of-education-district-1|2026-11-03|general|",
      "officeSlug": "ut-utah-state-board-of-education-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ut-utah-state-house-district-12|2026-06-23|primary|constitution",
      "officeSlug": "ut-utah-state-house-district-12",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "constitution"
    },
    {
      "key": "ut-utah-state-house-district-12|2026-06-23|primary|democratic",
      "officeSlug": "ut-utah-state-house-district-12",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ut-utah-state-house-district-12|2026-06-23|primary|forward",
      "officeSlug": "ut-utah-state-house-district-12",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "forward"
    },
    {
      "key": "ut-utah-state-house-district-12|2026-06-23|primary|green",
      "officeSlug": "ut-utah-state-house-district-12",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "ut-utah-state-house-district-12|2026-06-23|primary|independent_american",
      "officeSlug": "ut-utah-state-house-district-12",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "independent_american"
    },
    {
      "key": "ut-utah-state-house-district-12|2026-06-23|primary|libertarian",
      "officeSlug": "ut-utah-state-house-district-12",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ut-utah-state-house-district-12|2026-06-23|primary|peoples_freedom",
      "officeSlug": "ut-utah-state-house-district-12",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "peoples_freedom"
    },
    {
      "key": "ut-utah-state-house-district-12|2026-06-23|primary|republican",
      "officeSlug": "ut-utah-state-house-district-12",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ut-utah-state-house-district-12|2026-11-03|general|",
      "officeSlug": "ut-utah-state-house-district-12",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ut-utah-state-house-district-36|2026-06-23|primary|constitution",
      "officeSlug": "ut-utah-state-house-district-36",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "constitution"
    },
    {
      "key": "ut-utah-state-house-district-36|2026-06-23|primary|democratic",
      "officeSlug": "ut-utah-state-house-district-36",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ut-utah-state-house-district-36|2026-06-23|primary|forward",
      "officeSlug": "ut-utah-state-house-district-36",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "forward"
    },
    {
      "key": "ut-utah-state-house-district-36|2026-06-23|primary|green",
      "officeSlug": "ut-utah-state-house-district-36",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "ut-utah-state-house-district-36|2026-06-23|primary|independent_american",
      "officeSlug": "ut-utah-state-house-district-36",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "independent_american"
    },
    {
      "key": "ut-utah-state-house-district-36|2026-06-23|primary|libertarian",
      "officeSlug": "ut-utah-state-house-district-36",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ut-utah-state-house-district-36|2026-06-23|primary|peoples_freedom",
      "officeSlug": "ut-utah-state-house-district-36",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "peoples_freedom"
    },
    {
      "key": "ut-utah-state-house-district-36|2026-06-23|primary|republican",
      "officeSlug": "ut-utah-state-house-district-36",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ut-utah-state-house-district-36|2026-11-03|general|",
      "officeSlug": "ut-utah-state-house-district-36",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ut-utah-state-house-district-40|2026-06-23|primary|constitution",
      "officeSlug": "ut-utah-state-house-district-40",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "constitution"
    },
    {
      "key": "ut-utah-state-house-district-40|2026-06-23|primary|democratic",
      "officeSlug": "ut-utah-state-house-district-40",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ut-utah-state-house-district-40|2026-06-23|primary|forward",
      "officeSlug": "ut-utah-state-house-district-40",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "forward"
    },
    {
      "key": "ut-utah-state-house-district-40|2026-06-23|primary|green",
      "officeSlug": "ut-utah-state-house-district-40",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "ut-utah-state-house-district-40|2026-06-23|primary|independent_american",
      "officeSlug": "ut-utah-state-house-district-40",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "independent_american"
    },
    {
      "key": "ut-utah-state-house-district-40|2026-06-23|primary|libertarian",
      "officeSlug": "ut-utah-state-house-district-40",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ut-utah-state-house-district-40|2026-06-23|primary|peoples_freedom",
      "officeSlug": "ut-utah-state-house-district-40",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "peoples_freedom"
    },
    {
      "key": "ut-utah-state-house-district-40|2026-06-23|primary|republican",
      "officeSlug": "ut-utah-state-house-district-40",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ut-utah-state-house-district-40|2026-11-03|general|",
      "officeSlug": "ut-utah-state-house-district-40",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ut-utah-state-senate-district-1|2026-06-23|primary|constitution",
      "officeSlug": "ut-utah-state-senate-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "constitution"
    },
    {
      "key": "ut-utah-state-senate-district-1|2026-06-23|primary|democratic",
      "officeSlug": "ut-utah-state-senate-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ut-utah-state-senate-district-1|2026-06-23|primary|forward",
      "officeSlug": "ut-utah-state-senate-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "forward"
    },
    {
      "key": "ut-utah-state-senate-district-1|2026-06-23|primary|green",
      "officeSlug": "ut-utah-state-senate-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "ut-utah-state-senate-district-1|2026-06-23|primary|independent_american",
      "officeSlug": "ut-utah-state-senate-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "independent_american"
    },
    {
      "key": "ut-utah-state-senate-district-1|2026-06-23|primary|libertarian",
      "officeSlug": "ut-utah-state-senate-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ut-utah-state-senate-district-1|2026-06-23|primary|peoples_freedom",
      "officeSlug": "ut-utah-state-senate-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "peoples_freedom"
    },
    {
      "key": "ut-utah-state-senate-district-1|2026-06-23|primary|republican",
      "officeSlug": "ut-utah-state-senate-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ut-utah-state-senate-district-1|2026-11-03|general|",
      "officeSlug": "ut-utah-state-senate-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-1|2026-06-23|primary|constitution",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "constitution"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-1|2026-06-23|primary|democratic",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-1|2026-06-23|primary|forward",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "forward"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-1|2026-06-23|primary|green",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-1|2026-06-23|primary|independent_american",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "independent_american"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-1|2026-06-23|primary|libertarian",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-1|2026-06-23|primary|peoples_freedom",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "peoples_freedom"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-1|2026-06-23|primary|republican",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-1|2026-11-03|general|",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-2|2026-06-23|primary|constitution",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "constitution"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-2|2026-06-23|primary|democratic",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-2|2026-06-23|primary|forward",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "forward"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-2|2026-06-23|primary|green",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-2|2026-06-23|primary|independent_american",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "independent_american"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-2|2026-06-23|primary|libertarian",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-2|2026-06-23|primary|peoples_freedom",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "peoples_freedom"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-2|2026-06-23|primary|republican",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-2|2026-11-03|general|",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-3|2026-06-23|primary|constitution",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "constitution"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-3|2026-06-23|primary|democratic",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-3|2026-06-23|primary|forward",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "forward"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-3|2026-06-23|primary|green",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-3|2026-06-23|primary|independent_american",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "independent_american"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-3|2026-06-23|primary|libertarian",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-3|2026-06-23|primary|peoples_freedom",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "peoples_freedom"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-3|2026-06-23|primary|republican",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ut-utah-u-s-representative-congressional-district-3|2026-11-03|general|",
      "officeSlug": "ut-utah-u-s-representative-congressional-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ut-utah-u-s-senator-class-1|2030-11-05|general|",
      "officeSlug": "ut-utah-u-s-senator-class-1",
      "date": "2030-11-05",
      "kind": "general",
      "party": null
    },
    {
      "key": "ut-utah-u-s-senator-class-3|2028-06-27|primary|constitution",
      "officeSlug": "ut-utah-u-s-senator-class-3",
      "date": "2028-06-27",
      "kind": "primary",
      "party": "constitution"
    },
    {
      "key": "ut-utah-u-s-senator-class-3|2028-06-27|primary|democratic",
      "officeSlug": "ut-utah-u-s-senator-class-3",
      "date": "2028-06-27",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ut-utah-u-s-senator-class-3|2028-06-27|primary|forward",
      "officeSlug": "ut-utah-u-s-senator-class-3",
      "date": "2028-06-27",
      "kind": "primary",
      "party": "forward"
    },
    {
      "key": "ut-utah-u-s-senator-class-3|2028-06-27|primary|green",
      "officeSlug": "ut-utah-u-s-senator-class-3",
      "date": "2028-06-27",
      "kind": "primary",
      "party": "green"
    },
    {
      "key": "ut-utah-u-s-senator-class-3|2028-06-27|primary|independent_american",
      "officeSlug": "ut-utah-u-s-senator-class-3",
      "date": "2028-06-27",
      "kind": "primary",
      "party": "independent_american"
    },
    {
      "key": "ut-utah-u-s-senator-class-3|2028-06-27|primary|libertarian",
      "officeSlug": "ut-utah-u-s-senator-class-3",
      "date": "2028-06-27",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ut-utah-u-s-senator-class-3|2028-06-27|primary|peoples_freedom",
      "officeSlug": "ut-utah-u-s-senator-class-3",
      "date": "2028-06-27",
      "kind": "primary",
      "party": "peoples_freedom"
    },
    {
      "key": "ut-utah-u-s-senator-class-3|2028-06-27|primary|republican",
      "officeSlug": "ut-utah-u-s-senator-class-3",
      "date": "2028-06-27",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ut-utah-u-s-senator-class-3|2028-11-07|general|",
      "officeSlug": "ut-utah-u-s-senator-class-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
