// Maryland's parse context for the md-sbe-statewide tests: rows copied unchanged from the state's
// expansion of 2026-11-29 (jurisdictions and districts from s01-base, s02-coops and the expansion;
// offices from the expansion and, for the congressional and General Assembly seats, s02-known;
// elections of 2026 from the expansion), cut to the offices the fixture's rows place, their
// siblings of one type in one jurisdiction, and one
// general election of May 2026. Today is the day of the list's first copy.
import type { ParseContext } from '../../../types.ts';

export const mdStatewideParseContext: ParseContext = {
  "state": "MD",
  "today": "2026-11-29",
  "checkedAt": "2026-11-29T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:166363",
      "kind": "county",
      "name": "Baltimore County",
      "parentKey": null
    },
    {
      "key": "census:166367",
      "kind": "county",
      "name": "Prince George's County",
      "parentKey": null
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
      "key": "county_union:MD:court-appellate-circuit-4",
      "jurisdictionKey": "state:MD",
      "name": "Fourth Appellate Judicial Circuit"
    },
    {
      "key": "tiger:cd:2402",
      "jurisdictionKey": "state:MD",
      "name": "Congressional District 2"
    },
    {
      "key": "tiger:cd:2404",
      "jurisdictionKey": "state:MD",
      "name": "Congressional District 4"
    },
    {
      "key": "tiger:cd:2405",
      "jurisdictionKey": "state:MD",
      "name": "Congressional District 5"
    },
    {
      "key": "tiger:county:24005",
      "jurisdictionKey": "census:166363",
      "name": "Baltimore County"
    },
    {
      "key": "tiger:county:24033",
      "jurisdictionKey": "census:166367",
      "name": "Prince George's County"
    },
    {
      "key": "tiger:sldl:24003",
      "jurisdictionKey": "state:MD",
      "name": "State Legislative District 3"
    },
    {
      "key": "tiger:sldl:24006",
      "jurisdictionKey": "state:MD",
      "name": "State Legislative District 6"
    },
    {
      "key": "tiger:sldl:2402B",
      "jurisdictionKey": "state:MD",
      "name": "State Legislative Subdistrict 2B"
    },
    {
      "key": "tiger:sldl:2412B",
      "jurisdictionKey": "state:MD",
      "name": "State Legislative Subdistrict 12B"
    },
    {
      "key": "tiger:sldu:24004",
      "jurisdictionKey": "state:MD",
      "name": "State Senate District 4"
    },
    {
      "key": "tiger:sldu:24040",
      "jurisdictionKey": "state:MD",
      "name": "State Senate District 40"
    },
    {
      "key": "tiger:state:24",
      "jurisdictionKey": "state:MD",
      "name": "Maryland"
    }
  ],
  "offices": [
    {
      "slug": "md-attorney-general-of-maryland",
      "title": "Attorney General of Maryland",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:state:24",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-comptroller-of-maryland",
      "title": "Comptroller of Maryland",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:state:24",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-governor-of-maryland",
      "title": "Governor of Maryland",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:state:24",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-judge-of-the-appellate-court-of-maryland-at-large",
      "title": "Judge of the Appellate Court of Maryland, At Large",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:state:24",
      "officeTypeId": "state-appellate-judge",
      "seats": 8,
      "placeholder": false
    },
    {
      "slug": "md-judge-of-the-circuit-court-for-baltimore-county",
      "title": "Judge of the Circuit Court for Baltimore County",
      "jurisdictionKey": "census:166363",
      "districtKey": "tiger:county:24005",
      "officeTypeId": "trial-judge",
      "seats": 21,
      "placeholder": false
    },
    {
      "slug": "md-judge-of-the-circuit-court-for-prince-george-s-county",
      "title": "Judge of the Circuit Court for Prince George's County",
      "jurisdictionKey": "census:166367",
      "districtKey": "tiger:county:24033",
      "officeTypeId": "trial-judge",
      "seats": 25,
      "placeholder": false
    },
    {
      "slug": "md-judge-of-the-orphans-court-for-baltimore-county",
      "title": "Judge of the Orphans' Court for Baltimore County",
      "jurisdictionKey": "census:166363",
      "districtKey": "tiger:county:24005",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "md-judge-of-the-orphans-court-for-prince-george-s-county",
      "title": "Judge of the Orphans' Court for Prince George's County",
      "jurisdictionKey": "census:166367",
      "districtKey": "tiger:county:24033",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "md-justice-of-the-supreme-court-of-maryland-fourth-appellate-judicial-circuit",
      "title": "Justice of the Supreme Court of Maryland, Fourth Appellate Judicial Circuit",
      "jurisdictionKey": "state:MD",
      "districtKey": "county_union:MD:court-appellate-circuit-4",
      "officeTypeId": "state-appellate-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-lieutenant-governor-of-maryland",
      "title": "Lieutenant Governor of Maryland",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:state:24",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-maryland-state-legislative-district-3",
      "title": "State Legislative District 3",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:sldl:24003",
      "officeTypeId": "state-house",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "md-maryland-state-legislative-district-6",
      "title": "State Legislative District 6",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:sldl:24006",
      "officeTypeId": "state-house",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "md-maryland-state-legislative-subdistrict-12b",
      "title": "State Legislative Subdistrict 12B",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:sldl:2412B",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-maryland-state-legislative-subdistrict-2b",
      "title": "State Legislative Subdistrict 2B",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:sldl:2402B",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-maryland-state-senate-district-4",
      "title": "State Senate District 4",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:sldu:24004",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-maryland-state-senate-district-40",
      "title": "State Senate District 40",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:sldu:24040",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-maryland-u-s-representative-congressional-district-2",
      "title": "U.S. Representative, Congressional District 2",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:cd:2402",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-maryland-u-s-representative-congressional-district-4",
      "title": "U.S. Representative, Congressional District 4",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:cd:2404",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "md-maryland-u-s-representative-congressional-district-5",
      "title": "U.S. Representative, Congressional District 5",
      "jurisdictionKey": "state:MD",
      "districtKey": "tiger:cd:2405",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "md-attorney-general-of-maryland|2026-06-23|primary|democratic",
      "officeSlug": "md-attorney-general-of-maryland",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-attorney-general-of-maryland|2026-06-23|primary|republican",
      "officeSlug": "md-attorney-general-of-maryland",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-attorney-general-of-maryland|2026-11-03|general|",
      "officeSlug": "md-attorney-general-of-maryland",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-comptroller-of-maryland|2026-06-23|primary|democratic",
      "officeSlug": "md-comptroller-of-maryland",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-comptroller-of-maryland|2026-06-23|primary|republican",
      "officeSlug": "md-comptroller-of-maryland",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-comptroller-of-maryland|2026-11-03|general|",
      "officeSlug": "md-comptroller-of-maryland",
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
      "key": "md-governor-of-maryland|2026-06-23|primary|democratic",
      "officeSlug": "md-governor-of-maryland",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-governor-of-maryland|2026-06-23|primary|republican",
      "officeSlug": "md-governor-of-maryland",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-governor-of-maryland|2026-11-03|general|",
      "officeSlug": "md-governor-of-maryland",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-judge-of-the-orphans-court-for-baltimore-county|2026-06-23|primary|democratic",
      "officeSlug": "md-judge-of-the-orphans-court-for-baltimore-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-judge-of-the-orphans-court-for-baltimore-county|2026-06-23|primary|republican",
      "officeSlug": "md-judge-of-the-orphans-court-for-baltimore-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-judge-of-the-orphans-court-for-baltimore-county|2026-11-03|general|",
      "officeSlug": "md-judge-of-the-orphans-court-for-baltimore-county",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-judge-of-the-orphans-court-for-prince-george-s-county|2026-06-23|primary|democratic",
      "officeSlug": "md-judge-of-the-orphans-court-for-prince-george-s-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-judge-of-the-orphans-court-for-prince-george-s-county|2026-06-23|primary|republican",
      "officeSlug": "md-judge-of-the-orphans-court-for-prince-george-s-county",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-judge-of-the-orphans-court-for-prince-george-s-county|2026-11-03|general|",
      "officeSlug": "md-judge-of-the-orphans-court-for-prince-george-s-county",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "md-lieutenant-governor-of-maryland|2026-06-23|primary|democratic",
      "officeSlug": "md-lieutenant-governor-of-maryland",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "md-lieutenant-governor-of-maryland|2026-06-23|primary|republican",
      "officeSlug": "md-lieutenant-governor-of-maryland",
      "date": "2026-06-23",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "md-lieutenant-governor-of-maryland|2026-11-03|general|",
      "officeSlug": "md-lieutenant-governor-of-maryland",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
