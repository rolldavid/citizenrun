// The Florida rows the adapter and contest-map tests place filings against: jurisdictions,
// districts, offices and elections copied unchanged from the expansion of the Florida template over
// the state's stage 1 units (statewide, judicial-circuit and special-district offices) and from its
// stage 2 known offices (federal and legislative seats), with today the run date of the list copy.
import type { ParseContext } from '../../../types.ts';

export const flParseContext: ParseContext = {
  "state": "FL",
  "today": "2026-12-09",
  "checkedAt": "2026-12-09T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:102089",
      "kind": "special_district",
      "name": "Englewood Water District",
      "parentKey": null
    },
    {
      "key": "census:144470",
      "kind": "special_district",
      "name": "Chipola River Soil and Water Conservation District",
      "parentKey": null
    },
    {
      "key": "census:197102",
      "kind": "special_district",
      "name": "Mediterra North Community Development District",
      "parentKey": null
    },
    {
      "key": "state:FL",
      "kind": "state",
      "name": "Florida",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "county_approx:census:102089",
      "jurisdictionKey": "census:102089",
      "name": "Englewood Water District"
    },
    {
      "key": "county_approx:census:144470",
      "jurisdictionKey": "census:144470",
      "name": "Chipola River Soil and Water Conservation District"
    },
    {
      "key": "county_approx:census:197102",
      "jurisdictionKey": "census:197102",
      "name": "Mediterra North Community Development District"
    },
    {
      "key": "tiger:cd:1204",
      "jurisdictionKey": "state:FL",
      "name": "Congressional District 4"
    },
    {
      "key": "tiger:sldl:12033",
      "jurisdictionKey": "state:FL",
      "name": "State House District 33"
    },
    {
      "key": "tiger:sldl:12053",
      "jurisdictionKey": "state:FL",
      "name": "State House District 53"
    },
    {
      "key": "tiger:sldl:12085",
      "jurisdictionKey": "state:FL",
      "name": "State House District 85"
    },
    {
      "key": "tiger:sldu:12006",
      "jurisdictionKey": "state:FL",
      "name": "State Senate District 6"
    },
    {
      "key": "tiger:sldu:12026",
      "jurisdictionKey": "state:FL",
      "name": "State Senate District 26"
    },
    {
      "key": "tiger:sldu:12032",
      "jurisdictionKey": "state:FL",
      "name": "State Senate District 32"
    },
    {
      "key": "tiger:state:12",
      "jurisdictionKey": "state:FL",
      "name": "Florida"
    }
  ],
  "offices": [
    {
      "slug": "fl-attorney-general-of-florida",
      "title": "Attorney General of Florida",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:state:12",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-chief-financial-officer-of-florida",
      "title": "Chief Financial Officer of Florida",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:state:12",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-chipola-river-soil-and-water-conservation-district-supervisor",
      "title": "Chipola River Soil and Water Conservation District Supervisor",
      "jurisdictionKey": "census:144470",
      "districtKey": "county_approx:census:144470",
      "officeTypeId": "soil-water-conservation-board",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "fl-commissioner-of-agriculture-of-florida",
      "title": "Commissioner of Agriculture of Florida",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:state:12",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-englewood-water-district",
      "title": "Englewood Water District",
      "jurisdictionKey": "census:102089",
      "districtKey": "county_approx:census:102089",
      "officeTypeId": "special-district-other",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "fl-florida-circuit-judge-judicial-circuit-20",
      "title": "Circuit Judge, Judicial Circuit 20",
      "jurisdictionKey": "state:FL",
      "districtKey": "county_union:FL:court-circuit-20",
      "officeTypeId": "trial-judge",
      "seats": 32,
      "placeholder": false
    },
    {
      "slug": "fl-florida-judge-of-the-district-court-of-appeal-second-district",
      "title": "Judge of the District Court of Appeal, Second District",
      "jurisdictionKey": "state:FL",
      "districtKey": "county_union:FL:court-dca-2",
      "officeTypeId": "state-appellate-judge",
      "seats": 15,
      "placeholder": false
    },
    {
      "slug": "fl-florida-public-defender-judicial-circuit-20",
      "title": "Public Defender, Judicial Circuit 20",
      "jurisdictionKey": "state:FL",
      "districtKey": "county_union:FL:sa-pd-circuit-20",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-florida-state-attorney-judicial-circuit-20",
      "title": "State Attorney, Judicial Circuit 20",
      "jurisdictionKey": "state:FL",
      "districtKey": "county_union:FL:sa-pd-circuit-20",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-florida-state-house-district-33",
      "title": "State House District 33",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:sldl:12033",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-florida-state-house-district-53",
      "title": "State House District 53",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:sldl:12053",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-florida-state-house-district-85",
      "title": "State House District 85",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:sldl:12085",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-florida-state-senate-district-26",
      "title": "State Senate District 26",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:sldu:12026",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-florida-state-senate-district-32",
      "title": "State Senate District 32",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:sldu:12032",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-florida-state-senate-district-6",
      "title": "State Senate District 6",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:sldu:12006",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-florida-u-s-representative-congressional-district-4",
      "title": "U.S. Representative, Congressional District 4",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:cd:1204",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-florida-u-s-senator-class-1",
      "title": "U.S. Senator, Class 1",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:state:12",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-florida-u-s-senator-class-3",
      "title": "U.S. Senator, Class 3",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:state:12",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-governor-of-florida",
      "title": "Governor of Florida",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:state:12",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-justice-of-the-supreme-court-of-florida",
      "title": "Justice of the Supreme Court of Florida",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:state:12",
      "officeTypeId": "state-appellate-judge",
      "seats": 7,
      "placeholder": false
    },
    {
      "slug": "fl-lieutenant-governor-of-florida",
      "title": "Lieutenant Governor of Florida",
      "jurisdictionKey": "state:FL",
      "districtKey": "tiger:state:12",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "fl-mediterra-north-community-development-district",
      "title": "Mediterra North Community Development District",
      "jurisdictionKey": "census:197102",
      "districtKey": "county_approx:census:197102",
      "officeTypeId": "special-district-other",
      "seats": 1,
      "placeholder": true
    }
  ],
  "elections": [
    {
      "key": "fl-attorney-general-of-florida|2026-08-18|primary|democratic",
      "officeSlug": "fl-attorney-general-of-florida",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "fl-attorney-general-of-florida|2026-08-18|primary|republican",
      "officeSlug": "fl-attorney-general-of-florida",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "fl-attorney-general-of-florida|2026-11-03|general|",
      "officeSlug": "fl-attorney-general-of-florida",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-chief-financial-officer-of-florida|2026-08-18|primary|democratic",
      "officeSlug": "fl-chief-financial-officer-of-florida",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "fl-chief-financial-officer-of-florida|2026-08-18|primary|republican",
      "officeSlug": "fl-chief-financial-officer-of-florida",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "fl-chief-financial-officer-of-florida|2026-11-03|general|",
      "officeSlug": "fl-chief-financial-officer-of-florida",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-chipola-river-soil-and-water-conservation-district-supervisor|2026-11-03|general|",
      "officeSlug": "fl-chipola-river-soil-and-water-conservation-district-supervisor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-chipola-river-soil-and-water-conservation-district-supervisor|2028-11-07|general|",
      "officeSlug": "fl-chipola-river-soil-and-water-conservation-district-supervisor",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-commissioner-of-agriculture-of-florida|2026-08-18|primary|democratic",
      "officeSlug": "fl-commissioner-of-agriculture-of-florida",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "fl-commissioner-of-agriculture-of-florida|2026-08-18|primary|republican",
      "officeSlug": "fl-commissioner-of-agriculture-of-florida",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "fl-commissioner-of-agriculture-of-florida|2026-11-03|general|",
      "officeSlug": "fl-commissioner-of-agriculture-of-florida",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-florida-circuit-judge-judicial-circuit-20|2026-08-18|primary|",
      "officeSlug": "fl-florida-circuit-judge-judicial-circuit-20",
      "date": "2026-08-18",
      "kind": "primary",
      "party": null
    },
    {
      "key": "fl-florida-circuit-judge-judicial-circuit-20|2026-11-03|general|",
      "officeSlug": "fl-florida-circuit-judge-judicial-circuit-20",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-florida-circuit-judge-judicial-circuit-20|2028-08-22|primary|",
      "officeSlug": "fl-florida-circuit-judge-judicial-circuit-20",
      "date": "2028-08-22",
      "kind": "primary",
      "party": null
    },
    {
      "key": "fl-florida-circuit-judge-judicial-circuit-20|2028-11-07|general|",
      "officeSlug": "fl-florida-circuit-judge-judicial-circuit-20",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-florida-judge-of-the-district-court-of-appeal-second-district|2026-11-03|retention|",
      "officeSlug": "fl-florida-judge-of-the-district-court-of-appeal-second-district",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "fl-florida-judge-of-the-district-court-of-appeal-second-district|2028-11-07|retention|",
      "officeSlug": "fl-florida-judge-of-the-district-court-of-appeal-second-district",
      "date": "2028-11-07",
      "kind": "retention",
      "party": null
    },
    {
      "key": "fl-florida-public-defender-judicial-circuit-20|2026-08-18|primary|democratic",
      "officeSlug": "fl-florida-public-defender-judicial-circuit-20",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "fl-florida-public-defender-judicial-circuit-20|2026-08-18|primary|republican",
      "officeSlug": "fl-florida-public-defender-judicial-circuit-20",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "fl-florida-public-defender-judicial-circuit-20|2026-11-03|general|",
      "officeSlug": "fl-florida-public-defender-judicial-circuit-20",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-florida-state-attorney-judicial-circuit-20|2026-08-18|primary|democratic",
      "officeSlug": "fl-florida-state-attorney-judicial-circuit-20",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "fl-florida-state-attorney-judicial-circuit-20|2026-08-18|primary|republican",
      "officeSlug": "fl-florida-state-attorney-judicial-circuit-20",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "fl-florida-state-attorney-judicial-circuit-20|2026-11-03|general|",
      "officeSlug": "fl-florida-state-attorney-judicial-circuit-20",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-florida-u-s-representative-congressional-district-4|2026-11-03|general|",
      "officeSlug": "fl-florida-u-s-representative-congressional-district-4",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-florida-u-s-representative-congressional-district-4|2028-11-07|general|",
      "officeSlug": "fl-florida-u-s-representative-congressional-district-4",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-florida-u-s-senator-class-3|2028-11-07|general|",
      "officeSlug": "fl-florida-u-s-senator-class-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-governor-of-florida|2026-08-18|primary|democratic",
      "officeSlug": "fl-governor-of-florida",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "fl-governor-of-florida|2026-08-18|primary|republican",
      "officeSlug": "fl-governor-of-florida",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "fl-governor-of-florida|2026-11-03|general|",
      "officeSlug": "fl-governor-of-florida",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "fl-justice-of-the-supreme-court-of-florida|2026-11-03|retention|",
      "officeSlug": "fl-justice-of-the-supreme-court-of-florida",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "fl-justice-of-the-supreme-court-of-florida|2028-11-07|retention|",
      "officeSlug": "fl-justice-of-the-supreme-court-of-florida",
      "date": "2028-11-07",
      "kind": "retention",
      "party": null
    },
    {
      "key": "fl-lieutenant-governor-of-florida|2026-08-18|primary|democratic",
      "officeSlug": "fl-lieutenant-governor-of-florida",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "fl-lieutenant-governor-of-florida|2026-08-18|primary|republican",
      "officeSlug": "fl-lieutenant-governor-of-florida",
      "date": "2026-08-18",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "fl-lieutenant-governor-of-florida|2026-11-03|general|",
      "officeSlug": "fl-lieutenant-governor-of-florida",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
