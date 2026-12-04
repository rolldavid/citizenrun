// Virginia's parse context for the va-elections tests: rows copied unchanged from the VA stage outputs
// read on 2026-12-04 (jurisdictions and districts from s01-base, s02-coops and s04-expand; offices from
// s04-expand and, for the congressional and General Assembly seats, s02-known; elections from
// s04-expand; tracks from s05-deadlines; officeholders from s09-people and, for one House of Delegates
// seat, s02-known). Only the rows the cases need are kept; today is the list fixture's date.
import type { ParseContext } from '../../../types.ts';

export const vaParseContext: ParseContext = {
  "state": "VA",
  "today": "2026-12-04",
  "checkedAt": "2026-12-04T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:114507",
      "kind": "county",
      "name": "Bland County",
      "parentKey": null
    },
    {
      "key": "census:114544",
      "kind": "city",
      "name": "Jarratt town",
      "parentKey": null
    },
    {
      "key": "census:136002",
      "kind": "county",
      "name": "Alleghany County",
      "parentKey": null
    },
    {
      "key": "census:136005",
      "kind": "county",
      "name": "Caroline County",
      "parentKey": null
    },
    {
      "key": "census:136023",
      "kind": "city",
      "name": "Scottsville town",
      "parentKey": null
    },
    {
      "key": "census:140656",
      "kind": "city",
      "name": "Port Royal town",
      "parentKey": null
    },
    {
      "key": "census:158713",
      "kind": "special_district",
      "name": "Henricopolis Soil and Water Conservation District",
      "parentKey": null
    },
    {
      "key": "census:160493",
      "kind": "school_district",
      "name": "Alleghany Highlands Public Schools",
      "parentKey": "census:136002"
    },
    {
      "key": "census:176667",
      "kind": "county",
      "name": "Albemarle County",
      "parentKey": null
    },
    {
      "key": "census:176669",
      "kind": "county",
      "name": "Arlington County",
      "parentKey": null
    },
    {
      "key": "census:176671",
      "kind": "county",
      "name": "Botetourt County",
      "parentKey": null
    },
    {
      "key": "census:176680",
      "kind": "county",
      "name": "Frederick County",
      "parentKey": null
    },
    {
      "key": "census:176682",
      "kind": "county",
      "name": "Greensville County",
      "parentKey": null
    },
    {
      "key": "census:194178",
      "kind": "city",
      "name": "Richmond city",
      "parentKey": null
    },
    {
      "key": "census:202737",
      "kind": "county",
      "name": "Henrico County",
      "parentKey": null
    },
    {
      "key": "census:202749",
      "kind": "city",
      "name": "Galax city",
      "parentKey": null
    },
    {
      "key": "census:205568",
      "kind": "county",
      "name": "Bedford County",
      "parentKey": null
    },
    {
      "key": "census:207486",
      "kind": "school_district",
      "name": "Arlington County Public Schools",
      "parentKey": "census:176669"
    },
    {
      "key": "census:212133",
      "kind": "county",
      "name": "Grayson County",
      "parentKey": null
    },
    {
      "key": "state:VA",
      "kind": "state",
      "name": "Virginia",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "tiger:cd:5101",
      "jurisdictionKey": "state:VA",
      "name": "Congressional District 1"
    },
    {
      "key": "tiger:cd:5103",
      "jurisdictionKey": "state:VA",
      "name": "Congressional District 3"
    },
    {
      "key": "tiger:cd:5107",
      "jurisdictionKey": "state:VA",
      "name": "Congressional District 7"
    },
    {
      "key": "tiger:cd:5111",
      "jurisdictionKey": "state:VA",
      "name": "Congressional District 11"
    },
    {
      "key": "tiger:sldl:51001",
      "jurisdictionKey": "state:VA",
      "name": "State House District 1"
    },
    {
      "key": "tiger:sldl:51020",
      "jurisdictionKey": "state:VA",
      "name": "State House District 20"
    },
    {
      "key": "tiger:sldu:51001",
      "jurisdictionKey": "state:VA",
      "name": "State Senate District 1"
    },
    {
      "key": "tiger:state:51",
      "jurisdictionKey": "state:VA",
      "name": "Virginia"
    }
  ],
  "offices": [
    {
      "slug": "va-alleghany-highlands-public-schools",
      "title": "Alleghany Highlands Public Schools",
      "jurisdictionKey": "census:160493",
      "districtKey": "tiger:unsd:5100152",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "va-arlington-county-public-schools",
      "title": "Arlington County Public Schools",
      "jurisdictionKey": "census:207486",
      "districtKey": "tiger:unsd:5100270",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "va-arlington-county-treasurer",
      "title": "Arlington County Treasurer",
      "jurisdictionKey": "census:176669",
      "districtKey": "tiger:county:51013",
      "officeTypeId": "county-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-bedford-county-commonwealth-s-attorney",
      "title": "Bedford County Commonwealth's Attorney",
      "jurisdictionKey": "census:205568",
      "districtKey": "tiger:county:51019",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-bland-county-commissioner-of-the-revenue",
      "title": "Bland County Commissioner of the Revenue",
      "jurisdictionKey": "census:114507",
      "districtKey": "tiger:county:51021",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-botetourt-county-clerk-of-the-circuit-court",
      "title": "Botetourt County Clerk of the Circuit Court",
      "jurisdictionKey": "census:176671",
      "districtKey": "tiger:county:51023",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-galax-city-sheriff",
      "title": "Galax city Sheriff",
      "jurisdictionKey": "census:202749",
      "districtKey": "tiger:place:5130208",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-henrico-county-supervisor-brookland",
      "title": "Henrico County Supervisor, Brookland",
      "jurisdictionKey": "census:202737",
      "districtKey": "parent_fallback:census:202737:brookland",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-henrico-county-supervisor-fairfield",
      "title": "Henrico County Supervisor, Fairfield",
      "jurisdictionKey": "census:202737",
      "districtKey": "parent_fallback:census:202737:fairfield",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-henrico-county-supervisor-three-chopt",
      "title": "Henrico County Supervisor, Three Chopt",
      "jurisdictionKey": "census:202737",
      "districtKey": "parent_fallback:census:202737:three-chopt",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-henrico-county-supervisor-tuckahoe",
      "title": "Henrico County Supervisor, Tuckahoe",
      "jurisdictionKey": "census:202737",
      "districtKey": "parent_fallback:census:202737:tuckahoe",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-henrico-county-supervisor-varina",
      "title": "Henrico County Supervisor, Varina",
      "jurisdictionKey": "census:202737",
      "districtKey": "parent_fallback:census:202737:varina",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-henricopolis-soil-and-water-conservation-district-director",
      "title": "Henricopolis Soil and Water Conservation District Director",
      "jurisdictionKey": "census:158713",
      "districtKey": "county_approx:census:158713",
      "officeTypeId": "soil-water-conservation-board",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "va-jarratt-town",
      "title": "Jarratt town",
      "jurisdictionKey": "census:114544",
      "districtKey": "tiger:place:5140536",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "va-port-royal-town",
      "title": "Port Royal town",
      "jurisdictionKey": "census:140656",
      "districtKey": "tiger:place:5163928",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "va-richmond-city-council-member-district-1",
      "title": "Richmond city Council Member, District 1",
      "jurisdictionKey": "census:194178",
      "districtKey": "ward:5167000:district-1",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-richmond-city-council-member-district-2",
      "title": "Richmond city Council Member, District 2",
      "jurisdictionKey": "census:194178",
      "districtKey": "ward:5167000:district-2",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-richmond-city-council-member-district-3",
      "title": "Richmond city Council Member, District 3",
      "jurisdictionKey": "census:194178",
      "districtKey": "ward:5167000:district-3",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-richmond-city-council-member-district-4",
      "title": "Richmond city Council Member, District 4",
      "jurisdictionKey": "census:194178",
      "districtKey": "ward:5167000:district-4",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-richmond-city-council-member-district-5",
      "title": "Richmond city Council Member, District 5",
      "jurisdictionKey": "census:194178",
      "districtKey": "ward:5167000:district-5",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-richmond-city-council-member-district-6",
      "title": "Richmond city Council Member, District 6",
      "jurisdictionKey": "census:194178",
      "districtKey": "ward:5167000:district-6",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-richmond-city-council-member-district-7",
      "title": "Richmond city Council Member, District 7",
      "jurisdictionKey": "census:194178",
      "districtKey": "ward:5167000:district-7",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-richmond-city-council-member-district-8",
      "title": "Richmond city Council Member, District 8",
      "jurisdictionKey": "census:194178",
      "districtKey": "ward:5167000:district-8",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-richmond-city-council-member-district-9",
      "title": "Richmond city Council Member, District 9",
      "jurisdictionKey": "census:194178",
      "districtKey": "ward:5167000:district-9",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-richmond-city-mayor",
      "title": "Richmond city Mayor",
      "jurisdictionKey": "census:194178",
      "districtKey": "tiger:place:5167000",
      "officeTypeId": "mayor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-scottsville-town",
      "title": "Scottsville town",
      "jurisdictionKey": "census:136023",
      "districtKey": "tiger:place:5170800",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "va-virginia-attorney-general",
      "title": "Attorney General",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:state:51",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-governor",
      "title": "Governor",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:state:51",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-lieutenant-governor",
      "title": "Lieutenant Governor",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:state:51",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-state-house-district-1",
      "title": "Delegate, District 1",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:sldl:51001",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-state-house-district-20",
      "title": "Delegate, District 20",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:sldl:51020",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-state-senate-district-1",
      "title": "State Senator, District 1",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:sldu:51001",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-u-s-representative-congressional-district-1",
      "title": "U.S. Representative, Congressional District 1",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:cd:5101",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-u-s-representative-congressional-district-11",
      "title": "U.S. Representative, Congressional District 11",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:cd:5111",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-u-s-representative-congressional-district-3",
      "title": "U.S. Representative, Congressional District 3",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:cd:5103",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-u-s-representative-congressional-district-7",
      "title": "U.S. Representative, Congressional District 7",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:cd:5107",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-u-s-senator-class-1",
      "title": "U.S. Senator, Class 1",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:state:51",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "va-virginia-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:VA",
      "districtKey": "tiger:state:51",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "va-arlington-county-treasurer|2027-06-15|primary|democratic",
      "officeSlug": "va-arlington-county-treasurer",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-arlington-county-treasurer|2027-06-15|primary|republican",
      "officeSlug": "va-arlington-county-treasurer",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-arlington-county-treasurer|2027-11-02|general|",
      "officeSlug": "va-arlington-county-treasurer",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-bedford-county-commonwealth-s-attorney|2027-06-15|primary|democratic",
      "officeSlug": "va-bedford-county-commonwealth-s-attorney",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-bedford-county-commonwealth-s-attorney|2027-06-15|primary|republican",
      "officeSlug": "va-bedford-county-commonwealth-s-attorney",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-bedford-county-commonwealth-s-attorney|2027-11-02|general|",
      "officeSlug": "va-bedford-county-commonwealth-s-attorney",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-bland-county-commissioner-of-the-revenue|2027-06-15|primary|democratic",
      "officeSlug": "va-bland-county-commissioner-of-the-revenue",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-bland-county-commissioner-of-the-revenue|2027-06-15|primary|republican",
      "officeSlug": "va-bland-county-commissioner-of-the-revenue",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-bland-county-commissioner-of-the-revenue|2027-11-02|general|",
      "officeSlug": "va-bland-county-commissioner-of-the-revenue",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-galax-city-sheriff|2025-11-04|general|",
      "officeSlug": "va-galax-city-sheriff",
      "date": "2025-11-04",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-galax-city-sheriff|2029-06-19|primary|democratic",
      "officeSlug": "va-galax-city-sheriff",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-galax-city-sheriff|2029-06-19|primary|republican",
      "officeSlug": "va-galax-city-sheriff",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-galax-city-sheriff|2029-11-06|general|",
      "officeSlug": "va-galax-city-sheriff",
      "date": "2029-11-06",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-henrico-county-supervisor-brookland|2027-06-15|primary|democratic",
      "officeSlug": "va-henrico-county-supervisor-brookland",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-henrico-county-supervisor-brookland|2027-06-15|primary|republican",
      "officeSlug": "va-henrico-county-supervisor-brookland",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-henrico-county-supervisor-brookland|2027-11-02|general|",
      "officeSlug": "va-henrico-county-supervisor-brookland",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-henrico-county-supervisor-fairfield|2027-06-15|primary|democratic",
      "officeSlug": "va-henrico-county-supervisor-fairfield",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-henrico-county-supervisor-fairfield|2027-06-15|primary|republican",
      "officeSlug": "va-henrico-county-supervisor-fairfield",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-henrico-county-supervisor-fairfield|2027-11-02|general|",
      "officeSlug": "va-henrico-county-supervisor-fairfield",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-henrico-county-supervisor-three-chopt|2027-06-15|primary|democratic",
      "officeSlug": "va-henrico-county-supervisor-three-chopt",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-henrico-county-supervisor-three-chopt|2027-06-15|primary|republican",
      "officeSlug": "va-henrico-county-supervisor-three-chopt",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-henrico-county-supervisor-three-chopt|2027-11-02|general|",
      "officeSlug": "va-henrico-county-supervisor-three-chopt",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-henrico-county-supervisor-tuckahoe|2027-06-15|primary|democratic",
      "officeSlug": "va-henrico-county-supervisor-tuckahoe",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-henrico-county-supervisor-tuckahoe|2027-06-15|primary|republican",
      "officeSlug": "va-henrico-county-supervisor-tuckahoe",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-henrico-county-supervisor-tuckahoe|2027-11-02|general|",
      "officeSlug": "va-henrico-county-supervisor-tuckahoe",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-henrico-county-supervisor-varina|2027-06-15|primary|democratic",
      "officeSlug": "va-henrico-county-supervisor-varina",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-henrico-county-supervisor-varina|2027-06-15|primary|republican",
      "officeSlug": "va-henrico-county-supervisor-varina",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-henrico-county-supervisor-varina|2027-11-02|general|",
      "officeSlug": "va-henrico-county-supervisor-varina",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-henricopolis-soil-and-water-conservation-district-director|2027-11-02|general|",
      "officeSlug": "va-henricopolis-soil-and-water-conservation-district-director",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-richmond-city-council-member-district-1|2028-11-07|general|",
      "officeSlug": "va-richmond-city-council-member-district-1",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-richmond-city-council-member-district-2|2028-11-07|general|",
      "officeSlug": "va-richmond-city-council-member-district-2",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-richmond-city-council-member-district-3|2028-11-07|general|",
      "officeSlug": "va-richmond-city-council-member-district-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-richmond-city-council-member-district-4|2028-11-07|general|",
      "officeSlug": "va-richmond-city-council-member-district-4",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-richmond-city-council-member-district-5|2028-11-07|general|",
      "officeSlug": "va-richmond-city-council-member-district-5",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-richmond-city-council-member-district-6|2028-11-07|general|",
      "officeSlug": "va-richmond-city-council-member-district-6",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-richmond-city-council-member-district-7|2028-11-07|general|",
      "officeSlug": "va-richmond-city-council-member-district-7",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-richmond-city-council-member-district-8|2028-11-07|general|",
      "officeSlug": "va-richmond-city-council-member-district-8",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-richmond-city-council-member-district-9|2028-11-07|general|",
      "officeSlug": "va-richmond-city-council-member-district-9",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-richmond-city-mayor|2028-11-07|general|",
      "officeSlug": "va-richmond-city-mayor",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-attorney-general|2025-11-04|general|",
      "officeSlug": "va-virginia-attorney-general",
      "date": "2025-11-04",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-attorney-general|2029-06-19|primary|democratic",
      "officeSlug": "va-virginia-attorney-general",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-attorney-general|2029-06-19|primary|republican",
      "officeSlug": "va-virginia-attorney-general",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-attorney-general|2029-11-06|general|",
      "officeSlug": "va-virginia-attorney-general",
      "date": "2029-11-06",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-governor|2025-11-04|general|",
      "officeSlug": "va-virginia-governor",
      "date": "2025-11-04",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-governor|2029-06-19|primary|democratic",
      "officeSlug": "va-virginia-governor",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-governor|2029-06-19|primary|republican",
      "officeSlug": "va-virginia-governor",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-governor|2029-11-06|general|",
      "officeSlug": "va-virginia-governor",
      "date": "2029-11-06",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-lieutenant-governor|2025-11-04|general|",
      "officeSlug": "va-virginia-lieutenant-governor",
      "date": "2025-11-04",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-lieutenant-governor|2029-06-19|primary|democratic",
      "officeSlug": "va-virginia-lieutenant-governor",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-lieutenant-governor|2029-06-19|primary|republican",
      "officeSlug": "va-virginia-lieutenant-governor",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-lieutenant-governor|2029-11-06|general|",
      "officeSlug": "va-virginia-lieutenant-governor",
      "date": "2029-11-06",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-state-house-district-1|2025-11-04|general|",
      "officeSlug": "va-virginia-state-house-district-1",
      "date": "2025-11-04",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-state-house-district-1|2027-06-15|primary|democratic",
      "officeSlug": "va-virginia-state-house-district-1",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-state-house-district-1|2027-06-15|primary|republican",
      "officeSlug": "va-virginia-state-house-district-1",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-state-house-district-1|2027-11-02|general|",
      "officeSlug": "va-virginia-state-house-district-1",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-state-house-district-1|2029-06-19|primary|democratic",
      "officeSlug": "va-virginia-state-house-district-1",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-state-house-district-1|2029-06-19|primary|republican",
      "officeSlug": "va-virginia-state-house-district-1",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-state-house-district-1|2029-11-06|general|",
      "officeSlug": "va-virginia-state-house-district-1",
      "date": "2029-11-06",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-state-house-district-20|2025-11-04|general|",
      "officeSlug": "va-virginia-state-house-district-20",
      "date": "2025-11-04",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-state-house-district-20|2027-06-15|primary|democratic",
      "officeSlug": "va-virginia-state-house-district-20",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-state-house-district-20|2027-06-15|primary|republican",
      "officeSlug": "va-virginia-state-house-district-20",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-state-house-district-20|2027-11-02|general|",
      "officeSlug": "va-virginia-state-house-district-20",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-state-house-district-20|2029-06-19|primary|democratic",
      "officeSlug": "va-virginia-state-house-district-20",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-state-house-district-20|2029-06-19|primary|republican",
      "officeSlug": "va-virginia-state-house-district-20",
      "date": "2029-06-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-state-house-district-20|2029-11-06|general|",
      "officeSlug": "va-virginia-state-house-district-20",
      "date": "2029-11-06",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-state-senate-district-1|2027-06-15|primary|democratic",
      "officeSlug": "va-virginia-state-senate-district-1",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-state-senate-district-1|2027-06-15|primary|republican",
      "officeSlug": "va-virginia-state-senate-district-1",
      "date": "2027-06-15",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-state-senate-district-1|2027-11-02|general|",
      "officeSlug": "va-virginia-state-senate-district-1",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-11|2026-08-04|primary|democratic",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-11",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-11|2026-08-04|primary|republican",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-11",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-11|2026-11-03|general|",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-11",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-11|2028-06-20|primary|democratic",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-11",
      "date": "2028-06-20",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-11|2028-06-20|primary|republican",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-11",
      "date": "2028-06-20",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-11|2028-11-07|general|",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-11",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-1|2026-08-04|primary|democratic",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-1",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-1|2026-08-04|primary|republican",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-1",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-1|2026-11-03|general|",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-1|2028-06-20|primary|democratic",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-1",
      "date": "2028-06-20",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-1|2028-06-20|primary|republican",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-1",
      "date": "2028-06-20",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-1|2028-11-07|general|",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-1",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-3|2026-08-04|primary|democratic",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-3",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-3|2026-08-04|primary|republican",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-3",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-3|2026-11-03|general|",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-3|2028-06-20|primary|democratic",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-3",
      "date": "2028-06-20",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-3|2028-06-20|primary|republican",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-3",
      "date": "2028-06-20",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-3|2028-11-07|general|",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-7|2026-08-04|primary|democratic",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-7",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-7|2026-08-04|primary|republican",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-7",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-7|2026-11-03|general|",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-7|2028-06-20|primary|democratic",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-7",
      "date": "2028-06-20",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-7|2028-06-20|primary|republican",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-7",
      "date": "2028-06-20",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-u-s-representative-congressional-district-7|2028-11-07|general|",
      "officeSlug": "va-virginia-u-s-representative-congressional-district-7",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-senator-class-1|2030-11-05|general|",
      "officeSlug": "va-virginia-u-s-senator-class-1",
      "date": "2030-11-05",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-senator-class-2|2026-08-04|primary|democratic",
      "officeSlug": "va-virginia-u-s-senator-class-2",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "va-virginia-u-s-senator-class-2|2026-08-04|primary|republican",
      "officeSlug": "va-virginia-u-s-senator-class-2",
      "date": "2026-08-04",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "va-virginia-u-s-senator-class-2|2026-11-03|general|",
      "officeSlug": "va-virginia-u-s-senator-class-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "va-virginia-u-s-senator-class-2|2032-11-02|general|",
      "officeSlug": "va-virginia-u-s-senator-class-2",
      "date": "2032-11-02",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [
    {
      "electionKey": "va-arlington-county-treasurer|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-arlington-county-treasurer|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-arlington-county-treasurer|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-bedford-county-commonwealth-s-attorney|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-bedford-county-commonwealth-s-attorney|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-bedford-county-commonwealth-s-attorney|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-bland-county-commissioner-of-the-revenue|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-bland-county-commissioner-of-the-revenue|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-bland-county-commissioner-of-the-revenue|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-galax-city-sheriff|2025-11-04|general|",
      "opensOn": null,
      "closesOn": "2025-06-17"
    },
    {
      "electionKey": "va-galax-city-sheriff|2029-06-19|primary|democratic",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-galax-city-sheriff|2029-06-19|primary|republican",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-galax-city-sheriff|2029-11-06|general|",
      "opensOn": null,
      "closesOn": "2029-06-20"
    },
    {
      "electionKey": "va-henrico-county-supervisor-brookland|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-henrico-county-supervisor-brookland|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-henrico-county-supervisor-brookland|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-henrico-county-supervisor-fairfield|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-henrico-county-supervisor-fairfield|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-henrico-county-supervisor-fairfield|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-henrico-county-supervisor-three-chopt|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-henrico-county-supervisor-three-chopt|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-henrico-county-supervisor-three-chopt|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-henrico-county-supervisor-tuckahoe|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-henrico-county-supervisor-tuckahoe|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-henrico-county-supervisor-tuckahoe|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-henrico-county-supervisor-varina|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-henrico-county-supervisor-varina|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-henrico-county-supervisor-varina|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-henricopolis-soil-and-water-conservation-district-director|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-richmond-city-council-member-district-1|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-richmond-city-council-member-district-2|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-richmond-city-council-member-district-3|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-richmond-city-council-member-district-4|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-richmond-city-council-member-district-5|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-richmond-city-council-member-district-6|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-richmond-city-council-member-district-7|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-richmond-city-council-member-district-8|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-richmond-city-council-member-district-9|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-richmond-city-mayor|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-virginia-attorney-general|2025-11-04|general|",
      "opensOn": null,
      "closesOn": "2025-06-17"
    },
    {
      "electionKey": "va-virginia-attorney-general|2029-06-19|primary|democratic",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-virginia-attorney-general|2029-06-19|primary|republican",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-virginia-attorney-general|2029-11-06|general|",
      "opensOn": null,
      "closesOn": "2029-06-20"
    },
    {
      "electionKey": "va-virginia-governor|2025-11-04|general|",
      "opensOn": null,
      "closesOn": "2025-06-17"
    },
    {
      "electionKey": "va-virginia-governor|2029-06-19|primary|democratic",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-virginia-governor|2029-06-19|primary|republican",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-virginia-governor|2029-11-06|general|",
      "opensOn": null,
      "closesOn": "2029-06-20"
    },
    {
      "electionKey": "va-virginia-lieutenant-governor|2025-11-04|general|",
      "opensOn": null,
      "closesOn": "2025-06-17"
    },
    {
      "electionKey": "va-virginia-lieutenant-governor|2029-06-19|primary|democratic",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-virginia-lieutenant-governor|2029-06-19|primary|republican",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-virginia-lieutenant-governor|2029-11-06|general|",
      "opensOn": null,
      "closesOn": "2029-06-20"
    },
    {
      "electionKey": "va-virginia-state-house-district-1|2025-11-04|general|",
      "opensOn": null,
      "closesOn": "2025-06-17"
    },
    {
      "electionKey": "va-virginia-state-house-district-1|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-virginia-state-house-district-1|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-virginia-state-house-district-1|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-virginia-state-house-district-1|2029-06-19|primary|democratic",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-virginia-state-house-district-1|2029-06-19|primary|republican",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-virginia-state-house-district-1|2029-11-06|general|",
      "opensOn": null,
      "closesOn": "2029-06-20"
    },
    {
      "electionKey": "va-virginia-state-house-district-20|2025-11-04|general|",
      "opensOn": null,
      "closesOn": "2025-06-17"
    },
    {
      "electionKey": "va-virginia-state-house-district-20|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-virginia-state-house-district-20|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-virginia-state-house-district-20|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-virginia-state-house-district-20|2029-06-19|primary|democratic",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-virginia-state-house-district-20|2029-06-19|primary|republican",
      "opensOn": "2029-03-19",
      "closesOn": "2029-04-05"
    },
    {
      "electionKey": "va-virginia-state-house-district-20|2029-11-06|general|",
      "opensOn": null,
      "closesOn": "2029-06-20"
    },
    {
      "electionKey": "va-virginia-state-senate-district-1|2027-06-15|primary|democratic",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-virginia-state-senate-district-1|2027-06-15|primary|republican",
      "opensOn": "2027-03-15",
      "closesOn": "2027-04-01"
    },
    {
      "electionKey": "va-virginia-state-senate-district-1|2027-11-02|general|",
      "opensOn": null,
      "closesOn": "2027-06-15"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-11|2026-08-04|primary|democratic",
      "opensOn": "2026-05-01",
      "closesOn": "2026-05-26"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-11|2026-08-04|primary|republican",
      "opensOn": "2026-05-01",
      "closesOn": "2026-05-26"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-11|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-04"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-11|2028-06-20|primary|democratic",
      "opensOn": "2028-03-20",
      "closesOn": "2028-04-06"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-11|2028-06-20|primary|republican",
      "opensOn": "2028-03-20",
      "closesOn": "2028-04-06"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-11|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-1|2026-08-04|primary|democratic",
      "opensOn": "2026-05-01",
      "closesOn": "2026-05-26"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-1|2026-08-04|primary|republican",
      "opensOn": "2026-05-01",
      "closesOn": "2026-05-26"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-1|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-04"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-1|2028-06-20|primary|democratic",
      "opensOn": "2028-03-20",
      "closesOn": "2028-04-06"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-1|2028-06-20|primary|republican",
      "opensOn": "2028-03-20",
      "closesOn": "2028-04-06"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-1|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-3|2026-08-04|primary|democratic",
      "opensOn": "2026-05-01",
      "closesOn": "2026-05-26"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-3|2026-08-04|primary|republican",
      "opensOn": "2026-05-01",
      "closesOn": "2026-05-26"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-3|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-04"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-3|2028-06-20|primary|democratic",
      "opensOn": "2028-03-20",
      "closesOn": "2028-04-06"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-3|2028-06-20|primary|republican",
      "opensOn": "2028-03-20",
      "closesOn": "2028-04-06"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-3|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-7|2026-08-04|primary|democratic",
      "opensOn": "2026-05-01",
      "closesOn": "2026-05-26"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-7|2026-08-04|primary|republican",
      "opensOn": "2026-05-01",
      "closesOn": "2026-05-26"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-7|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-04"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-7|2028-06-20|primary|democratic",
      "opensOn": "2028-03-20",
      "closesOn": "2028-04-06"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-7|2028-06-20|primary|republican",
      "opensOn": "2028-03-20",
      "closesOn": "2028-04-06"
    },
    {
      "electionKey": "va-virginia-u-s-representative-congressional-district-7|2028-11-07|general|",
      "opensOn": null,
      "closesOn": "2028-06-20"
    },
    {
      "electionKey": "va-virginia-u-s-senator-class-1|2030-11-05|general|",
      "opensOn": null,
      "closesOn": "2030-06-18"
    },
    {
      "electionKey": "va-virginia-u-s-senator-class-2|2026-08-04|primary|democratic",
      "opensOn": "2026-03-16",
      "closesOn": "2026-04-02"
    },
    {
      "electionKey": "va-virginia-u-s-senator-class-2|2026-08-04|primary|republican",
      "opensOn": "2026-03-16",
      "closesOn": "2026-04-02"
    },
    {
      "electionKey": "va-virginia-u-s-senator-class-2|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-06-16"
    },
    {
      "electionKey": "va-virginia-u-s-senator-class-2|2032-11-02|general|",
      "opensOn": null,
      "closesOn": "2032-06-15"
    }
  ],
  "officeholders": [
    {
      "key": "va-virginia-attorney-general|openstates:ocd-person/7ef2fdd9-b55d-4ab4-83ea-17c47c2e5227|",
      "officeSlug": "va-virginia-attorney-general",
      "personKey": "openstates:ocd-person/7ef2fdd9-b55d-4ab4-83ea-17c47c2e5227",
      "seatLabel": null,
      "seatUpNext": null,
      "until": null
    },
    {
      "key": "va-virginia-governor|openstates:ocd-person/30e93a95-5457-4263-96f9-2ea38017a253|",
      "officeSlug": "va-virginia-governor",
      "personKey": "openstates:ocd-person/30e93a95-5457-4263-96f9-2ea38017a253",
      "seatLabel": null,
      "seatUpNext": null,
      "until": null
    },
    {
      "key": "va-virginia-lieutenant-governor|openstates:ocd-person/2ae6c10e-e6d0-4033-927f-0b067b2ba0fc|",
      "officeSlug": "va-virginia-lieutenant-governor",
      "personKey": "openstates:ocd-person/2ae6c10e-e6d0-4033-927f-0b067b2ba0fc",
      "seatLabel": null,
      "seatUpNext": null,
      "until": null
    },
    {
      "key": "va-virginia-state-house-district-1|openstates:ocd-person/c10414ad-5251-4fba-8ad9-a541311f2b9f|",
      "officeSlug": "va-virginia-state-house-district-1",
      "personKey": "openstates:ocd-person/c10414ad-5251-4fba-8ad9-a541311f2b9f",
      "seatLabel": null,
      "seatUpNext": true,
      "until": null
    }
  ]
};
