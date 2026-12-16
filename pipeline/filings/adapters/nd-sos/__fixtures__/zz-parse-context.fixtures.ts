// The North Dakota rows the adapter and contest-map tests place filings against: the state, the
// counties Burleigh, Cass and Slope and the Cass County Soil Conservation District from stage 1's
// jurisdictions; the congressional, U.S. Senate and legislative offices of stage 2 (the House's
// Districts 7, 11, 4A and 4B, the Senate's District 7); and the statewide, county, district court
// and soil conservation district offices, the judicial districts and the 2026 elections of the
// merged template expanded in process with the registered rules module over the units the
// expansion test saves (pipeline/stages/pilots/__fixtures__/nd/), as of 2026-12-15. The home held
// no stage 4 output for the state yet. Today is the run date of the adapter's first copy.
import type { ParseContext } from '../../../types.ts';

export const ndParseContext: ParseContext = {
  "state": "ND",
  "today": "2026-12-15",
  "checkedAt": "2026-12-15T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:131854",
      "kind": "county",
      "name": "Burleigh County",
      "parentKey": null
    },
    {
      "key": "census:153666",
      "kind": "special_district",
      "name": "Cass County Soil Conservation District",
      "parentKey": null
    },
    {
      "key": "census:184080",
      "kind": "county",
      "name": "Cass County",
      "parentKey": null
    },
    {
      "key": "census:209001",
      "kind": "county",
      "name": "Slope County",
      "parentKey": null
    },
    {
      "key": "state:ND",
      "kind": "state",
      "name": "North Dakota",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "county_union:ND:court-east-central",
      "jurisdictionKey": "state:ND",
      "name": "East Central Judicial District"
    },
    {
      "key": "county_union:ND:court-south-central",
      "jurisdictionKey": "state:ND",
      "name": "South Central Judicial District"
    }
  ],
  "offices": [
    {
      "slug": "nd-agriculture-commissioner-of-north-dakota",
      "title": "Agriculture Commissioner of North Dakota",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-attorney-general-of-north-dakota",
      "title": "Attorney General of North Dakota",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-burleigh-county-auditor",
      "title": "Burleigh County Auditor",
      "jurisdictionKey": "census:131854",
      "districtKey": "tiger:county:38015",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-burleigh-county-board-of-commissioners",
      "title": "Burleigh County Board of Commissioners",
      "jurisdictionKey": "census:131854",
      "districtKey": "tiger:county:38015",
      "officeTypeId": "county-commission",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "nd-burleigh-county-recorder",
      "title": "Burleigh County Recorder",
      "jurisdictionKey": "census:131854",
      "districtKey": "tiger:county:38015",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-burleigh-county-sheriff",
      "title": "Burleigh County Sheriff",
      "jurisdictionKey": "census:131854",
      "districtKey": "tiger:county:38015",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-burleigh-county-state-s-attorney",
      "title": "Burleigh County State's Attorney",
      "jurisdictionKey": "census:131854",
      "districtKey": "tiger:county:38015",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-cass-county-auditor",
      "title": "Cass County Auditor",
      "jurisdictionKey": "census:184080",
      "districtKey": "tiger:county:38017",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-cass-county-board-of-commissioners",
      "title": "Cass County Board of Commissioners",
      "jurisdictionKey": "census:184080",
      "districtKey": "tiger:county:38017",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "nd-cass-county-recorder",
      "title": "Cass County Recorder",
      "jurisdictionKey": "census:184080",
      "districtKey": "tiger:county:38017",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-cass-county-sheriff",
      "title": "Cass County Sheriff",
      "jurisdictionKey": "census:184080",
      "districtKey": "tiger:county:38017",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-cass-county-soil-conservation-district-supervisor",
      "title": "Cass County Soil Conservation District Supervisor",
      "jurisdictionKey": "census:153666",
      "districtKey": "county_approx:census:153666",
      "officeTypeId": "soil-water-conservation-board",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "nd-cass-county-state-s-attorney",
      "title": "Cass County State's Attorney",
      "jurisdictionKey": "census:184080",
      "districtKey": "tiger:county:38017",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-cass-county-treasurer",
      "title": "Cass County Treasurer",
      "jurisdictionKey": "census:184080",
      "districtKey": "tiger:county:38017",
      "officeTypeId": "county-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-governor-of-north-dakota",
      "title": "Governor of North Dakota",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-insurance-commissioner-of-north-dakota",
      "title": "Insurance Commissioner of North Dakota",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "insurance-commissioner",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-justice-of-the-north-dakota-supreme-court",
      "title": "Justice of the North Dakota Supreme Court",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "state-appellate-judge",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "nd-lieutenant-governor-of-north-dakota",
      "title": "Lieutenant Governor of North Dakota",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-1",
      "title": "District Judge, East Central Judicial District, Judgeship No. 1",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-10",
      "title": "District Judge, East Central Judicial District, Judgeship No. 10",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-11",
      "title": "District Judge, East Central Judicial District, Judgeship No. 11",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-2",
      "title": "District Judge, East Central Judicial District, Judgeship No. 2",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-3",
      "title": "District Judge, East Central Judicial District, Judgeship No. 3",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-4",
      "title": "District Judge, East Central Judicial District, Judgeship No. 4",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-5",
      "title": "District Judge, East Central Judicial District, Judgeship No. 5",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-6",
      "title": "District Judge, East Central Judicial District, Judgeship No. 6",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-7",
      "title": "District Judge, East Central Judicial District, Judgeship No. 7",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-8",
      "title": "District Judge, East Central Judicial District, Judgeship No. 8",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-9",
      "title": "District Judge, East Central Judicial District, Judgeship No. 9",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-east-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-1",
      "title": "District Judge, South Central Judicial District, Judgeship No. 1",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-south-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-10",
      "title": "District Judge, South Central Judicial District, Judgeship No. 10",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-south-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-2",
      "title": "District Judge, South Central Judicial District, Judgeship No. 2",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-south-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-3",
      "title": "District Judge, South Central Judicial District, Judgeship No. 3",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-south-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-4",
      "title": "District Judge, South Central Judicial District, Judgeship No. 4",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-south-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-5",
      "title": "District Judge, South Central Judicial District, Judgeship No. 5",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-south-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-6",
      "title": "District Judge, South Central Judicial District, Judgeship No. 6",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-south-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-7",
      "title": "District Judge, South Central Judicial District, Judgeship No. 7",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-south-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-8",
      "title": "District Judge, South Central Judicial District, Judgeship No. 8",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-south-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-9",
      "title": "District Judge, South Central Judicial District, Judgeship No. 9",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-south-central",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-southwest-judicial-district-judgeship-no-1",
      "title": "District Judge, Southwest Judicial District, Judgeship No. 1",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-southwest",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-southwest-judicial-district-judgeship-no-2",
      "title": "District Judge, Southwest Judicial District, Judgeship No. 2",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-southwest",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-southwest-judicial-district-judgeship-no-3",
      "title": "District Judge, Southwest Judicial District, Judgeship No. 3",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-southwest",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-district-judge-southwest-judicial-district-judgeship-no-4",
      "title": "District Judge, Southwest Judicial District, Judgeship No. 4",
      "jurisdictionKey": "state:ND",
      "districtKey": "county_union:ND:court-southwest",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-public-employees-retirement-system-board-members-elected-by-the-active-participating-members",
      "title": "North Dakota Public Employees Retirement System Board, members elected by the active participating members",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "pension-board",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-state-house-district-11",
      "title": "State House District 11",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:sldl:38011",
      "officeTypeId": "state-house",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-state-house-district-4a",
      "title": "State House District 4A",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:sldl:3804A",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-state-house-district-4b",
      "title": "State House District 4B",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:sldl:3804B",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-state-house-district-7",
      "title": "State House District 7",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:sldl:38007",
      "officeTypeId": "state-house",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-state-senate-district-7",
      "title": "State Senate District 7",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:sldu:38007",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-superintendent-of-public-instruction",
      "title": "North Dakota Superintendent of Public Instruction",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-u-s-representative-congressional-district-at-large",
      "title": "U.S. Representative, Congressional District (at Large)",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:cd:3800",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-u-s-senator-class-1",
      "title": "U.S. Senator, Class 1",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-north-dakota-u-s-senator-class-3",
      "title": "U.S. Senator, Class 3",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-public-service-commissioner-of-north-dakota",
      "title": "Public Service Commissioner of North Dakota",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "utility-commission",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "nd-secretary-of-state-of-north-dakota",
      "title": "Secretary of State of North Dakota",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "secretary-of-state",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-slope-county-auditor",
      "title": "Slope County Auditor",
      "jurisdictionKey": "census:209001",
      "districtKey": "tiger:county:38087",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-slope-county-board-of-commissioners",
      "title": "Slope County Board of Commissioners",
      "jurisdictionKey": "census:209001",
      "districtKey": "tiger:county:38087",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "nd-slope-county-recorder",
      "title": "Slope County Recorder",
      "jurisdictionKey": "census:209001",
      "districtKey": "tiger:county:38087",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-slope-county-sheriff",
      "title": "Slope County Sheriff",
      "jurisdictionKey": "census:209001",
      "districtKey": "tiger:county:38087",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-slope-county-state-s-attorney",
      "title": "Slope County State's Attorney",
      "jurisdictionKey": "census:209001",
      "districtKey": "tiger:county:38087",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-slope-county-treasurer",
      "title": "Slope County Treasurer",
      "jurisdictionKey": "census:209001",
      "districtKey": "tiger:county:38087",
      "officeTypeId": "county-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-state-auditor-of-north-dakota",
      "title": "State Auditor of North Dakota",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-state-treasurer-of-north-dakota",
      "title": "State Treasurer of North Dakota",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nd-tax-commissioner-of-north-dakota",
      "title": "Tax Commissioner of North Dakota",
      "jurisdictionKey": "state:ND",
      "districtKey": "tiger:state:38",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "nd-agriculture-commissioner-of-north-dakota|2026-06-09|primary|democratic_nonpartisan_league",
      "officeSlug": "nd-agriculture-commissioner-of-north-dakota",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "democratic_nonpartisan_league"
    },
    {
      "key": "nd-agriculture-commissioner-of-north-dakota|2026-06-09|primary|republican",
      "officeSlug": "nd-agriculture-commissioner-of-north-dakota",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nd-agriculture-commissioner-of-north-dakota|2026-11-03|general|",
      "officeSlug": "nd-agriculture-commissioner-of-north-dakota",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-attorney-general-of-north-dakota|2026-06-09|primary|democratic_nonpartisan_league",
      "officeSlug": "nd-attorney-general-of-north-dakota",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "democratic_nonpartisan_league"
    },
    {
      "key": "nd-attorney-general-of-north-dakota|2026-06-09|primary|republican",
      "officeSlug": "nd-attorney-general-of-north-dakota",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nd-attorney-general-of-north-dakota|2026-11-03|general|",
      "officeSlug": "nd-attorney-general-of-north-dakota",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-burleigh-county-auditor|2026-06-09|primary|",
      "officeSlug": "nd-burleigh-county-auditor",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-burleigh-county-auditor|2026-11-03|general|",
      "officeSlug": "nd-burleigh-county-auditor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-burleigh-county-board-of-commissioners|2026-06-09|primary|",
      "officeSlug": "nd-burleigh-county-board-of-commissioners",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-burleigh-county-board-of-commissioners|2026-11-03|general|",
      "officeSlug": "nd-burleigh-county-board-of-commissioners",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-burleigh-county-recorder|2026-06-09|primary|",
      "officeSlug": "nd-burleigh-county-recorder",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-burleigh-county-recorder|2026-11-03|general|",
      "officeSlug": "nd-burleigh-county-recorder",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-burleigh-county-sheriff|2026-06-09|primary|",
      "officeSlug": "nd-burleigh-county-sheriff",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-burleigh-county-sheriff|2026-11-03|general|",
      "officeSlug": "nd-burleigh-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-burleigh-county-state-s-attorney|2026-06-09|primary|",
      "officeSlug": "nd-burleigh-county-state-s-attorney",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-burleigh-county-state-s-attorney|2026-11-03|general|",
      "officeSlug": "nd-burleigh-county-state-s-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-cass-county-auditor|2026-06-09|primary|",
      "officeSlug": "nd-cass-county-auditor",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-cass-county-auditor|2026-11-03|general|",
      "officeSlug": "nd-cass-county-auditor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-cass-county-board-of-commissioners|2026-06-09|primary|",
      "officeSlug": "nd-cass-county-board-of-commissioners",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-cass-county-board-of-commissioners|2026-11-03|general|",
      "officeSlug": "nd-cass-county-board-of-commissioners",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-cass-county-recorder|2026-06-09|primary|",
      "officeSlug": "nd-cass-county-recorder",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-cass-county-recorder|2026-11-03|general|",
      "officeSlug": "nd-cass-county-recorder",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-cass-county-sheriff|2026-06-09|primary|",
      "officeSlug": "nd-cass-county-sheriff",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-cass-county-sheriff|2026-11-03|general|",
      "officeSlug": "nd-cass-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-cass-county-soil-conservation-district-supervisor|2026-11-03|general|",
      "officeSlug": "nd-cass-county-soil-conservation-district-supervisor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-cass-county-state-s-attorney|2026-06-09|primary|",
      "officeSlug": "nd-cass-county-state-s-attorney",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-cass-county-state-s-attorney|2026-11-03|general|",
      "officeSlug": "nd-cass-county-state-s-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-cass-county-treasurer|2026-06-09|primary|",
      "officeSlug": "nd-cass-county-treasurer",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-cass-county-treasurer|2026-11-03|general|",
      "officeSlug": "nd-cass-county-treasurer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-justice-of-the-north-dakota-supreme-court|2026-06-09|primary|",
      "officeSlug": "nd-justice-of-the-north-dakota-supreme-court",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-justice-of-the-north-dakota-supreme-court|2026-11-03|general|",
      "officeSlug": "nd-justice-of-the-north-dakota-supreme-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-10|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-10",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-10|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-10",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-11|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-11",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-11|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-11",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-1|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-1",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-1|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-5|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-5",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-5|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-6|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-6",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-6|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-6",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-7|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-7",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-7|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-9|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-9",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-9|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-east-central-judicial-district-judgeship-no-9",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-10|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-10",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-10|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-10",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-2|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-2",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-2|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-6|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-6",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-6|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-6",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-7|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-7",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-7|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-8|2026-06-09|primary|",
      "officeSlug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-8",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-8|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-district-judge-south-central-judicial-district-judgeship-no-8",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-state-house-district-11|2026-06-09|primary|democratic_nonpartisan_league",
      "officeSlug": "nd-north-dakota-state-house-district-11",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "democratic_nonpartisan_league"
    },
    {
      "key": "nd-north-dakota-state-house-district-11|2026-06-09|primary|republican",
      "officeSlug": "nd-north-dakota-state-house-district-11",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nd-north-dakota-state-house-district-11|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-state-house-district-11",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-state-house-district-7|2026-06-09|primary|democratic_nonpartisan_league",
      "officeSlug": "nd-north-dakota-state-house-district-7",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "democratic_nonpartisan_league"
    },
    {
      "key": "nd-north-dakota-state-house-district-7|2026-06-09|primary|republican",
      "officeSlug": "nd-north-dakota-state-house-district-7",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nd-north-dakota-state-house-district-7|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-state-house-district-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-state-senate-district-7|2026-06-09|primary|democratic_nonpartisan_league",
      "officeSlug": "nd-north-dakota-state-senate-district-7",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "democratic_nonpartisan_league"
    },
    {
      "key": "nd-north-dakota-state-senate-district-7|2026-06-09|primary|republican",
      "officeSlug": "nd-north-dakota-state-senate-district-7",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nd-north-dakota-state-senate-district-7|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-state-senate-district-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-north-dakota-u-s-representative-congressional-district-at-large|2026-06-09|primary|democratic_nonpartisan_league",
      "officeSlug": "nd-north-dakota-u-s-representative-congressional-district-at-large",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "democratic_nonpartisan_league"
    },
    {
      "key": "nd-north-dakota-u-s-representative-congressional-district-at-large|2026-06-09|primary|republican",
      "officeSlug": "nd-north-dakota-u-s-representative-congressional-district-at-large",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nd-north-dakota-u-s-representative-congressional-district-at-large|2026-11-03|general|",
      "officeSlug": "nd-north-dakota-u-s-representative-congressional-district-at-large",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-public-service-commissioner-of-north-dakota|2026-06-09|primary|democratic_nonpartisan_league",
      "officeSlug": "nd-public-service-commissioner-of-north-dakota",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "democratic_nonpartisan_league"
    },
    {
      "key": "nd-public-service-commissioner-of-north-dakota|2026-06-09|primary|republican",
      "officeSlug": "nd-public-service-commissioner-of-north-dakota",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nd-public-service-commissioner-of-north-dakota|2026-11-03|general|",
      "officeSlug": "nd-public-service-commissioner-of-north-dakota",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-secretary-of-state-of-north-dakota|2026-06-09|primary|democratic_nonpartisan_league",
      "officeSlug": "nd-secretary-of-state-of-north-dakota",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "democratic_nonpartisan_league"
    },
    {
      "key": "nd-secretary-of-state-of-north-dakota|2026-06-09|primary|republican",
      "officeSlug": "nd-secretary-of-state-of-north-dakota",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nd-secretary-of-state-of-north-dakota|2026-11-03|general|",
      "officeSlug": "nd-secretary-of-state-of-north-dakota",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-slope-county-auditor|2026-06-09|primary|",
      "officeSlug": "nd-slope-county-auditor",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-slope-county-auditor|2026-11-03|general|",
      "officeSlug": "nd-slope-county-auditor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-slope-county-board-of-commissioners|2026-06-09|primary|",
      "officeSlug": "nd-slope-county-board-of-commissioners",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-slope-county-board-of-commissioners|2026-11-03|general|",
      "officeSlug": "nd-slope-county-board-of-commissioners",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-slope-county-recorder|2026-06-09|primary|",
      "officeSlug": "nd-slope-county-recorder",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-slope-county-recorder|2026-11-03|general|",
      "officeSlug": "nd-slope-county-recorder",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-slope-county-sheriff|2026-06-09|primary|",
      "officeSlug": "nd-slope-county-sheriff",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-slope-county-sheriff|2026-11-03|general|",
      "officeSlug": "nd-slope-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-slope-county-state-s-attorney|2026-06-09|primary|",
      "officeSlug": "nd-slope-county-state-s-attorney",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-slope-county-state-s-attorney|2026-11-03|general|",
      "officeSlug": "nd-slope-county-state-s-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-slope-county-treasurer|2026-06-09|primary|",
      "officeSlug": "nd-slope-county-treasurer",
      "date": "2026-06-09",
      "kind": "primary",
      "party": null
    },
    {
      "key": "nd-slope-county-treasurer|2026-11-03|general|",
      "officeSlug": "nd-slope-county-treasurer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nd-tax-commissioner-of-north-dakota|2026-06-09|primary|democratic_nonpartisan_league",
      "officeSlug": "nd-tax-commissioner-of-north-dakota",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "democratic_nonpartisan_league"
    },
    {
      "key": "nd-tax-commissioner-of-north-dakota|2026-06-09|primary|republican",
      "officeSlug": "nd-tax-commissioner-of-north-dakota",
      "date": "2026-06-09",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nd-tax-commissioner-of-north-dakota|2026-11-03|general|",
      "officeSlug": "nd-tax-commissioner-of-north-dakota",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
