// The Kansas rows the adapter and contest-map tests place filings against: the state, Greeley County's
// unified government and Wallace County from stage 1's jurisdictions; the U.S. Senate, congressional
// and legislative offices of stage 2 (the Senate's District 25, the House's Districts 43, 62 and 73,
// the 3rd congressional district); and the statewide executive, State Board of Education, appellate,
// district court and district magistrate offices and the elections of the merged template expanded
// in process with the registered rules module over the units the expansion test saves
// (pipeline/stages/pilots/__fixtures__/ks/), as of 2026-12-15. The home held no stage 4 output for
// the state yet. Today is the run date of the adapter's first copy.
import type { ParseContext } from '../../../types.ts';

export const ksParseContext: ParseContext = {
  "state": "KS",
  "today": "2026-12-15",
  "checkedAt": "2026-12-15T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:104660",
      "kind": "county",
      "name": "Wallace County",
      "parentKey": null
    },
    {
      "key": "census:164742",
      "kind": "city",
      "name": "Greeley County unified government",
      "parentKey": null
    },
    {
      "key": "state:KS",
      "kind": "state",
      "name": "Kansas",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "tiger:cd:2003",
      "jurisdictionKey": "state:KS",
      "name": "Congressional District 3"
    },
    {
      "key": "tiger:concity:2028410",
      "jurisdictionKey": "census:164742",
      "name": "Greeley County unified government"
    },
    {
      "key": "tiger:county:20199",
      "jurisdictionKey": "census:104660",
      "name": "Wallace County"
    },
    {
      "key": "tiger:sldl:20043",
      "jurisdictionKey": "state:KS",
      "name": "State House District 43"
    },
    {
      "key": "tiger:sldl:20062",
      "jurisdictionKey": "state:KS",
      "name": "State House District 62"
    },
    {
      "key": "tiger:sldl:20073",
      "jurisdictionKey": "state:KS",
      "name": "State House District 73"
    },
    {
      "key": "tiger:sldu:20025",
      "jurisdictionKey": "state:KS",
      "name": "State Senate District 25"
    },
    {
      "key": "tiger:state:20",
      "jurisdictionKey": "state:KS",
      "name": "Kansas"
    }
  ],
  "offices": [
    {
      "slug": "ks-commissioner-of-insurance-of-kansas",
      "title": "Commissioner of Insurance of Kansas",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:state:20",
      "officeTypeId": "insurance-commissioner",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-governor-of-kansas",
      "title": "Governor of Kansas",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:state:20",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-greeley-county-unified-government-greeley-county-district-magistrate-judge",
      "title": "Greeley County District Magistrate Judge",
      "jurisdictionKey": "census:164742",
      "districtKey": "tiger:concity:2028410",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-judge-kansas-court-of-appeals",
      "title": "Judge, Kansas Court of Appeals",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:state:20",
      "officeTypeId": "state-appellate-judge",
      "seats": 14,
      "placeholder": false
    },
    {
      "slug": "ks-justice-kansas-supreme-court",
      "title": "Justice, Kansas Supreme Court",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:state:20",
      "officeTypeId": "state-appellate-judge",
      "seats": 7,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-district-judge-10th-judicial-district",
      "title": "District Judge, 10th Judicial District",
      "jurisdictionKey": "state:KS",
      "districtKey": "county_union:KS:court-district-10",
      "officeTypeId": "trial-judge",
      "seats": 16,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-district-judge-18th-judicial-district",
      "title": "District Judge, 18th Judicial District",
      "jurisdictionKey": "state:KS",
      "districtKey": "county_union:KS:court-district-18",
      "officeTypeId": "trial-judge",
      "seats": 24,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-district-judge-3rd-judicial-district",
      "title": "District Judge, 3rd Judicial District",
      "jurisdictionKey": "state:KS",
      "districtKey": "county_union:KS:court-district-3",
      "officeTypeId": "trial-judge",
      "seats": 13,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-state-board-of-education-district-3",
      "title": "State Board of Education, District 3",
      "jurisdictionKey": "state:KS",
      "districtKey": "parent_fallback:state:KS:district-3",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-state-board-of-education-district-5",
      "title": "State Board of Education, District 5",
      "jurisdictionKey": "state:KS",
      "districtKey": "parent_fallback:state:KS:district-5",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-state-house-district-43",
      "title": "State House District 43",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:sldl:20043",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-state-house-district-62",
      "title": "State House District 62",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:sldl:20062",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-state-house-district-73",
      "title": "State House District 73",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:sldl:20073",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-state-senate-district-25",
      "title": "State Senate District 25",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:sldu:20025",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-u-s-representative-congressional-district-3",
      "title": "U.S. Representative, Congressional District 3",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:cd:2003",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:state:20",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-kansas-u-s-senator-class-3",
      "title": "U.S. Senator, Class 3",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:state:20",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-lieutenant-governor-of-kansas",
      "title": "Lieutenant Governor of Kansas",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:state:20",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-secretary-of-state-of-kansas",
      "title": "Secretary of State of Kansas",
      "jurisdictionKey": "state:KS",
      "districtKey": "tiger:state:20",
      "officeTypeId": "secretary-of-state",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ks-wallace-county-district-magistrate-judge",
      "title": "Wallace County District Magistrate Judge",
      "jurisdictionKey": "census:104660",
      "districtKey": "tiger:county:20199",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "ks-commissioner-of-insurance-of-kansas|2026-08-04|primary|democratic",
      "officeSlug": "ks-commissioner-of-insurance-of-kansas",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-commissioner-of-insurance-of-kansas|2026-08-04|primary|republican",
      "officeSlug": "ks-commissioner-of-insurance-of-kansas",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-commissioner-of-insurance-of-kansas|2026-11-03|general|",
      "officeSlug": "ks-commissioner-of-insurance-of-kansas",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-governor-of-kansas|2026-08-04|primary|democratic",
      "officeSlug": "ks-governor-of-kansas",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-governor-of-kansas|2026-08-04|primary|republican",
      "officeSlug": "ks-governor-of-kansas",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-governor-of-kansas|2026-11-03|general|",
      "officeSlug": "ks-governor-of-kansas",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-judge-kansas-court-of-appeals|2026-11-03|retention|",
      "officeSlug": "ks-judge-kansas-court-of-appeals",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "ks-judge-kansas-court-of-appeals|2028-11-07|retention|",
      "officeSlug": "ks-judge-kansas-court-of-appeals",
      "date": "2028-11-07",
      "kind": "retention",
      "party": null
    },
    {
      "key": "ks-justice-kansas-supreme-court|2026-11-03|retention|",
      "officeSlug": "ks-justice-kansas-supreme-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "ks-justice-kansas-supreme-court|2028-11-07|retention|",
      "officeSlug": "ks-justice-kansas-supreme-court",
      "date": "2028-11-07",
      "kind": "retention",
      "party": null
    },
    {
      "key": "ks-kansas-district-judge-10th-judicial-district|2026-11-03|retention|",
      "officeSlug": "ks-kansas-district-judge-10th-judicial-district",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "ks-kansas-district-judge-10th-judicial-district|2028-11-07|retention|",
      "officeSlug": "ks-kansas-district-judge-10th-judicial-district",
      "date": "2028-11-07",
      "kind": "retention",
      "party": null
    },
    {
      "key": "ks-kansas-district-judge-18th-judicial-district|2026-08-04|primary|democratic",
      "officeSlug": "ks-kansas-district-judge-18th-judicial-district",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-district-judge-18th-judicial-district|2026-08-04|primary|republican",
      "officeSlug": "ks-kansas-district-judge-18th-judicial-district",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-district-judge-18th-judicial-district|2026-11-03|general|",
      "officeSlug": "ks-kansas-district-judge-18th-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-district-judge-18th-judicial-district|2028-08-01|primary|democratic",
      "officeSlug": "ks-kansas-district-judge-18th-judicial-district",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-district-judge-18th-judicial-district|2028-08-01|primary|republican",
      "officeSlug": "ks-kansas-district-judge-18th-judicial-district",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-district-judge-18th-judicial-district|2028-11-07|general|",
      "officeSlug": "ks-kansas-district-judge-18th-judicial-district",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-district-judge-3rd-judicial-district|2026-11-03|retention|",
      "officeSlug": "ks-kansas-district-judge-3rd-judicial-district",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "ks-kansas-district-judge-3rd-judicial-district|2028-11-07|retention|",
      "officeSlug": "ks-kansas-district-judge-3rd-judicial-district",
      "date": "2028-11-07",
      "kind": "retention",
      "party": null
    },
    {
      "key": "ks-kansas-state-board-of-education-district-3|2026-08-04|primary|democratic",
      "officeSlug": "ks-kansas-state-board-of-education-district-3",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-state-board-of-education-district-3|2026-08-04|primary|republican",
      "officeSlug": "ks-kansas-state-board-of-education-district-3",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-state-board-of-education-district-3|2026-11-03|general|",
      "officeSlug": "ks-kansas-state-board-of-education-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-state-board-of-education-district-5|2026-08-04|primary|democratic",
      "officeSlug": "ks-kansas-state-board-of-education-district-5",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-state-board-of-education-district-5|2026-08-04|primary|republican",
      "officeSlug": "ks-kansas-state-board-of-education-district-5",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-state-board-of-education-district-5|2026-11-03|general|",
      "officeSlug": "ks-kansas-state-board-of-education-district-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-state-house-district-43|2026-08-04|primary|democratic",
      "officeSlug": "ks-kansas-state-house-district-43",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-state-house-district-43|2026-08-04|primary|republican",
      "officeSlug": "ks-kansas-state-house-district-43",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-state-house-district-43|2026-11-03|general|",
      "officeSlug": "ks-kansas-state-house-district-43",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-state-house-district-43|2028-08-01|primary|democratic",
      "officeSlug": "ks-kansas-state-house-district-43",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-state-house-district-43|2028-08-01|primary|republican",
      "officeSlug": "ks-kansas-state-house-district-43",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-state-house-district-43|2028-11-07|general|",
      "officeSlug": "ks-kansas-state-house-district-43",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-state-house-district-62|2026-08-04|primary|democratic",
      "officeSlug": "ks-kansas-state-house-district-62",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-state-house-district-62|2026-08-04|primary|republican",
      "officeSlug": "ks-kansas-state-house-district-62",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-state-house-district-62|2026-11-03|general|",
      "officeSlug": "ks-kansas-state-house-district-62",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-state-house-district-62|2028-08-01|primary|democratic",
      "officeSlug": "ks-kansas-state-house-district-62",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-state-house-district-62|2028-08-01|primary|republican",
      "officeSlug": "ks-kansas-state-house-district-62",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-state-house-district-62|2028-11-07|general|",
      "officeSlug": "ks-kansas-state-house-district-62",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-state-house-district-73|2026-08-04|primary|democratic",
      "officeSlug": "ks-kansas-state-house-district-73",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-state-house-district-73|2026-08-04|primary|republican",
      "officeSlug": "ks-kansas-state-house-district-73",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-state-house-district-73|2026-11-03|general|",
      "officeSlug": "ks-kansas-state-house-district-73",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-state-house-district-73|2028-08-01|primary|democratic",
      "officeSlug": "ks-kansas-state-house-district-73",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-state-house-district-73|2028-08-01|primary|republican",
      "officeSlug": "ks-kansas-state-house-district-73",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-state-house-district-73|2028-11-07|general|",
      "officeSlug": "ks-kansas-state-house-district-73",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-state-senate-district-25|2028-08-01|primary|democratic",
      "officeSlug": "ks-kansas-state-senate-district-25",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-state-senate-district-25|2028-08-01|primary|republican",
      "officeSlug": "ks-kansas-state-senate-district-25",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-state-senate-district-25|2028-11-07|general|",
      "officeSlug": "ks-kansas-state-senate-district-25",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-u-s-representative-congressional-district-3|2026-08-04|primary|democratic",
      "officeSlug": "ks-kansas-u-s-representative-congressional-district-3",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-u-s-representative-congressional-district-3|2026-08-04|primary|republican",
      "officeSlug": "ks-kansas-u-s-representative-congressional-district-3",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-u-s-representative-congressional-district-3|2026-11-03|general|",
      "officeSlug": "ks-kansas-u-s-representative-congressional-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-u-s-representative-congressional-district-3|2028-08-01|primary|democratic",
      "officeSlug": "ks-kansas-u-s-representative-congressional-district-3",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-u-s-representative-congressional-district-3|2028-08-01|primary|republican",
      "officeSlug": "ks-kansas-u-s-representative-congressional-district-3",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-u-s-representative-congressional-district-3|2028-11-07|general|",
      "officeSlug": "ks-kansas-u-s-representative-congressional-district-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-u-s-senator-class-2|2026-08-04|primary|democratic",
      "officeSlug": "ks-kansas-u-s-senator-class-2",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-u-s-senator-class-2|2026-08-04|primary|republican",
      "officeSlug": "ks-kansas-u-s-senator-class-2",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-u-s-senator-class-2|2026-11-03|general|",
      "officeSlug": "ks-kansas-u-s-senator-class-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-u-s-senator-class-2|2032-11-02|general|",
      "officeSlug": "ks-kansas-u-s-senator-class-2",
      "date": "2032-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-kansas-u-s-senator-class-3|2028-08-01|primary|democratic",
      "officeSlug": "ks-kansas-u-s-senator-class-3",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-kansas-u-s-senator-class-3|2028-08-01|primary|republican",
      "officeSlug": "ks-kansas-u-s-senator-class-3",
      "date": "2028-08-01",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-kansas-u-s-senator-class-3|2028-11-07|general|",
      "officeSlug": "ks-kansas-u-s-senator-class-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-lieutenant-governor-of-kansas|2026-08-04|primary|democratic",
      "officeSlug": "ks-lieutenant-governor-of-kansas",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-lieutenant-governor-of-kansas|2026-08-04|primary|republican",
      "officeSlug": "ks-lieutenant-governor-of-kansas",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-lieutenant-governor-of-kansas|2026-11-03|general|",
      "officeSlug": "ks-lieutenant-governor-of-kansas",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ks-secretary-of-state-of-kansas|2026-08-04|primary|democratic",
      "officeSlug": "ks-secretary-of-state-of-kansas",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ks-secretary-of-state-of-kansas|2026-08-04|primary|republican",
      "officeSlug": "ks-secretary-of-state-of-kansas",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ks-secretary-of-state-of-kansas|2026-11-03|general|",
      "officeSlug": "ks-secretary-of-state-of-kansas",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
