// Maryland's parse context for the md-sbe-local tests: rows copied unchanged from the state's
// expansion of 2026-11-29 (jurisdictions and districts from s01-base, s02-coops and the expansion;
// offices from the expansion and, for the congressional and General Assembly seats, s02-known;
// elections of 2026 from the expansion), cut to the offices the fixture's rows place, their
// siblings of one type in one jurisdiction and the school-board, city-council offices of the rows' counties, and one
// general election of May 2026. Today is the day of the list's first copy. Harford's six school board
// district offices and their districts are relabelled as the expansion now writes them, the
// template labelling those seats by the councilmanic districts' letters ('District {letter}'):
// titles, slugs, keys and names end in A to F where the 2026-11-29 expansion wrote 1 to 6.
import type { ParseContext } from '../../../types.ts';

export const mdLocalParseContext: ParseContext = {
  "state": "MD",
  "today": "2026-11-29",
  "checkedAt": "2026-11-29T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:105976",
      "kind": "county",
      "name": "Calvert County",
      "parentKey": null
    },
    {
      "key": "census:105977",
      "kind": "county",
      "name": "Carroll County",
      "parentKey": null
    },
    {
      "key": "census:105978",
      "kind": "school_district",
      "name": "Carroll County Public Schools",
      "parentKey": "census:105977"
    },
    {
      "key": "census:105980",
      "kind": "school_district",
      "name": "Frederick County Public Schools",
      "parentKey": "census:183761"
    },
    {
      "key": "census:120667",
      "kind": "school_district",
      "name": "Charles County Public Schools",
      "parentKey": "census:166364"
    },
    {
      "key": "census:160321",
      "kind": "school_district",
      "name": "Allegany County Public Schools",
      "parentKey": "census:166361"
    },
    {
      "key": "census:160322",
      "kind": "school_district",
      "name": "Baltimore County Public Schools",
      "parentKey": "census:166363"
    },
    {
      "key": "census:160328",
      "kind": "school_district",
      "name": "Baltimore City Public Schools",
      "parentKey": "census:208246"
    },
    {
      "key": "census:166361",
      "kind": "county",
      "name": "Allegany County",
      "parentKey": null
    },
    {
      "key": "census:166363",
      "kind": "county",
      "name": "Baltimore County",
      "parentKey": null
    },
    {
      "key": "census:166364",
      "kind": "county",
      "name": "Charles County",
      "parentKey": null
    },
    {
      "key": "census:166365",
      "kind": "county",
      "name": "Harford County",
      "parentKey": null
    },
    {
      "key": "census:166367",
      "kind": "county",
      "name": "Prince George's County",
      "parentKey": null
    },
    {
      "key": "census:183761",
      "kind": "county",
      "name": "Frederick County",
      "parentKey": null
    },
    {
      "key": "census:185794",
      "kind": "school_district",
      "name": "Calvert County Public Schools",
      "parentKey": "census:105976"
    },
    {
      "key": "census:189051",
      "kind": "school_district",
      "name": "Montgomery County Public Schools",
      "parentKey": "census:190427"
    },
    {
      "key": "census:189052",
      "kind": "school_district",
      "name": "Prince George's County Public Schools",
      "parentKey": "census:166367"
    },
    {
      "key": "census:190427",
      "kind": "county",
      "name": "Montgomery County",
      "parentKey": null
    },
    {
      "key": "census:203907",
      "kind": "school_district",
      "name": "St. Marys County Public Schools",
      "parentKey": "census:208243"
    },
    {
      "key": "census:208243",
      "kind": "county",
      "name": "St. Mary's County",
      "parentKey": null
    },
    {
      "key": "census:208246",
      "kind": "city",
      "name": "Baltimore city",
      "parentKey": null
    },
    {
      "key": "census:212738",
      "kind": "school_district",
      "name": "Harford County Public Schools",
      "parentKey": "census:166365"
    },
    {
      "key": "state:MD",
      "kind": "state",
      "name": "Maryland",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "parent_fallback:census:105976:district-1",
      "jurisdictionKey": "census:105976",
      "name": "Calvert County District 1"
    },
    {
      "key": "parent_fallback:census:105976:district-2",
      "jurisdictionKey": "census:105976",
      "name": "Calvert County District 2"
    },
    {
      "key": "parent_fallback:census:105976:district-3",
      "jurisdictionKey": "census:105976",
      "name": "Calvert County District 3"
    },
    {
      "key": "parent_fallback:census:120667:district-1",
      "jurisdictionKey": "census:120667",
      "name": "Charles County Public Schools District 1"
    },
    {
      "key": "parent_fallback:census:120667:district-2",
      "jurisdictionKey": "census:120667",
      "name": "Charles County Public Schools District 2"
    },
    {
      "key": "parent_fallback:census:120667:district-3",
      "jurisdictionKey": "census:120667",
      "name": "Charles County Public Schools District 3"
    },
    {
      "key": "parent_fallback:census:120667:district-4",
      "jurisdictionKey": "census:120667",
      "name": "Charles County Public Schools District 4"
    },
    {
      "key": "parent_fallback:census:160322:district-1",
      "jurisdictionKey": "census:160322",
      "name": "Baltimore County Public Schools District 1"
    },
    {
      "key": "parent_fallback:census:160322:district-2",
      "jurisdictionKey": "census:160322",
      "name": "Baltimore County Public Schools District 2"
    },
    {
      "key": "parent_fallback:census:160322:district-3",
      "jurisdictionKey": "census:160322",
      "name": "Baltimore County Public Schools District 3"
    },
    {
      "key": "parent_fallback:census:160322:district-4",
      "jurisdictionKey": "census:160322",
      "name": "Baltimore County Public Schools District 4"
    },
    {
      "key": "parent_fallback:census:160322:district-5",
      "jurisdictionKey": "census:160322",
      "name": "Baltimore County Public Schools District 5"
    },
    {
      "key": "parent_fallback:census:160322:district-6",
      "jurisdictionKey": "census:160322",
      "name": "Baltimore County Public Schools District 6"
    },
    {
      "key": "parent_fallback:census:160322:district-7",
      "jurisdictionKey": "census:160322",
      "name": "Baltimore County Public Schools District 7"
    },
    {
      "key": "parent_fallback:census:166364:district-1",
      "jurisdictionKey": "census:166364",
      "name": "Charles County District 1"
    },
    {
      "key": "parent_fallback:census:166364:district-2",
      "jurisdictionKey": "census:166364",
      "name": "Charles County District 2"
    },
    {
      "key": "parent_fallback:census:166364:district-3",
      "jurisdictionKey": "census:166364",
      "name": "Charles County District 3"
    },
    {
      "key": "parent_fallback:census:166364:district-4",
      "jurisdictionKey": "census:166364",
      "name": "Charles County District 4"
    },
    {
      "key": "parent_fallback:census:166365:district-a",
      "jurisdictionKey": "census:166365",
      "name": "Harford County District A"
    },
    {
      "key": "parent_fallback:census:166365:district-b",
      "jurisdictionKey": "census:166365",
      "name": "Harford County District B"
    },
    {
      "key": "parent_fallback:census:166365:district-c",
      "jurisdictionKey": "census:166365",
      "name": "Harford County District C"
    },
    {
      "key": "parent_fallback:census:166365:district-d",
      "jurisdictionKey": "census:166365",
      "name": "Harford County District D"
    },
    {
      "key": "parent_fallback:census:166365:district-e",
      "jurisdictionKey": "census:166365",
      "name": "Harford County District E"
    },
    {
      "key": "parent_fallback:census:166365:district-f",
      "jurisdictionKey": "census:166365",
      "name": "Harford County District F"
    },
    {
      "key": "parent_fallback:census:183761:district-1",
      "jurisdictionKey": "census:183761",
      "name": "Frederick County District 1"
    },
    {
      "key": "parent_fallback:census:183761:district-2",
      "jurisdictionKey": "census:183761",
      "name": "Frederick County District 2"
    },
    {
      "key": "parent_fallback:census:183761:district-3",
      "jurisdictionKey": "census:183761",
      "name": "Frederick County District 3"
    },
    {
      "key": "parent_fallback:census:183761:district-4",
      "jurisdictionKey": "census:183761",
      "name": "Frederick County District 4"
    },
    {
      "key": "parent_fallback:census:183761:district-5",
      "jurisdictionKey": "census:183761",
      "name": "Frederick County District 5"
    },
    {
      "key": "parent_fallback:census:189052:district-1",
      "jurisdictionKey": "census:189052",
      "name": "Prince George's County Public Schools District 1"
    },
    {
      "key": "parent_fallback:census:189052:district-2",
      "jurisdictionKey": "census:189052",
      "name": "Prince George's County Public Schools District 2"
    },
    {
      "key": "parent_fallback:census:189052:district-3",
      "jurisdictionKey": "census:189052",
      "name": "Prince George's County Public Schools District 3"
    },
    {
      "key": "parent_fallback:census:189052:district-4",
      "jurisdictionKey": "census:189052",
      "name": "Prince George's County Public Schools District 4"
    },
    {
      "key": "parent_fallback:census:189052:district-5",
      "jurisdictionKey": "census:189052",
      "name": "Prince George's County Public Schools District 5"
    },
    {
      "key": "parent_fallback:census:189052:district-6",
      "jurisdictionKey": "census:189052",
      "name": "Prince George's County Public Schools District 6"
    },
    {
      "key": "parent_fallback:census:189052:district-7",
      "jurisdictionKey": "census:189052",
      "name": "Prince George's County Public Schools District 7"
    },
    {
      "key": "parent_fallback:census:189052:district-8",
      "jurisdictionKey": "census:189052",
      "name": "Prince George's County Public Schools District 8"
    },
    {
      "key": "parent_fallback:census:189052:district-9",
      "jurisdictionKey": "census:189052",
      "name": "Prince George's County Public Schools District 9"
    },
    {
      "key": "parent_fallback:census:190427:district-1",
      "jurisdictionKey": "census:190427",
      "name": "Montgomery County District 1"
    },
    {
      "key": "parent_fallback:census:190427:district-2",
      "jurisdictionKey": "census:190427",
      "name": "Montgomery County District 2"
    },
    {
      "key": "parent_fallback:census:190427:district-3",
      "jurisdictionKey": "census:190427",
      "name": "Montgomery County District 3"
    },
    {
      "key": "parent_fallback:census:190427:district-4",
      "jurisdictionKey": "census:190427",
      "name": "Montgomery County District 4"
    },
    {
      "key": "parent_fallback:census:190427:district-5",
      "jurisdictionKey": "census:190427",
      "name": "Montgomery County District 5"
    },
    {
      "key": "parent_fallback:census:190427:district-6",
      "jurisdictionKey": "census:190427",
      "name": "Montgomery County District 6"
    },
    {
      "key": "parent_fallback:census:190427:district-7",
      "jurisdictionKey": "census:190427",
      "name": "Montgomery County District 7"
    },
    {
      "key": "parent_fallback:census:208243:district-1",
      "jurisdictionKey": "census:208243",
      "name": "St. Mary's County District 1"
    },
    {
      "key": "parent_fallback:census:208243:district-2",
      "jurisdictionKey": "census:208243",
      "name": "St. Mary's County District 2"
    },
    {
      "key": "parent_fallback:census:208243:district-3",
      "jurisdictionKey": "census:208243",
      "name": "St. Mary's County District 3"
    },
    {
      "key": "parent_fallback:census:208243:district-4",
      "jurisdictionKey": "census:208243",
      "name": "St. Mary's County District 4"
    },
    {
      "key": "parent_fallback:census:208246:district-1",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 1"
    },
    {
      "key": "parent_fallback:census:208246:district-10",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 10"
    },
    {
      "key": "parent_fallback:census:208246:district-11",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 11"
    },
    {
      "key": "parent_fallback:census:208246:district-12",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 12"
    },
    {
      "key": "parent_fallback:census:208246:district-13",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 13"
    },
    {
      "key": "parent_fallback:census:208246:district-14",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 14"
    },
    {
      "key": "parent_fallback:census:208246:district-2",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 2"
    },
    {
      "key": "parent_fallback:census:208246:district-3",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 3"
    },
    {
      "key": "parent_fallback:census:208246:district-4",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 4"
    },
    {
      "key": "parent_fallback:census:208246:district-5",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 5"
    },
    {
      "key": "parent_fallback:census:208246:district-6",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 6"
    },
    {
      "key": "parent_fallback:census:208246:district-7",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 7"
    },
    {
      "key": "parent_fallback:census:208246:district-8",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 8"
    },
    {
      "key": "parent_fallback:census:208246:district-9",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city District 9"
    },
    {
      "key": "parent_fallback:census:212738:district-a",
      "jurisdictionKey": "census:212738",
      "name": "Harford County Public Schools District A"
    },
    {
      "key": "parent_fallback:census:212738:district-b",
      "jurisdictionKey": "census:212738",
      "name": "Harford County Public Schools District B"
    },
    {
      "key": "parent_fallback:census:212738:district-c",
      "jurisdictionKey": "census:212738",
      "name": "Harford County Public Schools District C"
    },
    {
      "key": "parent_fallback:census:212738:district-d",
      "jurisdictionKey": "census:212738",
      "name": "Harford County Public Schools District D"
    },
    {
      "key": "parent_fallback:census:212738:district-e",
      "jurisdictionKey": "census:212738",
      "name": "Harford County Public Schools District E"
    },
    {
      "key": "parent_fallback:census:212738:district-f",
      "jurisdictionKey": "census:212738",
      "name": "Harford County Public Schools District F"
    },
    {
      "key": "tiger:county:24001",
      "jurisdictionKey": "census:166361",
      "name": "Allegany County"
    },
    {
      "key": "tiger:county:24005",
      "jurisdictionKey": "census:166363",
      "name": "Baltimore County"
    },
    {
      "key": "tiger:county:24009",
      "jurisdictionKey": "census:105976",
      "name": "Calvert County"
    },
    {
      "key": "tiger:county:24013",
      "jurisdictionKey": "census:105977",
      "name": "Carroll County"
    },
    {
      "key": "tiger:county:24017",
      "jurisdictionKey": "census:166364",
      "name": "Charles County"
    },
    {
      "key": "tiger:county:24021",
      "jurisdictionKey": "census:183761",
      "name": "Frederick County"
    },
    {
      "key": "tiger:county:24025",
      "jurisdictionKey": "census:166365",
      "name": "Harford County"
    },
    {
      "key": "tiger:county:24031",
      "jurisdictionKey": "census:190427",
      "name": "Montgomery County"
    },
    {
      "key": "tiger:county:24033",
      "jurisdictionKey": "census:166367",
      "name": "Prince George's County"
    },
    {
      "key": "tiger:county:24037",
      "jurisdictionKey": "census:208243",
      "name": "St. Mary's County"
    },
    {
      "key": "tiger:place:2404000",
      "jurisdictionKey": "census:208246",
      "name": "Baltimore city"
    },
    {
      "key": "tiger:unsd:2400030",
      "jurisdictionKey": "census:160321",
      "name": "Allegany County Public Schools"
    },
    {
      "key": "tiger:unsd:2400090",
      "jurisdictionKey": "census:160328",
      "name": "Baltimore City Public Schools"
    },
    {
      "key": "tiger:unsd:2400150",
      "jurisdictionKey": "census:185794",
      "name": "Calvert County Public Schools"
    },
    {
      "key": "tiger:unsd:2400210",
      "jurisdictionKey": "census:105978",
      "name": "Carroll County Public Schools"
    },
    {
      "key": "tiger:unsd:2400270",
      "jurisdictionKey": "census:120667",
      "name": "Charles County Public Schools"
    },
    {
      "key": "tiger:unsd:2400330",
      "jurisdictionKey": "census:105980",
      "name": "Frederick County Public Schools"
    },
    {
      "key": "tiger:unsd:2400480",
      "jurisdictionKey": "census:189051",
      "name": "Montgomery County Public Schools"
    },
    {
      "key": "tiger:unsd:2400600",
      "jurisdictionKey": "census:203907",
      "name": "St. Marys County Public Schools"
    }
  ],
  "offices": [
    {
      "slug": "md-allegany-county-public-schools-board-of-education",
      "title": "Allegany County Public Schools Board of Education",
      "jurisdictionKey": "census:160321",
      "districtKey": "tiger:unsd:2400030",
      "officeTypeId": "school-board",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-1",
      "title": "Baltimore city City Council Member, District 1",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-1",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-10",
      "title": "Baltimore city City Council Member, District 10",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-10",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-11",
      "title": "Baltimore city City Council Member, District 11",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-11",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-12",
      "title": "Baltimore city City Council Member, District 12",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-12",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-13",
      "title": "Baltimore city City Council Member, District 13",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-13",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-14",
      "title": "Baltimore city City Council Member, District 14",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-14",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-2",
      "title": "Baltimore city City Council Member, District 2",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-2",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-3",
      "title": "Baltimore city City Council Member, District 3",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-3",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-4",
      "title": "Baltimore city City Council Member, District 4",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-4",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-5",
      "title": "Baltimore city City Council Member, District 5",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-5",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-6",
      "title": "Baltimore city City Council Member, District 6",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-6",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-7",
      "title": "Baltimore city City Council Member, District 7",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-7",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-8",
      "title": "Baltimore city City Council Member, District 8",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-8",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-member-district-9",
      "title": "Baltimore city City Council Member, District 9",
      "jurisdictionKey": "census:208246",
      "districtKey": "parent_fallback:census:208246:district-9",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-city-council-president",
      "title": "Baltimore city City Council President",
      "jurisdictionKey": "census:208246",
      "districtKey": "tiger:place:2404000",
      "officeTypeId": "city-council",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-city-public-schools-board-of-school-commissioners",
      "title": "Baltimore City Public Schools Board of School Commissioners",
      "jurisdictionKey": "census:160328",
      "districtKey": "tiger:unsd:2400090",
      "officeTypeId": "school-board",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-county-executive",
      "title": "Baltimore County Executive",
      "jurisdictionKey": "census:166363",
      "districtKey": "tiger:county:24005",
      "officeTypeId": "county-executive",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-county-public-schools-board-of-education-district-1",
      "title": "Baltimore County Public Schools Board of Education, District 1",
      "jurisdictionKey": "census:160322",
      "districtKey": "parent_fallback:census:160322:district-1",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-county-public-schools-board-of-education-district-2",
      "title": "Baltimore County Public Schools Board of Education, District 2",
      "jurisdictionKey": "census:160322",
      "districtKey": "parent_fallback:census:160322:district-2",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-county-public-schools-board-of-education-district-3",
      "title": "Baltimore County Public Schools Board of Education, District 3",
      "jurisdictionKey": "census:160322",
      "districtKey": "parent_fallback:census:160322:district-3",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-county-public-schools-board-of-education-district-4",
      "title": "Baltimore County Public Schools Board of Education, District 4",
      "jurisdictionKey": "census:160322",
      "districtKey": "parent_fallback:census:160322:district-4",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-county-public-schools-board-of-education-district-5",
      "title": "Baltimore County Public Schools Board of Education, District 5",
      "jurisdictionKey": "census:160322",
      "districtKey": "parent_fallback:census:160322:district-5",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-county-public-schools-board-of-education-district-6",
      "title": "Baltimore County Public Schools Board of Education, District 6",
      "jurisdictionKey": "census:160322",
      "districtKey": "parent_fallback:census:160322:district-6",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-baltimore-county-public-schools-board-of-education-district-7",
      "title": "Baltimore County Public Schools Board of Education, District 7",
      "jurisdictionKey": "census:160322",
      "districtKey": "parent_fallback:census:160322:district-7",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-calvert-county-board-of-county-commissioners-at-large",
      "title": "Calvert County Board of County Commissioners, At Large",
      "jurisdictionKey": "census:105976",
      "districtKey": "tiger:county:24009",
      "officeTypeId": "county-commission",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "md-calvert-county-board-of-county-commissioners-district-1",
      "title": "Calvert County Board of County Commissioners, District 1",
      "jurisdictionKey": "census:105976",
      "districtKey": "parent_fallback:census:105976:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-calvert-county-board-of-county-commissioners-district-2",
      "title": "Calvert County Board of County Commissioners, District 2",
      "jurisdictionKey": "census:105976",
      "districtKey": "parent_fallback:census:105976:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-calvert-county-board-of-county-commissioners-district-3",
      "title": "Calvert County Board of County Commissioners, District 3",
      "jurisdictionKey": "census:105976",
      "districtKey": "parent_fallback:census:105976:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-calvert-county-public-schools-board-of-education",
      "title": "Calvert County Public Schools Board of Education",
      "jurisdictionKey": "census:185794",
      "districtKey": "tiger:unsd:2400150",
      "officeTypeId": "school-board",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "md-carroll-county-public-schools-board-of-education",
      "title": "Carroll County Public Schools Board of Education",
      "jurisdictionKey": "census:105978",
      "districtKey": "tiger:unsd:2400210",
      "officeTypeId": "school-board",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "md-charles-county-county-commissioners-district-1",
      "title": "Charles County County Commissioners, District 1",
      "jurisdictionKey": "census:166364",
      "districtKey": "parent_fallback:census:166364:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-charles-county-county-commissioners-district-2",
      "title": "Charles County County Commissioners, District 2",
      "jurisdictionKey": "census:166364",
      "districtKey": "parent_fallback:census:166364:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-charles-county-county-commissioners-district-3",
      "title": "Charles County County Commissioners, District 3",
      "jurisdictionKey": "census:166364",
      "districtKey": "parent_fallback:census:166364:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-charles-county-county-commissioners-district-4",
      "title": "Charles County County Commissioners, District 4",
      "jurisdictionKey": "census:166364",
      "districtKey": "parent_fallback:census:166364:district-4",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-charles-county-public-schools-board-of-education-at-large",
      "title": "Charles County Public Schools Board of Education, At Large",
      "jurisdictionKey": "census:120667",
      "districtKey": "tiger:unsd:2400270",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-charles-county-public-schools-board-of-education-district-1",
      "title": "Charles County Public Schools Board of Education, District 1",
      "jurisdictionKey": "census:120667",
      "districtKey": "parent_fallback:census:120667:district-1",
      "officeTypeId": "school-board",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "md-charles-county-public-schools-board-of-education-district-2",
      "title": "Charles County Public Schools Board of Education, District 2",
      "jurisdictionKey": "census:120667",
      "districtKey": "parent_fallback:census:120667:district-2",
      "officeTypeId": "school-board",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "md-charles-county-public-schools-board-of-education-district-3",
      "title": "Charles County Public Schools Board of Education, District 3",
      "jurisdictionKey": "census:120667",
      "districtKey": "parent_fallback:census:120667:district-3",
      "officeTypeId": "school-board",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "md-charles-county-public-schools-board-of-education-district-4",
      "title": "Charles County Public Schools Board of Education, District 4",
      "jurisdictionKey": "census:120667",
      "districtKey": "parent_fallback:census:120667:district-4",
      "officeTypeId": "school-board",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "md-clerk-of-the-circuit-court-for-allegany-county",
      "title": "Clerk of the Circuit Court for Allegany County",
      "jurisdictionKey": "census:166361",
      "districtKey": "tiger:county:24001",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-clerk-of-the-circuit-court-for-harford-county",
      "title": "Clerk of the Circuit Court for Harford County",
      "jurisdictionKey": "census:166365",
      "districtKey": "tiger:county:24025",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-frederick-county-council-at-large",
      "title": "Frederick County Council, At Large",
      "jurisdictionKey": "census:183761",
      "districtKey": "tiger:county:24021",
      "officeTypeId": "county-commission",
      "seats": 2,
      "placeholder": false
    },
    {
      "slug": "md-frederick-county-council-district-1",
      "title": "Frederick County Council, District 1",
      "jurisdictionKey": "census:183761",
      "districtKey": "parent_fallback:census:183761:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-frederick-county-council-district-2",
      "title": "Frederick County Council, District 2",
      "jurisdictionKey": "census:183761",
      "districtKey": "parent_fallback:census:183761:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-frederick-county-council-district-3",
      "title": "Frederick County Council, District 3",
      "jurisdictionKey": "census:183761",
      "districtKey": "parent_fallback:census:183761:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-frederick-county-council-district-4",
      "title": "Frederick County Council, District 4",
      "jurisdictionKey": "census:183761",
      "districtKey": "parent_fallback:census:183761:district-4",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-frederick-county-council-district-5",
      "title": "Frederick County Council, District 5",
      "jurisdictionKey": "census:183761",
      "districtKey": "parent_fallback:census:183761:district-5",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-frederick-county-public-schools-board-of-education",
      "title": "Frederick County Public Schools Board of Education",
      "jurisdictionKey": "census:105980",
      "districtKey": "tiger:unsd:2400330",
      "officeTypeId": "school-board",
      "seats": 7,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-council-district-a",
      "title": "Harford County Council, District A",
      "jurisdictionKey": "census:166365",
      "districtKey": "parent_fallback:census:166365:district-a",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-council-district-b",
      "title": "Harford County Council, District B",
      "jurisdictionKey": "census:166365",
      "districtKey": "parent_fallback:census:166365:district-b",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-council-district-c",
      "title": "Harford County Council, District C",
      "jurisdictionKey": "census:166365",
      "districtKey": "parent_fallback:census:166365:district-c",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-council-district-d",
      "title": "Harford County Council, District D",
      "jurisdictionKey": "census:166365",
      "districtKey": "parent_fallback:census:166365:district-d",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-council-district-e",
      "title": "Harford County Council, District E",
      "jurisdictionKey": "census:166365",
      "districtKey": "parent_fallback:census:166365:district-e",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-council-district-f",
      "title": "Harford County Council, District F",
      "jurisdictionKey": "census:166365",
      "districtKey": "parent_fallback:census:166365:district-f",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-public-schools-board-of-education-district-a",
      "title": "Harford County Public Schools Board of Education, District A",
      "jurisdictionKey": "census:212738",
      "districtKey": "parent_fallback:census:212738:district-a",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-public-schools-board-of-education-district-b",
      "title": "Harford County Public Schools Board of Education, District B",
      "jurisdictionKey": "census:212738",
      "districtKey": "parent_fallback:census:212738:district-b",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-public-schools-board-of-education-district-c",
      "title": "Harford County Public Schools Board of Education, District C",
      "jurisdictionKey": "census:212738",
      "districtKey": "parent_fallback:census:212738:district-c",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-public-schools-board-of-education-district-d",
      "title": "Harford County Public Schools Board of Education, District D",
      "jurisdictionKey": "census:212738",
      "districtKey": "parent_fallback:census:212738:district-d",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-public-schools-board-of-education-district-e",
      "title": "Harford County Public Schools Board of Education, District E",
      "jurisdictionKey": "census:212738",
      "districtKey": "parent_fallback:census:212738:district-e",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-harford-county-public-schools-board-of-education-district-f",
      "title": "Harford County Public Schools Board of Education, District F",
      "jurisdictionKey": "census:212738",
      "districtKey": "parent_fallback:census:212738:district-f",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-judge-of-the-circuit-court-for-carroll-county",
      "title": "Judge of the Circuit Court for Carroll County",
      "jurisdictionKey": "census:105977",
      "districtKey": "tiger:county:24013",
      "officeTypeId": "trial-judge",
      "seats": 4,
      "placeholder": false
    },
    {
      "slug": "md-judge-of-the-orphans-court-for-carroll-county",
      "title": "Judge of the Orphans' Court for Carroll County",
      "jurisdictionKey": "census:105977",
      "districtKey": "tiger:county:24013",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "md-montgomery-county-council-at-large",
      "title": "Montgomery County Council, At Large",
      "jurisdictionKey": "census:190427",
      "districtKey": "tiger:county:24031",
      "officeTypeId": "county-commission",
      "seats": 4,
      "placeholder": false
    },
    {
      "slug": "md-montgomery-county-council-district-1",
      "title": "Montgomery County Council, District 1",
      "jurisdictionKey": "census:190427",
      "districtKey": "parent_fallback:census:190427:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-montgomery-county-council-district-2",
      "title": "Montgomery County Council, District 2",
      "jurisdictionKey": "census:190427",
      "districtKey": "parent_fallback:census:190427:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-montgomery-county-council-district-3",
      "title": "Montgomery County Council, District 3",
      "jurisdictionKey": "census:190427",
      "districtKey": "parent_fallback:census:190427:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-montgomery-county-council-district-4",
      "title": "Montgomery County Council, District 4",
      "jurisdictionKey": "census:190427",
      "districtKey": "parent_fallback:census:190427:district-4",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-montgomery-county-council-district-5",
      "title": "Montgomery County Council, District 5",
      "jurisdictionKey": "census:190427",
      "districtKey": "parent_fallback:census:190427:district-5",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-montgomery-county-council-district-6",
      "title": "Montgomery County Council, District 6",
      "jurisdictionKey": "census:190427",
      "districtKey": "parent_fallback:census:190427:district-6",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-montgomery-county-council-district-7",
      "title": "Montgomery County Council, District 7",
      "jurisdictionKey": "census:190427",
      "districtKey": "parent_fallback:census:190427:district-7",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-montgomery-county-public-schools-board-of-education",
      "title": "Montgomery County Public Schools Board of Education",
      "jurisdictionKey": "census:189051",
      "districtKey": "tiger:unsd:2400480",
      "officeTypeId": "school-board",
      "seats": 7,
      "placeholder": false
    },
    {
      "slug": "md-president-of-the-charles-county-county-commissioners",
      "title": "President of the Charles County County Commissioners",
      "jurisdictionKey": "census:166364",
      "districtKey": "tiger:county:24017",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-president-of-the-harford-county-council",
      "title": "President of the Harford County Council",
      "jurisdictionKey": "census:166365",
      "districtKey": "tiger:county:24025",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-president-of-the-st-mary-s-county-county-commissioners",
      "title": "President of the St. Mary's County County Commissioners",
      "jurisdictionKey": "census:208243",
      "districtKey": "tiger:county:24037",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-prince-george-s-county-executive",
      "title": "Prince George's County Executive",
      "jurisdictionKey": "census:166367",
      "districtKey": "tiger:county:24033",
      "officeTypeId": "county-executive",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-prince-george-s-county-public-schools-board-of-education-district-1",
      "title": "Prince George's County Public Schools Board of Education, District 1",
      "jurisdictionKey": "census:189052",
      "districtKey": "parent_fallback:census:189052:district-1",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-prince-george-s-county-public-schools-board-of-education-district-2",
      "title": "Prince George's County Public Schools Board of Education, District 2",
      "jurisdictionKey": "census:189052",
      "districtKey": "parent_fallback:census:189052:district-2",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-prince-george-s-county-public-schools-board-of-education-district-3",
      "title": "Prince George's County Public Schools Board of Education, District 3",
      "jurisdictionKey": "census:189052",
      "districtKey": "parent_fallback:census:189052:district-3",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-prince-george-s-county-public-schools-board-of-education-district-4",
      "title": "Prince George's County Public Schools Board of Education, District 4",
      "jurisdictionKey": "census:189052",
      "districtKey": "parent_fallback:census:189052:district-4",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-prince-george-s-county-public-schools-board-of-education-district-5",
      "title": "Prince George's County Public Schools Board of Education, District 5",
      "jurisdictionKey": "census:189052",
      "districtKey": "parent_fallback:census:189052:district-5",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-prince-george-s-county-public-schools-board-of-education-district-6",
      "title": "Prince George's County Public Schools Board of Education, District 6",
      "jurisdictionKey": "census:189052",
      "districtKey": "parent_fallback:census:189052:district-6",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-prince-george-s-county-public-schools-board-of-education-district-7",
      "title": "Prince George's County Public Schools Board of Education, District 7",
      "jurisdictionKey": "census:189052",
      "districtKey": "parent_fallback:census:189052:district-7",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-prince-george-s-county-public-schools-board-of-education-district-8",
      "title": "Prince George's County Public Schools Board of Education, District 8",
      "jurisdictionKey": "census:189052",
      "districtKey": "parent_fallback:census:189052:district-8",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-prince-george-s-county-public-schools-board-of-education-district-9",
      "title": "Prince George's County Public Schools Board of Education, District 9",
      "jurisdictionKey": "census:189052",
      "districtKey": "parent_fallback:census:189052:district-9",
      "officeTypeId": "school-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-register-of-wills-for-allegany-county",
      "title": "Register of Wills for Allegany County",
      "jurisdictionKey": "census:166361",
      "districtKey": "tiger:county:24001",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-register-of-wills-for-harford-county",
      "title": "Register of Wills for Harford County",
      "jurisdictionKey": "census:166365",
      "districtKey": "tiger:county:24025",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-sheriff-of-allegany-county",
      "title": "Sheriff of Allegany County",
      "jurisdictionKey": "census:166361",
      "districtKey": "tiger:county:24001",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-st-mary-s-county-county-commissioners-district-1",
      "title": "St. Mary's County County Commissioners, District 1",
      "jurisdictionKey": "census:208243",
      "districtKey": "parent_fallback:census:208243:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-st-mary-s-county-county-commissioners-district-2",
      "title": "St. Mary's County County Commissioners, District 2",
      "jurisdictionKey": "census:208243",
      "districtKey": "parent_fallback:census:208243:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-st-mary-s-county-county-commissioners-district-3",
      "title": "St. Mary's County County Commissioners, District 3",
      "jurisdictionKey": "census:208243",
      "districtKey": "parent_fallback:census:208243:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-st-mary-s-county-county-commissioners-district-4",
      "title": "St. Mary's County County Commissioners, District 4",
      "jurisdictionKey": "census:208243",
      "districtKey": "parent_fallback:census:208243:district-4",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-st-mary-s-county-treasurer",
      "title": "St. Mary's County Treasurer",
      "jurisdictionKey": "census:208243",
      "districtKey": "tiger:county:24037",
      "officeTypeId": "county-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-st-marys-county-public-schools-board-of-education",
      "title": "St. Marys County Public Schools Board of Education",
      "jurisdictionKey": "census:203907",
      "districtKey": "tiger:unsd:2400600",
      "officeTypeId": "school-board",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "md-state-s-attorney-for-allegany-county",
      "title": "State's Attorney for Allegany County",
      "jurisdictionKey": "census:166361",
      "districtKey": "tiger:county:24001",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "md-allegany-county-public-schools-board-of-education|2026-06-23|primary|",
      "officeSlug": "md-allegany-county-public-schools-board-of-education",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-allegany-county-public-schools-board-of-education|2026-11-03|general|",
      "officeSlug": "md-allegany-county-public-schools-board-of-education",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-baltimore-city-public-schools-board-of-school-commissioners|2026-06-23|primary|",
      "officeSlug": "md-baltimore-city-public-schools-board-of-school-commissioners",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-baltimore-city-public-schools-board-of-school-commissioners|2026-11-03|general|",
      "officeSlug": "md-baltimore-city-public-schools-board-of-school-commissioners",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-baltimore-county-executive|2026-06-23|primary|democratic",
      "officeSlug": "md-baltimore-county-executive",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-baltimore-county-executive|2026-06-23|primary|republican",
      "officeSlug": "md-baltimore-county-executive",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-baltimore-county-executive|2026-11-03|general|",
      "officeSlug": "md-baltimore-county-executive",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-1|2026-06-23|primary|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-1|2026-11-03|general|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-2|2026-06-23|primary|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-2|2026-11-03|general|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-3|2026-06-23|primary|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-3|2026-11-03|general|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-4|2026-06-23|primary|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-4",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-4|2026-11-03|general|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-4",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-5|2026-06-23|primary|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-5",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-5|2026-11-03|general|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-6|2026-06-23|primary|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-6",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-6|2026-11-03|general|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-6",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-7|2026-06-23|primary|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-7",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-baltimore-county-public-schools-board-of-education-district-7|2026-11-03|general|",
      "officeSlug": "md-baltimore-county-public-schools-board-of-education-district-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-at-large|2026-06-23|primary|democratic",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-at-large",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-at-large|2026-06-23|primary|republican",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-at-large",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-at-large|2026-11-03|general|",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-at-large",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-district-1|2026-06-23|primary|democratic",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-district-1|2026-06-23|primary|republican",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-district-1|2026-11-03|general|",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-district-2|2026-06-23|primary|democratic",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-district-2|2026-06-23|primary|republican",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-district-2|2026-11-03|general|",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-district-3|2026-06-23|primary|democratic",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-district-3|2026-06-23|primary|republican",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-calvert-county-board-of-county-commissioners-district-3|2026-11-03|general|",
      "officeSlug": "md-calvert-county-board-of-county-commissioners-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-calvert-county-public-schools-board-of-education|2026-06-23|primary|",
      "officeSlug": "md-calvert-county-public-schools-board-of-education",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-calvert-county-public-schools-board-of-education|2026-11-03|general|",
      "officeSlug": "md-calvert-county-public-schools-board-of-education",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-carroll-county-public-schools-board-of-education|2026-06-23|primary|",
      "officeSlug": "md-carroll-county-public-schools-board-of-education",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-carroll-county-public-schools-board-of-education|2026-11-03|general|",
      "officeSlug": "md-carroll-county-public-schools-board-of-education",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-charles-county-county-commissioners-district-1|2026-06-23|primary|democratic",
      "officeSlug": "md-charles-county-county-commissioners-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-charles-county-county-commissioners-district-1|2026-06-23|primary|republican",
      "officeSlug": "md-charles-county-county-commissioners-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-charles-county-county-commissioners-district-1|2026-11-03|general|",
      "officeSlug": "md-charles-county-county-commissioners-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-charles-county-county-commissioners-district-2|2026-06-23|primary|democratic",
      "officeSlug": "md-charles-county-county-commissioners-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-charles-county-county-commissioners-district-2|2026-06-23|primary|republican",
      "officeSlug": "md-charles-county-county-commissioners-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-charles-county-county-commissioners-district-2|2026-11-03|general|",
      "officeSlug": "md-charles-county-county-commissioners-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-charles-county-county-commissioners-district-3|2026-06-23|primary|democratic",
      "officeSlug": "md-charles-county-county-commissioners-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-charles-county-county-commissioners-district-3|2026-06-23|primary|republican",
      "officeSlug": "md-charles-county-county-commissioners-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-charles-county-county-commissioners-district-3|2026-11-03|general|",
      "officeSlug": "md-charles-county-county-commissioners-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-charles-county-county-commissioners-district-4|2026-06-23|primary|democratic",
      "officeSlug": "md-charles-county-county-commissioners-district-4",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-charles-county-county-commissioners-district-4|2026-06-23|primary|republican",
      "officeSlug": "md-charles-county-county-commissioners-district-4",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-charles-county-county-commissioners-district-4|2026-11-03|general|",
      "officeSlug": "md-charles-county-county-commissioners-district-4",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-clerk-of-the-circuit-court-for-allegany-county|2026-06-23|primary|democratic",
      "officeSlug": "md-clerk-of-the-circuit-court-for-allegany-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-clerk-of-the-circuit-court-for-allegany-county|2026-06-23|primary|republican",
      "officeSlug": "md-clerk-of-the-circuit-court-for-allegany-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-clerk-of-the-circuit-court-for-allegany-county|2026-11-03|general|",
      "officeSlug": "md-clerk-of-the-circuit-court-for-allegany-county",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-clerk-of-the-circuit-court-for-harford-county|2026-06-23|primary|democratic",
      "officeSlug": "md-clerk-of-the-circuit-court-for-harford-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-clerk-of-the-circuit-court-for-harford-county|2026-06-23|primary|republican",
      "officeSlug": "md-clerk-of-the-circuit-court-for-harford-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-clerk-of-the-circuit-court-for-harford-county|2026-11-03|general|",
      "officeSlug": "md-clerk-of-the-circuit-court-for-harford-county",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-drummond-special-tax-area-drummond-citizens-committee|2026-05-04|general|",
      "officeSlug": "md-drummond-special-tax-area-drummond-citizens-committee",
      "date": "2026-05-04",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-frederick-county-council-at-large|2026-06-23|primary|democratic",
      "officeSlug": "md-frederick-county-council-at-large",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-frederick-county-council-at-large|2026-06-23|primary|republican",
      "officeSlug": "md-frederick-county-council-at-large",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-frederick-county-council-at-large|2026-11-03|general|",
      "officeSlug": "md-frederick-county-council-at-large",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-frederick-county-council-district-1|2026-06-23|primary|democratic",
      "officeSlug": "md-frederick-county-council-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-frederick-county-council-district-1|2026-06-23|primary|republican",
      "officeSlug": "md-frederick-county-council-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-frederick-county-council-district-1|2026-11-03|general|",
      "officeSlug": "md-frederick-county-council-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-frederick-county-council-district-2|2026-06-23|primary|democratic",
      "officeSlug": "md-frederick-county-council-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-frederick-county-council-district-2|2026-06-23|primary|republican",
      "officeSlug": "md-frederick-county-council-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-frederick-county-council-district-2|2026-11-03|general|",
      "officeSlug": "md-frederick-county-council-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-frederick-county-council-district-3|2026-06-23|primary|democratic",
      "officeSlug": "md-frederick-county-council-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-frederick-county-council-district-3|2026-06-23|primary|republican",
      "officeSlug": "md-frederick-county-council-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-frederick-county-council-district-3|2026-11-03|general|",
      "officeSlug": "md-frederick-county-council-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-frederick-county-council-district-4|2026-06-23|primary|democratic",
      "officeSlug": "md-frederick-county-council-district-4",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-frederick-county-council-district-4|2026-06-23|primary|republican",
      "officeSlug": "md-frederick-county-council-district-4",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-frederick-county-council-district-4|2026-11-03|general|",
      "officeSlug": "md-frederick-county-council-district-4",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-frederick-county-council-district-5|2026-06-23|primary|democratic",
      "officeSlug": "md-frederick-county-council-district-5",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-frederick-county-council-district-5|2026-06-23|primary|republican",
      "officeSlug": "md-frederick-county-council-district-5",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-frederick-county-council-district-5|2026-11-03|general|",
      "officeSlug": "md-frederick-county-council-district-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-frederick-county-public-schools-board-of-education|2026-06-23|primary|",
      "officeSlug": "md-frederick-county-public-schools-board-of-education",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-frederick-county-public-schools-board-of-education|2026-11-03|general|",
      "officeSlug": "md-frederick-county-public-schools-board-of-education",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-harford-county-council-district-a|2026-06-23|primary|democratic",
      "officeSlug": "md-harford-county-council-district-a",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-harford-county-council-district-a|2026-06-23|primary|republican",
      "officeSlug": "md-harford-county-council-district-a",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-harford-county-council-district-a|2026-11-03|general|",
      "officeSlug": "md-harford-county-council-district-a",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-harford-county-council-district-b|2026-06-23|primary|democratic",
      "officeSlug": "md-harford-county-council-district-b",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-harford-county-council-district-b|2026-06-23|primary|republican",
      "officeSlug": "md-harford-county-council-district-b",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-harford-county-council-district-b|2026-11-03|general|",
      "officeSlug": "md-harford-county-council-district-b",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-harford-county-council-district-c|2026-06-23|primary|democratic",
      "officeSlug": "md-harford-county-council-district-c",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-harford-county-council-district-c|2026-06-23|primary|republican",
      "officeSlug": "md-harford-county-council-district-c",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-harford-county-council-district-c|2026-11-03|general|",
      "officeSlug": "md-harford-county-council-district-c",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-harford-county-council-district-d|2026-06-23|primary|democratic",
      "officeSlug": "md-harford-county-council-district-d",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-harford-county-council-district-d|2026-06-23|primary|republican",
      "officeSlug": "md-harford-county-council-district-d",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-harford-county-council-district-d|2026-11-03|general|",
      "officeSlug": "md-harford-county-council-district-d",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-harford-county-council-district-e|2026-06-23|primary|democratic",
      "officeSlug": "md-harford-county-council-district-e",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-harford-county-council-district-e|2026-06-23|primary|republican",
      "officeSlug": "md-harford-county-council-district-e",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-harford-county-council-district-e|2026-11-03|general|",
      "officeSlug": "md-harford-county-council-district-e",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-harford-county-council-district-f|2026-06-23|primary|democratic",
      "officeSlug": "md-harford-county-council-district-f",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-harford-county-council-district-f|2026-06-23|primary|republican",
      "officeSlug": "md-harford-county-council-district-f",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-harford-county-council-district-f|2026-11-03|general|",
      "officeSlug": "md-harford-county-council-district-f",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-judge-of-the-orphans-court-for-carroll-county|2026-06-23|primary|democratic",
      "officeSlug": "md-judge-of-the-orphans-court-for-carroll-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-judge-of-the-orphans-court-for-carroll-county|2026-06-23|primary|republican",
      "officeSlug": "md-judge-of-the-orphans-court-for-carroll-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-judge-of-the-orphans-court-for-carroll-county|2026-11-03|general|",
      "officeSlug": "md-judge-of-the-orphans-court-for-carroll-county",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-montgomery-county-council-at-large|2026-06-23|primary|democratic",
      "officeSlug": "md-montgomery-county-council-at-large",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-montgomery-county-council-at-large|2026-06-23|primary|republican",
      "officeSlug": "md-montgomery-county-council-at-large",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-montgomery-county-council-at-large|2026-11-03|general|",
      "officeSlug": "md-montgomery-county-council-at-large",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-montgomery-county-council-district-1|2026-06-23|primary|democratic",
      "officeSlug": "md-montgomery-county-council-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-montgomery-county-council-district-1|2026-06-23|primary|republican",
      "officeSlug": "md-montgomery-county-council-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-montgomery-county-council-district-1|2026-11-03|general|",
      "officeSlug": "md-montgomery-county-council-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-montgomery-county-council-district-2|2026-06-23|primary|democratic",
      "officeSlug": "md-montgomery-county-council-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-montgomery-county-council-district-2|2026-06-23|primary|republican",
      "officeSlug": "md-montgomery-county-council-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-montgomery-county-council-district-2|2026-11-03|general|",
      "officeSlug": "md-montgomery-county-council-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-montgomery-county-council-district-3|2026-06-23|primary|democratic",
      "officeSlug": "md-montgomery-county-council-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-montgomery-county-council-district-3|2026-06-23|primary|republican",
      "officeSlug": "md-montgomery-county-council-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-montgomery-county-council-district-3|2026-11-03|general|",
      "officeSlug": "md-montgomery-county-council-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-montgomery-county-council-district-4|2026-06-23|primary|democratic",
      "officeSlug": "md-montgomery-county-council-district-4",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-montgomery-county-council-district-4|2026-06-23|primary|republican",
      "officeSlug": "md-montgomery-county-council-district-4",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-montgomery-county-council-district-4|2026-11-03|general|",
      "officeSlug": "md-montgomery-county-council-district-4",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-montgomery-county-council-district-5|2026-06-23|primary|democratic",
      "officeSlug": "md-montgomery-county-council-district-5",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-montgomery-county-council-district-5|2026-06-23|primary|republican",
      "officeSlug": "md-montgomery-county-council-district-5",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-montgomery-county-council-district-5|2026-11-03|general|",
      "officeSlug": "md-montgomery-county-council-district-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-montgomery-county-council-district-6|2026-06-23|primary|democratic",
      "officeSlug": "md-montgomery-county-council-district-6",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-montgomery-county-council-district-6|2026-06-23|primary|republican",
      "officeSlug": "md-montgomery-county-council-district-6",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-montgomery-county-council-district-6|2026-11-03|general|",
      "officeSlug": "md-montgomery-county-council-district-6",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-montgomery-county-council-district-7|2026-06-23|primary|democratic",
      "officeSlug": "md-montgomery-county-council-district-7",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-montgomery-county-council-district-7|2026-06-23|primary|republican",
      "officeSlug": "md-montgomery-county-council-district-7",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-montgomery-county-council-district-7|2026-11-03|general|",
      "officeSlug": "md-montgomery-county-council-district-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-montgomery-county-public-schools-board-of-education|2026-06-23|primary|",
      "officeSlug": "md-montgomery-county-public-schools-board-of-education",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-montgomery-county-public-schools-board-of-education|2026-11-03|general|",
      "officeSlug": "md-montgomery-county-public-schools-board-of-education",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-president-of-the-charles-county-county-commissioners|2026-06-23|primary|democratic",
      "officeSlug": "md-president-of-the-charles-county-county-commissioners",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-president-of-the-charles-county-county-commissioners|2026-06-23|primary|republican",
      "officeSlug": "md-president-of-the-charles-county-county-commissioners",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-president-of-the-charles-county-county-commissioners|2026-11-03|general|",
      "officeSlug": "md-president-of-the-charles-county-county-commissioners",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-president-of-the-harford-county-council|2026-06-23|primary|democratic",
      "officeSlug": "md-president-of-the-harford-county-council",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-president-of-the-harford-county-council|2026-06-23|primary|republican",
      "officeSlug": "md-president-of-the-harford-county-council",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-president-of-the-harford-county-council|2026-11-03|general|",
      "officeSlug": "md-president-of-the-harford-county-council",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-president-of-the-st-mary-s-county-county-commissioners|2026-06-23|primary|democratic",
      "officeSlug": "md-president-of-the-st-mary-s-county-county-commissioners",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-president-of-the-st-mary-s-county-county-commissioners|2026-06-23|primary|republican",
      "officeSlug": "md-president-of-the-st-mary-s-county-county-commissioners",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-president-of-the-st-mary-s-county-county-commissioners|2026-11-03|general|",
      "officeSlug": "md-president-of-the-st-mary-s-county-county-commissioners",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-prince-george-s-county-executive|2026-06-23|primary|democratic",
      "officeSlug": "md-prince-george-s-county-executive",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-prince-george-s-county-executive|2026-06-23|primary|republican",
      "officeSlug": "md-prince-george-s-county-executive",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-prince-george-s-county-executive|2026-11-03|general|",
      "officeSlug": "md-prince-george-s-county-executive",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-register-of-wills-for-allegany-county|2026-06-23|primary|democratic",
      "officeSlug": "md-register-of-wills-for-allegany-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-register-of-wills-for-allegany-county|2026-06-23|primary|republican",
      "officeSlug": "md-register-of-wills-for-allegany-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-register-of-wills-for-allegany-county|2026-11-03|general|",
      "officeSlug": "md-register-of-wills-for-allegany-county",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-register-of-wills-for-harford-county|2026-06-23|primary|democratic",
      "officeSlug": "md-register-of-wills-for-harford-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-register-of-wills-for-harford-county|2026-06-23|primary|republican",
      "officeSlug": "md-register-of-wills-for-harford-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-register-of-wills-for-harford-county|2026-11-03|general|",
      "officeSlug": "md-register-of-wills-for-harford-county",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-sheriff-of-allegany-county|2026-06-23|primary|democratic",
      "officeSlug": "md-sheriff-of-allegany-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-sheriff-of-allegany-county|2026-06-23|primary|republican",
      "officeSlug": "md-sheriff-of-allegany-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-sheriff-of-allegany-county|2026-11-03|general|",
      "officeSlug": "md-sheriff-of-allegany-county",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-1|2026-06-23|primary|democratic",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-1|2026-06-23|primary|republican",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-1",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-1|2026-11-03|general|",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-2|2026-06-23|primary|democratic",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-2|2026-06-23|primary|republican",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-2",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-2|2026-11-03|general|",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-3|2026-06-23|primary|democratic",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-3|2026-06-23|primary|republican",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-3",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-3|2026-11-03|general|",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-4|2026-06-23|primary|democratic",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-4",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-4|2026-06-23|primary|republican",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-4",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-st-mary-s-county-county-commissioners-district-4|2026-11-03|general|",
      "officeSlug": "md-st-mary-s-county-county-commissioners-district-4",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-st-mary-s-county-treasurer|2026-06-23|primary|democratic",
      "officeSlug": "md-st-mary-s-county-treasurer",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-st-mary-s-county-treasurer|2026-06-23|primary|republican",
      "officeSlug": "md-st-mary-s-county-treasurer",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-st-mary-s-county-treasurer|2026-11-03|general|",
      "officeSlug": "md-st-mary-s-county-treasurer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-st-marys-county-public-schools-board-of-education|2026-06-23|primary|",
      "officeSlug": "md-st-marys-county-public-schools-board-of-education",
      "date": "2026-06-23",
      "kind": "primary",
      "party": null
    },
    {
      "key": "md-st-marys-county-public-schools-board-of-education|2026-11-03|general|",
      "officeSlug": "md-st-marys-county-public-schools-board-of-education",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-state-s-attorney-for-allegany-county|2026-06-23|primary|democratic",
      "officeSlug": "md-state-s-attorney-for-allegany-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-state-s-attorney-for-allegany-county|2026-06-23|primary|republican",
      "officeSlug": "md-state-s-attorney-for-allegany-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-state-s-attorney-for-allegany-county|2026-11-03|general|",
      "officeSlug": "md-state-s-attorney-for-allegany-county",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
