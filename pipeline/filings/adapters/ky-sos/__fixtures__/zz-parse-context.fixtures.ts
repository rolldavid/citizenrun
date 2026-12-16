// The Kentucky rows the adapter and contest-map tests place filings against: jurisdictions, districts,
// offices and elections from the in-process expansion of data/templates/ky/ over the units the
// expansion test saves (pipeline/stages/pilots/__fixtures__/ky/, expanded as of 2026-01-15), with today
// the run date of the saved list. The state's stage 4 outputs did not exist yet when the fixture was made.
import type { ParseContext } from '../../../types.ts';

export const kySosParseContext: ParseContext = {
  "state": "KY",
  "today": "2026-11-29",
  "checkedAt": "2026-11-29T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:105400",
      "kind": "city",
      "name": "Kingsley city",
      "parentKey": null
    },
    {
      "key": "census:116666",
      "kind": "school_district",
      "name": "Boyle County School District",
      "parentKey": null
    },
    {
      "key": "census:116667",
      "kind": "school_district",
      "name": "Danville Independent School District",
      "parentKey": null
    },
    {
      "key": "census:127567",
      "kind": "county",
      "name": "Warren County",
      "parentKey": null
    },
    {
      "key": "census:148996",
      "kind": "special_district",
      "name": "Henderson County Conservation District",
      "parentKey": null
    },
    {
      "key": "census:149006",
      "kind": "special_district",
      "name": "Jefferson County Soil Conservation District",
      "parentKey": null
    },
    {
      "key": "census:165733",
      "kind": "county",
      "name": "Adair County",
      "parentKey": null
    },
    {
      "key": "census:165766",
      "kind": "county",
      "name": "Laurel County",
      "parentKey": null
    },
    {
      "key": "census:165770",
      "kind": "county",
      "name": "McCracken County",
      "parentKey": null
    },
    {
      "key": "census:165784",
      "kind": "county",
      "name": "Pike County",
      "parentKey": null
    },
    {
      "key": "census:165831",
      "kind": "city",
      "name": "Lexington-Fayette urban county",
      "parentKey": null
    },
    {
      "key": "census:165865",
      "kind": "city",
      "name": "Jeffersontown city",
      "parentKey": null
    },
    {
      "key": "census:165866",
      "kind": "city",
      "name": "Louisville/Jefferson County metro government",
      "parentKey": null
    },
    {
      "key": "census:179668",
      "kind": "school_district",
      "name": "Jefferson County School District",
      "parentKey": null
    },
    {
      "key": "census:185607",
      "kind": "county",
      "name": "Robertson County",
      "parentKey": null
    },
    {
      "key": "census:190349",
      "kind": "county",
      "name": "Kenton County",
      "parentKey": null
    },
    {
      "key": "census:203224",
      "kind": "school_district",
      "name": "Anchorage Independent School District",
      "parentKey": null
    },
    {
      "key": "state:KY",
      "kind": "state",
      "name": "Kentucky",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "county_approx:census:148996",
      "jurisdictionKey": "census:148996",
      "name": "Henderson County Conservation District"
    },
    {
      "key": "county_approx:census:149006",
      "jurisdictionKey": "census:149006",
      "name": "Jefferson County Soil Conservation District"
    },
    {
      "key": "county_union:KY:ca-circuit-1",
      "jurisdictionKey": "state:KY",
      "name": "First Judicial Circuit"
    },
    {
      "key": "county_union:KY:ca-circuit-16",
      "jurisdictionKey": "state:KY",
      "name": "Sixteenth Judicial Circuit"
    },
    {
      "key": "county_union:KY:ca-circuit-18",
      "jurisdictionKey": "state:KY",
      "name": "Eighteenth Judicial Circuit"
    },
    {
      "key": "county_union:KY:ca-circuit-2",
      "jurisdictionKey": "state:KY",
      "name": "Second Judicial Circuit"
    },
    {
      "key": "county_union:KY:ca-circuit-27",
      "jurisdictionKey": "state:KY",
      "name": "Twenty-seventh Judicial Circuit"
    },
    {
      "key": "county_union:KY:ca-circuit-29",
      "jurisdictionKey": "state:KY",
      "name": "Twenty-ninth Judicial Circuit"
    },
    {
      "key": "county_union:KY:ca-circuit-30",
      "jurisdictionKey": "state:KY",
      "name": "Thirtieth Judicial Circuit"
    },
    {
      "key": "county_union:KY:ca-circuit-35",
      "jurisdictionKey": "state:KY",
      "name": "Thirty-fifth Judicial Circuit"
    },
    {
      "key": "county_union:KY:ca-circuit-51",
      "jurisdictionKey": "state:KY",
      "name": "Fifty-first Judicial Circuit"
    },
    {
      "key": "county_union:KY:ca-circuit-8",
      "jurisdictionKey": "state:KY",
      "name": "Eighth Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-circuit-1",
      "jurisdictionKey": "state:KY",
      "name": "First Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-circuit-16",
      "jurisdictionKey": "state:KY",
      "name": "Sixteenth Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-circuit-18",
      "jurisdictionKey": "state:KY",
      "name": "Eighteenth Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-circuit-2",
      "jurisdictionKey": "state:KY",
      "name": "Second Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-circuit-27",
      "jurisdictionKey": "state:KY",
      "name": "Twenty-seventh Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-circuit-29",
      "jurisdictionKey": "state:KY",
      "name": "Twenty-ninth Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-circuit-30",
      "jurisdictionKey": "state:KY",
      "name": "Thirtieth Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-circuit-35",
      "jurisdictionKey": "state:KY",
      "name": "Thirty-fifth Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-circuit-51",
      "jurisdictionKey": "state:KY",
      "name": "Fifty-first Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-circuit-8",
      "jurisdictionKey": "state:KY",
      "name": "Eighth Judicial Circuit"
    },
    {
      "key": "county_union:KY:court-district-1",
      "jurisdictionKey": "state:KY",
      "name": "First Judicial District"
    },
    {
      "key": "county_union:KY:court-district-16",
      "jurisdictionKey": "state:KY",
      "name": "Sixteenth Judicial District"
    },
    {
      "key": "county_union:KY:court-district-18",
      "jurisdictionKey": "state:KY",
      "name": "Eighteenth Judicial District"
    },
    {
      "key": "county_union:KY:court-district-2",
      "jurisdictionKey": "state:KY",
      "name": "Second Judicial District"
    },
    {
      "key": "county_union:KY:court-district-27",
      "jurisdictionKey": "state:KY",
      "name": "Twenty-seventh Judicial District"
    },
    {
      "key": "county_union:KY:court-district-29",
      "jurisdictionKey": "state:KY",
      "name": "Twenty-ninth Judicial District"
    },
    {
      "key": "county_union:KY:court-district-30",
      "jurisdictionKey": "state:KY",
      "name": "Thirtieth Judicial District"
    },
    {
      "key": "county_union:KY:court-district-35",
      "jurisdictionKey": "state:KY",
      "name": "Thirty-fifth Judicial District"
    },
    {
      "key": "county_union:KY:court-district-51",
      "jurisdictionKey": "state:KY",
      "name": "Fifty-first Judicial District"
    },
    {
      "key": "county_union:KY:court-district-8",
      "jurisdictionKey": "state:KY",
      "name": "Eighth Judicial District"
    },
    {
      "key": "county_union:KY:court-supreme-district-1",
      "jurisdictionKey": "state:KY",
      "name": "Supreme Court District 1"
    },
    {
      "key": "county_union:KY:court-supreme-district-2",
      "jurisdictionKey": "state:KY",
      "name": "Supreme Court District 2"
    },
    {
      "key": "county_union:KY:court-supreme-district-3",
      "jurisdictionKey": "state:KY",
      "name": "Supreme Court District 3"
    },
    {
      "key": "county_union:KY:court-supreme-district-4",
      "jurisdictionKey": "state:KY",
      "name": "Supreme Court District 4"
    },
    {
      "key": "county_union:KY:court-supreme-district-6",
      "jurisdictionKey": "state:KY",
      "name": "Supreme Court District 6"
    },
    {
      "key": "county_union:KY:court-supreme-district-7",
      "jurisdictionKey": "state:KY",
      "name": "Supreme Court District 7"
    },
    {
      "key": "parent_fallback:census:116666:division-1",
      "jurisdictionKey": "census:116666",
      "name": "Boyle County School District Division 1"
    },
    {
      "key": "parent_fallback:census:116666:division-2",
      "jurisdictionKey": "census:116666",
      "name": "Boyle County School District Division 2"
    },
    {
      "key": "parent_fallback:census:116666:division-3",
      "jurisdictionKey": "census:116666",
      "name": "Boyle County School District Division 3"
    },
    {
      "key": "parent_fallback:census:116666:division-4",
      "jurisdictionKey": "census:116666",
      "name": "Boyle County School District Division 4"
    },
    {
      "key": "parent_fallback:census:116666:division-5",
      "jurisdictionKey": "census:116666",
      "name": "Boyle County School District Division 5"
    },
    {
      "key": "parent_fallback:census:165770:district-1",
      "jurisdictionKey": "census:165770",
      "name": "McCracken County District 1"
    },
    {
      "key": "parent_fallback:census:165770:district-2",
      "jurisdictionKey": "census:165770",
      "name": "McCracken County District 2"
    },
    {
      "key": "parent_fallback:census:165770:district-3",
      "jurisdictionKey": "census:165770",
      "name": "McCracken County District 3"
    },
    {
      "key": "parent_fallback:census:165784:district-1",
      "jurisdictionKey": "census:165784",
      "name": "Pike County District 1"
    },
    {
      "key": "parent_fallback:census:165784:district-2",
      "jurisdictionKey": "census:165784",
      "name": "Pike County District 2"
    },
    {
      "key": "parent_fallback:census:165784:district-3",
      "jurisdictionKey": "census:165784",
      "name": "Pike County District 3"
    },
    {
      "key": "parent_fallback:census:165831:district-1",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 1"
    },
    {
      "key": "parent_fallback:census:165831:district-10",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 10"
    },
    {
      "key": "parent_fallback:census:165831:district-11",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 11"
    },
    {
      "key": "parent_fallback:census:165831:district-12",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 12"
    },
    {
      "key": "parent_fallback:census:165831:district-2",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 2"
    },
    {
      "key": "parent_fallback:census:165831:district-3",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 3"
    },
    {
      "key": "parent_fallback:census:165831:district-4",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 4"
    },
    {
      "key": "parent_fallback:census:165831:district-5",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 5"
    },
    {
      "key": "parent_fallback:census:165831:district-6",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 6"
    },
    {
      "key": "parent_fallback:census:165831:district-7",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 7"
    },
    {
      "key": "parent_fallback:census:165831:district-8",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 8"
    },
    {
      "key": "parent_fallback:census:165831:district-9",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county District 9"
    },
    {
      "key": "parent_fallback:census:165866:district-1",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 1"
    },
    {
      "key": "parent_fallback:census:165866:district-10",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 10"
    },
    {
      "key": "parent_fallback:census:165866:district-11",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 11"
    },
    {
      "key": "parent_fallback:census:165866:district-12",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 12"
    },
    {
      "key": "parent_fallback:census:165866:district-13",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 13"
    },
    {
      "key": "parent_fallback:census:165866:district-14",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 14"
    },
    {
      "key": "parent_fallback:census:165866:district-15",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 15"
    },
    {
      "key": "parent_fallback:census:165866:district-16",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 16"
    },
    {
      "key": "parent_fallback:census:165866:district-17",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 17"
    },
    {
      "key": "parent_fallback:census:165866:district-18",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 18"
    },
    {
      "key": "parent_fallback:census:165866:district-19",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 19"
    },
    {
      "key": "parent_fallback:census:165866:district-2",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 2"
    },
    {
      "key": "parent_fallback:census:165866:district-20",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 20"
    },
    {
      "key": "parent_fallback:census:165866:district-21",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 21"
    },
    {
      "key": "parent_fallback:census:165866:district-22",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 22"
    },
    {
      "key": "parent_fallback:census:165866:district-23",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 23"
    },
    {
      "key": "parent_fallback:census:165866:district-24",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 24"
    },
    {
      "key": "parent_fallback:census:165866:district-25",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 25"
    },
    {
      "key": "parent_fallback:census:165866:district-26",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 26"
    },
    {
      "key": "parent_fallback:census:165866:district-3",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 3"
    },
    {
      "key": "parent_fallback:census:165866:district-4",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 4"
    },
    {
      "key": "parent_fallback:census:165866:district-5",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 5"
    },
    {
      "key": "parent_fallback:census:165866:district-6",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 6"
    },
    {
      "key": "parent_fallback:census:165866:district-7",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 7"
    },
    {
      "key": "parent_fallback:census:165866:district-8",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 8"
    },
    {
      "key": "parent_fallback:census:165866:district-9",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government District 9"
    },
    {
      "key": "parent_fallback:census:179668:division-1",
      "jurisdictionKey": "census:179668",
      "name": "Jefferson County School District Division 1"
    },
    {
      "key": "parent_fallback:census:179668:division-2",
      "jurisdictionKey": "census:179668",
      "name": "Jefferson County School District Division 2"
    },
    {
      "key": "parent_fallback:census:179668:division-3",
      "jurisdictionKey": "census:179668",
      "name": "Jefferson County School District Division 3"
    },
    {
      "key": "parent_fallback:census:179668:division-4",
      "jurisdictionKey": "census:179668",
      "name": "Jefferson County School District Division 4"
    },
    {
      "key": "parent_fallback:census:179668:division-5",
      "jurisdictionKey": "census:179668",
      "name": "Jefferson County School District Division 5"
    },
    {
      "key": "parent_fallback:census:190349:district-1",
      "jurisdictionKey": "census:190349",
      "name": "Kenton County District 1"
    },
    {
      "key": "parent_fallback:census:190349:district-2",
      "jurisdictionKey": "census:190349",
      "name": "Kenton County District 2"
    },
    {
      "key": "parent_fallback:census:190349:district-3",
      "jurisdictionKey": "census:190349",
      "name": "Kenton County District 3"
    },
    {
      "key": "tiger:concity:2148003",
      "jurisdictionKey": "census:165866",
      "name": "Louisville/Jefferson County metro government"
    },
    {
      "key": "tiger:county:21001",
      "jurisdictionKey": "census:165733",
      "name": "Adair County"
    },
    {
      "key": "tiger:county:21117",
      "jurisdictionKey": "census:190349",
      "name": "Kenton County"
    },
    {
      "key": "tiger:county:21125",
      "jurisdictionKey": "census:165766",
      "name": "Laurel County"
    },
    {
      "key": "tiger:county:21145",
      "jurisdictionKey": "census:165770",
      "name": "McCracken County"
    },
    {
      "key": "tiger:county:21195",
      "jurisdictionKey": "census:165784",
      "name": "Pike County"
    },
    {
      "key": "tiger:county:21201",
      "jurisdictionKey": "census:185607",
      "name": "Robertson County"
    },
    {
      "key": "tiger:county:21227",
      "jurisdictionKey": "census:127567",
      "name": "Warren County"
    },
    {
      "key": "tiger:elsd:2100090",
      "jurisdictionKey": "census:203224",
      "name": "Anchorage Independent School District"
    },
    {
      "key": "tiger:place:2140222",
      "jurisdictionKey": "census:165865",
      "name": "Jeffersontown city"
    },
    {
      "key": "tiger:place:2142598",
      "jurisdictionKey": "census:105400",
      "name": "Kingsley city"
    },
    {
      "key": "tiger:place:2146027",
      "jurisdictionKey": "census:165831",
      "name": "Lexington-Fayette urban county"
    },
    {
      "key": "tiger:state:21",
      "jurisdictionKey": "state:KY",
      "name": "Kentucky"
    },
    {
      "key": "tiger:unsd:2101440",
      "jurisdictionKey": "census:116667",
      "name": "Danville Independent School District"
    }
  ],
  "offices": [
    {
      "slug": "ky-adair-county-attorney",
      "title": "Adair County Attorney",
      "jurisdictionKey": "census:165733",
      "districtKey": "tiger:county:21001",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-adair-county-circuit-court-clerk",
      "title": "Adair County Circuit Court Clerk",
      "jurisdictionKey": "census:165733",
      "districtKey": "tiger:county:21001",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-adair-county-clerk",
      "title": "Adair County Clerk",
      "jurisdictionKey": "census:165733",
      "districtKey": "tiger:county:21001",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-adair-county-coroner",
      "title": "Adair County Coroner",
      "jurisdictionKey": "census:165733",
      "districtKey": "tiger:county:21001",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-adair-county-jailer",
      "title": "Adair County Jailer",
      "jurisdictionKey": "census:165733",
      "districtKey": "tiger:county:21001",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-adair-county-judge-executive",
      "title": "Adair County Judge/Executive",
      "jurisdictionKey": "census:165733",
      "districtKey": "tiger:county:21001",
      "officeTypeId": "county-executive",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-adair-county-magistrate",
      "title": "Adair County Magistrate",
      "jurisdictionKey": "census:165733",
      "districtKey": "tiger:county:21001",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "ky-adair-county-property-valuation-administrator",
      "title": "Adair County Property Valuation Administrator",
      "jurisdictionKey": "census:165733",
      "districtKey": "tiger:county:21001",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-adair-county-sheriff",
      "title": "Adair County Sheriff",
      "jurisdictionKey": "census:165733",
      "districtKey": "tiger:county:21001",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-adair-county-surveyor",
      "title": "Adair County Surveyor",
      "jurisdictionKey": "census:165733",
      "districtKey": "tiger:county:21001",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-anchorage-independent-school-district-board-of-education",
      "title": "Anchorage Independent School District Board of Education",
      "jurisdictionKey": "census:203224",
      "districtKey": "tiger:elsd:2100090",
      "officeTypeId": "school-board",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "ky-attorney-general-of-kentucky",
      "title": "Attorney General of Kentucky",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-auditor-of-public-accounts-of-kentucky",
      "title": "Auditor of Public Accounts of Kentucky",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-boyle-county-school-district-board-of-education-member-division-1",
      "title": "Boyle County School District Board of Education Member, Division 1",
      "jurisdictionKey": "census:116666",
      "districtKey": "parent_fallback:census:116666:division-1",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-boyle-county-school-district-board-of-education-member-division-2",
      "title": "Boyle County School District Board of Education Member, Division 2",
      "jurisdictionKey": "census:116666",
      "districtKey": "parent_fallback:census:116666:division-2",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-boyle-county-school-district-board-of-education-member-division-3",
      "title": "Boyle County School District Board of Education Member, Division 3",
      "jurisdictionKey": "census:116666",
      "districtKey": "parent_fallback:census:116666:division-3",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-boyle-county-school-district-board-of-education-member-division-4",
      "title": "Boyle County School District Board of Education Member, Division 4",
      "jurisdictionKey": "census:116666",
      "districtKey": "parent_fallback:census:116666:division-4",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-boyle-county-school-district-board-of-education-member-division-5",
      "title": "Boyle County School District Board of Education Member, Division 5",
      "jurisdictionKey": "census:116666",
      "districtKey": "parent_fallback:census:116666:division-5",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-commissioner-of-agriculture-of-kentucky",
      "title": "Commissioner of Agriculture of Kentucky",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-danville-independent-school-district-board-of-education",
      "title": "Danville Independent School District Board of Education",
      "jurisdictionKey": "census:116667",
      "districtKey": "tiger:unsd:2101440",
      "officeTypeId": "school-board",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "ky-governor-of-kentucky",
      "title": "Governor of Kentucky",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-henderson-county-conservation-district-board-of-supervisors",
      "title": "Henderson County Conservation District Board of Supervisors",
      "jurisdictionKey": "census:148996",
      "districtKey": "county_approx:census:148996",
      "officeTypeId": "soil-water-conservation-board",
      "seats": 7,
      "placeholder": false
    },
    {
      "slug": "ky-jefferson-county-school-district-board-of-education-member-division-1",
      "title": "Jefferson County School District Board of Education Member, Division 1",
      "jurisdictionKey": "census:179668",
      "districtKey": "parent_fallback:census:179668:division-1",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-jefferson-county-school-district-board-of-education-member-division-2",
      "title": "Jefferson County School District Board of Education Member, Division 2",
      "jurisdictionKey": "census:179668",
      "districtKey": "parent_fallback:census:179668:division-2",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-jefferson-county-school-district-board-of-education-member-division-3",
      "title": "Jefferson County School District Board of Education Member, Division 3",
      "jurisdictionKey": "census:179668",
      "districtKey": "parent_fallback:census:179668:division-3",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-jefferson-county-school-district-board-of-education-member-division-4",
      "title": "Jefferson County School District Board of Education Member, Division 4",
      "jurisdictionKey": "census:179668",
      "districtKey": "parent_fallback:census:179668:division-4",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-jefferson-county-school-district-board-of-education-member-division-5",
      "title": "Jefferson County School District Board of Education Member, Division 5",
      "jurisdictionKey": "census:179668",
      "districtKey": "parent_fallback:census:179668:division-5",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-jefferson-county-soil-conservation-district-board-of-supervisors",
      "title": "Jefferson County Soil Conservation District Board of Supervisors",
      "jurisdictionKey": "census:149006",
      "districtKey": "county_approx:census:149006",
      "officeTypeId": "soil-water-conservation-board",
      "seats": 7,
      "placeholder": false
    },
    {
      "slug": "ky-jeffersontown-city-city-legislative-body",
      "title": "Jeffersontown city City Legislative Body",
      "jurisdictionKey": "census:165865",
      "districtKey": "tiger:place:2140222",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "ky-jeffersontown-city-mayor",
      "title": "Jeffersontown city Mayor",
      "jurisdictionKey": "census:165865",
      "districtKey": "tiger:place:2140222",
      "officeTypeId": "mayor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-judge-of-the-court-of-appeals-of-kentucky-first-appellate-district",
      "title": "Judge of the Court of Appeals of Kentucky, First Appellate District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-1",
      "officeTypeId": "state-appellate-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-judge-of-the-court-of-appeals-of-kentucky-fourth-appellate-district",
      "title": "Judge of the Court of Appeals of Kentucky, Fourth Appellate District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-4",
      "officeTypeId": "state-appellate-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-judge-of-the-court-of-appeals-of-kentucky-second-appellate-district",
      "title": "Judge of the Court of Appeals of Kentucky, Second Appellate District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-2",
      "officeTypeId": "state-appellate-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-judge-of-the-court-of-appeals-of-kentucky-seventh-appellate-district",
      "title": "Judge of the Court of Appeals of Kentucky, Seventh Appellate District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-7",
      "officeTypeId": "state-appellate-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-judge-of-the-court-of-appeals-of-kentucky-sixth-appellate-district",
      "title": "Judge of the Court of Appeals of Kentucky, Sixth Appellate District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-6",
      "officeTypeId": "state-appellate-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-judge-of-the-court-of-appeals-of-kentucky-third-appellate-district",
      "title": "Judge of the Court of Appeals of Kentucky, Third Appellate District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-3",
      "officeTypeId": "state-appellate-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-justice-of-the-supreme-court-of-kentucky-first-supreme-court-district",
      "title": "Justice of the Supreme Court of Kentucky, First Supreme Court District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-1",
      "officeTypeId": "state-appellate-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-justice-of-the-supreme-court-of-kentucky-fourth-supreme-court-district",
      "title": "Justice of the Supreme Court of Kentucky, Fourth Supreme Court District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-4",
      "officeTypeId": "state-appellate-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-justice-of-the-supreme-court-of-kentucky-second-supreme-court-district",
      "title": "Justice of the Supreme Court of Kentucky, Second Supreme Court District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-2",
      "officeTypeId": "state-appellate-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-justice-of-the-supreme-court-of-kentucky-seventh-supreme-court-district",
      "title": "Justice of the Supreme Court of Kentucky, Seventh Supreme Court District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-7",
      "officeTypeId": "state-appellate-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-justice-of-the-supreme-court-of-kentucky-sixth-supreme-court-district",
      "title": "Justice of the Supreme Court of Kentucky, Sixth Supreme Court District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-6",
      "officeTypeId": "state-appellate-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-justice-of-the-supreme-court-of-kentucky-third-supreme-court-district",
      "title": "Justice of the Supreme Court of Kentucky, Third Supreme Court District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-supreme-district-3",
      "officeTypeId": "state-appellate-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-attorney",
      "title": "Kenton County Attorney",
      "jurisdictionKey": "census:190349",
      "districtKey": "tiger:county:21117",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-circuit-court-clerk",
      "title": "Kenton County Circuit Court Clerk",
      "jurisdictionKey": "census:190349",
      "districtKey": "tiger:county:21117",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-clerk",
      "title": "Kenton County Clerk",
      "jurisdictionKey": "census:190349",
      "districtKey": "tiger:county:21117",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-commissioner-district-1",
      "title": "Kenton County Commissioner, District 1",
      "jurisdictionKey": "census:190349",
      "districtKey": "parent_fallback:census:190349:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-commissioner-district-2",
      "title": "Kenton County Commissioner, District 2",
      "jurisdictionKey": "census:190349",
      "districtKey": "parent_fallback:census:190349:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-commissioner-district-3",
      "title": "Kenton County Commissioner, District 3",
      "jurisdictionKey": "census:190349",
      "districtKey": "parent_fallback:census:190349:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-coroner",
      "title": "Kenton County Coroner",
      "jurisdictionKey": "census:190349",
      "districtKey": "tiger:county:21117",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-jailer",
      "title": "Kenton County Jailer",
      "jurisdictionKey": "census:190349",
      "districtKey": "tiger:county:21117",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-judge-executive",
      "title": "Kenton County Judge/Executive",
      "jurisdictionKey": "census:190349",
      "districtKey": "tiger:county:21117",
      "officeTypeId": "county-executive",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-property-valuation-administrator",
      "title": "Kenton County Property Valuation Administrator",
      "jurisdictionKey": "census:190349",
      "districtKey": "tiger:county:21117",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-sheriff",
      "title": "Kenton County Sheriff",
      "jurisdictionKey": "census:190349",
      "districtKey": "tiger:county:21117",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kenton-county-surveyor",
      "title": "Kenton County Surveyor",
      "jurisdictionKey": "census:190349",
      "districtKey": "tiger:county:21117",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-circuit-judge-eighteenth-judicial-circuit",
      "title": "Circuit Judge, Eighteenth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-circuit-18",
      "officeTypeId": "trial-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-circuit-judge-eighth-judicial-circuit",
      "title": "Circuit Judge, Eighth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-circuit-8",
      "officeTypeId": "trial-judge",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-circuit-judge-fifty-first-judicial-circuit",
      "title": "Circuit Judge, Fifty-first Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-circuit-51",
      "officeTypeId": "trial-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-circuit-judge-first-judicial-circuit",
      "title": "Circuit Judge, First Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-circuit-1",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-circuit-judge-second-judicial-circuit",
      "title": "Circuit Judge, Second Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-circuit-2",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-circuit-judge-sixteenth-judicial-circuit",
      "title": "Circuit Judge, Sixteenth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-circuit-16",
      "officeTypeId": "trial-judge",
      "seats": 6,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-circuit-judge-thirtieth-judicial-circuit",
      "title": "Circuit Judge, Thirtieth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-circuit-30",
      "officeTypeId": "trial-judge",
      "seats": 23,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-circuit-judge-thirty-fifth-judicial-circuit",
      "title": "Circuit Judge, Thirty-fifth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-circuit-35",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-circuit-judge-twenty-ninth-judicial-circuit",
      "title": "Circuit Judge, Twenty-ninth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-circuit-29",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-circuit-judge-twenty-seventh-judicial-circuit",
      "title": "Circuit Judge, Twenty-seventh Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-circuit-27",
      "officeTypeId": "trial-judge",
      "seats": 4,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-commonwealth-s-attorney-eighteenth-judicial-circuit",
      "title": "Commonwealth's Attorney, Eighteenth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:ca-circuit-18",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-commonwealth-s-attorney-eighth-judicial-circuit",
      "title": "Commonwealth's Attorney, Eighth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:ca-circuit-8",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-commonwealth-s-attorney-fifty-first-judicial-circuit",
      "title": "Commonwealth's Attorney, Fifty-first Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:ca-circuit-51",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-commonwealth-s-attorney-first-judicial-circuit",
      "title": "Commonwealth's Attorney, First Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:ca-circuit-1",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-commonwealth-s-attorney-second-judicial-circuit",
      "title": "Commonwealth's Attorney, Second Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:ca-circuit-2",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-commonwealth-s-attorney-sixteenth-judicial-circuit",
      "title": "Commonwealth's Attorney, Sixteenth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:ca-circuit-16",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-commonwealth-s-attorney-thirtieth-judicial-circuit",
      "title": "Commonwealth's Attorney, Thirtieth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:ca-circuit-30",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-commonwealth-s-attorney-thirty-fifth-judicial-circuit",
      "title": "Commonwealth's Attorney, Thirty-fifth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:ca-circuit-35",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-commonwealth-s-attorney-twenty-ninth-judicial-circuit",
      "title": "Commonwealth's Attorney, Twenty-ninth Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:ca-circuit-29",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-commonwealth-s-attorney-twenty-seventh-judicial-circuit",
      "title": "Commonwealth's Attorney, Twenty-seventh Judicial Circuit",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:ca-circuit-27",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-county-employees-retirement-system-board-of-trustees-elected-members",
      "title": "County Employees Retirement System Board of Trustees, elected members",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "pension-board",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-district-judge-eighteenth-judicial-district",
      "title": "District Judge, Eighteenth Judicial District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-district-18",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-district-judge-eighth-judicial-district",
      "title": "District Judge, Eighth Judicial District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-district-8",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-district-judge-fifty-first-judicial-district",
      "title": "District Judge, Fifty-first Judicial District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-district-51",
      "officeTypeId": "trial-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-district-judge-first-judicial-district",
      "title": "District Judge, First Judicial District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-district-1",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-district-judge-second-judicial-district",
      "title": "District Judge, Second Judicial District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-district-2",
      "officeTypeId": "trial-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-district-judge-sixteenth-judicial-district",
      "title": "District Judge, Sixteenth Judicial District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-district-16",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-district-judge-thirtieth-judicial-district",
      "title": "District Judge, Thirtieth Judicial District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-district-30",
      "officeTypeId": "trial-judge",
      "seats": 17,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-district-judge-thirty-fifth-judicial-district",
      "title": "District Judge, Thirty-fifth Judicial District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-district-35",
      "officeTypeId": "trial-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-district-judge-twenty-ninth-judicial-district",
      "title": "District Judge, Twenty-ninth Judicial District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-district-29",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-district-judge-twenty-seventh-judicial-district",
      "title": "District Judge, Twenty-seventh Judicial District",
      "jurisdictionKey": "state:KY",
      "districtKey": "county_union:KY:court-district-27",
      "officeTypeId": "trial-judge",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "ky-kentucky-retirement-systems-board-of-trustees-elected-members",
      "title": "Kentucky Retirement Systems Board of Trustees, elected members",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "pension-board",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "ky-kingsley-city-city-legislative-body",
      "title": "Kingsley city City Legislative Body",
      "jurisdictionKey": "census:105400",
      "districtKey": "tiger:place:2142598",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "ky-kingsley-city-mayor",
      "title": "Kingsley city Mayor",
      "jurisdictionKey": "census:105400",
      "districtKey": "tiger:place:2142598",
      "officeTypeId": "mayor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-laurel-county-attorney",
      "title": "Laurel County Attorney",
      "jurisdictionKey": "census:165766",
      "districtKey": "tiger:county:21125",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-laurel-county-circuit-court-clerk",
      "title": "Laurel County Circuit Court Clerk",
      "jurisdictionKey": "census:165766",
      "districtKey": "tiger:county:21125",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-laurel-county-clerk",
      "title": "Laurel County Clerk",
      "jurisdictionKey": "census:165766",
      "districtKey": "tiger:county:21125",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-laurel-county-coroner",
      "title": "Laurel County Coroner",
      "jurisdictionKey": "census:165766",
      "districtKey": "tiger:county:21125",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-laurel-county-jailer",
      "title": "Laurel County Jailer",
      "jurisdictionKey": "census:165766",
      "districtKey": "tiger:county:21125",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-laurel-county-judge-executive",
      "title": "Laurel County Judge/Executive",
      "jurisdictionKey": "census:165766",
      "districtKey": "tiger:county:21125",
      "officeTypeId": "county-executive",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-laurel-county-magistrate",
      "title": "Laurel County Magistrate",
      "jurisdictionKey": "census:165766",
      "districtKey": "tiger:county:21125",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "ky-laurel-county-property-valuation-administrator",
      "title": "Laurel County Property Valuation Administrator",
      "jurisdictionKey": "census:165766",
      "districtKey": "tiger:county:21125",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-laurel-county-sheriff",
      "title": "Laurel County Sheriff",
      "jurisdictionKey": "census:165766",
      "districtKey": "tiger:county:21125",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-laurel-county-surveyor",
      "title": "Laurel County Surveyor",
      "jurisdictionKey": "census:165766",
      "districtKey": "tiger:county:21125",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-at-large",
      "title": "Lexington-Fayette urban county Council Member At-Large",
      "jurisdictionKey": "census:165831",
      "districtKey": "tiger:place:2146027",
      "officeTypeId": "city-council",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-1",
      "title": "Lexington-Fayette urban county Council Member, District 1",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-1",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-10",
      "title": "Lexington-Fayette urban county Council Member, District 10",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-10",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-11",
      "title": "Lexington-Fayette urban county Council Member, District 11",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-11",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-12",
      "title": "Lexington-Fayette urban county Council Member, District 12",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-12",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-2",
      "title": "Lexington-Fayette urban county Council Member, District 2",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-2",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-3",
      "title": "Lexington-Fayette urban county Council Member, District 3",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-3",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-4",
      "title": "Lexington-Fayette urban county Council Member, District 4",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-4",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-5",
      "title": "Lexington-Fayette urban county Council Member, District 5",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-5",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-6",
      "title": "Lexington-Fayette urban county Council Member, District 6",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-6",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-7",
      "title": "Lexington-Fayette urban county Council Member, District 7",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-7",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-8",
      "title": "Lexington-Fayette urban county Council Member, District 8",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-8",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-council-member-district-9",
      "title": "Lexington-Fayette urban county Council Member, District 9",
      "jurisdictionKey": "census:165831",
      "districtKey": "parent_fallback:census:165831:district-9",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-fayette-county-attorney",
      "title": "Fayette County Attorney",
      "jurisdictionKey": "census:165831",
      "districtKey": "tiger:place:2146027",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-fayette-county-circuit-court-clerk",
      "title": "Fayette County Circuit Court Clerk",
      "jurisdictionKey": "census:165831",
      "districtKey": "tiger:place:2146027",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-fayette-county-clerk",
      "title": "Fayette County Clerk",
      "jurisdictionKey": "census:165831",
      "districtKey": "tiger:place:2146027",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-fayette-county-coroner",
      "title": "Fayette County Coroner",
      "jurisdictionKey": "census:165831",
      "districtKey": "tiger:place:2146027",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-fayette-county-property-valuation-administrator",
      "title": "Fayette County Property Valuation Administrator",
      "jurisdictionKey": "census:165831",
      "districtKey": "tiger:place:2146027",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-fayette-county-sheriff",
      "title": "Fayette County Sheriff",
      "jurisdictionKey": "census:165831",
      "districtKey": "tiger:place:2146027",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-fayette-county-surveyor",
      "title": "Fayette County Surveyor",
      "jurisdictionKey": "census:165831",
      "districtKey": "tiger:place:2146027",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-lexington-fayette-urban-county-mayor",
      "title": "Lexington-Fayette urban county Mayor",
      "jurisdictionKey": "census:165831",
      "districtKey": "tiger:place:2146027",
      "officeTypeId": "mayor",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "ky-lieutenant-governor-of-kentucky",
      "title": "Lieutenant Governor of Kentucky",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-1",
      "title": "Louisville/Jefferson County metro government Council Member, District 1",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-1",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-10",
      "title": "Louisville/Jefferson County metro government Council Member, District 10",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-10",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-11",
      "title": "Louisville/Jefferson County metro government Council Member, District 11",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-11",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-12",
      "title": "Louisville/Jefferson County metro government Council Member, District 12",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-12",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-13",
      "title": "Louisville/Jefferson County metro government Council Member, District 13",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-13",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-14",
      "title": "Louisville/Jefferson County metro government Council Member, District 14",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-14",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-15",
      "title": "Louisville/Jefferson County metro government Council Member, District 15",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-15",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-16",
      "title": "Louisville/Jefferson County metro government Council Member, District 16",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-16",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-17",
      "title": "Louisville/Jefferson County metro government Council Member, District 17",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-17",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-18",
      "title": "Louisville/Jefferson County metro government Council Member, District 18",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-18",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-19",
      "title": "Louisville/Jefferson County metro government Council Member, District 19",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-19",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-2",
      "title": "Louisville/Jefferson County metro government Council Member, District 2",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-2",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-20",
      "title": "Louisville/Jefferson County metro government Council Member, District 20",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-20",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-21",
      "title": "Louisville/Jefferson County metro government Council Member, District 21",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-21",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-22",
      "title": "Louisville/Jefferson County metro government Council Member, District 22",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-22",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-23",
      "title": "Louisville/Jefferson County metro government Council Member, District 23",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-23",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-24",
      "title": "Louisville/Jefferson County metro government Council Member, District 24",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-24",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-25",
      "title": "Louisville/Jefferson County metro government Council Member, District 25",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-25",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-26",
      "title": "Louisville/Jefferson County metro government Council Member, District 26",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-26",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-3",
      "title": "Louisville/Jefferson County metro government Council Member, District 3",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-3",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-4",
      "title": "Louisville/Jefferson County metro government Council Member, District 4",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-4",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-5",
      "title": "Louisville/Jefferson County metro government Council Member, District 5",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-5",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-6",
      "title": "Louisville/Jefferson County metro government Council Member, District 6",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-6",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-7",
      "title": "Louisville/Jefferson County metro government Council Member, District 7",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-7",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-8",
      "title": "Louisville/Jefferson County metro government Council Member, District 8",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-8",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-council-member-district-9",
      "title": "Louisville/Jefferson County metro government Council Member, District 9",
      "jurisdictionKey": "census:165866",
      "districtKey": "parent_fallback:census:165866:district-9",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-jefferson-county-attorney",
      "title": "Jefferson County Attorney",
      "jurisdictionKey": "census:165866",
      "districtKey": "tiger:concity:2148003",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-jefferson-county-circuit-court-clerk",
      "title": "Jefferson County Circuit Court Clerk",
      "jurisdictionKey": "census:165866",
      "districtKey": "tiger:concity:2148003",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-jefferson-county-clerk",
      "title": "Jefferson County Clerk",
      "jurisdictionKey": "census:165866",
      "districtKey": "tiger:concity:2148003",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-jefferson-county-coroner",
      "title": "Jefferson County Coroner",
      "jurisdictionKey": "census:165866",
      "districtKey": "tiger:concity:2148003",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-jefferson-county-property-valuation-administrator",
      "title": "Jefferson County Property Valuation Administrator",
      "jurisdictionKey": "census:165866",
      "districtKey": "tiger:concity:2148003",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-jefferson-county-sheriff",
      "title": "Jefferson County Sheriff",
      "jurisdictionKey": "census:165866",
      "districtKey": "tiger:concity:2148003",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-jefferson-county-surveyor",
      "title": "Jefferson County Surveyor",
      "jurisdictionKey": "census:165866",
      "districtKey": "tiger:concity:2148003",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-louisville-jefferson-county-metro-government-mayor",
      "title": "Louisville/Jefferson County metro government Mayor",
      "jurisdictionKey": "census:165866",
      "districtKey": "tiger:concity:2148003",
      "officeTypeId": "mayor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-attorney",
      "title": "McCracken County Attorney",
      "jurisdictionKey": "census:165770",
      "districtKey": "tiger:county:21145",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-circuit-court-clerk",
      "title": "McCracken County Circuit Court Clerk",
      "jurisdictionKey": "census:165770",
      "districtKey": "tiger:county:21145",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-clerk",
      "title": "McCracken County Clerk",
      "jurisdictionKey": "census:165770",
      "districtKey": "tiger:county:21145",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-commissioner-district-1",
      "title": "McCracken County Commissioner, District 1",
      "jurisdictionKey": "census:165770",
      "districtKey": "parent_fallback:census:165770:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-commissioner-district-2",
      "title": "McCracken County Commissioner, District 2",
      "jurisdictionKey": "census:165770",
      "districtKey": "parent_fallback:census:165770:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-commissioner-district-3",
      "title": "McCracken County Commissioner, District 3",
      "jurisdictionKey": "census:165770",
      "districtKey": "parent_fallback:census:165770:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-coroner",
      "title": "McCracken County Coroner",
      "jurisdictionKey": "census:165770",
      "districtKey": "tiger:county:21145",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-jailer",
      "title": "McCracken County Jailer",
      "jurisdictionKey": "census:165770",
      "districtKey": "tiger:county:21145",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-judge-executive",
      "title": "McCracken County Judge/Executive",
      "jurisdictionKey": "census:165770",
      "districtKey": "tiger:county:21145",
      "officeTypeId": "county-executive",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-property-valuation-administrator",
      "title": "McCracken County Property Valuation Administrator",
      "jurisdictionKey": "census:165770",
      "districtKey": "tiger:county:21145",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-sheriff",
      "title": "McCracken County Sheriff",
      "jurisdictionKey": "census:165770",
      "districtKey": "tiger:county:21145",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-mccracken-county-surveyor",
      "title": "McCracken County Surveyor",
      "jurisdictionKey": "census:165770",
      "districtKey": "tiger:county:21145",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-attorney",
      "title": "Pike County Attorney",
      "jurisdictionKey": "census:165784",
      "districtKey": "tiger:county:21195",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-circuit-court-clerk",
      "title": "Pike County Circuit Court Clerk",
      "jurisdictionKey": "census:165784",
      "districtKey": "tiger:county:21195",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-clerk",
      "title": "Pike County Clerk",
      "jurisdictionKey": "census:165784",
      "districtKey": "tiger:county:21195",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-commissioner-district-1",
      "title": "Pike County Commissioner, District 1",
      "jurisdictionKey": "census:165784",
      "districtKey": "parent_fallback:census:165784:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-commissioner-district-2",
      "title": "Pike County Commissioner, District 2",
      "jurisdictionKey": "census:165784",
      "districtKey": "parent_fallback:census:165784:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-commissioner-district-3",
      "title": "Pike County Commissioner, District 3",
      "jurisdictionKey": "census:165784",
      "districtKey": "parent_fallback:census:165784:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-coroner",
      "title": "Pike County Coroner",
      "jurisdictionKey": "census:165784",
      "districtKey": "tiger:county:21195",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-jailer",
      "title": "Pike County Jailer",
      "jurisdictionKey": "census:165784",
      "districtKey": "tiger:county:21195",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-judge-executive",
      "title": "Pike County Judge/Executive",
      "jurisdictionKey": "census:165784",
      "districtKey": "tiger:county:21195",
      "officeTypeId": "county-executive",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-property-valuation-administrator",
      "title": "Pike County Property Valuation Administrator",
      "jurisdictionKey": "census:165784",
      "districtKey": "tiger:county:21195",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-sheriff",
      "title": "Pike County Sheriff",
      "jurisdictionKey": "census:165784",
      "districtKey": "tiger:county:21195",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-pike-county-surveyor",
      "title": "Pike County Surveyor",
      "jurisdictionKey": "census:165784",
      "districtKey": "tiger:county:21195",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-robertson-county-attorney",
      "title": "Robertson County Attorney",
      "jurisdictionKey": "census:185607",
      "districtKey": "tiger:county:21201",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-robertson-county-circuit-court-clerk",
      "title": "Robertson County Circuit Court Clerk",
      "jurisdictionKey": "census:185607",
      "districtKey": "tiger:county:21201",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-robertson-county-clerk",
      "title": "Robertson County Clerk",
      "jurisdictionKey": "census:185607",
      "districtKey": "tiger:county:21201",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-robertson-county-coroner",
      "title": "Robertson County Coroner",
      "jurisdictionKey": "census:185607",
      "districtKey": "tiger:county:21201",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-robertson-county-jailer",
      "title": "Robertson County Jailer",
      "jurisdictionKey": "census:185607",
      "districtKey": "tiger:county:21201",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-robertson-county-judge-executive",
      "title": "Robertson County Judge/Executive",
      "jurisdictionKey": "census:185607",
      "districtKey": "tiger:county:21201",
      "officeTypeId": "county-executive",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-robertson-county-magistrate",
      "title": "Robertson County Magistrate",
      "jurisdictionKey": "census:185607",
      "districtKey": "tiger:county:21201",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "ky-robertson-county-property-valuation-administrator",
      "title": "Robertson County Property Valuation Administrator",
      "jurisdictionKey": "census:185607",
      "districtKey": "tiger:county:21201",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-robertson-county-sheriff",
      "title": "Robertson County Sheriff",
      "jurisdictionKey": "census:185607",
      "districtKey": "tiger:county:21201",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-robertson-county-surveyor",
      "title": "Robertson County Surveyor",
      "jurisdictionKey": "census:185607",
      "districtKey": "tiger:county:21201",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-secretary-of-state-of-kentucky",
      "title": "Secretary of State of Kentucky",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "secretary-of-state",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-state-treasurer-of-kentucky",
      "title": "State Treasurer of Kentucky",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-teachers-retirement-system-of-the-state-of-kentucky-board-of-trustees-elected-members",
      "title": "Teachers' Retirement System of the State of Kentucky Board of Trustees, elected members",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "pension-board",
      "seats": 7,
      "placeholder": false
    },
    {
      "slug": "ky-warren-county-attorney",
      "title": "Warren County Attorney",
      "jurisdictionKey": "census:127567",
      "districtKey": "tiger:county:21227",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-warren-county-circuit-court-clerk",
      "title": "Warren County Circuit Court Clerk",
      "jurisdictionKey": "census:127567",
      "districtKey": "tiger:county:21227",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-warren-county-clerk",
      "title": "Warren County Clerk",
      "jurisdictionKey": "census:127567",
      "districtKey": "tiger:county:21227",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-warren-county-coroner",
      "title": "Warren County Coroner",
      "jurisdictionKey": "census:127567",
      "districtKey": "tiger:county:21227",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-warren-county-jailer",
      "title": "Warren County Jailer",
      "jurisdictionKey": "census:127567",
      "districtKey": "tiger:county:21227",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-warren-county-judge-executive",
      "title": "Warren County Judge/Executive",
      "jurisdictionKey": "census:127567",
      "districtKey": "tiger:county:21227",
      "officeTypeId": "county-executive",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-warren-county-magistrate",
      "title": "Warren County Magistrate",
      "jurisdictionKey": "census:127567",
      "districtKey": "tiger:county:21227",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "ky-warren-county-property-valuation-administrator",
      "title": "Warren County Property Valuation Administrator",
      "jurisdictionKey": "census:127567",
      "districtKey": "tiger:county:21227",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-warren-county-sheriff",
      "title": "Warren County Sheriff",
      "jurisdictionKey": "census:127567",
      "districtKey": "tiger:county:21227",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ky-warren-county-surveyor",
      "title": "Warren County Surveyor",
      "jurisdictionKey": "census:127567",
      "districtKey": "tiger:county:21227",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "ky-adair-county-attorney|2026-05-19|primary|democratic",
      "officeSlug": "ky-adair-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-adair-county-attorney|2026-05-19|primary|republican",
      "officeSlug": "ky-adair-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-adair-county-attorney|2026-11-03|general|",
      "officeSlug": "ky-adair-county-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-adair-county-clerk|2026-05-19|primary|democratic",
      "officeSlug": "ky-adair-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-adair-county-clerk|2026-05-19|primary|republican",
      "officeSlug": "ky-adair-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-adair-county-clerk|2026-11-03|general|",
      "officeSlug": "ky-adair-county-clerk",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-adair-county-coroner|2026-05-19|primary|democratic",
      "officeSlug": "ky-adair-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-adair-county-coroner|2026-05-19|primary|republican",
      "officeSlug": "ky-adair-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-adair-county-coroner|2026-11-03|general|",
      "officeSlug": "ky-adair-county-coroner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-adair-county-jailer|2026-05-19|primary|democratic",
      "officeSlug": "ky-adair-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-adair-county-jailer|2026-05-19|primary|republican",
      "officeSlug": "ky-adair-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-adair-county-jailer|2026-11-03|general|",
      "officeSlug": "ky-adair-county-jailer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-adair-county-judge-executive|2026-05-19|primary|democratic",
      "officeSlug": "ky-adair-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-adair-county-judge-executive|2026-05-19|primary|republican",
      "officeSlug": "ky-adair-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-adair-county-judge-executive|2026-11-03|general|",
      "officeSlug": "ky-adair-county-judge-executive",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-adair-county-magistrate|2026-05-19|primary|democratic",
      "officeSlug": "ky-adair-county-magistrate",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-adair-county-magistrate|2026-05-19|primary|republican",
      "officeSlug": "ky-adair-county-magistrate",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-adair-county-magistrate|2026-11-03|general|",
      "officeSlug": "ky-adair-county-magistrate",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-adair-county-property-valuation-administrator|2026-05-19|primary|democratic",
      "officeSlug": "ky-adair-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-adair-county-property-valuation-administrator|2026-05-19|primary|republican",
      "officeSlug": "ky-adair-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-adair-county-property-valuation-administrator|2026-11-03|general|",
      "officeSlug": "ky-adair-county-property-valuation-administrator",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-adair-county-sheriff|2026-05-19|primary|democratic",
      "officeSlug": "ky-adair-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-adair-county-sheriff|2026-05-19|primary|republican",
      "officeSlug": "ky-adair-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-adair-county-sheriff|2026-11-03|general|",
      "officeSlug": "ky-adair-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-adair-county-surveyor|2026-05-19|primary|democratic",
      "officeSlug": "ky-adair-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-adair-county-surveyor|2026-05-19|primary|republican",
      "officeSlug": "ky-adair-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-adair-county-surveyor|2026-11-03|general|",
      "officeSlug": "ky-adair-county-surveyor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-anchorage-independent-school-district-board-of-education|2026-11-03|general|",
      "officeSlug": "ky-anchorage-independent-school-district-board-of-education",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-anchorage-independent-school-district-board-of-education|2028-11-07|general|",
      "officeSlug": "ky-anchorage-independent-school-district-board-of-education",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-attorney-general-of-kentucky|2027-05-18|primary|democratic",
      "officeSlug": "ky-attorney-general-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-attorney-general-of-kentucky|2027-05-18|primary|republican",
      "officeSlug": "ky-attorney-general-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-attorney-general-of-kentucky|2027-11-02|general|",
      "officeSlug": "ky-attorney-general-of-kentucky",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-auditor-of-public-accounts-of-kentucky|2027-05-18|primary|democratic",
      "officeSlug": "ky-auditor-of-public-accounts-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-auditor-of-public-accounts-of-kentucky|2027-05-18|primary|republican",
      "officeSlug": "ky-auditor-of-public-accounts-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-auditor-of-public-accounts-of-kentucky|2027-11-02|general|",
      "officeSlug": "ky-auditor-of-public-accounts-of-kentucky",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-commissioner-of-agriculture-of-kentucky|2027-05-18|primary|democratic",
      "officeSlug": "ky-commissioner-of-agriculture-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-commissioner-of-agriculture-of-kentucky|2027-05-18|primary|republican",
      "officeSlug": "ky-commissioner-of-agriculture-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-commissioner-of-agriculture-of-kentucky|2027-11-02|general|",
      "officeSlug": "ky-commissioner-of-agriculture-of-kentucky",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-danville-independent-school-district-board-of-education|2026-11-03|general|",
      "officeSlug": "ky-danville-independent-school-district-board-of-education",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-danville-independent-school-district-board-of-education|2028-11-07|general|",
      "officeSlug": "ky-danville-independent-school-district-board-of-education",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-governor-of-kentucky|2027-05-18|primary|democratic",
      "officeSlug": "ky-governor-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-governor-of-kentucky|2027-05-18|primary|republican",
      "officeSlug": "ky-governor-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-governor-of-kentucky|2027-11-02|general|",
      "officeSlug": "ky-governor-of-kentucky",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-henderson-county-conservation-district-board-of-supervisors|2026-11-03|general|",
      "officeSlug": "ky-henderson-county-conservation-district-board-of-supervisors",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-henderson-county-conservation-district-board-of-supervisors|2028-11-07|general|",
      "officeSlug": "ky-henderson-county-conservation-district-board-of-supervisors",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jefferson-county-school-district-board-of-education-member-division-1|2026-11-03|general|",
      "officeSlug": "ky-jefferson-county-school-district-board-of-education-member-division-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jefferson-county-school-district-board-of-education-member-division-2|2026-11-03|general|",
      "officeSlug": "ky-jefferson-county-school-district-board-of-education-member-division-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jefferson-county-school-district-board-of-education-member-division-3|2026-11-03|general|",
      "officeSlug": "ky-jefferson-county-school-district-board-of-education-member-division-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jefferson-county-school-district-board-of-education-member-division-4|2026-11-03|general|",
      "officeSlug": "ky-jefferson-county-school-district-board-of-education-member-division-4",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jefferson-county-school-district-board-of-education-member-division-4|2028-11-07|general|",
      "officeSlug": "ky-jefferson-county-school-district-board-of-education-member-division-4",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jefferson-county-school-district-board-of-education-member-division-5|2026-11-03|general|",
      "officeSlug": "ky-jefferson-county-school-district-board-of-education-member-division-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jefferson-county-school-district-board-of-education-member-division-5|2028-11-07|general|",
      "officeSlug": "ky-jefferson-county-school-district-board-of-education-member-division-5",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jefferson-county-soil-conservation-district-board-of-supervisors|2026-11-03|general|",
      "officeSlug": "ky-jefferson-county-soil-conservation-district-board-of-supervisors",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jefferson-county-soil-conservation-district-board-of-supervisors|2028-11-07|general|",
      "officeSlug": "ky-jefferson-county-soil-conservation-district-board-of-supervisors",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jeffersontown-city-city-legislative-body|2026-05-19|primary|democratic",
      "officeSlug": "ky-jeffersontown-city-city-legislative-body",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-jeffersontown-city-city-legislative-body|2026-05-19|primary|republican",
      "officeSlug": "ky-jeffersontown-city-city-legislative-body",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-jeffersontown-city-city-legislative-body|2026-11-03|general|",
      "officeSlug": "ky-jeffersontown-city-city-legislative-body",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-jeffersontown-city-city-legislative-body|2028-05-16|primary|democratic",
      "officeSlug": "ky-jeffersontown-city-city-legislative-body",
      "date": "2028-05-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-jeffersontown-city-city-legislative-body|2028-05-16|primary|republican",
      "officeSlug": "ky-jeffersontown-city-city-legislative-body",
      "date": "2028-05-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-jeffersontown-city-city-legislative-body|2028-11-07|general|",
      "officeSlug": "ky-jeffersontown-city-city-legislative-body",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-justice-of-the-supreme-court-of-kentucky-seventh-supreme-court-district|2028-05-16|primary|",
      "officeSlug": "ky-justice-of-the-supreme-court-of-kentucky-seventh-supreme-court-district",
      "date": "2028-05-16",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-justice-of-the-supreme-court-of-kentucky-seventh-supreme-court-district|2028-11-07|general|",
      "officeSlug": "ky-justice-of-the-supreme-court-of-kentucky-seventh-supreme-court-district",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-justice-of-the-supreme-court-of-kentucky-third-supreme-court-district|2026-05-19|primary|",
      "officeSlug": "ky-justice-of-the-supreme-court-of-kentucky-third-supreme-court-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-justice-of-the-supreme-court-of-kentucky-third-supreme-court-district|2026-11-03|general|",
      "officeSlug": "ky-justice-of-the-supreme-court-of-kentucky-third-supreme-court-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-attorney|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-attorney|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-attorney|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-clerk|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-clerk|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-clerk|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-clerk",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-commissioner-district-1|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-commissioner-district-1",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-commissioner-district-1|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-commissioner-district-1",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-commissioner-district-1|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-commissioner-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-commissioner-district-2|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-commissioner-district-2",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-commissioner-district-2|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-commissioner-district-2",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-commissioner-district-2|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-commissioner-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-commissioner-district-3|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-commissioner-district-3",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-commissioner-district-3|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-commissioner-district-3",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-commissioner-district-3|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-commissioner-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-coroner|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-coroner|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-coroner|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-coroner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-jailer|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-jailer|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-jailer|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-jailer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-judge-executive|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-judge-executive|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-judge-executive|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-judge-executive",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-property-valuation-administrator|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-property-valuation-administrator|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-property-valuation-administrator|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-property-valuation-administrator",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-sheriff|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-sheriff|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-sheriff|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kenton-county-surveyor|2026-05-19|primary|democratic",
      "officeSlug": "ky-kenton-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kenton-county-surveyor|2026-05-19|primary|republican",
      "officeSlug": "ky-kenton-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kenton-county-surveyor|2026-11-03|general|",
      "officeSlug": "ky-kenton-county-surveyor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-eighteenth-judicial-district|2026-05-19|primary|",
      "officeSlug": "ky-kentucky-district-judge-eighteenth-judicial-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-eighteenth-judicial-district|2026-11-03|general|",
      "officeSlug": "ky-kentucky-district-judge-eighteenth-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-eighth-judicial-district|2026-05-19|primary|",
      "officeSlug": "ky-kentucky-district-judge-eighth-judicial-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-eighth-judicial-district|2026-11-03|general|",
      "officeSlug": "ky-kentucky-district-judge-eighth-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-fifty-first-judicial-district|2026-05-19|primary|",
      "officeSlug": "ky-kentucky-district-judge-fifty-first-judicial-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-fifty-first-judicial-district|2026-11-03|general|",
      "officeSlug": "ky-kentucky-district-judge-fifty-first-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-first-judicial-district|2026-05-19|primary|",
      "officeSlug": "ky-kentucky-district-judge-first-judicial-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-first-judicial-district|2026-11-03|general|",
      "officeSlug": "ky-kentucky-district-judge-first-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-second-judicial-district|2026-05-19|primary|",
      "officeSlug": "ky-kentucky-district-judge-second-judicial-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-second-judicial-district|2026-11-03|general|",
      "officeSlug": "ky-kentucky-district-judge-second-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-sixteenth-judicial-district|2026-05-19|primary|",
      "officeSlug": "ky-kentucky-district-judge-sixteenth-judicial-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-sixteenth-judicial-district|2026-11-03|general|",
      "officeSlug": "ky-kentucky-district-judge-sixteenth-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-thirtieth-judicial-district|2026-05-19|primary|",
      "officeSlug": "ky-kentucky-district-judge-thirtieth-judicial-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-thirtieth-judicial-district|2026-11-03|general|",
      "officeSlug": "ky-kentucky-district-judge-thirtieth-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-thirty-fifth-judicial-district|2026-05-19|primary|",
      "officeSlug": "ky-kentucky-district-judge-thirty-fifth-judicial-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-thirty-fifth-judicial-district|2026-11-03|general|",
      "officeSlug": "ky-kentucky-district-judge-thirty-fifth-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-twenty-ninth-judicial-district|2026-05-19|primary|",
      "officeSlug": "ky-kentucky-district-judge-twenty-ninth-judicial-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-twenty-ninth-judicial-district|2026-11-03|general|",
      "officeSlug": "ky-kentucky-district-judge-twenty-ninth-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-twenty-seventh-judicial-district|2026-05-19|primary|",
      "officeSlug": "ky-kentucky-district-judge-twenty-seventh-judicial-district",
      "date": "2026-05-19",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ky-kentucky-district-judge-twenty-seventh-judicial-district|2026-11-03|general|",
      "officeSlug": "ky-kentucky-district-judge-twenty-seventh-judicial-district",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kingsley-city-city-legislative-body|2026-05-19|primary|democratic",
      "officeSlug": "ky-kingsley-city-city-legislative-body",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kingsley-city-city-legislative-body|2026-05-19|primary|republican",
      "officeSlug": "ky-kingsley-city-city-legislative-body",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kingsley-city-city-legislative-body|2026-11-03|general|",
      "officeSlug": "ky-kingsley-city-city-legislative-body",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-kingsley-city-city-legislative-body|2028-05-16|primary|democratic",
      "officeSlug": "ky-kingsley-city-city-legislative-body",
      "date": "2028-05-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-kingsley-city-city-legislative-body|2028-05-16|primary|republican",
      "officeSlug": "ky-kingsley-city-city-legislative-body",
      "date": "2028-05-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-kingsley-city-city-legislative-body|2028-11-07|general|",
      "officeSlug": "ky-kingsley-city-city-legislative-body",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-laurel-county-attorney|2026-05-19|primary|democratic",
      "officeSlug": "ky-laurel-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-laurel-county-attorney|2026-05-19|primary|republican",
      "officeSlug": "ky-laurel-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-laurel-county-attorney|2026-11-03|general|",
      "officeSlug": "ky-laurel-county-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-laurel-county-clerk|2026-05-19|primary|democratic",
      "officeSlug": "ky-laurel-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-laurel-county-clerk|2026-05-19|primary|republican",
      "officeSlug": "ky-laurel-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-laurel-county-clerk|2026-11-03|general|",
      "officeSlug": "ky-laurel-county-clerk",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-laurel-county-coroner|2026-05-19|primary|democratic",
      "officeSlug": "ky-laurel-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-laurel-county-coroner|2026-05-19|primary|republican",
      "officeSlug": "ky-laurel-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-laurel-county-coroner|2026-11-03|general|",
      "officeSlug": "ky-laurel-county-coroner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-laurel-county-jailer|2026-05-19|primary|democratic",
      "officeSlug": "ky-laurel-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-laurel-county-jailer|2026-05-19|primary|republican",
      "officeSlug": "ky-laurel-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-laurel-county-jailer|2026-11-03|general|",
      "officeSlug": "ky-laurel-county-jailer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-laurel-county-judge-executive|2026-05-19|primary|democratic",
      "officeSlug": "ky-laurel-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-laurel-county-judge-executive|2026-05-19|primary|republican",
      "officeSlug": "ky-laurel-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-laurel-county-judge-executive|2026-11-03|general|",
      "officeSlug": "ky-laurel-county-judge-executive",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-laurel-county-magistrate|2026-05-19|primary|democratic",
      "officeSlug": "ky-laurel-county-magistrate",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-laurel-county-magistrate|2026-05-19|primary|republican",
      "officeSlug": "ky-laurel-county-magistrate",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-laurel-county-magistrate|2026-11-03|general|",
      "officeSlug": "ky-laurel-county-magistrate",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-laurel-county-property-valuation-administrator|2026-05-19|primary|democratic",
      "officeSlug": "ky-laurel-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-laurel-county-property-valuation-administrator|2026-05-19|primary|republican",
      "officeSlug": "ky-laurel-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-laurel-county-property-valuation-administrator|2026-11-03|general|",
      "officeSlug": "ky-laurel-county-property-valuation-administrator",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-laurel-county-sheriff|2026-05-19|primary|democratic",
      "officeSlug": "ky-laurel-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-laurel-county-sheriff|2026-05-19|primary|republican",
      "officeSlug": "ky-laurel-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-laurel-county-sheriff|2026-11-03|general|",
      "officeSlug": "ky-laurel-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-laurel-county-surveyor|2026-05-19|primary|democratic",
      "officeSlug": "ky-laurel-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-laurel-county-surveyor|2026-05-19|primary|republican",
      "officeSlug": "ky-laurel-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-laurel-county-surveyor|2026-11-03|general|",
      "officeSlug": "ky-laurel-county-surveyor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-attorney|2026-05-19|primary|democratic",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-attorney|2026-05-19|primary|republican",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-attorney|2026-11-03|general|",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-clerk|2026-05-19|primary|democratic",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-clerk|2026-05-19|primary|republican",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-clerk|2026-11-03|general|",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-clerk",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-coroner|2026-05-19|primary|democratic",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-coroner|2026-05-19|primary|republican",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-coroner|2026-11-03|general|",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-coroner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-property-valuation-administrator|2026-05-19|primary|democratic",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-property-valuation-administrator|2026-05-19|primary|republican",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-property-valuation-administrator|2026-11-03|general|",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-property-valuation-administrator",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-sheriff|2026-05-19|primary|democratic",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-sheriff|2026-05-19|primary|republican",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-sheriff|2026-11-03|general|",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-surveyor|2026-05-19|primary|democratic",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-surveyor|2026-05-19|primary|republican",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-lexington-fayette-urban-county-fayette-county-surveyor|2026-11-03|general|",
      "officeSlug": "ky-lexington-fayette-urban-county-fayette-county-surveyor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-lieutenant-governor-of-kentucky|2027-11-02|general|",
      "officeSlug": "ky-lieutenant-governor-of-kentucky",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-attorney|2026-05-19|primary|democratic",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-attorney|2026-05-19|primary|republican",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-attorney|2026-11-03|general|",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-clerk|2026-05-19|primary|democratic",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-clerk|2026-05-19|primary|republican",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-clerk|2026-11-03|general|",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-clerk",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-coroner|2026-05-19|primary|democratic",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-coroner|2026-05-19|primary|republican",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-coroner|2026-11-03|general|",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-coroner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-property-valuation-administrator|2026-05-19|primary|democratic",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-property-valuation-administrator|2026-05-19|primary|republican",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-property-valuation-administrator|2026-11-03|general|",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-property-valuation-administrator",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-sheriff|2026-05-19|primary|democratic",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-sheriff|2026-05-19|primary|republican",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-sheriff|2026-11-03|general|",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-surveyor|2026-05-19|primary|democratic",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-surveyor|2026-05-19|primary|republican",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-louisville-jefferson-county-metro-government-jefferson-county-surveyor|2026-11-03|general|",
      "officeSlug": "ky-louisville-jefferson-county-metro-government-jefferson-county-surveyor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-attorney|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-attorney|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-attorney|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-clerk|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-clerk|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-clerk|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-clerk",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-commissioner-district-1|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-commissioner-district-1",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-commissioner-district-1|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-commissioner-district-1",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-commissioner-district-1|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-commissioner-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-commissioner-district-2|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-commissioner-district-2",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-commissioner-district-2|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-commissioner-district-2",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-commissioner-district-2|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-commissioner-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-commissioner-district-3|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-commissioner-district-3",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-commissioner-district-3|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-commissioner-district-3",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-commissioner-district-3|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-commissioner-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-coroner|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-coroner|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-coroner|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-coroner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-jailer|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-jailer|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-jailer|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-jailer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-judge-executive|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-judge-executive|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-judge-executive|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-judge-executive",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-property-valuation-administrator|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-property-valuation-administrator|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-property-valuation-administrator|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-property-valuation-administrator",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-sheriff|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-sheriff|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-sheriff|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-mccracken-county-surveyor|2026-05-19|primary|democratic",
      "officeSlug": "ky-mccracken-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-mccracken-county-surveyor|2026-05-19|primary|republican",
      "officeSlug": "ky-mccracken-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-mccracken-county-surveyor|2026-11-03|general|",
      "officeSlug": "ky-mccracken-county-surveyor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-attorney|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-attorney|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-attorney|2026-11-03|general|",
      "officeSlug": "ky-pike-county-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-clerk|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-clerk|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-clerk|2026-11-03|general|",
      "officeSlug": "ky-pike-county-clerk",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-commissioner-district-1|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-commissioner-district-1",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-commissioner-district-1|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-commissioner-district-1",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-commissioner-district-1|2026-11-03|general|",
      "officeSlug": "ky-pike-county-commissioner-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-commissioner-district-2|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-commissioner-district-2",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-commissioner-district-2|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-commissioner-district-2",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-commissioner-district-2|2026-11-03|general|",
      "officeSlug": "ky-pike-county-commissioner-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-commissioner-district-3|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-commissioner-district-3",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-commissioner-district-3|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-commissioner-district-3",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-commissioner-district-3|2026-11-03|general|",
      "officeSlug": "ky-pike-county-commissioner-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-coroner|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-coroner|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-coroner|2026-11-03|general|",
      "officeSlug": "ky-pike-county-coroner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-jailer|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-jailer|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-jailer|2026-11-03|general|",
      "officeSlug": "ky-pike-county-jailer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-judge-executive|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-judge-executive|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-judge-executive|2026-11-03|general|",
      "officeSlug": "ky-pike-county-judge-executive",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-property-valuation-administrator|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-property-valuation-administrator|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-property-valuation-administrator|2026-11-03|general|",
      "officeSlug": "ky-pike-county-property-valuation-administrator",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-sheriff|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-sheriff|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-sheriff|2026-11-03|general|",
      "officeSlug": "ky-pike-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-pike-county-surveyor|2026-05-19|primary|democratic",
      "officeSlug": "ky-pike-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-pike-county-surveyor|2026-05-19|primary|republican",
      "officeSlug": "ky-pike-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-pike-county-surveyor|2026-11-03|general|",
      "officeSlug": "ky-pike-county-surveyor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-robertson-county-attorney|2026-05-19|primary|democratic",
      "officeSlug": "ky-robertson-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-robertson-county-attorney|2026-05-19|primary|republican",
      "officeSlug": "ky-robertson-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-robertson-county-attorney|2026-11-03|general|",
      "officeSlug": "ky-robertson-county-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-robertson-county-clerk|2026-05-19|primary|democratic",
      "officeSlug": "ky-robertson-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-robertson-county-clerk|2026-05-19|primary|republican",
      "officeSlug": "ky-robertson-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-robertson-county-clerk|2026-11-03|general|",
      "officeSlug": "ky-robertson-county-clerk",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-robertson-county-coroner|2026-05-19|primary|democratic",
      "officeSlug": "ky-robertson-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-robertson-county-coroner|2026-05-19|primary|republican",
      "officeSlug": "ky-robertson-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-robertson-county-coroner|2026-11-03|general|",
      "officeSlug": "ky-robertson-county-coroner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-robertson-county-jailer|2026-05-19|primary|democratic",
      "officeSlug": "ky-robertson-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-robertson-county-jailer|2026-05-19|primary|republican",
      "officeSlug": "ky-robertson-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-robertson-county-jailer|2026-11-03|general|",
      "officeSlug": "ky-robertson-county-jailer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-robertson-county-judge-executive|2026-05-19|primary|democratic",
      "officeSlug": "ky-robertson-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-robertson-county-judge-executive|2026-05-19|primary|republican",
      "officeSlug": "ky-robertson-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-robertson-county-judge-executive|2026-11-03|general|",
      "officeSlug": "ky-robertson-county-judge-executive",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-robertson-county-magistrate|2026-05-19|primary|democratic",
      "officeSlug": "ky-robertson-county-magistrate",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-robertson-county-magistrate|2026-05-19|primary|republican",
      "officeSlug": "ky-robertson-county-magistrate",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-robertson-county-magistrate|2026-11-03|general|",
      "officeSlug": "ky-robertson-county-magistrate",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-robertson-county-property-valuation-administrator|2026-05-19|primary|democratic",
      "officeSlug": "ky-robertson-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-robertson-county-property-valuation-administrator|2026-05-19|primary|republican",
      "officeSlug": "ky-robertson-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-robertson-county-property-valuation-administrator|2026-11-03|general|",
      "officeSlug": "ky-robertson-county-property-valuation-administrator",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-robertson-county-sheriff|2026-05-19|primary|democratic",
      "officeSlug": "ky-robertson-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-robertson-county-sheriff|2026-05-19|primary|republican",
      "officeSlug": "ky-robertson-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-robertson-county-sheriff|2026-11-03|general|",
      "officeSlug": "ky-robertson-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-robertson-county-surveyor|2026-05-19|primary|democratic",
      "officeSlug": "ky-robertson-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-robertson-county-surveyor|2026-05-19|primary|republican",
      "officeSlug": "ky-robertson-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-robertson-county-surveyor|2026-11-03|general|",
      "officeSlug": "ky-robertson-county-surveyor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-secretary-of-state-of-kentucky|2027-05-18|primary|democratic",
      "officeSlug": "ky-secretary-of-state-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-secretary-of-state-of-kentucky|2027-05-18|primary|republican",
      "officeSlug": "ky-secretary-of-state-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-secretary-of-state-of-kentucky|2027-11-02|general|",
      "officeSlug": "ky-secretary-of-state-of-kentucky",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-state-treasurer-of-kentucky|2027-05-18|primary|democratic",
      "officeSlug": "ky-state-treasurer-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-state-treasurer-of-kentucky|2027-05-18|primary|republican",
      "officeSlug": "ky-state-treasurer-of-kentucky",
      "date": "2027-05-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-state-treasurer-of-kentucky|2027-11-02|general|",
      "officeSlug": "ky-state-treasurer-of-kentucky",
      "date": "2027-11-02",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-warren-county-attorney|2026-05-19|primary|democratic",
      "officeSlug": "ky-warren-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-warren-county-attorney|2026-05-19|primary|republican",
      "officeSlug": "ky-warren-county-attorney",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-warren-county-attorney|2026-11-03|general|",
      "officeSlug": "ky-warren-county-attorney",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-warren-county-clerk|2026-05-19|primary|democratic",
      "officeSlug": "ky-warren-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-warren-county-clerk|2026-05-19|primary|republican",
      "officeSlug": "ky-warren-county-clerk",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-warren-county-clerk|2026-11-03|general|",
      "officeSlug": "ky-warren-county-clerk",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-warren-county-coroner|2026-05-19|primary|democratic",
      "officeSlug": "ky-warren-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-warren-county-coroner|2026-05-19|primary|republican",
      "officeSlug": "ky-warren-county-coroner",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-warren-county-coroner|2026-11-03|general|",
      "officeSlug": "ky-warren-county-coroner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-warren-county-jailer|2026-05-19|primary|democratic",
      "officeSlug": "ky-warren-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-warren-county-jailer|2026-05-19|primary|republican",
      "officeSlug": "ky-warren-county-jailer",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-warren-county-jailer|2026-11-03|general|",
      "officeSlug": "ky-warren-county-jailer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-warren-county-judge-executive|2026-05-19|primary|democratic",
      "officeSlug": "ky-warren-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-warren-county-judge-executive|2026-05-19|primary|republican",
      "officeSlug": "ky-warren-county-judge-executive",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-warren-county-judge-executive|2026-11-03|general|",
      "officeSlug": "ky-warren-county-judge-executive",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-warren-county-magistrate|2026-05-19|primary|democratic",
      "officeSlug": "ky-warren-county-magistrate",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-warren-county-magistrate|2026-05-19|primary|republican",
      "officeSlug": "ky-warren-county-magistrate",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-warren-county-magistrate|2026-11-03|general|",
      "officeSlug": "ky-warren-county-magistrate",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-warren-county-property-valuation-administrator|2026-05-19|primary|democratic",
      "officeSlug": "ky-warren-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-warren-county-property-valuation-administrator|2026-05-19|primary|republican",
      "officeSlug": "ky-warren-county-property-valuation-administrator",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-warren-county-property-valuation-administrator|2026-11-03|general|",
      "officeSlug": "ky-warren-county-property-valuation-administrator",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-warren-county-sheriff|2026-05-19|primary|democratic",
      "officeSlug": "ky-warren-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-warren-county-sheriff|2026-05-19|primary|republican",
      "officeSlug": "ky-warren-county-sheriff",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-warren-county-sheriff|2026-11-03|general|",
      "officeSlug": "ky-warren-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ky-warren-county-surveyor|2026-05-19|primary|democratic",
      "officeSlug": "ky-warren-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ky-warren-county-surveyor|2026-05-19|primary|republican",
      "officeSlug": "ky-warren-county-surveyor",
      "date": "2026-05-19",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ky-warren-county-surveyor|2026-11-03|general|",
      "officeSlug": "ky-warren-county-surveyor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
